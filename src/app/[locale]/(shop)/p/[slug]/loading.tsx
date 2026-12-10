import { ProductPageSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while a product page renders (its layout has already resolved the product, see product-route.ts). */
export default function ProductLoading() {
  return <ProductPageSkeleton />;
}
