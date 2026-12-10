"use client";

import { ArrowRight, ChevronLeft, ChevronRight, ImageOff, Monitor, Pause, Smartphone, Tablet } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { BannerPositionCode } from "@/components/admin/banners/banner-form";
import type { BannerPreviewLabels } from "@/components/admin/banners/preview-labels";
import type { LocaleCode } from "@/config/site";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/**
 * Banner preview in the layout of its position, rendered in a frame as wide as
 * the banner really is on the storefront and scaled down to the drawer width.
 * The markup and classes copy the storefront components (keep them in sync);
 * their responsive classes depend on the viewport, so each frame uses the class
 * set its breakpoint resolves to.
 *
 *   hero     one slide of src/components/home/HeroCarousel.tsx
 *              desktop 1248 px (max-w-7xl minus the page gutter), aspect 16:5, md text sizes
 *              tablet   736 px (a 768 px screen),                  aspect 16:6, sm text sizes
 *              phone    328 px (a 360 px screen),                  aspect 2:1, base sizes
 *   strip    src/components/home/StripBanner.tsx, full screen width (1280 / 768 / 360 px):
 *              the subtitle shows from md, the title takes one line from sm (two on
 *              phones) and "Shop now" loses its text below sm; drawn with the
 *              previous / pause / next buttons it has when several strip banners rotate
 *   sidebar  one card of src/components/catalog/SidebarBanners.tsx with its heading, in the
 *              280 px filter column of category pages (lg:grid-cols-[18rem_…] minus pe-2);
 *              desktop only, so there is no device choice
 */
export type PreviewDevice = "desktop" | "tablet" | "phone";

const DEVICES: readonly PreviewDevice[] = ["desktop", "tablet", "phone"];

const HERO_FRAMES: Record<PreviewDevice, { width: number; aspect: string; padding: string; title: string; subtitle: string }> = {
  desktop: { width: 1248, aspect: "aspect-[16/5]", padding: "p-8 pb-11", title: "text-4xl", subtitle: "mt-2 text-lg" },
  tablet: { width: 736, aspect: "aspect-[16/6]", padding: "p-6 pb-9", title: "text-2xl", subtitle: "mt-1 text-base" },
  phone: { width: 328, aspect: "aspect-[2/1]", padding: "p-4 pb-9", title: "text-xl", subtitle: "mt-1 text-sm" },
};

const STRIP_FRAMES: Record<PreviewDevice, { width: number; titleClamp: string; subtitle: boolean; ctaText: boolean }> = {
  desktop: { width: 1280, titleClamp: "line-clamp-1", subtitle: true, ctaText: true },
  tablet: { width: 768, titleClamp: "line-clamp-1", subtitle: true, ctaText: true },
  phone: { width: 360, titleClamp: "line-clamp-2", subtitle: false, ctaText: false },
};

/** The sidebar card column (280 px) plus the frame's own 12 px of page background on each side. */
const SIDEBAR_FRAME_WIDTH = 304;

const DEVICE_ICONS = { desktop: Monitor, tablet: Tablet, phone: Smartphone } as const;

const STRIP_CONTROL = "flex size-8 shrink-0 items-center justify-center rounded-full text-white/90";

export interface BannerPreviewProps {
  position: BannerPositionCode;
  imageUrl: string;
  title: string;
  subtitle: string;
  /** Language of the texts (lang attribute): English when the previewed language has no complete version. */
  lang: string;
  /** The storefront language being previewed (its shoppers see `labels`). */
  locale: LocaleCode;
  /** Strings of the storefront around the banner, in `locale`. */
  labels: BannerPreviewLabels;
}

export function BannerPreview({ position, imageUrl, title, subtitle, lang, locale, labels }: BannerPreviewProps) {
  const t = useTranslations("admin.banners.preview");
  // Until a size is picked: the phone frame on a narrow screen (a desktop frame scaled to it would be unreadable).
  const narrow = useMediaQuery("(max-width: 639px)");
  const [picked, setPicked] = useState<PreviewDevice | null>(null);
  const device = picked ?? (narrow ? "phone" : "desktop");
  const label = t("label", { title: title || t("untitled") });

  if (position === "sidebar") {
    return (
      <ScaledFrame width={SIDEBAR_FRAME_WIDTH} label={label}>
        <div className="bg-surface-muted p-3">
          {/* ↓ SidebarBanners: heading + one card (keep in sync) */}
          <p lang={locale} className="mb-3 text-sm font-bold">
            {labels.sidebarTitle}
          </p>
          <div className="overflow-hidden rounded-md border border-border bg-surface">
            <span className="relative block aspect-[4/3] overflow-hidden bg-surface-muted">
              {imageUrl ? (
                <Image src={imageUrl} alt="" fill sizes="280px" className="object-cover" draggable={false} />
              ) : (
                <NoImage size="sm" text={t("noImage")} />
              )}
            </span>
            <span className="block p-3">
              <span lang={lang} className="line-clamp-2 text-sm leading-snug font-semibold wrap-break-word">
                {title}
              </span>
              {subtitle && (
                <span lang={lang} className="mt-1 line-clamp-3 text-xs text-muted-foreground wrap-break-word">
                  {subtitle}
                </span>
              )}
            </span>
          </div>
        </div>
      </ScaledFrame>
    );
  }

  const widths = position === "strip" ? STRIP_FRAMES : HERO_FRAMES;

  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label={t("deviceLabel")} className="flex flex-wrap gap-1">
        {DEVICES.map((key) => {
          const Icon = DEVICE_ICONS[key];
          const selected = key === device;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setPicked(key)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                selected ? "border-brand-300 bg-brand-50 text-brand-800" : "border-border bg-surface text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon aria-hidden="true" className="size-3.5" />
              {t(key)}
              <span className="hidden text-muted-foreground tabular-nums sm:inline">{t("width", { width: widths[key].width })}</span>
            </button>
          );
        })}
      </div>

      {position === "strip" ? (
        <StripFrame device={device} imageUrl={imageUrl} title={title} subtitle={subtitle} lang={lang} locale={locale} cta={labels.stripCta} label={label} noImage={t("noImage")} />
      ) : (
        <HeroFrame device={device} imageUrl={imageUrl} title={title} subtitle={subtitle} lang={lang} label={label} noImage={t("noImage")} />
      )}
    </div>
  );
}

interface FrameProps {
  device: PreviewDevice;
  imageUrl: string;
  title: string;
  subtitle: string;
  lang: string;
  label: string;
  noImage: string;
}

function HeroFrame({ device, imageUrl, title, subtitle, lang, label, noImage }: FrameProps) {
  const frame = HERO_FRAMES[device];
  return (
    <ScaledFrame width={frame.width} label={label}>
      {/* ↓ one HeroCarousel slide (keep in sync) */}
      <div className="relative overflow-hidden rounded-lg bg-surface-muted">
        <div className={`relative block ${frame.aspect}`}>
          {imageUrl ? (
            <Image src={imageUrl} alt="" fill sizes={`${frame.width}px`} className="object-cover" draggable={false} />
          ) : (
            <NoImage size="lg" text={noImage} />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
          <div className={`absolute inset-x-0 bottom-0 text-white ${frame.padding}`}>
            <h2 lang={lang} className={`max-w-3xl font-extrabold leading-tight drop-shadow ${frame.title}`}>
              {title}
            </h2>
            {subtitle && (
              <p lang={lang} className={`line-clamp-2 max-w-2xl text-white/90 ${frame.subtitle}`}>
                {subtitle}
              </p>
            )}
          </div>
        </div>
      </div>
    </ScaledFrame>
  );
}

function StripFrame({ device, imageUrl, title, subtitle, lang, locale, cta, label, noImage }: FrameProps & { locale: LocaleCode; cta: string }) {
  const frame = STRIP_FRAMES[device];
  return (
    <div className="space-y-1">
      <ScaledFrame width={frame.width} label={label} rounded="rounded-sm">
        {/* ↓ StripBanner with one slide (keep in sync) */}
        <div className="relative isolate overflow-hidden bg-brand-900 text-white">
          <div aria-hidden="true" className="absolute inset-0 -z-10">
            {imageUrl && <Image src={imageUrl} alt="" fill sizes={`${frame.width}px`} className="object-cover" draggable={false} />}
            <div className="absolute inset-0 bg-brand-900/85" />
          </div>
          <div className="mx-auto flex max-w-7xl items-center gap-2 px-4">
            <div className="min-w-0 flex-1">
              <span className="flex min-h-11 min-w-0 items-center gap-3 py-1.5">
                <span className="min-w-0 flex-1 text-sm leading-snug">
                  <span lang={lang} className={`${frame.titleClamp} font-semibold wrap-break-word`}>
                    {title}
                  </span>
                  {frame.subtitle && subtitle && (
                    <span lang={lang} className="block truncate text-xs text-white/85">
                      {subtitle}
                    </span>
                  )}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2 py-1 text-xs font-semibold">
                  {frame.ctaText && <span lang={locale}>{cta}</span>}
                  <ArrowRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
                </span>
              </span>
            </div>
            <span aria-hidden="true" className="flex shrink-0 items-center">
              <span className={STRIP_CONTROL}>
                <ChevronLeft className="size-4 rtl:rotate-180" />
              </span>
              <span className={STRIP_CONTROL}>
                <Pause className="size-3.5" />
              </span>
              <span className={STRIP_CONTROL}>
                <ChevronRight className="size-4 rtl:rotate-180" />
              </span>
            </span>
          </div>
        </div>
      </ScaledFrame>
      {!imageUrl && <p className="text-xs text-muted-foreground">{noImage}</p>}
    </div>
  );
}

function NoImage({ size, text }: { size: "sm" | "lg"; text: string }) {
  return (
    <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface-muted text-muted-foreground">
      <ImageOff aria-hidden="true" className={size === "lg" ? "size-12" : "size-8"} />
      <span className={size === "lg" ? "text-2xl" : "text-sm"}>{text}</span>
    </span>
  );
}

/**
 * Lays `children` out at `width` px and scales the result down to the available width
 * (never up). The box takes the scaled size of the content, measured as it changes.
 */
function ScaledFrame({ width, label, rounded = "rounded-lg", children }: { width: number; label: string; rounded?: string; children: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content) return;
    const update = () => {
      setAvailable(container.clientWidth);
      // Layout height: transforms do not change offsetHeight.
      setContentHeight(content.offsetHeight);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(container);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const scale = available > 0 ? Math.min(1, available / width) : 0;

  return (
    <div ref={containerRef} className="w-full min-w-0">
      <div
        className={`relative mx-auto flex items-start justify-center overflow-hidden ${rounded}`}
        style={{ width: width * scale, height: contentHeight * scale }}
        role="img"
        aria-label={label}
      >
        {/* Centred flex item wider than the box, scaled around its top centre: fills the box exactly in LTR and RTL. */}
        <div ref={contentRef} className="shrink-0 origin-top" style={{ width, transform: `scale(${scale || 1})` }}>
          {children}
        </div>
      </div>
    </div>
  );
}
