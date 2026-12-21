/** PostgREST returns at most this many rows per request, and says nothing when it leaves some out. */
export const PAGE_SIZE = 1000;

type Page<T> = { data: T[] | null; error: unknown };

/**
 * Every row of a query, one page after another. The query must end its ordering with a unique
 * column (usually `id`): rows that tie can otherwise repeat or go missing between pages.
 *
 *   allRows((from, to) => db.from("parts").select("*").order("name").order("id").range(from, to))
 */
export async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<Page<T>>,
  limit = Infinity,
): Promise<T[]> {
  const rows: T[] = [];
  while (rows.length < limit) {
    const size = Math.min(PAGE_SIZE, limit - rows.length);
    const { data, error } = await page(rows.length, rows.length + size - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < size) break;
  }
  return rows;
}
