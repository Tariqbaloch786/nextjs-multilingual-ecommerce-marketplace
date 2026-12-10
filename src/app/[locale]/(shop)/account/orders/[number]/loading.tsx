import { AccountContentSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while an order page renders (its layout has already loaded the order, see order-route.ts). */
export default function OrderLoading() {
  return <AccountContentSkeleton cards={4} />;
}
