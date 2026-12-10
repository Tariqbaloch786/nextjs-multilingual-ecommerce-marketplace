import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LoginForm, type LoginErrorKey } from "@/components/auth/LoginForm";
import { safeNextPath, splitLocalePrefix } from "@/components/auth/safe-next";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getSessionUser } from "@/lib/auth/session";
import { googleAuthEnabled } from "@/lib/env";
import { pageMetadata } from "@/lib/seo/page-metadata";

type SearchValue = string | string[] | undefined;

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: SearchValue; error?: SearchValue; code?: SearchValue }>;
};

const first = (value: SearchValue): string | undefined => (Array.isArray(value) ? value[0] : value);

/** Auth.js sends failed sign-ins to /login?error=<type>[&code=<code>] (see src/auth.config.ts `pages`). */
function errorFromQuery(error: string | undefined, code: string | undefined): LoginErrorKey | null {
  if (!error) return null;
  switch (error) {
    case "AccessDenied":
      // src/auth.ts sends blocked Google sign-ins here with code=blocked.
      return code === "blocked" ? "blocked" : "accessDenied";
    case "OAuthAccountNotLinked":
      return "accountNotLinked";
    case "Configuration":
      return "configuration";
    case "CredentialsSignin":
      if (code === "invalid_code") return "invalidCode";
      if (code === "expired") return "expired";
      if (code === "too_many_attempts") return "tooManyAttempts";
      if (code === "blocked") return "blocked";
      return "unknown";
    default:
      return "unknown";
  }
}

/** Heading hint for protected destinations (the middleware's ?next=). */
function reasonFor(next: string | null): "checkout" | "account" | null {
  if (!next) return null;
  const { path } = splitLocalePrefix(next);
  if (path === "/checkout" || path.startsWith("/checkout/") || path.startsWith("/checkout?")) return "checkout";
  if (path === "/account" || path.startsWith("/account/") || path.startsWith("/account?") || path.startsWith("/order/")) return "account";
  return null;
}

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "auth.login" });
  return pageMetadata({ locale, path: "/login", title: t("pageTitle"), robots: "private" });
}

/**
 * Login page: target of the middleware redirect for protected pages
 * (/{locale}/login?next=<path>) and of Auth.js error redirects. Signed-in
 * visitors go straight on to `next` (or their account).
 */
export default async function LoginPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const query = await searchParams;
  const next = safeNextPath(first(query.next));

  if (await getSessionUser()) {
    const target = splitLocalePrefix(next ?? "/account");
    redirect({ href: target.path, locale: target.locale ?? locale });
  }

  const t = await getTranslations("auth");
  const reason = reasonFor(next);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 md:py-12">
      <div className="mx-auto w-full max-w-md min-w-0 rounded-md border border-border bg-surface p-5 sm:p-8">
        <h1 className="text-2xl leading-tight font-bold tracking-tight wrap-break-word">{t("login.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("login.subtitle")}</p>
        {reason && (
          <p className="mt-4 rounded-sm border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-900 wrap-break-word">
            {t(`required.${reason}`)}
          </p>
        )}
        <div className="mt-5">
          <LoginForm
            next={next}
            googleEnabled={googleAuthEnabled()}
            initialError={errorFromQuery(first(query.error), first(query.code))}
            autoFocus
          />
        </div>
      </div>
    </div>
  );
}
