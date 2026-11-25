import type { ComponentProps } from "react";

const variants = {
  primary: "border-primary bg-primary text-primary-foreground hover:bg-primary/85",
  outline: "border-input bg-card text-card-foreground hover:bg-accent",
  ghost: "border-transparent text-foreground hover:bg-accent",
};

export function Button({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof variants }) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-md border px-3 py-1.5 text-sm leading-5 font-medium motion-safe:transition-colors disabled:cursor-not-allowed disabled:opacity-55 [&_svg]:size-4 [&_svg]:shrink-0 ${variants[variant]} ${className}`}
      {...props}
    />
  );
}
