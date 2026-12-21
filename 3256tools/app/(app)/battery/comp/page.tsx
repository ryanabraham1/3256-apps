import { getBoardData } from "@/lib/data";
import { requirePageUser } from "@/lib/work-auth";
import { CompPanel } from "@/components/comp";

export const dynamic = "force-dynamic";

export default async function CompPage() {
  const [, { items, settings }] = await Promise.all([requirePageUser(), getBoardData()]);
  return (
    <>
      <p className="eyebrow" style={{ color: "var(--muted)" }}>Batteries</p>
      <h1 className="display text-3xl sm:text-[34px] mb-5">Match day</h1>
      <CompPanel items={items} settings={settings} />
    </>
  );
}
