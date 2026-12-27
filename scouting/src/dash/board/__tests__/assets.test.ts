import { beforeEach, describe, expect, it, vi } from 'vitest';
const { upload } = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { storage: { from: () => ({ upload }) } } }));
import { uploadBoardImage } from '../assets';

beforeEach(() => {
  upload.mockReset().mockResolvedValue({ error: null });
});
describe('board image upload', () => {
  it('leaves offline source immutable and returns a content-addressed cloud record', async () => {
    const src = 'data:image/png;base64,aGk=';
    const original = { type: 'image', id: 's:img', rev: 1, by: 'a', src };
    const result = await uploadBoardImage('event', original);
    expect(result).toMatchObject({ id: 's:img', rev: 1, src: expect.stringMatching(/^board-asset:event\/[a-f0-9]{64}\.png$/) });
    expect(original.src).toBe(src);
    expect(upload).toHaveBeenCalledWith(expect.any(String), expect.any(Blob), expect.objectContaining({ upsert: true }));
  });
  it('surfaces network failures to the durable retry queue', async () => {
    upload.mockResolvedValue({ error: new TypeError('Failed to fetch') });
    await expect(uploadBoardImage('event', { type: 'image', src: 'data:image/png;base64,aGk=' })).rejects.toThrow('Failed to fetch');
  });
  it('does not upload a cloud URL or a tombstone again', async () => {
    await uploadBoardImage('event', { type: 'image', src: 'board-asset:event/a.png' });
    await uploadBoardImage('event', { id: 's:img', deleted: true });
    expect(upload).not.toHaveBeenCalled();
  });
});
