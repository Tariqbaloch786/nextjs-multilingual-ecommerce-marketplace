"use client";

import { ChevronLeft, ChevronRight, Maximize2 } from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { useProductSelection } from "@/components/product/product-context";

const SWIPE_THRESHOLD = 40;

const loadLightbox = () => import("@/components/product/ProductLightbox").then((module) => module.ProductLightbox);
/** The full-screen viewer is fetched on first use (its chunk is prefetched when the pointer reaches the button). */
const ProductLightbox = dynamic(loadLightbox, { ssr: false });

/**
 * Rendered width of the main image: the 3fr gallery column (lg+, max-w-7xl) minus the
 * thumbnail strip (64px + gap), the full width minus the strip from md, the full width below.
 */
const MAIN_IMAGE_SIZES = "(min-width: 1280px) 654px, (min-width: 1024px) calc(60vw - 114px), (min-width: 768px) calc(100vw - 108px), calc(100vw - 32px)";

/**
 * Gallery: vertical thumbnail strip (desktop), large image with hover zoom,
 * arrows, swipe on touch, and a full-screen lightbox with keyboard navigation
 * (ProductLightbox, loaded on demand). The main image is the page's LCP image
 * (`priority`); thumbnails load lazily (hidden on phones, so not fetched there).
 * Images follow the selected color variant when it has its own images.
 *
 * Alt text: the image's own alt text in the current locale (`alts`, keyed by image URL,
 * from ProductImageTranslation) when it has one, otherwise the translated product name;
 * both followed by the position ("image 2 of 5").
 */
export function ProductGallery({ title, alts = {} }: { title: string; alts?: Readonly<Record<string, string>> }) {
  const t = useTranslations("product");
  const tCard = useTranslations("card");
  const { images } = useProductSelection();
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  const [lightbox, setLightbox] = useState(false);
  const pointerStart = useRef<number | null>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const total = images.length;

  // Reset to the first image when the image set changes (variant switch).
  useEffect(() => {
    setIndex(0);
  }, [images]);

  if (total === 0) {
    return <div className="aspect-[3/4] rounded-md bg-surface-muted" aria-hidden="true" />;
  }

  const go = (next: number) => setIndex(((next % total) + total) % total);

  function handleMouseMove(event: MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    setZoom({
      x: ((event.clientX - rect.left) / rect.width) * 100, // logical-ok: pointer geometry
      y: ((event.clientY - rect.top) / rect.height) * 100,
    });
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch") pointerStart.current = event.clientX;
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (pointerStart.current === null) return;
    const delta = event.clientX - pointerStart.current;
    pointerStart.current = null;
    if (Math.abs(delta) < SWIPE_THRESHOLD) return;
    go(delta < 0 ? index + 1 : index - 1);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      go(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(index - 1);
    }
  }

  const imageLabel = (i: number) => `${alts[images[i]] || title} — ${tCard("imageOf", { index: i + 1, total })}`;

  return (
    <div className="flex gap-3" role="group" aria-label={t("gallery")}>
      {total > 1 && (
        <ul className="hidden w-16 shrink-0 flex-col gap-2 md:flex" aria-label={t("gallery")}>
          {images.map((src, i) => (
            <li key={src}>
              <button
                type="button"
                onClick={() => setIndex(i)}
                onMouseEnter={() => setIndex(i)}
                aria-label={imageLabel(i)}
                aria-current={i === index ? "true" : undefined}
                className={`relative block aspect-[3/4] w-full overflow-hidden rounded-sm border-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                  i === index ? "border-brand-700" : "border-transparent hover:border-border"
                }`}
              >
                <Image src={src} alt="" fill sizes="64px" className="object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="min-w-0 flex-1">
        <div
          className="group relative aspect-[3/4] overflow-hidden rounded-md bg-surface-muted"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setZoom(null)}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => (pointerStart.current = null)}
          onKeyDown={handleKeyDown}
          tabIndex={0}
          role="img"
          aria-label={imageLabel(index)}
          title={t("zoomHint")}
        >
          <Image
            src={images[index]}
            alt=""
            fill
            priority
            fetchPriority="high"
            sizes={MAIN_IMAGE_SIZES}
            className="object-cover transition-transform duration-150 motion-safe-transition"
            style={
              zoom
                ? { transform: "scale(1.8)", transformOrigin: `${zoom.x}% ${zoom.y}%` }
                : undefined
            }
            draggable={false}
          />
          <button
            ref={openerRef}
            type="button"
            onClick={() => setLightbox(true)}
            onPointerEnter={() => void loadLightbox()}
            onFocus={() => void loadLightbox()}
            aria-label={t("openFullscreen")}
            className="absolute top-2 end-2 flex size-9 items-center justify-center rounded-full bg-white/85 text-foreground shadow hover:bg-white focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            <Maximize2 aria-hidden="true" className="size-4" />
          </button>
          {total > 1 && (
            <>
              <button
                type="button"
                onClick={() => go(index - 1)}
                aria-label={t("prevImage")}
                className="absolute start-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-foreground opacity-0 shadow transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-brand-700 md:opacity-0"
              >
                <ChevronLeft aria-hidden="true" className="size-5 rtl:rotate-180" />
              </button>
              <button
                type="button"
                onClick={() => go(index + 1)}
                aria-label={t("nextImage")}
                className="absolute end-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-foreground opacity-0 shadow transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-brand-700"
              >
                <ChevronRight aria-hidden="true" className="size-5 rtl:rotate-180" />
              </button>
              <div aria-hidden="true" className="absolute inset-x-0 bottom-2 flex justify-center gap-1 md:hidden">
                {images.map((src, i) => (
                  <span key={src} className={`h-1.5 rounded-full ${i === index ? "w-4 bg-brand-700" : "w-1.5 bg-white/80"}`} />
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {lightbox && (
        <ProductLightbox
          images={images}
          index={Math.min(index, total - 1)}
          onIndexChange={setIndex}
          onClose={() => setLightbox(false)}
          imageLabel={imageLabel}
          returnFocus={openerRef}
        />
      )}
    </div>
  );
}
