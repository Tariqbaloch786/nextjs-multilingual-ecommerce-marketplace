/**
 * Server helpers for `generateMetadata`: buildPageMetadata (metadata.ts) plus the locale's
 * store name (admin Settings, cached) and the translated defaults from `meta.*`
 * (description, the default image's alt text). Server only.
 *
 *   pageMetadata({ locale, path, title, description?, robots, paths?, query?, images? })
 *   homeMetadata(locale)
 *   notFoundMetadata(locale, path?)   for not-found pages: noindex, and canonical /
 *                                     alternates only when the requested path is known
 */
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { LocaleCode } from "@/config/site";
import { getStoreName } from "@/lib/store-name";
import { buildPageMetadata, type PageMetadataInput } from "./metadata";

export type PageMetadataOptions = Omit<PageMetadataInput, "storeName" | "defaultImageAlt" | "description"> & {
  /** Default: the store-wide `meta.description`. */
  description?: string;
};

async function seoContext(locale: LocaleCode) {
  const [storeName, t] = await Promise.all([getStoreName(locale), getTranslations({ locale, namespace: "meta" })]);
  return { storeName, t };
}

export async function pageMetadata(options: PageMetadataOptions): Promise<Metadata> {
  const { storeName, t } = await seoContext(options.locale);
  return buildPageMetadata({
    ...options,
    description: options.description || t("description"),
    storeName,
    defaultImageAlt: t("ogImageAlt", { storeName, tagline: t("tagline") }),
  });
}

/** The home page: "<store name> — …" as the full title, the store-wide description. */
export async function homeMetadata(locale: LocaleCode): Promise<Metadata> {
  const { storeName, t } = await seoContext(locale);
  return buildPageMetadata({
    locale,
    path: "",
    absoluteTitle: t("homeTitle", { storeName }),
    description: t("description"),
    robots: "index",
    storeName,
    defaultImageAlt: t("ogImageAlt", { storeName, tagline: t("tagline") }),
  });
}

/**
 * Metadata for a not-found page in `locale`: the translated title, noindex (follow), Open
 * Graph / Twitter defaults. With the requested `path` (without the locale prefix) the
 * canonical and the alternates point to that path; without it they are left out (a
 * 404 has no canonical page of its own).
 */
export async function notFoundMetadata(locale: LocaleCode, path?: string): Promise<Metadata> {
  const [{ storeName, t }, tErrors] = await Promise.all([seoContext(locale), getTranslations({ locale, namespace: "errors" })]);
  const metadata = buildPageMetadata({
    locale,
    path: path ?? "",
    title: tErrors("notFound"),
    description: tErrors("notFoundDescription"),
    robots: "noindex",
    storeName,
    defaultImageAlt: t("ogImageAlt", { storeName, tagline: t("tagline") }),
  });
  if (path !== undefined) return metadata;
  return { ...metadata, alternates: null, openGraph: { ...metadata.openGraph, url: undefined } };
}
