"use client";

import { Package } from "lucide-react";
import Image from "next/image";
import type { ReactNode } from "react";
import { StatusBadge, type BadgeTone } from "@/components/admin/ui/StatusBadge";
import type { ModerationProduct, ModerationState } from "@/lib/admin/moderation";
import { safeMediaUrl } from "@/components/admin/moderation/table-config";

/** Badge colour per moderation state (the label carries the meaning). */
export const STATE_TONE: Record<ModerationState, BadgeTone> = {
  pending: "warning",
  approved: "success",
  hidden: "neutral",
};

export function StateBadge({ state, label }: { state: ModerationState; label: string }) {
  return <StatusBadge tone={STATE_TONE[state]}>{label}</StatusBadge>;
}

/** 40 px product thumbnail (admin thumbnails are never re-optimised). */
export function ProductThumb({ product, size = 40 }: { product: ModerationProduct; size?: 40 | 56 }) {
  const src = product.thumbUrl ? safeMediaUrl(product.thumbUrl) : null;
  const box = size === 56 ? "size-14" : "size-10";
  if (src) {
    return <Image src={src} alt="" width={size} height={size} unoptimized className={`${box} shrink-0 rounded-xs border border-border object-cover`} />;
  }
  return (
    <span aria-hidden="true" className={`flex ${box} shrink-0 items-center justify-center rounded-xs border border-border bg-surface-muted text-muted-foreground`}>
      <Package className="size-4" />
    </span>
  );
}

/** Thumbnail + product name (in its own language) + SKU. */
export function ProductCell({ product, untitled }: { product: ModerationProduct; untitled: string }) {
  return (
    <div className="flex min-w-0 items-center gap-3 text-start">
      <ProductThumb product={product} />
      <div className="min-w-0">
        <p lang={product.name ? product.nameLocale : undefined} className="line-clamp-2 text-sm font-medium wrap-break-word">
          {product.name || untitled}
        </p>
        <p className="truncate font-mono text-xs font-normal text-muted-foreground">{product.sku}</p>
      </div>
    </div>
  );
}

/** One "label: value" pair of a detail drawer. */
export function DetailItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 min-w-0 text-sm wrap-break-word text-foreground">{children}</dd>
    </div>
  );
}

/** Titled block inside a drawer. */
export function DetailSection({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="min-w-0 border-t border-border pt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}
