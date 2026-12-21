import { getUnits } from "@/lib/fab-data";
import { getMachines, getPartsSettings } from "@/lib/parts-data";
import { requirePageUser } from "@/lib/work-auth";
import { PartsMachines } from "@/components/parts-machines";
import { PageHead, UnitsToggle } from "@/components/fab-ui";

export const dynamic = "force-dynamic";

export default async function MachinesPage() {
  const [, machines, settings, units] = await Promise.all([requirePageUser(), getMachines(), getPartsSettings(), getUnits()]);
  return (
    <>
      <PageHead eyebrow="Tracker" title="Machines">
        <UnitsToggle units={units} />
      </PageHead>
      <PartsMachines machines={machines} settings={settings} units={units} />
    </>
  );
}
