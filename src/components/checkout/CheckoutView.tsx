"use client";

import { Banknote, CreditCard, LoaderCircle, Store, Truck } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { applyPromo, confirmStripePayment, loadCheckoutSummary, placeOrderAction, resumeStripePayment } from "@/actions/checkout";
import { defaultCountryFor, emptyAddressFormValues, validateAddressForm, type AddressFormValues } from "@/components/address/address-values";
import type { LocaleCode } from "@/config/site";
import { getPathname, Link, useRouter } from "@/i18n/navigation";
import type { AddressDto } from "@/lib/addresses";
import type { PickupPointDto } from "@/lib/i18n-db";
import { formatMoney } from "@/lib/money";
import {
  computeOrderTotals,
  type CheckoutTotals,
  type DeliveryMethodCode,
  type OrderLineChange,
  type PaymentMethodCode,
} from "@/lib/order-types";
import type { CheckoutSummary, PlaceOrderFailure, PlaceOrderInput } from "@/lib/orders";
import type { ClientPaymentConfig } from "@/lib/payments";
import { stripeMinorUnits } from "@/lib/payments/minor-units";
import type { PromoError, PromoQuote } from "@/lib/promo";
import { useCartStore } from "@/stores/cart";
import { useToastStore } from "@/stores/toast";
import { CheckoutEmpty } from "./CheckoutEmpty";
import { CheckoutStepper, checkoutSectionId, type CheckoutStep } from "./CheckoutStepper";
import { CheckoutSummaryPanel } from "./CheckoutSummaryPanel";
import { CourierAddressPicker, type AddressChoice, type CourierPickerHandle } from "./CourierAddressPicker";
import { MethodOptions } from "./MethodOptions";
import { MockCardForm, type MockCardHandle } from "./MockCardForm";
import { PAYMENT_RETURN_PARAM } from "./order-state";
import { orderPageHref, PendingOrderNotice } from "./PendingOrderNotice";
import { PickupPointPicker, type FocusHandle } from "./PickupPointPicker";
import { PromoCodeField } from "./PromoCodeField";
import { RecipientFields, type RecipientFieldsHandle } from "./RecipientFields";
import { recipientServerErrors, validateRecipient, type RecipientErrors, type RecipientField, type RecipientValues } from "./recipient";
import { confirmAndRecord, payPlacedOrder, type StripeFlowDeps, type StripeFlowOutcome } from "./stripe-flow";
import { StripePayment, type StripePaymentHandle } from "./StripePayment";
import { CheckoutNotice, CheckoutSection, FieldError, noticeLinkClass, primaryButtonClass } from "./ui";

export interface CheckoutUser {
  name: string | null;
  email: string | null;
  phone: string | null;
}

interface Props {
  initialSummary: CheckoutSummary;
  pickupPoints: PickupPointDto[];
  addresses: AddressDto[];
  user: CheckoutUser;
  /** The account's VERIFIED email (where confirmations really go), or null. */
  confirmationEmail: string | null;
  /** Numbers of the shopper's unpaid card orders (newest first), payable or cancellable on the order page. */
  unpaidOrders: readonly string[];
  payment: ClientPaymentConfig;
}

type SubmitPhase = "idle" | "placing" | "paying" | "done";
type DeliveryError = "pickupInvalid" | "addressGone" | "addressInvalid";
type PromoFailure = { error: PromoError | "generic" | "rate_limited"; minTotal?: number };
/**
 * A card order placed with Stripe whose payment has not succeeded yet. Only
 * the number is kept: every retry asks the server (resumeStripePayment) for
 * the order's current state and a fresh clientSecret.
 */
type PendingStripe = { number: string };

const MONEY_EPSILON = 0.005;
const SECTION_STEPS: readonly Exclude<CheckoutStep, "confirmation">[] = ["delivery", "recipient", "payment"];

const changeKey = (change: OrderLineChange) => `${change.kind}:${change.productId}:${change.variantId ?? 0}`;

function mergeChanges(...lists: readonly (readonly OrderLineChange[])[]): OrderLineChange[] {
  const byKey = new Map<string, OrderLineChange>();
  for (const list of lists) for (const change of list) byKey.set(changeKey(change), change);
  return [...byKey.values()];
}

const showToast = (message: string) => useToastStore.getState().show(message);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Success page of an order; `confirm`: the browser confirmed a card payment the server has not recorded yet. */
const successHref = (number: string, confirm = false) => ({
  pathname: `/order/${number}/success`,
  ...(confirm ? { query: { [PAYMENT_RETURN_PARAM]: "succeeded" } } : {}),
});

/**
 * The checkout page (client part). Sections on the left — delivery (pickup
 * point or courier), recipient, payment — and the order summary on the right
 * (below on phones, with a fixed pay bar above the tab bar).
 *
 * Money: the preview always comes from computeOrderTotals over the latest
 * server lines; `expectedTotal` is the total of the latest server response
 * (summary or applyPromo) and the button stays disabled while the two differ
 * or a promo code is being applied or removed. Everything is in the display
 * currency of the latest summary (`summary.currency`: code and rate; lines,
 * delivery and promo already converted by the server) and is formatted with
 * formatMoney; placeOrder gets the total AND the currency code it was shown in.
 * Card details of the test form never leave the browser.
 *
 * Stripe: placeOrder creates the order and its PaymentIntent, the browser
 * confirms it. After a decline the order stays unpaid and the form locks;
 * "Pay" then asks resumeStripePayment for the current state and a fresh
 * secret (the order may have been paid, cancelled or expired meanwhile), and
 * the shopper is pointed to the order page, where it can also be paid or
 * cancelled later.
 */
export function CheckoutView({ initialSummary, pickupPoints, addresses, user, confirmationEmail, unpaidOrders, payment }: Props) {
  const t = useTranslations("checkout");
  const tPay = useTranslations("payment");
  const tDeliveryMethod = useTranslations("deliveryMethod");
  const tPaymentMethod = useTranslations("paymentMethod");
  const tOrders = useTranslations("orders");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const locale = useLocale() as LocaleCode;
  const router = useRouter();
  const isStripe = payment.provider === "stripe";
  const testPayments = payment.isMockPayment ?? payment.provider === "mock";

  // ---- Server data ----
  const [summary, setSummary] = useState<CheckoutSummary>(initialSummary);
  const [serverTotals, setServerTotals] = useState<CheckoutTotals>(initialSummary.totals);
  const [promo, setPromo] = useState<PromoQuote | null>(initialSummary.promo);
  const [promoError, setPromoError] = useState<PromoFailure | null>(null);
  const [promoPending, setPromoPending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  /** Display currency of the latest summary (a rate or mapping change arrives with the next summary). */
  const currency = summary.currency;
  const money = (value: number) => formatMoney(value, currency, locale);

  // ---- Delivery ----
  const defaultAddress = addresses.find((address) => address.isDefault) ?? addresses[0] ?? null;
  const [deliveryMethod, setDeliveryMethod] = useState<DeliveryMethodCode>(pickupPoints.length > 0 ? "PICKUP" : "COURIER");
  const [pickupId, setPickupId] = useState<number | null>(pickupPoints.length === 1 ? pickupPoints[0].id : null);
  const [addressChoice, setAddressChoice] = useState<AddressChoice>(defaultAddress?.id ?? "new");
  const [addressValues, setAddressValues] = useState<AddressFormValues>(() => emptyAddressFormValues({ country: defaultCountryFor(locale) }));
  const [saveAddress, setSaveAddress] = useState(true);
  const [addressServerErrors, setAddressServerErrors] = useState<Record<string, string> | undefined>(undefined);
  const [deliveryError, setDeliveryError] = useState<DeliveryError | null>(null);

  // ---- Recipient ----
  const [recipient, setRecipient] = useState<RecipientValues>(() => ({
    name: user.name ?? defaultAddress?.fullName ?? "",
    phone: user.phone ?? defaultAddress?.phone ?? "",
    email: user.email ?? "",
  }));
  const [recipientErrorsFromServer, setRecipientErrorsFromServer] = useState<RecipientErrors>({});

  // ---- Payment ----
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodCode>("CARD");
  const [cardValid, setCardValid] = useState(false);
  const [stripeComplete, setStripeComplete] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [pendingStripe, setPendingStripe] = useState<PendingStripe | null>(null);
  /** A Stripe order of this page that can no longer be paid (cancelled or expired meanwhile). */
  const [closedOrder, setClosedOrder] = useState<string | null>(null);

  // ---- Submit ----
  const [attempted, setAttempted] = useState(false);
  const [phase, setPhase] = useState<SubmitPhase>("idle");
  const submittingRef = useRef(false);
  const [priceNotice, setPriceNotice] = useState<{ changes: OrderLineChange[] } | null>(null);
  const [stockNotice, setStockNotice] = useState<OrderLineChange[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  /** placeOrderAction threw (e.g. the connection dropped): the order may have been placed anyway. */
  const [uncertainPlacement, setUncertainPlacement] = useState(false);

  const pickupRef = useRef<FocusHandle>(null);
  const courierRef = useRef<CourierPickerHandle>(null);
  const recipientRef = useRef<RecipientFieldsHandle>(null);
  const cardRef = useRef<MockCardHandle>(null);
  const stripeRef = useRef<StripePaymentHandle>(null);
  const noticesRef = useRef<HTMLDivElement>(null);
  const formErrorRef = useRef<HTMLParagraphElement>(null);

  // ---- Derived state ----
  // summary.delivery = the admin delivery settings the server used for serverTotals, so both agree.
  const preview = useMemo(
    () => computeOrderTotals(summary.lines, promo, summary.currency.code, summary.delivery),
    [summary.lines, summary.delivery, summary.currency.code, promo],
  );
  const totalsInSync = Math.abs(preview.total - serverTotals.total) <= MONEY_EPSILON;
  const stockIssues = mergeChanges(
    summary.issues.filter((issue) => issue.kind === "stock"),
    stockNotice,
  );
  const priceIssues = mergeChanges(
    summary.issues.filter((issue) => issue.kind === "price"),
    priceNotice?.changes ?? [],
  );
  // Only fresh server data blocks the order (a notice from an earlier attempt may be outdated).
  const blocked = summary.issues.some((issue) => issue.kind === "stock");
  const locked = pendingStripe !== null;
  const otherUnpaidOrders = unpaidOrders.filter((number) => number !== pendingStripe?.number && number !== closedOrder);

  const addressCheck = useMemo(() => validateAddressForm("courier", addressValues), [addressValues]);
  const usingNewAddress = addresses.length === 0 || addressChoice === "new";
  const pickupValid = pickupId !== null && pickupPoints.some((point) => point.id === pickupId) && deliveryError !== "pickupInvalid";
  const courierValid = usingNewAddress ? addressCheck.success : addresses.some((address) => address.id === addressChoice) && deliveryError !== "addressGone";
  const deliveryValid = deliveryMethod === "PICKUP" ? pickupValid : courierValid;
  const recipientCheck = useMemo(() => validateRecipient(recipient), [recipient]);
  const recipientValid = recipientCheck.success && Object.keys(recipientErrorsFromServer).length === 0;
  const paymentValid = paymentMethod === "CASH_ON_DELIVERY" || (isStripe ? stripeComplete : cardValid);
  const complete: Record<CheckoutStep, boolean> = { delivery: deliveryValid, recipient: recipientValid, payment: paymentValid, confirmation: false };
  const busy = phase !== "idle";
  /** The total is being re-read or a promo code is being applied/removed: the expected total is not final. */
  const updating = syncing || promoPending;
  const hasLines = summary.lines.length > 0;
  const ready = deliveryValid && recipientValid && paymentValid && !blocked && totalsInSync && !updating && hasLines;
  const incomplete = SECTION_STEPS.filter((step) => !complete[step]);

  // Bring notices and the form error into view (the pay bar on phones is far from them).
  useEffect(() => {
    if (priceNotice || stockNotice.length > 0 || uncertainPlacement || closedOrder) noticesRef.current?.scrollIntoView({ block: "start" });
  }, [priceNotice, stockNotice, uncertainPlacement, closedOrder]);
  useEffect(() => {
    if (formError) formErrorRef.current?.scrollIntoView({ block: "center" });
  }, [formError]);

  // ---- Helpers ----
  function changeText(change: OrderLineChange): string {
    const name = change.name || t("issues.unknownItem");
    if (change.kind === "price") {
      return t("issues.priceChanged", { name, old: money(change.oldPrice ?? 0), new: money(change.newPrice ?? 0) });
    }
    return change.available && change.available > 0 ? t("issues.short", { name, count: change.available }) : t("issues.unavailable", { name });
  }

  function promoErrorText(failure: PromoFailure | null): string | null {
    if (!failure) return null;
    if (failure.error === "min_total") {
      return failure.minTotal !== undefined ? t("promo.errors.min_total", { amount: money(failure.minTotal) }) : t("promo.errors.generic");
    }
    return t(`promo.errors.${failure.error}`);
  }

  /** Session gone: sign in again, then continue at `next` (the checkout, or the order a payment belongs to). */
  function sessionExpired(next: string | { pathname: string; query?: Record<string, string> } = "/checkout") {
    showToast(t("errors.sessionExpired"));
    router.push({ pathname: "/login", query: { next: getPathname({ href: next, locale }) } });
  }

  async function refreshCart() {
    try {
      await useCartStore.getState().refreshFromServer();
    } catch {
      // The header badge catches up on the next cart action.
    }
  }

  /**
   * Re-reads lines and totals (with `promoCode` when one is applied). Returns
   * false when it failed. `silent`: no toast on failure (the caller already
   * shows a notice that explains the situation).
   */
  async function reloadSummary(promoCode: string | null, { silent = false }: { silent?: boolean } = {}): Promise<boolean> {
    setSyncing(true);
    try {
      const result = await loadCheckoutSummary({ locale, ...(promoCode ? { promoCode } : {}) });
      if (!result.ok) {
        if (result.error === "auth_required") sessionExpired();
        else if (!silent) showToast(t("errors.generic"));
        return false;
      }
      const next = result.summary;
      setSummary(next);
      setServerTotals(next.totals);
      setPromo(next.promo);
      if (promoCode && !next.promo && next.promoError) setPromoError({ error: next.promoError, minTotal: next.minTotal });
      return true;
    } catch {
      if (!silent) showToast(t("errors.generic"));
      return false;
    } finally {
      setSyncing(false);
    }
  }

  /** Syncs the header cart and opens the success page (`confirm`: let it record a card payment the server hasn't seen yet). */
  async function finishOrder(number: string, { confirm = false }: { confirm?: boolean } = {}) {
    await refreshCart();
    router.push(successHref(number, confirm));
  }

  /**
   * placeOrderAction threw: the request may have reached the server and the
   * order may exist (paid, with the cart lines gone). Never invite a blind
   * retry: re-read cart and summary and ask the shopper to check the orders.
   */
  async function handleUncertainPlacement() {
    setUncertainPlacement(true);
    await refreshCart();
    await reloadSummary(promo?.code ?? null, { silent: true });
  }

  // ---- Promo ----
  async function handleApplyPromo(code: string) {
    if (promoPending || busy) return;
    setPromoPending(true);
    setPromoError(null);
    try {
      const result = await applyPromo({ code, locale });
      if (result.ok) {
        setPromo(result.quote);
        setServerTotals(result.totals);
        // The cart changed elsewhere since the summary was loaded: re-read it so preview and server agree
        // (also when the delivery settings, the exchange rate or the locale's currency changed meanwhile).
        const sameCurrency = result.currency.code === currency.code && result.currency.rate === currency.rate;
        if (!sameCurrency || Math.abs(computeOrderTotals(summary.lines, result.quote, currency.code, summary.delivery).total - result.totals.total) > MONEY_EPSILON) {
          await reloadSummary(result.quote.code);
        }
        return;
      }
      if (result.error === "promo_invalid") setPromoError({ error: result.promoError, minTotal: result.minTotal });
      else if (result.error === "auth_required") sessionExpired();
      else if (result.error === "empty_cart") await reloadSummary(null);
      else if (result.error === "rate_limited") setPromoError({ error: "rate_limited" });
      else setPromoError({ error: "generic" });
    } catch {
      setPromoError({ error: "generic" });
    } finally {
      setPromoPending(false);
    }
  }

  async function handleRemovePromo() {
    if (promoPending || busy) return;
    setPromoPending(true);
    setPromoError(null);
    try {
      await reloadSummary(null);
    } finally {
      setPromoPending(false);
    }
  }

  // ---- Validation display ----
  function revealStep(step: Exclude<CheckoutStep, "confirmation">) {
    setAttempted(true);
    document.getElementById(checkoutSectionId(step))?.scrollIntoView({ block: "start" });
    if (step === "delivery") {
      if (deliveryMethod === "PICKUP") pickupRef.current?.focus();
      else courierRef.current?.reveal();
    } else if (step === "recipient") {
      recipientRef.current?.focusFirstInvalid();
    } else if (!isStripe) {
      cardRef.current?.focusFirstInvalid();
    }
  }

  function revealFirstProblem() {
    if (!totalsInSync && !syncing && !blocked) {
      void reloadSummary(promo?.code ?? null);
      return;
    }
    if (blocked) {
      setAttempted(true);
      noticesRef.current?.scrollIntoView({ block: "start" });
      return;
    }
    const first = incomplete[0];
    if (first) revealStep(first);
  }

  // ---- Placing the order ----
  function buildInput(): PlaceOrderInput | null {
    if (!recipientCheck.success) return null;
    const { name, phone, email } = recipientCheck.data;
    const base = {
      locale,
      recipient: { name, phone, ...(email ? { email } : {}) },
      paymentMethod,
      ...(promo ? { promoCode: promo.code } : {}),
      expectedTotal: serverTotals.total,
      expectedCurrency: currency.code,
    };
    if (deliveryMethod === "PICKUP") return pickupId === null ? null : { ...base, deliveryMethod, pickupPointId: pickupId };
    if (!usingNewAddress) return { ...base, deliveryMethod, addressId: addressChoice };
    return addressCheck.success ? { ...base, deliveryMethod, address: addressCheck.data, saveAddress } : null;
  }

  async function handleFailure(result: PlaceOrderFailure | { ok: false; error: "auth_required" }) {
    switch (result.error) {
      case "auth_required":
        sessionExpired();
        return;
      case "price_changed":
        setPriceNotice({ changes: result.changes ?? [] });
        if (result.totals) setServerTotals(result.totals);
        await reloadSummary(promo?.code ?? null);
        router.refresh();
        return;
      case "stock_changed":
        setStockNotice(result.changes ?? []);
        await reloadSummary(promo?.code ?? null);
        router.refresh();
        return;
      case "promo_invalid":
        setPromoError({ error: result.promoError ?? "generic", minTotal: result.minTotal });
        await reloadSummary(null);
        return;
      case "address_invalid":
        if (result.fieldErrors && Object.keys(result.fieldErrors).length > 0) {
          setAddressServerErrors(result.fieldErrors);
          setDeliveryError("addressInvalid");
        } else {
          setDeliveryError("addressGone");
        }
        document.getElementById(checkoutSectionId("delivery"))?.scrollIntoView({ block: "start" });
        return;
      case "pickup_invalid":
        setDeliveryError("pickupInvalid");
        revealStep("delivery");
        return;
      case "invalid_input": {
        const errors = recipientServerErrors(result.fieldErrors);
        if (Object.keys(errors).length > 0) {
          setRecipientErrorsFromServer(errors);
          setFormError(t("errors.checkRecipient"));
        } else {
          showToast(t("errors.generic"));
        }
        return;
      }
      case "empty_cart":
        // After an attempt whose outcome is unknown, the notice asking to check the orders already explains this.
        if (!uncertainPlacement) showToast(t("errors.emptyCart"));
        await refreshCart();
        await reloadSummary(null);
        return;
      case "payment_failed":
        setFormError(t("errors.paymentFailed"));
        await refreshCart();
        await reloadSummary(promo?.code ?? null);
        return;
      case "too_many_open_orders":
        setFormError(t("errors.tooManyOpenOrders", { max: result.maxOpenOrders ?? 5 }));
        return;
      case "amount_too_large":
        setFormError(t("errors.amountTooLarge"));
        return;
      case "rate_limited":
        setFormError(t("errors.rateLimited"));
        return;
      default:
        showToast(t("errors.generic"));
    }
  }

  /** Shows a declined / failed card payment next to the payment form (with the order-page hint while an order is pending). */
  function showDecline(message: string) {
    setPaymentError(message);
    document.getElementById(checkoutSectionId("payment"))?.scrollIntoView({ block: "start" });
  }

  /** The pending Stripe order can no longer be paid (cancelled or expired): unlock the form and re-read the cart. */
  async function closePendingOrder(number: string) {
    setPendingStripe(null);
    setPaymentError(null);
    setClosedOrder(number);
    await refreshCart();
    await reloadSummary(null, { silent: true });
  }

  /** Server actions and the Payment Element for the Stripe flow (see stripe-flow.ts). */
  function stripeDeps(handle: StripePaymentHandle, number: string): StripeFlowDeps {
    const returnUrl = new URL(getPathname({ href: successHref(number), locale }), window.location.origin).toString();
    return {
      resume: (orderNumber) => resumeStripePayment({ number: orderNumber }),
      confirmInBrowser: (clientSecret) => handle.confirm(clientSecret, returnUrl),
      record: (orderNumber) => confirmStripePayment({ number: orderNumber }),
      wait,
    };
  }

  /** Shows what the Stripe flow decided. Returns true when navigating to the success page. */
  async function applyStripeOutcome(number: string, outcome: StripeFlowOutcome): Promise<boolean> {
    switch (outcome.kind) {
      case "success":
        await finishOrder(number, { confirm: outcome.confirm });
        return true;
      case "declined":
        showDecline(outcome.message ?? tPay("stripe.failed"));
        return false;
      case "closed":
        await closePendingOrder(number);
        return false;
      case "checkFailed":
        setPaymentError(tPay("stripe.checkFailed"));
        return false;
      case "sessionExpired":
        sessionExpired(outcome.continueAt === "order" ? orderPageHref(number) : successHref(number, true));
        return false;
    }
  }

  /**
   * Pays the Stripe order `number`: with the secret placeOrder just returned,
   * or — on a retry, or when none came back — with a fresh one from
   * resumeStripePayment. `validate`: run the Payment Element's submit() first
   * (already done before placing a new order).
   */
  async function payStripeOrder(number: string, { clientSecret, validate }: { clientSecret?: string; validate: boolean }): Promise<boolean> {
    const handle = stripeRef.current;
    if (!handle) {
      setPaymentError(tPay("stripe.unavailable"));
      return false;
    }
    if (validate) {
      // Stripe requires submit() before the secret is fetched and confirmed.
      const submitted = await handle.submit();
      if (!submitted.ok) {
        setPaymentError(submitted.message ?? tPay("stripe.failed"));
        return false;
      }
    }
    const deps = stripeDeps(handle, number);
    const outcome = clientSecret ? await confirmAndRecord(deps, number, clientSecret) : await payPlacedOrder(deps, number);
    return applyStripeOutcome(number, outcome);
  }

  async function handleSubmit() {
    if (submittingRef.current || promoPending) return;
    if (!ready) {
      revealFirstProblem();
      return;
    }
    submittingRef.current = true;
    setFormError(null);
    setPaymentError(null);
    setPriceNotice(null);
    setStockNotice([]);
    setClosedOrder(null);
    let navigating = false;
    /** Where an unexpected exception happened: before placing, while the order request was in flight, or after. */
    let stage: "before" | "placing" | "placed" = "before";
    try {
      if (pendingStripe) {
        // "Pay" again after a decline (another card, or the same one after 3-D Secure failed).
        stage = "placed";
        setPhase("paying");
        navigating = await payStripeOrder(pendingStripe.number, { validate: true });
        return;
      }
      setPhase("placing");
      if (paymentMethod === "CARD" && isStripe) {
        const submitted = await stripeRef.current?.submit();
        if (!submitted || !submitted.ok) {
          setPaymentError((submitted && !submitted.ok ? submitted.message : null) ?? tPay("stripe.failed"));
          return;
        }
      }
      const input = buildInput();
      if (!input) {
        revealFirstProblem();
        return;
      }
      stage = "placing";
      const result = await placeOrderAction(input);
      stage = "placed";
      if (!result.ok) {
        await handleFailure(result);
        return;
      }
      setUncertainPlacement(false);
      if (result.payment.status === "requires_action") {
        setPendingStripe({ number: result.number });
        setPhase("paying");
        navigating = await payStripeOrder(result.number, { clientSecret: result.payment.clientSecret, validate: false });
        return;
      }
      navigating = true;
      await finishOrder(result.number);
    } catch {
      if (stage === "placing") await handleUncertainPlacement();
      else if (stage === "placed") setPaymentError(tPay("stripe.checkFailed"));
      else showToast(t("errors.generic"));
    } finally {
      // While the success page loads the button stays busy, so a second click cannot place the order twice.
      submittingRef.current = navigating;
      setPhase(navigating ? "done" : "idle");
    }
  }

  // ---- Render ----
  const uncertainNotice = uncertainPlacement && (
    <CheckoutNotice
      tone="warning"
      role="alert"
      title={t("errors.uncertain")}
      action={
        <Link href="/account/orders" className={noticeLinkClass}>
          {tOrders("title")}
        </Link>
      }
    />
  );
  const closedNotice = closedOrder && (
    <CheckoutNotice
      tone="warning"
      role="alert"
      title={t("pendingPayment.closed", { number: closedOrder })}
      action={
        <Link href={orderPageHref(closedOrder)} className={noticeLinkClass}>
          {t("pendingPayment.viewOrder")}
        </Link>
      }
    />
  );
  const unpaidNotices = otherUnpaidOrders.map((number) => <PendingOrderNotice key={number} number={number} />);

  if (!hasLines && !pendingStripe && phase !== "done") {
    return (
      <div ref={noticesRef} className="min-w-0 scroll-mt-28">
        <CheckoutEmpty>
          {(uncertainNotice || closedNotice || unpaidNotices.length > 0 || stockIssues.length > 0) && (
            <div className="space-y-3">
              {uncertainNotice}
              {closedNotice}
              {unpaidNotices}
              {stockIssues.length > 0 && <CheckoutNotice tone="warning" title={t("issues.stockTitle")} items={stockIssues.map(changeText)} />}
            </div>
          )}
        </CheckoutEmpty>
      </div>
    );
  }

  const deliveryFeeNote = preview.freeDelivery
    ? tCommon("free")
    : t("delivery.fee", { fee: money(summary.delivery.deliveryFee), threshold: money(summary.delivery.freeDeliveryThreshold) });
  const payLabel = paymentMethod === "CARD" && preview.total > 0 ? t("summary.pay", { amount: money(preview.total) }) : t("summary.placeOrder");
  const busyLabel = phase === "paying" ? t("summary.paying") : phase === "placing" || phase === "done" ? t("summary.processing") : updating ? t("summary.updating") : null;
  const pickupError =
    deliveryError === "pickupInvalid" ? t("delivery.pickup.invalid") : attempted && pickupId === null ? t("delivery.pickup.required") : null;
  const courierError =
    deliveryError === "addressGone" ? t("delivery.courier.addressGone") : deliveryError === "addressInvalid" ? t("delivery.courier.addressInvalid") : null;

  const submitButton = (extraClass: string) => (
    <button
      type="button"
      onClick={handleSubmit}
      // aria-disabled keeps the button focusable; a click while incomplete reveals what is missing.
      aria-disabled={!ready || busy ? true : undefined}
      // Lighter while incomplete; a running request keeps the brand colour so its label stays legible.
      data-inactive={!ready && !busy && !updating ? "" : undefined}
      aria-busy={busy || updating || undefined}
      className={`${primaryButtonClass} ${extraClass}`}
    >
      {(busy || updating) && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" />}
      <span className="min-w-0 wrap-break-word">{busyLabel ?? payLabel}</span>
    </button>
  );

  return (
    <div className="min-w-0 space-y-4">
      <CheckoutStepper complete={complete} />

      <div ref={noticesRef} className="min-w-0 scroll-mt-28 space-y-3 empty:hidden">
        {uncertainNotice}
        {closedNotice}
        {pendingStripe && <PendingOrderNotice number={pendingStripe.number} payingHere />}
        {unpaidNotices}
        {stockIssues.length > 0 && (
          <CheckoutNotice
            tone="warning"
            role={stockNotice.length > 0 ? "alert" : "status"}
            title={t("issues.stockTitle")}
            items={stockIssues.map(changeText)}
            action={
              <Link href="/cart" className={noticeLinkClass}>
                {t("issues.fixInCart")}
              </Link>
            }
          />
        )}
        {priceNotice ? (
          <CheckoutNotice
            tone="warning"
            role="alert"
            title={t("issues.totalChanged", { total: money(preview.total) })}
            items={priceIssues.map(changeText)}
          />
        ) : (
          priceIssues.length > 0 && <CheckoutNotice tone="info" title={t("issues.priceTitle")} items={priceIssues.map(changeText)} />
        )}
      </div>

      <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_20rem] md:items-start lg:grid-cols-[minmax(0,1fr)_23rem] lg:gap-6">
        <div className="min-w-0 space-y-4">
          <CheckoutSection id={checkoutSectionId("delivery")} index={format.number(1)} title={t("delivery.title")}>
            {/* Disables everything once a Stripe order is placed; the radio group inside carries the name. */}
            <fieldset disabled={locked} className="min-w-0 space-y-4">
              <MethodOptions<DeliveryMethodCode>
                legend={t("delivery.title")}
                value={deliveryMethod}
                onChange={(method) => {
                  setDeliveryMethod(method);
                  setDeliveryError(null);
                }}
                options={[
                  {
                    value: "PICKUP",
                    title: tDeliveryMethod("PICKUP"),
                    description: t("delivery.pickupDescription"),
                    icon: <Store className="size-5" />,
                    note: deliveryFeeNote,
                  },
                  {
                    value: "COURIER",
                    title: tDeliveryMethod("COURIER"),
                    description: t("delivery.courierDescription"),
                    icon: <Truck className="size-5" />,
                    note: deliveryFeeNote,
                  },
                ]}
              />
              {deliveryMethod === "PICKUP" ? (
                <div className="min-w-0">
                  <h3 className="mb-2 text-base font-semibold">{t("delivery.pickup.title")}</h3>
                  <PickupPointPicker
                    ref={pickupRef}
                    points={pickupPoints}
                    selectedId={pickupId}
                    onSelect={(id) => {
                      setPickupId(id);
                      setDeliveryError(null);
                    }}
                    error={pickupError}
                  />
                </div>
              ) : (
                <div className="min-w-0">
                  <h3 className="mb-2 text-base font-semibold">{t("delivery.courier.title")}</h3>
                  <CourierAddressPicker
                    ref={courierRef}
                    addresses={addresses}
                    choice={addressChoice}
                    onChoiceChange={(choice) => {
                      setAddressChoice(choice);
                      setDeliveryError(null);
                    }}
                    values={addressValues}
                    onValuesChange={(values) => {
                      setAddressValues(values);
                      if (deliveryError === "addressInvalid") setDeliveryError(null);
                    }}
                    saveAddress={saveAddress}
                    onSaveChange={setSaveAddress}
                    serverErrors={addressServerErrors}
                    error={courierError}
                  />
                </div>
              )}
            </fieldset>
          </CheckoutSection>

          <CheckoutSection id={checkoutSectionId("recipient")} index={format.number(2)} title={t("recipient.title")}>
            <fieldset disabled={locked} className="min-w-0">
              <legend className="sr-only">{t("recipient.title")}</legend>
              <RecipientFields
                ref={recipientRef}
                values={recipient}
                onChange={(field: RecipientField, value: string) => {
                  setRecipient((current) => ({ ...current, [field]: value }));
                  setRecipientErrorsFromServer((current) => {
                    if (!current[field]) return current;
                    const next = { ...current };
                    delete next[field];
                    return next;
                  });
                }}
                errors={recipientCheck.success ? {} : recipientCheck.errors}
                serverErrors={recipientErrorsFromServer}
                showAll={attempted}
                confirmationEmail={confirmationEmail}
              />
            </fieldset>
          </CheckoutSection>

          <CheckoutSection id={checkoutSectionId("payment")} index={format.number(3)} title={tPay("title")}>
            <div className="min-w-0 space-y-4">
              <fieldset disabled={locked} className="min-w-0">
                <MethodOptions<PaymentMethodCode>
                  legend={tPay("title")}
                  value={paymentMethod}
                  onChange={(method) => {
                    setPaymentMethod(method);
                    setPaymentError(null);
                  }}
                  options={[
                    { value: "CARD", title: tPaymentMethod("CARD"), description: tPay("cardDescription"), icon: <CreditCard className="size-5" /> },
                    {
                      value: "CASH_ON_DELIVERY",
                      title: tPaymentMethod("CASH_ON_DELIVERY"),
                      description: tPay("cashDescription"),
                      icon: <Banknote className="size-5" />,
                    },
                  ]}
                />
              </fieldset>
              {paymentMethod === "CARD" ? (
                payment.provider === "stripe" ? (
                  <StripePayment
                    ref={stripeRef}
                    publishableKey={payment.publishableKey}
                    amountMinor={stripeMinorUnits(preview.total, currency.code)}
                    currency={currency.code}
                    onCompleteChange={setStripeComplete}
                  />
                ) : (
                  <MockCardForm ref={cardRef} onValidityChange={setCardValid} showAll={attempted} testMode={testPayments} />
                )
              ) : (
                <p className="rounded-sm bg-surface-muted p-3 text-sm wrap-break-word text-foreground">{tPay("cashNote")}</p>
              )}
              {paymentError && (
                <div role="alert" className="min-w-0">
                  <FieldError id="checkout-payment-error">{paymentError}</FieldError>
                  {pendingStripe && (
                    // After a decline: the order exists, so say where it can be finished or cancelled later.
                    <div className="mt-2 text-sm text-foreground">
                      <p className="wrap-break-word">{t("pendingPayment.orderPage")}</p>
                      <Link href={orderPageHref(pendingStripe.number)} className={`${noticeLinkClass} text-brand-700`}>
                        {t("pendingPayment.viewOrder")}
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>
          </CheckoutSection>
        </div>

        <aside className="min-w-0 md:sticky md:top-24">
          <CheckoutSummaryPanel
            id={checkoutSectionId("confirmation")}
            lines={summary.lines}
            totals={preview}
            promoCode={promo?.code ?? null}
            currency={currency}
            updating={syncing}
            promoField={
              <PromoCodeField
                applied={
                  promo
                    ? {
                        code: promo.code,
                        benefit: promo.freeShipping ? t("promo.freeShipping") : t("promo.saving", { amount: money(preview.promoDiscount) }),
                      }
                    : null
                }
                pending={promoPending}
                error={promoErrorText(promoError)}
                onApply={handleApplyPromo}
                onRemove={handleRemovePromo}
                onEdit={() => setPromoError(null)}
                disabled={locked || busy}
              />
            }
          >
            {formError && (
              <p ref={formErrorRef} role="alert" className="mb-3 scroll-mt-28 rounded-sm border border-danger/40 bg-red-50 p-3 text-sm wrap-break-word text-red-800">
                {formError}
              </p>
            )}
            {submitButton("w-full text-base")}
            {!ready && !busy && !updating && (incomplete.length > 0 || blocked) && (
              <div className="mt-3 text-xs text-muted-foreground">
                <p>{t("summary.incompleteTitle")}</p>
                <ul className="mt-1 flex flex-wrap gap-x-4">
                  {blocked && (
                    <li>
                      <Link href="/cart" className="inline-flex min-h-10 items-center text-brand-700 underline hover:no-underline focus-visible:outline-2 focus-visible:outline-brand-700">
                        {t("issues.fixInCart")}
                      </Link>
                    </li>
                  )}
                  {incomplete.map((step) => (
                    <li key={step}>
                      <button
                        type="button"
                        onClick={() => revealStep(step)}
                        className="inline-flex min-h-10 items-center text-brand-700 underline hover:no-underline focus-visible:outline-2 focus-visible:outline-brand-700"
                      >
                        {t(`steps.${step}`)}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CheckoutSummaryPanel>
        </aside>
      </div>

      {/* Phones: total and the pay button stay reachable above the tab bar. */}
      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-3 border-t border-border bg-surface px-4 py-2 shadow-[0_-4px_12px_rgb(0_0_0/0.06)] md:hidden">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-muted-foreground">{t("summary.items", { count: preview.itemsCount })}</p>
          <p className="text-lg leading-tight font-extrabold text-brand-700">{money(preview.total)}</p>
        </div>
        {submitButton("max-w-[62%] shrink-0")}
      </div>
      <div aria-hidden="true" className="h-16 md:hidden" />
    </div>
  );
}
