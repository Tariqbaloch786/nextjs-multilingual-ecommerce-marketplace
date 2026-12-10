import { CatalogPageSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while a seller storefront renders (its layout has already looked the seller up). */
export default function SellerLoading() {
  return <CatalogPageSkeleton />;
}
