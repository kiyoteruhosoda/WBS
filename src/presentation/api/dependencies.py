from __future__ import annotations

from collections.abc import Generator
from typing import Annotated

from fastapi import Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from src.application.dto.auth_dto import AuthenticatedUserDTO
from src.application.ports.identity_provider import IdentityProvider
from src.application.ports.secret_generator import UrlSafeSecretGenerator
from src.application.use_cases.actuals_use_cases import ActualsUseCases
from src.application.use_cases.authentication_use_cases import (
    MachineReaderAuthenticationUseCases,
    SessionAuthenticationUseCases,
    SsoLoginUseCases,
)
from src.application.use_cases.backchannel_logout_use_cases import ReceiveBackchannelLogout
from src.application.use_cases.project_member_use_cases import ProjectMemberUseCases
from src.application.use_cases.task_removal_use_cases import TaskRemovalUseCases
from src.application.use_cases.task_use_cases import TaskUseCases
from src.application.user_clock import UserClock
from src.domain.exceptions import AccessDeniedError, AuthenticationError
from src.infrastructure.auth.auth_settings import SINGLE_USER_ID, AuthMode, AuthSettings
from src.infrastructure.auth.jwt_session_tokens import JwtSessionTokens
from src.infrastructure.database.session import get_db_session
from src.infrastructure.repositories.category_repository import SqlAlchemyCategoryRepository
from src.infrastructure.repositories.login_transaction_repository import (
    SqlAlchemyLoginTransactionRepository,
)
from src.infrastructure.repositories.logout_delivery_repository import (
    SqlAlchemyLogoutDeliveryRepository,
)
from src.infrastructure.repositories.milestone_repository import SqlAlchemyMilestoneRepository
from src.infrastructure.repositories.person_directory import SqlAlchemyPersonDirectory
from src.infrastructure.repositories.project_repository import SqlAlchemyProjectRepository
from src.infrastructure.repositories.refresh_session_repository import (
    SqlAlchemyRefreshSessionRepository,
)
from src.infrastructure.repositories.task_repository import SqlAlchemyTaskRepository
from src.infrastructure.repositories.user_account_repository import (
    SqlAlchemyUserAccountRepository,
)
from src.infrastructure.repositories.work_log_repository import SqlAlchemyWorkLogRepository
from src.shared.clock import utcnow


def get_db() -> Generator[Session, None, None]:
    session = get_db_session()
    try:
        yield session
    finally:
        session.close()

DbDep = Annotated[Session, Depends(get_db)]


def get_auth_settings(request: Request) -> AuthSettings:
    return request.app.state.auth_settings

AuthSettingsDep = Annotated[AuthSettings, Depends(get_auth_settings)]


def _log_as(request: Request, user: AuthenticatedUserDTO) -> AuthenticatedUserDTO:
    """Who made the request, for the access log line (task #812).

    ⚠ ``ContextVar`` does not carry back. This dependency runs in a thread and the middleware is a separate task,
    so a value set here never reaches the logger. ``request.state`` is one dict per request, visible from both.
    """
    request.state.user_id_hash = user.id_hash
    return user


def get_machine_reader_user(
    request: Request,
    db: DbDep,
    settings: AuthSettingsDep,
    issuer: Annotated[str, Query(description="The user's issuer (iss)")],
    subject: Annotated[str, Query(description="The user's subject identifier (sub)")],
) -> AuthenticatedUserDTO:
    """The user for the endpoints another app's server (Tracker) uses to read/write on a user's behalf (ADR-0056).

    ⚠ Decided **only by a Bearer machine token** (cookies are ignored). Closed under ``AUTH_MODE=single_user``
    (the identity cannot be verified, so the machine endpoints exist only in SSO deployments).
    """
    authorization = request.headers.get("Authorization") or ""
    scheme, _, token = authorization.partition(" ")
    if not settings.sso_enabled or scheme.lower() != "bearer" or not token.strip():
        raise AuthenticationError("A machine Bearer token is required")
    provider = request.app.state.identity_provider
    if provider is None:
        raise AuthenticationError("SSO is not configured")
    user = MachineReaderAuthenticationUseCases(
        identity_provider=provider,
        users=SqlAlchemyUserAccountRepository(db),
        audience=settings.machine_audience,
        accepted_client_ids=settings.machine_reader_client_ids,
    ).authenticate(token=token.strip(), issuer=issuer, subject=subject)
    return _log_as(request, user)


MachineReaderUserDep = Annotated[AuthenticatedUserDTO, Depends(get_machine_reader_user)]


def get_machine_writer_user(user: MachineReaderUserDep, settings: AuthSettingsDep) -> AuthenticatedUserDTO:
    """The user for machine **write** endpoints: the client must also be in ``MACHINE_WRITER_CLIENT_IDS``.

    Readers that are not writers get 403, so a read-only machine client (the MCP server, nolumiatask #1293)
    cannot change anything even though it may read.
    """
    if (user.machine_client_id or "") not in settings.machine_writer_client_ids:
        raise AccessDeniedError("This machine client may only read")
    return user


MachineWriterUserDep = Annotated[AuthenticatedUserDTO, Depends(get_machine_writer_user)]


def get_project_member_use_cases(db: DbDep, auth: AuthSettingsDep) -> ProjectMemberUseCases:
    # With SSO, only people linked in assay are candidates (ADR-0055 decision 5)
    people = SqlAlchemyPersonDirectory(db, require_identity=auth.mode is AuthMode.OIDC)
    return ProjectMemberUseCases(db, people)


ProjectMemberUseCasesDep = Annotated[ProjectMemberUseCases, Depends(get_project_member_use_cases)]


def get_identity_provider(request: Request) -> IdentityProvider:
    """IdP adapter when SSO is enabled.

    Tests or a different IdP replace this via ``app.dependency_overrides``.
    """
    provider = request.app.state.identity_provider
    if provider is None:
        # Not "authentication failed" but "this entry point does not exist". Returning 401 makes the frontend
        # jump to the login screen and bounce back and forth forever.
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="SSO is not enabled. Set AUTH_MODE=oidc to enable it.",
        )
    return provider

IdentityProviderDep = Annotated[IdentityProvider, Depends(get_identity_provider)]


def _session_tokens(settings: AuthSettings) -> JwtSessionTokens:
    return JwtSessionTokens(
        signing_key=settings.session_signing_key,
        access_lifetime=settings.access_token_ttl,
        carry=settings.sign_in_carry,
    )


def get_session_authentication_use_cases(
    db: DbDep, settings: AuthSettingsDep
) -> SessionAuthenticationUseCases:
    return SessionAuthenticationUseCases(
        users=SqlAlchemyUserAccountRepository(db),
        sessions=SqlAlchemyRefreshSessionRepository(db),
        tokens=_session_tokens(settings),
    )

SessionAuthDep = Annotated[
    SessionAuthenticationUseCases, Depends(get_session_authentication_use_cases)
]


def get_sso_login_use_cases(
    db: DbDep, settings: AuthSettingsDep, identity_provider: IdentityProviderDep
) -> SsoLoginUseCases:
    return SsoLoginUseCases(
        identity_provider=identity_provider,
        users=SqlAlchemyUserAccountRepository(db),
        sessions=SqlAlchemyRefreshSessionRepository(db),
        tokens=_session_tokens(settings),
        transactions=SqlAlchemyLoginTransactionRepository(db),
        secrets=UrlSafeSecretGenerator(),
        policy=settings.policy,
        sign_in_carry=settings.sign_in_carry,
    )

SsoLoginDep = Annotated[SsoLoginUseCases, Depends(get_sso_login_use_cases)]


def get_receive_backchannel_logout(
    db: DbDep, settings: AuthSettingsDep, identity_provider: IdentityProviderDep
) -> ReceiveBackchannelLogout:
    return ReceiveBackchannelLogout(
        identity_provider=identity_provider,
        sessions=SqlAlchemyRefreshSessionRepository(db),
        deliveries=SqlAlchemyLogoutDeliveryRepository(db),
        # Remember for as long as the record is kept. Too short and a resend of an old notification kills a login made after signing in again (ADR-0071)
        delivery_retention=settings.sign_in_carry,
    )

BackchannelLogoutDep = Annotated[
    ReceiveBackchannelLogout, Depends(get_receive_backchannel_logout)
]


def get_current_user(
    request: Request, db: DbDep, settings: AuthSettingsDep, session_auth: SessionAuthDep
) -> AuthenticatedUserDTO:
    """The user making this request.

    With ``AUTH_MODE=single_user`` (the default), returns the single initial user as before.
    An escape hatch to keep existing deployments without SSO running;
    deployments exposed over the network use ``AUTH_MODE=oidc``.
    """
    if not settings.sso_enabled:
        user = SqlAlchemyUserAccountRepository(db).find_by_id(SINGLE_USER_ID)
        if user is None:
            raise AuthenticationError("Default user is missing; run the database migration")
        return _log_as(
            request,
            AuthenticatedUserDTO(
                user_id=user.id,
                email=user.email,
                display_name=user.display_name,
                timezone=user.timezone,
                language=user.language,
                can_create_projects=user.can_create_projects,
            ),
        )
    return _log_as(
        request,
        session_auth.authenticate(token=request.cookies.get(settings.cookie_name), now=utcnow()),
    )

CurrentUserDep = Annotated[AuthenticatedUserDTO, Depends(get_current_user)]


def get_task_use_cases(db: DbDep) -> TaskUseCases:
    return TaskUseCases(db)

TaskUseCasesDep = Annotated[TaskUseCases, Depends(get_task_use_cases)]


def get_task_removal_use_cases(db: DbDep) -> TaskRemovalUseCases:
    """Delete or archive tasks (ADR-0046)."""
    return TaskRemovalUseCases(SqlAlchemyTaskRepository(db), db)

TaskRemovalUseCasesDep = Annotated[TaskRemovalUseCases, Depends(get_task_removal_use_cases)]


def get_actuals_use_cases(db: DbDep) -> ActualsUseCases:
    """Actuals visualization (ADR-0017). Shares one clock (keeps task due proximity and period boundaries aligned)."""
    clock = UserClock(db)
    return ActualsUseCases(
        clock=clock,
        tasks=TaskUseCases(db, clock),
        task_repository=SqlAlchemyTaskRepository(db),
        work_logs=SqlAlchemyWorkLogRepository(db),
        categories=SqlAlchemyCategoryRepository(db),
        milestones=SqlAlchemyMilestoneRepository(db),
        projects=SqlAlchemyProjectRepository(db),
    )

ActualsUseCasesDep = Annotated[ActualsUseCases, Depends(get_actuals_use_cases)]
