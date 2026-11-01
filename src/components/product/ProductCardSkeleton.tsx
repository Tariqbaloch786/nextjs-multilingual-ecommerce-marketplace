/** Placeholder matching ProductCard's layout, shown while a listing is loading. */
export function ProductCardSkeleton() {
  return (
    <div aria-hidden="true" className="flex animate-pulse flex-col gap-2">
      <div className="aspect-[3/4] rounded-md bg-surface-muted" />
      <div className="h-5 w-1/2 rounded-sm bg-surface-muted" />
      <div className="h-4 w-full rounded-sm bg-surface-muted" />
      <div className="h-4 w-3/4 rounded-sm bg-surface-muted" />
      <div className="h-3 w-1/3 rounded-sm bg-surface-muted" />
      <div className="mt-auto h-9 rounded-sm bg-surface-muted" />
    </div>
  );
}

export function ProductGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {Array.from({ length: count }, (_, index) => (
        <li key={index}>
          <ProductCardSkeleton />
        </li>
      ))}
    </ul>
  );
}
