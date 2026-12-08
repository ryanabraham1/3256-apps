import "server-only";

const MESSAGE_LIMIT = 2000;

function escapeLabel(text: string) {
  return text.replace(/[\r\n]+/g, " ").replace(/([*_~`|\\[\]<>])/g, "\\$1");
}

function splitAt(text: string, limit: number) {
  const paragraph = text.lastIndexOf("\n\n", limit - 2);
  if (paragraph >= limit / 2) return paragraph + 2;
  const line = text.lastIndexOf("\n", limit - 1);
  if (line >= limit / 2) return line + 1;
  const space = text.lastIndexOf(" ", limit - 1);
  if (space >= limit / 2) return space + 1;
  // Don't split an emoji or another character represented by a surrogate pair.
  return /[\uD800-\uDBFF]/.test(text[limit - 1]) ? limit - 1 : limit;
}

// Best-effort: mirrors project updates to Discord; never fails the save.
export async function postDiscordUpdate(title: string, actor: string, body: string) {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  const heading = `Project update: ${title}`;
  let remaining = `## ${escapeLabel(heading)}\n*By ${escapeLabel(actor)}*\n\n${body}`;
  let fence = "";
  try {
    const webhook = new URL(url);
    webhook.searchParams.set("wait", "true");
    while (remaining) {
      const limit = MESSAGE_LIMIT - fence.length;
      const split = remaining.length > limit;
      const end = split ? splitAt(remaining, limit - 4) : remaining.length;
      const chunk = remaining.slice(0, end);
      let content = fence + chunk;
      // Close a fenced code block at the split and reopen it in the next message.
      if (split) {
        for (const [line, language] of chunk.matchAll(/^\x60{3}([\w+.-]{0,32})[ \t]*\r?$/gm)) {
          if (!fence) fence = line.trimEnd() + "\n";
          else if (!language) fence = "";
        }
        if (fence) content += "\n```";
      }
      const response = await fetch(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "3256Tools",
          allowed_mentions: { parse: [] },
          content,
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return;
      remaining = remaining.slice(end);
    }
  } catch {}
}
