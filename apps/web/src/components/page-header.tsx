import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-col items-start justify-between gap-5 border-b border-border pb-6 lg:flex-row lg:items-end">
      <div className="min-w-0 space-y-2">
        <h1 className="text-3xl leading-9 font-semibold tracking-[-0.025em]">{title}</h1>
        <p className="text-sm leading-[21px] text-muted-foreground">{description}</p>
      </div>
      {children}
    </header>
  );
}
