import { test as base } from "@playwright/test";
import type { LocaleCode } from "@/config/site";
import { projectIndex, type Width } from "./env";
import { msg } from "./messages";

/** Per-project options (set in playwright.config.ts). */
export interface E2eOptions {
  /** Storefront locale of the project. */
  appLocale: LocaleCode;
  /** Viewport width of the project (360 = phone layout, 1280 = desktop). */
  width: Width;
}

interface E2eFixtures {
  /** `msg()` bound to the project's locale. */
  t: (key: string, values?: Record<string, string | number>) => string;
  /** True at the phone width (tab bar, filter sheet, no header actions). */
  phone: boolean;
  /** Stable per-project number for picking distinct demo data in parallel projects. */
  slot: number;
}

export const test = base.extend<E2eOptions & E2eFixtures>({
  appLocale: ["en", { option: true }],
  width: [1280, { option: true }],
  t: async ({ appLocale }, provide) => {
    await provide((key, values) => msg(appLocale, key, values));
  },
  phone: async ({ width }, provide) => {
    await provide(width < 768);
  },
  slot: async ({ appLocale, width }, provide) => {
    await provide(projectIndex(appLocale, width));
  },
  page: async ({ page }, provide, testInfo) => {
    // Uncaught page errors are attached to the report (not fatal: the dev server recompiles under the tests).
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
    await provide(page);
    if (errors.length > 0) await testInfo.attach("page-errors", { body: errors.join("\n\n"), contentType: "text/plain" });
  },
});

export { expect } from "@playwright/test";
