import { requirePageUser } from "@/lib/work-auth";
import { BatteryForm } from "@/components/battery-form";

export default async function NewBatteryPage() {
  await requirePageUser();
  return (
    <>
      <p className="eyebrow mb-1" style={{ color: "var(--muted)" }}>
        Batteries
      </p>
      <h1 className="display text-3xl mb-5">Add a battery</h1>
      <BatteryForm />
    </>
  );
}
