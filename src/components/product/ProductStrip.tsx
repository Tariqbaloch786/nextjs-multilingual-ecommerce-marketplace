import { STRIP_CARD_SIZES } from "@/components/product/card-sizes";
import { ProductCard } from "@/components/product/ProductCard";
import type { ProductCard as ProductCardDto } from "@/lib/i18n-db";

/** Horizontally scrollable row of product cards (similar / recently viewed). */
export function ProductStrip({ products, label }: { products: ProductCardDto[]; label: string }) {
  if (products.length === 0) return null;
  return (
    <ul aria-label={label} className="scrollbar-hide -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2">
      {products.map((product) => (
        <li key={product.id} className="w-44 shrink-0 snap-start sm:w-52">
          <ProductCard product={product} sizes={STRIP_CARD_SIZES} />
        </li>
      ))}
    </ul>
  );
}
