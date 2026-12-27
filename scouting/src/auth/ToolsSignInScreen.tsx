// src/auth/ToolsSignInScreen.tsx — the "Sign in with 3256 Tools" button, and the
// /auth/tools page 3256 Tools sends people back to.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LogIn } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { beginToolsSignIn, finishToolsSignIn } from '@/auth/toolsSignIn';

export function ToolsSignInButton(props: { next: string; label?: string }): JSX.Element {
  const [leaving, setLeaving] = useState(false);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return (
    <div className="flex flex-col gap-2">
      <Button
        data-testid="tools-sign-in"
        size="big"
        className="w-full"
        disabled={leaving || offline}
        onClick={() => {
          setLeaving(true);
          beginToolsSignIn(props.next);
        }}
      >
        <LogIn className="size-5" />
        {leaving ? 'Opening 3256 Tools…' : props.label ?? 'Sign in with 3256 Tools'}
      </Button>
      {offline ? (
        <p className="text-sm text-muted-foreground">Connect to the internet to sign in.</p>
      ) : null}
    </div>
  );
}

export default function ToolsSignInCallback(): JSX.Element {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // StrictMode runs effects twice; the token works only once.
    if (started.current) return;
    started.current = true;
    const hash = window.location.hash;
    // Drop the token from the address bar and history right away.
    window.history.replaceState(null, '', window.location.pathname);
    finishToolsSignIn(hash)
      .then(({ next }) => navigate(next, { replace: true }))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Sign-in didn't finish. Try again."),
      );
  }, [navigate]);

  return (
    <main
      data-testid="tools-sign-in-callback"
      className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-safe py-safe text-center text-foreground"
    >
      {error ? (
        <>
          <h1 className="text-xl font-semibold">Couldn&apos;t sign in</h1>
          <p role="alert" className="max-w-sm text-sm text-muted-foreground">
            {error}
          </p>
          <div className="w-full max-w-xs">
            <ToolsSignInButton next="/scout" label="Try again" />
          </div>
          <Link to="/" className="text-sm underline">
            Go home
          </Link>
        </>
      ) : (
        <p role="status" className="text-sm font-medium text-muted-foreground">
          Signing in…
        </p>
      )}
    </main>
  );
}
