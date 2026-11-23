/** Query params that change where a link was found, not what it points to. */
const IGNORED_PARAMS = new Set(["ref", "ref_src", "from"]);

function isIgnoredParam(name: string) {
  return IGNORED_PARAMS.has(name) || name.startsWith("utm_");
}

/**
 * A key that treats two URLs to the same page as equal: no fragment, no tracking or
 * position params, lowercase host, no trailing slash. Unparseable input is returned trimmed.
 */
export function toUrlKey(url: string) {
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  const params = [...parsed.searchParams].filter(([name]) => !isIgnoredParam(name));
  params.sort(([a], [b]) => a.localeCompare(b));
  const query = new URLSearchParams(params).toString();
  const pathname = parsed.pathname.replace(/\/+$/u, "") || "/";
  return `${parsed.protocol}//${parsed.host.toLowerCase()}${pathname}${query ? `?${query}` : ""}`;
}
