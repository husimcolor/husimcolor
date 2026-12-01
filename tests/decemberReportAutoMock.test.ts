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
import { autoDecemberCoupon } from "../server/commerce/december-report-auto-service";
import { resolveDecemberCheckoutCoupon, prepareDecemberTossApproval } from "../server/commerce/december-report-event-service";
import { createTossLiveCheckout } from "../server/commerce/order-service";

type Redemption = { couponId: number; userId: number; state: string; expiresAt: Date; orderStatus: string; transactionStatus: string };
let model: {
  grants: Map<string, any>; couponRows: any[]; ruleRows: any[]; redemptions: Redemption[];
  priceRows: any[]; inserted: Array<{ table: unknown; value: any }>; sql: Array<{ sql: string; params: unknown[] }>;
  existing: any[]; savedOrder: any; nextOrder: number;
};
const auth = { userId: 8, authenticatedEmail: "OWNER@example.test" };
const autoInput = (productCode = "personal_deep") => ({ productCode, ...auth });
const checkoutInput = (extra: any = {}) => ({ productCode: "personal_deep" as const, email: "owner@example.test", idempotencyKey: "mock-december-auto-checkout-0001", ...auth, ...extra });
const grantKey = (value: any) => `${value.eventKey}:${value.userId}:${value.productCode}`;
const offerForId = (id: number) => DECEMBER_REPORT_OFFERS[id - 1];
function matchingRedemptions(couponId: number, userId: number) { return model.redemptions.filter(row => row.couponId === couponId && row.userId === userId); }
function transaction() {
  return {
    execute: vi.fn(async (query: any) => {
      const compiled = new MySqlDialect().sqlToQuery(query);
      const { sql: text, params: args } = compiled;
      model.sql.push(compiled);
      if (text.startsWith("SELECT * FROM coupons WHERE code")) return [model.couponRows.filter(row => row.code === args[0]), []];
      if (text.startsWith("SELECT * FROM coupons WHERE id")) return [model.couponRows.filter(row => row.id === args[0]), []];
      if (text.startsWith("SELECT r.productId")) return [model.ruleRows.filter(row => row.couponId === args[0]), []];
      if (text.startsWith("SELECT id FROM december_report_coupon_grants")) {
        const grant = model.grants.get(`${args[0]}:${args[1]}:${args[2]}`);
        return [grant?.couponId === args[3] ? [{ id: 1 }] : [], []];
      }
      if (text.startsWith("UPDATE coupon_redemptions r")) {
        const [now, couponId, userId] = args as [Date, number, number];
        for (const row of matchingRedemptions(couponId, userId)) {
          if (row.state === "reserved" && ["pending", "expired", "failed", "cancelled"].includes(row.orderStatus) && ["ready", "failed", "cancelled"].includes(row.transactionStatus) && row.expiresAt <= now) row.state = "released";
        }
        return [[], []];
      }
      if (text.startsWith("SELECT r.state")) return [matchingRedemptions(args[0] as number, args[1] as number), []];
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
        if (table === customers) return [{ id: 7 }];
        if (table === productPrices) return model.priceRows;
        if (table === paymentTransactions) return model.existing;
        if (table === orders) return [model.savedOrder];
        if (table === orderItems) return [{ id: 20 }];
        throw new Error("Unexpected mock select table");
      };
      const q: any = { from: (value: unknown) => { table = value; return q; }, innerJoin: () => q, where: (value: any) => { condition = value; return q; }, limit: async () => results(), then: (resolve: any, reject: any) => Promise.resolve().then(results).then(resolve, reject) };
      return q;
    },
    insert: (table: unknown) => ({ values: (value: any) => {
      if (table === decemberReportCouponGrants) return { onDuplicateKeyUpdate: async () => { const key = grantKey(value); if (!model.grants.has(key)) model.grants.set(key, { ...value }); } };
      model.inserted.push({ table, value });
      if (table === orders) model.savedOrder = { id: ++model.nextOrder, orderNumber: `HC-MOCK-${model.nextOrder}`, ...value };
      if (table === couponRedemptions) model.redemptions.push({ ...value, expiresAt: model.savedOrder.expiresAt, orderStatus: "pending", transactionStatus: "ready" });
      return Promise.resolve([{ insertId: table === orders ? model.savedOrder.id : 20 }]);
    } }),
    update: (table: unknown) => ({ set: (value: any) => ({ where: async () => { if (table === orders) Object.assign(model.savedOrder, value); } }) }),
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
    couponRows: DECEMBER_REPORT_OFFERS.map((offer, i) => ({ id: i + 1, code: offer.couponCode, status: "active", assignedCustomerId: null, discountType: offer.discountType, discountValue: offer.discountValue, minOrderAmountKrw: 0, maxRedemptions: null, maxPerCustomer: 1, startsAt: DECEMBER_REPORT_STARTS_AT, endsAt: DECEMBER_REPORT_ENDS_AT })),
    ruleRows: DECEMBER_REPORT_OFFERS.map((offer, i) => ({ couponId: i + 1, productId: i + 1, code: offer.productCode, active: true })),
    priceRows: DECEMBER_REPORT_OFFERS.map((offer, i) => ({ productId: i + 1, amountKrw: offer.listAmountKrw, regularAmountKrw: offer.listAmountKrw, version: 1 })),
  };
  mocks.getDb.mockResolvedValue({ transaction: async (fn: any) => {
    const grants = new Map(model.grants), redemptions = model.redemptions.map(row => ({ ...row })), inserted = [...model.inserted];
    try { return await fn(transaction()); } catch (error) { model.grants = grants; model.redemptions = redemptions; model.inserted = inserted; throw error; }
  } });
});
afterEach(() => { expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.confirm).not.toHaveBeenCalled(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
function redemption(extra: Partial<Redemption> = {}): Redemption {
  return { couponId: 1, userId: 8, state: "reserved", orderStatus: "pending", transactionStatus: "ready", expiresAt: new Date("2026-12-05T10:30:00+09:00"), ...extra };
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
