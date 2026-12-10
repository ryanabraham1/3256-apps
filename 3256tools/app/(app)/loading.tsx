/** Any page on its way: a heading, then rows of cards. The battery board has its own (battery/loading.tsx). */
export default function Loading() {
  const bar = { background: "var(--line)" };
  return (
    <div className="animate-pulse" role="status" aria-label="Loading">
      <div className="mb-4" aria-hidden>
        <div className="h-3 w-20 rounded mb-2.5" style={bar} />
        <div className="h-8 w-48 rounded-md" style={bar} />
      </div>
      <div className="grid gap-3" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-16 rounded-[10px]" style={{ ...bar, opacity: 0.8 - i * 0.12 }} />
        ))}
      </div>
    </div>
  );
}
