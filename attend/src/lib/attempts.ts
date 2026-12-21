/** Counts failures per key, and says when one has had too many inside the window. */
export function attemptLimiter({ max, windowMs, now = Date.now }: { max: number; windowMs: number; now?: () => number }) {
  const failures = new Map<string, { count: number; until: number }>();
  const current = (key: string) => {
    const entry = failures.get(key);
    return entry && entry.until > now() ? entry : undefined;
  };
  return {
    blocked: (key: string) => (current(key)?.count ?? 0) >= max,
    fail(key: string) {
      for (const [other, entry] of failures) if (entry.until <= now()) failures.delete(other);
      const entry = current(key);
      if (entry) entry.count += 1;
      else failures.set(key, { count: 1, until: now() + windowMs });
    },
  };
}
