import { AdminTableSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the product list renders (the route group keeps the editor pages outside this boundary). */
export default function ProductsLoading() {
  return <AdminTableSkeleton />;
}
