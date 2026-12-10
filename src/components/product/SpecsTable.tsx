import type { ProductAttributeDto } from "@/lib/i18n-db";

type Props = {
  id?: string;
  title: string;
  attributes: ProductAttributeDto[];
  /** Show only the first N rows (key specs block). */
  limit?: number;
};

/** Anchor targets ("All specifications") clear the sticky header: 57 px on phones, 105 px from md. */
const ANCHOR_OFFSET = "scroll-mt-20 md:scroll-mt-28";

/** Two-column specifications table built from the product's grouped attributes. */
export function SpecsTable({ id, title, attributes, limit }: Props) {
  const rows = limit ? attributes.slice(0, limit) : attributes;
  if (rows.length === 0) return null;
  return (
    <section id={id} aria-labelledby={id ? `${id}-title` : undefined} className={id ? ANCHOR_OFFSET : undefined}>
      <h2 id={id ? `${id}-title` : undefined} className="text-base font-bold md:text-lg">
        {title}
      </h2>
      <dl className="mt-2 grid grid-cols-[minmax(6rem,40%)_minmax(0,1fr)] gap-x-4 text-sm md:gap-x-6">
        {rows.map((group) => (
          <div key={group.attributeId} className="col-span-2 grid grid-cols-subgrid border-b border-border py-2 last:border-b-0">
            <dt className="wrap-break-word text-muted-foreground">{group.name}</dt>
            <dd className="flex min-w-0 flex-wrap items-center gap-1.5 wrap-break-word">
              {group.values.map((value) => (
                <span key={value.id} className="inline-flex items-center gap-1">
                  {value.colorHex && (
                    <span aria-hidden="true" className="inline-block size-3 rounded-full border border-black/10" style={{ backgroundColor: value.colorHex }} />
                  )}
                  {value.label}
                </span>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
