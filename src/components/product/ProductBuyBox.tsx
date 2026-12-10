"use client";

import { Copy, Heart, Minus, Plus } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useProductSelection } from "@/components/product/product-context";
import { SizeTableModal } from "@/components/product/SizeTableModal";
import { Stars } from "@/components/product/Stars";
import { useMoney } from "@/components/settings/CurrencyProvider";
import { Link, useRouter } from "@/i18n/navigation";
import { cartKey, useCartStore } from "@/stores/cart";
import { selectIsFavorite, useFavoritesStore } from "@/stores/favorites";
import { useToastStore } from "@/stores/toast";

type Props = {
  /** True when the second axis is a clothing size (shows the size table link). */
  isClothing: boolean;
};

/**
 * Sticky right column: brand, title, rating/sold/SKU, price, variant axes,
 * add-to-cart / buy-now / favorite. The selected variant's USD price is shown
 * in the locale's display currency (useMoney); the cart keeps the USD price.
 */
export function ProductBuyBox({ isClothing }: Props) {
  const t = useTranslations("product");
  const tCard = useTranslations("card");
  const tCart = useTranslations("cart");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const {
    product,
    colors,
    seconds,
    secondAxisName,
    colorId,
    secondId,
    setColorId,
    setSecondId,
    variant,
    needsChoice,
    price,
    basePrice,
  } = useProductSelection();
  const [sizeTableOpen, setSizeTableOpen] = useState(false);
  const showToast = useToastStore((state) => state.show);

  const key = cartKey(product.id, variant?.id ?? product.defaultVariantId);
  const quantity = useCartStore((state) => state.items[key]?.quantity ?? 0);
  const add = useCartStore((state) => state.add);
  const setQuantity = useCartStore((state) => state.setQuantity);
  const isFavorite = useFavoritesStore(selectIsFavorite(product.id));
  const toggleFavorite = useFavoritesStore((state) => state.toggle);

  const { formatUsd: money } = useMoney();
  const discounted = (product.discountPercent ?? 0) > 0 && basePrice > price;
  const inStock = variant ? variant.stock > 0 : product.inStock;
  const canAdd = !needsChoice && inStock;
  const colorAttributeName = product.attributes.find((group) => group.key === "color")?.name ?? "";
  const selectedColor = colors.find((option) => option.id === colorId);
  const selectedSecond = seconds.find((option) => option.id === secondId);

  function addToCart() {
    if (!canAdd) return;
    add(product.id, variant?.id ?? product.defaultVariantId, 1, price);
    showToast(tCart("addedToCart"));
  }

  function buyNow() {
    if (!canAdd) return;
    if (quantity === 0) add(product.id, variant?.id ?? product.defaultVariantId, 1, price);
    router.push("/cart");
  }

  async function copySku() {
    try {
      await navigator.clipboard.writeText(product.sku);
      showToast(t("skuCopied"));
    } catch {
      // Clipboard unavailable (insecure context); nothing to do.
    }
  }

  const pillClass = (selected: boolean, available: boolean) =>
    `inline-flex min-w-11 items-center justify-center rounded-sm border px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
      selected ? "border-brand-700 bg-brand-50 text-brand-700" : "border-border hover:border-brand-300"
    } ${available ? "" : "text-muted-foreground line-through decoration-2"}`;

  return (
    <div className="space-y-5">
      <div>
        {product.brand && (
          <Link href={`/brand/${product.brand.slug}`} className="text-sm font-semibold text-brand-700 hover:underline">
            {product.brand.name}
          </Link>
        )}
        {/* A product without a row in this locale shows its English name: mark it, so hyphenation and the font follow the text. */}
        <h1 lang={product.textLocale !== locale ? product.textLocale : undefined} className="mt-1 text-xl font-bold tracking-tight wrap-break-word hyphens-auto md:text-2xl">
          {product.name}
        </h1>

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <a href="#reviews" className="inline-flex items-center gap-1.5 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-700">
            <Stars rating={product.rating} size="sm" />
            <span aria-hidden="true">{format.number(product.rating, { maximumFractionDigits: 1 })}</span>
            <span className="sr-only">{tCard("rating", { rating: format.number(product.rating, { maximumFractionDigits: 1 }), count: product.reviewsCount })}</span>
            <span aria-hidden="true">· {t("reviewsLink", { count: product.reviewsCount })}</span>
          </a>
          <span>· {t("sold", { count: product.soldCount })}</span>
          <button
            type="button"
            onClick={copySku}
            aria-label={t("copySku")}
            className="inline-flex items-center gap-1 rounded-sm hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            <span>· {t("sku", { sku: product.sku })}</span>
            <Copy aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-baseline gap-3" aria-live="polite">
        <span className="text-3xl font-extrabold text-brand-700">{money(price)}</span>
        {discounted && (
          <>
            <span className="text-lg text-muted-foreground line-through">
              <span className="sr-only">{tCard("priceWas")} </span>
              {money(basePrice)}
            </span>
            <span className="rounded-sm bg-danger px-1.5 py-0.5 text-sm font-bold text-danger-foreground">
              {tCard("discount", { percent: product.discountPercent ?? 0 })}
            </span>
          </>
        )}
      </div>

      {colors.length > 0 && (
        <fieldset>
          <legend className="mb-2 text-sm">
            <span className="font-semibold">{colorAttributeName}</span>
            {selectedColor && <span className="text-muted-foreground">: {selectedColor.label}</span>}
          </legend>
          <div className="flex flex-wrap gap-2">
            {colors.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setColorId(option.id === colorId ? null : option.id)}
                aria-pressed={option.id === colorId}
                aria-label={option.available ? option.label : t("outOfStockOption", { value: option.label })}
                title={option.label}
                className={`flex size-10 items-center justify-center rounded-full border-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                  option.id === colorId ? "border-brand-700" : "border-border hover:border-brand-300"
                } ${option.available ? "" : "opacity-40"}`}
              >
                <span aria-hidden="true" className="size-7 rounded-full border border-black/10" style={{ backgroundColor: option.colorHex ?? "#ccc" }} />
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {seconds.length > 0 && secondAxisName && (
        <fieldset>
          <legend className="mb-2 flex w-full items-center justify-between text-sm">
            <span>
              <span className="font-semibold">{secondAxisName}</span>
              {selectedSecond && <span className="text-muted-foreground">: {selectedSecond.label}</span>}
            </span>
            {isClothing && (
              <button
                type="button"
                onClick={() => setSizeTableOpen(true)}
                className="text-xs text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-700"
              >
                {t("sizeTable")}
              </button>
            )}
          </legend>
          <div className="flex flex-wrap gap-2">
            {seconds.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setSecondId(option.id === secondId ? null : option.id)}
                aria-pressed={option.id === secondId}
                aria-label={option.available ? option.label : t("outOfStockOption", { value: option.label })}
                className={pillClass(option.id === secondId, option.available)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {needsChoice && <p className="text-sm text-muted-foreground">{t("chooseVariantFirst")}</p>}

      <div className="flex gap-2">
        {quantity > 0 ? (
          <div role="group" aria-label={tCard("quantity", { count: quantity })} className="flex h-12 flex-1 items-center justify-between rounded-md bg-brand-700 text-brand-foreground">
            <button type="button" onClick={() => setQuantity(key, quantity - 1)} aria-label={tCard("decrease")} className="flex h-full w-12 items-center justify-center rounded-s-md hover:bg-brand-800 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white">
              <Minus aria-hidden="true" className="size-5" />
            </button>
            <span className="font-semibold" aria-live="polite">
              {format.number(quantity)}
            </span>
            <button type="button" onClick={() => setQuantity(key, quantity + 1)} aria-label={tCard("increase")} className="flex h-full w-12 items-center justify-center rounded-e-md hover:bg-brand-800 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white">
              <Plus aria-hidden="true" className="size-5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={addToCart}
            disabled={!canAdd}
            className="min-h-12 flex-1 rounded-md bg-brand-700 px-3 py-1.5 text-sm leading-tight font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:bg-border disabled:text-muted-foreground"
          >
            {inStock ? tCommon("addToCart") : tCommon("outOfStock")}
          </button>
        )}
        <button
          type="button"
          onClick={buyNow}
          disabled={!canAdd}
          className="min-h-12 flex-1 rounded-md border-2 border-brand-700 px-3 py-1.5 text-sm leading-tight font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:border-border disabled:text-muted-foreground"
        >
          {t("buyNow")}
        </button>
        <button
          type="button"
          onClick={() => toggleFavorite(product.id)}
          aria-pressed={isFavorite}
          aria-label={isFavorite ? tCard("removeFavorite") : tCard("addFavorite")}
          className="flex size-12 shrink-0 items-center justify-center rounded-md border border-border hover:border-brand-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          <Heart aria-hidden="true" className={`size-5 ${isFavorite ? "fill-brand-700 text-brand-700" : ""}`} />
        </button>
      </div>

      <SizeTableModal open={sizeTableOpen} onClose={() => setSizeTableOpen(false)} />
    </div>
  );
}
