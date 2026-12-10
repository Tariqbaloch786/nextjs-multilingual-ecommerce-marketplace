import { describe, expect, it } from "vitest";
import { LOCALE_CODES } from "@/config/site";
import { BASE_DISPLAY_CURRENCY, formatMoney } from "@/lib/money";

describe("test setup", () => {
  it("resolves the @/ alias", () => {
    expect(LOCALE_CODES).toContain("en");
  });

  it("formats a USD price", () => {
    expect(formatMoney(12.5, BASE_DISPLAY_CURRENCY, "en")).toBe("$12.50");
  });
});
