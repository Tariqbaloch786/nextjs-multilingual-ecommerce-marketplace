"use client";

import { Heart, LoaderCircle, LogOut, MapPin, MessageSquareText, Package, UserRound, type LucideIcon } from "lucide-react";
import { signOut } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Link, usePathname } from "@/i18n/navigation";
import { useToastStore } from "@/stores/toast";

type NavKey = "profile" | "orders" | "addresses" | "favorites" | "reviews";

const ITEMS: readonly { key: NavKey; href: string; icon: LucideIcon }[] = [
  { key: "profile", href: "/account", icon: UserRound },
  { key: "orders", href: "/account/orders", icon: Package },
  { key: "addresses", href: "/account/addresses", icon: MapPin },
  { key: "favorites", href: "/account/favorites", icon: Heart },
  { key: "reviews", href: "/account/reviews", icon: MessageSquareText },
];

const isActive = (pathname: string, href: string): boolean =>
  href === "/account" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

const itemBase =
  "flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 md:min-h-11 md:w-full md:rounded-sm md:border-0 md:px-3 md:py-2 md:whitespace-normal md:text-start";

/**
 * Account sections. Phones: one horizontally scrollable row of pills (the
 * row bleeds to the screen edges inside the page gutter, the page itself never
 * scrolls sideways). From `md`: a vertical menu card. The current section is
 * highlighted and marked with aria-current. "Log out" signs out through
 * Auth.js and reloads the storefront home page, which resets the client stores.
 */
export function AccountNav() {
  const t = useTranslations("account");
  const locale = useLocale();
  const pathname = usePathname();
  const listRef = useRef<HTMLUListElement>(null);
  const activeRef = useRef<HTMLAnchorElement>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const showToast = useToastStore((state) => state.show);

  // Keep the current pill visible in the phone row (no-op when the row does not overflow).
  useEffect(() => {
    const list = listRef.current;
    if (list && list.scrollWidth > list.clientWidth) activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await signOut({ redirectTo: `/${locale}` });
    } catch (error) {
      console.error("[account] sign-out failed", error);
      setLoggingOut(false);
      showToast(t("logoutFailed"));
    }
  }

  return (
    <nav aria-label={t("navLabel")} className="min-w-0">
      <ul
        ref={listRef}
        className="scrollbar-hide -mx-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-col md:gap-0.5 md:overflow-visible md:rounded-md md:border md:border-border md:bg-surface md:p-2"
      >
        {ITEMS.map(({ key, href, icon: Icon }) => {
          const active = isActive(pathname, href);
          return (
            <li key={key} className="shrink-0 md:shrink">
              <Link
                ref={active ? activeRef : undefined}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`${itemBase} ${
                  active
                    ? "border-brand-700 bg-brand-700 text-brand-foreground md:bg-brand-50 md:font-semibold md:text-brand-800"
                    : "border-border bg-surface text-foreground hover:border-brand-300 hover:text-brand-700 md:hover:bg-surface-muted"
                }`}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 md:wrap-break-word">{t(`nav.${key}`)}</span>
              </Link>
            </li>
          );
        })}
        <li className="shrink-0 md:mt-1 md:shrink md:border-t md:border-border md:pt-1">
          <button
            type="button"
            onClick={logout}
            disabled={loggingOut}
            aria-busy={loggingOut || undefined}
            className={`${itemBase} border-border bg-surface text-muted-foreground hover:border-red-200 hover:text-danger disabled:opacity-60 md:hover:bg-surface-muted`}
          >
            {loggingOut ? (
              <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" />
            ) : (
              <LogOut aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />
            )}
            <span className="min-w-0 md:wrap-break-word">{loggingOut ? t("loggingOut") : t("nav.logout")}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
