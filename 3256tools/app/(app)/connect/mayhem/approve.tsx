"use client";
import { useState, useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

/** Approve or cancel Mayhem's sign-in; either way the browser goes back to Mayhem's loopback address. */
export function ApproveMayhem({
  state,
  codeChallenge,
  redirectUri,
  device: suggested,
  user,
}: {
  state: string;
  codeChallenge: string;
  redirectUri: string;
  device: string;
  user: { name: string; email: string };
}) {
  const [device, setDevice] = useState(suggested);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<"approved" | "cancelled" | null>(null);
  // Until React has hydrated, a click would submit the bare form and drop the sign-in link.
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const answer = async (approve: boolean) => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/robot-logs/authorize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ approve, dashboards: true, state, codeChallenge, codeChallengeMethod: "S256", redirectUri, device }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || typeof body.redirect !== "string") throw new Error(body.error || `Request failed (${response.status})`);
      setDone(approve ? "approved" : "cancelled");
      location.assign(body.redirect);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  if (done)
    return (
      <div className="card p-5" role="status">
        <p>{done === "approved" ? "Approved. Mayhem is finishing the sign-in; you can return to it." : "Cancelled. Mayhem was not connected."}</p>
      </div>
    );
  return (
    <form
      className="card p-5 flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void answer(true);
      }}
    >
      <p className="text-lg">
        <strong>Mayhem on this computer</strong> wants to read and upload robot logs for team 3256.
      </p>
      <ul className="list-disc pl-5 text-sm" style={{ color: "var(--muted)" }}>
        <li>It can list and download the team&apos;s robot logs, and upload new ones.</li>
        <li>It can sync your Studio dashboards and share them with the team when you choose. It cannot delete logs.</li>
        <li>
          It acts as {user.name} ({user.email}). Revoke it any time from Logs › Connect Mayhem.
        </li>
      </ul>
      <label className="flex flex-col gap-1">
        <span className="label">Name this computer</span>
        <input
          className="input"
          maxLength={60}
          value={device}
          onChange={(e) => setDevice(e.target.value)}
          aria-describedby="device-hint"
        />
        <span id="device-hint" className="text-xs" style={{ color: "var(--muted)" }}>
          Shown in the list of connected devices and next to the logs it uploads.
        </span>
      </label>
      {error && (
        <p role="alert" style={{ color: "var(--bad)" }}>
          {error}
        </p>
      )}
      <div className="flex gap-2 justify-end">
        <button type="button" className="btn btn-ghost" disabled={busy || !hydrated} onClick={() => void answer(false)}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={busy || !hydrated || !device.trim()}>
          Approve
        </button>
      </div>
      <p className="text-xs" style={{ color: "var(--muted)" }}>
        Only approve if you just chose Sign in with 3256 Tools in Mayhem on this computer.
      </p>
    </form>
  );
}
