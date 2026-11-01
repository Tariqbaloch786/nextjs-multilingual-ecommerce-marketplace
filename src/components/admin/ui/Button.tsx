import type { LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, Ref } from "react";
import { Spinner } from "@/components/admin/ui/Spinner";

/**
 * Admin buttons (no hooks: usable from server and client components; event
 * handlers of course need a client parent).
 *
 * ```tsx
 * <Button variant="primary" icon={Plus} onClick={…}>{t("add")}</Button>
 * <Button variant="danger" loading={pending}>{t("delete")}</Button>
 * <Link href="/admin/products/new" className={buttonClasses({ variant: "primary" })}>…</Link>
 * ```
 */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "dangerGhost";
export type ButtonSize = "sm" | "md" | "icon" | "iconSm";

/** A lucide-react icon component (the only icon set we use). */
export type IconComponent = LucideIcon;

const BASE =
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-sm font-medium whitespace-nowrap transition-colors select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-brand-700 text-brand-foreground hover:bg-brand-800",
  secondary: "border border-border bg-surface text-foreground hover:bg-surface-muted",
  ghost: "text-foreground hover:bg-surface-muted",
  danger: "bg-danger text-danger-foreground hover:bg-red-700",
  dangerGhost: "text-danger hover:bg-red-50",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-sm",
  md: "h-10 px-4 text-sm",
  icon: "size-10",
  iconSm: "size-8",
};

/** Class string for button-looking links and custom elements. */
export function buttonClasses({ variant = "secondary", size = "md", className }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}): string {
  return [BASE, VARIANTS[variant], SIZES[size], className].filter(Boolean).join(" ");
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, disables the button and sets aria-busy. */
  loading?: boolean;
  /** Leading icon (replaced by the spinner while loading). */
  icon?: IconComponent;
  ref?: Ref<HTMLButtonElement>;
}

/** `type` defaults to "button" (pass type="submit" explicitly). */
export function Button({ variant = "secondary", size = "md", loading = false, icon: Icon, className, children, disabled, type = "button", ref, ...rest }: ButtonProps) {
  const iconClass = size === "sm" || size === "iconSm" ? "size-4" : "size-[18px]";
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses({ variant, size, className })}
      {...rest}
    >
      {loading ? <Spinner className={iconClass} /> : Icon ? <Icon aria-hidden="true" className={iconClass} /> : null}
      {children}
    </button>
  );
}
