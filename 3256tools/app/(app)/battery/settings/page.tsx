import { getSettings } from "@/lib/data";
import { requirePageUser } from "@/lib/work-auth";
import { SettingsForm } from "@/components/settings-form";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const [, settings] = await Promise.all([requirePageUser(), getSettings()]);
  return (
    <>
      <p className="eyebrow" style={{ color: "var(--muted)" }}>Batteries</p>
      <h1 className="display text-3xl sm:text-[34px] mb-5">Thresholds &amp; access</h1>
      <SettingsForm settings={settings} />
    </>
  );
}
