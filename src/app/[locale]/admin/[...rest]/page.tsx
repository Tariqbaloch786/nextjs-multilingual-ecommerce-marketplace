import { notFound } from "next/navigation";

/**
 * Catch-all for unknown /{locale}/admin/… paths so they render the admin 404
 * (src/app/[locale]/admin/not-found.tsx) inside the admin shell instead of
 * the storefront's catch-all.
 */
export default function AdminCatchAllPage() {
  notFound();
}
