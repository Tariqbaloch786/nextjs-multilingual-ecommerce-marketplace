import { describe, expect, it } from "vitest";
import { displayCurrency, fromUsd } from "@/lib/money";
import { computeOrderTotals, type DeliveryPricing } from "@/lib/order-types";

/** The default store settings (USD): 4.99 delivery, free from 50. */
const USD_DELIVERY: DeliveryPricing = { deliveryFee: 4.99, freeDeliveryThreshold: 50 };

const line = (price: number, quantity = 1, basePrice = price) => ({ price, basePrice, quantity });

describe("computeOrderTotals", () => {
  it("charges nothing for an empty selection", () => {
    expect(computeOrderTotals([], null, "USD", USD_DELIVERY)).toEqual({
      currency: "USD",
      itemsCount: 0,
      listTotal: 0,
      itemsDiscount: 0,
      subtotal: 0,
      promoDiscount: 0,
      deliveryFee: 0,
      freeDelivery: true,
      amountToFreeDelivery: 0,
      total: 0,
    });
  });

  it("adds the delivery fee below the threshold and says how much is missing", () => {
    const totals = computeOrderTotals([line(19.99, 2), line(5.5)], null, "USD", USD_DELIVERY);
    expect(totals.itemsCount).toBe(3);
    expect(totals.subtotal).toBe(45.48);
    expect(totals.deliveryFee).toBe(4.99);
    expect(totals.freeDelivery).toBe(false);
    expect(totals.amountToFreeDelivery).toBe(4.52);
    expect(totals.total).toBe(50.47);
  });

  it("delivers for free from the threshold (inclusive)", () => {
    const atThreshold = computeOrderTotals([line(25, 2)], null, "USD", USD_DELIVERY);
    expect(atThreshold.freeDelivery).toBe(true);
    expect(atThreshold.deliveryFee).toBe(0);
    expect(atThreshold.total).toBe(50);
    expect(computeOrderTotals([line(49.99)], null, "USD", USD_DELIVERY).deliveryFee).toBe(4.99);
  });

  it("counts savings against list prices, never negative ones", () => {
    const totals = computeOrderTotals([line(30, 2, 40), line(10, 1, 8)], null, "USD", USD_DELIVERY);
    expect(totals.listTotal).toBe(90); // 2 × 40 + max(8, 10)
    expect(totals.subtotal).toBe(70);
    expect(totals.itemsDiscount).toBe(20);
  });

  it("compares the goods AFTER the promo discount with the threshold", () => {
    const totals = computeOrderTotals([line(52)], { discount: 5.2, freeShipping: false }, "USD", USD_DELIVERY);
    expect(totals.promoDiscount).toBe(5.2);
    expect(totals.deliveryFee).toBe(4.99);
    expect(totals.amountToFreeDelivery).toBe(3.2);
    expect(totals.total).toBe(51.79);
  });

  it("caps the promo discount at the subtotal and ignores negative discounts", () => {
    const capped = computeOrderTotals([line(12)], { discount: 20, freeShipping: false }, "USD", USD_DELIVERY);
    expect(capped.promoDiscount).toBe(12);
    expect(capped.total).toBe(4.99);
    expect(computeOrderTotals([line(12)], { discount: -3, freeShipping: false }, "USD", USD_DELIVERY).promoDiscount).toBe(0);
  });

  it("waives delivery with a FREE_SHIPPING promo", () => {
    const totals = computeOrderTotals([line(15)], { discount: 0, freeShipping: true }, "USD", USD_DELIVERY);
    expect(totals.freeDelivery).toBe(true);
    expect(totals.total).toBe(15);
  });

  it("treats a fee or threshold of 0 as always free", () => {
    expect(computeOrderTotals([line(1)], null, "USD", { deliveryFee: 0, freeDeliveryThreshold: 50 }).deliveryFee).toBe(0);
    expect(computeOrderTotals([line(1)], null, "USD", { deliveryFee: 4.99, freeDeliveryThreshold: 0 }).deliveryFee).toBe(0);
    expect(computeOrderTotals([line(1)], null, "USD", { deliveryFee: -1, freeDeliveryThreshold: 50 }).freeDelivery).toBe(true);
  });

  it("rounds every sum to the minor unit of the currency", () => {
    const usd = computeOrderTotals([line(0.1, 3)], null, "USD", { deliveryFee: 0, freeDeliveryThreshold: 0 });
    expect(usd.subtotal).toBe(0.3);
    const jpy = computeOrderTotals([line(1850.4, 2)], null, "JPY", { deliveryFee: 750.6, freeDeliveryThreshold: 10_000 });
    expect(jpy.subtotal).toBe(3701);
    expect(jpy.deliveryFee).toBe(751);
    expect(jpy.total).toBe(4452);
  });

  it("runs in the display currency with converted prices and delivery settings", () => {
    const eur = displayCurrency("EUR", 0.92);
    const delivery = { deliveryFee: fromUsd(4.99, eur), freeDeliveryThreshold: fromUsd(50, eur) };
    expect(delivery).toEqual({ deliveryFee: 4.59, freeDeliveryThreshold: 46 });
    // 2 × 19.99 USD at 0.92 = 2 × 18.39 EUR (converted per unit, then summed).
    const lines = [{ price: fromUsd(19.99, eur), basePrice: fromUsd(24.99, eur), quantity: 2 }];
    const totals = computeOrderTotals(lines, null, eur.code, delivery);
    expect(totals.currency).toBe("EUR");
    expect(totals.subtotal).toBe(36.78);
    expect(totals.listTotal).toBe(45.98);
    expect(totals.itemsDiscount).toBe(9.2);
    expect(totals.deliveryFee).toBe(4.59);
    expect(totals.amountToFreeDelivery).toBe(9.22);
    expect(totals.total).toBe(41.37);

    const bdt = displayCurrency("BDT", 119.5);
    const bdtTotals = computeOrderTotals([{ price: fromUsd(25, bdt), basePrice: fromUsd(25, bdt), quantity: 2 }], null, bdt.code, {
      deliveryFee: fromUsd(4.99, bdt),
      freeDeliveryThreshold: fromUsd(50, bdt),
    });
    expect(bdtTotals.subtotal).toBe(5975);
    expect(bdtTotals.freeDelivery).toBe(true);
    expect(bdtTotals.total).toBe(5975);
  });

  it("keeps large totals exact", () => {
    const totals = computeOrderTotals([line(99_999_999.99, 10)], { discount: 0.01, freeShipping: false }, "USD", USD_DELIVERY);
    expect(totals.subtotal).toBe(999_999_999.9);
    expect(totals.total).toBe(999_999_999.89);
  });
});
