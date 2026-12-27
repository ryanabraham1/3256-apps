// Upload only while draining the durable outbox. Offline inserts keep their
// original data URL locally; a failed upload is retried by the normal outbox.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

const SIGNED_FOR_S = 60 * 60 * 24 * 7;
/** An uploaded image's `src` names its Storage object; showing it needs a signed URL. */
const ASSET_PREFIX = 'board-asset:';

/**
 * The URL to show for an image's `src`, or undefined while it is being signed. The
 * signed URL is cached with the other queries, so images still show offline.
 */
export function useBoardImageUrl(src: string): string | undefined {
  const path = src.startsWith(ASSET_PREFIX) ? src.slice(ASSET_PREFIX.length) : null;
  const { data } = useQuery({
    queryKey: ['board-asset', path],
    enabled: path !== null,
    staleTime: (SIGNED_FOR_S / 2) * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.storage
        .from('board-assets')
        .createSignedUrl(path!, SIGNED_FOR_S);
      if (error) throw error;
      return data.signedUrl;
    },
  });
  return path === null ? src : data;
}

export async function uploadBoardImage(boardKey: string, raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') return raw;
  const r = raw as Record<string, unknown>;
  if (r.type !== 'image' || typeof r.src !== 'string' || !r.src.startsWith('data:image/')) return raw;
  const response = await fetch(r.src);
  const bytes = await response.arrayBuffer();
  const blob = new Blob([bytes], { type: response.headers.get('content-type') ?? 'image/png' });
  const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : 'png';
  // Content hash makes retries idempotent without overwriting another revision
  // (or showing a stale cached image after a replacement).
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
  const path = `${encodeURIComponent(boardKey)}/${hash}.${ext}`;
  const bucket = supabase.storage.from('board-assets');
  const { error } = await bucket.upload(path, blob, { contentType: blob.type, upsert: true, cacheControl: '31536000' });
  if (error) throw error;
  return { ...r, src: `${ASSET_PREFIX}${path}` };
}
