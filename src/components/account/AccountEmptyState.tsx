import type { LucideIcon } from "lucide-react";
import { Link } from "@/i18n/navigation";

type Props = {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: { href: string; label: string };
};

/** Friendly empty state for account sections. Server- and client-safe. */
export function AccountEmptyState({ icon: Icon, title, description, action }: Props) {
  return (
    <div className="rounded-md border border-border bg-surface px-4 py-10 text-center">
      <span aria-hidden="true" className="mx-auto flex size-14 items-center justify-center rounded-full bg-brand-50 text-brand-700">
        <Icon className="size-7" />
      </span>
      <p className="mt-4 text-lg font-semibold wrap-break-word">{title}</p>
      {description && <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground wrap-break-word">{description}</p>}
      {action && (
        <Link
          href={action.href}
          className="mt-6 inline-flex min-h-10 items-center rounded-sm bg-brand-700 px-5 py-2 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {action.label}
        </Link>
      )}
    </div>
  );
}
