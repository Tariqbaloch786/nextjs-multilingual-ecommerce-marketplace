"use client";

import { ChevronDown, LoaderCircle, LogOut, Store } from "lucide-react";
import { signOut } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { resetAccountData } from "@/components/auth/account-sync";
import { Avatar } from "@/components/auth/UserMenu";
import { Link } from "@/i18n/navigation";
import type { StaffRole } from "@/lib/admin/roles";

/** What the shell knows about the signed-in staff member (a plain DTO from the admin layout). */
export interface AdminShellUser {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: StaffRole;
  sellerId: number | null;
}

/** Display name: the profile name, else email, else phone (staff see their own full contact). */
export function staffDisplayName(user: Pick<AdminShellUser, "name" | "email" | "phone">): string | null {
  return user.name?.trim() || user.email || user.phone || null;
}

/**
 * Top-bar account menu: avatar + name (name hidden on phones) opening a menu
 * with the name, role, "View store" and "Log out". Menu-button pattern:
 * Enter / Space / ArrowDown open on the first item, ArrowUp on the last,
 * arrows / Home / End move, Escape closes and returns focus, Tab closes.
 */
export function AdminUserMenu({ user }: { user: AdminShellUser }) {
  const t = useTranslations("admin.shell");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<"first" | "last">("first");
  const menuId = useId();

  const name = staffDisplayName(user) ?? t("unnamed");
  const secondary = user.name?.trim() ? (user.email ?? user.phone) : null;
  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];

  useEffect(() => {
    if (!open) return;
    const list = items();
    (pendingFocus.current === "last" ? list[list.length - 1] : list[0])?.focus();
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

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openMenu("first");
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      openMenu("last");
    }
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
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
      // Full page load of the storefront home; the client stores start as an empty guest there.
      await signOut({ redirectTo: `/${locale}` });
      resetAccountData();
    } catch {
      setLoggingOut(false);
      toast.error(t("logoutFailed"));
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
        aria-label={t("userMenu", { name })}
        className="flex h-10 max-w-56 items-center gap-2 rounded-sm px-1 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 md:px-2"
      >
        <Avatar name={user.name} locale={locale} className="size-8 text-xs" />
        <span className="hidden min-w-0 text-start leading-tight md:block">
          <span className="block truncate text-sm font-semibold">{name}</span>
          <span className="block truncate text-xs text-muted-foreground">{t(`role.${user.role}`)}</span>
        </span>
        <ChevronDown aria-hidden="true" className={`hidden size-4 shrink-0 text-muted-foreground transition-transform md:block ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={name}
          onKeyDown={handleMenuKeyDown}
          className="absolute end-0 top-full z-50 mt-1 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border border-border bg-surface py-1 shadow-lg"
        >
          <div role="presentation" className="flex items-center gap-3 border-b border-border px-3 py-2.5">
            <Avatar name={user.name} locale={locale} className="size-9 text-sm" />
            <div className="min-w-0">
              <p className="text-sm font-semibold wrap-break-word">{name}</p>
              {secondary && (
                <p className="truncate text-xs text-muted-foreground">
                  <bdi>{secondary}</bdi>
                </p>
              )}
              <p className="mt-1 inline-flex rounded-xs bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-800">{t(`role.${user.role}`)}</p>
            </div>
          </div>
          <Link href="/" role="menuitem" tabIndex={-1} onClick={() => setOpen(false)} className={itemClass}>
            <Store aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 wrap-break-word">{t("viewStore")}</span>
          </Link>
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => void logout()} disabled={loggingOut} className={`${itemClass} border-t border-border`}>
            {loggingOut ? (
              <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-muted-foreground" />
            ) : (
              <LogOut aria-hidden="true" className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100" />
            )}
            <span className="min-w-0 wrap-break-word">{loggingOut ? t("loggingOut") : t("logout")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
