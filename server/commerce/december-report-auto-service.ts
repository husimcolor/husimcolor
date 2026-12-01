import { getDecemberReportOffer, isDecemberReportEventActive } from "../../shared/december-report-event";
import { calculateDiscountedAmount } from "../../shared/commerce";
import { getDb } from "../db";
import { loadCouponQuote, type CouponQuote } from "./coupon-service";
import { assertDecemberAccount, assertDecemberAuthenticatedEmail, prepareAutomaticDecemberCoupon, prepareAutomaticDecemberCustomerCoupon } from "./december-report-event-service";

export type AutomaticDecemberCouponResult =
  | { state: "applied"; quote: CouponQuote }
  | { state: "used" | "reserved" | "inactive"; quote: null };

/** Protected account-only preparation: no customer linking, email delivery or payment calls. */
export async function autoDecemberCoupon(input: { productCode: string; userId: number; authenticatedEmail?: string | null }): Promise<AutomaticDecemberCouponResult> {
  assertDecemberAccount(input.userId);
  const offer = getDecemberReportOffer(input.productCode);
  if (!offer) throw new Error("COUPON_PRODUCT_NOT_ELIGIBLE");
  const now = new Date();
  if (!isDecemberReportEventActive(now)) return { state: "inactive", quote: null };
  assertDecemberAuthenticatedEmail(input.authenticatedEmail);
  const db = await getDb();
  if (!db) throw new Error("DATABASE_NOT_AVAILABLE");
  return (db as any).transaction(async (tx: any): Promise<AutomaticDecemberCouponResult> => {
    const prepared = await prepareAutomaticDecemberCoupon(tx, { ...input, now });
    if (prepared.state !== "applied") return { state: prepared.state, quote: null };
    const quote = await loadCouponQuote(tx, {
      couponCode: offer.couponCode, productId: prepared.productId!, userId: input.userId,
      // The shared calculator independently reloads/validates the active server price.
      listAmountKrw: offer.listAmountKrw, now, lock: true,
    });
    return { state: "applied", quote };
  });
}

export type DecemberCheckoutQuoteResult = AutomaticDecemberCouponResult & {
  listAmountKrw: number;
  discountAmountKrw: number;
  finalAmountKrw: number;
};

/** Public campaign guidance. Email checks only existing usage; never creates or links identity. */
export async function decemberCheckoutQuote(input: { productCode: string; email?: string; userId?: number | null }): Promise<DecemberCheckoutQuoteResult> {
  const offer = getDecemberReportOffer(input.productCode);
  if (!offer) throw new Error("COUPON_PRODUCT_NOT_ELIGIBLE");
  const db = await getDb();
  if (!db) throw new Error("DATABASE_NOT_AVAILABLE");
  const prepared = await prepareAutomaticDecemberCustomerCoupon(db, { ...input, now: new Date() });
  if (prepared.state !== "applied") return { state: prepared.state, quote: null, listAmountKrw: prepared.listAmountKrw, discountAmountKrw: 0, finalAmountKrw: prepared.listAmountKrw };
  const totals = calculateDiscountedAmount({ listAmountKrw: prepared.listAmountKrw, discountType: offer.discountType, discountValue: offer.discountValue });
  const quote: CouponQuote = { couponId: prepared.couponId, code: offer.couponCode, discountType: offer.discountType, discountValue: offer.discountValue, ...totals };
  return { state: "applied", quote, listAmountKrw: prepared.listAmountKrw, ...totals };
}
