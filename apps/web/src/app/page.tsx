"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StatusMessage } from "@/components/status-message";
import { WorkspaceShell } from "@/components/workspace-shell";
import { authClient } from "@/lib/auth-client";
import { LoginButton } from "./login-button";
import { Repositories } from "./repositories";

export default function HomePage() {
  const [queryClient] = useState(() => new QueryClient());
  const { data: session, isPending } = authClient.useSession();

  if (session) {
    return (
      <QueryClientProvider client={queryClient}>
        <WorkspaceShell account={session.user}>
          <Repositories key={session.user.id} userId={session.user.id} />
        </WorkspaceShell>
      </QueryClientProvider>
    );
  }

  return (
    <div className="min-h-dvh">
      <header className="border-b border-border">
        <div className="mx-auto flex h-16 max-w-300 items-center px-4 md:px-8">
          <p className="text-2xl font-semibold tracking-[-0.045em]">Kenzar</p>
        </div>
      </header>
      <main className="mx-auto grid max-w-300 items-start gap-8 px-4 py-12 md:grid-cols-[1fr_minmax(290px,360px)] md:items-center md:gap-10 md:px-8 md:py-24 lg:py-32">
        <div className="min-w-0 space-y-5">
          <h1 className="max-w-[12ch] text-[44px] leading-[1.03] font-semibold tracking-[-0.05em] lg:text-[68px]">
            Review code with context.
          </h1>
          <p className="max-w-sm text-sm leading-[21px] text-muted-foreground">
            Connect your GitHub repositories for repository-aware pull request reviews.
          </p>
        </div>
        <section
          aria-labelledby="sign-in-heading"
          className="space-y-5 rounded-md border border-border bg-card p-5 md:p-6"
        >
          <div className="space-y-1">
            <h2 id="sign-in-heading" className="text-lg leading-[26px] font-semibold">
              Sign in to Kenzar
            </h2>
            <p className="text-sm leading-[21px] text-muted-foreground">
              Use your GitHub account to manage connected repositories.
            </p>
          </div>
          {isPending ? <StatusMessage>Checking session…</StatusMessage> : <LoginButton />}
        </section>
      </main>
    </div>
  );
}
