import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { couponProductRules, couponRedemptions, coupons, customers, decemberReportCouponGrants, orderItems, orders, paymentTransactions, productPrices, products } from "../drizzle/schema";
import { DECEMBER_REPORT_ENDS_AT, DECEMBER_REPORT_EVENT_KEY, DECEMBER_REPORT_OFFERS, DECEMBER_REPORT_STARTS_AT } from "../shared/december-report-event";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), confirm: vi.fn(), fetch: vi.fn(), link: vi.fn() }));
vi.mock("../server/db", () => ({ getDb: mocks.getDb }));
vi.mock("../server/commerce/account-service", () => ({ linkCheckoutCustomerToAuthenticatedUser: mocks.link }));
vi.mock("../server/commerce/release-policy", () => ({ assertPublicPaidAnalysisCheckout: vi.fn() }));
vi.mock("../server/commerce/toss-live-provider", () => ({
  isTossLivePaymentEnabled: () => true,
  getTossLiveClientConfig: () => ({ clientKey: "live_ck_mock_only_not_real" }),
  confirmTossLivePayment: mocks.confirm,
}));
import { autoDecemberCoupon, decemberCheckoutQuote } from "../server/commerce/december-report-auto-service";
import { resolveDecemberCheckoutCoupon, prepareDecemberTossApproval } from "../server/commerce/december-report-event-service";
import { createTossLiveCheckout } from "../server/commerce/order-service";
import { hashCommerceEmail } from "../server/commerce/crypto";
import { loadCouponQuote, previewCoupon } from "../server/commerce/coupon-service";

type Redemption = { couponId: number; customerId?: number; userId: number | null; state: string; expiresAt: Date; orderStatus: string; transactionStatus: string };
let model: {
  grants: Map<string, any>; couponRows: any[]; ruleRows: any[]; redemptions: Redemption[];
  priceRows: any[]; inserted: Array<{ table: unknown; value: any }>; sql: Array<{ sql: string; params: unknown[] }>;
  existing: any[]; savedOrder: any; nextOrder: number;
  customerRows: Map<string, any>; writes: any[];
};
const auth = { userId: 8, authenticatedEmail: "OWNER@example.test" };
const autoInput = (productCode = "personal_deep") => ({ productCode, ...auth });
const checkoutInput = (extra: any = {}) => ({ productCode: "personal_deep" as const, email: "owner@example.test", idempotencyKey: "mock-december-auto-checkout-0001", ...auth, ...extra });
const grantKey = (value: any) => `${value.eventKey}:${value.userId}:${value.productCode}`;
const offerForId = (id: number) => DECEMBER_REPORT_OFFERS[id - 1];
function matchingRedemptions(couponId: number, userId: number) { return model.redemptions.filter(row => row.couponId === couponId && row.userId === userId); }
function scopedRedemptions(args: unknown[], text: string) {
  if (!text.includes("r.customerId") && !text.includes("(FALSE")) return matchingRedemptions(args[0] as number, args[1] as number);
  const hasCustomer = text.includes("r.customerId"), hasUser = text.includes("r.userId");
  const customerId = hasCustomer ? args[1] : undefined;
  const userId = hasUser ? args[hasCustomer ? 3 : 1] : undefined;
  return model.redemptions.filter(row => row.couponId === args[0] && ((hasCustomer && row.customerId === customerId) || (hasUser && row.userId === userId)));
}
function transaction() {
  return {
    execute: vi.fn(async (query: any) => {
      const compiled = new MySqlDialect().sqlToQuery(query);
      const { sql: text, params: args } = compiled;
      model.sql.push(compiled);
      if (text.startsWith("SELECT * FROM coupons WHERE code")) return [model.couponRows.filter(row => row.code === args[0]), []];
      if (text.startsWith("SELECT * FROM coupons WHERE id")) return [model.couponRows.filter(row => row.id === args[0]), []];
      if (text.startsWith("SELECT r.productId")) return [model.ruleRows.filter(row => row.couponId === args[0]), []];
      if (text.startsWith("SELECT id FROM customers")) return [model.customerRows.has(args[0] as string) ? [model.customerRows.get(args[0] as string)] : [], []];
      if (text.startsWith("SELECT id FROM december_report_coupon_grants")) {
        const grant = model.grants.get(`${args[0]}:${args[1]}:${args[2]}`);
        return [grant?.couponId === args[3] ? [{ id: 1 }] : [], []];
      }
      if (text.startsWith("UPDATE coupon_redemptions r")) {
        model.writes.push({ sql: text, args });
        const [now, couponId, userId] = args as [Date, number, number];
        for (const row of text.includes("r.customerId") ? scopedRedemptions(args.slice(1), text) : matchingRedemptions(couponId, userId)) {
          if (row.state === "reserved" && ["pending", "expired", "failed", "cancelled"].includes(row.orderStatus) && ["ready", "failed", "cancelled"].includes(row.transactionStatus) && row.expiresAt <= now) row.state = "released";
        }
        return [[], []];
      }
      if (text.startsWith("SELECT r.state")) return [scopedRedemptions(args, text), []];
      if (text.startsWith("SELECT amountKrw")) return [model.priceRows.filter(row => row.productId === args[0]), []];
      if (text.startsWith("SELECT r.id")) {
        const [couponId, userId, now] = args as [number, number, Date];
        return [matchingRedemptions(couponId, userId).filter(row => row.state === "consumed" || (row.state === "reserved" && (["paid", "refunded", "processing"].includes(row.orderStatus) || ["processing", "approved", "refunded"].includes(row.transactionStatus) || row.expiresAt > now))), []];
      }
      if (text.startsWith("SELECT id FROM coupon_redemptions")) return [model.redemptions.filter(row => row.couponId === args[0] && ["reserved", "consumed"].includes(row.state)), []];
      throw new Error(`Unexpected mock SQL: ${text}`);
    }),
    select: () => {
      let table: unknown;
      let condition: any;
      const results = () => {
        if (table === products) {
          // In this mock all product lookups target the selected offer's ID/code.
          const params = new MySqlDialect().sqlToQuery(condition).params;
          const offer = typeof params[0] === "number" ? offerForId(params[0]) : DECEMBER_REPORT_OFFERS.find(row => row.productCode === params[0]);
          return offer ? [{ id: DECEMBER_REPORT_OFFERS.indexOf(offer) + 1, code: offer.productCode, name: offer.name, active: true, requiresPayment: true, fulfillmentType: "analysis" }] : [];
        }
        if (table === coupons) {
          const code = new MySqlDialect().sqlToQuery(condition).params[0];
          return model.couponRows.filter(row => row.code === code);
        }
        if (table === couponProductRules) {
          const id = new MySqlDialect().sqlToQuery(condition).params[0];
          return model.ruleRows.filter(row => row.couponId === id);
        }
        if (table === customers) {
          const key = new MySqlDialect().sqlToQuery(condition).params[0];
          return model.customerRows.has(key as string) ? [model.customerRows.get(key as string)] : [];
        }
        if (table === productPrices) return model.priceRows.filter(row => row.productId === new MySqlDialect().sqlToQuery(condition).params[0]);
        if (table === paymentTransactions) return model.existing;
        if (table === orders) return [model.savedOrder];
        if (table === orderItems) return [{ id: 20 }];
        throw new Error("Unexpected mock select table");
      };
      const q: any = { from: (value: unknown) => { table = value; return q; }, innerJoin: () => q, where: (value: any) => { condition = value; return q; }, limit: async () => results(), then: (resolve: any, reject: any) => Promise.resolve().then(results).then(resolve, reject) };
      return q;
    },
    insert: (table: unknown) => ({ values: (value: any) => {
      model.writes.push({ table, value });
      if (table === customers) return { onDuplicateKeyUpdate: async () => { if (!model.customerRows.has(value.emailHash)) model.customerRows.set(value.emailHash, { id: 7 + model.customerRows.size, ...value }); } };
      if (table === decemberReportCouponGrants) return { onDuplicateKeyUpdate: async () => { const key = grantKey(value); if (!model.grants.has(key)) model.grants.set(key, { ...value }); } };
      model.inserted.push({ table, value });
      if (table === orders) model.savedOrder = { id: ++model.nextOrder, orderNumber: `HC-MOCK-${model.nextOrder}`, ...value };
      if (table === couponRedemptions) model.redemptions.push({ ...value, expiresAt: model.savedOrder.expiresAt, orderStatus: "pending", transactionStatus: "ready" });
      return Promise.resolve([{ insertId: table === orders ? model.savedOrder.id : 20 }]);
    } }),
    update: (table: unknown) => ({ set: (value: any) => ({ where: async () => { model.writes.push({ table, value }); if (table === orders) Object.assign(model.savedOrder, value); } }) }),
  };
}

beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-05T10:00:00+09:00"));
  vi.stubEnv("COMMERCE_EMAIL_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("COMMERCE_EMAIL_HASH_SECRET", "mock-unit-test-hash-secret-at-least-32-bytes");
  vi.stubGlobal("fetch", mocks.fetch.mockImplementation(() => { throw new Error("External network is forbidden in this mock test"); }));
  mocks.link.mockResolvedValue(8);
  model = {
    grants: new Map(), redemptions: [], inserted: [], sql: [], existing: [], savedOrder: null, nextOrder: 10,
    customerRows: new Map([[hashCommerceEmail("owner@example.test"), { id: 7, emailHash: hashCommerceEmail("owner@example.test") }]]), writes: [],
    couponRows: DECEMBER_REPORT_OFFERS.map((offer, i) => ({ id: i + 1, code: offer.couponCode, status: "active", assignedCustomerId: null, discountType: offer.discountType, discountValue: offer.discountValue, minOrderAmountKrw: 0, maxRedemptions: null, maxPerCustomer: 1, startsAt: DECEMBER_REPORT_STARTS_AT, endsAt: DECEMBER_REPORT_ENDS_AT })),
    ruleRows: DECEMBER_REPORT_OFFERS.map((offer, i) => ({ couponId: i + 1, productId: i + 1, code: offer.productCode, active: true })),
    priceRows: DECEMBER_REPORT_OFFERS.map((offer, i) => ({ productId: i + 1, amountKrw: offer.listAmountKrw, regularAmountKrw: offer.listAmountKrw, version: 1 })),
  };
  mocks.getDb.mockResolvedValue({ ...transaction(), transaction: async (fn: any) => {
    const grants = new Map(model.grants), redemptions = model.redemptions.map(row => ({ ...row })), inserted = [...model.inserted];
    try { return await fn(transaction()); } catch (error) { model.grants = grants; model.redemptions = redemptions; model.inserted = inserted; throw error; }
  } });
});
afterEach(() => { expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.confirm).not.toHaveBeenCalled(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
function redemption(extra: Partial<Redemption> = {}): Redemption {
  return { couponId: 1, customerId: 7, userId: 8, state: "reserved", orderStatus: "pending", transactionStatus: "ready", expiresAt: new Date("2026-12-05T10:30:00+09:00"), ...extra };
}

describe("automatic December coupons, mocked DB only", () => {
  it("first quote grants only the selected product and returns the existing final-price quote", async () => {
    expect(await autoDecemberCoupon(autoInput())).toEqual({ state: "applied", quote: { couponId: 1, code: "DEC2026-PERSONAL", discountType: "fixed", discountValue: 19100, discountAmountKrw: 19100, finalAmountKrw: 9900 } });
    expect([...model.grants.values()]).toEqual([{ eventKey: DECEMBER_REPORT_EVENT_KEY, userId: 8, productCode: "personal_deep", couponId: 1 }]);
    expect(model.inserted).toHaveLength(0); expect(mocks.link).not.toHaveBeenCalled();
    expect(model.sql.find(row => row.sql.startsWith("SELECT * FROM coupons WHERE code"))?.sql).toContain("FOR UPDATE");
    expect(model.sql.find(row => row.sql.startsWith("SELECT r.state"))?.sql).toContain("FOR UPDATE");
  });
  it("repeated quotes are idempotent per account/product and independent across accounts", async () => {
    const first = await autoDecemberCoupon(autoInput());
    expect(await autoDecemberCoupon(autoInput())).toEqual(first); expect(model.grants.size).toBe(1);
    await autoDecemberCoupon({ ...autoInput(), userId: 9 }); expect(model.grants.size).toBe(2);
  });
  it.each(DECEMBER_REPORT_OFFERS)("grants and prices only $productCode", async offer => {
    const result = await autoDecemberCoupon(autoInput(offer.productCode));
    expect(result.state).toBe("applied"); expect(result.quote?.code).toBe(offer.couponCode); expect(result.quote?.finalAmountKrw).toBe(offer.finalAmountKrw);
    expect([...model.grants.values()].map(row => row.productCode)).toEqual([offer.productCode]);
  });
  it.each(["telephone_coaching", "unknown", ""])("rejects unsupported product %s without DB access", async productCode => {
    await expect(autoDecemberCoupon(autoInput(productCode))).rejects.toThrow("COUPON_PRODUCT_NOT_ELIGIBLE"); expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each(["2026-11-30T23:59:59.999+09:00", "2027-01-01T00:00:00+09:00"])("returns inactive at %s without grant or DB access", async time => {
    vi.setSystemTime(new Date(time)); expect(await autoDecemberCoupon(autoInput())).toEqual({ state: "inactive", quote: null }); expect(mocks.getDb).not.toHaveBeenCalled();
    expect(await resolveDecemberCheckoutCoupon(transaction(), { ...checkoutInput(), now: new Date() })).toBeUndefined();
  });
  it.each(["2026-12-01T00:00:00+09:00", "2026-12-31T23:59:59.999+09:00"])("applies at inclusive KST boundary %s", async time => {
    vi.setSystemTime(new Date(time)); expect((await autoDecemberCoupon(autoInput())).state).toBe("applied");
  });
  it("does not extend the campaign if a coupon lock wait crosses the exclusive end", async () => {
    vi.setSystemTime(new Date(DECEMBER_REPORT_ENDS_AT.getTime() - 1));
    mocks.getDb.mockResolvedValue({ transaction: async (fn: any) => {
      const tx = transaction(), execute = tx.execute;
      tx.execute = vi.fn(async (query: any) => { const result = await execute(query); vi.setSystemTime(DECEMBER_REPORT_ENDS_AT); return result; });
      return fn(tx);
    } });
    expect(await autoDecemberCoupon(autoInput())).toEqual({ state: "inactive", quote: null }); expect(model.grants.size).toBe(0);
  });
  it("rejects guest auto quote and never lets a guest email authorize an automatic grant", async () => {
    await expect(autoDecemberCoupon({ ...autoInput(), userId: undefined as any })).rejects.toThrow("COUPON_USER_REQUIRED"); expect(mocks.getDb).not.toHaveBeenCalled();
    expect(await resolveDecemberCheckoutCoupon(transaction(), { ...checkoutInput(), userId: undefined, now: new Date() })).toBeUndefined(); expect(model.grants.size).toBe(0);
    await expect(resolveDecemberCheckoutCoupon(transaction(), { ...checkoutInput(), userId: undefined, couponCode: "DEC2026-PERSONAL", now: new Date() })).rejects.toThrow("COUPON_USER_REQUIRED");
  });
  it("requires authenticated account email and rejects mismatched checkout email before issuing", async () => {
    await expect(autoDecemberCoupon({ ...autoInput(), authenticatedEmail: null })).rejects.toThrow("COUPON_AUTH_EMAIL_REQUIRED");
    await expect(resolveDecemberCheckoutCoupon(transaction(), { ...checkoutInput(), email: "another@example.test", now: new Date() })).rejects.toThrow("COUPON_AUTH_EMAIL_REQUIRED"); expect(model.grants.size).toBe(0);
  });
  it.each([
    { state: "consumed" }, { transactionStatus: "approved" }, { transactionStatus: "refunded" }, { orderStatus: "paid" }, { orderStatus: "refunded" },
  ])("returns used/null for completed evidence %j and preserves full-price repurchase", async evidence => {
    model.redemptions.push(redemption(evidence)); expect(await autoDecemberCoupon(autoInput())).toEqual({ state: "used", quote: null });
    expect(await resolveDecemberCheckoutCoupon(transaction(), { ...checkoutInput(), now: new Date() })).toBeUndefined();
    expect(await resolveDecemberCheckoutCoupon(transaction(), { ...checkoutInput(), couponCode: "OTHER", now: new Date() })).toBe("OTHER");
    await expect(resolveDecemberCheckoutCoupon(transaction(), { ...checkoutInput(), couponCode: "DEC2026-PERSONAL", now: new Date() })).rejects.toThrow("COUPON_CUSTOMER_LIMIT_REACHED");
  });
  it.each([{}, { transactionStatus: "processing", expiresAt: new Date("2026-12-04T00:00:00+09:00") }, { transactionStatus: "unknown", expiresAt: new Date("2026-12-04T00:00:00+09:00") }])("returns reserved/null and blocks another discounted order for %j", async evidence => {
    model.redemptions.push(redemption(evidence)); expect(await autoDecemberCoupon(autoInput())).toEqual({ state: "reserved", quote: null });
    await expect(createTossLiveCheckout(checkoutInput())).rejects.toThrow("COUPON_CUSTOMER_LIMIT_REACHED"); expect(model.inserted).toHaveLength(0);
  });
  it("releases only expired ready holds and permits reapplication", async () => {
    model.redemptions.push(redemption({ expiresAt: new Date() })); expect((await autoDecemberCoupon(autoInput())).state).toBe("applied"); expect(model.redemptions[0].state).toBe("released");
  });
  it("other account and other product redemptions do not consume the selected offer", async () => {
    model.redemptions.push(redemption({ userId: 9, state: "consumed" }), redemption({ couponId: 2, state: "consumed" }));
    expect((await autoDecemberCoupon(autoInput())).state).toBe("applied");
  });
  it("rejects coupon stacking without reserving or committing an automatic grant", async () => {
    await expect(createTossLiveCheckout(checkoutInput({ couponCode: "OTHER" }))).rejects.toThrow("COUPON_STACKING_NOT_ALLOWED"); expect(model.inserted).toHaveLength(0); expect(model.grants.size).toBe(0);
  });
  it("rejects wrong-product and unknown December manual codes", async () => {
    await expect(createTossLiveCheckout(checkoutInput({ couponCode: "DEC2026-COUPLE" }))).rejects.toThrow("COUPON_PRODUCT_NOT_ELIGIBLE");
    await expect(createTossLiveCheckout(checkoutInput({ couponCode: "DEC2026-UNKNOWN" }))).rejects.toThrow("COUPON_DECEMBER_NOT_FOUND"); expect(model.grants.size).toBe(0);
  });
  it.each([
    { discountValue: 1 }, { assignedCustomerId: 7 }, { maxPerCustomer: 2 }, { minOrderAmountKrw: 1 }, { maxRedemptions: 100 }, { status: "paused" }, { startsAt: new Date("2026-11-01T00:00:00+09:00") },
  ])("fails closed on conflicting coupon config %j", async changed => {
    Object.assign(model.couponRows[0], changed); await expect(autoDecemberCoupon(autoInput())).rejects.toThrow("COUPON_DECEMBER_CONFIGURATION_INVALID"); expect(model.grants.size).toBe(0);
  });
  it.each(["missingCoupon", "duplicateCoupon", "missingRule", "wrongProduct", "duplicateRule", "inactiveProduct"])("fails closed on %s", async mode => {
    if (mode === "missingCoupon") model.couponRows.shift();
    if (mode === "duplicateCoupon") model.couponRows.push({ ...model.couponRows[0], id: 44 });
    if (mode === "missingRule") model.ruleRows.shift();
    if (mode === "wrongProduct") model.ruleRows[0].code = "couple_love_deep";
    if (mode === "duplicateRule") model.ruleRows.push({ ...model.ruleRows[0] });
    if (mode === "inactiveProduct") model.ruleRows[0].active = false;
    await expect(autoDecemberCoupon(autoInput())).rejects.toThrow("COUPON_DECEMBER_CONFIGURATION_INVALID"); expect(model.grants.size).toBe(0);
  });
  it("never overwrites a conflicting preexisting account grant", async () => {
    const grant = { eventKey: DECEMBER_REPORT_EVENT_KEY, userId: 8, productCode: "personal_deep", couponId: 99 };
    model.grants.set(grantKey(grant), grant); await expect(autoDecemberCoupon(autoInput())).rejects.toThrow("COUPON_DECEMBER_NOT_ISSUED"); expect([...model.grants.values()]).toEqual([grant]);
  });
  it.each(["changedPrice", "changedRegularPrice", "missingPrice", "duplicatePrice"])("rejects %s and rolls back the first grant", async mode => {
    if (mode === "changedPrice") model.priceRows[0].amountKrw = 1;
    if (mode === "changedRegularPrice") model.priceRows[0].regularAmountKrw = 1;
    if (mode === "missingPrice") model.priceRows.shift();
    if (mode === "duplicatePrice") model.priceRows.push({ ...model.priceRows[0] });
    await expect(autoDecemberCoupon(autoInput())).rejects.toThrow("COUPON_DECEMBER_PRICE_CHANGED"); expect(model.grants.size).toBe(0);
  });
  it("checkout without any coupon input independently grants, discounts and reserves, then blocks a second order", async () => {
    const result = await createTossLiveCheckout(checkoutInput()); expect(result.finalAmountKrw).toBe(9900); expect(model.grants.size).toBe(1);
    expect(model.inserted.find(row => row.table === couponRedemptions)?.value).toMatchObject({ couponId: 1, userId: 8, state: "reserved" });
    expect(model.inserted.find(row => row.table === orderItems)?.value).toMatchObject({ finalAmountKrw: 9900, discountAmountKrw: 19100 });
    expect(model.inserted.find(row => row.table === paymentTransactions)?.value).toMatchObject({ status: "ready", provider: "toss_live" });
    const count = model.inserted.length;
    await expect(createTossLiveCheckout(checkoutInput({ idempotencyKey: "mock-december-auto-checkout-0002" }))).rejects.toThrow("COUPON_CUSTOMER_LIMIT_REACHED"); expect(model.inserted).toHaveLength(count);
  });
  it("the final order reloads the server price and rolls back grant/order/reservation on price drift", async () => {
    model.priceRows[0].amountKrw = 1;
    await expect(createTossLiveCheckout(checkoutInput())).rejects.toThrow("COUPON_DECEMBER_PRICE_CHANGED");
    expect(model.grants.size).toBe(0); expect(model.inserted).toHaveLength(0); expect(model.redemptions).toHaveLength(0);
  });
  it("used coupon checkout creates a full-price order without another redemption", async () => {
    model.redemptions.push(redemption({ state: "consumed", transactionStatus: "approved", orderStatus: "paid" }));
    expect((await createTossLiveCheckout(checkoutInput())).finalAmountKrw).toBe(29000); expect(model.inserted.some(row => row.table === couponRedemptions)).toBe(false);
  });
  it("a used offer does not impose event email matching on an existing regular-price repeat path", async () => {
    model.redemptions.push(redemption({ state: "consumed", transactionStatus: "approved", orderStatus: "paid" }));
    expect(await resolveDecemberCheckoutCoupon(transaction(), { ...checkoutInput(), email: "alternate@example.test", now: new Date() })).toBeUndefined();
    expect(model.grants.size).toBe(0);
  });
  it("an already-created idempotent order preserves its original result without any grant lookup", async () => {
    const { hashCommerceEmail } = await import("../server/commerce/crypto");
    model.existing = [{ orderNumber: "HC-PRIOR-ORDER", productCode: "personal_deep", productName: "Original name", listAmountKrw: 29000, discountAmountKrw: 0, finalAmountKrw: 29000, expiresAt: new Date(), orderStatus: "pending", customerEmailHash: hashCommerceEmail("owner@example.test"), userId: 8, provider: "toss_live" }];
    expect((await createTossLiveCheckout(checkoutInput())).finalAmountKrw).toBe(29000); expect(model.sql).toHaveLength(0); expect(model.grants.size).toBe(0); expect(model.inserted).toHaveLength(0);
  });
  it("payment preparation rejects a client amount unequal to the stored discounted order, without Toss", async () => {
    mocks.getDb.mockResolvedValue({ transaction: (fn: any) => fn({ execute: async (query: any) => {
      const text = new MySqlDialect().sqlToQuery(query).sql;
      if (text.startsWith("SELECT c.id")) return [[{ id: 1, code: "DEC2026-PERSONAL" }], []];
      if (text.startsWith("SELECT id FROM coupons")) return [[{ id: 1 }], []];
      if (text.startsWith("SELECT p.id")) return [[{ id: 2, orderId: 3, status: "ready", orderStatus: "pending", state: "reserved", finalAmountKrw: 9900 }], []];
      throw new Error("Unexpected payment mock SQL");
    } }) });
    await expect(prepareDecemberTossApproval("toss_live", { orderNumber: "HC-MOCK", paymentKey: "mock-key", amountKrw: 1 })).rejects.toThrow("ORDER_AMOUNT_MISMATCH");
  });
});

describe("public December guest checkout, mock DB and forbidden external network", () => {
  const guestInput = (extra: any = {}) => checkoutInput({ userId: undefined, authenticatedEmail: undefined, expectedFinalAmountKrw: 9900, ...extra });
  const publicQuote = (extra: any = {}) => decemberCheckoutQuote({ productCode: "personal_deep", ...extra });

  it.each(DECEMBER_REPORT_OFFERS)("returns $productCode instant campaign totals without email, customer reads, or ANY writes", async offer => {
    const response = await decemberCheckoutQuote({ productCode: offer.productCode });
    expect(response).toEqual({ state: "applied", quote: { couponId: DECEMBER_REPORT_OFFERS.indexOf(offer) + 1, code: offer.couponCode, discountType: offer.discountType, discountValue: offer.discountValue, discountAmountKrw: offer.listAmountKrw - offer.finalAmountKrw, finalAmountKrw: offer.finalAmountKrw }, listAmountKrw: offer.listAmountKrw, discountAmountKrw: offer.listAmountKrw - offer.finalAmountKrw, finalAmountKrw: offer.finalAmountKrw });
    expect(model.sql.every(row => row.sql.startsWith("SELECT") && !row.sql.includes("FOR UPDATE"))).toBe(true);
    expect(model.sql.some(row => row.sql.includes("customers") || row.sql.includes("coupon_redemptions"))).toBe(false);
    expect(model.writes).toHaveLength(0); expect(model.grants.size).toBe(0); expect(mocks.link).not.toHaveBeenCalled();
  });
  it.each(["owner@example.test", " OWNER@EXAMPLE.TEST ", "new-guest@example.test"])("quotes normalized valid email %s with no identity/link/grant/reservation write", async email => {
    expect((await publicQuote({ email })).finalAmountKrw).toBe(9900);
    expect(model.writes).toHaveLength(0); expect(model.grants.size).toBe(0); expect(model.customerRows.size).toBe(1); expect(mocks.link).not.toHaveBeenCalled();
  });
  it("normalizes the email before a read-only customer lookup and reveals only a generic used state", async () => {
    model.redemptions.push(redemption({ state: "consumed", userId: 99 }));
    expect(await publicQuote({ email: " OWNER@EXAMPLE.TEST " })).toEqual({ state: "used", quote: null, listAmountKrw: 29000, discountAmountKrw: 0, finalAmountKrw: 29000 });
    expect(model.writes).toHaveLength(0); expect(mocks.link).not.toHaveBeenCalled();
  });
  it.each(["", "bad-email", "a b@example.test", "a@example"])("rejects invalid email %s without writes", async email => {
    await expect(publicQuote({ email })).rejects.toThrow("INVALID_CHECKOUT_EMAIL"); expect(model.writes).toHaveLength(0);
  });
  it.each([
    { state: "consumed" }, { transactionStatus: "approved" }, { orderStatus: "paid" }, { orderStatus: "refunded" }, { transactionStatus: "refunded" },
  ])("enforces account-to-guest email limit from completed evidence %j", async evidence => {
    model.redemptions.push(redemption({ ...evidence, userId: 77 }));
    expect(await publicQuote({ email: "owner@example.test" })).toMatchObject({ state: "used", quote: null, discountAmountKrw: 0, finalAmountKrw: 29000 });
    await expect(createTossLiveCheckout(guestInput())).rejects.toThrow("CHECKOUT_QUOTE_CHANGED");
    expect(model.writes).toHaveLength(0); expect(mocks.link).not.toHaveBeenCalled();
    expect((await createTossLiveCheckout(guestInput({ expectedFinalAmountKrw: 29000 }))).finalAmountKrw).toBe(29000);
    expect(model.inserted.some(row => row.table === couponRedemptions)).toBe(false);
  });
  it.each([
    {}, { transactionStatus: "processing", expiresAt: new Date("2026-12-01T00:00:00+09:00") },
    { transactionStatus: "unknown", expiresAt: new Date("2026-12-01T00:00:00+09:00") },
    { transactionStatus: null as any, orderStatus: null as any, expiresAt: null as any },
  ])("keeps reserved/processing/unknown guest evidence conservative: %j", async evidence => {
    model.redemptions.push(redemption({ ...evidence, userId: null }));
    expect(await publicQuote({ email: "owner@example.test" })).toMatchObject({ state: "reserved", quote: null, discountAmountKrw: 0, finalAmountKrw: 29000 });
    await expect(createTossLiveCheckout(guestInput({ expectedFinalAmountKrw: 29000 }))).rejects.toThrow("COUPON_CUSTOMER_LIMIT_REACHED");
    expect(model.writes).toHaveLength(0);
  });
  it("read-only quote ignores safely expired ready holds without updating them, while final checkout cleans and reserves under coupon lock", async () => {
    model.redemptions.push(redemption({ userId: null, expiresAt: new Date() }));
    expect((await publicQuote({ email: "owner@example.test" })).state).toBe("applied"); expect(model.redemptions[0].state).toBe("reserved"); expect(model.writes).toHaveLength(0);
    expect((await createTossLiveCheckout(guestInput())).finalAmountKrw).toBe(9900);
    expect(model.redemptions.map(row => row.state)).toEqual(["released", "reserved"]);
    expect(model.sql.find(row => row.sql.startsWith("SELECT * FROM coupons"))?.sql).not.toContain("FOR UPDATE");
    const lockIndex = model.sql.findIndex(row => row.sql.startsWith("SELECT * FROM coupons") && row.sql.includes("FOR UPDATE"));
    const cleanupIndex = model.sql.findIndex(row => row.sql.startsWith("UPDATE coupon_redemptions"));
    expect(lockIndex).toBeGreaterThanOrEqual(0); expect(cleanupIndex).toBeGreaterThan(lockIndex);
    const writes = model.writes.length;
    await expect(createTossLiveCheckout(guestInput({ idempotencyKey: "mock-new-second-order-0002" }))).rejects.toThrow("COUPON_CUSTOMER_LIMIT_REACHED");
    expect(model.writes).toHaveLength(writes);
  });
  it.each(DECEMBER_REPORT_OFFERS)("automatically snapshots/reserves $productCode for a guest with no fake user or grant", async offer => {
    mocks.link.mockResolvedValue(null);
    const result = await createTossLiveCheckout(guestInput({ productCode: offer.productCode, expectedFinalAmountKrw: offer.finalAmountKrw }));
    expect(result.finalAmountKrw).toBe(offer.finalAmountKrw);
    expect(model.inserted.find(row => row.table === couponRedemptions)?.value).toMatchObject({ customerId: 7, userId: null, state: "reserved" });
    expect(model.grants.size).toBe(0); expect(model.writes.some(row => row.table === decemberReportCouponGrants)).toBe(false);
    expect(model.inserted.find(row => row.table === orders)?.value).toMatchObject({ userId: null, customerId: 7 });
  });
  it("creates a new customer only on final checkout after successful price verification", async () => {
    mocks.link.mockResolvedValue(null);
    expect((await createTossLiveCheckout(guestInput({ email: "brand-new@example.test" }))).finalAmountKrw).toBe(9900);
    expect(model.customerRows.size).toBe(2); expect(model.inserted.find(row => row.table === couponRedemptions)?.value).toMatchObject({ customerId: 8, userId: null });
    expect(model.grants.size).toBe(0);
  });
  it("guest-to-member same-email cross use and authenticated user limits both survive alternate checkout emails", async () => {
    model.redemptions.push(redemption({ state: "consumed", userId: null }));
    expect(await publicQuote({ email: "owner@example.test", userId: 8 })).toMatchObject({ state: "used", finalAmountKrw: 29000 });
    model.redemptions = [redemption({ customerId: 99, userId: 8, state: "consumed" })];
    expect(await publicQuote({ email: "different@example.test", userId: 8 })).toMatchObject({ state: "used", finalAmountKrw: 29000 });
    await expect(createTossLiveCheckout(checkoutInput({ email: "different@example.test", expectedFinalAmountKrw: 9900 }))).rejects.toThrow("CHECKOUT_QUOTE_CHANGED");
    expect(model.writes).toHaveLength(0);
  });
  it("does not infer an authenticated account identity from the guest email owner", async () => {
    model.customerRows.set(hashCommerceEmail("owner@example.test"), { id: 7, userId: 8 });
    model.redemptions.push(redemption({ customerId: 99, userId: 8, state: "consumed" }));
    expect((await publicQuote({ email: "owner@example.test" })).state).toBe("applied");
    expect(model.writes).toHaveLength(0);
  });
  it("no-email quote remains campaign guidance even with an authenticated used account", async () => {
    model.redemptions.push(redemption({ state: "consumed" }));
    expect((await publicQuote({ userId: 8 })).state).toBe("applied"); expect(model.writes).toHaveLength(0);
  });
  it.each(["2026-11-30T23:59:59.999+09:00", "2027-01-01T00:00:00+09:00"])("returns inactive/full price at KST boundary %s without writes", async time => {
    vi.setSystemTime(new Date(time));
    expect(await publicQuote()).toEqual({ state: "inactive", quote: null, listAmountKrw: 29000, discountAmountKrw: 0, finalAmountKrw: 29000 });
    await expect(createTossLiveCheckout(guestInput())).rejects.toThrow("CHECKOUT_QUOTE_CHANGED"); expect(model.writes).toHaveLength(0);
  });
  it.each(["2026-12-01T00:00:00+09:00", "2026-12-31T23:59:59.999+09:00"])("quotes the inclusive KST active instant %s", async time => {
    vi.setSystemTime(new Date(time)); expect((await publicQuote()).finalAmountKrw).toBe(9900); expect(model.writes).toHaveLength(0);
  });
  it.each(["changedPrice", "changedRegularPrice", "missingPrice", "duplicatePrice"])("fails closed on %s in public quote and final checkout before writes", async mode => {
    if (mode === "changedPrice") model.priceRows[0].amountKrw = 1;
    if (mode === "changedRegularPrice") model.priceRows[0].regularAmountKrw = 1;
    if (mode === "missingPrice") model.priceRows.shift();
    if (mode === "duplicatePrice") model.priceRows.push({ ...model.priceRows[0] });
    await expect(publicQuote()).rejects.toThrow("COUPON_DECEMBER_PRICE_CHANGED");
    await expect(createTossLiveCheckout(guestInput())).rejects.toThrow(mode === "missingPrice" ? "PRODUCT_PRICE_NOT_AVAILABLE" : "COUPON_DECEMBER_PRICE_CHANGED");
    expect(model.writes).toHaveLength(0);
  });
  it.each([0, 1, 29000, -1, 9900.5])("rejects wrong expected final amount %s before ANY new customer/grant/link/order/hold write", async expectedFinalAmountKrw => {
    await expect(createTossLiveCheckout(guestInput({ email: "brand-new@example.test", expectedFinalAmountKrw }))).rejects.toThrow("CHECKOUT_QUOTE_CHANGED");
    expect(model.writes).toHaveLength(0); expect(mocks.link).not.toHaveBeenCalled(); expect(model.customerRows.size).toBe(1);
  });
  it("preserves legacy optional expected amount and an existing idempotent order's immutable amount", async () => {
    model.existing = [{ orderNumber: "HC-IMMUTABLE", productCode: "personal_deep", productName: "Original", listAmountKrw: 29000, discountAmountKrw: 0, finalAmountKrw: 29000, expiresAt: new Date(), orderStatus: "pending", customerEmailHash: hashCommerceEmail("owner@example.test"), userId: null, provider: "toss_live" }];
    expect((await createTossLiveCheckout(guestInput())).finalAmountKrw).toBe(29000); expect(model.writes).toHaveLength(0); expect(model.sql).toHaveLength(0);
    model.existing = []; expect((await createTossLiveCheckout(guestInput({ expectedFinalAmountKrw: undefined }))).finalAmountKrw).toBe(9900);
  });
  it("keeps guest manual coupon preview protected and refuses forged internal customer ID", async () => {
    await expect(previewCoupon({ couponCode: "DEC2026-PERSONAL", productCode: "personal_deep", listAmountKrw: 1, email: "owner@example.test" })).rejects.toThrow("COUPON_USER_REQUIRED");
    await expect(loadCouponQuote(transaction(), { couponCode: "DEC2026-PERSONAL", productId: 1, customerId: 99, listAmountKrw: 1, lock: true, automaticDecember: { email: "owner@example.test" } })).rejects.toThrow("COUPON_CUSTOMER_CONTEXT_REQUIRED");
    expect(model.writes).toHaveLength(0);
  });
  it("blocks stacking with the automatic guest offer without writes", async () => {
    await expect(createTossLiveCheckout(guestInput({ couponCode: "OTHER" }))).rejects.toThrow("COUPON_STACKING_NOT_ALLOWED"); expect(model.writes).toHaveLength(0);
  });
  it.each([
    { discountValue: 1 }, { minOrderAmountKrw: 1 }, { maxRedemptions: 100 }, { maxPerCustomer: 2 }, { assignedCustomerId: 7 }, { status: "paused" },
  ])("public guest quote fails closed on invalid server configuration %j", async changed => {
    Object.assign(model.couponRows[0], changed);
    await expect(publicQuote()).rejects.toThrow("COUPON_DECEMBER_CONFIGURATION_INVALID"); expect(model.writes).toHaveLength(0);
  });
  it.each(["missingCoupon", "duplicateCoupon", "missingRule", "duplicateRule", "wrongProduct", "inactiveProduct"])("public guest quote fails closed on %s", async mode => {
    if (mode === "missingCoupon") model.couponRows.shift();
    if (mode === "duplicateCoupon") model.couponRows.push({ ...model.couponRows[0] });
    if (mode === "missingRule") model.ruleRows.shift();
    if (mode === "duplicateRule") model.ruleRows.push({ ...model.ruleRows[0] });
    if (mode === "wrongProduct") model.ruleRows[0].code = "couple_love_deep";
    if (mode === "inactiveProduct") model.ruleRows[0].active = false;
    await expect(publicQuote()).rejects.toThrow("COUPON_DECEMBER_CONFIGURATION_INVALID"); expect(model.writes).toHaveLength(0);
  });
  it("a coupon lock wait crossing the KST end requotes full price before ANY write", async () => {
    vi.setSystemTime(new Date(DECEMBER_REPORT_ENDS_AT.getTime() - 1));
    mocks.getDb.mockResolvedValue({ transaction: async (fn: any) => {
      const tx = transaction(), execute = tx.execute;
      tx.execute = vi.fn(async (query: any) => {
        const result = await execute(query);
        if (new MySqlDialect().sqlToQuery(query).sql.startsWith("SELECT * FROM coupons")) vi.setSystemTime(DECEMBER_REPORT_ENDS_AT);
        return result;
      });
      return fn(tx);
    } });
    await expect(createTossLiveCheckout(guestInput())).rejects.toThrow("CHECKOUT_QUOTE_CHANGED"); expect(model.writes).toHaveLength(0);
  });
  it("guest reservation enters the same coupon-first processing approval guard without user or grant lookup", async () => {
    mocks.link.mockResolvedValue(null);
    const checkout = await createTossLiveCheckout(guestInput());
    const hold = model.inserted.find(row => row.table === couponRedemptions)!.value;
    expect(hold.userId).toBeNull();
    const queries: string[] = [], changes: any[] = [];
    mocks.getDb.mockResolvedValue({ transaction: async (fn: any) => fn({
      execute: async (query: any) => {
        const { sql: text } = new MySqlDialect().sqlToQuery(query); queries.push(text);
        if (text.startsWith("SELECT c.id")) return [[{ id: hold.couponId, code: "DEC2026-PERSONAL" }], []];
        if (text.startsWith("SELECT id FROM coupons")) return [[{ id: hold.couponId }], []];
        if (text.startsWith("SELECT p.id")) return [[{ id: 20, orderId: hold.orderId, status: "ready", orderStatus: "pending", state: hold.state, finalAmountKrw: checkout.finalAmountKrw, expiresAt: checkout.expiresAt }], []];
        throw new Error(`Unexpected guest approval mock SQL: ${text}`);
      },
      update: (table: any) => ({ set: (values: any) => ({ where: async () => { changes.push({ table, values }); } }) }),
    }) });
    expect(await prepareDecemberTossApproval("toss_live", { orderNumber: checkout.orderNumber, paymentKey: "mock-guest-approved-payment", amountKrw: 9900 })).toBe("confirm");
    expect(queries[1]).toContain("SELECT id FROM coupons"); expect(queries[1]).toContain("FOR UPDATE");
    expect(changes).toEqual([{ table: paymentTransactions, values: { status: "processing", providerPaymentId: "mock-guest-approved-payment" } }]);
    expect(model.grants.size).toBe(0);
  });
});
