"use client";

import { AlertCircle, ChevronDown, ListTree } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Layout pieces of the product editor: a card per section (with the anchor id the
 * section nav and F3's links use) and the section nav — sticky list on desktop,
 * a collapsible "Sections" disclosure on phones.
 */

export function EditorSection({
  id,
  title,
  description,
  actions,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const titleId = `${id}-title`;
  return (
    <section id={id} aria-labelledby={titleId} className="min-w-0 scroll-mt-20 rounded-md border border-border bg-surface p-4 md:scroll-mt-24 md:p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-[1_1_14rem]">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {title}
          </h2>
          {description && <div className="mt-0.5 text-sm text-muted-foreground">{description}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}

export interface EditorSectionLink {
  id: string;
  label: string;
  hasError?: boolean;
}

/** Section anchors with scroll-spy (desktop) and a disclosure (phones). */
export function SectionNav({ sections }: { sections: readonly EditorSectionLink[] }) {
  const t = useTranslations("admin.products.editor");
  const [active, setActive] = useState<string | null>(sections[0]?.id ?? null);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const ids = sections.map((section) => section.id).join(",");

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const visible = new Set<string>();
    const order = ids.split(",");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        const first = order.find((id) => visible.has(id));
        if (first) setActive(first);
      },
      { rootMargin: "-96px 0px -55% 0px" },
    );
    for (const id of order) {
      const element = document.getElementById(id);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [ids]);

  const links = (onNavigate?: () => void) => (
    <ul className="space-y-0.5">
      {sections.map((section) => {
        const current = section.id === active;
        return (
          <li key={section.id}>
            <a
              href={`#${section.id}`}
              onClick={() => {
                setActive(section.id);
                onNavigate?.();
              }}
              aria-current={current ? "location" : undefined}
              className={`flex items-center justify-between gap-2 rounded-sm px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700 ${
                current ? "bg-brand-50 font-semibold text-brand-800" : "text-foreground hover:bg-surface-muted"
              }`}
            >
              <span className="min-w-0 truncate">{section.label}</span>
              {section.hasError && (
                <>
                  <AlertCircle aria-hidden="true" className="size-4 shrink-0 text-danger" />
                  <span className="sr-only">{t("sectionHasErrors")}</span>
                </>
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );

  return (
    <nav aria-label={t("sectionsLabel")} className="min-w-0 lg:sticky lg:top-24 lg:self-start">
      <details ref={detailsRef} className="group rounded-md border border-border bg-surface lg:hidden">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700 [&::-webkit-details-marker]:hidden">
          <ListTree aria-hidden="true" className="size-4 text-muted-foreground" />
          <span className="flex-1">{t("sectionsLabel")}</span>
          {sections.some((section) => section.hasError) && <AlertCircle aria-hidden="true" className="size-4 text-danger" />}
          <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="border-t border-border p-2">{links(() => detailsRef.current?.removeAttribute("open"))}</div>
      </details>
      <div className="hidden rounded-md border border-border bg-surface p-2 lg:block">
        <p className="px-3 pt-1 pb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("sectionsLabel")}</p>
        {links()}
      </div>
    </nav>
  );
}

/** Small amber / info callout used inside sections. */
export function Callout({ tone = "info", icon, children, action }: { tone?: "info" | "warning"; icon?: ReactNode; children: ReactNode; action?: ReactNode }) {
  const style = tone === "warning" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900";
  return (
    <div className={`flex flex-wrap items-start gap-2 rounded-sm border px-3 py-2 text-sm ${style}`}>
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0 flex-[1_1_14rem] wrap-break-word">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
