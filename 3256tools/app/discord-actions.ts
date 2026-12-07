"use server";
import { redirect } from "next/navigation";
import { requireWorkUser } from "@/lib/work-auth";
import { readLinkToken } from "@/lib/discord";
import { discordLinkSecret, linkDiscord, unlinkDiscord } from "@/lib/discord-server";

/** Confirms a /link from the Discord bot: the signed token says which Discord user asked. */
export async function linkDiscordAccount(form: FormData) {
  const user = await requireWorkUser();
  const claim = readLinkToken(discordLinkSecret(), String(form.get("token") ?? ""));
  if (!claim) redirect("/discord/link?status=expired");
  await linkDiscord(user.userId, claim.id);
  redirect("/discord/link?status=linked");
}

export async function unlinkDiscordAccount() {
  const user = await requireWorkUser();
  await unlinkDiscord(user.userId);
  redirect("/discord/link?status=unlinked");
}
