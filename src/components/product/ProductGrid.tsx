import { GRID_CARD_SIZES } from "@/components/product/card-sizes";
import { ProductCard } from "@/components/product/ProductCard";
import type { ProductCard as ProductCardDto } from "@/lib/i18n-db";

type Props = {
  products: ProductCardDto[];
  /** Number of leading cards whose first image loads eagerly (above the fold); no preload. */
  eagerCount?: number;
  /** Cards from this index on mount their image after hydration (grids that start near the first screen). */
  deferImagesFrom?: number;
  label?: string;
  /** Card width hint (card-sizes.ts); the full-width grid by default. */
  sizes?: string;
};

/** Responsive 2–6 column grid of product cards (prices in the locale's display currency, see ProductCard). */
export function ProductGrid({ products, eagerCount = 0, deferImagesFrom, label, sizes = GRID_CARD_SIZES }: Props) {
  return (
    <ul aria-label={label} className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {products.map((product, index) => (
        <li key={product.id}>
          <ProductCard
            product={product}
            eager={index < eagerCount}
            deferImage={deferImagesFrom !== undefined && index >= deferImagesFrom}
            sizes={sizes}
          />
        </li>
      ))}
    </ul>
  );
}
