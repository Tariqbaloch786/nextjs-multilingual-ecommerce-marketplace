"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { Camera, Check, EyeOff, MessageSquareText, Pencil, Store, Trash2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { parseAsInteger, useQueryState } from "nuqs";
import { useCallback, useMemo, useState, useTransition, type ReactNode } from "react";
import { approveReviews, deleteReviewsAction, hideReviews } from "@/actions/admin/moderation";
import { ProductCell, StateBadge } from "@/components/admin/moderation/moderation-ui";
import { ReviewDrawer } from "@/components/admin/moderation/ReviewDrawer";
import { REVIEW_RATINGS, REVIEWS_TABLE } from "@/components/admin/moderation/table-config";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { actionsColumn, type RowAction } from "@/components/admin/ui/data-table-columns";
import { DataTable, type BulkAction } from "@/components/admin/ui/DataTable";
import { Stars } from "@/components/product/Stars";
import { LOCALES } from "@/config/site";
import { useRouter } from "@/i18n/navigation";
import type { AdminReviewRow } from "@/lib/admin/moderation";
import type { FilterDef, FilterKey } from "@/lib/admin/table-params";

export interface ReviewsTableProps {
  rows: AdminReviewRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** ADMIN: approve / hide / delete (single and bulk). Sellers only open and reply. */
  canModerate: boolean;
  /** Review of `?open=` (deep link), loaded by the page. */
  initialOpen: AdminReviewRow | null;
  /** Empty state of the current tab (only when no search / filter is active). */
  emptyState?: ReactNode;
}

const openParser = parseAsInteger.withOptions({ shallow: true, history: "replace", scroll: false });

/**
 * Review moderation table: product, stars, excerpt (with photo / reply markers),
 * author, date, helpful votes, state; row menu and bulk actions for admins; the
 * detail drawer (`?open={id}`) for the full review and the store reply.
 */
export function ReviewsTable({ rows, total, page, pageSize, pageCount, canModerate, initialOpen, emptyState }: ReviewsTableProps) {
  const t = useTranslations("admin.reviews");
  const format = useFormatter();
  const router = useRouter();
  const notify = useAdminToast();
  const [, startTransition] = useTransition();
  const [, setOpenParam] = useQueryState("open", openParser);
  const [drawer, setDrawer] = useState<{ review: AdminReviewRow; focusReply: boolean } | null>(initialOpen ? { review: initialOpen, focusReply: false } : null);

  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);

  const openDrawer = useCallback(
    (review: AdminReviewRow, focusReply = false) => {
      setDrawer({ review, focusReply });
      void setOpenParam(review.id);
    },
    [setOpenParam],
  );

  const closeDrawer = useCallback(() => {
    setDrawer(null);
    void setOpenParam(null);
  }, [setOpenParam]);

  const moderateOne = useCallback(
    async (review: AdminReviewRow, action: "approve" | "hide") => {
      try {
        const result = await (action === "approve" ? approveReviews : hideReviews)({ ids: [review.id] });
        if (!result.ok) {
          notify.actionError(result.error);
          return;
        }
        notify.success(result.updated === 0 ? t("toast.unchanged") : t(action === "approve" ? "toast.approved" : "toast.hidden"));
        refresh();
      } catch {
        notify.actionError("unknown");
      }
    },
    [notify, refresh, t],
  );

  const deleteOne = useCallback(
    async (review: AdminReviewRow) => {
      try {
        const result = await deleteReviewsAction({ ids: [review.id] });
        if (!result.ok) {
          notify.actionError(result.error);
          return;
        }
        notify.success(t("toast.deleted"));
        refresh();
      } catch {
        notify.actionError("unknown");
      }
    },
    [notify, refresh, t],
  );

  const authorOf = useCallback((review: AdminReviewRow) => review.author.name ?? t("unknownAuthor"), [t]);
  const rowLabel = useCallback(
    (review: AdminReviewRow) => `${authorOf(review)} · ${review.product.name || t("untitledProduct", { id: review.product.id })}`,
    [authorOf, t],
  );

  const filters = useMemo<FilterDef<FilterKey<typeof REVIEWS_TABLE>>[]>(
    () => [
      { id: "rating", type: "multiSelect", label: t("filters.rating"), options: REVIEW_RATINGS.map((value) => ({ value, label: t("stars", { count: Number(value) }) })) },
      { id: "locale", type: "select", label: t("filters.language"), options: LOCALES.map((entry) => ({ value: entry.code, label: entry.nativeName })) },
      { id: "photos", type: "boolean", label: t("filters.photos") },
      { id: "reply", type: "boolean", label: t("filters.reply") },
    ],
    [t],
  );

  const columns = useMemo<ColumnDef<AdminReviewRow, unknown>[]>(() => {
    const actionsFor = (review: AdminReviewRow): RowAction[] => {
      const list: RowAction[] = [{ label: t("actions.open"), icon: MessageSquareText, onSelect: () => openDrawer(review) }];
      if (canModerate && review.state !== "approved") list.push({ label: t("actions.approve"), icon: Check, onSelect: () => moderateOne(review, "approve") });
      if (canModerate && review.state !== "hidden") list.push({ label: t("actions.hide"), icon: EyeOff, onSelect: () => moderateOne(review, "hide") });
      list.push({ label: t("actions.reply"), icon: Store, onSelect: () => openDrawer(review, true) });
      list.push({ label: t("actions.editProduct"), icon: Pencil, href: `/admin/products/${review.product.id}` });
      if (canModerate) {
        list.push({
          label: t("actions.delete"),
          icon: Trash2,
          destructive: true,
          confirm: { title: t("confirm.deleteTitle"), description: t("confirm.deleteText"), confirmLabel: t("actions.delete"), destructive: true },
          onSelect: () => deleteOne(review),
        });
      }
      return list;
    };

    return [
      {
        id: "product",
        header: t("columns.product"),
        cell: ({ row }) => <ProductCell product={row.original.product} untitled={t("untitledProduct", { id: row.original.product.id })} />,
        meta: { rowHeader: true, cellClassName: "min-w-52 max-w-64" },
      },
      {
        id: "rating",
        header: t("columns.rating"),
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Stars rating={row.original.rating} size="sm" />
            <span className="sr-only">{t("ratingLabel", { rating: row.original.rating })}</span>
          </span>
        ),
        meta: { sortable: true, sortDescFirst: true },
      },
      {
        id: "review",
        header: t("columns.review"),
        cell: ({ row }) => {
          const review = row.original;
          return (
            <button
              type="button"
              onClick={() => openDrawer(review)}
              className="block w-full min-w-56 max-w-md rounded-xs text-start hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {review.text ? (
                <span lang={review.locale} className="line-clamp-2 text-sm wrap-break-word">
                  {review.text}
                </span>
              ) : (
                <span className="text-sm text-muted-foreground italic">{t("noText")}</span>
              )}
              <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="font-medium">{review.locale}</span>
                {review.photos.length > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Camera aria-hidden="true" className="size-3.5" />
                    {t("photosCount", { count: review.photos.length })}
                  </span>
                )}
                {review.storeReply !== null && (
                  <span className="inline-flex items-center gap-1 text-brand-700">
                    <Store aria-hidden="true" className="size-3.5" />
                    {t("replied")}
                  </span>
                )}
              </span>
            </button>
          );
        },
      },
      {
        id: "author",
        header: t("columns.author"),
        cell: ({ row }) => (
          <div className="min-w-32 max-w-48">
            <p className="truncate text-sm">{authorOf(row.original)}</p>
            {row.original.author.email && <p className="truncate text-xs text-muted-foreground">{row.original.author.email}</p>}
          </div>
        ),
      },
      {
        id: "createdAt",
        header: t("columns.date"),
        cell: ({ row }) => <span className="whitespace-nowrap">{format.dateTime(new Date(row.original.createdAt), { dateStyle: "medium" })}</span>,
        meta: { sortable: true, sortDescFirst: true },
      },
      {
        id: "helpfulCount",
        header: t("columns.helpful"),
        cell: ({ row }) => <span className="tabular-nums">{format.number(row.original.helpfulCount)}</span>,
        meta: { sortable: true, sortDescFirst: true, align: "end" },
      },
      {
        id: "status",
        header: t("columns.status"),
        cell: ({ row }) => <StateBadge state={row.original.state} label={t(`state.${row.original.state}`)} />,
      },
      actionsColumn<AdminReviewRow>(actionsFor, { getRowLabel: rowLabel }),
    ];
  }, [t, format, canModerate, openDrawer, moderateOne, deleteOne, authorOf, rowLabel]);

  const bulkActions = useMemo<BulkAction[]>(() => {
    if (!canModerate) return [];
    const ids = (list: string[]) => ({ ids: list.map(Number) });
    return [
      {
        id: "approve",
        label: t("actions.approve"),
        icon: Check,
        onRun: async (list) => {
          const result = await approveReviews(ids(list));
          return result.ok ? { ok: true, message: t("bulk.approved", { count: result.updated }) } : { ok: false, error: result.error };
        },
      },
      {
        id: "hide",
        label: t("actions.hide"),
        icon: EyeOff,
        onRun: async (list) => {
          const result = await hideReviews(ids(list));
          return result.ok ? { ok: true, message: t("bulk.hidden", { count: result.updated }) } : { ok: false, error: result.error };
        },
      },
      {
        id: "delete",
        label: t("actions.delete"),
        icon: Trash2,
        destructive: true,
        confirm: { description: t("confirm.deleteText") },
        onRun: async (list) => {
          const result = await deleteReviewsAction(ids(list));
          return result.ok ? { ok: true, message: t("bulk.deleted", { count: result.deleted }) } : { ok: false, error: result.error };
        },
      },
    ];
  }, [canModerate, t]);

  return (
    <>
      <DataTable
        config={REVIEWS_TABLE}
        columns={columns}
        rows={rows}
        total={total}
        page={page}
        pageSize={pageSize}
        pageCount={pageCount}
        getRowId={(row) => String(row.id)}
        getRowLabel={rowLabel}
        filters={filters}
        searchPlaceholder={t("searchPlaceholder")}
        bulkActions={bulkActions}
        emptyState={emptyState}
        caption={t("caption")}
      />
      {drawer && (
        <ReviewDrawer
          key={`${drawer.review.id}:${drawer.focusReply ? "reply" : "view"}`}
          review={drawer.review}
          canModerate={canModerate}
          focusReply={drawer.focusReply}
          onClose={closeDrawer}
          onChange={(review) => {
            setDrawer((current) => (current && current.review.id === review.id ? { ...current, review } : current));
            refresh();
          }}
          onDeleted={() => {
            closeDrawer();
            refresh();
          }}
        />
      )}
    </>
  );
}
