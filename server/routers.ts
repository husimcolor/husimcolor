import { z } from "zod";
import { timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { COOKIE_NAME } from "../shared/const.js";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import {
  adminProcedure,
  protectedProcedure,
  publicProcedure,
  router,
} from "./_core/trpc";
import * as db from "./db";
import { parseCoupleShareSnapshot } from "../shared/couple-share";
import { getCommerceEmailProtectionStatus } from "./commerce/crypto";
import {
  completeTossLivePayment,
  completeTossLivePaymentFailure,
  completeTestPayment,
  completeTossTestPayment,
  completeTossTestPaymentFailure,
  createTossLiveCheckout,
  createTestCheckout,
  createTossTestCheckout,
  isTestPaymentEnabled,
  recoverApprovedPreviewTelephoneCoachingTossTestPayment,
} from "./commerce/order-service";
import { isTossTestPaymentEnabled } from "./commerce/toss-test-provider";
import { isTossLivePaymentEnabled } from "./commerce/toss-live-provider";
import {
  getTossCardReviewConfig,
  isTossCardReviewEnabled,
} from "./commerce/toss-card-review";
import { isPublicPaidAnalysisEnabled } from "./commerce/release-policy";
import { previewCoupon } from "./commerce/coupon-service";
import { claimDecemberReportCoupons, getDecemberReportStatus } from "./commerce/december-report-event-service";
import { autoDecemberCoupon, decemberCheckoutQuote } from "./commerce/december-report-auto-service";
import {
  configureRelationshipSetup,
  consumeEntitlementForAnalysisStart,
  getRelationshipSetupForGrant,
  verifyAnalysisDeliveryGrant,
} from "./commerce/entitlement-service";
import {
  deliverAccountLinkOutboxItem,
  deliverPrivatePdfOutboxItem,
  getPrivatePdfOutboxSnapshot,
  processApprovedPreviewOutboxForUser,
  retryAdminDeliveryOutboxItem,
  retryFailedPrivatePdfOutboxItem,
} from "./commerce/email-outbox-service";
import {
  confirmGuestCommerceClaim,
  createGuestCommerceClaim,
  ensureCommonAccountForAuthenticatedUser,
  getRestorableGuestCommerceClaim,
  getCommonAccountSnapshot,
  getMemberCommerceDashboard,
  getMemberPrivateDocumentDownload,
} from "./commerce/account-service";
import { isKakaoLoginEnabled } from "./_core/kakao-oauth";
import { createSupportInquiry } from "./commerce/support-service";
import { resolveAdminAuditActor } from "./commerce/admin-audit-actor";
import {
  issueAdminTestEntitlement,
  revokeAdminTestEntitlement,
} from "./commerce/admin-test-entitlement-service";
import {
  getAdminTargetedCouponList,
  issueAdminTargetedCoupon,
  revokeAdminTargetedCoupon,
} from "./commerce/admin-targeted-coupon-service";
import { applyProductionOpeningCampaignConfiguration } from "./commerce/production-opening-campaign-config-service";
import { applyProductionLivePaymentProviderMigration } from "./commerce/production-live-payment-migration-service";
import { getSupportTicketSchemaAudit } from "./commerce/support-ticket-schema-audit";
import {
  getAdminDailyOperationsSignals,
  getAdminFunnelDaily,
} from "./commerce/admin-daily-operations-service";
import { isExplicitTestPaymentRuntime } from "./commerce/test-runtime";
import {
  deleteAdminReview,
  getAdminCoachingBookingList,
  getAdminCustomerDetail,
  getAdminCustomerList,
  getAdminLegacyPaymentRecords,
  getAdminOperationsDashboard,
  getAdminOrderList,
  getPreviewReadOnlyVerificationSnapshot,
  getAdminReviews,
  getAdminSupportTicketList,
  getAdminCouponOverview,
  revealAdminOrderEmailDetails,
  updateAdminLegacyPaymentStatus,
  updateAdminSupportTicketStatus,
} from "./commerce/admin-operations-service";
import {
  getAdminCoachingBookingEvents,
  updateAdminCoachingBooking,
} from "./commerce/coaching-booking-service";
import {
  ensureTelephoneCoachingPreviewSchema,
  getAdminTelephoneCoachingSlotSettings,
  getPublicTelephoneCoachingAvailability,
  updateAdminTelephoneCoachingSlotSetting,
} from "./commerce/telephone-coaching-service";
import {
  createAdminCoachingBlackoutDate,
  getAdminCoachingBlackoutDates,
  getPublicCoachingBlackoutDates,
  removeAdminCoachingBlackoutDate,
} from "./commerce/coaching-blackout-service";
import {
  createYearEndThreeColorExperienceRequest,
  getAdminYearEndThreeColorExperienceRequests,
  revealAdminYearEndThreeColorExperienceRequestContact,
  updateAdminYearEndThreeColorExperienceRequest,
} from "./commerce/year-end-three-color-experience-request-service";
import {
  getLandingEbookOrders,
  resendLandingEbookReceipt,
} from "./commerce/landing-ebook-admin-proxy";
import {
  deliverPreviewRelationshipReport,
  generateAndQueueRelationshipReport,
  createPreviewFailedRelationshipRecovery,
  getAdminTestRelationshipReportRecoverySnapshot,
  reissuePreviewRelationshipResultAccess,
  getRelationshipInviteContext,
  getRelationshipResult,
  retryAdminTestRelationshipReport,
  retryFailedRelationshipReport,
  saveRelationshipParticipantDraft,
  submitRelationshipParticipant,
} from "./commerce/relationship-invite-service";

/**
 * 일반 tRPC 요청의 초기 로딩에는 PDF 생성기를 넣지 않고, 결과 전달을 요청한
 * 시점에만 불러온다. Production 번들에는 PDFKit 및 글꼴 런타임이 별도로
 * 포함되므로 라이브 결제 결과도 같은 private-document/outbox 경로를 사용한다.
 */
export async function loadPrivatePdfDeliveryService() {
  return import("./commerce/pdf-delivery-service");
}

/** 홈페이지 서버만 현장 결제 체험 신청을 중계할 수 있다. 브라우저에는 이 헤더가 전달되지 않는다. */
const landingExperienceRequestProcedure = publicProcedure.use(
  ({ ctx, next }) => {
    const configured = process.env.HUSIM_APP_LANDING_REQUEST_SECRET;
    const provided = ctx.req.header("x-husim-landing-secret");
    const expected = configured ? Buffer.from(configured, "utf8") : null;
    const actual = provided ? Buffer.from(provided, "utf8") : null;
    const authorized = Boolean(
      expected &&
      actual &&
      expected.length >= 32 &&
      expected.length === actual.length &&
      timingSafeEqual(expected, actual),
    );
    if (!authorized)
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "LANDING_REQUEST_UNAUTHORIZED",
      });
    return next();
  },
);

/**
 * Legacy administrator cookies use SameSite=None for mobile browser compatibility.
 * Restrict the new cross-system ebook ledger calls to the official app origin so a
 * foreign website cannot use a signed legacy session to read or resend ebook data.
 */
const ebookAdminProcedure = adminProcedure.use(({ ctx, next }) => {
  const origin = ctx.req.header("origin");
  const isProduction = process.env.NODE_ENV === "production";
  const allowedProductionOrigins = new Set(["https://husimcolor.vercel.app", "https://www.husimcolor.vercel.app"]);
  if (isProduction && origin && !allowedProductionOrigins.has(origin)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "EBOOK_ADMIN_ORIGIN_FORBIDDEN" });
  }
  return next();
});

export const appRouter = router({
  // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(async (opts) => {
      if (opts.ctx.user)
        await ensureCommonAccountForAuthenticatedUser(opts.ctx.user);
      return opts.ctx.user;
    }),
    kakaoStatus: publicProcedure.query(() => ({
      enabled: isKakaoLoginEnabled(),
    })),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),

  // 결제 기반의 이메일 암호화 키가 서버에서만 유효한지 확인하는 경량 상태 API.
  // 비밀값·이메일 원문·주문 정보는 절대 반환하지 않는다.
  commerce: router({
    health: publicProcedure.query(() => getCommerceEmailProtectionStatus()),
    support: router({
      submitInquiry: protectedProcedure
        .input(
          z.object({
            name: z.string().trim().min(1).max(80),
            email: z.string().email().max(320),
            inquiryType: z.enum([
              "payment_refund",
              "analysis_result",
              "pdf_email",
              "coaching_booking",
              "other",
            ]),
            subject: z.string().trim().min(2).max(160),
            message: z.string().trim().min(10).max(4000),
          }),
        )
        .mutation(async ({ ctx, input }) => {
          const inquiry = await createSupportInquiry({
            user: ctx.user,
            ...input,
          });
          const { deliverSupportNotificationOutboxItem } =
            await import("./commerce/email-outbox-service");
          const delivery = await deliverSupportNotificationOutboxItem(
            inquiry.outboxId,
          );
          return { ...inquiry, delivery };
        }),
    }),
    coupons: router({
      decemberStatus: publicProcedure.query(({ ctx }) => getDecemberReportStatus(ctx.user?.id)),
      claimDecember: protectedProcedure.mutation(({ ctx }) => claimDecemberReportCoupons(ctx.user.id)),
      autoDecember: protectedProcedure
        .input(z.object({ productCode: z.string().min(1).max(80) }))
        .mutation(({ ctx, input }) => autoDecemberCoupon({ ...input, userId: ctx.user.id, authenticatedEmail: ctx.user.email })),
      preview: publicProcedure
        .input(
          z.object({
            couponCode: z.string().min(1).max(64),
            productCode: z.enum([
              "personal_deep",
              "couple_love_deep",
              "parent_child_deep",
            ]),
            listAmountKrw: z.number().int().min(0).max(1_000_000),
            email: z.string().email().max(320).optional(),
          }),
        )
        .query(({ input, ctx }) => previewCoupon({ ...input, userId: ctx.user?.id })),
    }),
    entitlement: router({
      configureRelationshipSetup: publicProcedure
        .input(
          z.object({
            accessToken: z.string().min(20).max(2048),
            relationType: z.enum(["연인", "부부", "부모-자녀"]),
            roleA: z.enum([
              "남편",
              "아내",
              "남자친구",
              "여자친구",
              "아빠",
              "엄마",
              "아들",
              "딸",
            ]),
            roleB: z.enum([
              "남편",
              "아내",
              "남자친구",
              "여자친구",
              "아빠",
              "엄마",
              "아들",
              "딸",
            ]),
          }),
        )
        .mutation(({ input }) => configureRelationshipSetup(input)),
      relationshipSetup: publicProcedure
        .input(z.object({ accessToken: z.string().min(20).max(2048) }))
        .query(({ input }) => getRelationshipSetupForGrant(input)),
      consumeForAnalysisStart: publicProcedure
        .input(
          z.object({
            accessToken: z.string().min(20).max(2048),
            productCode: z.enum([
              "personal_deep",
              "couple_love_deep",
              "parent_child_deep",
            ]),
            relationshipMode: z.enum(["invite_link"]).optional(),
            relationType: z
              .enum([
                "연인",
                "부부",
                "친구",
                "부모-자녀",
                "아빠-아들",
                "아빠-딸",
                "엄마-아들",
                "엄마-딸",
                "형제자매",
                "동료",
              ])
              .optional(),
            roleA: z
              .enum([
                "남편",
                "아내",
                "남자친구",
                "여자친구",
                "아빠",
                "엄마",
                "아들",
                "딸",
              ])
              .optional(),
            roleB: z
              .enum([
                "남편",
                "아내",
                "남자친구",
                "여자친구",
                "아빠",
                "엄마",
                "아들",
                "딸",
              ])
              .optional(),
          }),
        )
        .mutation(({ input }) => consumeEntitlementForAnalysisStart(input)),
    }),
    delivery: router({
      queueAndSendPdf: publicProcedure
        .input(
          z.object({
            analysisRunId: z.number().int().positive(),
            productCode: z.enum([
              "personal_deep",
              "couple_love_deep",
              "parent_child_deep",
            ]),
            deliveryToken: z.string().min(20).max(2048),
            payload: z.unknown(),
          }),
        )
        .mutation(async ({ input }) => {
          verifyAnalysisDeliveryGrant({
            accessToken: input.deliveryToken,
            analysisRunId: input.analysisRunId,
            productCode: input.productCode,
          });
          const { queuePrivateAnalysisPdfDelivery } =
            await loadPrivatePdfDeliveryService();
          const queued = await queuePrivateAnalysisPdfDelivery({
            analysisRunId: input.analysisRunId,
            kind: input.productCode,
            payload: input.payload as any,
          });
          const delivery = queued.outboxId
            ? await deliverPrivatePdfOutboxItem(queued.outboxId)
            : { status: "not_claimed" as const };
          return { ...queued, delivery };
        }),
    }),
    adminDelivery: router({
      list: adminProcedure
        .input(
          z.object({
            limit: z.number().int().min(1).max(100).default(50),
            search: z.string().max(320).optional(),
          }),
        )
        .query(({ input }) => getPrivatePdfOutboxSnapshot(input)),
      retry: adminProcedure
        .input(z.object({ outboxId: z.number().int().positive() }))
        .mutation(({ input }) => retryAdminDeliveryOutboxItem(input.outboxId)),
    }),
    account: router({
      snapshot: protectedProcedure.query(async ({ ctx }) => {
        await ensureCommonAccountForAuthenticatedUser(ctx.user);
        return getCommonAccountSnapshot(ctx.user);
      }),
      memberDashboard: protectedProcedure.query(async ({ ctx }) => {
        await ensureCommonAccountForAuthenticatedUser(ctx.user);
        return getMemberCommerceDashboard(ctx.user);
      }),
      downloadPrivateDocument: protectedProcedure
        .input(z.object({ documentId: z.number().int().positive() }))
        .mutation(({ ctx, input }) =>
          getMemberPrivateDocumentDownload(ctx.user, input.documentId),
        ),
      requestGuestClaim: protectedProcedure
        .input(z.object({ email: z.string().email().max(320) }))
        .mutation(async ({ ctx, input }) => {
          const claim = await createGuestCommerceClaim({
            user: ctx.user,
            email: input.email,
          });
          const delivery = await deliverAccountLinkOutboxItem(claim.outboxId);
          return { ...claim, delivery };
        }),
      restorableGuestClaim: protectedProcedure.query(({ ctx }) =>
        getRestorableGuestCommerceClaim(ctx.user),
      ),
      confirmGuestClaim: protectedProcedure
        .input(
          z.object({
            challengeId: z.number().int().positive(),
            code: z.string().regex(/^\d{6}$/),
          }),
        )
        .mutation(({ ctx, input }) =>
          confirmGuestCommerceClaim({ user: ctx.user, ...input }),
        ),
      processApprovedPreviewOutbox: protectedProcedure.mutation(({ ctx }) =>
        processApprovedPreviewOutboxForUser(ctx.user.id),
      ),
    }),
    checkout: router({
      decemberQuote: publicProcedure
        .input(z.object({ productCode: z.string().min(1).max(80), email: z.string().trim().email().max(320).optional() }))
        .mutation(({ ctx, input }) => decemberCheckoutQuote({ ...input, userId: ctx.user?.id })),
      createTest: publicProcedure
        .input(
          z.object({
            productCode: z.enum([
              "personal_deep",
              "couple_love_deep",
              "parent_child_deep",
              "personal_coaching",
              "couple_coaching",
              "relationship_coaching",
              "telephone_coaching",
            ]),
            email: z.string().email().max(320),
            idempotencyKey: z.string().min(16).max(128),
            couponCode: z.string().min(1).max(64).optional(),
            bookingRequest: z
              .object({
                contactName: z.string().min(1).max(100),
                contactPhone: z.string().min(8).max(40),
                requestedWindowStart: z.string().datetime({ offset: true }),
                requestedWindowEnd: z.string().datetime({ offset: true }),
                sessionMode: z.enum(["online", "in_person", "telephone"]),
                notes: z.string().max(2000).optional(),
                topic: z.string().max(500).optional(),
                fiveElementsOptIn: z.boolean().optional(),
                birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
                birthCalendarType: z.enum(["solar", "lunar"]).optional(),
                isLeapMonth: z.boolean().optional(),
                adultConfirmed: z.boolean().optional(),
                offerCode: z.literal("december_year_end_2026").optional(),
              })
              .optional(),
            channel: z.enum(["app", "web"]).optional().default("app"),
          }),
        )
        .mutation(({ input, ctx }) =>
          createTestCheckout({
            ...input,
            userId: ctx.user?.id,
            authenticatedEmail: ctx.user?.email,
          }),
        ),
      createTossTest: publicProcedure
        .input(
          z.object({
            expectedFinalAmountKrw: z.number().int().min(0).max(1_000_000).optional(),
            productCode: z.enum([
              "personal_deep",
              "couple_love_deep",
              "parent_child_deep",
              "personal_coaching",
              "couple_coaching",
              "relationship_coaching",
              "telephone_coaching",
            ]),
            email: z.string().email().max(320),
            idempotencyKey: z.string().min(16).max(128),
            couponCode: z.string().min(1).max(64).optional(),
            bookingRequest: z
              .object({
                contactName: z.string().min(1).max(100),
                contactPhone: z.string().min(8).max(40),
                requestedWindowStart: z.string().datetime({ offset: true }),
                requestedWindowEnd: z.string().datetime({ offset: true }),
                sessionMode: z.enum(["online", "in_person", "telephone"]),
                notes: z.string().max(2000).optional(),
                topic: z.string().max(500).optional(),
                fiveElementsOptIn: z.boolean().optional(),
                birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
                birthCalendarType: z.enum(["solar", "lunar"]).optional(),
                isLeapMonth: z.boolean().optional(),
                adultConfirmed: z.boolean().optional(),
                offerCode: z.literal("december_year_end_2026").optional(),
              })
              .optional(),
            channel: z.enum(["app", "web"]).optional().default("app"),
          }),
        )
        .mutation(({ input, ctx }) =>
          createTossTestCheckout({
            ...input,
            userId: ctx.user?.id,
            authenticatedEmail: ctx.user?.email,
          }),
        ),
      createTossLive: publicProcedure
        .input(
          z.object({
            expectedFinalAmountKrw: z.number().int().min(0).max(1_000_000).optional(),
            productCode: z.enum([
              "personal_deep",
              "couple_love_deep",
              "parent_child_deep",
              "telephone_coaching",
            ]),
            email: z.string().email().max(320),
            idempotencyKey: z.string().min(16).max(128),
            couponCode: z.string().min(1).max(64).optional(),
            bookingRequest: z
              .object({
                contactName: z.string().min(1).max(100),
                contactPhone: z.string().min(8).max(40),
                requestedWindowStart: z.string().datetime({ offset: true }),
                requestedWindowEnd: z.string().datetime({ offset: true }),
                sessionMode: z.enum(["online", "in_person", "telephone"]),
                notes: z.string().max(2000).optional(),
                topic: z.string().max(500).optional(),
                fiveElementsOptIn: z.boolean().optional(),
                birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
                birthCalendarType: z.enum(["solar", "lunar"]).optional(),
                isLeapMonth: z.boolean().optional(),
                adultConfirmed: z.boolean().optional(),
                offerCode: z.literal("december_year_end_2026").optional(),
              })
              .optional(),
            channel: z.enum(["app", "web"]).optional().default("app"),
          }),
        )
        .mutation(({ input, ctx }) =>
          createTossLiveCheckout({
            ...input,
            userId: ctx.user?.id,
            authenticatedEmail: ctx.user?.email,
          }),
        ),
      completeTest: publicProcedure
        .input(
          z.object({
            orderNumber: z.string().min(8).max(64),
            providerPaymentId: z.string().min(8).max(160),
            outcome: z.enum(["success", "failed", "cancelled"]),
            amountKrw: z.number().int().min(0).max(1_000_000),
          }),
        )
        .mutation(({ input }) => completeTestPayment(input)),
      completeTossTest: publicProcedure
        .input(
          z.object({
            orderNumber: z.string().min(8).max(64),
            paymentKey: z.string().min(8).max(200),
            amountKrw: z.number().int().min(0).max(1_000_000),
          }),
        )
        .mutation(({ input }) => completeTossTestPayment(input)),
      completeTossTestFailure: publicProcedure
        .input(
          z.object({
            orderNumber: z.string().min(8).max(64),
            errorCode: z.string().min(1).max(120),
            errorMessage: z.string().max(500).optional(),
          }),
        )
        .mutation(({ input }) => completeTossTestPaymentFailure(input)),
      /**
       * 성공 URL의 최초 승인 요청이 시간 초과된 경우에만 고객 성공 화면이 재시도한다.
       * Preview 테스트 전화 코칭 + Toss DONE + 주문 금액 + 현재 공유 일정까지 서버에서
       * 검증하며, 결제키·고객정보·provider 원문은 절대로 반환하지 않는다.
       */
      recoverPreviewTelephoneCoachingTossTest: publicProcedure
        .input(z.object({ orderNumber: z.string().regex(/^HC-[A-F0-9]{24}$/) }))
        .mutation(async ({ input }) => {
          const result = await recoverApprovedPreviewTelephoneCoachingTossTestPayment(input);
          if (result.status === "not_approved") return { status: "not_approved" as const };
          return {
            status: result.status,
            alreadyProcessed: result.alreadyProcessed,
            bookingConfirmed: result.status === "paid",
          };
        }),
      completeTossLive: publicProcedure
        .input(
          z.object({
            orderNumber: z.string().min(8).max(64),
            paymentKey: z.string().min(8).max(200),
            amountKrw: z.number().int().min(0).max(1_000_000),
          }),
        )
        .mutation(({ input }) => completeTossLivePayment(input)),
      completeTossLiveFailure: publicProcedure
        .input(
          z.object({
            orderNumber: z.string().min(8).max(64),
            errorCode: z.string().min(1).max(120),
            errorMessage: z.string().max(500).optional(),
          }),
        )
        .mutation(({ input }) => completeTossLivePaymentFailure(input)),
      cardReview: publicProcedure
        .input(
          z.object({
            productCode: z.enum([
              "personal_deep",
              "couple_love_deep",
              "parent_child_deep",
              "personal_coaching",
              "couple_coaching",
            ]),
          }),
        )
        .query(({ input }) => getTossCardReviewConfig(input.productCode)),
      offlineCoachingAvailability: publicProcedure
        .input(
          z.object({
            productCode: z.enum(["personal_coaching", "couple_coaching"]),
            fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          }),
        )
        .query(async ({ input }) => ({
          blackoutDates: await getPublicCoachingBlackoutDates(
            input.fromDate,
            input.toDate,
          ),
        })),
      telephoneCoachingAvailability: publicProcedure
        .input(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }))
        .query(async ({ input }) => {
          await ensureTelephoneCoachingPreviewSchema();
          const database = await db.getDb();
          if (!database) throw new Error("DATABASE_NOT_AVAILABLE");
          return {
            slotMinutes: 60,
            availableTimes: await getPublicTelephoneCoachingAvailability(database as any, input),
          };
        }),
      testMode: publicProcedure.query(() => ({
        localSimulatorEnabled: isTestPaymentEnabled(),
        tossTestEnabled: isTossTestPaymentEnabled(),
        tossLiveEnabled: isTossLivePaymentEnabled(),
        tossCardReviewEnabled: isTossCardReviewEnabled(),
        paidAnalysisPublicEnabled: isPublicPaidAnalysisEnabled(),
      })),
    }),
  }),

  relationshipInvites: router({
    context: publicProcedure
      .input(z.object({ accessToken: z.string().min(32).max(256) }))
      .query(({ input }) => getRelationshipInviteContext(input.accessToken)),
    saveDraft: publicProcedure
      .input(
        z.object({
          accessToken: z.string().min(32).max(256),
          expectedRevision: z.number().int().min(0),
          consentAccepted: z.boolean().optional(),
          draft: z.object({
            info: z
              .object({
                gender: z.enum(["남성", "여성"]),
                faith: z.enum(["기독교", "무교", "기타"]),
                relationshipRole: z.enum([
                  "남편",
                  "아내",
                  "남자친구",
                  "여자친구",
                  "아빠",
                  "엄마",
                  "아들",
                  "딸",
                ]),
              })
              .optional(),
            colors: z.array(z.string().min(1).max(64)).max(3).optional(),
            cards: z.array(z.string().min(1).max(64)).max(3).optional(),
          }),
        }),
      )
      .mutation(({ input }) => saveRelationshipParticipantDraft(input)),
    submit: publicProcedure
      .input(
        z.object({
          accessToken: z.string().min(32).max(256),
          expectedRevision: z.number().int().min(0),
          submission: z.object({
            info: z.object({
              gender: z.enum(["남성", "여성"]),
              faith: z.enum(["기독교", "무교", "기타"]),
              relationshipRole: z.enum([
                "남편",
                "아내",
                "남자친구",
                "여자친구",
                "아빠",
                "엄마",
                "아들",
                "딸",
              ]),
            }),
            colors: z.array(z.string().min(1).max(64)).length(3),
            cards: z.array(z.string().min(1).max(64)).length(3),
          }),
        }),
      )
      .mutation(async ({ input }) => {
        const submitted = await submitRelationshipParticipant(input);
        if (!submitted.shouldGenerateReport) return submitted.context;
        try {
          const report = await generateAndQueueRelationshipReport(
            submitted.context.relationshipSessionId,
          );
          // Queueing has already persisted both submissions and the immutable PDF.
          // Send once through the locked outbox now so a completed A/B session is
          // not left waiting for an opportunistic cron invocation.
          if (report.outboxId)
            await deliverPrivatePdfOutboxItem(report.outboxId);
        } catch {
          // 세션은 failed 상태와 오류 코드로 남긴다. 제출 자체를 실패로 되돌려 재제출을 유도하지 않는다.
        }
        return getRelationshipInviteContext(input.accessToken);
      }),
    retryReport: publicProcedure
      .input(z.object({ accessToken: z.string().min(32).max(256) }))
      .mutation(async ({ input }) => {
        const retry = await retryFailedRelationshipReport(input.accessToken);
        if (retry.shouldGenerateReport) {
          try {
            await generateAndQueueRelationshipReport(
              retry.relationshipSessionId,
            );
          } catch {
            // The failure remains recorded as failed; submitted participants
            // never return to the editable examination flow.
          }
        }
        return getRelationshipInviteContext(input.accessToken);
      }),
    deliverPreviewReport: publicProcedure
      .input(z.object({ accessToken: z.string().min(32).max(256) }))
      .mutation(({ input }) =>
        deliverPreviewRelationshipReport(input.accessToken),
      ),
    previewRecoveryLink: publicProcedure
      .input(
        z.object({
          relationshipSessionId: z.number().int().positive(),
          recoveryKey: z.string().min(32).max(512),
        }),
      )
      .mutation(({ input }) => createPreviewFailedRelationshipRecovery(input)),
    result: publicProcedure
      .input(
        z
          .object({
            resultToken: z.string().min(32).max(256).optional(),
            accessToken: z.string().min(32).max(256).optional(),
          })
          .refine((value) => Boolean(value.resultToken || value.accessToken), {
            message: "RELATIONSHIP_RESULT_ACCESS_REQUIRED",
          }),
      )
      .query(({ input }) => getRelationshipResult(input)),
  }),

  /** 홈페이지 서버만 전용 서명 헤더로 현장 결제 체험 신청을 기록한다. */
  experienceRequests: router({
    submit: landingExperienceRequestProcedure
      .input(
        z.object({
          // Historical `engaged_couple...` entries remain readable but are not accepted for new submissions.
          productCode: z.enum([
            "personal_three_color_experience",
            "relationship_coaching_experience",
          ]),
          relationshipType: z
            .enum(["married_couple", "lovers", "parent_child"])
            .optional(),
          childAge: z.number().int().min(0).max(120).optional(),
          preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          preferredTime: z.string().regex(/^\d{2}:\d{2}$/),
          name: z.string().min(1).max(80),
          contactPhone: z.string().min(8).max(24),
          privacyConsentAccepted: z.literal(true),
          idempotencyKey: z.string().min(16).max(128),
        }),
      )
      .mutation(({ ctx, input }) =>
        createYearEndThreeColorExperienceRequest({
          ...input,
          landingRequestSecret:
            ctx.req.header("x-husim-landing-secret") ?? undefined,
        }),
      ),
  }),

  // 통합 운영 관리 API. 모든 조회·변경은 서버의 users.role=admin을 요구한다.
  admin: router({
    dashboard: adminProcedure.query(() => getAdminOperationsDashboard()),
    dailyOperationsSignals: adminProcedure.query(() =>
      getAdminDailyOperationsSignals(),
    ),
    funnelDaily: adminProcedure
      .input(
        z.object({
          fromKst: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          toKst: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        }),
      )
      .query(({ input }) => getAdminFunnelDaily(input)),
    orders: adminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(100).default(50) }))
      .query(({ input }) => getAdminOrderList(input.limit)),
    ebookOrders: ebookAdminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(100).default(50) }))
      .query(async ({ input }) => {
        try {
          return await getLandingEbookOrders(input.limit);
        } catch {
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "전자책 주문 원장에 연결할 수 없습니다." });
        }
      }),
    resendEbookReceipt: ebookAdminProcedure
      .input(z.object({ orderId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        try {
          return await resendLandingEbookReceipt(input.orderId);
        } catch {
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "전자책 구매 안내를 재발송할 수 없습니다." });
        }
      }),
    revealOrderEmailDetails: adminProcedure
      .input(z.object({ orderId: z.number().int().positive() }))
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return revealAdminOrderEmailDetails({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    previewVerification: adminProcedure.query(() =>
      getPreviewReadOnlyVerificationSnapshot(),
    ),
    recoverPreviewTelephoneCoachingPayment: adminProcedure
      .input(z.object({ orderNumber: z.string().min(8).max(64) }))
      .mutation(({ input }) => recoverApprovedPreviewTelephoneCoachingTossTestPayment(input)),
    supportTicketSchemaAudit: adminProcedure.query(() =>
      getSupportTicketSchemaAudit(),
    ),
    customers: adminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(100).default(50) }))
      .query(({ input }) => getAdminCustomerList(input.limit)),
    supportTickets: adminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(200).default(100) }))
      .query(({ input }) => getAdminSupportTicketList(input.limit)),
    updateSupportTicket: adminProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          status: z.enum(["received", "reviewing", "answered"]),
        }),
      )
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return updateAdminSupportTicketStatus({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    coupons: adminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(200).default(100) }))
      .query(({ input }) => getAdminCouponOverview(input.limit)),
    targetedCoupons: adminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(50).default(20) }))
      .query(({ input }) => getAdminTargetedCouponList(input.limit)),
    issueTargetedCoupon: adminProcedure
      .input(
        z.object({
          email: z.string().email().max(320),
          productCodes: z
            .array(
              z.enum([
                "personal_deep",
                "couple_love_deep",
                "parent_child_deep",
                "personal_coaching",
                "couple_coaching",
              ]),
            )
            .min(1)
            .max(5),
          discountType: z.enum(["fixed", "percent"]),
          discountValue: z.number().int().positive(),
          validDays: z.number().int().min(1).max(365),
          requestedCode: z.string().max(64).optional(),
        }),
      )
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return issueAdminTargetedCoupon({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    revokeTargetedCoupon: adminProcedure
      .input(z.object({ couponId: z.number().int().positive() }))
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return revokeAdminTargetedCoupon({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    applyProductionOpeningCampaign: adminProcedure.mutation(({ ctx }) => {
      const auditActor = resolveAdminAuditActor({
        adminUserId: ctx.user?.id,
        legacyAdmin: ctx.legacyAdmin,
      });
      return applyProductionOpeningCampaignConfiguration({
        ...auditActor,
        auditActor,
      });
    }),
    applyProductionLivePaymentProvider: adminProcedure.mutation(({ ctx }) => {
      const auditActor = resolveAdminAuditActor({
        adminUserId: ctx.user?.id,
        legacyAdmin: ctx.legacyAdmin,
      });
      return applyProductionLivePaymentProviderMigration({
        ...auditActor,
        auditActor,
      });
    }),
    testRelationshipReportRecovery: adminProcedure
      .input(z.object({ orderId: z.number().int().positive() }))
      .query(({ input }) =>
        getAdminTestRelationshipReportRecoverySnapshot(input.orderId),
      ),
    retryTestRelationshipReport: adminProcedure
      .input(z.object({ orderId: z.number().int().positive() }))
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return retryAdminTestRelationshipReport({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    customerDetail: adminProcedure
      .input(z.object({ customerId: z.number().int().positive() }))
      .query(({ input }) => getAdminCustomerDetail(input.customerId)),
    legacyPayments: adminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(200).default(100) }))
      .query(({ input }) => getAdminLegacyPaymentRecords(input.limit)),
    updateLegacyPayment: adminProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          status: z.enum(["pending", "confirmed", "rejected"]),
          memo: z.string().max(500).optional(),
        }),
      )
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return updateAdminLegacyPaymentStatus({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    reviews: adminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(200).default(100) }))
      .query(({ input }) => getAdminReviews(input.limit)),
    deleteReview: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return deleteAdminReview({ ...input, ...auditActor, auditActor });
      }),
    coachingBookings: adminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(100).default(50) }))
      .query(({ input }) => getAdminCoachingBookingList(input.limit)),
    telephoneCoachingSlotSettings: adminProcedure.query(() => getAdminTelephoneCoachingSlotSettings()),
    updateTelephoneCoachingSlotSetting: adminProcedure
      .input(z.object({ slotTime: z.string().regex(/^\d{2}:\d{2}$/), active: z.boolean() }))
      .mutation(({ input }) => updateAdminTelephoneCoachingSlotSetting(input)),
    yearEndExperienceRequests: adminProcedure
      .input(z.object({ limit: z.number().int().min(1).max(200).default(100) }))
      .query(({ input }) =>
        getAdminYearEndThreeColorExperienceRequests(input.limit),
      ),
    revealYearEndExperienceRequestContact: adminProcedure
      .input(z.object({ requestId: z.number().int().positive() }))
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return revealAdminYearEndThreeColorExperienceRequestContact({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    updateYearEndExperienceRequest: adminProcedure
      .input(
        z.object({
          requestId: z.number().int().positive(),
          status: z.enum(["received", "reviewing", "confirmed", "cancelled"]),
          cancellationReason: z.string().trim().max(500).optional(),
        }),
      )
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return updateAdminYearEndThreeColorExperienceRequest({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    coachingBookingEvents: adminProcedure
      .input(z.object({ bookingId: z.number().int().positive() }))
      .query(({ input }) => getAdminCoachingBookingEvents(input.bookingId)),
    updateCoachingBooking: adminProcedure
      .input(
        z.object({
          bookingId: z.number().int().positive(),
          status: z.enum([
            "pending_schedule",
            "change_requested",
            "scheduled",
            "completed",
            "cancelled",
            "no_show",
          ]),
          scheduledAt: z.date().nullable().optional(),
          scheduledEndAt: z.date().nullable().optional(),
          sessionMode: z.enum(["undecided", "online", "in_person", "telephone"]).optional(),
          requestedWindowStart: z.date().nullable().optional(),
          requestedWindowEnd: z.date().nullable().optional(),
          assignedAdminUserId: z
            .number()
            .int()
            .positive()
            .nullable()
            .optional(),
          internalNote: z.string().max(2000).optional(),
          cancelReason: z.string().max(500).optional(),
        }),
      )
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return updateAdminCoachingBooking({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    coachingBlackoutDates: adminProcedure.query(() =>
      getAdminCoachingBlackoutDates(),
    ),
    createCoachingBlackoutDate: adminProcedure
      .input(
        z.object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          note: z.string().max(500).optional(),
        }),
      )
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return createAdminCoachingBlackoutDate({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    removeCoachingBlackoutDate: adminProcedure
      .input(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }))
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return removeAdminCoachingBlackoutDate({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    issueTestEntitlement: adminProcedure
      .input(
        z.object({
          email: z.string().email().max(320),
          productCode: z.enum([
            "personal_deep",
            "couple_love_deep",
            "parent_child_deep",
          ]),
        }),
      )
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return issueAdminTestEntitlement({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    revokeTestEntitlement: adminProcedure
      .input(
        z.object({
          email: z.string().email().max(320),
          productCode: z.enum([
            "personal_deep",
            "couple_love_deep",
            "parent_child_deep",
          ]),
        }),
      )
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return revokeAdminTestEntitlement({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
    reissuePreviewRelationshipResults: adminProcedure
      .input(z.object({ relationshipSessionId: z.number().int().positive() }))
      .mutation(({ input, ctx }) => {
        const auditActor = resolveAdminAuditActor({
          adminUserId: ctx.user?.id,
          legacyAdmin: ctx.legacyAdmin,
        });
        return reissuePreviewRelationshipResultAccess({
          ...input,
          ...auditActor,
          auditActor,
        });
      }),
  }),

  // 입금 기록 API
  payments: router({
    create: publicProcedure
      .input(
        z.object({
          senderName: z.string().min(1).max(100),
          contact: z.string().min(1).max(100),
          depositorName: z.string().min(1).max(100),
          amount: z.number().int().default(30000),
        }),
      )
      .mutation(({ input }) => {
        return db.createPaymentRecord(input);
      }),
    list: adminProcedure.query(() => {
      return db.getPaymentRecords();
    }),
    updateStatus: adminProcedure
      .input(
        z.object({
          id: z.number().int(),
          status: z.enum(["pending", "confirmed", "rejected"]),
          memo: z.string().max(500).optional(),
        }),
      )
      .mutation(({ input }) => {
        return db.updatePaymentStatus(input.id, input.status, input.memo);
      }),
  }),

  /** 최소 익명 전환 퍼널. 입력은 strict allow-list로 제한하며 집계 조회는 관리자 route에만 있다. */
  conversionFunnel: router({
    track: publicProcedure
      .input(
        z
          .object({
            eventKey: z.string().min(16).max(255),
            deviceId: z.string().uuid(),
            eventType: z.enum([
              "free_result",
              "paid_guide_click",
              "sample_view",
              "checkout_view",
              "toss_request",
              "payment_success",
              "payment_cancelled",
              "payment_failed",
            ]),
            productCode: z.enum([
              "free_color_trial",
              "personal_deep",
              "couple_love_deep",
              "parent_child_deep",
            ]),
            locale: z.enum(["ko-KR", "zh-CN"]),
            channel: z.enum(["app", "web"]),
          })
          .strict(),
      )
      .mutation(({ input, ctx }) =>
        db.logCommerceFunnelEvent({
          ...input,
          // client input cannot label its own event as test. Explicit test runtime
          // and an authenticated administrator session are the only server-side sources.
          isTest:
            isExplicitTestPaymentRuntime() ||
            ctx.user?.role === "admin" ||
            ctx.legacyAdmin === true,
        }),
      ),
  }),

  // 방문자 수 추적 API
  visitors: router({
    log: publicProcedure
      .input(
        z.object({
          deviceId: z.string().min(1).max(128),
          visitType: z.enum([
            "home",
            "free_trial",
            "premium",
            "free_start",
            "free_result",
            "deep_start",
            "deep_result",
            "couple_start",
            "couple_result",
          ]),
          testType: z.string().max(50).optional(),
          relationshipType: z.string().max(50).optional(),
        }),
      )
      .mutation(({ input }) => {
        return db.logVisitor(input);
      }),
    stats: publicProcedure.query(() => {
      return db.getVisitorStats();
    }),
    testStats: publicProcedure.query(() => {
      return db.getTestSessionStats();
    }),
  }),

  // 관계 결과 공유 API: 공유 시점의 스냅샷만 저장·조회하며 기존 결과를 수정하지 않는다.
  coupleShares: router({
    create: publicProcedure
      .input(z.object({ snapshot: z.string().min(100).max(55_000) }))
      .mutation(async ({ input }) => {
        if (!parseCoupleShareSnapshot(input.snapshot)) {
          throw new Error("INVALID_COUPLE_SHARE_SNAPSHOT");
        }
        return db.createCoupleSharedResult(input.snapshot);
      }),
    get: publicProcedure
      .input(z.object({ shareId: z.string().uuid() }))
      .query(async ({ input }) => {
        const result = await db.getCoupleSharedResult(input.shareId);
        if (!result) return null;
        const snapshot = parseCoupleShareSnapshot(result.resultSnapshot);
        return snapshot ? { snapshot } : null;
      }),
  }),

  // 후기 API
  reviews: router({
    list: publicProcedure.query(() => {
      return db.getReviews();
    }),
    stats: publicProcedure.query(() => {
      return db.getReviewStats();
    }),
    create: publicProcedure
      .input(
        z.object({
          nickname: z.string().min(1).max(50),
          rating: z.number().int().min(1).max(5),
          content: z.string().max(500).optional(),
          checkItems: z.string().max(500).optional(), // 선택형 체크 항목 (콤마 구분)
          tags: z.string().max(255).optional(),
          colorCombo: z.string().max(100).optional(),
        }),
      )
      .mutation(({ input }) => {
        return db.createReview(input);
      }),
    update: publicProcedure
      .input(
        z.object({
          id: z.number().int(),
          rating: z.number().int().min(1).max(5).optional(),
          content: z.string().max(500).optional(),
          tags: z.string().max(255).optional(),
        }),
      )
      .mutation(({ input }) => {
        const { id, ...data } = input;
        return db.updateReview(id, data);
      }),
    delete: adminProcedure
      .input(z.object({ id: z.number().int() }))
      .mutation(({ input }) => {
        return db.deleteReview(input.id);
      }),
  }),
});

export type AppRouter = typeof appRouter;
