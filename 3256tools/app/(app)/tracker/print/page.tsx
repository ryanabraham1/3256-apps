import { requirePageUser } from "@/lib/work-auth";
import { TrackerPage } from "../tracker-page";

export const dynamic = "force-dynamic";

export default async function PrintTrackerPage() {
  const [, page] = await Promise.all([requirePageUser(), TrackerPage({ tracker: "print" })]);
  return page;
}
