import { CatalogPageSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while a brand listing renders (its layout has already looked the brand up). */
export default function BrandLoading() {
  return <CatalogPageSkeleton />;
}
