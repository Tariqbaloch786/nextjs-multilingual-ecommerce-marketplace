"use client";

import { Heart, Minus, Plus, Star, Truck } from "lucide-react";
import Image from "next/image";
import { useFormatter, useTranslations } from "next-intl";
import { useState, type MouseEvent } from "react";
import { useMoney } from "@/components/settings/CurrencyProvider";
import { Link } from "@/i18n/navigation";
import type { ProductCard as ProductCardDto } from "@/lib/i18n-db";
import { cartKey, useCartStore } from "@/stores/cart";
import { selectIsFavorite, useFavoritesStore } from "@/stores/favorites";

type Props = {
  product: ProductCardDto;
  /** Rendering priority for above-the-fold cards. */
  priority?: boolean;
};

const MAX_HOVER_IMAGES = 5;

/**
 * Wildberries-style product card: 3:4 image that cycles on hover, discount
 * badge, heart toggle, price row, brand / name, rating, delivery line and an
 * add-to-cart button that turns into a quantity stepper. Prices are stored in
 * USD and shown in the locale's display currency (useMoney).
 */
export function ProductCard({ product, priority = false }: Props) {
  const t = useTranslations("card");
  const format = useFormatter();
  const money = useMoney();
  const [imageIndex, setImageIndex] = useState(0);

  const images = product.images.slice(0, MAX_HOVER_IMAGES);
  const key = cartKey(product.id, product.defaultVariantId);
  const quantity = useCartStore((state) => state.items[key]?.quantity ?? 0);
  const add = useCartStore((state) => state.add);
  const setQuantity = useCartStore((state) => state.setQuantity);
  const isFavorite = useFavoritesStore(selectIsFavorite(product.id));
  const toggleFavorite = useFavoritesStore((state) => state.toggle);

  const discounted = (product.discountPercent ?? 0) > 0;
  const title = product.brand ? `${product.brand.name} / ${product.name}` : product.name;
  const price = money.formatUsd(product.price);
  const basePrice = money.formatUsd(product.basePrice);
  const canBuy = product.inStock && product.defaultVariantId !== null;

  function handleMouseMove(event: MouseEvent<HTMLDivElement>) {
    if (images.length < 2) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width; // logical-ok: mouse geometry, not layout direction
    const next = Math.min(images.length - 1, Math.max(0, Math.floor(ratio * images.length)));
    if (next !== imageIndex) setImageIndex(next);
  }

  return (
    <article className="group relative flex h-full flex-col rounded-md bg-surface">
      {/* Stretched link: the whole card navigates to the product page; buttons sit above it. */}
      <Link
        href={`/p/${product.slug}`}
        aria-label={title}
        className="absolute inset-0 z-10 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      />

      <div
        className="relative aspect-[3/4] overflow-hidden rounded-md bg-surface-muted"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setImageIndex(0)}
      >
        {images.length > 0 ? (
          images.map((src, index) => (
            <Image
              key={src}
              src={src}
              alt={index === 0 ? title : ""}
              fill
              sizes="(min-width: 1280px) 16vw, (min-width: 1024px) 20vw, (min-width: 768px) 25vw, (min-width: 640px) 33vw, 50vw"
              priority={priority && index === 0}
              className={`object-cover transition-opacity duration-150 motion-safe-transition ${
                index === imageIndex ? "opacity-100" : "opacity-0"
              }`}
            />
          ))
        ) : (
          <div className="absolute inset-0" aria-hidden="true" />
        )}

        {images.length > 1 && (
          <div aria-hidden="true" className="absolute inset-x-0 bottom-2 flex justify-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
            {images.map((src, index) => (
              <span
                key={src}
                className={`h-1 w-4 rounded-full ${index === imageIndex ? "bg-brand-700" : "bg-white/70"}`}
              />
            ))}
          </div>
        )}

        {discounted && (
          <span className="absolute top-2 start-2 rounded-sm bg-danger px-1.5 py-0.5 text-xs font-bold text-danger-foreground">
            {t("discount", { percent: product.discountPercent ?? 0 })}
          </span>
        )}

        <button
          type="button"
          onClick={() => toggleFavorite(product.id)}
          aria-pressed={isFavorite}
          aria-label={isFavorite ? t("removeFavorite") : t("addFavorite")}
          className="absolute top-1.5 end-1.5 z-20 flex size-8 items-center justify-center rounded-full bg-white/90 text-foreground shadow-sm hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-brand-700"
        >
          <Heart
            aria-hidden="true"
            className={`size-5 ${isFavorite ? "fill-brand-700 text-brand-700" : ""}`}
          />
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-1 pt-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-lg font-bold text-brand-700">{price}</span>
          {discounted && (
            <>
              <span className="text-sm text-muted-foreground line-through">
                <span className="sr-only">{t("priceWas")} </span>
                {basePrice}
              </span>
              <span className="text-xs font-semibold text-danger">{t("discount", { percent: product.discountPercent ?? 0 })}</span>
            </>
          )}
        </div>

        <p className="line-clamp-2 text-sm leading-snug">
          {product.brand && <span className="font-bold">{product.brand.name} / </span>}
          {product.name}
        </p>

        <p
          className="flex items-center gap-1 text-xs text-muted-foreground"
          aria-label={t("rating", { rating: format.number(product.rating, { maximumFractionDigits: 1 }), count: product.reviewsCount })}
        >
          <Star aria-hidden="true" className="size-3.5 fill-yellow-400 text-yellow-400" />
          <span aria-hidden="true">{format.number(product.rating, { maximumFractionDigits: 1 })}</span>
          <span aria-hidden="true">· {format.number(product.reviewsCount)}</span>
        </p>

        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <Truck aria-hidden="true" className="size-3.5" />
          <span className="sr-only">{t("deliveryLabel")}: </span>
          <span>{t("delivery", { days: product.deliveryDays })}</span>
        </p>

        <div className="relative z-20 mt-auto pt-2">
          {quantity > 0 ? (
            <div
              role="group"
              aria-label={t("quantity", { count: quantity })}
              className="flex h-9 items-center justify-between rounded-sm bg-brand-700 text-brand-foreground"
            >
              <button
                type="button"
                onClick={() => setQuantity(key, quantity - 1)}
                aria-label={t("decrease")}
                className="flex h-full w-10 items-center justify-center rounded-s-sm hover:bg-brand-800 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
              >
                <Minus aria-hidden="true" className="size-4" />
              </button>
              <span className="text-sm font-semibold" aria-live="polite">
                {format.number(quantity)}
              </span>
              <button
                type="button"
                onClick={() => setQuantity(key, quantity + 1)}
                aria-label={t("increase")}
                className="flex h-full w-10 items-center justify-center rounded-e-sm hover:bg-brand-800 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
              >
                <Plus aria-hidden="true" className="size-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => add(product.id, product.defaultVariantId, 1, product.price)}
              disabled={!canBuy}
              className="flex min-h-9 w-full items-center justify-center rounded-sm border-2 border-brand-700 px-2 py-1 text-sm leading-tight font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:border-border disabled:text-muted-foreground disabled:hover:bg-transparent"
            >
              {canBuy ? t("addToCart") : t("outOfStock")}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
