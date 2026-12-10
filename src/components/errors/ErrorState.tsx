import type { ReactNode } from "react";

/**
 * Card layout shared by the error and not-found pages (storefront, admin and
 * the root-level fallbacks). Presentational only — no hooks — so it renders
 * in server components (not-found) and client error boundaries alike; the
 * caller passes translated strings.
 */
export interface ErrorStateProps {
  /** Decorative icon above the heading (render it with aria-hidden). */
  icon?: ReactNode;
  title: string;
  description?: string;
  /** Short technical reference (the error digest) shown below the description. */
  reference?: string;
  /** Actions and extra content (buttons, a search form). */
  children?: ReactNode;
  /** "page": centred on a full-height screen (no site chrome around it); "section": inside a layout. */
  variant?: "page" | "section";
}

export const errorPrimaryButtonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-sm bg-brand-700 px-4 py-2 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export const errorSecondaryButtonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-sm border border-border bg-surface px-4 py-2 text-sm font-semibold text-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export function ErrorState({ icon, title, description, reference, children, variant = "section" }: ErrorStateProps) {
  const outer =
    variant === "page"
      ? "mx-auto flex min-h-dvh w-full max-w-7xl flex-col items-center justify-center px-4 py-16 text-center"
      : "mx-auto flex w-full max-w-7xl flex-col items-center justify-center px-4 py-12 text-center md:py-16";
  return (
    <div className={outer}>
      <div className="w-full max-w-lg rounded-md border border-border bg-surface p-6 shadow-sm md:p-8">
        {icon && <div className="mx-auto mb-3 flex justify-center text-muted-foreground">{icon}</div>}
        <h1 className="text-2xl font-bold tracking-tight text-foreground wrap-break-word">{title}</h1>
        {description && <p className="mt-2 text-muted-foreground wrap-break-word">{description}</p>}
        {reference && <p className="mt-3 font-mono text-xs text-muted-foreground break-all">{reference}</p>}
        {children && <div className="mt-6 flex flex-col items-stretch gap-4">{children}</div>}
      </div>
    </div>
  );
}
