import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { StationMenu } from '@/components/StationMenu';

beforeEach(() => localStorage.clear());

describe('StationMenu', () => {
  it.each([
    [true, ['Scout', 'Analysis', 'Lead']],
    [false, ['Scout', 'Analysis']],
  ])('offers the lead dashboard only to leads (lead: %s)', (lead, labels) => {
    localStorage.setItem('tools_sign_in', JSON.stringify({ name: 'Ada', lead }));
    render(<StationMenu current="scout" title="Hi, Ada" avatar={null} />, { wrapper: MemoryRouter });
    const links = screen.getByTestId('station-switch').querySelectorAll('a');
    expect([...links].map((a) => a.textContent)).toEqual(labels);
    fireEvent.click(screen.getByTestId('station-menu-trigger'));
    expect(screen.queryByTestId('station-lead') !== null).toBe(lead);
  });
});
