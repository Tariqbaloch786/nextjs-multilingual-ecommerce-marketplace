import { useTranslations } from "next-intl";
import { useCallback } from "react";
import type { DeleteProductsBlocked } from "@/lib/admin/products";

/**
 * Text for a refused product delete (deleteProducts → `in_use` + `blocked`): one
 * sentence per reason — ordered, reviews / questions (sellers), banner link. `bulk` =
 * the list's bulk action (counts of the selection); otherwise a single product.
 */
export function useProductDeleteBlockedText(): (blocked: DeleteProductsBlocked, bulk: boolean) => string {
  const t = useTranslations("admin.products.list");
  return useCallback(
    (blocked: DeleteProductsBlocked, bulk: boolean): string => {
      const parts: string[] = [];
      if (bulk) {
        parts.push(blocked.ordered.length > 0 ? t("bulkDeleteOrdered", { count: blocked.ordered.length }) : t("bulkDeleteNothing"));
        if (blocked.reviewed.length > 0) parts.push(t("bulkDeleteReviewed", { count: blocked.reviewed.length }));
        if (blocked.banners.length > 0) parts.push(t("bulkDeleteBanner", { count: blocked.banners.length }));
      } else {
        if (blocked.ordered.length > 0) parts.push(t("deleteOrdered"));
        if (blocked.reviewed.length > 0) parts.push(t("deleteReviewed"));
        if (blocked.banners.length > 0) parts.push(t("deleteBanner"));
      }
      return parts.length > 0 ? parts.join(" ") : t("bulkDeleteNothing");
    },
    [t],
  );
}
