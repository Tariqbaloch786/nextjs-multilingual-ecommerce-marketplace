import { AdminTableSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the banner list renders (the layout has already checked the admin role). */
export default function BannersLoading() {
  return <AdminTableSkeleton />;
}
