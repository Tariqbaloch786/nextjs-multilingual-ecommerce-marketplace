"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, Download, ExternalLink, Eye, EyeOff, ImageOff, Package, Pencil, Plus, Star, Trash2, Upload } from "lucide-react";
import Image from "next/image";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useMemo, useTransition } from "react";
import { deleteProducts, setProductsActive } from "@/actions/admin/products";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { useProductDeleteBlockedText } from "@/components/admin/products/delete-blocked";
import type { AdminProductList, AdminProductRow } from "@/components/admin/products/editor-types";
import { PRODUCTS_TABLE } from "@/components/admin/products/table-config";
import { buttonClasses } from "@/components/admin/ui/Button";
import { actionsColumn, type RowAction } from "@/components/admin/ui/data-table-columns";
import { DataTable, type BulkAction, type BulkActionResult } from "@/components/admin/ui/DataTable";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { Link, useRouter } from "@/i18n/navigation";
import type { FilterDef, FilterKey } from "@/lib/admin/table-params";

export interface ProductFilterOptions {
  brands: { id: number; name: string }[];
  sellers: { id: number; name: string }[] | null;
  categories: { id: number; label: string }[];
}

export interface ProductsTableProps {
  list: AdminProductList;
  filterOptions: ProductFilterOptions;
  isAdmin: boolean;
  /** False for seller accounts that are not linked to a shop. */
  canCreate: boolean;
  currency: string;
  /** /api/admin/products/export?… with the current filters (built by the page). */
  exportHref: string;
  /** Search or filters are active (the empty state then offers "reset" instead of "create"). */
  filtered: boolean;
}

type ProductsTableFilter = FilterKey<typeof PRODUCTS_TABLE>;

const isUpload = (src: string): boolean => src.startsWith("/uploads/");
const cents = (value: number): number => Math.round(value * 100);

function Thumb({ src }: { src: string | null }) {
  if (!src) {
    return (
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xs border border-border bg-surface-muted text-muted-foreground">
        <ImageOff className="size-4" />
      </span>
    );
  }
  return <Image src={src} alt="" width={40} height={40} unoptimized={isUpload(src)} className="size-10 shrink-0 rounded-xs border border-border object-cover" />;
}

/** Products list (server-driven DataTable): filters, search, sort, bulk and row actions. */
export function ProductsTable({ list, filterOptions, isAdmin, canCreate, currency, exportHref, filtered }: ProductsTableProps) {
  const t = useTranslations("admin.products");
  const tCommon = useTranslations("admin.common");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const notify = useAdminToast();
  const blockedText = useProductDeleteBlockedText();
  const [, startTransition] = useTransition();
  const { lowStockThreshold } = list;

  const nameOf = (row: AdminProductRow) => row.name ?? t("untitled", { id: row.id });
  const money = (value: number) => format.number(value, { style: "currency", currency });

  const columns = useMemo<ColumnDef<AdminProductRow>[]>(() => {
    const refresh = () => startTransition(() => router.refresh());

    async function toggleActive(row: AdminProductRow) {
      const result = await setProductsActive({ ids: [row.id], active: !row.isActive });
      if (notify.result(result, row.isActive ? t("list.deactivatedOne") : t("list.activatedOne"))) refresh();
    }

    async function remove(row: AdminProductRow) {
      const result = await deleteProducts({ ids: [row.id] });
      if (result.ok) {
        notify.success(t("list.deletedOne"));
        refresh();
      } else if (result.error === "in_use") {
        notify.error("blocked" in result ? blockedText(result.blocked, false) : t("list.deleteOrdered"));
      } else {
        notify.actionError(result.error);
      }
    }

    const rowActions = (row: AdminProductRow): RowAction[] => [
      { label: tCommon("edit"), icon: Pencil, href: `/admin/products/${row.id}` },
      ...(row.isActive
        ? [{ label: t("list.viewOnStore"), icon: ExternalLink, onSelect: () => void window.open(`/${locale}/p/${row.id}`, "_blank", "noopener,noreferrer") }]
        : []),
      row.isActive ? { label: t("list.deactivate"), icon: EyeOff, onSelect: () => toggleActive(row) } : { label: t("list.activate"), icon: Eye, onSelect: () => toggleActive(row) },
      {
        label: tCommon("delete"),
        icon: Trash2,
        destructive: true,
        confirm: {
          title: t("list.deleteTitle", { name: nameOf(row) }),
          description: row.ordered ? t("list.deleteOrdered") : t("list.deleteText"),
          confirmLabel: tCommon("delete"),
          destructive: true,
        },
        onSelect: () => remove(row),
      },
    ];

    const list: ColumnDef<AdminProductRow>[] = [
      {
        id: "name",
        header: t("columns.product"),
        meta: { sortable: true, rowHeader: true, cellClassName: "min-w-64 max-w-sm" },
        cell: ({ row: { original: row } }) => (
          <div className="flex min-w-0 items-center gap-3 text-start">
            <Thumb src={row.thumbUrl} />
            <div className="min-w-0">
              <Link
                href={`/admin/products/${row.id}`}
                lang={row.nameLocale && row.nameLocale !== locale ? row.nameLocale : undefined}
                className="line-clamp-2 font-medium text-foreground hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                {nameOf(row)}
              </Link>
              <p className="truncate font-mono text-xs font-normal text-muted-foreground" dir="ltr">
                {row.sku}
              </p>
            </div>
          </div>
        ),
      },
      {
        id: "brand",
        header: t("columns.brand"),
        cell: ({ row: { original: row } }) => (row.brandName ? <span className="whitespace-nowrap">{row.brandName}</span> : <span className="text-muted-foreground">—</span>),
      },
      {
        id: "category",
        header: t("columns.category"),
        meta: { cellClassName: "min-w-40 max-w-56" },
        cell: ({ row: { original: row } }) => {
          const path = row.categoryPath.join(" › ");
          return (
            <span title={path} className="line-clamp-2 text-xs text-muted-foreground">
              {path || "—"}
            </span>
          );
        },
      },
    ];
    if (isAdmin) {
      list.push({
        id: "seller",
        header: t("columns.seller"),
        cell: ({ row: { original: row } }) => <span className="whitespace-nowrap">{row.sellerName ?? "—"}</span>,
      });
    }
    list.push(
      {
        id: "price",
        header: t("columns.price"),
        meta: { sortable: true, align: "end", sortDescFirst: true },
        cell: ({ row: { original: row } }) => {
          // The card price (sale price) and what the cart charges (variant prices) are separate fields.
          const range = row.variantPriceMin !== null && row.variantPriceMax !== null ? { min: row.variantPriceMin, max: row.variantPriceMax } : null;
          const differs = range !== null && (cents(range.min) !== cents(row.price) || cents(range.max) !== cents(row.price));
          const outside = range !== null && (cents(row.price) < cents(range.min) || cents(row.price) > cents(range.max));
          return (
            <div className="flex flex-col items-end tabular-nums">
              <span className="font-semibold whitespace-nowrap">{money(row.price)}</span>
              {row.price < row.basePrice && (
                <span className="text-xs whitespace-nowrap text-muted-foreground">
                  <s>{money(row.basePrice)}</s>
                  {row.discountPercent !== null && <span className="ms-1 text-danger">{t("list.discount", { percent: row.discountPercent })}</span>}
                </span>
              )}
              {differs && range && (
                <span
                  title={outside ? t("list.variantPriceMismatch") : undefined}
                  className={`inline-flex items-center gap-1 text-xs whitespace-nowrap ${outside ? "font-medium text-amber-800" : "text-muted-foreground"}`}
                >
                  {outside && <AlertTriangle aria-hidden="true" className="size-3 shrink-0 text-amber-600" />}
                  {t("list.variantPrices", { single: cents(range.min) === cents(range.max) ? "yes" : "no", min: money(range.min), max: money(range.max) })}
                  {outside && <span className="sr-only">{t("list.variantPriceMismatch")}</span>}
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: "stock",
        header: t("columns.stock"),
        meta: { sortable: true, align: "end", sortDescFirst: true },
        cell: ({ row: { original: row } }) => {
          if (row.variantCount === 0) return <span className="text-xs text-muted-foreground">{t("list.noVariants")}</span>;
          const title = t("list.stockTitle", { count: row.variantCount, min: row.minVariantStock ?? 0 });
          const value = format.number(row.stock);
          if (row.stock === 0) {
            return (
              <StatusBadge tone="danger" title={title}>
                {t("list.outOfStock", { stock: value })}
              </StatusBadge>
            );
          }
          if ((row.minVariantStock ?? 0) < lowStockThreshold) {
            return (
              <StatusBadge tone="warning" title={title}>
                {t("list.lowStock", { stock: value })}
              </StatusBadge>
            );
          }
          return (
            <span title={title} className="tabular-nums">
              {value}
            </span>
          );
        },
      },
      {
        id: "status",
        header: t("columns.status"),
        cell: ({ row: { original: row } }) => <StatusBadge tone={row.isActive ? "success" : "neutral"}>{row.isActive ? tCommon("active") : tCommon("inactive")}</StatusBadge>,
      },
      {
        id: "rating",
        header: t("columns.rating"),
        meta: { sortable: true, sortDescFirst: true },
        cell: ({ row: { original: row } }) =>
          row.reviewsCount > 0 ? (
            <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums" title={t("list.ratingTitle", { rating: row.rating, count: row.reviewsCount })}>
              <Star aria-hidden="true" className="size-3.5 fill-amber-400 text-amber-400" />
              <span className="sr-only">{t("list.ratingTitle", { rating: row.rating, count: row.reviewsCount })}</span>
              <span aria-hidden="true">
                {format.number(row.rating, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                <span className="ms-1 text-xs text-muted-foreground">({format.number(row.reviewsCount)})</span>
              </span>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">{t("list.noReviews")}</span>
          ),
      },
      {
        id: "sold",
        header: t("columns.sold"),
        meta: { sortable: true, align: "end", sortDescFirst: true },
        cell: ({ row: { original: row } }) => <span className="tabular-nums">{format.number(row.soldCount)}</span>,
      },
      {
        id: "newest",
        header: t("columns.added"),
        meta: { sortable: true, sortDescFirst: true },
        cell: ({ row: { original: row } }) => (
          <time dateTime={row.createdAt} className="text-xs whitespace-nowrap text-muted-foreground">
            {format.dateTime(new Date(row.createdAt), { dateStyle: "medium" })}
          </time>
        ),
      },
      actionsColumn<AdminProductRow>(rowActions, { getRowLabel: nameOf }),
    );
    return list;
    // nameOf/money are re-created per render but only depend on t / format / currency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, tCommon, format, currency, isAdmin, locale, lowStockThreshold, notify, router, blockedText]);

  const bulkResult = (result: { ok: true } | { ok: false; error: string }, message: string): BulkActionResult =>
    result.ok ? { ok: true, message } : { ok: false, error: result.error };

  const bulkActions: BulkAction[] = [
    {
      id: "activate",
      label: t("list.bulkActivate"),
      icon: Eye,
      onRun: async (ids) => {
        const result = await setProductsActive({ ids: ids.map(Number), active: true });
        return bulkResult(result, result.ok ? t("list.activated", { count: result.updated }) : "");
      },
    },
    {
      id: "deactivate",
      label: t("list.bulkDeactivate"),
      icon: EyeOff,
      onRun: async (ids) => {
        const result = await setProductsActive({ ids: ids.map(Number), active: false });
        return bulkResult(result, result.ok ? t("list.deactivated", { count: result.updated }) : "");
      },
    },
    {
      id: "delete",
      label: tCommon("delete"),
      icon: Trash2,
      destructive: true,
      confirm: { description: t("list.bulkDeleteText") },
      onRun: async (ids) => {
        const result = await deleteProducts({ ids: ids.map(Number) });
        if (result.ok) return { ok: true, message: t("list.deleted", { count: result.deleted }) };
        if (result.error === "in_use" && "blocked" in result) return { ok: false, error: "in_use", message: blockedText(result.blocked, true) };
        return { ok: false, error: result.error };
      },
    },
  ];

  const filters: FilterDef<ProductsTableFilter>[] = [
    { id: "category", type: "select", label: t("filters.category"), options: filterOptions.categories.map((entry) => ({ value: String(entry.id), label: entry.label })) },
    { id: "brand", type: "multiSelect", label: t("filters.brand"), options: filterOptions.brands.map((entry) => ({ value: String(entry.id), label: entry.name })) },
    ...(isAdmin && filterOptions.sellers
      ? [{ id: "seller" as const, type: "multiSelect" as const, label: t("filters.seller"), options: filterOptions.sellers.map((entry) => ({ value: String(entry.id), label: entry.name })) }]
      : []),
    {
      id: "status",
      type: "select",
      label: t("filters.status"),
      options: [
        { value: "active", label: tCommon("active") },
        { value: "inactive", label: tCommon("inactive") },
      ],
    },
    { id: "lowStock", type: "boolean", label: t("filters.lowStock"), trueLabel: t("filters.lowStockYes", { threshold: lowStockThreshold }), falseLabel: t("filters.lowStockNo") },
  ];

  const toolbar = (
    <>
      <a href={exportHref} className={buttonClasses({ variant: "secondary" })}>
        <Download aria-hidden="true" className="size-[18px]" />
        {t("list.exportCsv")}
      </a>
      {canCreate && (
        <Link href="/admin/products/import" className={buttonClasses({ variant: "secondary" })}>
          <Upload aria-hidden="true" className="size-[18px]" />
          {t("list.importCsv")}
        </Link>
      )}
      {canCreate && (
        <Link href="/admin/products/new" className={buttonClasses({ variant: "primary" })}>
          <Plus aria-hidden="true" className="size-[18px]" />
          {t("list.new")}
        </Link>
      )}
    </>
  );

  const emptyState = filtered ? undefined : (
    <EmptyState
      icon={Package}
      title={t("list.emptyTitle")}
      description={canCreate ? t("list.emptyText") : t("list.emptyUnlinked")}
      action={
        canCreate ? (
          <Link href="/admin/products/new" className={buttonClasses({ variant: "primary" })}>
            <Plus aria-hidden="true" className="size-[18px]" />
            {t("list.new")}
          </Link>
        ) : undefined
      }
    />
  );

  return (
    <DataTable
      config={PRODUCTS_TABLE}
      columns={columns}
      rows={list.rows}
      total={list.total}
      page={list.page}
      pageSize={list.pageSize}
      pageCount={list.pageCount}
      getRowId={(row) => String(row.id)}
      getRowLabel={nameOf}
      filters={filters}
      searchPlaceholder={t("list.searchPlaceholder")}
      bulkActions={bulkActions}
      emptyState={emptyState}
      toolbar={toolbar}
      caption={t("title")}
      rowClassName={(row) => (row.isActive ? undefined : "text-muted-foreground")}
    />
  );
}
