import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      className={cn(
        "flex h-10 w-full rounded-xl border border-white/[0.12] bg-[#0b0d11] px-3 text-[13px] font-medium text-[var(--text)] shadow-[inset_0_1px_0_rgba(255,255,255,.025)] outline-none transition placeholder:font-normal placeholder:text-[var(--subtle)] hover:border-white/[0.18] focus:border-[var(--accent)]/55 focus:ring-2 focus:ring-[var(--accent)]/12 disabled:cursor-not-allowed disabled:opacity-55",
        className
      )}
      ref={ref}
      {...props}
    />
  )
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      className={cn(
        "flex min-h-24 w-full resize-y rounded-xl border border-white/[0.12] bg-[#0b0d11] px-3 py-2.5 text-[13px] font-medium leading-6 text-[var(--text)] shadow-[inset_0_1px_0_rgba(255,255,255,.025)] outline-none transition placeholder:font-normal placeholder:text-[var(--subtle)] hover:border-white/[0.18] focus:border-[var(--accent)]/55 focus:ring-2 focus:ring-[var(--accent)]/12 disabled:cursor-not-allowed disabled:opacity-55",
        className
      )}
      ref={ref}
      {...props}
    />
  )
);
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        "select-chevron flex h-10 w-full appearance-none rounded-xl border border-white/[0.12] bg-[#0b0d11] px-3 text-[13px] font-medium text-[var(--text)] shadow-[inset_0_1px_0_rgba(255,255,255,.025)] outline-none transition hover:border-white/[0.18] focus:border-[var(--accent)]/55 focus:ring-2 focus:ring-[var(--accent)]/12 disabled:cursor-not-allowed disabled:opacity-55",
        className
      )}
      {...props}
    >
      {children}
    </select>
  )
);
Select.displayName = "Select";

export function Field({
  label,
  hint,
  children,
  className
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block space-y-2", className)}>
      <span className="flex items-center justify-between gap-3">
        <span className="text-[12px] font-semibold text-[var(--muted-strong)]">{label}</span>
        {hint ? <span className="text-[10px] font-medium text-[var(--subtle)]">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}

export function Badge({
  children,
  className
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex w-fit justify-self-start items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.06em]",
        className
      )}
    >
      {children}
    </span>
  );
}
