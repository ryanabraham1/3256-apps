import "server-only";

function escapeLabel(text: string) {
  return text.replace(/[\r\n]+/g, " ").replace(/([*_~`|\\[\]<>])/g, "\\$1");
}

// Best-effort: mirrors project updates to Discord; never fails the save.
export async function postDiscordUpdate(title: string, actor: string, body: string) {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  const heading = `Project update: ${title}`;
  const content = `## ${escapeLabel(heading)}\n*By ${escapeLabel(actor)}*\n\n${body}`;
  // Discord message content is capped at 2,000 characters. An embed can carry the full long update.
  const message = content.length <= 2000 ? { content } : {
    embeds: [{ title: heading.slice(0, 256), description: body.slice(0, 4000), footer: { text: actor } }],
  };
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "3256Tools",
        allowed_mentions: { parse: [] },
        ...message,
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {}
}
