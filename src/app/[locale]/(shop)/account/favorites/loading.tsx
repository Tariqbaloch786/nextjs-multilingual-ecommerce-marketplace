import { AccountContentSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the favorites page renders. */
export default function AccountFavoritesLoading() {
  return <AccountContentSkeleton cards={2} />;
}
