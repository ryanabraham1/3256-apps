/** Shows as soon as Work is tapped, while the workspace is read: its sidebar, title and task rows. */
export default function WorkLoading() {
  const bar = { background: "var(--line)" };
  return (
    <div className="animate-pulse flex gap-6 pt-2" role="status" aria-label="Loading Work">
      <div className="hidden md:flex w-52 shrink-0 flex-col gap-3" aria-hidden>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="h-7 rounded-md" style={{ ...bar, opacity: 1 - i * 0.1 }} />
        ))}
      </div>
      <div className="min-w-0 flex-1" aria-hidden>
        <div className="h-7 w-40 rounded-md mb-5" style={bar} />
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 py-2.5 border-b" style={{ borderColor: "var(--line)", opacity: 1 - i * 0.07 }}>
            <div className="h-4 w-4 rounded-full shrink-0" style={bar} />
            <div className="h-4 rounded" style={{ ...bar, width: `${[52, 38, 61, 45][i % 4]}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}
