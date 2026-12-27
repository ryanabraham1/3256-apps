import { LEAD_GROUPS, type LeadGroup } from "./types";

/**
 * The subteam a page shows: the one asked for ("all" or a subteam, from `?group=` or a form),
 * else the lead's own. Undefined is the whole team. Any lead may look at any roster.
 */
export function rosterShown(asked: unknown, own: LeadGroup | null): LeadGroup | undefined {
  if (asked === "all") return undefined;
  return LEAD_GROUPS.find((group) => group === asked) ?? own ?? undefined;
}

/** What `?group=` says for a roster. */
export const rosterParam = (group: LeadGroup | undefined) => group ?? "all";
