import Image from "next/image";
import { AfterHydration } from "@/components/AfterHydration";
import { Link } from "@/i18n/navigation";
import type { CategoryNode } from "@/lib/i18n-db";

/** Tiles whose image is in the server HTML (the first screen on phones); the others load after hydration. */
const INITIAL_TILE_IMAGES = 4;

type Props = {
  categories: CategoryNode[];
  label: string;
};

function TileImage({ src }: { src: string }) {
  return (
    <Image
      src={src}
      alt=""
      fill
      sizes="(min-width: 768px) 160px, (min-width: 640px) 144px, 128px"
      className="object-cover transition-transform duration-300 group-hover:scale-105"
    />
  );
}

/** Horizontally scrollable row of category tiles (image + name). */
export function CategoryTiles({ categories, label }: Props) {
  return (
    <ul
      aria-label={label}
      className="scrollbar-hide -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1"
    >
      {categories.map((category, index) => (
        <li key={category.id} className="w-32 shrink-0 snap-start sm:w-36 md:w-40">
          <Link
            href={`/c/${category.slug}`}
            className="group block rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <div className="relative aspect-[3/2] overflow-hidden rounded-md bg-surface-muted">
              {category.imageUrl &&
                (index < INITIAL_TILE_IMAGES ? (
                  <TileImage src={category.imageUrl} />
                ) : (
                  <AfterHydration>
                    <TileImage src={category.imageUrl} />
                  </AfterHydration>
                ))}
            </div>
            <p className="mt-1.5 line-clamp-2 text-center text-sm leading-snug font-medium group-hover:text-brand-700">
              {category.name}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
