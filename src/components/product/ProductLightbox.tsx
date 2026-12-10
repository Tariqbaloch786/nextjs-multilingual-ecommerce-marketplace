"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useRef, type PointerEvent, type RefObject } from "react";

const SWIPE_THRESHOLD = 40;

type Props = {
  images: readonly string[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  /** Accessible name of image `i` (alt text or product name + position). */
  imageLabel: (index: number) => string;
  /** Gets the focus back when the lightbox closes (the gallery's "full screen" button). */
  returnFocus: RefObject<HTMLElement | null>;
};

/**
 * Full-screen image viewer of the product gallery: arrows, swipe, thumbnails, Escape /
 * arrow keys, body scroll locked while open. Loaded on demand (next/dynamic in
 * ProductGallery), so its code is not part of the product page's first load.
 */
export function ProductLightbox({ images, index, onIndexChange, onClose, imageLabel, returnFocus }: Props) {
  const t = useTranslations("product");
  const tCard = useTranslations("card");
  const total = images.length;
  const pointerStart = useRef<number | null>(null);
  const latest = useRef({ index, onIndexChange, onClose });
  latest.current = { index, onIndexChange, onClose };

  const go = (next: number) => onIndexChange(((next % total) + total) % total);

  useEffect(() => {
    const opener = returnFocus.current;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      const { index: current, onIndexChange: change, onClose: close } = latest.current;
      if (event.key === "Escape") close();
      if (event.key === "ArrowRight") change((current + 1) % total);
      if (event.key === "ArrowLeft") change((current - 1 + total) % total);
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", handleKeyDown);
      opener?.focus();
    };
  }, [returnFocus, total]);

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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("gallery")}
      className="fixed inset-0 z-[70] flex flex-col bg-black/95 text-white"
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="flex items-center justify-between p-3">
        <span className="text-sm">{tCard("imageOf", { index: index + 1, total })}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("closeFullscreen")}
          autoFocus
          className="rounded-full p-2 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white"
        >
          <X aria-hidden="true" className="size-6" />
        </button>
      </div>
      <div className="relative min-h-0 flex-1" onPointerDown={handlePointerDown} onPointerUp={handlePointerUp}>
        <Image src={images[index]} alt={imageLabel(index)} fill sizes="100vw" className="object-contain" draggable={false} />
        {total > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(index - 1)}
              aria-label={t("prevImage")}
              className="absolute start-3 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 hover:bg-white/30 focus-visible:outline-2 focus-visible:outline-white"
            >
              <ChevronLeft aria-hidden="true" className="size-6 rtl:rotate-180" />
            </button>
            <button
              type="button"
              onClick={() => go(index + 1)}
              aria-label={t("nextImage")}
              className="absolute end-3 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 hover:bg-white/30 focus-visible:outline-2 focus-visible:outline-white"
            >
              <ChevronRight aria-hidden="true" className="size-6 rtl:rotate-180" />
            </button>
          </>
        )}
      </div>
      {total > 1 && (
        <ul className="scrollbar-hide flex justify-center gap-2 overflow-x-auto p-3">
          {images.map((src, i) => (
            <li key={src} className="shrink-0">
              <button
                type="button"
                onClick={() => onIndexChange(i)}
                aria-label={imageLabel(i)}
                aria-current={i === index ? "true" : undefined}
                className={`relative block aspect-[3/4] w-12 overflow-hidden rounded-sm border-2 ${i === index ? "border-white" : "border-transparent"}`}
              >
                <Image src={src} alt="" fill sizes="48px" className="object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
