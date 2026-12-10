import { AdminTableSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the promo code list renders (the layout has already checked the admin role). */
export default function PromoCodesLoading() {
  return <AdminTableSkeleton />;
}
