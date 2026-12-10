import type { Page } from "@playwright/test";
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import { signInWithCode } from "./support/auth";
import { hydrated } from "./support/hydration";
import { displayCurrencyCode, shopFixture, shopperState } from "./support/db";
import { shopperEmail } from "./support/env";
import { literal, msg, msgPattern } from "./support/messages";
import { expect, test } from "./support/test";

/**
 * The guest journey: switch the language, filter a category by brand, pick a
 * variant, add it to the cart, sign in with a one-time code at "Proceed to
 * checkout" (a new account per run; the guest cart moves into it), pay with
 * the test card at a pickup point, and find the order in the account.
 * Category, brand and product come from the demo data (support/db.ts).
 */

const TEST_CARD = "4242 4242 4242 4242";
const NAME = "Test Shopper";
const PHONE = "+15550100999";

/** MMYY a few years ahead (the card form wants a future date). */
const futureExpiry = () => `12${String((new Date().getUTCFullYear() + 3) % 100).padStart(2, "0")}`;

const dbLocale = (locale: LocaleCode) => locale.replace("-", "_");

/** Product cards of the listing (each card is an article with one "Brand / Name" link). */
const productCards = (page: Page) => page.getByRole("main").getByRole("article");

async function cardTitles(page: Page): Promise<string[]> {
  return productCards(page)
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("aria-label") ?? link.textContent ?? ""));
}

test("a guest filters, buys with a sign-in code and finds the order in the account", async ({ page, appLocale, phone, slot, t }, testInfo) => {
  const fixture = await shopFixture(appLocale, slot);
  const email = shopperEmail(testInfo.project.name);
  const startLocale: LocaleCode = appLocale === "en" ? "de" : "en";
  testInfo.annotations.push({ type: "fixture", description: `category ${fixture.category.id}, brand ${fixture.brand.id}, variant ${fixture.variant.id}, ${email}` });

  await test.step("switch the language with the language switcher", async () => {
    await page.goto(`/${startLocale}`);
    await expect(page.locator("html")).toHaveAttribute("lang", startLocale);
    if (phone) {
      // Phones: the switcher sits at the bottom of the catalog drawer.
      const catalog = page.getByRole("navigation", { name: msg(startLocale, "tabs.label") }).getByRole("button", { name: msg(startLocale, "tabs.catalog"), exact: true });
      await (await hydrated(catalog)).click();
    }
    const switcher = page.getByRole("button", { name: msg(startLocale, "languageSwitcher.label") }).filter({ visible: true });
    await (await hydrated(switcher)).click();
    await page
      .getByRole("listbox", { name: msg(startLocale, "languageSwitcher.label") })
      .getByRole("option", { name: getLocaleConfig(appLocale).nativeName, exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`/${literal(appLocale)}/?$`));
    await expect(page.locator("html")).toHaveAttribute("lang", appLocale);
    const cookie = (await page.context().cookies()).find((entry) => entry.name === "NEXT_LOCALE");
    expect(cookie?.value).toBe(appLocale);
  });

  await test.step("filter a category by brand", async () => {
    await page.goto(`/${appLocale}/c/${fixture.category.slug}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(fixture.category.name);
    await expect(page.getByText(t("category.products", { count: fixture.category.total }), { exact: true })).toBeVisible();
    await expect(productCards(page)).toHaveCount(fixture.category.total);
    expect((await cardTitles(page)).some((title) => !title.startsWith(`${fixture.brand.name} / `))).toBe(true);

    let filters = page.getByRole("complementary", { name: t("filters.title") });
    if (phone) {
      await (await hydrated(page.getByRole("button", { name: t("filters.open"), exact: true }))).click();
      filters = page.getByRole("dialog", { name: t("filters.title") });
    }
    const brand = filters
      .getByRole("group", { name: t("filters.brands") })
      .getByRole("checkbox", { name: new RegExp(`^${literal(fixture.brand.name)}(?:\\s|$)`) });
    await (await hydrated(brand)).click();
    await expect(page).toHaveURL(new RegExp(`[?&]brand=${fixture.brand.id}(?:&|$)`));
    await expect(brand).toBeChecked();
    if (phone) {
      await filters.getByRole("button", { name: t("filters.showProducts", { count: fixture.brand.productCount }), exact: true }).click();
      await expect(filters).toBeHidden();
    }

    await expect(page.getByText(t("category.products", { count: fixture.brand.productCount }), { exact: true })).toBeVisible();
    await expect(productCards(page)).toHaveCount(fixture.brand.productCount);
    for (const title of await cardTitles(page)) expect(title.startsWith(`${fixture.brand.name} / `), title).toBe(true);
  });

  await test.step("open the product, choose the variant, add it to the cart", async () => {
    await productCards(page).getByRole("link", { name: `${fixture.brand.name} / ${fixture.product.name}`, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${literal(appLocale)}/p/${literal(fixture.product.slug)}(?:[?#]|$)`));
    await expect(page.getByRole("heading", { level: 1 })).toContainText(fixture.product.name);

    for (const axis of [fixture.variant.color, fixture.variant.second]) {
      if (!axis) continue;
      const option = page
        .getByRole("group", { name: new RegExp(`^${literal(axis.attribute)}`) })
        .getByRole("button", { name: axis.value, exact: true });
      // A single option is preselected; clicking it again would clear it.
      if ((await option.getAttribute("aria-pressed")) !== "true") await option.click();
      await expect(option).toHaveAttribute("aria-pressed", "true");
    }
    const add = page.getByRole("button", { name: t("common.addToCart"), exact: true }).first();
    await hydrated(add);
    await expect(add).toBeEnabled();
    await add.click();
    await expect(page.getByRole("group", { name: t("card.quantity", { count: 1 }), exact: true }).first()).toBeVisible();
  });

  await test.step("open the cart", async () => {
    if (phone) {
      await page
        .getByRole("navigation", { name: t("tabs.label") })
        .getByRole("link", { name: new RegExp(`^${literal(t("tabs.cart"))}`) })
        .click();
    } else {
      await page.getByRole("banner").getByRole("button", { name: new RegExp(`^${literal(t("header.cart"))}`) }).click();
      const miniCart = page.getByRole("dialog", { name: new RegExp(`^${literal(t("cartPage.miniCart"))}`) });
      await expect(miniCart.getByRole("link", { name: fixture.product.name }).first()).toBeVisible();
      await miniCart.getByRole("link", { name: t("cartPage.viewCart"), exact: true }).click();
    }
    await expect(page).toHaveURL(new RegExp(`/${literal(appLocale)}/cart$`));
    await expect(page.getByRole("main").getByRole("link", { name: fixture.product.name }).first()).toBeVisible();
  });

  await test.step("proceed to checkout: the login dialog asks for a one-time code", async () => {
    const proceed = page.getByRole("link", { name: t("cartPage.proceed"), exact: true }).filter({ visible: true }).first();
    await (await hydrated(proceed)).click();
    const dialog = page.getByRole("dialog", { name: t("auth.required.checkout") });
    await expect(dialog).toBeVisible();
    await signInWithCode(dialog, appLocale, email);
    await expect(dialog).toBeHidden({ timeout: 90_000 });
    await expect(page).toHaveURL(new RegExp(`/${literal(appLocale)}/checkout$`), { timeout: 90_000 });
  });

  await test.step("the guest cart moved into the new account", async () => {
    await expect(page.getByText(t("checkout.summary.items", { count: 1 }), { exact: true }).first()).toBeVisible();
    const state = await shopperState(email);
    expect(state, "the account was created").not.toBeNull();
    expect(state?.preferredLocale).toBe(dbLocale(appLocale));
    expect(state?.cart?.items).toEqual([{ productId: fixture.product.id, variantId: fixture.variant.id, quantity: 1, selected: true }]);
  });

  let orderNumber = "";
  await test.step("pay with the test card at a pickup point", async () => {
    const pickup = page.getByRole("group", { name: t("checkout.delivery.pickup.listLabel") }).getByRole("radio").first();
    await (await hydrated(pickup)).check();
    await page.getByLabel(t("checkout.recipient.name"), { exact: true }).fill(NAME);
    await page.getByLabel(t("checkout.recipient.phone"), { exact: true }).fill(PHONE);
    const card = page.getByRole("group", { name: t("payment.card.legend") });
    await card.getByLabel(t("payment.card.number"), { exact: true }).fill(TEST_CARD);
    await card.getByLabel(t("payment.card.expiry"), { exact: true }).fill(futureExpiry());
    await card.getByLabel(t("payment.card.cvc"), { exact: true }).fill("123");
    await card.getByLabel(t("payment.card.name"), { exact: true }).fill(NAME);
    await expect(card.getByLabel(t("payment.card.number"), { exact: true })).toHaveValue(TEST_CARD);

    const pay = page.getByRole("button", { name: msgPattern(appLocale, "checkout.summary.pay", { amount: /.+/ }) }).filter({ visible: true }).first();
    await expect(pay).not.toHaveAttribute("aria-disabled", "true");
    await pay.click();
    await expect(page).toHaveURL(new RegExp(`/${literal(appLocale)}/order/\\d{4}-\\d{6,}/success$`), { timeout: 90_000 });
    orderNumber = /\/order\/(\d{4}-\d{6,})\/success$/.exec(new URL(page.url()).pathname)?.[1] ?? "";
    expect(orderNumber).not.toBe("");
  });

  await test.step("the confirmation page and the database agree", async () => {
    await expect(page.getByRole("heading", { name: t("orderSuccess.heading") })).toBeVisible();
    await expect(page.getByText(t("orderSuccess.number", { number: orderNumber })).first()).toBeVisible();
    const state = await shopperState(email);
    const order = state?.orders.find((entry) => entry.number === orderNumber);
    expect(order).toMatchObject({ status: "PAID", paymentStatus: "PAID", currency: await displayCurrencyCode(appLocale), locale: dbLocale(appLocale) });
    expect(order?.items).toEqual([{ productId: fixture.product.id, variantId: fixture.variant.id, quantity: 1 }]);
    expect(state?.cart?.items ?? []).toEqual([]);
  });

  await test.step("the order is listed in the account", async () => {
    await page.goto(`/${appLocale}/account/orders`);
    await expect(page.getByRole("heading", { level: 1, name: t("orders.title") })).toBeVisible();
    await expect(page.getByText(t("orders.number", { number: orderNumber })).first()).toBeVisible();
  });
});
