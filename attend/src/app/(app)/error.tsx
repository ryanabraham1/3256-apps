"use client";

import { TriangleAlert } from "lucide-react";

export default function AppError({ retry }: { error: unknown; retry: () => void }) {
  return <div className="page-wrap">
    <section className="empty-callout" role="alert">
      <TriangleAlert size={28} />
      <div><h2>That didn&apos;t work</h2><p>Check your connection and try again. Anything you just changed may not have saved.</p></div>
      <button type="button" className="button button-primary" onClick={() => retry()}>Try again</button>
    </section>
  </div>;
}
