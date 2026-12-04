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

import { completeTossLivePayment } from "../server/commerce/order-service";
import { createDecemberEventClock } from "../shared/december-event-clock";
import { createEntitlementStartGrant, consumeEntitlementForAnalysisStart } from "../server/commerce/entitlement-service";
import { entitlements, analysisRuns } from "../drizzle/schema";
import { isDecemberReportEventActive } from "../shared/december-report-event";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
const E = DECEMBER_REPORT_ENDS_AT.getTime();
const boundaries = [-1, 0, 1];
const matrix = DECEMBER_REPORT_OFFERS.flatMap(offer => boundaries.map(delta => ({ offer, delta })));

describe("E-1ms/E/E+1ms 서버 정책 (메모리 mock)", () => {
  it.each(matrix)("$offer.productCode delta=$delta public quote", async ({ offer, delta }) => {
    vi.setSystemTime(E + delta);
    const result = await decemberCheckoutQuote({ productCode: offer.productCode, email: "owner@example.test" });
    expect(isDecemberReportEventActive()).toBe(delta < 0);
    expect(result).toMatchObject({ state: delta < 0 ? "applied" : "inactive", finalAmountKrw: delta < 0 ? offer.finalAmountKrw : offer.listAmountKrw });
    expect(model.writes).toHaveLength(0);
  });
  it.each(matrix)("$offer.productCode delta=$delta 새 주문 가격/만료 스냅샷", async ({ offer, delta }) => {
    vi.setSystemTime(E + delta); mocks.link.mockResolvedValue(null);
    const amount = delta < 0 ? offer.finalAmountKrw : offer.listAmountKrw;
    const result = await createTossLiveCheckout(checkoutInput({ productCode: offer.productCode, userId: undefined, authenticatedEmail: undefined, expectedFinalAmountKrw: amount }));
    expect(result.finalAmountKrw).toBe(amount);
    expect(result.expiresAt.getTime()).toBe(delta < 0 ? E : E + delta + 30 * 60_000);
    expect(model.inserted.filter(row => row.table === couponRedemptions)).toHaveLength(delta < 0 ? 1 : 0);
    expect(model.grants.size).toBe(0);
  });
  it.each(matrix.filter(row => row.delta >= 0))("$offer.productCode delta=$delta stale 할인은 쓰기 전 차단", async ({ offer, delta }) => {
    vi.setSystemTime(E + delta);
    await expect(createTossLiveCheckout(checkoutInput({ productCode: offer.productCode, expectedFinalAmountKrw: offer.finalAmountKrw }))).rejects.toThrow("CHECKOUT_QUOTE_CHANGED");
    expect(model.writes).toHaveLength(0);
  });
  it.each(boundaries)("delta=%s 기생성 할인 주문은 재가격하지 않는다", async delta => {
    vi.setSystemTime(E + delta);
    model.existing = [{ orderNumber: "HC-PRIOR", productCode: "personal_deep", productName: "Original", listAmountKrw: 29000, discountAmountKrw: 19100, finalAmountKrw: 9900, expiresAt: new Date(E), orderStatus: "pending", customerEmailHash: hashCommerceEmail("owner@example.test"), userId: 8, provider: "toss_live" }];
    const result = await createTossLiveCheckout(checkoutInput());
    expect(result.finalAmountKrw).toBe(9900); expect(result.expiresAt.getTime()).toBe(E);
    expect(model.writes).toHaveLength(0); expect(model.sql).toHaveLength(0);
  });
  it.each(["toss_pg", "toss_live"] as const)("%s ready/processing 승인 경계", async provider => {
    for (const delta of boundaries) {
      vi.setSystemTime(E + delta);
      for (const state of ["ready", "processing"] as const) {
        const changes: any[] = []; let committed = false;
        mocks.getDb.mockResolvedValue({ transaction: async (fn: any) => {
          const result = await fn({
            execute: async (query: any) => {
              const text = new MySqlDialect().sqlToQuery(query).sql;
              if (text.startsWith("SELECT c.id")) return [[{ id: 1, code: "DEC2026-PERSONAL" }], []];
              if (text.startsWith("SELECT id FROM coupons")) return [[{ id: 1 }], []];
              if (text.startsWith("SELECT p.id")) return [[{ id: 2, orderId: 3, status: state, orderStatus: "pending", providerPaymentId: state === "processing" ? "unit-key" : null, state: "reserved", finalAmountKrw: 9900, expiresAt: new Date(E + 60_000) }], []];
              throw new Error("Unexpected mock approval SQL");
            }, update: (table: any) => ({ set: (value: any) => ({ where: async () => { changes.push({ table, value }); } }) }),
          }); committed = true; return result;
        } });
        const promise = prepareDecemberTossApproval(provider, { orderNumber: "HC-UNIT", paymentKey: "unit-key", amountKrw: 9900 });
        if (state === "processing") { expect(await promise).toBe("recover"); expect(changes).toHaveLength(0); }
        else if (delta < 0) expect(await promise).toBe("confirm");
        else { await expect(promise).rejects.toThrow("TOSS_ORDER_EXPIRED"); expect(changes.map(row => row.value.status ?? row.value.state)).toEqual(["expired", "released"]); }
        expect(committed).toBe(true);
      }
    }
  });
  it.each(boundaries)("delta=%s 기승인 paid는 Toss 재호출 없이 기존 권한 반환", async delta => {
    vi.setSystemTime(E + delta);
    const row = { transactionStatus: "approved", savedPaymentId: "unit-key", orderId: 3, orderNumber: "HC-PAID", finalAmountKrw: 9900, orderItemId: 4 };
    mocks.getDb.mockResolvedValue({ select: (fields: any) => {
      const q: any = { from: () => q, innerJoin: () => q, where: () => q, limit: async () => "transactionStatus" in fields ? [row] : [{ id: 5 }] }; return q;
    } });
    expect(await completeTossLivePayment({ orderNumber: "HC-PAID", paymentKey: "unit-key", amountKrw: 9900 })).toMatchObject({ status: "paid", entitlementId: 5, alreadyProcessed: true, startGrant: null });
  });
  it.each(boundaries)("delta=%s paid grant는 행사 종료와 무관한 분석 시작", async delta => {
    vi.setSystemTime(E - 60_000);
    const grant = createEntitlementStartGrant({ entitlementId: 5, customerId: 7, productCode: "personal_deep" });
    const writes: any[] = [];
    mocks.getDb.mockResolvedValue({ transaction: async (fn: any) => fn({
      select: () => { const q: any = { from: () => q, innerJoin: () => q, leftJoin: () => q, where: () => q, limit: async () => [{ entitlementId: 5, status: "active", usedCount: 0, usageLimit: 1, validUntil: null, customerId: 7, userId: null, productId: 1, orderId: 3, productCode: "personal_deep" }] }; return q; },
      update: (table: any) => ({ set: (value: any) => ({ where: async () => { writes.push({ table, value }); return [{ affectedRows: 1 }]; } }) }),
      insert: (table: any) => ({ values: async (value: any) => { writes.push({ table, value }); return [{ insertId: 6 }]; } }),
    }) });
    vi.setSystemTime(E + delta);
    expect(await consumeEntitlementForAnalysisStart({ accessToken: grant.accessToken, productCode: "personal_deep" })).toMatchObject({ status: "consumed", analysisRunId: 6 });
    expect(writes.map(row => row.table)).toEqual([entitlements, analysisRuns]);
  });
});

function clockHarness(initial: any) {
  let status = initial, now = 100, stateIndex = 0;
  const state: any[] = [], effects: any[] = [], timers = new Map<number, () => void>(), listeners: Record<string, Function> = {};
  let nextTimer = 0;
  const refetch = vi.fn().mockRejectedValue(new Error("offline"));
  const module = { exports: {} as any };
  const source = readFileSync(`${process.cwd()}/hooks/use-december-event-clock.ts`, "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const react = {
    useState: (value: any) => { const i = stateIndex++; if (!(i in state)) state[i] = value; return [state[i], (next: any) => { state[i] = typeof next === "function" ? next(state[i]) : next; }]; },
    useRef: (value: any) => { const i = stateIndex++; state[i] ??= { current: value }; return state[i]; },
    useEffect: (fn: any, deps: any[]) => { const i = stateIndex++; const previous = effects[i]; if (!previous || deps.some((dep, k) => !Object.is(dep, previous.deps[k]))) { previous?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; } },
  };
  runInNewContext(output, { module, exports: module.exports, Date, Number, Set, Promise, performance: { now: () => now },
    setTimeout: (fn: () => void) => { timers.set(++nextTimer, fn); return nextTimer; }, clearTimeout: (id: number) => timers.delete(id),
    window: { addEventListener: (name: string, fn: Function) => { listeners[name] = fn; }, removeEventListener: (name: string) => delete listeners[name] },
    require: (name: string) => {
      if (name === "react") return react;
      if (name === "react-native") return { AppState: { addEventListener: (_: string, fn: Function) => { listeners.resume = fn; return { remove: () => delete listeners.resume }; } } };
      if (name === "../shared/december-event-clock") return { createDecemberEventClock };
      throw new Error(`Unexpected hook import ${name}`);
    },
  });
  const render = () => { stateIndex = 0; return module.exports.useDecemberEventClock(status, refetch); };
  return { render, advance: (elapsed: number) => { now += elapsed; }, flush: () => { const jobs = [...timers.values()]; timers.clear(); jobs.forEach(fn => fn()); }, status: (value: any) => { status = value; }, wake: () => listeners.resume?.("active"), focus: () => listeners.focus?.(), refetch, dispose: () => effects.forEach(value => value?.cleanup?.()) };
}
const statusAt = (serverNow: number, active = true) => ({ active, serverNow: new Date(serverNow), startsAt: DECEMBER_REPORT_STARTS_AT, endsAt: DECEMBER_REPORT_ENDS_AT });

describe("서버 anchor + monotonic UI (browser/API 없음)", () => {
  it.each(boundaries)("delta=%s 배너 active 경계", delta => {
    const ui = clockHarness(statusAt(E + delta)); expect(ui.render().active).toBe(delta < 0); ui.dispose();
  });
  it("오프라인 E 즉시 만료와 낡은 active 응답 부활 방지", async () => {
    const ui = clockHarness(statusAt(E - 1)); expect(ui.render().active).toBe(true);
    ui.advance(1); ui.flush(); expect(ui.render().active).toBe(false);
    await Promise.resolve(); await Promise.resolve(); expect(ui.refetch).toHaveBeenCalled();
    ui.status(statusAt(E - 1)); expect(ui.render().active).toBe(false);
    ui.status(statusAt(E - 2)); expect(ui.render().active).toBe(false); ui.dispose();
  });
  it("기기 wall clock 과거/미래 변경이 만료에 무관", () => {
    const ui = clockHarness(statusAt(E - 2)); expect(ui.render().active).toBe(true);
    vi.setSystemTime(new Date("2000-01-01T00:00Z")); ui.advance(1); expect(ui.render().active).toBe(true);
    vi.setSystemTime(new Date("2099-01-01T00:00Z")); ui.advance(1); expect(ui.render().active).toBe(false); ui.dispose();
  });
  it("타이머 지연 중 클릭의 isActive E 차단", () => {
    const ui = clockHarness(statusAt(E - 1)); const view = ui.render(); ui.advance(1); expect(view.isActive()).toBe(false); ui.dispose();
  });
  it("monotonic 정지한 sleep 복귀는 새 응답까지 fail closed", async () => {
    const ui = clockHarness(statusAt(E - 60_000)); expect(ui.render().active).toBe(true);
    ui.wake(); expect(ui.render().active).toBe(false); await Promise.resolve(); await Promise.resolve();
    ui.status(statusAt(E - 60_000)); expect(ui.render().active).toBe(false);
    ui.status(statusAt(E)); expect(ui.render().active).toBe(false); ui.dispose();
  });
  it("행사 중 focus는 더 새로운 serverNow로만 재활성", () => {
    const ui = clockHarness(statusAt(E - 60_000)); expect(ui.render().active).toBe(true);
    ui.focus(); expect(ui.render().active).toBe(false);
    ui.status(statusAt(E - 59_999)); expect(ui.render().active).toBe(true); ui.dispose();
  });
  it("누락/잘못된 anchor는 fail closed", () => {
    for (const status of [undefined, { ...statusAt(E - 1), serverNow: undefined }, { ...statusAt(E - 1), startsAt: new Date(E + 1) }]) {
      const ui = clockHarness(status); expect(ui.render().active).toBe(false); ui.dispose();
    }
  });
});

describe("anchor 캐시 안전성", () => {
  it("재렌더/새 객체의 같은 serverNow는 남은 기간을 다시 늘리지 않는다", () => {
    const ui = clockHarness(statusAt(E - 2)); expect(ui.render().active).toBe(true);
    ui.advance(1); ui.status(statusAt(E - 2)); expect(ui.render().active).toBe(true);
    ui.advance(1); expect(ui.render().active).toBe(false); ui.dispose();
  });
  it("유효 응답 뒤 잘못된 기간 응답은 이전 clock으로 할인하지 않는다", () => {
    const ui = clockHarness(statusAt(E - 2)); expect(ui.render().active).toBe(true);
    ui.status({ ...statusAt(E - 1), startsAt: new Date(E + 1) }); expect(ui.render().active).toBe(false); ui.dispose();
  });
  it("명시적 server inactive는 과거 active cache보다 우선한다", () => {
    const ui = clockHarness(statusAt(E - 2)); expect(ui.render().active).toBe(true);
    ui.status(statusAt(E - 2, false)); expect(ui.render().active).toBe(false); ui.dispose();
  });
});
