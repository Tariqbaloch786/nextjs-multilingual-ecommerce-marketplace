import { AdminTableSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the order list renders (the route group keeps the order pages outside this boundary). */
export default function OrdersLoading() {
  return <AdminTableSkeleton />;
}
