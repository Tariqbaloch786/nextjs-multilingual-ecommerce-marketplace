"use client";

import { Heart, ShoppingCart } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { UserMenu, headerActionClass as actionClass } from "@/components/auth/UserMenu";
import { IntentLink } from "@/components/layout/IntentLink";
import { selectCartCount, useCartStore } from "@/stores/cart";
import { selectFavoritesCount, useFavoritesStore } from "@/stores/favorites";
import { useUiStore } from "@/stores/ui";

function ActionContent({ icon, label, badge, srText }: { icon: ReactNode; label: string; badge?: number; srText?: string }) {
  return (
    <>
      <span className="relative">
        {icon}
        {badge !== undefined && badge > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-1.5 -end-2 min-w-4 rounded-full bg-brand-700 px-1 text-center text-[10px] leading-4 font-bold text-brand-foreground"
          >
            {badge > 99 ? "99+" : badge}
          </span>
        )}
      </span>
      <span className="text-[11px] leading-tight whitespace-nowrap">{label}</span>
      {srText && <span className="sr-only">, {srText}</span>}
    </>
  );
}

/**
 * Account / Favorites / Cart icons with small labels (desktop header). The
 * account control (UserMenu) opens the login dialog or the account menu; the
 * cart opens the mini-cart drawer (focus returns to the cart button when it closes).
 */
export function HeaderActions() {
  const t = useTranslations("header");
  const cartCount = useCartStore(selectCartCount);
  const favoritesCount = useFavoritesStore(selectFavoritesCount);
  const openMiniCart = useUiStore((state) => state.openMiniCart);
  const miniCartOpen = useUiStore((state) => state.miniCartOpen);

  return (
    <nav aria-label={t("menu")} className="hidden items-center gap-1 md:flex">
      <UserMenu />
      <IntentLink href="/favorites" className={actionClass}>
        <ActionContent
          icon={<Heart aria-hidden="true" className="size-6" />}
          label={t("favorites")}
          badge={favoritesCount}
          srText={t("favoritesCount", { count: favoritesCount })}
        />
      </IntentLink>
      <button
        type="button"
        onClick={(event) => openMiniCart(event.currentTarget)}
        aria-haspopup="dialog"
        aria-expanded={miniCartOpen}
        className={actionClass}
      >
        <ActionContent
          icon={<ShoppingCart aria-hidden="true" className="size-6" />}
          label={t("cart")}
          badge={cartCount}
          srText={t("cartCount", { count: cartCount })}
        />
      </button>
    </nav>
  );
}
