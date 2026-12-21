// Calibrating from the app: which way round the field is saved must come from the
// taps, whichever side of the field the camera is on.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, type RenderResult } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutoScoutCalibration } from '@/dash/autoScoutClient';

let calibration: AutoScoutCalibration;
const sendMock = vi.fn();
vi.mock('@/dash/autoScoutClient', () => ({
  calibrationKey: (eventKey: string) => ['autoscout', 'calibration', eventKey],
  useAutoScoutCalibration: () => ({ data: calibration }),
  useAutoScoutCommands: () => ({ data: [] }),
  useSendAutoScoutCommand: () => ({ mutate: sendMock, isPending: false, error: null }),
}));

import AutoScoutCalibrationPanel from '@/dash/AutoScoutCalibration';

type Point = [number, number];

// The real 2026mttd calibration, checked by eye against the broadcast: blue on the left.
const BLUE: Point = [610, 766];
const RED: Point = [1256, 777];
const FAR: Point = [935, 711];
const NEAR: Point = [931, 859];

beforeEach(() => {
  cleanup();
  sendMock.mockReset();
  calibration = {
    frame_jpeg: 'AAAA',
    frame_size: [1920, 1080],
    frame_at: '2026-03-01T00:00:00Z',
    view: null,
    points: null,
    error_m: null,
    saved_at: null,
  };
});

function open(): RenderResult {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AutoScoutCalibrationPanel eventKey="2026mttd" onClose={() => {}} />
    </QueryClientProvider>,
  );
}
/** Taps follow the listed order: blue hub, red hub, center line far, near. */
function tap(view: RenderResult, points: Point[]): void {
  const frame = view.getByTestId('autoscout-calibration-frame');
  frame.getBoundingClientRect = () => new DOMRect(0, 0, 1920, 1080);
  for (const [clientX, clientY] of points) fireEvent.click(frame, { clientX, clientY });
}
const saveButton = (view: RenderResult) =>
  view.getByRole('button', { name: /Save calibration|Place \d more/ }) as HTMLButtonElement;
function savedPoints(view: RenderResult): Record<string, Point> {
  fireEvent.click(saveButton(view));
  expect(sendMock).toHaveBeenCalledTimes(1);
  return sendMock.mock.calls[0][0].payload.points;
}

describe('AutoScoutCalibrationPanel', () => {
  it('saves the field the right way round with blue on the left', () => {
    const view = open();
    tap(view, [BLUE, RED, FAR, NEAR]);
    expect(savedPoints(view)).toEqual({
      blue_hub_center: BLUE,
      red_hub_center: RED,
      center_line_yW: FAR,
      center_line_y0: NEAR,
    });
  });

  it('saves the field the right way round with blue on the right', () => {
    const view = open();
    // The same picture filmed from the other side: the far edge is now y0.
    tap(view, [RED, BLUE, FAR, NEAR]);
    expect(savedPoints(view)).toEqual({
      blue_hub_center: RED,
      red_hub_center: BLUE,
      center_line_y0: FAR,
      center_line_yW: NEAR,
    });
  });

  it('gives the same result when far and near are tapped in the other order', () => {
    const view = open();
    tap(view, [BLUE, RED, NEAR, FAR]);
    expect(savedPoints(view)).toMatchObject({ center_line_yW: FAR, center_line_y0: NEAR });
  });

  it.each<[string, Point[]]>([
    ['both center line points are on the same side of the hubs', [BLUE, RED, [935, 850], NEAR]],
    ['a center line point is almost on the line between the hubs', [BLUE, RED, [935, 768], NEAR]],
    ['the hubs are almost on top of each other', [BLUE, [620, 770], FAR, NEAR]],
  ])('warns and refuses to save when %s', (_name, points) => {
    const view = open();
    tap(view, points);
    expect(view.getByRole('alert').textContent).toMatch(/which side of the field/);
    expect(saveButton(view).disabled).toBe(true);
    fireEvent.click(saveButton(view));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('reopens a good calibration as it was saved', () => {
    const points = {
      blue_hub_center: BLUE,
      red_hub_center: RED,
      center_line_yW: FAR,
      center_line_y0: NEAR,
      blue_hub_top: [612, 600] as Point,
    };
    calibration.points = points;
    const view = open();
    expect(view.queryByRole('alert')).toBeNull();
    expect(savedPoints(view)).toEqual(points);
  });

  it('says so when the saved calibration is mirrored, and corrects it', () => {
    calibration.points = {
      blue_hub_center: BLUE,
      red_hub_center: RED,
      center_line_y0: FAR,
      center_line_yW: NEAR,
    };
    const view = open();
    expect(view.getByRole('alert').textContent).toMatch(/mirrored/);
    expect(savedPoints(view)).toMatchObject({ center_line_yW: FAR, center_line_y0: NEAR });
    expect(view.queryByRole('alert')).toBeNull();
  });
});
