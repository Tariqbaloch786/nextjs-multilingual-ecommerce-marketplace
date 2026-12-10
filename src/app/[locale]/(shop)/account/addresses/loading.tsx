import { AccountContentSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the address book renders. */
export default function AddressesLoading() {
  return <AccountContentSkeleton cards={2} />;
}
