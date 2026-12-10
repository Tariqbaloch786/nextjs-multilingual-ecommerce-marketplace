import { AdminTableSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the pickup point list renders (the layout has already checked the admin role). */
export default function PickupPointsLoading() {
  return <AdminTableSkeleton />;
}
