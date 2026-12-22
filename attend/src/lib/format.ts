// Formatters are made once: building one is far slower than using it, and lists format every row.
const pacific = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", ...options });

const practiceDate = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } as const;
const longPracticeDate = pacific({ ...practiceDate, weekday: "long" });
const shortPracticeDate = pacific({ ...practiceDate, weekday: "short" });
const dayOfMonth = pacific({ day: "2-digit" });
const monthName = pacific({ month: "short" });
const dateParts = pacific({ year: "numeric", month: "2-digit", day: "2-digit" });
const minuteParts = pacific({
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function formatPracticeDate(value: string | Date, compact = false) {
  return (compact ? shortPracticeDate : longPracticeDate).format(new Date(value));
}

/** The day and month on a meeting's date tile, like "04" and "SEP". */
export function practiceDay(value: string | Date) {
  const date = new Date(value);
  return { day: dayOfMonth.format(date), month: monthName.format(date).toUpperCase() };
}

export function pacificLocalToIso(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) throw new Error("Invalid practice date.");
  const [, year, month, day, hour, minute] = match.map(Number);
  const initial = Date.UTC(year, month - 1, day, hour, minute);
  const parts = minuteParts.formatToParts(new Date(initial));
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const represented = Date.UTC(
    Number(byType.year), Number(byType.month) - 1, Number(byType.day),
    Number(byType.hour), Number(byType.minute),
  );
  return new Date(initial - (represented - initial)).toISOString();
}

export function pacificDateKey(value: string | Date = new Date()) {
  const parts = dateParts.formatToParts(new Date(value));
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

export function nextDateKey(dateKey: string) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}
