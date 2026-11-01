import { notFound } from "next/navigation";

/**
 * Catch-all for unknown paths inside a valid locale, so they render the
 * localized not-found page (src/app/[locale]/not-found.tsx).
 */
export default function CatchAllPage() {
  notFound();
}
