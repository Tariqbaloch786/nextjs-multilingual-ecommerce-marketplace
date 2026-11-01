import { ProductCard } from "@/components/product/ProductCard";
import type { ProductCard as ProductCardDto } from "@/lib/i18n-db";

type Props = {
  products: ProductCardDto[];
  /** Number of leading cards rendered with image priority (above the fold). */
  priorityCount?: number;
  label?: string;
};

/** Responsive 2–6 column grid of product cards (prices in the locale's display currency, see ProductCard). */
export function ProductGrid({ products, priorityCount = 0, label }: Props) {
  return (
    <ul aria-label={label} className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {products.map((product, index) => (
        <li key={product.id}>
          <ProductCard product={product} priority={index < priorityCount} />
        </li>
      ))}
    </ul>
  );
}
