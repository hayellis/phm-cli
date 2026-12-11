/**
 * A request path relative to `/api/condominium/{id}/`, e.g. "v2/objects/900002?limit=5". Rejects
 * absolute URLs, leading slashes, whitespace in the path (queries may contain spaces, as PHM
 * filters do), line breaks and `..` segments.
 */
export function isAllowedApiPath(p: string): boolean {
  return /^[a-z0-9][a-z0-9/_.-]*(\?[^#\r\n]*)?$/i.test(p) && !p.split("?")[0]!.split("/").includes("..");
}
