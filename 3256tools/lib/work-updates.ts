import "server-only";

// Best-effort: mirrors project updates to Discord; never fails the save.
export async function postDiscordUpdate(title: string, actor: string, body: string) {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "3256Tools",
        allowed_mentions: { parse: [] },
        embeds: [
          {
            title: `Project update: ${title}`.slice(0, 256),
            description: body.slice(0, 4000),
            footer: { text: actor },
          },
        ],
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {}
}
