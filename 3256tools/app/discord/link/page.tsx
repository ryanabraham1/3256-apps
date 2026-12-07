import Link from "next/link";
import { getWorkUser } from "@/lib/work-auth";
import { readLinkToken } from "@/lib/discord";
import { discordLinkSecret, linkedDiscordId } from "@/lib/discord-server";
import { linkDiscordAccount, unlinkDiscordAccount } from "@/app/discord-actions";

export const metadata = { title: "Link Discord — 3256 Tools" };

const STATUS: Record<string, string> = {
  linked: "Linked. Posts you make with the bot in Discord now show up under your name.",
  unlinked: "Unlinked. The bot won't post for your Discord account until you run /link again.",
  expired: "That link has expired. Run /link in Discord again for a new one.",
};

// Opened from the Discord bot's /link reply (app/api/discord/route.ts). The proxy has
// already sent anyone not signed in to /login and back here.
export default async function DiscordLinkPage(props: PageProps<"/discord/link">) {
  const sp = await props.searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const status = typeof sp.status === "string" ? STATUS[sp.status] : undefined;
  const user = await getWorkUser();
  const claim = token ? readLinkToken(discordLinkSecret(), token) : null;
  const linked = user ? await linkedDiscordId(user.userId) : null;

  return (
    <main className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center">
      <p className="eyebrow" style={{ color: "var(--muted)" }}>Discord</p>
      <h1 className="display text-4xl">Link your Discord account</h1>
      <div className="max-w-md flex flex-col items-center gap-4" style={{ color: "var(--muted)" }}>
        {!user ? (
          <p>This Google account isn&apos;t on the team. Ask an admin to add it.</p>
        ) : status ? (
          <p role="status">{status}</p>
        ) : token && !claim ? (
          <p role="alert">{STATUS.expired}</p>
        ) : claim ? (
          <>
            <p>
              Let the Discord account <strong style={{ color: "var(--ink)" }}>{claim.name}</strong> post
              project updates as <strong style={{ color: "var(--ink)" }}>{user.name}</strong>?
            </p>
            <p className="text-sm">Only continue if you just ran /link in Discord yourself.</p>
            <form action={linkDiscordAccount}>
              <input type="hidden" name="token" value={token} />
              <button type="submit" className="btn btn-primary">Link account</button>
            </form>
          </>
        ) : linked ? (
          <p>Your account is linked to Discord. Use /update or “Post to 3256tools” on a message.</p>
        ) : (
          <p>Run /link in the team Discord to get a link that connects your account.</p>
        )}
        {user && linked && !claim && (
          <form action={unlinkDiscordAccount}>
            <button type="submit" className="btn">Unlink Discord</button>
          </form>
        )}
        <Link href="/work" className="text-sm underline">Back to Work</Link>
      </div>
    </main>
  );
}
