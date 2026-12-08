"use client";
import { useState } from "react";
import { deleteWorkUpdate, editWorkUpdate } from "@/app/work-actions";
import { dateLabel, type WorkEvent } from "@/lib/work";
import { Avatar } from "./collections";
import { RichText } from "./detail";
import { useWork } from "./work-provider";

function healthLabel(health: string) { return ({offTrack:"Off track", atRisk:"At risk", onTrack:"On track"} as Record<string,string>)[health] || health; }

/**
 * One project update (or comment) as a card. Used by a project's page and the team-wide Updates page,
 * so both offer Edit and Delete to the update's author and to admins.
 */
export function UpdateCard({ event: e, readOnly, project }: {
  event: WorkEvent; readOnly: boolean;
  /** On the team-wide Updates page: which project the update is about, as a link. */
  project?: { title: string; onOpen: () => void };
}) {
  const { user, refresh } = useWork();
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const canManage = e.type === "update" && !readOnly && (user.role === "admin" || e.actor_id === user.memberId);
  async function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setError("");
    const r = await fn();
    if (!r.ok) { setError(r.error ?? "Couldn't save. Please try again."); return; }
    // A changes-only read brings the edit in: the action touches the update's item, so its updates are resent.
    await refresh();
    setEditing(null); setDeleting(false);
  }
  return <article className="work-project-update">
    <div className="work-project-update-meta"><Avatar small name={e.actor} /><b>{e.actor}</b><span>{dateLabel(e.created_at)}</span>
      {canManage && editing === null && (deleting
        ? <span className="work-update-actions"><span className="work-muted">Delete this update?</span><button type="button" className="work-text-button" onClick={() => setDeleting(false)}>Keep</button><button type="button" className="work-text-button danger" onClick={() => run(() => deleteWorkUpdate(e.id))}>Delete</button></span>
        : <span className="work-update-actions"><button type="button" className="work-text-button" onClick={() => { setError(""); setEditing(e.body); }}>Edit</button><button type="button" className="work-text-button" onClick={() => { setError(""); setDeleting(true); }}>Delete</button></span>)}
    </div>
    {project && <button type="button" className="work-text-button" onClick={project.onOpen}>{project.title}</button>}
    {typeof e.data.health === "string" && <span className="work-health" data-health={healthLabel(e.data.health)}>{healthLabel(e.data.health)}</span>}
    {editing !== null
      ? <form className="work-update-composer" onSubmit={ev => { ev.preventDefault(); run(() => editWorkUpdate(e.id, editing)); }}><textarea autoFocus className="input" aria-label="Edit update" rows={6} required value={editing} onChange={ev => setEditing(ev.target.value)} /><div><button type="button" className="work-text-button" onClick={() => setEditing(null)}>Cancel</button><button className="btn btn-primary" disabled={!editing.trim()}>Save</button></div></form>
      : <RichText text={e.body} />}
    {error && (editing !== null || deleting) && <p className="work-error" role="alert">{error}</p>}
  </article>;
}
