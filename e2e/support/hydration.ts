import { expect, type Locator } from "@playwright/test";

/**
 * Waits until React has hydrated the element behind `locator` (React attaches
 * its props to hydrated DOM nodes), so typing and clicking reach the event
 * handlers instead of the server HTML. `next dev` can take a while to load the
 * client code on a cold start.
 */
export async function hydrated<T extends Locator>(locator: T, timeout = 90_000): Promise<T> {
  await expect(locator.first()).toBeAttached({ timeout });
  await expect
    .poll(() => locator.first().evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps$"))), {
      timeout,
      message: "the element was not hydrated",
    })
    .toBe(true);
  return locator;
}
