"use client";

import { ChevronDown, LayoutDashboard, LoaderCircle, LogOut, Package, User, UserRound } from "lucide-react";
import { signOut, useSession } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { resetAccountData } from "@/components/auth/account-sync";
import { Link } from "@/i18n/navigation";
import { isStaffRole } from "@/lib/admin/roles";
import { maskIdentifier, parseIdentifier } from "@/lib/identifier";
import { useAuthModalStore } from "@/stores/auth-modal";
import { useToastStore } from "@/stores/toast";

/** Shared look of the header action buttons (icon above a short label). */
export const headerActionClass =
  "relative flex min-h-12 min-w-14 flex-col items-center justify-center gap-0.5 rounded-sm px-1 py-1 text-foreground hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export interface SessionPerson {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
}

/** Display name: the profile name, else the masked email / phone (never the full identifier). */
export function personLabel(user: SessionPerson): string {
  const name = user.name?.trim();
  if (name) return name;
  const identifier = parseIdentifier(user.email ?? "") ?? parseIdentifier(user.phone ?? "");
  return identifier ? maskIdentifier(identifier) : "";
}

/** Up to two initials from the name ("Alex Morgan" → "AM", "李明" → "李"); null without a name. */
export function personInitials(name: string | null | undefined, locale: string): string | null {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const letters = words.length === 1 ? [...words[0]].slice(0, 1) : [[...words[0]][0], [...words[words.length - 1]][0]];
  return letters.join("").toLocaleUpperCase(locale);
}

export function Avatar({ name, locale, className = "size-6 text-[10px]" }: { name: string | null | undefined; locale: string; className?: string }) {
  const initials = personInitials(name, locale);
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full bg-brand-700 font-bold text-brand-foreground ${className}`}>
      {initials ?? <UserRound className="size-[60%]" />}
    </span>
  );
}

/**
 * Header account control: a skeleton while the session loads, "Log in"
 * (opens the login dialog) when signed out, and avatar + name with a menu
 * (My account, My orders, Log out) when signed in.
 */
export function UserMenu() {
  const t = useTranslations("header");
  const { data, status } = useSession();
  const openLogin = useAuthModalStore((state) => state.open);
  const user = data?.user;

  // Keep showing the known user while update() refreshes the session (status is "loading" then).
  if (user) return <SignedInMenu user={user} />;
  if (status === "loading") return <UserMenuSkeleton />;
  return (
    <button type="button" onClick={() => openLogin()} aria-haspopup="dialog" className={headerActionClass}>
      <User aria-hidden="true" className="size-6" />
      <span className="text-[11px] leading-tight whitespace-nowrap">{t("login")}</span>
    </button>
  );
}

function UserMenuSkeleton() {
  const t = useTranslations("userMenu");
  return (
    <span className={`${headerActionClass} pointer-events-none`}>
      <span aria-hidden="true" className="size-6 animate-pulse rounded-full bg-surface-muted" />
      <span aria-hidden="true" className="h-3 w-10 animate-pulse rounded-xs bg-surface-muted" />
      <span className="sr-only">{t("loading")}</span>
    </span>
  );
}

/**
 * `role` comes from the session token (refreshed every 5 minutes): it only decides
 * whether the "Admin panel" entry is shown; /admin re-checks the role on the server.
 */
function SignedInMenu({ user }: { user: SessionPerson & { role?: string | null } }) {
  const t = useTranslations("userMenu");
  const locale = useLocale();
  const showToast = useToastStore((state) => state.show);
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<"first" | "last" | null>(null);
  const menuId = useId();

  const label = personLabel(user);
  const firstName = user.name?.trim().split(/\s+/)[0] || label;
  const secondary = user.name?.trim() ? personLabel({ email: user.email, phone: user.phone }) : "";

  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];

  useEffect(() => {
    if (!open) return;
    const target = pendingFocus.current;
    pendingFocus.current = null;
    const list = items();
    (target === "last" ? list[list.length - 1] : list[0])?.focus();

    function handlePointerDown(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  function openMenu(focus: "first" | "last") {
    pendingFocus.current = focus;
    setOpen(true);
  }

  function closeMenu(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openMenu("first");
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      openMenu("last");
    }
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      event.preventDefault();
      list[(to + list.length) % list.length]?.focus();
    };
    switch (event.key) {
      case "ArrowDown":
        move(index + 1);
        break;
      case "ArrowUp":
        move(index - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(list.length - 1);
        break;
      case "Escape":
        event.preventDefault();
        closeMenu(true);
        break;
      case "Tab":
        setOpen(false);
        break;
    }
  }

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      // Full page load to the home page; the stores start as an empty guest there.
      await signOut({ redirectTo: `/${locale}` });
      resetAccountData();
    } catch {
      setLoggingOut(false);
      showToast(t("logoutFailed"));
    }
  }

  const itemClass =
    "flex min-h-10 w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60";

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? closeMenu(false) : openMenu("first"))}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t("trigger", { name: label })}
        className={headerActionClass}
      >
        <Avatar name={user.name} locale={locale} />
        <span className="flex max-w-20 items-center gap-0.5 text-[11px] leading-tight">
          <span className="truncate">{firstName}</span>
          <ChevronDown aria-hidden="true" className={`size-3 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
          className="absolute end-0 top-full z-50 mt-1 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border border-border bg-surface py-1 shadow-lg"
        >
          <div role="presentation" className="flex items-center gap-3 border-b border-border px-3 py-2.5">
            <Avatar name={user.name} locale={locale} className="size-9 text-sm" />
            <div className="min-w-0">
              <p className="text-sm font-semibold wrap-break-word">{label}</p>
              {secondary && (
                <p className="truncate text-xs text-muted-foreground">
                  <bdi>{secondary}</bdi>
                </p>
              )}
            </div>
          </div>
          {isStaffRole(user.role) && (
            <Link href="/admin" role="menuitem" tabIndex={-1} onClick={() => setOpen(false)} className={`${itemClass} border-b border-border font-medium`}>
              <LayoutDashboard aria-hidden="true" className="size-4 shrink-0 text-brand-700" />
              <span className="min-w-0 wrap-break-word">{t("adminPanel")}</span>
            </Link>
          )}
          <Link href="/account" role="menuitem" tabIndex={-1} onClick={() => setOpen(false)} className={itemClass}>
            <UserRound aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 wrap-break-word">{t("account")}</span>
          </Link>
          <Link href="/account/orders" role="menuitem" tabIndex={-1} onClick={() => setOpen(false)} className={itemClass}>
            <Package aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 wrap-break-word">{t("orders")}</span>
          </Link>
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => void logout()} disabled={loggingOut} className={`${itemClass} border-t border-border`}>
            {loggingOut ? (
              <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-muted-foreground" />
            ) : (
              <LogOut aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 wrap-break-word">{loggingOut ? t("loggingOut") : t("logout")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
