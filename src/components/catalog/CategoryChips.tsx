import { Link } from "@/i18n/navigation";
import type { CategoryNode } from "@/lib/i18n-db";

/** Horizontal row of category links (children of a category, or siblings of a leaf). */
export function CategoryChips({ categories, label }: { categories: CategoryNode[]; label: string }) {
  if (categories.length === 0) return null;
  return (
    <nav aria-label={label} className="scrollbar-hide -mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
      <ul className="flex gap-2 md:flex-wrap">
        {categories.map((category) => (
          <li key={category.id} className="shrink-0">
            <Link
              href={`/c/${category.slug}`}
              className="inline-flex max-w-64 rounded-full border border-border bg-surface px-3 py-1 text-sm whitespace-nowrap hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <span className="truncate">{category.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
