"use client";

import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { BannerLink } from "@/components/home/BannerLink";
import type { TextDirection } from "@/config/site";
import type { BannerDto } from "@/lib/i18n-db";

/** Time each offer stays on screen while rotating. */
const ROTATE_MS = 6000;

type Props = {
  /** Active, scheduled `strip` banners from getBanners(locale, "strip"), already in display order. */
  banners: BannerDto[];
  dir: TextDirection;
};

const CONTROL =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-white/90 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white";

/**
 * Slim promo strip directly under the header on the home page. One offer per
 * slide (banner title, subtitle from md up, "Shop now"), the banner image as a
 * darkened full-width background. With several offers it rotates every 6 s and
 * stops while the pointer is over it, while focus is inside it, after the
 * pause button, and always under prefers-reduced-motion; previous / next
 * buttons and the arrow keys (direction-aware) switch by hand. The live region
 * is silent while rotating automatically and polite otherwise. Server-rendered
 * data, so there is no layout shift: slides are stacked in one grid cell. The
 * home page is ISR, so a banner whose schedule ended since the page was
 * generated is dropped after mount (and once a minute).
 *
 * The background images are decorative (under an 85 % brand overlay): only the current
 * slide's image is in the page at first, each further one is added when its slide is
 * first shown, and none is preloaded (the hero's first slide is the page's LCP image).
 */
export function StripBanner({ banners: scheduled, dir }: Props) {
  const t = useTranslations("home.strip");
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  // null until mounted: the first client render matches the server HTML.
  const [now, setNow] = useState<number | null>(null);
  const [focusSlide, setFocusSlide] = useState<number | null>(null);
  /** Banner ids whose background image has been shown (and so loaded) already. */
  const [shownImages, setShownImages] = useState<readonly number[]>([]);
  const sectionRef = useRef<HTMLElement>(null);
  const banners = now === null ? scheduled : scheduled.filter((banner) => banner.endsAt === null || Date.parse(banner.endsAt) >= now);
  const total = banners.length;
  const current = total === 0 ? 0 : Math.min(index, total - 1);

  const currentId = banners[current]?.id;
  useEffect(() => {
    if (currentId !== undefined) setShownImages((ids) => (ids.includes(currentId) ? ids : [...ids, currentId]));
  }, [currentId]);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Arrow keys pressed on a slide's link move focus to the new slide's link (the old one
  // becomes inert, which would otherwise drop focus to <body>).
  useLayoutEffect(() => {
    if (focusSlide === null || focusSlide !== current) return;
    sectionRef.current?.querySelector<HTMLElement>(`[data-slide="${current}"] a`)?.focus();
    setFocusSlide(null);
  }, [focusSlide, current]);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const rotating = total > 1 && !hovered && !focused && !userPaused && !reducedMotion;
  useEffect(() => {
    if (!rotating) return;
    // Restarted on every change of slide, so a manual switch gets the full interval too.
    const timer = window.setTimeout(() => setIndex((value) => (value + 1) % total), ROTATE_MS);
    return () => window.clearTimeout(timer);
  }, [rotating, current, total]);

  if (total === 0) return null;

  const go = (next: number) => setIndex(((next % total) + total) % total);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (total < 2) return;
    const forward = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backward = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    const step = event.key === forward ? 1 : event.key === backward ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (((current + step) % total) + total) % total;
    if (event.target instanceof Element && event.target.closest("[data-slide]")) setFocusSlide(next);
    go(next);
  }

  function handleBlur(event: FocusEvent<HTMLElement>) {
    // Moving focus between the strip's own controls keeps it paused.
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
  }

  const carousel = total > 1;

  return (
    <section
      ref={sectionRef}
      aria-roledescription={carousel ? "carousel" : undefined}
      aria-label={t("label")}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      className="relative isolate overflow-hidden bg-brand-900 text-white"
    >
      {/* Background artwork of every slide, cross-faded; decorative. */}
      <div aria-hidden="true" className="absolute inset-0 -z-10">
        {banners.map((banner, i) =>
          i === current || shownImages.includes(banner.id) ? (
            <Image
              key={banner.id}
              src={banner.imageUrl}
              alt=""
              fill
              sizes="100vw"
              className={`object-cover transition-opacity duration-700 motion-reduce:transition-none ${i === current ? "opacity-100" : "opacity-0"}`}
            />
          ) : null,
        )}
        {/* Keeps white text readable on any photo (≥ 7:1 even over white). */}
        <div className="absolute inset-0 bg-brand-900/85" />
      </div>

      <div className="mx-auto flex max-w-7xl items-center gap-2 px-4">
        <div className="grid min-w-0 flex-1" aria-live={rotating ? "off" : "polite"}>
          {banners.map((banner, i) => {
            const active = i === current;
            return (
              <div
                key={banner.id}
                data-slide={i}
                role={carousel ? "group" : undefined}
                aria-roledescription={carousel ? "slide" : undefined}
                aria-label={carousel ? t("slide", { index: i + 1, total }) : undefined}
                aria-hidden={!active}
                inert={!active}
                className={`col-start-1 row-start-1 min-w-0 transition-opacity duration-500 motion-reduce:transition-none ${active ? "opacity-100" : "pointer-events-none opacity-0"}`}
              >
                <BannerLink
                  linkUrl={banner.linkUrl}
                  tabIndex={active ? undefined : -1}
                  className="group flex min-h-11 min-w-0 items-center gap-3 rounded-sm py-1.5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white"
                >
                  <span className="min-w-0 flex-1 text-sm leading-snug">
                    <span className="line-clamp-2 font-semibold wrap-break-word sm:line-clamp-1">{banner.title}</span>
                    {banner.subtitle && <span className="hidden truncate text-xs text-white/85 md:block">{banner.subtitle}</span>}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2 py-1 text-xs font-semibold group-hover:bg-white/25">
                    <span className="sr-only sm:not-sr-only">{t("cta")}</span>
                    <ArrowRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
                  </span>
                </BannerLink>
              </div>
            );
          })}
        </div>

        {carousel && (
          <div className="flex shrink-0 items-center">
            <button type="button" onClick={() => go(current - 1)} aria-label={t("previous")} className={CONTROL}>
              <ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
            </button>
            <button
              type="button"
              onClick={() => setUserPaused((value) => !value)}
              aria-label={userPaused ? t("play") : t("pause")}
              className={CONTROL}
            >
              {userPaused ? <Play aria-hidden="true" className="size-3.5" /> : <Pause aria-hidden="true" className="size-3.5" />}
            </button>
            <button type="button" onClick={() => go(current + 1)} aria-label={t("next")} className={CONTROL}>
              <ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
