import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60 disabled:pointer-events-none disabled:opacity-45 active:translate-y-px [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--accent)] !text-[#101304] font-semibold shadow-[0_0_0_1px_rgba(198,255,74,.18),0_8px_24px_rgba(150,210,40,.15)] hover:brightness-105",
        secondary:
          "bg-white/[0.065] text-[var(--text)] border border-white/[0.08] hover:bg-white/[0.1]",
        outline:
          "border border-white/[0.12] bg-transparent text-[var(--text)] hover:border-white/[0.2] hover:bg-white/[0.04]",
        ghost: "text-[var(--muted)] hover:bg-white/[0.06] hover:text-[var(--text)]",
        danger: "bg-red-500/12 text-red-300 border border-red-400/20 hover:bg-red-500/18",
        subtle: "bg-white/[0.04] text-[var(--muted)] hover:bg-white/[0.07] hover:text-[var(--text)]"
      },
      size: {
        default: "h-9 px-3.5",
        sm: "h-8 rounded-lg px-2.5 text-xs",
        lg: "h-11 rounded-xl px-5",
        icon: "size-9 p-0"
      }
    },
    defaultVariants: { variant: "default", size: "default" }
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  }
);
Button.displayName = "Button";
