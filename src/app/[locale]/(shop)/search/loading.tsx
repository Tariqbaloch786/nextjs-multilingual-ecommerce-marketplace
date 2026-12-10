import { CatalogPageSkeleton } from "@/components/skeleton/PageSkeletons";

/** Shown while search results render (the search page never redirects or 404s). */
export default function SearchLoading() {
  return <CatalogPageSkeleton withBreadcrumbs={false} />;
}
