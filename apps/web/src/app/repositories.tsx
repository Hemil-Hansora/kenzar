"use client";

import { BookOpen, GitBranch, GitFork } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatusMessage } from "@/components/status-message";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  connectedRepositorySchema,
  installUrlSchema,
  repositoryPageSchema,
  type ConnectedRepository,
} from "@repo/shared";
import { apiUrl } from "@/lib/auth-client";

async function requestApi(path: string, method = "GET"): Promise<{ data?: unknown }> {
  const response = await fetch(new URL(`/api/v1${path}`, apiUrl), {
    method,
    credentials: "include",
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? "The request failed.");
  return result;
}

export function Repositories({ userId }: { userId: string }) {
  const cache = useQueryClient();
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string>();
  const queryKey = ["repositories", userId];
  const repositories = useInfiniteQuery({
    queryKey,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const path = pageParam
        ? `/repositories?cursor=${encodeURIComponent(pageParam)}`
        : "/repositories";
      return repositoryPageSchema.parse((await requestApi(path)).data);
    },
    getNextPageParam: (page) => page.nextCursor,
  });
  const toggle = useMutation({
    mutationFn: async (repo: ConnectedRepository) => {
      const action = repo.isEnabled ? "disable" : "enable";
      const result = await requestApi(`/repositories/${repo.id}/${action}`, "POST");
      return connectedRepositorySchema.parse(result.data);
    },
    onSuccess: () => cache.invalidateQueries({ queryKey }),
  });

  async function connect(mode: "new" | "existing") {
    setConnecting(true);
    setConnectError(undefined);
    try {
      const { url } = installUrlSchema.parse(
        (await requestApi(`/github/install-url?mode=${mode}`)).data,
      );
      window.location.assign(url);
    } catch (error) {
      setConnectError(
        error instanceof Error ? error.message : "Could not start GitHub App installation.",
      );
      setConnecting(false);
    }
  }

  const items = repositories.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section id="repositories" aria-label="Repositories" className="space-y-6">
      <PageHeader
        title="Repositories"
        description="Manage the GitHub repositories that Kenzar can review."
      >
        <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:shrink-0">
          <Button variant="outline" onClick={() => void connect("existing")} disabled={connecting}>
            Link existing installation
          </Button>
          <Button onClick={() => void connect("new")} disabled={connecting}>
            <GitFork aria-hidden="true" />
            {connecting ? "Opening GitHub…" : "Connect GitHub App"}
          </Button>
        </div>
      </PageHeader>

      {connecting ? (
        <span role="status" className="sr-only">
          Opening GitHub…
        </span>
      ) : null}
      {connectError ? <StatusMessage error>{connectError}</StatusMessage> : null}
      {repositories.isPending ? <StatusMessage>Loading repositories…</StatusMessage> : null}
      {repositories.isError ? (
        <StatusMessage error>{repositories.error.message}</StatusMessage>
      ) : null}
      {toggle.isError ? <StatusMessage error>{toggle.error.message}</StatusMessage> : null}

      {repositories.isSuccess && items.length === 0 ? (
        <div className="space-y-3 rounded-md border border-border bg-card px-5 py-12 text-center">
          <BookOpen aria-hidden="true" className="mx-auto size-5 text-muted-foreground" />
          <h2 className="text-lg leading-[26px] font-semibold">No repositories connected</h2>
          <p className="text-sm leading-[21px] text-muted-foreground">
            Connect the GitHub App to choose which repositories Kenzar can review.
          </p>
        </div>
      ) : null}

      {items.length > 0 ? (
        <ul
          aria-label="Connected repositories"
          className="divide-y divide-border rounded-md border border-border bg-card text-card-foreground"
        >
          {items.map((repo) => (
            <RepositoryRow
              key={repo.id}
              repo={repo}
              disabled={toggle.isPending}
              updating={toggle.isPending && toggle.variables?.id === repo.id}
              onToggle={() => toggle.mutate(repo)}
            />
          ))}
        </ul>
      ) : null}

      {repositories.hasNextPage ? (
        <Button
          variant="outline"
          disabled={repositories.isFetchingNextPage}
          onClick={() => void repositories.fetchNextPage()}
        >
          {repositories.isFetchingNextPage ? "Loading…" : "Load more"}
        </Button>
      ) : null}
    </section>
  );
}

function RepositoryRow({
  repo,
  disabled,
  updating,
  onToggle,
}: {
  repo: ConnectedRepository;
  disabled: boolean;
  updating: boolean;
  onToggle: () => void;
}) {
  const action = repo.isEnabled ? "Disable" : "Enable";

  return (
    <li className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)_8rem_6rem] lg:items-center lg:gap-x-4">
      <div className="col-span-2 flex min-w-0 items-start gap-3 lg:col-span-1">
        <BookOpen aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="text-sm font-medium wrap-anywhere">{repo.fullName}</p>
          <p className="text-xs leading-[18px] text-muted-foreground">
            {repo.isPrivate ? "Private" : "Public"}
          </p>
        </div>
      </div>
      <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <GitBranch aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="sr-only">Default branch</span>
        <span className="font-mono text-xs leading-5 wrap-anywhere">{repo.defaultBranch}</span>
      </div>
      <div className="flex items-center lg:justify-self-start">
        <span
          className={`inline-flex rounded-sm px-2 py-1 text-xs font-medium ${repo.isEnabled ? "bg-success-bg text-success" : "bg-muted text-muted-foreground"}`}
        >
          {repo.isEnabled ? "Reviews enabled" : "Reviews disabled"}
        </span>
      </div>
      <Button
        variant="outline"
        onClick={onToggle}
        disabled={disabled}
        aria-label={`${action} reviews for ${repo.fullName}`}
        className="col-start-2 justify-self-end lg:col-start-4"
      >
        {updating ? "Saving…" : action}
      </Button>
    </li>
  );
}
