"use client";

import { useFormStatus } from "react-dom";
import { ArrowRight } from "lucide-react";

export function SignInButton() {
  const { pending } = useFormStatus();
  return <button className="button button-primary button-wide" disabled={pending}>
    {pending ? "Opening 3256 Tools…" : "Sign in with 3256 Tools"}<ArrowRight aria-hidden="true" size={20} />
  </button>;
}
