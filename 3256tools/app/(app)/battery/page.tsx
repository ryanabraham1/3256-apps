import { Suspense } from "react";
import { getBoardData } from "@/lib/data";
import { requirePageUser } from "@/lib/work-auth";
import { Board } from "@/components/board";

export const dynamic = "force-dynamic";

export default async function BoardPage() {
  const [, { items, settings }] = await Promise.all([requirePageUser(), getBoardData()]);
  return (
    <>
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow" style={{ color: "var(--muted)" }}>
            Batteries
          </p>
          <h1 className="display text-3xl sm:text-[34px]">Which battery next?</h1>
        </div>
      </div>
      <Suspense fallback={null}>
        <Board items={items} settings={settings} />
      </Suspense>
    </>
  );
}
