"use client";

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
      callbackURL: "http://localhost:3001",
    });
    if (signInError) {
      setError(
        "GitHub sign-in is not configured yet. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in the API .env (see README).",
      );
      setPending(false);
    }
    // On success the browser is redirected to GitHub.
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <button
        onClick={signInWithGithub}
        disabled={pending}
        className="rounded-md bg-neutral-100 px-4 py-2 text-sm font-medium text-neutral-900 hover:bg-white disabled:opacity-50"
      >
        {pending ? "Redirecting…" : "Sign in with GitHub"}
      </button>
      {error ? <p className="text-sm text-red-400">{error}</p> : null}
    </div>
  );
}
