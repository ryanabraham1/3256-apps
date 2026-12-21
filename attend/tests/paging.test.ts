import assert from "node:assert/strict";
import test from "node:test";
import { allRows, PAGE_SIZE } from "../src/lib/paging";

// Supabase never returns more than 1,000 rows, whatever range is asked for.
const table = (size: number) => {
  const rows = Array.from({ length: size }, (_, i) => i);
  return async (from: number, to: number) => ({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null });
};

for (const size of [0, 1, PAGE_SIZE - 1, PAGE_SIZE, PAGE_SIZE + 1, 3456]) {
  test(`reads all ${size} rows`, async () => {
    const rows = await allRows(table(size));
    assert.equal(rows.length, size);
    assert.equal(new Set(rows).size, size);
  });
}

test("a failed page fails the read instead of returning part of it", async () => {
  const page = async (from: number) =>
    from === 0 ? { data: Array<number>(PAGE_SIZE).fill(0), error: null } : { data: null, error: { message: "down" } };
  await assert.rejects(allRows(page), /down/);
});
