/** Returns `next` only when it is a same-site path such as `/dashboard?x=1`.
 * Rejects absolute URLs, protocol-relative `//host`, backslash tricks and
 * control characters, so a login link cannot send the user to another site. */
export function safeNextPath(next: string | null | undefined, fallback = '/') {
  if (!next || !next.startsWith('/') || next.startsWith('//') || /[\\\u0000-\u001f]/.test(next)) return fallback;
  try {
    const base = 'https://same-site.invalid';
    const url = new URL(next, base);
    const path = `${url.pathname}${url.search}${url.hash}`;
    // Normalising `/.//host` yields `//host`; never return a protocol-relative URL.
    return url.origin === base && !path.startsWith('//') ? path : fallback;
  } catch {
    return fallback;
  }
}
