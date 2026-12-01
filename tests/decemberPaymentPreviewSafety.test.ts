import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  decryptCommerceEmail: vi.fn(),
  decryptCommerceValue: vi.fn(),
  storageGetBuffer: vi.fn(),
  markDelivered: vi.fn(),
}));
vi.mock("../server/db", () => ({ getDb: mocks.getDb }));
vi.mock("../server/storage", () => ({ storageGetBuffer: mocks.storageGetBuffer }));
vi.mock("../server/commerce/crypto", () => ({
  decryptCommerceEmail: mocks.decryptCommerceEmail,
  decryptCommerceValue: mocks.decryptCommerceValue,
  hashCommerceEmail: vi.fn(),
}));
vi.mock("../server/commerce/relationship-session-completion", () => ({
  markRelationshipSessionEmailDelivered: mocks.markDelivered,
}));

import {
  DecemberPaymentPreviewEmailDisabledError,
  isDecemberPaymentPreview,
} from "../server/commerce/december-payment-preview";
import { sendResendEmail, sendResendPdfEmail } from "../server/commerce/resend-provider";
import {
  deliverPrivatePdfOutboxItem,
  deliverAccountLinkOutboxItem,
  deliverSupportNotificationOutboxItem,
  deliverTelephoneCoachingConfirmationOutboxItem,
  retryAdminDeliveryOutboxItem,
  retryFailedPrivatePdfOutboxItem,
  processDueEmailOutbox,
  processDuePrivatePdfOutbox,
  processApprovedPreviewOutboxForUser,
} from "../server/commerce/email-outbox-service";
import {
  confirmTossLivePayment,
  getTossLiveClientConfig,
  isTossLivePaymentEnabled,
} from "../server/commerce/toss-live-provider";

const email = { to: "test@example.invalid", subject: "test", html: "test", idempotencyKey: "test-only" };
const deliveries = [
  deliverPrivatePdfOutboxItem,
  deliverAccountLinkOutboxItem,
  deliverSupportNotificationOutboxItem,
  deliverTelephoneCoachingConfirmationOutboxItem,
];
let fetchStub: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("HUSIM_DECEMBER_PAYMENT_PREVIEW", undefined);
  vi.stubEnv("PREVIEW_OUTBOX_MANUAL_VERIFICATION_ENABLED", undefined);
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("COMMERCE_PUBLIC_PAID_ANALYSIS_ENABLED", "true");
  vi.stubEnv("COMMERCE_LIVE_PAYMENT_ENABLED", "true");
  // Synthetic test fixtures only; no deployment credentials are read.
  vi.stubEnv("TOSS_LIVE_CLIENT_KEY", "live_ck_unit_test_only");
  vi.stubEnv("TOSS_LIVE_SECRET_KEY", "live_sk_unit_test_only");
  vi.stubEnv("RESEND_API_KEY", "re_unit_test_only");
  vi.stubEnv("RESEND_FROM_EMAIL", "result@husimcolor.com");
  fetchStub = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: "mock-message" }) });
  vi.stubGlobal("fetch", fetchStub);
  mocks.getDb.mockResolvedValue(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("December payment preview fail-closed safety", () => {
  it.each([undefined, "invalid-runtime", "preview", "production"])(
    "blocks provider before credential reads/fetch regardless of VERCEL_ENV=%s",
    async (runtime) => {
      vi.stubEnv("HUSIM_DECEMBER_PAYMENT_PREVIEW", "1");
      vi.stubEnv("VERCEL_ENV", runtime);
      const originalEnv = process.env;
      const credentialRead = vi.fn();
      process.env = new Proxy(originalEnv, {
        get(target, key) {
          if (key === "RESEND_API_KEY" || key === "RESEND_FROM_EMAIL") {
            credentialRead(key);
            throw new Error("UNEXPECTED_CREDENTIAL_READ");
          }
          return Reflect.get(target, key);
        },
      });
      try {
        await expect(sendResendEmail(email)).rejects.toBeInstanceOf(DecemberPaymentPreviewEmailDisabledError);
        await expect(sendResendPdfEmail({ ...email, filename: "test.pdf", pdf: Buffer.from("test") }))
          .rejects.toMatchObject({ code: "HUSIM_DECEMBER_PAYMENT_PREVIEW_EMAIL_DISABLED" });
        expect(credentialRead).not.toHaveBeenCalled();
        expect(fetchStub).not.toHaveBeenCalled();
      } finally {
        process.env = originalEnv;
      }
    },
  );

  it.each([undefined, "invalid-runtime", "preview", "production"])(
    "skips all outbox entry points without DB/claim/attempt/status/decryption at VERCEL_ENV=%s",
    async (runtime) => {
      vi.stubEnv("HUSIM_DECEMBER_PAYMENT_PREVIEW", "1");
      vi.stubEnv("VERCEL_ENV", runtime);
      const db = { update: vi.fn(), select: vi.fn() };
      mocks.getDb.mockResolvedValue(db);
      for (const deliver of [...deliveries, retryAdminDeliveryOutboxItem]) {
        expect(await deliver(17)).toEqual({ status: "not_claimed" });
      }
      expect(await retryFailedPrivatePdfOutboxItem(17)).toBeUndefined();
      expect(await processDueEmailOutbox()).toEqual({ sent: 0, retryScheduled: 0, skipped: 0 });
      expect(await processDuePrivatePdfOutbox()).toEqual({ sent: 0, retryScheduled: 0, skipped: 0 });
      expect(await processApprovedPreviewOutboxForUser(1))
        .toEqual({ sent: 0, retryScheduled: 0, skipped: 0, selected: [] });
      expect(mocks.getDb).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
      expect(db.select).not.toHaveBeenCalled();
      expect(mocks.decryptCommerceEmail).not.toHaveBeenCalled();
      expect(mocks.decryptCommerceValue).not.toHaveBeenCalled();
      expect(mocks.storageGetBuffer).not.toHaveBeenCalled();
      expect(mocks.markDelivered).not.toHaveBeenCalled();
      expect(fetchStub).not.toHaveBeenCalled();
    },
  );

  it("overrides fully enabled production live gates and blocks confirmation before fetch", async () => {
    expect(isTossLivePaymentEnabled()).toBe(true);
    vi.stubEnv("HUSIM_DECEMBER_PAYMENT_PREVIEW", "1");
    expect(isTossLivePaymentEnabled()).toBe(false);
    expect(() => getTossLiveClientConfig()).toThrow("TOSS_LIVE_PAYMENT_DISABLED");
    await expect(confirmTossLivePayment({ paymentKey: "test", orderNumber: "test", amountKrw: 1 }, fetchStub))
      .rejects.toThrow("TOSS_LIVE_PAYMENT_DISABLED");
    expect(fetchStub).not.toHaveBeenCalled();
  });
});

describe("unset switch preserves existing behavior (all dependencies stubbed)", () => {
  it.each([undefined, "0", "true"])("does not activate for %s", (value) => {
    vi.stubEnv("HUSIM_DECEMBER_PAYMENT_PREVIEW", value);
    expect(isDecemberPaymentPreview()).toBe(false);
    expect(isTossLivePaymentEnabled()).toBe(true);
  });

  it("keeps direct email/PDF provider success and attachment behavior", async () => {
    expect(await sendResendEmail(email)).toEqual({ providerMessageId: "mock-message" });
    expect(await sendResendPdfEmail({ ...email, filename: "test.pdf", pdf: Buffer.from("pdf") }))
      .toEqual({ providerMessageId: "mock-message" });
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchStub.mock.calls[1][1].body).attachments)
      .toEqual([{ filename: "test.pdf", content: Buffer.from("pdf").toString("base64") }]);
  });

  it("keeps provider errors instead of fabricating sent", async () => {
    fetchStub.mockResolvedValue({ ok: false, status: 503 });
    await expect(sendResendEmail(email)).rejects.toThrow("RESEND_EMAIL_SEND_FAILED_503");
  });

  it.each(deliveries)("retains the existing DB entry path, delivery case %#", async (deliver) => {
    await expect(deliver(17)).rejects.toThrow("DATABASE_NOT_AVAILABLE");
    expect(mocks.getDb).toHaveBeenCalledOnce();
  });

  it("keeps successful PDF claim, attempt increment, sent rewrite and completion", async () => {
    const whereUpdate = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
    const set = vi.fn().mockReturnValue({ where: whereUpdate });
    const query: any = {};
    for (const name of ["from", "innerJoin", "where"]) query[name] = vi.fn().mockReturnValue(query);
    query.limit = vi.fn().mockResolvedValue([{
      id: 17, attemptCount: 1, toEmailEncrypted: "mock-ciphertext", storageKey: "mock-key",
      retentionExpiresAt: new Date(Date.now() + 60_000), productCode: "personal_deep",
    }]);
    mocks.getDb.mockResolvedValue({ update: vi.fn().mockReturnValue({ set }), select: vi.fn().mockReturnValue(query) });
    mocks.decryptCommerceEmail.mockReturnValue(email.to);
    mocks.storageGetBuffer.mockResolvedValue(Buffer.from("mock-pdf"));
    expect(await deliverPrivatePdfOutboxItem(17)).toEqual({ status: "sent", attemptCount: 1 });
    expect(set.mock.calls[0][0]).toMatchObject({ status: "sending", attemptCount: expect.anything() });
    expect(set.mock.calls[1][0]).toMatchObject({ status: "sent", providerMessageId: "mock-message", sentAt: expect.any(Date) });
    expect(mocks.markDelivered).toHaveBeenCalledWith(17);
    expect(fetchStub).toHaveBeenCalledOnce();
  });

  it("keeps legacy void retry reset with the switch unset", async () => {
    const where = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
    const set = vi.fn().mockReturnValue({ where });
    mocks.getDb.mockResolvedValue({ update: vi.fn().mockReturnValue({ set }) });
    expect(await retryFailedPrivatePdfOutboxItem(17)).toBeUndefined();
    expect(set).toHaveBeenCalledWith({ status: "queued", nextAttemptAt: expect.any(Date), lastErrorCode: null });
  });
});
