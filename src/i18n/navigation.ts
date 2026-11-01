import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

/**
 * Locale-aware wrappers around Next.js navigation APIs.
 * Always import Link/useRouter/usePathname/redirect from here, never from
 * "next/link" or "next/navigation", so the locale prefix is handled for you.
 */
export const { Link, redirect, usePathname, useRouter, getPathname } =
  createNavigation(routing);
