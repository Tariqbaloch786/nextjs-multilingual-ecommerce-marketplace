import { X } from "lucide-react";
import { Link } from "@/i18n/navigation";

export interface ModerationTab {
  key: string;
  label: string;
  /** Rows in this tab with the current search / filters (shown as a badge). */
  count: number;
  href: string;
}

/**
 * Status tabs of the review and question queues as a row of links (server or client):
 * the active tab is `aria-current="page"`, every tab shows its count, and the row
 * scrolls horizontally on narrow screens.
 */
export function ModerationTabs({ label, tabs, active, formatCount }: { label: string; tabs: readonly ModerationTab[]; active: string; formatCount: (count: number) => string }) {
  return (
    <nav aria-label={label} className="scrollbar-hide mb-3 overflow-x-auto border-b border-border">
      <ul className="-mb-px flex min-w-max">
        {tabs.map((tab) => {
          const selected = tab.key === active;
          return (
            <li key={tab.key}>
              <Link
                href={tab.href}
                aria-current={selected ? "page" : undefined}
                className={`flex h-10 items-center gap-2 border-b-2 px-3 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
                  selected ? "border-brand-700 font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`min-w-6 rounded-full px-1.5 py-0.5 text-center text-xs leading-4 font-medium tabular-nums ${
                    selected ? "bg-brand-100 text-brand-800" : "bg-surface-muted text-muted-foreground"
                  }`}
                >
                  {formatCount(tab.count)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** "Product: Summer dress ×" chip of the `product` filter (the × link removes it). */
export function FilterChip({ label, clearHref, clearLabel, lang }: { label: string; clearHref: string; clearLabel: string; lang?: string }) {
  return (
    <p className="mb-3 inline-flex max-w-full items-center gap-1 rounded-full border border-brand-200 bg-brand-50 py-1 ps-3 pe-1 text-sm text-brand-800">
      <span lang={lang} className="min-w-0 truncate">
        {label}
      </span>
      <Link
        href={clearHref}
        aria-label={clearLabel}
        title={clearLabel}
        className="flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-brand-700"
      >
        <X aria-hidden="true" className="size-3.5" />
      </Link>
    </p>
  );
}
