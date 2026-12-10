import { defineConfig, type Project } from "@playwright/test";
import { e2eLocales, projectName, VIEWPORTS, WIDTHS } from "./e2e/support/env";
import type { E2eOptions } from "./e2e/support/test";

/**
 * End-to-end tests (e2e/): one project per storefront locale × viewport width
 * (360 and 1280 px), after a setup project that signs the demo staff in once,
 * and a teardown that removes the accounts and orders the run created. The
 * seeded database is the fixture (npm run db:seed); see the README, "Tests".
 *
 *   npm run test:e2e                              starts `next dev` on :3000 (or reuses a running one locally)
 *   E2E_LOCALES=en npm run test:e2e               only some locales (default en,ru,bn)
 *   E2E_BASE_URL=http://localhost:3100 …          an already running development server
 *   E2E_CHANNEL=chrome …                          the installed Google Chrome instead of Playwright's Chromium
 */
const CI = Boolean(process.env.CI);
const baseURL = (process.env.E2E_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");

// One id per run, shared by the workers (they inherit the environment) and the teardown.
process.env.E2E_RUN_ID ??= Date.now().toString(36);

const localeProjects: Project<E2eOptions>[] = e2eLocales().flatMap((locale) =>
  WIDTHS.map((width) => {
    const { width: viewportWidth, height, isMobile, hasTouch } = VIEWPORTS[width];
    return {
      name: projectName(locale, width),
      testMatch: /.*\.spec\.ts$/,
      dependencies: ["setup"],
      use: { appLocale: locale, width, viewport: { width: viewportWidth, height }, isMobile, hasTouch },
    };
  }),
);

export default defineConfig<E2eOptions>({
  testDir: "./e2e",
  outputDir: "test-results",
  // `next dev` compiles each route on its first request (30–90 s on a cold start).
  timeout: 8 * 60_000,
  expect: { timeout: 45_000 },
  fullyParallel: false,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: Number(process.env.E2E_WORKERS) || 2,
  reporter: CI ? [["list"], ["html", { outputFolder: "playwright-report", open: "never" }], ["github"]] : [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    baseURL,
    channel: process.env.E2E_CHANNEL || undefined,
    locale: "en-US",
    timezoneId: "UTC",
    navigationTimeout: 120_000,
    actionTimeout: 45_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts$/, teardown: "cleanup" },
    { name: "cleanup", testMatch: /cleanup\.teardown\.ts$/ },
    ...localeProjects,
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "npm run dev",
        url: `${baseURL}/api/auth/session`,
        reuseExistingServer: !CI,
        timeout: 5 * 60_000,
        stdout: "ignore",
        stderr: "pipe",
      },
});
