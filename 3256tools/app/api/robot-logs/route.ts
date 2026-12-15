import { supabaseAdmin } from "@/lib/supabase";
import {
  LOG_BUCKET,
  MAX_LOG_BYTES,
  logPath,
  maxStoredBytes,
  organizeAuth,
  readAuth,
  smallJSON,
  uploadAuth,
  validHash,
} from "@/lib/robot-logs/access";
import { SHARED_VERSION } from "@/lib/robot-logs/shared";
import { normalizeFolder, type FolderCount } from "@/lib/robot-logs/folders";
export const runtime = "nodejs";
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
/** Every folder in use with its count of ready recordings; none before the folders migration. */
async function folderCounts(db: ReturnType<typeof supabaseAdmin>): Promise<FolderCount[]> {
  try {
    const { data, error } = await db.rpc("robot_log_folders");
    if (error || !Array.isArray(data)) return [];
    return (data as { folder: string; logs: number | string }[]).map((row) => ({ name: row.folder, count: Number(row.logs) }));
  } catch {
    return [];
  }
}
export async function GET(request: Request) {
  if (!(await readAuth(request)))
    return json({ error: "Team sign-in or a device token is required" }, 401);
  const params = new URL(request.url).searchParams;
  const before = params.get("before");
  if (before && !Number.isFinite(Date.parse(before)))
    return json({ error: "Invalid page cursor" }, 400);
  // ?folder= lists one folder's recordings (not its subfolders'), for a folder whose older ones aren't loaded.
  let folder: string | null = null;
  try {
    folder = params.has("folder") ? normalizeFolder(params.get("folder")) : null;
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Invalid folder" }, 400);
  }
  if (params.has("folder") && !folder) return json({ error: "Name the folder to list" }, 400);
  try {
    const db = supabaseAdmin();
    const page = (columns: string) => {
      let query = db
        .from("robot_logs")
        .select(columns)
        .eq("status", "ready")
        .order("created_at", { ascending: false })
        .limit(100);
      if (before) query = query.lt("created_at", before);
      if (folder) query = query.eq("folder", folder);
      return query;
    };
    // Include folders, the uploading device and compaction details when those migrations are present.
    let { data, error } = await page(
      "sha256,name,size,created_at,stored_size,source_sha256,source_size,folder,device:robot_log_devices(name)",
    );
    // Without the folders migration there are no folders to list.
    if (error && folder) return json({ logs: [], verdicts: {}, next: null, folders: [] });
    if (error) ({ data, error } = await page(
      "sha256,name,size,created_at,stored_size,source_sha256,source_size,device:robot_log_devices(name)",
    ));
    if (error) ({ data, error } = await page("sha256,name,size,created_at,device:robot_log_devices(name)"));
    if (error) ({ data, error } = await page("sha256,name,size,created_at"));
    if (error)
      return json(
        {
          error:
            "Log library is unavailable. Check the robot-log database migration.",
        },
        503,
      );
    // Each log's shared verdict (lib/robot-logs/shared.ts), so the list shows it without opening the log.
    // A few numbers per log; nothing when the analyses migration isn't applied yet.
    const hashes = ((data ?? []) as unknown as { sha256: string }[]).map((l) => l.sha256);
    const verdicts: Record<string, { errors: number; warnings: number; minVoltage?: number; duration: number }> = {};
    if (hashes.length)
      try {
        const { data: rows } = await supabaseAdmin()
          .from("robot_log_analyses")
          .select("sha256,errors,warnings,min_voltage,duration")
          .eq("version", SHARED_VERSION)
          .in("sha256", hashes);
        for (const r of rows ?? [])
          verdicts[r.sha256] = { errors: r.errors, warnings: r.warnings, minVoltage: r.min_voltage ?? undefined, duration: r.duration };
      } catch {
        /* The list still works without verdicts. */
      }
    return json({
      logs: data ?? [],
      verdicts,
      next: data?.length === 100 ? (data.at(-1) as unknown as { created_at: string }).created_at : null,
      folders: await folderCounts(db),
    });
  } catch {
    return json({ error: "Log storage is not configured." }, 503);
  }
}
export async function POST(request: Request) {
  const auth = await uploadAuth(request);
  if (!auth)
    return json(
      { error: "Team sign-in or a valid device upload token is required" },
      401,
    );
  let body: Record<string, unknown>;
  try {
    body = await smallJSON(request);
  } catch {
    return json({ error: "Expected valid upload metadata under 8 KB" }, 400);
  }
  if (!validHash(body.sha256))
    return json({ error: "Expected a lowercase SHA-256 hash" }, 400);
  const hash = body.sha256;
  if (
    body.complete !== true &&
    (typeof body.name !== "string" ||
      !body.name.toLowerCase().endsWith(".wpilog") ||
      body.name.length > 200 ||
      /[\x00-\x1f/\\]/.test(body.name) ||
      !Number.isSafeInteger(body.size) ||
      Number(body.size) < 12 ||
      Number(body.size) > MAX_LOG_BYTES)
  )
    return json(
      {
        error:
          "Expected a WPILOG filename and a size between 12 bytes and 250 MB",
      },
      400,
    );
  // What is stored: the WPILOG itself, or (Mayhem, and this site's viewer) a gzipped copy.
  const encoding = body.encoding === "gzip" ? "gzip" : "identity";
  const storedSize = encoding === "gzip" ? body.storedSize : body.size;
  if (body.complete !== true && (!Number.isSafeInteger(storedSize) || Number(storedSize) < 12 || Number(storedSize) > MAX_LOG_BYTES))
    return json({ error: "Expected the stored (compressed) size" }, 400);
  const limit = maxStoredBytes();
  if (body.complete !== true && Number(storedSize) > limit)
    return json(
      {
        error: `This upload is ${mb(Number(storedSize))} and the team website keeps uploads under ${mb(limit)}. In Mayhem choose Light upload detail, or ask an admin to raise ROBOT_LOG_MAX_STORED_MB.`,
        maxStoredBytes: limit,
      },
      413,
    );
  // Optional: the folder a new recording goes into (Mayhem's upload folder).
  let folder: string | null = null;
  try {
    folder = normalizeFolder(body.folder);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Invalid folder" }, 400);
  }
  const source = validHash(body.sourceSha256) ? body.sourceSha256 : null;
  const sourceSize = Number.isSafeInteger(body.sourceSize) && Number(body.sourceSize) > 0 ? Number(body.sourceSize) : null;
  try {
    const db = supabaseAdmin(),
      storage = db.storage.from(LOG_BUCKET);
    /** The library row, with its stored size when the compaction migration is present. */
    const readRow = async () => {
      const full = await db.from("robot_logs").select("size,status,stored_size").eq("sha256", hash).maybeSingle();
      if (!full.error) return full;
      return db.from("robot_logs").select("size,status").eq("sha256", hash).maybeSingle();
    };
    const storedOf = (row: { size: number; stored_size?: number | null }) => row.stored_size ?? row.size;
    /** Best effort: file the recording into the requested folder unless someone already filed it. */
    const fileInto = async (id: string) => {
      if (!folder) return;
      try {
        await db.from("robot_logs").update({ folder }).eq("sha256", id).is("folder", null);
      } catch {}
    };
    if (body.complete === true) {
      const { data: row, error: rowError } = await readRow();
      if (rowError) return json({ error: "Log library is unavailable" }, 503);
      if (!row)
        return json({ error: "Start an upload before confirming it" }, 404);
      const { data: file, error } = await storage.info(logPath(hash));
      if (error || !file || Number(file.size) !== storedOf(row))
        return json(
          { error: "The stored file is missing or its size does not match" },
          409,
        );
      const { error: update } = await db
        .from("robot_logs")
        .update({ status: "ready" })
        .eq("sha256", hash);
      if (update)
        return json({ error: "Could not confirm the recording" }, 503);
      return json({ sha256: hash, ready: true });
    }
    // The same full recording already shared (by anyone, at any detail): nothing to send.
    if (source) {
      try {
        const { data: same } = await db
          .from("robot_logs")
          .select("sha256")
          .eq("source_sha256", source)
          .eq("status", "ready")
          .limit(1)
          .maybeSingle();
        if (same?.sha256) {
          await fileInto(same.sha256);
          return json({ alreadyUploaded: true, sha256: same.sha256 });
        }
      } catch {}
    }
    const base = {
      sha256: hash,
      name: body.name,
      size: body.size,
      status: "pending",
      ...(auth.kind === "device" ? { device_id: auth.id } : {}),
    };
    let compressed = encoding === "gzip";
    let { error: insert } = await db
      .from("robot_logs")
      .upsert(
        { ...base, stored_size: storedSize, encoding, source_sha256: source, source_size: sourceSize },
        { onConflict: "sha256", ignoreDuplicates: true },
      );
    if (insert) {
      // Before the compaction migration the site stores plain WPILOGs; Mayhem then sends one.
      compressed = false;
      if (Number(body.size) > limit)
        return json({ error: `This upload is ${mb(Number(body.size))} and the team website keeps uploads under ${mb(limit)}.`, maxStoredBytes: limit }, 413);
      ({ error: insert } = await db.from("robot_logs").upsert(base, { onConflict: "sha256", ignoreDuplicates: true }));
    }
    if (insert)
      return json(
        {
          error:
            "Could not start upload. Check the robot-log database migration.",
        },
        503,
      );
    await fileInto(hash);
    const { data: row, error: rowError } = await readRow();
    if (rowError || !row)
      return json({ error: "Could not read upload state" }, 503);
    if (row.size !== body.size)
      return json(
        { error: "A recording with this hash has a different size" },
        409,
      );
    if (row.status === "ready")
      return json({ alreadyUploaded: true, sha256: hash });
    const expected = compressed ? Number(storedSize) : Number(body.size);
    // An earlier attempt may have sent another encoding; this attempt's file is the one to expect.
    if ("stored_size" in row && row.stored_size !== expected) {
      const { error } = await db
        .from("robot_logs")
        .update({ stored_size: expected, encoding: compressed ? "gzip" : "identity" })
        .eq("sha256", hash);
      if (error) return json({ error: "Could not start upload" }, 503);
    }
    // Recover a successful storage transfer whose confirmation was interrupted.
    const { data: existing } = await storage.info(logPath(hash));
    if (existing && Number(existing.size) === expected) {
      const { error } = await db
        .from("robot_logs")
        .update({ status: "ready" })
        .eq("sha256", hash);
      if (error)
        return json({ error: "Could not recover upload confirmation" }, 503);
      return json({ alreadyUploaded: true, sha256: hash });
    }
    const { data, error } = await storage.createSignedUploadUrl(logPath(hash));
    if (error || !data)
      return json(
        {
          error:
            "Could not create a storage upload. Check the private robot-logs bucket.",
        },
        503,
      );
    return json({ uploadUrl: data.signedUrl, sha256: hash, compressed, maxStoredBytes: limit });
  } catch {
    return json({ error: "Log storage is unavailable" }, 503);
  }
}

/**
 * Files recordings into a folder, or out of one with `folder: null`: `{ ids: [sha256, …], folder }`,
 * at most 100 ids. The recordings themselves are untouched.
 */
export async function PATCH(request: Request) {
  if (!(await organizeAuth(request)))
    return json({ error: "Team sign-in or a signed-in Mayhem device is required" }, 401);
  let body: Record<string, unknown>;
  try {
    body = await smallJSON(request);
  } catch {
    return json({ error: "Expected the recordings to move, under 8 KB" }, 400);
  }
  const ids = body.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || !ids.every(validHash))
    return json({ error: "Expected 1 to 100 recording IDs" }, 400);
  if (!("folder" in body)) return json({ error: "Expected a folder, or null to remove from the folder" }, 400);
  let folder: string | null;
  try {
    folder = normalizeFolder(body.folder);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Invalid folder" }, 400);
  }
  try {
    const { data, error } = await supabaseAdmin()
      .from("robot_logs")
      .update({ folder })
      .in("sha256", [...new Set(ids as string[])])
      .select("sha256");
    if (error) return json({ error: "Could not move the recordings. Check the robot-log folders migration." }, 503);
    return json({ moved: (data ?? []).length, folder });
  } catch {
    return json({ error: "Log storage is not configured." }, 503);
  }
}
