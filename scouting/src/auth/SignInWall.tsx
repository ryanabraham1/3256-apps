// src/auth/SignInWall.tsx — the scouting app is team-only: until this device has
// signed in with 3256 Tools, every screen shows the sign-in page instead. A device
// that signed in before keeps working offline (the sign-in is remembered locally).
import { Outlet, useLocation } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { useToolsAccess } from '@/auth/toolsSignIn';
import { ToolsSignInButton } from '@/auth/ToolsSignInScreen';

export function SignInPage(props: { next: string }): JSX.Element {
  return (
    <main
      data-testid="sign-in-page"
      className="flex min-h-screen flex-col items-center justify-center bg-background px-safe py-safe text-foreground"
    >
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-xl sm:p-8">
        <span className="mb-5 flex size-12 items-center justify-center rounded-xl border border-brand/30 bg-brand/10 text-brand">
          <ShieldCheck className="size-6" aria-hidden />
        </span>
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">FRC Team 3256</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Scouting</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Sign in with your team Google account through 3256 Tools. If it says you&apos;re not on the
          team, ask an admin to add you.
        </p>
        <div className="mt-6">
          <ToolsSignInButton next={props.next} />
        </div>
      </div>
    </main>
  );
}

export function SignInWall(): JSX.Element {
  const access = useToolsAccess();
  const location = useLocation();
  if (!access) return <SignInPage next={`${location.pathname}${location.search}`} />;
  return <Outlet />;
}
