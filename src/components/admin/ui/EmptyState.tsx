import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Centered "nothing here" block for tables, lists and dashboard widgets (no
 * hooks; server or client). Pass translated strings.
 *
 * ```tsx
 * <EmptyState icon={PackageOpen} title={t("products.empty")} description={t("products.emptyHint")}
 *   action={<Link href="/admin/products/new" className={buttonClasses({ variant: "primary" })}>{t("products.add")}</Link>} />
 * ```
 */
export interface EmptyStateProps {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Smaller padding (inside cards / widgets). */
  compact?: boolean;
}

export function EmptyState({ icon: Icon, title, description, action, className, compact = false }: EmptyStateProps) {
  return (
    <div className={`flex flex-col items-center justify-center text-center ${compact ? "gap-2 px-4 py-6" : "gap-3 px-4 py-12"} ${className ?? ""}`}>
      {Icon && (
        <span className="flex size-12 items-center justify-center rounded-full bg-surface-muted text-muted-foreground">
          <Icon aria-hidden="true" className="size-6" />
        </span>
      )}
      <div className="max-w-md space-y-1">
        <p className="text-base font-semibold text-foreground">{title}</p>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {action && <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}
