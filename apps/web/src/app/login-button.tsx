"use client";

import { LogIn } from "lucide-react";
import { StatusMessage } from "@/components/status-message";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export function LoginButton() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signInWithGithub() {
    setPending(true);
    setError(null);
    const { error: signInError } = await authClient.signIn.social({
      provider: "github",
      callbackURL: window.location.origin,
    });
    if (signInError) {
      setError(
        signInError.message ?? "GitHub sign-in failed. Check the GitHub setup in the README.",
      );
      setPending(false);
    }
    // On success the browser is redirected to GitHub.
  }

  return (
    <div className="space-y-3">
      <Button onClick={signInWithGithub} disabled={pending} className="min-h-10 w-full">
        <LogIn aria-hidden="true" />
        {pending ? "Redirecting…" : "Sign in with GitHub"}
      </Button>
      {pending ? (
        <span role="status" className="sr-only">
          Redirecting to GitHub…
        </span>
      ) : null}
      {error ? <StatusMessage error>{error}</StatusMessage> : null}
    </div>
  );
}
