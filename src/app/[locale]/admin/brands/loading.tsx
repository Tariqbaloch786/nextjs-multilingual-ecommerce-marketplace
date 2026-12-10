import { AdminTableSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the brand list renders (the layout has already checked the admin role). */
export default function BrandsLoading() {
  return <AdminTableSkeleton />;
}
