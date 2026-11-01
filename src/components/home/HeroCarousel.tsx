"use client";

import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { TextDirection } from "@/config/site";
import { Link } from "@/i18n/navigation";
import type { BannerDto } from "@/lib/i18n-db";

const AUTOPLAY_MS = 5000;
const SWIPE_THRESHOLD = 40;

type Props = {
  banners: BannerDto[];
  dir: TextDirection;
};

/** Full-width hero banner carousel: autoplay, dots, arrows, swipe, keyboard arrows. */
export function HeroCarousel({ banners, dir }: Props) {
  const t = useTranslations("carousel");
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const pointerStart = useRef<number | null>(null);
  const total = banners.length;

  const go = useCallback(
    (next: number) => {
      if (total === 0) return;
      setIndex(((next % total) + total) % total);
    },
    [total],
  );

  useEffect(() => {
    const list = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);

  const autoplay = total > 1 && !paused && !userPaused && !reducedMotion;
  useEffect(() => {
    if (!autoplay) return;
    const timer = window.setInterval(() => go(index + 1), AUTOPLAY_MS);
    return () => window.clearInterval(timer);
  }, [autoplay, index, go]);

  if (total === 0) return null;

  // In RTL the track moves the other way; logical direction comes from the locale config.
  const sign = dir === "rtl" ? 1 : -1;

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    const forward = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backward = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    if (event.key === forward) {
      event.preventDefault();
      go(index + 1);
    } else if (event.key === backward) {
      event.preventDefault();
      go(index - 1);
    }
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    pointerStart.current = event.clientX;
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (pointerStart.current === null) return;
    const delta = event.clientX - pointerStart.current;
    pointerStart.current = null;
    if (Math.abs(delta) < SWIPE_THRESHOLD) return;
    // Dragging towards the inline start reveals the next slide.
    const towardsStart = dir === "rtl" ? delta > 0 : delta < 0;
    go(towardsStart ? index + 1 : index - 1);
  }

  return (
    <section
      aria-roledescription="carousel"
      aria-label={t("label")}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={handleKeyDown}
      className="relative overflow-hidden rounded-lg bg-surface-muted"
    >
      <div
        className="touch-pan-y select-none"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => (pointerStart.current = null)}
      >
        <ul
          className="flex transition-transform duration-500 ease-out motion-safe-transition"
          style={{ transform: `translateX(${sign * index * 100}%)` }}
          aria-live={autoplay ? "off" : "polite"}
        >
          {banners.map((banner, i) => {
            const active = i === index;
            return (
              <li
                key={banner.id}
                role="group"
                aria-roledescription="slide"
                aria-label={t("slide", { index: i + 1, total })}
                aria-hidden={!active}
                className="w-full shrink-0"
              >
                <Link
                  href={banner.linkUrl ?? "/"}
                  tabIndex={active ? 0 : -1}
                  className="relative block aspect-[2/1] sm:aspect-[16/6] md:aspect-[16/5] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-brand-700"
                  draggable={false}
                >
                  <Image
                    src={banner.imageUrl}
                    alt=""
                    fill
                    sizes="(min-width: 1280px) 1280px, 100vw"
                    priority={i === 0}
                    draggable={false}
                    className="object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 p-4 text-white sm:p-6 md:p-8">
                    <h2 className="max-w-3xl text-xl font-extrabold leading-tight drop-shadow sm:text-2xl md:text-4xl">{banner.title}</h2>
                    {banner.subtitle && (
                      <p className="mt-1 line-clamp-2 max-w-2xl text-sm text-white/90 sm:text-base md:mt-2 md:text-lg">{banner.subtitle}</p>
                    )}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>

      {total > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(index - 1)}
            aria-label={t("previous")}
            className="absolute start-2 top-1/2 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-foreground shadow hover:bg-white focus-visible:outline-2 focus-visible:outline-brand-700 md:flex"
          >
            <ChevronLeft aria-hidden="true" className="size-6 rtl:rotate-180" />
          </button>
          <button
            type="button"
            onClick={() => go(index + 1)}
            aria-label={t("next")}
            className="absolute end-2 top-1/2 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-foreground shadow hover:bg-white focus-visible:outline-2 focus-visible:outline-brand-700 md:flex"
          >
            <ChevronRight aria-hidden="true" className="size-6 rtl:rotate-180" />
          </button>

          <div className="absolute inset-x-0 bottom-2 flex items-center justify-center gap-2 md:bottom-3">
            <button
              type="button"
              onClick={() => setUserPaused((value) => !value)}
              aria-label={userPaused ? t("play") : t("pause")}
              aria-pressed={userPaused}
              className="flex size-6 items-center justify-center rounded-full bg-black/40 text-white hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-white"
            >
              {userPaused ? <Play aria-hidden="true" className="size-3" /> : <Pause aria-hidden="true" className="size-3" />}
            </button>
            <div className="flex gap-1.5" role="tablist" aria-label={t("label")}>
              {banners.map((banner, i) => (
                <button
                  key={banner.id}
                  type="button"
                  role="tab"
                  aria-selected={i === index}
                  aria-label={t("goTo", { index: i + 1 })}
                  onClick={() => go(i)}
                  className={`h-2 rounded-full transition-all focus-visible:outline-2 focus-visible:outline-white ${
                    i === index ? "w-6 bg-white" : "w-2 bg-white/60 hover:bg-white/80"
                  }`}
                />
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
