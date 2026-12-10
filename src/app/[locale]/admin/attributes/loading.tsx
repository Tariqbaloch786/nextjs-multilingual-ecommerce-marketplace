import { AdminTableSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the attribute list renders (the layout has already checked the admin role). */
export default function AttributesLoading() {
  return <AdminTableSkeleton />;
}
