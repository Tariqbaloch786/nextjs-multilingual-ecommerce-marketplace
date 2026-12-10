import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { orderForRoute } from "./order-route";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string; number: string }>;
};

/** Loads the order before the route's loading.tsx boundary (see order-route.ts). */
export default async function AccountOrderRouteLayout({ children, params }: Props) {
  const { locale, number } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  await orderForRoute(locale, number);
  return children;
}
