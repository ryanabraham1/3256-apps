// Saving a whiteboard with no server in reach: the real board, client and Dexie,
// wired together the way StrategyView does it.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, waitFor, type RenderResult } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/db/localStore';
import { queryClient } from '@/lib/queryPersist';
import type { CanvasDoc, Stroke, WhiteboardPhase } from '@/dash/strategy/strokes';

vi.mock('@/lib/supabase', () => {
  const unreachable = { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } };
  const query = { select: () => query, eq: () => query, maybeSingle: async () => unreachable };
  return { supabase: { from: () => query, rpc: async () => unreachable } };
});

import FieldWhiteboard from '@/dash/strategy/FieldWhiteboard';
import { saveStrategyCanvas, useStrategyCanvas } from '@/dash/strategy/strategyCanvasClient';

const EVENT = '2026casnv';
const MATCH = '2026casnv_qm12';

const stroke = (id: string): Stroke => ({
  id,
  seq: Number(id.slice(1)),
  color: '#fff',
  size: 0.02,
  points: [[0.1, 0.1, 0.5]],
});
const doc = (strokes: string[], deletedIds: string[] = []): CanvasDoc => ({
  strokes: strokes.map(stroke),
  deletedIds,
  robots: [],
});
const held = () => db.strategyCanvas.get(`${EVENT}:${MATCH}:auto`);
const heldIds = async () => (await held())?.strokes.map((s) => s.id);

beforeEach(async () => {
  queryClient.clear();
  await db.strategyCanvas.clear();
});

describe('saveStrategyCanvas', () => {
  it('adds to the strokes this device already holds', async () => {
    await saveStrategyCanvas(EVENT, MATCH, 'auto', doc(['s1', 's2']));
    await saveStrategyCanvas(EVENT, MATCH, 'auto', doc(['s3']));
    expect(await heldIds()).toEqual(['s1', 's2', 's3']);
  });

  it('never brings an erased stroke back', async () => {
    await saveStrategyCanvas(EVENT, MATCH, 'auto', doc(['s1', 's2']));
    await saveStrategyCanvas(EVENT, MATCH, 'auto', doc(['s2'], ['s1']));
    expect(await heldIds()).toEqual(['s2']);
    // A board that never saw the erase still shows the stroke.
    await saveStrategyCanvas(EVENT, MATCH, 'auto', doc(['s1', 's2', 's3']));
    expect(await heldIds()).toEqual(['s2', 's3']);
    // Clear is every stroke erased at once.
    await saveStrategyCanvas(EVENT, MATCH, 'auto', doc([], ['s2', 's3']));
    await saveStrategyCanvas(EVENT, MATCH, 'auto', doc(['s2', 's4']));
    expect(await heldIds()).toEqual(['s4']);
    expect(queryClient.getQueryData<CanvasDoc>(['strategy-canvas', EVENT, MATCH, 'auto'])?.strokes)
      .toEqual([stroke('s4')]);
  });

  it('keeps the ink of a board the server refused', async () => {
    await saveStrategyCanvas(EVENT, MATCH, 'auto', doc(['s1']));
    await db.strategyCanvas.update(`${EVENT}:${MATCH}:auto`, { syncState: 'error' });
    await saveStrategyCanvas(EVENT, MATCH, 'auto', doc(['s2']));
    expect(await heldIds()).toEqual(['s1', 's2']);
    expect((await held())?.syncState).toBe('dirty');
  });
});

describe('a whiteboard left and reopened without a connection', () => {
  // jsdom has no PointerEvent; the board reads these fields.
  class FakePointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    pressure: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? 'mouse';
      this.pressure = init.pressure ?? 0;
    }
  }
  beforeEach(() => {
    vi.stubGlobal('PointerEvent', FakePointerEvent);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  let setPhase: (phase: WhiteboardPhase) => void;
  function Boards(): JSX.Element {
    const [phase, set] = useState<WhiteboardPhase>('auto');
    setPhase = set;
    const board = useStrategyCanvas(EVENT, MATCH, phase);
    return (
      <FieldWhiteboard
        key={phase}
        eventKey={EVENT}
        matchKey={MATCH}
        phase={phase}
        remoteDoc={board.data}
      />
    );
  }

  function draw(view: RenderResult, x: number): void {
    const surface = view.getByTestId('wb-surface');
    surface.getBoundingClientRect = () => new DOMRect(0, 0, 390, 158);
    surface.setPointerCapture = () => {};
    const pen = { pointerId: 1, pointerType: 'pen', pressure: 0.4 };
    fireEvent.pointerDown(surface, { ...pen, clientX: x, clientY: 10 });
    fireEvent.pointerMove(surface, { ...pen, clientX: x + 20, clientY: 30 });
    fireEvent.pointerUp(surface, pen);
  }

  // `onLine` is true on venue wifi that reaches nothing.
  it.each([
    ['offline', false],
    ['on wifi that reaches nothing', true],
  ])('still shows and keeps its strokes %s', async (_name, onLine) => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(onLine);
    // The board as it was last loaded, before any of these strokes.
    queryClient.setQueryData(['strategy-canvas', EVENT, MATCH, 'auto'], doc([]));
    const view = render(
      <QueryClientProvider client={queryClient}>
        <Boards />
      </QueryClientProvider>,
    );
    draw(view, 10);
    draw(view, 60);
    act(() => setPhase('transition'));
    await waitFor(async () => expect(await heldIds()).toHaveLength(2));

    act(() => setPhase('auto'));
    await waitFor(() => expect(view.queryAllByTestId(/^wb-stroke-/)).toHaveLength(2));
    draw(view, 200);
    act(() => setPhase('transition'));
    await waitFor(async () => expect(await heldIds()).toHaveLength(3));
  });
});
