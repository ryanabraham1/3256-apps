"use client";
/**
 * Folders in the team library: moving recordings, renaming and deleting folders, and the dialog
 * for each. Edits show at once and are undone with a message if the server refuses them.
 *
 * Mayhem's Team cloud list (app/src/suite/logs/LogsPage.tsx and logFolders.ts there) behaves the
 * same; change both together.
 */
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  countsAfterMove,
  countsAfterRename,
  inFolder,
  LOG_DRAG_TYPE,
  MAX_FOLDER_LENGTH,
  normalizeFolder,
  renamedFolder,
  renameProblem,
  type FolderCount,
} from "@/lib/robot-logs/folders";

export interface FiledLog {
  sha256: string;
  name: string;
  folder?: string | null;
}
type Request = (url: string, init?: RequestInit) => Promise<{ moved?: number }>;
const COLLAPSED_KEY = "robot-logs.collapsed-folders.v1";
const BATCH = 100;

function readCollapsed(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

/** Moving recordings between folders and renaming folders, applied at once and undone if refused. */
export function useFolderEdits<T extends FiledLog>({
  logs,
  setLogs,
  folders,
  setFolders,
  request,
  fail,
  done,
}: {
  logs: T[];
  setLogs: (update: (logs: T[]) => T[]) => void;
  folders: FolderCount[];
  setFolders: (folders: FolderCount[]) => void;
  request: Request;
  fail: (message: string) => void;
  done: (message: string) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  // Read after mounting: the server render has no saved state.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setCollapsed(readCollapsed()), []);
  const saveCollapsed = (next: Set<string>) => {
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
    } catch {}
  };
  const toggle = (path: string) => {
    const next = new Set(collapsed);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    saveCollapsed(next);
  };
  // The latest values, so a failed save restores what was there just before it.
  const latest = useRef({ logs, folders });
  useEffect(() => {
    latest.current = { logs, folders };
  });

  const move = useCallback(
    async (ids: string[], folder: string | null) => {
      const before = new Map(latest.current.logs.filter((l) => ids.includes(l.sha256)).map((l) => [l.sha256, l.folder ?? null]));
      const changed = ids.filter((id) => before.get(id) !== folder);
      if (!changed.length) return;
      const countsBefore = latest.current.folders;
      setLogs((all) => all.map((l) => (changed.includes(l.sha256) ? { ...l, folder } : l)));
      setFolders(countsAfterMove(countsBefore, changed.map((id) => ({ from: before.get(id) ?? null, to: folder }))));
      const what = changed.length === 1 ? (latest.current.logs.find((l) => l.sha256 === changed[0])?.name ?? "the recording") : `${changed.length} recordings`;
      try {
        for (let i = 0; i < changed.length; i += BATCH)
          await request("/api/robot-logs", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ids: changed.slice(i, i + BATCH), folder }),
          });
        done(folder ? `Moved ${what} to ${folder}.` : `Removed ${what} from its folder.`);
      } catch (e) {
        setLogs((all) => all.map((l) => (before.has(l.sha256) && l.folder === folder ? { ...l, folder: before.get(l.sha256) } : l)));
        setFolders(countsBefore);
        fail(`Couldn't move ${what}: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [request, setLogs, setFolders, fail, done],
  );

  /** Renames folder `from` (and the folders inside it) to `to`; null deletes it, leaving its recordings unfiled. */
  const rename = useCallback(
    async (from: string, to: string | null) => {
      if (from === to) return;
      const before = new Map(latest.current.logs.filter((l) => inFolder(l.folder, from)).map((l) => [l.sha256, l.folder ?? null]));
      const countsBefore = latest.current.folders;
      const collapsedBefore = collapsed;
      setLogs((all) => all.map((l) => (before.has(l.sha256) ? { ...l, folder: renamedFolder(l.folder, from, to) } : l)));
      setFolders(countsAfterRename(countsBefore, from, to));
      // "" is the unfiled group's key.
      saveCollapsed(new Set([...collapsed].map((c) => (c === "" ? c : renamedFolder(c, from, to))).filter((c): c is string => c !== null)));
      try {
        await request("/api/robot-logs/folders", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ from, to }),
        });
        done(to ? `Renamed ${from} to ${to}.` : `Deleted the folder ${from}. Its recordings are unfiled.`);
      } catch (e) {
        setLogs((all) => all.map((l) => (before.has(l.sha256) ? { ...l, folder: before.get(l.sha256) } : l)));
        setFolders(countsBefore);
        saveCollapsed(collapsedBefore);
        fail(`Couldn't ${to ? "rename" : "delete"} the folder ${from}: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [request, setLogs, setFolders, fail, done, collapsed],
  );
  return { collapsed, toggle, move, rename };
}

export type FolderDialogState =
  | { kind: "move"; ids: string[]; label: string; current: string | null }
  | { kind: "rename"; path: string }
  | { kind: "delete"; path: string; total: number };

/** "Move to folder…", "Rename folder…" and "Delete folder…". */
export function FolderDialog({
  state,
  folders,
  onClose,
  onMove,
  onRename,
}: {
  state: FolderDialogState;
  /** Every folder in use, for suggestions and the length check when renaming. */
  folders: string[];
  onClose: () => void;
  onMove: (ids: string[], folder: string | null) => void;
  onRename: (from: string, to: string | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(state.kind === "move" ? (state.current ?? "") : state.kind === "rename" ? state.path : "");
  useEffect(() => {
    const element = dialog.current;
    element?.showModal?.();
    return () => element?.close?.();
  }, []);
  let target: string | null = null;
  let problem = "";
  try {
    target = normalizeFolder(value);
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  if (!problem && state.kind === "rename") {
    if (!target) problem = "Name the folder.";
    else problem = renameProblem(folders, state.path, target);
  }
  const submit = () => {
    if (problem) return;
    if (state.kind === "move") onMove(state.ids, target);
    else if (state.kind === "rename") onRename(state.path, target);
    else onRename(state.path, null);
    onClose();
  };
  const title =
    state.kind === "move" ? `Move ${state.label} to a folder` : state.kind === "rename" ? `Rename ${state.path}` : `Delete the folder ${state.path}?`;
  let body: ReactNode;
  if (state.kind === "delete")
    body = (
      <p className="rl-note">
        Its {state.total === 1 ? "recording" : `${state.total} recordings`}, and those in folders inside it, become unfiled.
        No recordings are deleted.
      </p>
    );
  else
    body = (
      <label>
        <span className="label">{state.kind === "move" ? "Folder" : "New name"}</span>
        <input
          className="input"
          autoFocus
          list="rl-folder-names"
          maxLength={MAX_FOLDER_LENGTH + 20}
          placeholder="e.g. Week 2/Quals"
          aria-label={state.kind === "move" ? "Folder name" : "New folder name"}
          aria-invalid={!!problem}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <datalist id="rl-folder-names">
          {folders.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
        <span className="rl-note">
          {problem || (state.kind === "move" ? "Pick a folder or type a new one. Use / for a folder inside another." : "Folders inside it keep their place.")}
        </span>
      </label>
    );
  return (
    <dialog ref={dialog} className="rl-dialog rl-folder-dialog" aria-label={title} onCancel={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <header className="rl-dialog-head">
          <div>
            <h2>{title}</h2>
          </div>
          <button type="button" className="rl-dialog-close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        {body}
        <div className="rl-dialog-actions">
          {state.kind === "move" && state.current && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                onMove(state.ids, null);
                onClose();
              }}
            >
              Remove from folder
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          {state.kind === "delete" ? (
            <button className="btn btn-danger">Delete folder</button>
          ) : (
            <button className="btn btn-primary" disabled={!!problem}>
              {state.kind === "move" ? (target ? "Move" : "Leave unfiled") : "Rename"}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}

/** A folder's header in the library: opens and closes it, takes dropped recordings, and has the folder's menu. */
export function FolderHeader({
  path,
  label,
  total,
  open,
  toggle,
  onDropLogs,
  rename,
  remove,
}: {
  path: string | null;
  label: string;
  total: number;
  open: boolean;
  toggle: () => void;
  onDropLogs: (ids: string[]) => void;
  rename?: () => void;
  remove?: () => void;
}) {
  const [over, setOver] = useState(false);
  const [menu, setMenu] = useState(false);
  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(LOG_DRAG_TYPE);
  return (
    <div
      className={`rl-folder-head ${over ? "is-drop" : ""}`}
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const ids = e.dataTransfer.getData(LOG_DRAG_TYPE).split(",").filter(Boolean);
        if (ids.length) onDropLogs(ids);
      }}
    >
      <button
        className="rl-folder-toggle"
        aria-expanded={open}
        aria-label={`${path ?? "Unfiled"}, ${total} ${total === 1 ? "recording" : "recordings"}`}
        title={path ?? "Recordings in no folder"}
        onClick={toggle}
      >
        <span className="rl-folder-chevron" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        <span className="rl-folder-name">{label}</span>
        <span className="rl-day-count">· {total}</span>
      </button>
      {path && rename && remove && (
        <div className="rl-folder-menu">
          <button className="rl-folder-more" aria-label={`Folder actions for ${path}`} aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            ⋯
          </button>
          {menu && (
            <div className="rl-folder-popover" role="menu" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setMenu(false)}>
              <button role="menuitem" autoFocus onClick={() => (setMenu(false), rename())}>
                Rename folder…
              </button>
              <button role="menuitem" className="is-danger" onClick={() => (setMenu(false), remove())}>
                Delete folder…
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
