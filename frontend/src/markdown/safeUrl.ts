const SAFE_SCHEMES = new Set(['http', 'https', 'mailto']);

/**
 * Return the URL if it is safe to open, otherwise undefined.
 *
 * Browsers ignore control characters and leading spaces in a URL, so the scheme is read without
 * them (`java\nscript:` would otherwise pass as having no scheme).
 */
export function safeUrl(url: string): string | undefined {
  // oxlint-disable-next-line no-control-regex
  const cleaned = url.replace(/[\u0000-\u0020\u007f-\u009f]/g, '');
  const scheme = /^([^/?#:]*):/.exec(cleaned)?.[1];
  return scheme === undefined || SAFE_SCHEMES.has(scheme.toLowerCase()) ? url.trim().replace(/\s/g, '%20') : undefined;
}
