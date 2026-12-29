// src/components/AccountMenu.tsx — who this device is signed in as, always at the top
// right of a screen's header, with their data and sync
// status, and sign out, one tap away.
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Database, LogOut } from 'lucide-react';
import { confirmSignOut, signOutDevice, useToolsAccess } from '@/auth/toolsSignIn';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

function initialsOf(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

export function AccountMenu({ className }: { className?: string }): JSX.Element | null {
  const access = useToolsAccess();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!access) return null;
  const role = access.lead ? 'Scouting lead' : 'Scout';

  return (
    <div ref={rootRef} className={cn('relative shrink-0', className)}>
      <button
        ref={triggerRef}
        type="button"
        data-testid="account-menu-trigger"
        aria-label={`Account: ${access.name}, ${role}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl text-left hover:bg-muted md:px-2"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[13px] font-medium text-brand">
          {initialsOf(access.name)}
        </span>
        <span className="hidden min-w-0 lg:block">
          <span className="block max-w-40 truncate text-[13px] font-medium leading-tight">{access.name}</span>
          <span className="block text-xs text-muted-foreground">{role}</span>
        </span>
      </button>
      {open ? (
        <div
          id={panelId}
          data-testid="account-menu"
          className="absolute right-0 top-full z-40 mt-1 w-64 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xl"
        >
          <p className="text-xs text-muted-foreground">Signed in with 3256 Tools as</p>
          <p className="mt-1 break-words text-[15px] font-medium">{access.name}</p>
          <p className="text-sm text-muted-foreground">{role}</p>
          <Link
            to="/my-data"
            data-testid="nav-my-data"
            onClick={() => setOpen(false)}
            className={cn(buttonVariants({ variant: 'outline' }), 'mt-4 min-h-11 w-full gap-2')}
          >
            <Database className="size-4 shrink-0" aria-hidden /> My data &amp; sync
          </Link>
          <Button
            data-testid="sign-out"
            variant="outline"
            className="mt-2 min-h-11 w-full gap-2"
            onClick={() => {
              if (confirmSignOut()) signOutDevice();
            }}
          >
            <LogOut className="size-4 shrink-0" aria-hidden /> Sign out
          </Button>
        </div>
      ) : null}
    </div>
  );
}
