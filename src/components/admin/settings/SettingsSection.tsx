import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Card of one Settings section (no hooks: server or client). `id` is the heading id;
 * `anchor` (optional) is the section's own id for the in-page links of the page
 * (`/admin/settings#currencies`), offset below the sticky admin top bar.
 */
export function SettingsSection({
  id,
  anchor,
  icon: Icon,
  title,
  description,
  actions,
  children,
}: {
  id: string;
  anchor?: string;
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  /** Buttons on the inline end of the header (wrap below the title on phones). */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={anchor} aria-labelledby={id} className="scroll-mt-20 rounded-md border border-border bg-surface p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-brand-50 text-brand-700">
          <Icon aria-hidden="true" className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-[1_1_14rem]">
          <h2 id={id} className="text-base font-semibold wrap-break-word">
            {title}
          </h2>
          {description && <div className="mt-0.5 text-sm text-muted-foreground wrap-break-word">{description}</div>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}
