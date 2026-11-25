"use client";

import { BookOpen, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "./ui/button";

const sidebarPreference = "kenzar-sidebar-collapsed";

type WorkspaceAccount = {
  name: string;
  email: string;
  image?: string | null;
};

function Account({ account }: { account: WorkspaceAccount }) {
  return (
    <>
      {account.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={account.image} alt="" className="size-8 shrink-0 rounded-full" />
      ) : (
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-medium"
        >
          {(account.name || account.email).slice(0, 1).toUpperCase()}
        </span>
      )}
      <div className="min-w-0 group-data-[collapsed=true]:md:sr-only">
        <p className="truncate text-sm font-medium" title={account.name}>
          {account.name}
        </p>
        <p className="truncate text-xs text-muted-foreground" title={account.email}>
          {account.email}
        </p>
      </div>
    </>
  );
}

export function WorkspaceShell({
  account,
  children,
}: {
  account: WorkspaceAccount;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCollapsed(window.localStorage.getItem(sidebarPreference) === "true");
  }, []);

  function toggleSidebar() {
    setCollapsed(!collapsed);
    window.localStorage.setItem(sidebarPreference, String(!collapsed));
  }

  return (
    <div className="min-h-dvh md:flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:z-10 focus:m-2 focus:rounded-md focus:bg-card focus:p-3"
      >
        Skip to content
      </a>
      <aside
        data-collapsed={collapsed}
        className="group flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-sidebar-border bg-sidebar px-4 py-3 md:sticky md:top-0 md:h-dvh md:w-(--sidebar-width) md:shrink-0 md:flex-col md:flex-nowrap md:items-stretch md:gap-0 md:border-r md:border-b-0 md:px-3 md:py-4 md:data-[collapsed=true]:w-(--sidebar-collapsed-width)"
      >
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="truncate text-xl font-semibold tracking-[-0.045em] group-data-[collapsed=true]:md:sr-only">
            Kenzar
          </span>
          <Button
            variant="ghost"
            className="hidden size-9 min-h-9 shrink-0 px-0 md:inline-flex"
            aria-controls="workspace-navigation"
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={toggleSidebar}
          >
            {collapsed ? (
              <PanelLeftOpen aria-hidden="true" />
            ) : (
              <PanelLeftClose aria-hidden="true" />
            )}
          </Button>
        </div>
        <nav id="workspace-navigation" aria-label="Workspace" className="hidden md:mt-6 md:block">
          <a
            href="#repositories"
            aria-current="page"
            title="Repositories"
            className="flex min-h-9 items-center gap-2.5 rounded-md bg-sidebar-accent px-2.5 py-2 text-sm font-medium text-sidebar-accent-foreground group-data-[collapsed=true]:justify-center"
          >
            <BookOpen aria-hidden="true" className="size-4 shrink-0" />
            <span className="group-data-[collapsed=true]:sr-only">Repositories</span>
          </a>
        </nav>
        <div className="flex min-w-0 max-w-[65%] items-center gap-2 md:mt-auto md:max-w-none md:border-t md:border-sidebar-border md:pt-4 group-data-[collapsed=true]:md:justify-center">
          <Account account={account} />
        </div>
      </aside>
      <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 px-4 py-8 md:px-8 xl:px-10">
        <div className="mx-auto w-full max-w-(--settings-max-width)">{children}</div>
      </main>
    </div>
  );
}
