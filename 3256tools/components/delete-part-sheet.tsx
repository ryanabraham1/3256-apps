"use client";

import { useState } from "react";
import { deletePart, deleteParts } from "@/app/parts-actions";
import type { FabPart } from "@/lib/parts";
import { count } from "@/lib/pick";
import { ErrorText, useFabAction } from "./fab-ui";
import { Sheet } from "./sheet";

export function DeletePartSheet({
  part,
  onClose,
  onDeleted,
}: {
  part: Pick<FabPart, "id" | "name" | "onshape_key">;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const removal = useFabAction(
    (fd) => deletePart(fd).catch(() => ({ ok: false, error: "Couldn't delete the part. Check your connection and try again." })),
    () => {
      onDeleted();
      onClose();
    },
  );

  function cancel() {
    if (!removal.pending) onClose();
  }

  return (
    <Sheet open onClose={cancel} title="Delete part?">
      <div className="flex flex-col gap-3">
        <p className="text-sm break-words">
          This permanently deletes <strong>{part.name}</strong> and its attached files and history.
        </p>
        {part.onshape_key && <p className="text-sm">A future Onshape sync can add this part again.</p>}
        <ErrorText error={removal.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-ghost" disabled={removal.pending} onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="btn btn-danger" disabled={removal.pending} onClick={() => removal.call({ id: part.id })}>
            {removal.pending ? "Deleting…" : "Delete part"}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/** Confirm, then delete several picked parts (tracker rows or BOM lines) and their files. */
export function DeletePartsSheet({
  parts,
  noun = "part",
  onClose,
  onDeleted,
}: {
  parts: Pick<FabPart, "id" | "name" | "onshape_key">[];
  /** what to call them: "part" on the tracker, "line" on the BOM */
  noun?: string;
  onClose: () => void;
  onDeleted: (ids: string[]) => void;
}) {
  // the list as it was when the sheet opened, so a refresh behind it can't change what gets deleted
  const [list] = useState(parts);
  const ids = list.map((p) => p.id);
  const removal = useFabAction(
    (fd) => deleteParts(fd).catch(() => ({ ok: false as const, error: `Couldn't delete the ${noun}s. Check your connection and try again.` })),
    () => {
      onDeleted(ids);
      onClose();
    },
  );
  const fromOnshape = list.filter((p) => p.onshape_key).length;
  const cancel = () => {
    if (!removal.pending) onClose();
  };
  return (
    <Sheet open onClose={cancel} title={`Delete ${count(list.length, noun)}?`}>
      <div className="flex flex-col gap-3">
        <p className="text-sm">This permanently deletes these {noun}s and their attached files and history:</p>
        <ul className="text-sm list-disc pl-5 max-h-48 overflow-auto break-words">
          {list.slice(0, 50).map((p) => (
            <li key={p.id}>{p.name}</li>
          ))}
          {list.length > 50 && <li>and {list.length - 50} more</li>}
        </ul>
        {fromOnshape > 0 && <p className="text-sm">A future Onshape sync can add the {count(fromOnshape, "Onshape part")} back.</p>}
        <ErrorText error={removal.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-ghost" disabled={removal.pending} onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="btn btn-danger" disabled={removal.pending || !list.length} onClick={() => removal.call({ ids: ids.join(",") })}>
            {removal.pending ? "Deleting…" : `Delete ${count(list.length, noun)}`}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
