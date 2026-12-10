"use client";

import { Heart, House, LayoutGrid, ShoppingCart, User } from "lucide-react";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { IntentLink } from "@/components/layout/IntentLink";
import { usePathname } from "@/i18n/navigation";
import { useAuthModalStore } from "@/stores/auth-modal";
import { selectCartCount, useCartStore } from "@/stores/cart";
import { selectFavoritesCount, useFavoritesStore } from "@/stores/favorites";
import { useUiStore } from "@/stores/ui";

function Badge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span
      aria-hidden="true"
      className="absolute -top-1 -end-2 min-w-4 rounded-full bg-brand-700 px-1 text-center text-[10px] leading-4 font-bold text-brand-foreground"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

const itemClass = (active: boolean) =>
  `flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] leading-tight focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
    active ? "text-brand-700" : "text-muted-foreground"
  }`;

function Tab({ href, active, icon, label, badge }: { href: string; active: boolean; icon: ReactNode; label: string; badge?: number }) {
  return (
    <IntentLink href={href} aria-current={active ? "page" : undefined} className={itemClass(active)}>
      <span className="relative">
        {icon}
        {badge !== undefined && <Badge count={badge} />}
      </span>
      <span className="max-w-full truncate px-1">{label}</span>
    </IntentLink>
  );
}

/**
 * Fixed bottom navigation on phones: Home, Catalog (opens the drawer), Cart,
 * Favorites, Profile. Profile opens /account when signed in (or while the
 * session is still loading — the middleware guards it) and the login dialog
 * (continuing to /account) when signed out.
 */
export function MobileTabBar() {
  const t = useTranslations("tabs");
  const tHeader = useTranslations("header");
  const pathname = usePathname();
  const cartCount = useCartStore(selectCartCount);
  const favoritesCount = useFavoritesStore(selectFavoritesCount);
  const catalogOpen = useUiStore((state) => state.catalogOpen);
  const toggleCatalog = useUiStore((state) => state.toggleCatalog);
  const { status } = useSession();
  const signedOut = status === "unauthenticated";
  const openLogin = useAuthModalStore((state) => state.open);

  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <nav
      aria-label={t("label")}
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <Tab href="/" active={isActive("/") && !catalogOpen} icon={<House aria-hidden="true" className="size-6" />} label={t("home")} />
      <button
        type="button"
        onClick={toggleCatalog}
        aria-expanded={catalogOpen}
        aria-haspopup="dialog"
        className={itemClass(catalogOpen)}
      >
        <LayoutGrid aria-hidden="true" className="size-6" />
        <span className="max-w-full truncate px-1">{t("catalog")}</span>
      </button>
      <Tab
        href="/cart"
        active={isActive("/cart")}
        icon={<ShoppingCart aria-hidden="true" className="size-6" />}
        label={t("cart")}
        badge={cartCount}
      />
      <span className="sr-only">{tHeader("cartCount", { count: cartCount })}</span>
      <Tab
        href="/favorites"
        active={isActive("/favorites")}
        icon={<Heart aria-hidden="true" className="size-6" />}
        label={t("favorites")}
        badge={favoritesCount}
      />
      {signedOut ? (
        <button
          type="button"
          onClick={() => openLogin({ next: "/account", reason: "account" })}
          aria-haspopup="dialog"
          className={itemClass(false)}
        >
          <User aria-hidden="true" className="size-6" />
          <span className="max-w-full truncate px-1">{t("profile")}</span>
        </button>
      ) : (
        <Tab href="/account" active={isActive("/account")} icon={<User aria-hidden="true" className="size-6" />} label={t("profile")} />
      )}
    </nav>
  );
}
