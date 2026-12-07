/* PostgREST returns at most 1,000 rows per request (max_rows), so a single
 * `.limit(n)` above that can't tell a full result from a cut-off one. Read in
 * pages instead, with a stable order, up to a ceiling. Callers show an error or
 * nothing at all on "error" or "too-many", never partial totals. */

export const PAGE_SIZE = 1000;

export type PagedResult<T> = { status: "ok"; rows: T[] } | { status: "too-many" } | { status: "error" };

/**
 * Fetches pages [from, to] (inclusive, like `.range()`) until a page comes back
 * short. More than `ceiling` rows is "too-many"; any failed page is "error".
 * The query passed in must have a stable order (e.g. ending in a unique key).
 * `pageSize` must not exceed the API's max rows per request (1,000 on this
 * project): a server that returned fewer rows per page would make the first
 * page look like the last one.
 */
export async function loadAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  ceiling: number,
  pageSize = PAGE_SIZE,
): Promise<PagedResult<T>> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    let page: { data: T[] | null; error: unknown };
    try {
      page = await fetchPage(from, from + pageSize - 1);
    } catch {
      return { status: "error" };
    }
    if (page.error || !page.data || page.data.length > pageSize) return { status: "error" };
    rows.push(...page.data);
    if (rows.length > ceiling) return { status: "too-many" };
    if (page.data.length < pageSize) return { status: "ok", rows };
  }
}
