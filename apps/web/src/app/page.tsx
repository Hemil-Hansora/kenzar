"use client";

import { authClient } from "@/lib/auth-client";
import { LoginButton } from "./login-button";

export default function HomePage() {
  const { data: session, isPending } = authClient.useSession();

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 px-6 py-24">
      <h1 className="text-3xl font-bold tracking-tight">Kenzar</h1>
      <p className="text-neutral-400">
        AI PR Reviewer — repository-aware pull request reviews with precision, evidence, and safe
        publication.
      </p>

      <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
        {isPending ? (
          <p className="text-sm text-neutral-400">Checking session…</p>
        ) : session ? (
          <div className="flex items-center gap-3">
            {session.user.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={session.user.image} alt="" className="h-8 w-8 rounded-full" />
            ) : null}
            <p className="text-sm text-neutral-200">
              Signed in as <strong>{session.user.name}</strong> ({session.user.email})
            </p>
          </div>
        ) : (
          <LoginButton />
        )}
      </div>

      <p className="text-xs text-neutral-500">
        P1 foundation: the dashboard is a skeleton. The Hono API runs on
        <code className="mx-1 rounded bg-neutral-800 px-1">http://localhost:3000</code>
        (health at <code className="rounded bg-neutral-800 px-1">/health</code>).
      </p>
    </main>
  );
}
