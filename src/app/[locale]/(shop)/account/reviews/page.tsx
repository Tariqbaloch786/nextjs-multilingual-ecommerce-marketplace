import { MessageSquareText } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountEmptyState } from "@/components/account/AccountEmptyState";
import { MyReviewCard } from "@/components/account/MyReviewCard";
import { routing } from "@/i18n/routing";
import { getUserReviews } from "@/lib/account";
import { requirePageUser } from "@/lib/auth/session";
import { pageMetadata } from "@/lib/seo/page-metadata";

type Props = { params: Promise<{ locale: string }> };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "account.reviews" });
  return pageMetadata({ locale, path: "/account/reviews", title: t("title"), robots: "private" });
}

/** /account/reviews: the user's reviews, newest first, with their moderation state. */
export default async function AccountReviewsPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const user = await requirePageUser(locale, "/account/reviews");
  const [reviews, t] = await Promise.all([getUserReviews(user.id, locale), getTranslations("account.reviews")]);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h1 className="text-2xl font-bold tracking-tight wrap-break-word md:text-3xl">{t("title")}</h1>
        {reviews.length > 0 && <p className="text-sm text-muted-foreground">{t("count", { count: reviews.length })}</p>}
      </div>
      {reviews.length === 0 ? (
        <AccountEmptyState
          icon={MessageSquareText}
          title={t("emptyTitle")}
          description={t("emptyDescription")}
          action={{ href: "/account/orders", label: t("emptyCta") }}
        />
      ) : (
        <ul className="space-y-3">
          {reviews.map((review) => (
            <li key={review.id}>
              <MyReviewCard review={review} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
