"""A read-only machine client (the MCP server, nolumiatask #1293).

It may read tasks with due dates and progress, and gets 403 on every machine write endpoint
because it is in ``MACHINE_READER_CLIENT_IDS`` but not in ``MACHINE_WRITER_CLIENT_IDS``.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.integration.api.test_auth import ISSUER, sign_in, sso_provider  # noqa: F401
from tests.integration.api.test_machine_assigned_tasks import (
    AUDIENCE,
    TRACKER_MACHINE,
    _machine_claims,
    _make_app,
)
from tests.integration.api.test_project_creators import allow_project_creation

MCP_MACHINE = "mcp-machine"


@pytest.fixture
def client(database_path, monkeypatch, sso_provider):  # noqa: F811
    sso_provider.machine_tokens.update(
        {
            "tracker": _machine_claims(),
            "mcp": _machine_claims(client_id=MCP_MACHINE, sub=MCP_MACHINE),
        }
    )
    app = _make_app(
        database_path,
        monkeypatch,
        sso_provider,
        audience=AUDIENCE,
        readers=f"{TRACKER_MACHINE},{MCP_MACHINE}",
        writers=TRACKER_MACHINE,
    )
    with TestClient(app) as test_client:
        yield test_client


def _as(token: str, **params) -> dict:
    return {
        "headers": {"Authorization": f"Bearer {token}"},
        "params": {"issuer": ISSUER, "subject": "taro", **params},
    }


def test_tasks_come_with_due_date_progress_and_project(client, database_path) -> None:
    sign_in(client, "taro-code")
    allow_project_creation(database_path, "taro@example.com")
    project = client.post("/api/projects", json={"name": "案件"}).json()
    task = client.post(
        "/api/tasks",
        json={"title": "画面", "project_id": project["id"], "due_date": "2026-12-24", "estimated_hours": 4},
    ).json()
    client.patch(f"/api/tasks/{task['id']}", json={"status": "DOING"})
    other = client.post("/api/tasks", json={"title": "別件"}).json()
    client.cookies.clear()

    res = client.get("/api/machine/tasks", **_as("mcp"))
    assert res.status_code == 200, res.text
    rows = {t["id"]: t for t in res.json()}
    assert set(rows) == {task["id"], other["id"]}
    row = rows[task["id"]]
    assert row["due_date"] == "2026-12-24"
    assert row["status"] == "DOING"
    assert row["project_path"] == "案件"
    assert "progress_percent" in row

    scoped = client.get("/api/machine/tasks", **_as("mcp", project_id=project["id"]))
    assert [t["id"] for t in scoped.json()] == [task["id"]]
    doing = client.get("/api/machine/tasks", **_as("mcp", status_filter="DOING"))
    assert [t["id"] for t in doing.json()] == [task["id"]]


def test_a_reader_that_is_not_a_writer_gets_403_on_writes(client) -> None:
    sign_in(client, "taro-code")
    client.cookies.clear()
    url = "/api/machine/closed-periods/2026-10-16"
    res = client.put(url, json={"last_day": "2026-10-31", "entries": []}, **_as("mcp"))
    assert res.status_code == 403, res.text
    res = client.delete(url, **_as("mcp"))
    assert res.status_code == 403, res.text
    # The writer still writes.
    res = client.put(url, json={"last_day": "2026-10-31", "entries": []}, **_as("tracker"))
    assert res.status_code == 200, res.text


def test_no_one_writes_when_the_writer_list_is_empty(database_path, monkeypatch, sso_provider) -> None:  # noqa: F811
    sso_provider.machine_tokens.update({"tracker": _machine_claims()})
    app = _make_app(
        database_path, monkeypatch, sso_provider, audience=AUDIENCE, readers=TRACKER_MACHINE, writers=""
    )
    with TestClient(app) as client:
        sign_in(client, "taro-code")
        client.cookies.clear()
        res = client.delete("/api/machine/closed-periods/2026-10-16", **_as("tracker"))
        assert res.status_code == 403, res.text
        assert client.get("/api/machine/projects", **_as("tracker")).status_code == 200
