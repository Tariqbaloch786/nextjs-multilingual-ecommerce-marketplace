/**
 * `sizes` hints for ProductCard images: the rendered card width per breakpoint, so the
 * image optimizer picks the smallest file that is still sharp. They follow the grids'
 * Tailwind classes (2 / 3 / 4 / 5 / 6 columns at base / sm / md / lg / xl, gap-x-3) inside
 * the `max-w-7xl px-4` container — change both together.
 */

/** Full-width grids (home sections, recommended feed, favorites): 6 × 198px at xl. */
export const GRID_CARD_SIZES =
  "(min-width: 1280px) 198px, (min-width: 1024px) calc(20vw - 16px), (min-width: 768px) calc(25vw - 17px), (min-width: 640px) calc(33.3vw - 19px), calc(50vw - 22px)";

/** Listing results next to the filters column (CatalogShell: 16rem / 18rem + gap-6 from md / lg): 6 × 146px at xl. */
export const CATALOG_CARD_SIZES =
  "(min-width: 1280px) 146px, (min-width: 1024px) calc(20vw - 79px), (min-width: 768px) calc(25vw - 87px), (min-width: 640px) calc(33.3vw - 19px), calc(50vw - 22px)";

/** Horizontal strips (similar / recently viewed): w-44, sm:w-52. */
export const STRIP_CARD_SIZES = "(min-width: 640px) 208px, 176px";
