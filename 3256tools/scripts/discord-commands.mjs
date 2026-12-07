// Registers the Discord bot's commands (/update, /link, and "Post to 3256tools" on a
// message). Run again whenever DISCORD_COMMANDS in lib/discord.ts changes:
//   npm run discord:commands
// Needs DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in .env.local. See docs/discord-bot.md.
import { DISCORD_COMMANDS } from "../lib/discord.ts";

const app = process.env.DISCORD_APPLICATION_ID;
const token = process.env.DISCORD_BOT_TOKEN;
if (!app || !token) {
  console.error("Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN in .env.local first.");
  process.exit(1);
}
const res = await fetch(`https://discord.com/api/v10/applications/${app}/commands`, {
  method: "PUT",
  headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify(DISCORD_COMMANDS),
});
const body = await res.json().catch(() => null);
if (!res.ok) {
  console.error(`Discord refused the commands (${res.status}):`, JSON.stringify(body, null, 2));
  process.exit(1);
}
console.log(`Registered: ${body.map((c) => c.name).join(", ")}`);
