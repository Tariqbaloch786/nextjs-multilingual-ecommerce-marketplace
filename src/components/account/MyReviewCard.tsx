import { Clock, EyeOff, Info } from "lucide-react";
import Image from "next/image";
import { useFormatter, useTranslations } from "next-intl";
import { Stars } from "@/components/product/Stars";
import { Link } from "@/i18n/navigation";
import type { UserReviewDto } from "@/lib/account";

/**
 * One of the user's own reviews: product ("**Brand** / Name", image, linked
 * while the product is sold), stars, date, moderation badge, text in the
 * language it was written in, and photos. Server- and client-safe.
 */
export function MyReviewCard({ review }: { review: UserReviewDto }) {
  const t = useTranslations("account.reviews");
  const format = useFormatter();
  const href = review.productSlug && review.productActive ? `/p/${review.productSlug}` : null;
  const date = format.dateTime(new Date(review.createdAt), { dateStyle: "long" });
  const title = (
    <>
      {review.brandName && <span className="font-semibold">{review.brandName} / </span>}
      {review.productName}
    </>
  );
  const image = (
    <span className="relative block aspect-[3/4] w-16 overflow-hidden rounded-sm bg-surface-muted sm:w-20">
      {review.imageUrl && <Image src={review.imageUrl} alt="" fill sizes="80px" className="object-cover" />}
    </span>
  );

  return (
    <article className="flex gap-3 rounded-md border border-border bg-surface p-4">
      {href ? (
        <Link href={href} tabIndex={-1} aria-hidden="true" className="shrink-0">
          {image}
        </Link>
      ) : (
        <span className="shrink-0">{image}</span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <h2 className="min-w-0 flex-1 basis-40 text-sm wrap-break-word">
            {href ? (
              <Link
                href={href}
                className="rounded-xs hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                {title}
              </Link>
            ) : (
              title
            )}
          </h2>
          {review.isApproved ? (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-green-100 px-2.5 py-1 text-xs leading-tight font-semibold text-green-900">
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-green-600" />
              <span className="min-w-0 wrap-break-word">{t("published")}</span>
            </span>
          ) : review.isHidden ? (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-neutral-200 px-2.5 py-1 text-xs leading-tight font-semibold text-neutral-800">
              <EyeOff aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="min-w-0 wrap-break-word">{t("hidden")}</span>
            </span>
          ) : (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs leading-tight font-semibold text-amber-900">
              <Clock aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="min-w-0 wrap-break-word">{t("pending")}</span>
            </span>
          )}
        </div>
        {!href && <p className="mt-0.5 text-xs text-muted-foreground">{t("productUnavailable")}</p>}

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center">
            <Stars rating={review.rating} size="sm" />
            <span className="sr-only">{t("rating", { rating: review.rating })}</span>
          </span>
          <time dateTime={review.createdAt} className="text-xs text-muted-foreground">
            {t("writtenOn", { date })}
          </time>
        </div>

        {review.text ? (
          <p lang={review.locale} className="mt-2 text-sm leading-relaxed whitespace-pre-line wrap-break-word">
            {review.text}
          </p>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground italic">{t("noText")}</p>
        )}

        {review.photos.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-2">
            {review.photos.map((photo, index) => (
              <li key={photo} className="relative aspect-[3/4] w-14 overflow-hidden rounded-sm bg-surface-muted">
                <Image src={photo} alt={t("photo", { index: index + 1 })} fill sizes="56px" className="object-cover" />
              </li>
            ))}
          </ul>
        )}

        {!review.isApproved && (
          <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
            <Info aria-hidden="true" className="mt-px size-3.5 shrink-0" />
            <span className="min-w-0 wrap-break-word">{t(review.isHidden ? "hiddenHint" : "pendingHint")}</span>
          </p>
        )}
      </div>
    </article>
  );
}
