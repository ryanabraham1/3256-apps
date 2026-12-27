import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type * as DataModule from '../data';

vi.mock('../data', async (importOriginal) => ({
  ...(await importOriginal<typeof DataModule>()),
  useBoardData: () => ({ baseTeam: 3256, matches: [], eventKey: '2026mttd' }),
}));

import { BoardEditor } from '../../editor';
import { WidgetInspector } from '../WidgetInspector';

function openWidget(kind: string, config: Record<string, unknown>) {
  const editor = new BoardEditor({ clientId: 'inspector-test' });
  editor.setViewport(1000, 800);
  const id = editor.insertWidget(kind, config, { w: 300, h: 200 });
  editor.setSelection([id]);
  render(
    <MemoryRouter>
      <WidgetInspector editor={editor} />
    </MemoryRouter>,
  );
  return () => (editor.shapes.get(id) as unknown as { config: Record<string, unknown> }).config;
}

describe('WidgetInspector team fields', () => {
  it('sets a card to a lettered second robot by its printed number', () => {
    const config = openWidget('schedule', { team: 'base' });
    const input = screen.getByPlaceholderText('Our team') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '254b' } });
    fireEvent.blur(input);
    expect(config().team).toBe(100254);
    expect(input.value).toBe('254B');
  });

  it('adds a lettered second robot to a list of teams', () => {
    const config = openWidget('watchlist', { teams: [254] });
    const input = screen.getByPlaceholderText('Add team #, Enter');
    fireEvent.change(input, { target: { value: '254b' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(config().teams).toEqual([254, 100254]);
  });
});
