import type { ReactNode } from "react";

export function StatusMessage({
  error = false,
  children,
}: {
  error?: boolean;
  children: ReactNode;
}) {
  return (
    <p
      role={error ? "alert" : "status"}
      className={`rounded-md border px-3 py-2 text-sm leading-[21px] wrap-anywhere ${error ? "border-destructive/30 bg-danger-bg text-destructive" : "border-border bg-card text-muted-foreground"}`}
    >
      {children}
    </p>
  );
}
