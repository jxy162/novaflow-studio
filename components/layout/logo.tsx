import Link from "next/link";
import { cn } from "@/lib/utils";

export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <Link href="/" className={cn("group inline-flex items-center gap-2.5", className)}>
      <span className="relative grid size-8 place-items-center overflow-hidden rounded-[10px] bg-[var(--accent)] shadow-[0_0_24px_rgba(198,255,74,.16)]">
        <span className="absolute left-[8px] top-[6px] h-[20px] w-[5px] -skew-x-12 rounded-full bg-[#111507]" />
        <span className="absolute left-[17px] top-[11px] h-[15px] w-[5px] -skew-x-12 rounded-full bg-[#111507]/55" />
      </span>
      {!compact ? (
        <span className="font-semibold tracking-[-0.03em] text-[var(--text)]">
          NOVA<span className="text-[var(--accent)]">FLOW</span>
        </span>
      ) : null}
    </Link>
  );
}
