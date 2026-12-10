import { AdminTableSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the customer list renders (the route group keeps the customer pages outside this boundary). */
export default function CustomersLoading() {
  return <AdminTableSkeleton />;
}
