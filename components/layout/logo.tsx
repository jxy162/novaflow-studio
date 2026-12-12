import Link from "next/link";
import { cn } from "@/lib/utils";

export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <Link href="/" className={cn("group inline-flex items-center gap-2.5", className)} aria-label="NovaFlow 首页">
      <img
        src="/brand-mark.svg"
        alt=""
        width={32}
        height={32}
        draggable={false}
        className="size-8 shrink-0 select-none drop-shadow-[0_0_18px_rgba(198,255,74,.18)]"
      />
      {!compact ? (
        <span className="font-semibold tracking-[-0.03em] text-[var(--text)]">
          NOVA<span className="text-[var(--accent)]">FLOW</span>
        </span>
      ) : null}
    </Link>
  );
}
