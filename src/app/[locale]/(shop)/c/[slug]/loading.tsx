import { CatalogPageSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while a category listing renders (its layout has already resolved the category, see category-route.ts). */
export default function CategoryLoading() {
  return <CatalogPageSkeleton />;
}
