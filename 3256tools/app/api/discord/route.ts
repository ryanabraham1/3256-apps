import { after } from "next/server";
import {
  COMMAND_NAMES,
  InteractionType,
  crossPostBody,
  discordToMarkdown,
  type DiscordUser,
  messageUrl,
  modalValues,
  postModal,
  postModalId,
  projectChoices,
  readPostModalId,
  reply,
  resolveDiscordTokens,
  signLinkToken,
  verifyDiscordRequest,
} from "@/lib/discord";
import {
  addProjectUpdate,
  discordLinkSecret,
  discordPublicKey,
  findProject,
  findProjects,
  memberForDiscord,
} from "@/lib/discord-server";
import { postDiscordUpdate } from "@/lib/work-updates";

// Discord's interactions endpoint (Developer Portal → General Information → Interactions
// Endpoint URL). Every request is signed by Discord; nothing here uses a browser session,
// so the proxy lets it through (lib/work-session.ts). Setup: docs/discord-bot.md.

type User = DiscordUser;
type Option = { name: string; value?: string; focused?: boolean };
type Interaction = {
  type: number;
  guild_id?: string;
  channel_id?: string;
  member?: { user: User };
  user?: User;
  data?: {
    name?: string;
    custom_id?: string;
    target_id?: string;
    options?: Option[];
    components?: Parameters<typeof modalValues>[0];
    resolved?: {
      users?: Record<string, User>;
      messages?: Record<string, { id: string; content?: string; author: User; mentions?: User[] }>;
    };
  };
};

const NOT_LINKED = "Link your Discord account to 3256tools first: run `/link`.";
const VIEW_ONLY = "Your 3256tools account has view-only access, so it can't post updates.";

export async function POST(request: Request) {
  const key = discordPublicKey();
  if (!key) return Response.json({ error: "Discord bot is not configured." }, { status: 503 });
  const body = await request.text();
  if (
    !verifyDiscordRequest(
      key,
      request.headers.get("x-signature-ed25519"),
      request.headers.get("x-signature-timestamp"),
      body,
    )
  )
    return new Response("Invalid request signature", { status: 401 });

  const interaction = JSON.parse(body) as Interaction;
  if (interaction.type === InteractionType.PING) return Response.json({ type: 1 });
  try {
    return Response.json(await handle(interaction, new URL(request.url).origin));
  } catch (e) {
    console.error("Discord interaction failed", e);
    return Response.json(reply("Something went wrong saving that. Try again, or post it on 3256tools."));
  }
}

async function handle(interaction: Interaction, origin: string) {
  const user = interaction.member?.user ?? interaction.user;
  const data = interaction.data;
  if (!user || !data) return reply("That command isn't supported here.");
  const option = (name: string) => data.options?.find((o) => o.name === name)?.value ?? "";
  const projectUrl = (id: string) => `${origin}/work/projects/${id}`;

  if (interaction.type === InteractionType.AUTOCOMPLETE) {
    // Only linked teammates see project names.
    const member = await memberForDiscord(user.id);
    const focused = data.options?.find((o) => o.focused)?.value ?? "";
    return { type: 8, data: { choices: member ? projectChoices(await findProjects(focused)) : [] } };
  }

  if (interaction.type === InteractionType.COMMAND && data.name === COMMAND_NAMES.link) {
    const token = signLinkToken(discordLinkSecret(), { id: user.id, name: user.global_name || user.username || user.id });
    return reply(
      `Open this link and sign in to 3256tools to link your Discord account (expires in 15 minutes, only works for you):\n${origin}/discord/link?token=${token}`,
    );
  }

  const member = await memberForDiscord(user.id);
  if (!member) return reply(NOT_LINKED);
  if (!member.canWrite) return reply(VIEW_ONLY);

  if (interaction.type === InteractionType.COMMAND && data.name === COMMAND_NAMES.update) {
    const text = discordToMarkdown(option("text"), {
      guildId: interaction.guild_id,
      users: Object.values(data.resolved?.users ?? {}),
    });
    const project = await findProject(option("project"));
    if (!project) return reply("Couldn't find that project. Pick one from the list as you type.");
    if (!text || text.length > 4000) return reply("Enter an update of 1–4,000 characters.");
    await addProjectUpdate(project.id, member, text);
    // Only the poster sees the reply, so it goes to the updates channel like a site update.
    // The text is sent as typed: Discord renders its own formatting.
    const typed = option("text").trim();
    after(() => postDiscordUpdate(project.title, member.name, typed));
    return reply(`Posted to **${project.title}**: <${projectUrl(project.id)}>`);
  }

  if (interaction.type === InteractionType.COMMAND && data.name === COMMAND_NAMES.post) {
    const message = data.target_id ? data.resolved?.messages?.[data.target_id] : undefined;
    if (!message) return reply("Couldn't read that message.");
    const projects = await findProjects();
    if (!projects.length) return reply("There are no active projects on 3256tools.");
    // Mentions and emoji shown as names in the form; formatting is converted on submit.
    const text = resolveDiscordTokens(message.content ?? "", { guildId: interaction.guild_id, users: message.mentions });
    return postModal(postModalId(message.id, message.author.id), projects, text);
  }

  if (interaction.type === InteractionType.MODAL_SUBMIT) {
    const target = readPostModalId(data.custom_id ?? "");
    if (!target || !interaction.guild_id || !interaction.channel_id) return reply("That form has expired. Try again.");
    const values = modalValues(data.components ?? []);
    const project = await findProject(values.project ?? "");
    const text = discordToMarkdown(values.text ?? "", { guildId: interaction.guild_id });
    if (!project) return reply("That project is no longer available.");
    if (!text) return reply("The update can't be empty.");
    // Credit whoever wrote the message when they have a linked account; otherwise whoever posted it.
    const author = target.authorId === user.id ? member : ((await memberForDiscord(target.authorId)) ?? member);
    const url = messageUrl(interaction.guild_id, interaction.channel_id, target.messageId);
    // Not sent to the updates webhook: the message is already in Discord.
    await addProjectUpdate(project.id, author, crossPostBody(text, url));
    return reply(`Posted to **${project.title}**${author === member ? "" : ` as ${author.name}`}: <${projectUrl(project.id)}>`);
  }

  return reply("That command isn't supported.");
}
