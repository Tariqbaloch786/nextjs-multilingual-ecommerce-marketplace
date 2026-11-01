import type { ReactNode } from "react";

/**
 * Small coloured pill for statuses (order status, moderation state, active /
 * inactive …). The caller maps its status to a tone and passes the translated
 * label as children; the text carries the meaning, colour only reinforces it.
 *
 * ```tsx
 * <StatusBadge tone={order.status === "CANCELLED" ? "danger" : "info"}>{t(`orderStatus.${order.status}`)}</StatusBadge>
 * ```
 */
export type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger" | "brand";

const TONES: Record<BadgeTone, { pill: string; dot: string }> = {
  neutral: { pill: "border-neutral-200 bg-neutral-100 text-neutral-700", dot: "bg-neutral-400" },
  info: { pill: "border-sky-200 bg-sky-50 text-sky-800", dot: "bg-sky-500" },
  success: { pill: "border-green-200 bg-green-50 text-green-800", dot: "bg-success" },
  warning: { pill: "border-amber-200 bg-amber-50 text-amber-800", dot: "bg-amber-500" },
  danger: { pill: "border-red-200 bg-red-50 text-red-800", dot: "bg-danger" },
  brand: { pill: "border-brand-200 bg-brand-50 text-brand-800", dot: "bg-brand-600" },
};

export interface StatusBadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  /** Leading dot (default true). */
  dot?: boolean;
  className?: string;
  /** Extra context for screen readers / tooltips. */
  title?: string;
}

export function StatusBadge({ tone = "neutral", children, dot = true, className, title }: StatusBadgeProps) {
  const style = TONES[tone];
  return (
    <span
      title={title}
      className={`inline-flex max-w-full items-center gap-1.5 rounded-sm border px-2 py-0.5 text-xs leading-5 font-medium whitespace-nowrap ${style.pill} ${className ?? ""}`}
    >
      {dot && <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${style.dot}`} />}
      <span className="truncate">{children}</span>
    </span>
  );
}
