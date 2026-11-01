"use client";

import { ImageOff, Monitor, Smartphone, Tablet } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

/**
 * Banner preview at the storefront's hero size. The markup and classes copy one
 * slide of src/components/home/HeroCarousel.tsx (keep them in sync), rendered
 * in a frame as wide as the slide really is on the home page and scaled down
 * to the drawer width:
 *   desktop  1248 px (max-w-7xl minus the page gutter), aspect 16:5, md text sizes
 *   tablet    736 px (a 768 px screen),                  aspect 16:6, sm text sizes
 *   phone     328 px (a 360 px screen),                  aspect 2:1, base sizes
 * The carousel's responsive classes depend on the viewport, so each frame uses
 * the class set its breakpoint resolves to.
 */
export type PreviewDevice = "desktop" | "tablet" | "phone";

const FRAMES: Record<PreviewDevice, { width: number; aspect: string; padding: string; title: string; subtitle: string }> = {
  desktop: { width: 1248, aspect: "aspect-[16/5]", padding: "p-8", title: "text-4xl", subtitle: "mt-2 text-lg" },
  tablet: { width: 736, aspect: "aspect-[16/6]", padding: "p-6", title: "text-2xl", subtitle: "mt-1 text-base" },
  phone: { width: 328, aspect: "aspect-[2/1]", padding: "p-4", title: "text-xl", subtitle: "mt-1 text-sm" },
};

const DEVICE_ICONS = { desktop: Monitor, tablet: Tablet, phone: Smartphone } as const;

export interface BannerPreviewProps {
  imageUrl: string;
  title: string;
  subtitle: string;
  /** Language of the texts (lang attribute). */
  lang: string;
}

export function BannerPreview({ imageUrl, title, subtitle, lang }: BannerPreviewProps) {
  const t = useTranslations("admin.banners.preview");
  const [device, setDevice] = useState<PreviewDevice>("desktop");
  const containerRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const frame = FRAMES[device];

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => setAvailable(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scale = available > 0 ? Math.min(1, available / frame.width) : 0;
  // Height of the scaled frame = width × scale ÷ aspect ratio.
  const ratio = device === "desktop" ? 16 / 5 : device === "tablet" ? 16 / 6 : 2;
  const height = scale > 0 ? (frame.width * scale) / ratio : 0;

  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label={t("deviceLabel")} className="flex flex-wrap gap-1">
        {(Object.keys(FRAMES) as PreviewDevice[]).map((key) => {
          const Icon = DEVICE_ICONS[key];
          const selected = key === device;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setDevice(key)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                selected ? "border-brand-300 bg-brand-50 text-brand-800" : "border-border bg-surface text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon aria-hidden="true" className="size-3.5" />
              {t(key)}
              <span className="hidden text-muted-foreground tabular-nums sm:inline">{t("width", { width: FRAMES[key].width })}</span>
            </button>
          );
        })}
      </div>

      <div ref={containerRef} className="w-full min-w-0">
        {scale > 0 && (
          <div
            className="relative mx-auto flex items-start justify-center overflow-hidden rounded-lg"
            style={{ width: frame.width * scale, height }}
            role="img"
            aria-label={t("label", { title: title || t("untitled") })}
          >
            {/* Centred flex item wider than the box, scaled around its top centre: fills the box exactly in LTR and RTL. */}
            <div className="shrink-0 origin-top" style={{ width: frame.width, transform: `scale(${scale})` }}>
              {/* ↓ one HeroCarousel slide (keep in sync) */}
              <div className="relative overflow-hidden rounded-lg bg-surface-muted">
                <div className={`relative block ${frame.aspect}`}>
                  {imageUrl ? (
                    <Image src={imageUrl} alt="" fill sizes={`${frame.width}px`} className="object-cover" draggable={false} />
                  ) : (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface-muted text-muted-foreground">
                      <ImageOff aria-hidden="true" className="size-12" />
                      <span className="text-2xl">{t("noImage")}</span>
                    </div>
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
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
