import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type * as DataModule from '../data';

// Scouts draw on the full field: blue robots start on the right.
const report = {
  id: 'r1',
  match_key: '2026evt_qm1',
  target_team_number: 254,
  alliance_color: 'blue',
  server_received_at: '2026-03-01T00:00:00Z',
  deleted: false,
  auto_start_position: { x: 0.9, y: 0.25 },
  auto_path: [{ x: 0.9, y: 0.25 }, { x: 0.6, y: 0.25 }],
};
vi.mock('../data', async (importOriginal) => ({
  ...(await importOriginal<typeof DataModule>()),
  useBoardData: () => ({ baseTeam: 3256, matches: [], eventKey: '2026evt', reports: [report], pits: new Map() }),
}));
vi.mock('../interaction', () => ({ WidgetLink: () => null, useWidgetConfig: () => () => {} }));
vi.mock('../ui', async (importOriginal) => ({ ...(await importOriginal<object>()), IconLinks: () => null }));

import { AutoPathBody } from '../Explorers';

it('draws a blue auto on the blue side, where the scout recorded it', () => {
  const { container } = render(<AutoPathBody config={{ team: 254 }} />);
  expect(container.querySelector('polyline')?.getAttribute('points')).toMatch(/^0?\.?9/);
});
