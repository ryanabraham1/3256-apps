import Link from "next/link";
import { rosterParam } from "@/lib/roster";
import { LEAD_GROUPS, type LeadGroup } from "@/lib/types";

/** Switches a page between subteams and the whole team. Pages open on the lead's own. */
export function RosterSwitcher({ path, group }: { path: string; group: LeadGroup | undefined }) {
  return <nav className="roster-switcher" aria-label="Subteam">
    {[...LEAD_GROUPS, undefined].map((option) => (
      <Link key={rosterParam(option)} href={`${path}?group=${rosterParam(option)}`} aria-current={option === group ? "true" : undefined}>
        {option ?? "All team"}
      </Link>
    ))}
  </nav>;
}
