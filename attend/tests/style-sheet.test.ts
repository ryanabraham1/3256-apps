import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { styleSheet } from "../src/lib/style-sheet";

test("a long note in the export wraps instead of running under the next column", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Attendance");
  sheet.addRow(["Member", "Note"]);
  sheet.addRow(["Ada", "Dentist until five, then straight to the shop for the rest of the build"]);
  sheet.addRow(["Grace", "Late bus"]);
  sheet.getColumn(2).alignment = { wrapText: true, vertical: "top" };
  styleSheet(sheet, [24, 34]);

  const saved = new ExcelJS.Workbook();
  await saved.xlsx.load(await workbook.xlsx.writeBuffer());
  const read = saved.getWorksheet("Attendance")!;
  for (const row of [2, 3]) {
    assert.equal(read.getCell(row, 2).alignment?.wrapText, true, `row ${row}`);
    assert.equal(read.getCell(row, 1).alignment?.vertical, "top", `row ${row}`);
  }
  assert.equal(read.getCell(1, 1).alignment?.vertical, "middle");
});
