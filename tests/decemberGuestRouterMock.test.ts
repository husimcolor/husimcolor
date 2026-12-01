import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ quote: vi.fn(), auto: vi.fn(), claim: vi.fn(), checkoutTest: vi.fn(), checkoutLive: vi.fn(), getDb: vi.fn() }));
vi.mock("../server/db", () => ({ getDb: mocks.getDb }));
vi.mock("../server/commerce/december-report-auto-service", () => ({ decemberCheckoutQuote: mocks.quote, autoDecemberCoupon: mocks.auto }));
vi.mock("../server/commerce/december-report-event-service", async () => ({ ...await vi.importActual("../server/commerce/december-report-event-service"), claimDecemberReportCoupons: mocks.claim }));
vi.mock("../server/commerce/order-service", async () => ({ ...await vi.importActual("../server/commerce/order-service"), createTossTestCheckout: mocks.checkoutTest, createTossLiveCheckout: mocks.checkoutLive }));
import { appRouter } from "../server/routers";
import { createAnalysisDeliveryGrant, verifyAnalysisDeliveryGrant } from "../server/commerce/entitlement-service";

const context = (user: any = null) => ({ user, req: { protocol: "https", headers: {} }, res: { clearCookie: vi.fn() } }) as any;
const member = { id: 8, email: "member@example.test", role: "user", openId: "mock-member" };
const totals = { state: "applied", quote: { couponId: 1, code: "DEC2026-PERSONAL", discountType: "fixed", discountValue: 19100, discountAmountKrw: 19100, finalAmountKrw: 9900 }, listAmountKrw: 29000, discountAmountKrw: 19100, finalAmountKrw: 9900 };
const checkout = { productCode: "personal_deep" as const, email: "guest@example.test", idempotencyKey: "mock-router-guest-checkout-0001" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDb.mockImplementation(() => { throw new Error("DB access forbidden in router mock"); });
  mocks.quote.mockResolvedValue(totals); mocks.checkoutTest.mockResolvedValue({ finalAmountKrw: 9900 }); mocks.checkoutLive.mockResolvedValue({ finalAmountKrw: 9900 });
  vi.stubEnv("COMMERCE_EMAIL_HASH_SECRET", "mock-router-token-secret-at-least-thirty-two-bytes");
});
afterEach(() => { expect(mocks.getDb).not.toHaveBeenCalled(); vi.unstubAllEnvs(); });

describe("December public router boundary (fully mocked)", () => {
  it("allows no-email and valid-email guest mutation without any account", async () => {
    const caller = appRouter.createCaller(context());
    expect(await caller.commerce.checkout.decemberQuote({ productCode: "personal_deep" })).toEqual(totals);
    expect(mocks.quote).toHaveBeenLastCalledWith({ productCode: "personal_deep", userId: undefined });
    await caller.commerce.checkout.decemberQuote({ productCode: "personal_deep", email: " GUEST@example.test " });
    expect(mocks.quote).toHaveBeenLastCalledWith({ productCode: "personal_deep", email: "GUEST@example.test", userId: undefined });
  });
  it.each(["", "not-email", "two words@example.test"])("rejects invalid supplied email %s before invoking the service", async email => {
    await expect(appRouter.createCaller(context()).commerce.checkout.decemberQuote({ productCode: "personal_deep", email })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.quote).not.toHaveBeenCalled();
  });
  it("strips forged customerId/userId and uses only authenticated ctx user", async () => {
    await appRouter.createCaller(context(member)).commerce.checkout.decemberQuote({ productCode: "personal_deep", email: "guest@example.test", customerId: 99, userId: 99 } as any);
    expect(mocks.quote).toHaveBeenLastCalledWith({ productCode: "personal_deep", email: "guest@example.test", userId: 8 });
    await appRouter.createCaller(context()).commerce.checkout.decemberQuote({ productCode: "personal_deep", userId: 99 } as any);
    expect(mocks.quote).toHaveBeenLastCalledWith({ productCode: "personal_deep", userId: undefined });
  });
  it.each(["createTossTest", "createTossLive"] as const)("passes optional expected amount through %s, with identity only from ctx", async method => {
    const fn = method === "createTossTest" ? mocks.checkoutTest : mocks.checkoutLive;
    await appRouter.createCaller(context()).commerce.checkout[method]({ ...checkout, expectedFinalAmountKrw: 9900, userId: 99, customerId: 99 } as any);
    expect(fn).toHaveBeenLastCalledWith({ ...checkout, channel: "app", expectedFinalAmountKrw: 9900, userId: undefined, authenticatedEmail: undefined });
    await appRouter.createCaller(context(member)).commerce.checkout[method](checkout);
    expect(fn).toHaveBeenLastCalledWith({ ...checkout, channel: "app", userId: 8, authenticatedEmail: "member@example.test" });
    fn.mockClear();
    await expect(appRouter.createCaller(context()).commerce.checkout[method]({ ...checkout, expectedFinalAmountKrw: -1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fn).not.toHaveBeenCalled();
  });
  it("preserves auth-only legacy auto/claim/member/private-document endpoints", async () => {
    const caller = appRouter.createCaller(context());
    await expect(caller.commerce.coupons.autoDecember({ productCode: "personal_deep" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.commerce.coupons.claimDecember()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.commerce.account.memberDashboard()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.commerce.account.downloadPrivateDocument({ documentId: 1 })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.auto).not.toHaveBeenCalled(); expect(mocks.claim).not.toHaveBeenCalled();
  });
  it("preserves a guest delivery token's single run/product scope and expiry", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-01T10:00:00+09:00"));
      const grant = createAnalysisDeliveryGrant({ analysisRunId: 91, customerId: 7, productCode: "personal_deep", accessMode: "guest" });
      expect(verifyAnalysisDeliveryGrant({ accessToken: grant.accessToken, analysisRunId: 91, productCode: "personal_deep" }).customerId).toBe(7);
      expect(() => verifyAnalysisDeliveryGrant({ accessToken: grant.accessToken, analysisRunId: 92, productCode: "personal_deep" })).toThrow();
      expect(() => verifyAnalysisDeliveryGrant({ accessToken: grant.accessToken, analysisRunId: 91, productCode: "couple_love_deep" })).toThrow();
      expect(() => verifyAnalysisDeliveryGrant({ accessToken: `${grant.accessToken}tamper`, analysisRunId: 91, productCode: "personal_deep" })).toThrow();
      vi.setSystemTime(new Date("2027-12-01T10:00:00+09:00"));
      expect(() => verifyAnalysisDeliveryGrant({ accessToken: grant.accessToken, analysisRunId: 91, productCode: "personal_deep" })).toThrow();
    } finally { vi.useRealTimers(); }
  });
});
