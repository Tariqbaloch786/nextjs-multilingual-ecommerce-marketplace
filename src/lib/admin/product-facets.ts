/**
 * Keeps a product's variant-axis facets in step with its variants (server only).
 *
 * Storefront filters and facet counts (filtersWhere / getCatalogFacets in
 * src/lib/i18n-db.ts) read ProductAttribute rows, not variants. The seed
 * mirrors every variant colour and second-axis value (size or storage) into
 * ProductAttribute; admin edits and CSV imports must do the same, so call
 * syncVariantFacets inside the transaction that changed the variants.
 *
 * The axis attributes (VARIANT_AXIS_ATTRIBUTE_KEYS) are owned by the variants:
 * their ProductAttribute rows are replaced by exactly the values the variants
 * use. Spec editors must not offer them as free specs.
 */
import type { Prisma } from "@prisma/client";

/** Attributes whose ProductAttribute rows are derived from ProductVariant.colorValueId / sizeValueId. */
export const VARIANT_AXIS_ATTRIBUTE_KEYS = ["color", "size", "storage"] as const;
export type VariantAxisAttributeKey = (typeof VARIANT_AXIS_ATTRIBUTE_KEYS)[number];

export function isVariantAxisAttributeKey(key: string): key is VariantAxisAttributeKey {
  return (VARIANT_AXIS_ATTRIBUTE_KEYS as readonly string[]).includes(key);
}

/**
 * Replaces the product's color/size/storage ProductAttribute rows with the
 * values used by its variants. Returns the number of rows removed and added.
 */
export async function syncVariantFacets(tx: Prisma.TransactionClient, productId: number): Promise<{ removed: number; added: number }> {
  const axisAttributes = await tx.attribute.findMany({
    where: { key: { in: [...VARIANT_AXIS_ATTRIBUTE_KEYS] } },
    select: { id: true },
  });
  const axisAttributeIds = axisAttributes.map((a) => a.id);
  if (axisAttributeIds.length === 0) return { removed: 0, added: 0 };

  const variants = await tx.productVariant.findMany({
    where: { productId },
    select: { colorValueId: true, sizeValueId: true },
  });
  const valueIds = [
    ...new Set(variants.flatMap((v) => [v.colorValueId, v.sizeValueId]).filter((id): id is number => id !== null)),
  ];
  const values = valueIds.length
    ? await tx.attributeValue.findMany({
        where: { id: { in: valueIds }, attributeId: { in: axisAttributeIds } },
        select: { id: true, attributeId: true },
      })
    : [];
  const wanted = new Map(values.map((v) => [`${v.attributeId}:${v.id}`, v]));

  const existing = await tx.productAttribute.findMany({
    where: { productId, attributeId: { in: axisAttributeIds } },
    select: { attributeId: true, valueId: true },
  });
  const existingKeys = new Set(existing.map((row) => `${row.attributeId}:${row.valueId}`));

  const stale = existing.filter((row) => !wanted.has(`${row.attributeId}:${row.valueId}`));
  if (stale.length) {
    await tx.productAttribute.deleteMany({
      where: { productId, OR: stale.map((row) => ({ attributeId: row.attributeId, valueId: row.valueId })) },
    });
  }
  const missing = [...wanted.entries()].filter(([key]) => !existingKeys.has(key)).map(([, v]) => v);
  if (missing.length) {
    await tx.productAttribute.createMany({
      data: missing.map((v) => ({ productId, attributeId: v.attributeId, valueId: v.id })),
      skipDuplicates: true,
    });
  }
  return { removed: stale.length, added: missing.length };
}
