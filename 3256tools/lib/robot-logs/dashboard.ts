type Json = Record<string, unknown>;
const object = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const kinds = new Set("graph field2d field3d table console stats swerve mechanism joysticks metadata video points".split(" "));
function options(v: unknown) {
  return v === undefined || (object(v) && Object.values(v).every((x) => typeof x === "string" || typeof x === "boolean" || Number.isFinite(x)));
}

// Only share plain view configuration. No log buffers, arbitrary file paths or recursive structures.
export function isDashboard(d: unknown): d is Json & { name: string } {
  if (!object(d) || typeof d.name !== "string" || !d.name.trim() || d.name.length > 120 || !object(d.panes)) return false;
  if (typeof d.id !== "string" || (d.folder !== undefined && typeof d.folder !== "string") || (d.color !== undefined && typeof d.color !== "string")) return false;
  const ids = new Set(Object.keys(d.panes));
  if (ids.size > 100) return false;
  for (const [id, pane] of Object.entries(d.panes)) {
    if (!/^pane-[a-zA-Z0-9_-]+$/.test(id) || !object(pane) || pane.id !== id || typeof pane.kind !== "string" || !kinds.has(pane.kind)) return false;
    if ((pane.title !== undefined && typeof pane.title !== "string") || !options(pane.options) || !Array.isArray(pane.signals)) return false;
    for (const signal of pane.signals) {
      if (!object(signal) || typeof signal.id !== "string" || !options(signal.options)) return false;
      if (Object.entries(signal).some(([k,v]) => k !== "options" && typeof v !== "string" && typeof v !== "boolean")) return false;
    }
  }
  function tile(t: unknown, depth: number): boolean {
    if (!object(t) || depth > 32) return false;
    if (t.type === "pane") return typeof t.pane === "string" && ids.delete(t.pane);
    return t.type === "split" && (t.dir === "row" || t.dir === "column") && Array.isArray(t.children)
      && t.children.length >= 2 && Array.isArray(t.sizes) && t.sizes.length === t.children.length
      && t.sizes.every((size) => Number.isFinite(size) && size > 0) && t.children.every((c) => tile(c, depth + 1));
  }
  return (d.root === null || tile(d.root, 0)) && ids.size === 0;
}
