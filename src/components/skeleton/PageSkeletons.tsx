import type { ReactNode } from "react";
import { ProductGridSkeleton } from "@/components/product/ProductCardSkeleton";
import { LoadingStatus } from "./LoadingStatus";

/**
 * Route-level loading skeletons (the loading.tsx files): the shapes of the real pages
 * so the layout does not jump when the content streams in. Text-free; LoadingStatus
 * announces the wait to screen readers.
 */

/** A grey placeholder block. */
export function Bar({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`rounded-sm bg-surface-muted ${className}`} />;
}

function Pulse({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div aria-busy="true" className={`animate-pulse motion-reduce:animate-none ${className}`}>
      <LoadingStatus />
      {children}
    </div>
  );
}

/** Category, brand, seller and search pages: filters column, heading, toolbar and card grid (CatalogShell). */
export function CatalogPageSkeleton({ withBreadcrumbs = true }: { withBreadcrumbs?: boolean }) {
  return (
    <Pulse className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <div className="md:grid md:grid-cols-[16rem_minmax(0,1fr)] md:gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <div className="hidden space-y-4 md:block" aria-hidden="true">
          <Bar className="h-5 w-24" />
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="space-y-2 border-b border-border pb-4">
              <Bar className="h-4 w-1/2" />
              <Bar className="h-3 w-3/4" />
              <Bar className="h-3 w-2/3" />
              <Bar className="h-3 w-1/2" />
            </div>
          ))}
        </div>
        <div className="min-w-0">
          {withBreadcrumbs && <Bar className="h-4 w-48 max-w-full" />}
          <Bar className="mt-3 h-8 w-64 max-w-full" />
          <Bar className="mt-2 h-4 w-28" />
          <div className="mt-4 flex gap-2 overflow-hidden" aria-hidden="true">
            {Array.from({ length: 5 }, (_, index) => (
              <Bar key={index} className="h-8 w-24 shrink-0 rounded-full" />
            ))}
          </div>
          <div className="mt-4 flex items-center justify-between gap-3">
            <Bar className="h-9 w-28" />
            <Bar className="h-9 w-40" />
          </div>
          <div className="mt-7">
            <ProductGridSkeleton count={12} />
          </div>
        </div>
      </div>
    </Pulse>
  );
}

/** Product page: breadcrumbs, gallery (thumbnails + 3:4 image) and the buy column. */
export function ProductPageSkeleton() {
  return (
    <Pulse className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <Bar className="h-4 w-72 max-w-full" />
      <div className="mt-4 grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 gap-3">
          <div className="hidden w-16 shrink-0 flex-col gap-2 md:flex" aria-hidden="true">
            {Array.from({ length: 4 }, (_, index) => (
              <Bar key={index} className="aspect-[3/4] w-full" />
            ))}
          </div>
          <Bar className="aspect-[3/4] min-w-0 flex-1 rounded-md" />
        </div>
        <div className="min-w-0 space-y-5">
          <div className="space-y-3 rounded-md border border-border bg-surface p-4">
            <Bar className="h-4 w-24" />
            <Bar className="h-7 w-full" />
            <Bar className="h-7 w-2/3" />
            <Bar className="h-4 w-40" />
            <Bar className="h-9 w-36" />
            <div className="flex gap-2" aria-hidden="true">
              {Array.from({ length: 4 }, (_, index) => (
                <Bar key={index} className="size-10 rounded-full" />
              ))}
            </div>
            <Bar className="h-11 w-full" />
          </div>
          <div className="space-y-2 rounded-md border border-border bg-surface p-4">
            <Bar className="h-4 w-32" />
            <Bar className="h-4 w-2/3" />
            <Bar className="h-4 w-1/2" />
          </div>
          <div className="space-y-2 rounded-md border border-border bg-surface p-4">
            <Bar className="h-3 w-20" />
            <div className="flex items-center gap-3">
              <Bar className="size-12 rounded-md" />
              <Bar className="h-4 w-40" />
            </div>
          </div>
        </div>
      </div>
    </Pulse>
  );
}

/** Cart page: heading, line list and the summary column (CartView). */
export function CartPageSkeleton() {
  return (
    <Pulse className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <Bar className="mb-4 h-8 w-40" />
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_20rem] lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-3 rounded-md border border-border bg-surface p-4">
          <Bar className="h-5 w-48" />
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="flex gap-3 border-t border-border pt-3">
              <Bar className="aspect-[3/4] w-20 shrink-0 rounded-md" />
              <div className="min-w-0 flex-1 space-y-2">
                <Bar className="h-5 w-24" />
                <Bar className="h-4 w-full" />
                <Bar className="h-4 w-1/2" />
                <Bar className="h-9 w-28" />
              </div>
            </div>
          ))}
        </div>
        <div className="space-y-3 self-start rounded-md border border-border bg-surface p-4">
          <Bar className="h-5 w-32" />
          <Bar className="h-4 w-full" />
          <Bar className="h-4 w-full" />
          <Bar className="h-7 w-2/3" />
          <Bar className="h-11 w-full" />
        </div>
      </div>
    </Pulse>
  );
}

/** Account section content (the account layout's menu stays on screen): heading and cards. */
export function AccountContentSkeleton({ cards = 3 }: { cards?: number }) {
  return (
    <Pulse>
      <Bar className="mb-4 h-8 w-56 max-w-full" />
      <div className="space-y-3">
        {Array.from({ length: cards }, (_, index) => (
          <div key={index} className="space-y-3 rounded-md border border-border bg-surface p-4">
            <div className="flex items-center justify-between gap-3">
              <Bar className="h-5 w-40" />
              <Bar className="h-6 w-20 rounded-full" />
            </div>
            <Bar className="h-4 w-2/3" />
            <div className="flex gap-2" aria-hidden="true">
              {Array.from({ length: 4 }, (_, image) => (
                <Bar key={image} className="aspect-[3/4] w-12 rounded-sm" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </Pulse>
  );
}

/** Admin list pages (the admin frame stays on screen): page header, toolbar and table rows (DataTable). */
export function AdminTableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <Pulse className="min-w-0">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 md:mb-6">
        <Bar className="h-7 w-48 max-w-full" />
        <Bar className="h-10 w-32" />
      </div>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Bar className="h-10 w-full sm:w-64" />
          <Bar className="h-10 w-28" />
          <Bar className="h-10 w-28" />
        </div>
        <div className="overflow-hidden rounded-md border border-border bg-surface">
          <Bar className="h-11 w-full rounded-none border-b border-border" />
          {Array.from({ length: rows }, (_, index) => (
            <div key={index} className="flex items-center gap-4 border-b border-border px-4 py-3 last:border-b-0">
              <Bar className="size-10 shrink-0" />
              <Bar className="h-4 min-w-0 flex-[2]" />
              <Bar className="hidden h-4 flex-1 sm:block" />
              <Bar className="hidden h-4 flex-1 md:block" />
              <Bar className="h-6 w-16 shrink-0 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </Pulse>
  );
}
