import { AccountContentSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while the profile page renders (the account menu stays on screen). */
export default function ProfileLoading() {
  return <AccountContentSkeleton cards={2} />;
}
