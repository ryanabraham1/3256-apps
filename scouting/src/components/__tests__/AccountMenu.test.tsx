import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { AccountMenu } from '@/components/AccountMenu';
import { getToolsAccess } from '@/auth/toolsSignIn';

const signedInAs = (name: string, lead: boolean) =>
  localStorage.setItem('tools_sign_in', JSON.stringify({ name, lead }));

beforeEach(() => localStorage.clear());

describe('AccountMenu', () => {
  it.each([
    [true, 'Scouting lead'],
    [false, 'Scout'],
  ])('shows who is signed in and their role (lead: %s)', (lead, role) => {
    signedInAs('Ada Lovelace', lead);
    render(<AccountMenu />, { wrapper: MemoryRouter });
    const trigger = screen.getByRole('button', { name: `Account: Ada Lovelace, ${role}` });
    fireEvent.click(trigger);
    expect(screen.getByTestId('account-menu')).toHaveTextContent(`Ada Lovelace${role}`);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('account-menu')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('closes on a tap elsewhere', () => {
    signedInAs('Ada', false);
    render(<AccountMenu />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByTestId('account-menu-trigger'));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('account-menu')).toBeNull();
  });

  it('opens My data and closes itself', () => {
    signedInAs('Ada', false);
    render(<AccountMenu />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByTestId('account-menu-trigger'));
    const link = screen.getByRole('link', { name: 'My data & sync' });
    expect(link).toHaveAttribute('href', '/my-data');
    fireEvent.click(link);
    expect(screen.queryByTestId('account-menu')).toBeNull();
  });

  it('signs out, and shows nothing once signed out', () => {
    signedInAs('Ada', false);
    const { container } = render(<AccountMenu />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByTestId('account-menu-trigger'));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(getToolsAccess()).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });
});
