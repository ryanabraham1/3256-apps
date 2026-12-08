import { after } from "next/server";
import { revalidatePath } from "next/cache";
import {
  COMMAND_NAMES,
  InteractionType,
  crossPostBody,
  deferredReply,
  type DiscordAttachment,
  discordToMarkdown,
  type DiscordUser,
  messageUrl,
  modalValues,
  postModal,
  postModalId,
  projectChoices,
  readPostModalId,
  readTaskModalId,
  reply,
  resolveDiscordTokens,
  signLinkToken,
  taskModal,
  taskModalId,
  verifyDiscordRequest,
} from "@/lib/discord";
import {
  addProjectUpdate,
  BATTERY_STATE_LABEL,
  createTask,
  discordLinkSecret,
  discordPublicKey,
  findBattery,
  findProject,
  findProjects,
  listBatteries,
  logRobotIssue,
  memberForDiscord,
  openTasks,
  setTaskBlocked,
  type DiscordMember,
} from "@/lib/discord-server";
import { changeBatteryState } from "@/lib/battery-state";
import { STATES, type BatteryState } from "@/lib/types";
import { postDiscordUpdate } from "@/lib/work-updates";
import { notifyAssignments, notifyRobotIssue } from "@/lib/discord-notify";
import { editReply, saveAttachments, savePendingPost, takePendingPost } from "@/lib/discord-posts";

// Discord's interactions endpoint (Developer Portal → General Information → Interactions
// Endpoint URL). Every request is signed by Discord; nothing here uses a browser session,
// so the proxy lets it through (lib/work-session.ts). Setup: docs/discord-bot.md.

type User = DiscordUser;
type Option = { name: string; value?: string | number; focused?: boolean };
type Interaction = {
  type: number;
  application_id?: string;
  token?: string;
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
      messages?: Record<
        string,
        { id: string; content?: string; author: User; mentions?: User[]; attachments?: DiscordAttachment[] }
      >;
    };
  };
};

const NOT_LINKED = "Link your Discord account to 3256tools first: run `/link`.";
const VIEW_ONLY = "Your 3256tools account has view-only access, so it can't change anything.";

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
    const message = e instanceof Error && e.message ? ` (${e.message.slice(0, 200)})` : "";
    return Response.json(reply(`Something went wrong saving that${message}. Try again, or use 3256tools.`));
  }
}

type Context = {
  interaction: Interaction;
  user: User;
  data: NonNullable<Interaction["data"]>;
  member: DiscordMember;
  origin: string;
  option: (name: string) => string;
};

async function handle(interaction: Interaction, origin: string) {
  const user = interaction.member?.user ?? interaction.user;
  const data = interaction.data;
  if (!user || !data) return reply("That command isn't supported here.");
  const option = (name: string) => String(data.options?.find((o) => o.name === name)?.value ?? "");

  if (interaction.type === InteractionType.COMMAND && data.name === COMMAND_NAMES.link) {
    const token = signLinkToken(discordLinkSecret(), { id: user.id, name: user.global_name || user.username || user.id });
    return reply(
      `Open this link and sign in to 3256tools to link your Discord account (expires in 15 minutes, only works for you):\n${origin}/discord/link?token=${token}`,
    );
  }

  const member = await memberForDiscord(user.id);
  // Only linked teammates see project, task and battery names.
  if (interaction.type === InteractionType.AUTOCOMPLETE) return autocomplete(data, member);
  if (!member) return reply(NOT_LINKED);
  const ctx: Context = { interaction, user, data, member, origin, option };

  if (interaction.type === InteractionType.COMMAND) {
    switch (data.name) {
      case COMMAND_NAMES.myTasks:
        return myTasks(ctx);
      case COMMAND_NAMES.battery:
        return battery(ctx);
    }
  }
  // Everything else changes something.
  if (!member.canWrite) return reply(VIEW_ONLY);
  if (interaction.type === InteractionType.COMMAND) {
    switch (data.name) {
      case COMMAND_NAMES.update:
        return update(ctx);
      case COMMAND_NAMES.post:
        return postForm(ctx);
      case COMMAND_NAMES.task:
        return task(ctx);
      case COMMAND_NAMES.makeTask:
        return taskForm(ctx);
      case COMMAND_NAMES.blocked:
        return blocked(ctx);
      case COMMAND_NAMES.robotIssue:
        return robotIssue(ctx);
    }
  }
  if (interaction.type === InteractionType.MODAL_SUBMIT) {
    if (readPostModalId(data.custom_id ?? "")) return postSubmit(ctx);
    if (readTaskModalId(data.custom_id ?? "")) return taskSubmit(ctx);
  }
  return reply("That command isn't supported.");
}

async function autocomplete(data: Context["data"], member: DiscordMember | null) {
  const focused = data.options?.find((o) => o.focused);
  const query = String(focused?.value ?? "");
  const choices = (list: { name: string; value: string }[]) => ({ type: 8, data: { choices: list.slice(0, 25) } });
  if (!member || !focused) return choices([]);
  if (focused.name === "task") {
    const tasks = await openTasks(member.memberId, { query });
    return choices(tasks.map((t) => ({ name: `${t.code} ${t.title}`.slice(0, 100), value: t.id })));
  }
  if (focused.name === "battery") {
    const batteries = await listBatteries(query);
    return choices(batteries.map((b) => ({ name: `${b.name} (${BATTERY_STATE_LABEL[b.state]})`.slice(0, 100), value: b.id })));
  }
  return choices(projectChoices(await findProjects(query)));
}

const taskUrl = (origin: string, id: string) => `${origin}/work/issues/${id}`;
const projectUrl = (origin: string, id: string) => `${origin}/work/projects/${id}`;

// ── Project updates ──

async function update({ interaction, data, member, origin, option }: Context) {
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
  return reply(`Posted to **${project.title}**: <${projectUrl(origin, project.id)}>`);
}

async function postForm({ interaction, data, user }: Context) {
  const message = data.target_id ? data.resolved?.messages?.[data.target_id] : undefined;
  if (!message) return reply("Couldn't read that message.");
  const projects = await findProjects();
  if (!projects.length) return reply("There are no active projects on 3256tools.");
  // Mentions and emoji as names; formatting is converted when it's posted.
  const text = resolveDiscordTokens(message.content ?? "", { guildId: interaction.guild_id, users: message.mentions });
  const attachments = message.attachments ?? [];
  if (!text.trim() && !attachments.length) return reply("That message has nothing to post.");
  // The form can only carry an id, so the message waits in storage until it's submitted.
  await savePendingPost(message.id, user.id, { text, attachments });
  return postModal(postModalId(message.id, message.author.id), projects, text, attachments.length);
}

async function postSubmit({ interaction, data, user, member, origin }: Context) {
  const target = readPostModalId(data.custom_id ?? "");
  if (!target || !interaction.guild_id || !interaction.channel_id) return reply("That form has expired. Try again.");
  const project = await findProject(modalValues(data.components ?? []).project ?? "");
  if (!project) return reply("That project is no longer available.");
  const pending = await takePendingPost(target.messageId, user.id);
  if (!pending) return reply("That form has expired. Use Post to 3256tools on the message again.");
  const text = discordToMarkdown(pending.text, { guildId: interaction.guild_id });
  // Credit whoever wrote the message when they have a linked account; otherwise whoever posted it.
  const author = target.authorId === user.id ? member : ((await memberForDiscord(target.authorId)) ?? member);
  const url = messageUrl(interaction.guild_id, interaction.channel_id, target.messageId);
  const done = (skipped = 0) =>
    `Posted to **${project.title}**${author === member ? "" : ` as ${author.name}`}: <${projectUrl(origin, project.id)}>` +
    (skipped ? `\n${skipped} attachment${skipped === 1 ? "" : "s"} couldn't be copied (too big or unavailable).` : "");
  // Not sent to the updates webhook: the message is already in Discord.
  if (!pending.attachments.length) {
    await addProjectUpdate(project.id, author, crossPostBody(text, url));
    return reply(done());
  }
  // Copying files can take longer than Discord waits, so answer now and fill the reply in after.
  const { application_id: appId, token } = interaction;
  if (!appId || !token) return reply("That form has expired. Try again.");
  after(async () => {
    try {
      const { saved, skipped } = await saveAttachments(pending.attachments);
      if (!text && !saved.length) return editReply(appId, token, "Couldn't copy the attachments, so nothing was posted.");
      await addProjectUpdate(project.id, author, crossPostBody(text, url, saved));
      await editReply(appId, token, done(skipped));
    } catch (e) {
      console.error("Discord post failed", e);
      await editReply(appId, token, "Something went wrong saving that. Try again, or use 3256tools.");
    }
  });
  return deferredReply();
}

// ── Tasks ──

/** The linked member for a Discord user picked as assignee, or a reply explaining why not. */
async function assigneeFor(discordId: string) {
  if (!discordId) return { id: undefined };
  const assignee = await memberForDiscord(discordId);
  if (!assignee) return { error: reply("That person hasn't linked their Discord account (`/link`), so they can't be assigned yet.") };
  return { id: assignee.memberId };
}

async function task({ interaction, data, member, origin, option }: Context) {
  const title = option("title").trim();
  if (!title) return reply("Enter a title.");
  let projectId: string | undefined;
  if (option("project")) {
    const project = await findProject(option("project"));
    if (!project) return reply("Couldn't find that project. Pick one from the list as you type.");
    projectId = project.id;
  }
  const assignee = await assigneeFor(option("assignee"));
  if (assignee.error) return assignee.error;
  const details = option("details")
    ? discordToMarkdown(option("details"), { guildId: interaction.guild_id, users: Object.values(data.resolved?.users ?? {}) })
    : undefined;
  const priority = Number(option("priority")) || 0;
  const created = await createTask(member, { title, projectId, assigneeId: assignee.id, priority, description: details });
  after(() => notifyAssignments([created.item], member));
  return reply(`Created **${created.code}** ${created.title}: <${taskUrl(origin, created.id)}>`);
}

async function taskForm({ interaction, data }: Context) {
  const message = data.target_id ? data.resolved?.messages?.[data.target_id] : undefined;
  if (!message) return reply("Couldn't read that message.");
  const text = resolveDiscordTokens(message.content ?? "", { guildId: interaction.guild_id, users: message.mentions });
  return taskModal(taskModalId(message.id), await findProjects(), text);
}

async function taskSubmit({ interaction, data, member, origin }: Context) {
  const target = readTaskModalId(data.custom_id ?? "");
  if (!target || !interaction.guild_id || !interaction.channel_id) return reply("That form has expired. Try again.");
  const values = modalValues(data.components ?? []);
  const title = (values.title ?? "").trim();
  if (!title) return reply("Enter a title.");
  let projectId: string | undefined;
  if (values.project) {
    const project = await findProject(values.project);
    if (!project) return reply("That project is no longer available.");
    projectId = project.id;
  }
  const assignee = await assigneeFor(values.assignee ?? "");
  if (assignee.error) return assignee.error;
  const url = messageUrl(interaction.guild_id, interaction.channel_id, target.messageId);
  const details = discordToMarkdown(values.details ?? "", { guildId: interaction.guild_id });
  const created = await createTask(member, {
    title,
    projectId,
    assigneeId: assignee.id,
    description: details ? crossPostBody(details, url) : `[View on Discord](${url})`,
  });
  after(() => notifyAssignments([created.item], member));
  return reply(`Created **${created.code}** ${created.title}: <${taskUrl(origin, created.id)}>`);
}

async function blocked({ member, origin, option }: Context) {
  const reason = option("reason").trim();
  const result = await setTaskBlocked(member, option("task"), reason);
  if (!result) return reply("Couldn't find that task. Pick one from the list as you type.");
  return reply(
    reason
      ? `**${result.code}** ${result.title} is blocked: ${reason}\n<${taskUrl(origin, result.id)}>`
      : `**${result.code}** ${result.title} is no longer blocked.\n<${taskUrl(origin, result.id)}>`,
  );
}

const PRIORITY_MARK = ["", "🔴 ", "🟠 ", "🟡 ", "⚪ "];

async function myTasks({ member, origin }: Context) {
  const tasks = await openTasks(member.memberId, { mineOnly: true });
  if (!tasks.length) return reply("You have no open tasks. 🎉");
  const lines = tasks.slice(0, 15).map((t) => {
    const due = t.data.due ? ` · due ${t.data.due}` : "";
    const stuck = t.data.blocked?.trim() ? ` · ⛔ ${t.data.blocked.trim().slice(0, 80)}` : "";
    return `${PRIORITY_MARK[t.data.priority ?? 0] ?? ""}[${t.code}](<${taskUrl(origin, t.id)}>) ${t.title}${due}${stuck}`;
  });
  const more = tasks.length > 15 ? `\n…and ${tasks.length - 15} more: <${origin}/work/my-issues>` : "";
  return reply(`**Your open tasks (${tasks.length})**\n${lines.join("\n")}${more}`);
}

// ── Pit ──

async function robotIssue({ member, origin, option }: Context) {
  const title = option("title").trim();
  if (!title) return reply("Say what went wrong.");
  const issue = await logRobotIssue(member, {
    title,
    severity: option("severity"),
    area: option("area"),
    match: option("match"),
    details: option("details"),
  });
  revalidatePath("/", "layout"); // like the pit pages' own saves
  after(() => notifyRobotIssue(issue));
  return reply(`Logged robot issue **${issue.title}** (${issue.severity}): <${origin}/pit/problems>`);
}

async function battery({ member, option }: Context) {
  const to = option("state") as BatteryState | "";
  if (!option("battery")) {
    if (to) return reply("Pick which battery to change.");
    const all = await listBatteries();
    if (!all.length) return reply("No batteries yet.");
    const lines = STATES.flatMap((state) => {
      const names = all.filter((b) => b.state === state).map((b) => b.name);
      return names.length ? [`**${BATTERY_STATE_LABEL[state]}** (${names.length}): ${names.join(", ")}`] : [];
    });
    return reply(lines.join("\n"));
  }
  const b = await findBattery(option("battery"));
  if (!b) return reply("Couldn't find that battery. Pick one from the list as you type.");
  if (!to) return reply(`**${b.name}** is ${BATTERY_STATE_LABEL[b.state].toLowerCase()}.`);
  if (!member.canWrite) return reply(VIEW_ONLY);
  if (!STATES.includes(to)) return reply("Pick a state from the list.");
  if (b.state === to) return reply(`**${b.name}** is already ${BATTERY_STATE_LABEL[to].toLowerCase()}.`);
  await changeBatteryState(b.id, to);
  revalidatePath("/", "layout"); // like the battery pages' own saves
  return reply(`**${b.name}**: ${BATTERY_STATE_LABEL[b.state]} → **${BATTERY_STATE_LABEL[to]}**`);
}
