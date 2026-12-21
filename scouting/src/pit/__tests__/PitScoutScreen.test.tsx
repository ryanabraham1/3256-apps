import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';

const savePitDraft = vi.fn().mockResolvedValue(undefined);
const getPitDraft = vi.fn().mockResolvedValue(undefined);
const getPitReport = vi.fn().mockResolvedValue(undefined);
const fetchPitReportForEdit = vi.fn().mockResolvedValue(null);
const enqueuePitReport = vi.fn().mockResolvedValue(undefined);
/** While set, photo processing waits for it. */
let photoGate: Promise<void> | null = null;
const signedPitPhotoUrl = vi.fn().mockResolvedValue('https://signed/a.jpg');

vi.mock('../pitStore', async (importOriginal) => ({
  ...await importOriginal<typeof import('../pitStore')>(),
  PIT_NUMERIC_LIMITS: {
    batteryCount: 99,
    chargerCount: 99,
    dimensionIn: 120,
    robotWeightLb: 300,
    ballsPerSecond: 100,
    ballCapacity: 500,
    autoPoints: 500,
    teamNumber: 999_999,
  },
  savePitDraft: (...a: unknown[]) => savePitDraft(...a),
  getPitDraft: (...a: unknown[]) => getPitDraft(...a),
  getPitReport: (...a: unknown[]) => getPitReport(...a),
  fetchPitReportForEdit: (...a: unknown[]) => fetchPitReportForEdit(...a),
  enqueuePitReport: (...a: unknown[]) => enqueuePitReport(...a),
}));
vi.mock('../photoUpload', () => ({
  signedPitPhotoUrl: (...a: unknown[]) => signedPitPhotoUrl(...a),
}));
vi.mock('../processPhoto', () => ({
  MAX_PIT_PHOTOS: 6,
  processPitPhoto: async (file: Blob) => {
    if (photoGate) await photoGate;
    return { blob: file, width: 100, height: 80 };
  },
}));

// jsdom has no Object URL plumbing; stub it so the local photo preview renders.
if (typeof URL.createObjectURL !== 'function') {
  URL.createObjectURL = () => 'blob:preview';
}
if (typeof URL.revokeObjectURL !== 'function') {
  URL.revokeObjectURL = () => undefined;
}

import PitScoutScreen, { parsePitNumber } from '../PitScoutScreen';
import type { PitReport } from '../pitStore';

const props = { eventKey: '2026casj', teamNumber: 254, scoutId: 'scout-1' };

async function renderReady(element = <PitScoutScreen {...props} />): Promise<void> {
  render(element);
  await screen.findByTestId('pit-screen');
}

describe('PitScoutScreen', () => {
  beforeEach(() => {
    savePitDraft.mockClear();
    getPitDraft.mockClear().mockResolvedValue(undefined);
    getPitReport.mockClear().mockResolvedValue(undefined);
    fetchPitReportForEdit.mockClear().mockResolvedValue(null);
    enqueuePitReport.mockClear().mockResolvedValue(undefined);
    signedPitPhotoUrl.mockClear().mockResolvedValue('https://signed/a.jpg');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    photoGate = null;
  });

  it('renders the pit form', async () => {
    await renderReady();
    expect(screen.getByTestId('pit-screen')).toBeInTheDocument();
    expect(screen.getByTestId('pit-drivetrain')).toBeInTheDocument();
    expect(screen.getByTestId('pit-submit')).toBeInTheDocument();
    expect(screen.getByTestId('pit-back')).toBeDisabled();
  });

  it('clamps finite numeric inputs to explicit upper bounds', () => {
    expect(parsePitNumber('Infinity', 99)).toBeNull();
    expect(parsePitNumber('500', 99)).toBe(99);
    expect(parsePitNumber('-5', 120)).toBe(0);
  });

  it('blocks exit and offers a retry when durable draft storage fails', async () => {
    const onExit = vi.fn();
    savePitDraft.mockRejectedValueOnce(new DOMException('Quota exceeded', 'QuotaExceededError'));
    await renderReady(<PitScoutScreen {...props} onExit={onExit} />);

    fireEvent.change(screen.getByTestId('pit-drivetrain'), { target: { value: 'swerve' } });
    expect(await screen.findByTestId('pit-storage-error')).toHaveTextContent(/only in memory/i);
    expect(screen.getByTestId('pit-back')).toBeDisabled();

    savePitDraft.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: /retry device save/i }));
    await waitFor(() => expect(screen.getByTestId('pit-back')).toBeEnabled());
    fireEvent.click(screen.getByTestId('pit-back'));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('uses the first-step Back control as an injected route exit', async () => {
    const onExit = vi.fn();
    await renderReady(<PitScoutScreen {...props} onExit={onExit} />);
    const back = screen.getByTestId('pit-back');
    expect(back).toBeEnabled();
    fireEvent.click(back);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('resumes a draft on mount', async () => {
    getPitDraft.mockResolvedValue({
      draftKey: '2026casj:254',
      eventKey: '2026casj',
      teamNumber: 254,
      updatedAt: 'now',
      data: {
        eventKey: '2026casj',
        teamNumber: 254,
        drivetrain: 'tank',
        mechanisms: [],
        capabilities: [],
        intakeSources: [],
        photoPath: null,
        notes: 'resumed',
        scoutId: 'scout-1',
      },
    });
    render(<PitScoutScreen {...props} />);
    await waitFor(() =>
      expect((screen.getByTestId('pit-drivetrain') as HTMLSelectElement).value).toBe('tank')
    );
    expect(screen.getByLabelText(/notes/i)).toHaveValue('resumed');
  });

  it('queues the report, shows a saved indicator, and calls onDone', async () => {
    const onDone = vi.fn();
    await renderReady(<PitScoutScreen {...props} onDone={onDone} />);
    fireEvent.change(screen.getByTestId('pit-drivetrain'), {
      target: { value: 'swerve' },
    });
    fireEvent.click(screen.getByTestId('pit-submit'));
    await waitFor(() => expect(enqueuePitReport).toHaveBeenCalledTimes(1));
    expect(enqueuePitReport.mock.calls[0][0]).toMatchObject({
      eventKey: '2026casj',
      teamNumber: 254,
      drivetrain: 'swerve',
      scoutId: 'scout-1',
    });
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it('shows a saved indicator when no onDone is provided', async () => {
    await renderReady();
    fireEvent.click(screen.getByTestId('pit-submit'));
    expect(await screen.findByTestId('pit-saved')).toBeInTheDocument();
  });

  it('shows an error indicator when queueing fails', async () => {
    enqueuePitReport.mockRejectedValue(new Error('db'));
    await renderReady();
    fireEvent.click(screen.getByTestId('pit-submit'));
    expect(await screen.findByTestId('pit-error')).toBeInTheDocument();
  });

  it('attaches a photo locally and shows a preview without uploading', async () => {
    await renderReady();
    const file = new File(['x'], 'p.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('pit-photo'), {
      target: { files: [file] },
    });
    // Preview comes from a local object URL — no network upload at capture time.
    expect(await screen.findByAltText(/pit photo/i)).toBeInTheDocument();
    expect(signedPitPhotoUrl).not.toHaveBeenCalled();
    // The blob is persisted into the draft for offline survival.
    await waitFor(() => expect(savePitDraft).toHaveBeenCalled());
    const lastCall = savePitDraft.mock.calls[savePitDraft.mock.calls.length - 1];
    expect(Object.values(lastCall[3])[0]).toBeInstanceOf(Blob);
  });

  it('refreshes a synced local snapshot from the latest server baseline', async () => {
    const submittedData = {
      eventKey: '2026casj',
      teamNumber: 254,
      drivetrain: 'swerve',
      mechanisms: ['shooter'],
      capabilities: ['auto'],
      intakeSources: ['neutral'],
      notes: 'original notes',
      photos: [],
      photoPath: null,
      scoutId: 'another-scout',
    };
    getPitReport.mockResolvedValue({
      draftKey: '2026casj:254',
      eventKey: '2026casj',
      teamNumber: 254,
      data: submittedData,
      photoBlobs: {},
      syncState: 'synced',
      syncAttempts: 0,
      lastSyncError: null,
      baseRevision: 100,
      rowRevision: 100,
      createdAt: 'now',
      updatedAt: 'now',
    });
    fetchPitReportForEdit.mockResolvedValue({
      report: submittedData,
      revision: 100,
    });
    fetchPitReportForEdit.mockResolvedValue({
      revision: 200,
      report: {
        eventKey: '2026casj',
        teamNumber: 254,
        drivetrain: 'tank',
        mechanisms: ['arm'],
        capabilities: [],
        intakeSources: [],
        notes: 'newer server notes',
        photos: [],
        photoPath: null,
        scoutId: 'scout-1',
      },
    });
    await renderReady();
    expect(await screen.findByTestId('pit-editing')).toBeInTheDocument();
    expect(screen.getByTestId('pit-drivetrain')).toHaveValue('tank');
    expect(screen.getByLabelText(/notes/i)).toHaveValue('newer server notes');
    expect(fetchPitReportForEdit).toHaveBeenCalled();
  });

  it('preserves a genuinely unsynced local row without fetching over it', async () => {
    getPitReport.mockResolvedValue({
      draftKey: '2026casj:254',
      eventKey: '2026casj',
      teamNumber: 254,
      data: {
        eventKey: '2026casj', teamNumber: 254, drivetrain: 'swerve',
        mechanisms: [], capabilities: [], intakeSources: [], notes: 'offline work',
        photos: [], photoPath: null, scoutId: 'scout-1',
      },
      photoBlobs: {},
      syncState: 'dirty',
      syncAttempts: 0,
      lastSyncError: null,
      baseRevision: 100,
      rowRevision: 101,
      createdAt: 'now',
      updatedAt: 'now',
    });
    render(<PitScoutScreen {...props} />);
    await waitFor(() => expect(screen.getByLabelText(/notes/i)).toHaveValue('offline work'));
    expect(fetchPitReportForEdit).not.toHaveBeenCalled();
  });

  it('uses the newer local CAS base when a persisted draft base is stale', async () => {
    const data = {
      eventKey: '2026casj', teamNumber: 254, drivetrain: 'swerve',
      mechanisms: [], capabilities: [], intakeSources: [], notes: 'draft work',
      photos: [], photoPath: null, scoutId: 'scout-1',
    };
    getPitDraft.mockResolvedValue({
      draftKey: '2026casj:254', eventKey: '2026casj', teamNumber: 254,
      updatedAt: 'now', data, photoBlobs: {}, baseRevision: 100,
    });
    getPitReport.mockResolvedValue({
      draftKey: '2026casj:254', eventKey: '2026casj', teamNumber: 254,
      data, photoBlobs: {}, syncState: 'dirty', syncAttempts: 0,
      lastSyncError: null, baseRevision: 200, rowRevision: 201,
      createdAt: 'now', updatedAt: 'now',
    });
    await renderReady();
    fireEvent.click(screen.getByTestId('pit-submit'));
    await waitFor(() => expect(enqueuePitReport).toHaveBeenCalled());
    expect(enqueuePitReport.mock.calls.at(-1)?.[2]).toBe(200);
  });

  it('loads the server after a conflict and recovers local content onto its revision', async () => {
    getPitReport.mockResolvedValue({
      draftKey: '2026casj:254',
      eventKey: '2026casj',
      teamNumber: 254,
      data: {
        eventKey: '2026casj', teamNumber: 254, drivetrain: 'swerve',
        mechanisms: [], capabilities: [], intakeSources: [], notes: 'device A copy',
        photos: [], photoPath: null, scoutId: 'scout-a',
      },
      photoBlobs: {},
      syncState: 'error',
      syncAttempts: 1,
      lastSyncError: 'PIT_EDIT_CONFLICT',
      baseRevision: 100,
      rowRevision: 101,
      createdAt: 'now',
      updatedAt: 'now',
    });
    fetchPitReportForEdit.mockResolvedValue({
      revision: 250,
      report: {
        eventKey: '2026casj', teamNumber: 254, drivetrain: 'tank',
        mechanisms: [], capabilities: [], intakeSources: [], notes: 'device B latest',
        photos: [], photoPath: null, scoutId: 'scout-1',
      },
    });

    render(<PitScoutScreen {...props} />);
    expect(await screen.findByTestId('pit-conflict-recovery')).toHaveTextContent(
      /latest shared version/i,
    );
    expect(screen.getByLabelText(/notes/i)).toHaveValue('device B latest');
    fireEvent.click(screen.getByRole('button', { name: /recover my local copy/i }));
    expect(screen.getByLabelText(/notes/i)).toHaveValue('device A copy');
    fireEvent.click(screen.getByTestId('pit-submit'));
    await waitFor(() => expect(enqueuePitReport).toHaveBeenCalled());
    expect(enqueuePitReport.mock.calls.at(-1)?.[2]).toBe(250);
  });

  it('stores a separate description, drawing metadata, and estimated points for every auto', async () => {
    await renderReady();
    fireEvent.change(screen.getByRole('combobox', { name: /pit section/i }), {
      target: { value: '3' },
    });

    fireEvent.change(screen.getByTestId('pit-auto-description'), {
      target: { value: 'Bump-side preload and neutral pickup' },
    });
    fireEvent.change(screen.getByTestId('pit-auto-points'), { target: { value: '24' } });
    fireEvent.change(screen.getByTestId('pit-auto-underTrench'), { target: { value: 'no' } });
    fireEvent.change(screen.getByTestId('pit-auto-overBump'), { target: { value: 'yes' } });

    fireEvent.click(screen.getByTestId('pit-auto-add'));
    fireEvent.change(screen.getByTestId('pit-auto-description'), {
      target: { value: 'Trench-side two pickup' },
    });
    fireEvent.change(screen.getByTestId('pit-auto-points'), { target: { value: '31' } });
    fireEvent.click(screen.getByTestId('pit-submit'));

    await waitFor(() => expect(enqueuePitReport).toHaveBeenCalled());
    expect(enqueuePitReport.mock.calls.at(-1)?.[0].autoRoutines).toMatchObject([
      {
        description: 'Bump-side preload and neutral pickup',
        estimatedPoints: 24,
        underTrench: false,
        overBump: true,
      },
      { description: 'Trench-side two pickup', estimatedPoints: 31 },
    ]);
  });

  it('adds multiple library photos in one selection', async () => {
    await renderReady();
    fireEvent.change(screen.getByTestId('pit-photo'), {
      target: {
        files: [
          new File(['one'], 'one.jpg', { type: 'image/jpeg' }),
          new File(['two'], 'two.jpg', { type: 'image/jpeg' }),
        ],
      },
    });
    await waitFor(() => expect(screen.getAllByAltText(/pit photo/i)).toHaveLength(2));
    fireEvent.click(screen.getByTestId('pit-submit'));
    await waitFor(() => expect(enqueuePitReport).toHaveBeenCalled());
    expect(enqueuePitReport.mock.calls.at(-1)?.[0].photos).toHaveLength(2);
  });

  it('keeps a photo deleted while another one is still processing deleted', async () => {
    await renderReady();
    const pick = (name: string): void => {
      fireEvent.change(screen.getByTestId('pit-photo'), {
        target: { files: [new File([name], `${name}.jpg`, { type: 'image/jpeg' })] },
      });
    };
    pick('one');
    await waitFor(() => expect(screen.getAllByAltText(/pit photo/i)).toHaveLength(1));

    let release = (): void => {};
    photoGate = new Promise((resolve) => (release = resolve));
    pick('two');
    fireEvent.click(screen.getByTestId('pit-photo-remove'));
    await waitFor(() => expect(screen.queryAllByAltText(/pit photo/i)).toHaveLength(0));
    release();
    await waitFor(() => expect(screen.getAllByAltText(/pit photo/i)).toHaveLength(1));

    fireEvent.click(screen.getByTestId('pit-submit'));
    await waitFor(() => expect(enqueuePitReport).toHaveBeenCalled());
    const { photos } = enqueuePitReport.mock.calls.at(-1)?.[0] as PitReport;
    expect(photos.map((photo) => photo.order)).toEqual([0]);
  });

  describe('things cleared from an existing report', () => {
    const stored = {
      draftKey: '2026casj:254',
      eventKey: '2026casj',
      teamNumber: 254,
      updatedAt: 'now',
      data: {
        eventKey: '2026casj',
        teamNumber: 254,
        drivetrain: 'tank',
        mechanisms: [],
        capabilities: [],
        intakeSources: [],
        preferredAutoStartPosition: { x: 0.8, y: 0.4 },
        preferredAutoPath: [{ x: 0.8, y: 0.4 }, { x: 0.6, y: 0.4 }],
        photoPath: null,
        notes: 'old comment',
        scoutId: 'scout-1',
      },
    };

    /** Whatever the form last wrote to the device, as reopening it would read it. */
    async function reopen(): Promise<void> {
      await waitFor(() => expect(savePitDraft).toHaveBeenCalled());
      const [, , data] = savePitDraft.mock.calls.at(-1) as [string, number, PitReport];
      cleanup();
      getPitDraft.mockResolvedValue({ ...stored, data });
      await renderReady();
    }

    it('does not bring a deleted auto back when the draft is reopened', async () => {
      getPitDraft.mockResolvedValue(stored);
      await renderReady();
      await waitFor(() => expect(screen.getByTestId('pit-drivetrain')).toHaveValue('tank'));
      const autoSection = (): void => {
        fireEvent.change(screen.getByRole('combobox', { name: /pit section/i }), {
          target: { value: '3' },
        });
      };
      autoSection();
      fireEvent.click(
        within(screen.getByTestId('pit-auto-editor')).getByRole('button', { name: /remove/i }),
      );
      expect(screen.queryByTestId('pit-auto-editor')).toBeNull();

      await reopen();
      autoSection();
      expect(screen.queryByTestId('pit-auto-editor')).toBeNull();
    });

    it('does not bring cleared comments back when the draft is reopened', async () => {
      getPitDraft.mockResolvedValue(stored);
      await renderReady();
      await waitFor(() => expect(screen.getByLabelText(/notes/i)).toHaveValue('old comment'));
      fireEvent.change(screen.getByLabelText(/notes/i), { target: { value: '' } });

      await reopen();
      expect(screen.getByLabelText(/notes/i)).toHaveValue('');
    });
  });

  it('opens the cropped field editor full screen and keeps it upright on desktop', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );

    await renderReady();

    expect(screen.getByTestId('pit-screen')).toHaveClass('max-w-5xl');
    fireEvent.change(screen.getByRole('combobox', { name: /pit section/i }), {
      target: { value: '3' },
    });
    expect(screen.getByTestId('pit-auto-field-preview-viewport')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pit-auto-open-drawing'));
    expect(screen.getByTestId('pit-auto-drawing-dialog')).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByTestId('pit-auto-field')).toHaveAttribute('data-rotated', 'false');
    expect(screen.getByTestId('pit-auto-field-viewport')).toBeInTheDocument();
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('pit-auto-drawing-dialog')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
  });
});
