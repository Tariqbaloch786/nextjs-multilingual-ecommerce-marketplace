"use client";

import { AlertTriangle, Search, X } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useController, useFormContext, useWatch, type Control } from "react-hook-form";
import { searchBannerProducts } from "@/actions/admin/banners";
import { BANNER_LINK_KINDS, buildLinkUrl, type BannerFormInput, type BannerFormValues, type BannerLinkKind } from "@/components/admin/banners/banner-form";
import { CategoryTreeField, CustomField, TextField, inputClassName } from "@/components/admin/form/fields";
import { Button } from "@/components/admin/ui/Button";
import { Spinner } from "@/components/admin/ui/Spinner";
import { findPath, type CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import type { BannerLinkProduct, BannerLinkTarget } from "@/lib/admin/banners";

type FormControl = Control<BannerFormInput, unknown, BannerFormValues>;

const SEARCH_DEBOUNCE_MS = 250;

function Thumb({ src }: { src: string | null }) {
  if (!src) return <span aria-hidden="true" className="size-10 shrink-0 rounded-sm bg-surface-muted" />;
  return <Image src={src} alt="" width={40} height={40} unoptimized={src.startsWith("/uploads/")} className="size-10 shrink-0 rounded-sm object-cover" />;
}

/** Product search combobox (admin products by name, SKU or #id). */
function ProductPicker({
  control,
  initial,
  ids,
  invalid,
}: {
  control: FormControl;
  initial: BannerLinkProduct | null;
  ids: { id: string; "aria-describedby": string | undefined; "aria-invalid": true | undefined };
  invalid: boolean;
}) {
  const t = useTranslations("admin.banners.link");
  const locale = useLocale();
  const { field } = useController({ control, name: "link.productId" });
  const [selected, setSelected] = useState<BannerLinkProduct | null>(initial);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<BannerLinkProduct[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [editing, setEditing] = useState(initial === null);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const request = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q === "") {
      setResults([]);
      setState("idle");
      return;
    }
    const ticket = ++request.current;
    setState("loading");
    const timer = setTimeout(() => {
      void searchBannerProducts({ q, locale }).then(
        (result) => {
          if (ticket !== request.current) return;
          if (result.ok) {
            setResults(result.products);
            setActive(0);
            setState("done");
          } else setState("error");
        },
        () => {
          if (ticket === request.current) setState("error");
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, locale]);

  function choose(product: BannerLinkProduct) {
    setSelected(product);
    field.onChange(product.id);
    field.onBlur();
    setEditing(false);
    setOpen(false);
    setQuery("");
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (results.length === 0) return;
      setActive((index) => (index + (event.key === "ArrowDown" ? 1 : results.length - 1)) % results.length);
    } else if (event.key === "Enter") {
      // Never submit the banner form from the search box.
      event.preventDefault();
      const product = results[active];
      if (open && product) choose(product);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  if (!editing && selected) {
    return (
      <div className="flex min-w-0 items-center gap-3 rounded-sm border border-border bg-surface p-2">
        <Thumb src={selected.imageUrl} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">
            {selected.brand && <span className="font-semibold">{selected.brand} / </span>}
            {selected.name}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {selected.sku} · #{selected.id}
          </p>
          {!selected.isActive && (
            <p className="mt-0.5 flex items-start gap-1 text-xs text-amber-800">
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              {t("productInactive")}
            </p>
          )}
        </div>
        <Button
          size="sm"
          onClick={() => {
            setEditing(true);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
          aria-describedby={ids["aria-describedby"]}
        >
          {t("change")}
        </Button>
      </div>
    );
  }

  const activeId = open && results[active] ? `${listId}-${results[active].id}` : undefined;
  return (
    <div className="relative">
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={inputRef}
          id={ids.id}
          type="search"
          role="combobox"
          aria-expanded={open && query.trim() !== ""}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          aria-describedby={ids["aria-describedby"]}
          aria-invalid={invalid || undefined}
          value={query}
          placeholder={t("productSearch")}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            field.onBlur();
            // Let a click on an option land first.
            setTimeout(() => setOpen(false), 150);
          }}
          onKeyDown={onKeyDown}
          autoComplete="off"
          className={`${inputClassName} ps-9`}
        />
        {state === "loading" && <Spinner className="absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />}
      </div>
      {open && query.trim() !== "" && (
        <ul id={listId} role="listbox" aria-label={t("productResults")} className="mt-1 max-h-72 overflow-y-auto rounded-sm border border-border bg-surface shadow-lg">
          {state === "error" && <li className="px-3 py-2 text-sm text-danger">{t("productError")}</li>}
          {state === "done" && results.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{t("productNoResults")}</li>}
          {state === "loading" && results.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{t("productSearching")}</li>}
          {results.map((product, index) => (
            <li
              key={product.id}
              id={`${listId}-${product.id}`}
              role="option"
              aria-selected={index === active}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => choose(product)}
              onMouseEnter={() => setActive(index)}
              className={`flex cursor-pointer items-center gap-3 px-3 py-2 text-sm ${index === active ? "bg-brand-50" : ""}`}
            >
              <Thumb src={product.imageUrl} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  {product.brand && <span className="font-semibold">{product.brand} / </span>}
                  {product.name}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {product.sku}
                  {!product.isActive && ` · ${t("inactive")}`}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <Button size="sm" variant="ghost" icon={X} className="mt-2" onClick={() => setEditing(false)}>
          {t("keepCurrent")}
        </Button>
      )}
    </div>
  );
}

/**
 * "Opens" part of the banner editor: where a click on the banner goes. A kind
 * (home page, category, product, custom link) and its target; the stored link
 * is shown under the controls.
 */
export function BannerLinkField({ tree, initialTarget }: { tree: readonly CategoryTreeNode[]; initialTarget: BannerLinkTarget | null }) {
  const t = useTranslations("admin.banners.link");
  const { control, clearErrors } = useFormContext<BannerFormInput, unknown, BannerFormValues>();
  const { field: kindField } = useController({ control, name: "link.kind" });
  const kind = (kindField.value ?? "none") as BannerLinkKind;
  const link = useWatch({ control, name: "link" });
  const groupId = useId();

  const initialProduct: BannerLinkProduct | null =
    initialTarget?.kind === "product" && !initialTarget.missing
      ? { id: initialTarget.id, sku: initialTarget.secondary ?? "", name: initialTarget.label ?? `#${initialTarget.id}`, brand: null, imageUrl: initialTarget.imageUrl, isActive: !initialTarget.inactive }
      : null;

  const categoryId = link?.categoryId ?? null;
  const categoryInactive = (() => {
    if (kind !== "category" || typeof categoryId !== "number") return false;
    const path = findPath(tree, categoryId);
    return path ? path.some((node) => node.inactive) : false;
  })();

  const stored = (() => {
    if (!link) return null;
    try {
      return buildLinkUrl({ kind, categoryId: link.categoryId ?? null, productId: link.productId ?? null, url: link.url ?? "" });
    } catch {
      return null;
    }
  })();

  return (
    <div className="space-y-4">
      <fieldset className="min-w-0">
        <legend id={groupId} className="mb-2 text-sm font-medium text-foreground">
          {t("label")}
        </legend>
        <div className="flex flex-wrap gap-2">
          {BANNER_LINK_KINDS.map((value) => (
            <label
              key={value}
              className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-sm border px-3 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-700 ${
                kind === value ? "border-brand-300 bg-brand-50 font-medium text-brand-800" : "border-border bg-surface hover:bg-surface-muted"
              }`}
            >
              <input
                type="radio"
                name={kindField.name}
                value={value}
                checked={kind === value}
                onChange={() => {
                  kindField.onChange(value);
                  clearErrors(["link.categoryId", "link.productId", "link.url"]);
                }}
                onBlur={kindField.onBlur}
                className="sr-only"
              />
              {t(`kinds.${value}`)}
            </label>
          ))}
        </div>
      </fieldset>

      {kind === "category" && (
        <div className="space-y-1">
          <CategoryTreeField control={control} name="link.categoryId" label={t("category")} tree={tree} placeholder={t("categoryPlaceholder")} required />
          {categoryInactive && (
            <p className="flex items-start gap-1 text-xs text-amber-800">
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              {t("categoryInactive")}
            </p>
          )}
        </div>
      )}

      {kind === "product" && (
        <CustomField
          control={control}
          name="link.productId"
          label={t("product")}
          required
          render={({ aria, invalid }) => <ProductPicker control={control} initial={initialProduct} ids={aria} invalid={invalid} />}
        />
      )}

      {kind === "url" && (
        <TextField
          control={control}
          name="link.url"
          label={t("url")}
          description={t("urlHint")}
          required
          maxLength={500}
          inputMode="url"
          autoComplete="off"
          dir="ltr"
          normalize={(value) => value.replace(/\s/g, "")}
        />
      )}

      {kind === "none" && <p className="text-sm text-muted-foreground">{t("noneHint")}</p>}

      {stored && (
        <p className="text-xs text-muted-foreground">
          {t("stored")}{" "}
          <code dir="ltr" className="rounded-xs bg-surface-muted px-1 py-0.5 break-all">
            {stored}
          </code>
        </p>
      )}
    </div>
  );
}
