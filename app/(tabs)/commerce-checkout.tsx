import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ScreenContainer } from "@/components/screen-container";
import { formatDecemberKrw, getActiveDecemberOffer } from "@/components/december-event-banner";
import {
  getCommerceProduct,
  isPaidAnalysisProduct,
  type CommerceProductCode,
} from "@/shared/commerce";
import { saveCommerceStartGrant } from "@/lib/commerce-access";
import {
  createConversionEventInput,
  getPaymentConversionScope,
  type ConversionEventName,
} from "@/lib/conversion-tracking";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/hooks/use-auth";
import { startKakaoLogin } from "@/constants/oauth";
import {
  OPENING_CAMPAIGN_COUPON_CODE,
  isOpeningCampaignAvailable,
} from "@/shared/opening-campaign";

type TossPaymentsInstance = {
  payment(input: { customerKey: "ANONYMOUS" }): {
    requestPayment(input: {
      method: "CARD";
      amount: { currency: "KRW"; value: number };
      orderId: string;
      orderName: string;
      customerEmail: string;
      successUrl: string;
      failUrl: string;
      card?: {
        flowMode: "DEFAULT";
      };
      windowTarget?: "self" | "iframe";
    }): Promise<void>;
  };
};

const ANALYSIS_SERVICE_PERIOD =
  "검사 완료 즉시 제공 · 기술적 오류 발생 시 최대 24시간 이내 제공 상태를 확인·안내";
const COACHING_SERVICE_PERIOD =
  "희망 일정 접수 후 3영업일 이내 일정 안내 · 결제일로부터 최대 60일 이내 서비스 제공";
const REFUND_POLICY_URL = "https://husimcolor.com/refund-policy";
const ANALYSIS_PRODUCT_GUIDES: Record<
  Extract<
    CommerceProductCode,
    "personal_deep" | "couple_love_deep" | "parent_child_deep"
  >,
  readonly string[]
> = {
  personal_deep: [
    "컬러 3개와 심리카드 3장의 순서별 해석",
    "컬러별 상세 해석 · 세 컬러 통합 · 심리·성격·관계 성향",
    "회복 루틴과 PDF 리포트 제공",
  ],
  couple_love_deep: [
    "두 사람의 컬러와 심리카드 흐름을 함께 해석",
    "관계 특성 · 생활 패턴 · 갈등과 회복 방향",
    "역할에 맞춘 관계 PDF 리포트 제공",
  ],
  parent_child_deep: [
    "부모와 자녀 각자의 컬러와 심리카드 흐름 해석",
    "생활 장면 · 대화 방식 · 갈등과 회복 방향",
    "실제 역할을 반영한 관계 PDF 리포트 제공",
  ],
};

declare global {
  interface Window {
    TossPayments?: (clientKey: string) => TossPaymentsInstance;
  }
}

function getSingleParam(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isPaidAnalysisCode(
  value: string | undefined,
): value is Extract<
  CommerceProductCode,
  "personal_deep" | "couple_love_deep" | "parent_child_deep"
> {
  return Boolean(value && isPaidAnalysisProduct(value));
}

function isCardReviewProductCode(
  value: string | undefined,
): value is Extract<
  CommerceProductCode,
  | "personal_deep"
  | "couple_love_deep"
  | "parent_child_deep"
  | "personal_coaching"
  | "couple_coaching"
> {
  return (
    isPaidAnalysisCode(value) ||
    value === "personal_coaching" ||
    value === "couple_coaching"
  );
}

function getCardReviewServicePeriod(productCode: string | undefined) {
  return productCode === "personal_coaching" ||
    productCode === "couple_coaching"
    ? COACHING_SERVICE_PERIOD
    : ANALYSIS_SERVICE_PERIOD;
}

function getIdempotencyKey(): string {
  return `checkout-${crypto.randomUUID()}`;
}

async function loadTossPaymentsScript(): Promise<
  (clientKey: string) => TossPaymentsInstance
> {
  if (window.TossPayments) return window.TossPayments;
  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector(
      "script[data-husim-toss-sdk]",
    ) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("TOSS_SDK_LOAD_FAILED")),
        { once: true },
      );
      return;
    }
    const script = document.createElement("script");
    script.src = "https://js.tosspayments.com/v2/standard";
    script.async = true;
    script.dataset.husimTossSdk = "true";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("TOSS_SDK_LOAD_FAILED"));
    document.head.appendChild(script);
  });
  if (!window.TossPayments) throw new Error("TOSS_SDK_NOT_AVAILABLE");
  return window.TossPayments;
}

export default function CommerceCheckoutScreen() {
  const router = useRouter();
  const auth = useAuth();
  const insets = useSafeAreaInsets();
  // Static Expo HTML has no query params; keep the first web render identical.
  const [hydrated, setHydrated] = useState(Platform.OS !== "web");
  useEffect(() => { setHydrated(true); }, []);
  const december = trpc.commerce.coupons.decemberStatus.useQuery(undefined, { staleTime: 0, refetchOnMount: "always", refetchInterval: 10_000, refetchOnWindowFocus: true });
  const params = useLocalSearchParams<{
    product?: string | string[];
    relationType?: string | string[];
    paymentKey?: string | string[];
    orderId?: string | string[];
    amount?: string | string[];
    code?: string | string[];
    message?: string | string[];
    channel?: string | string[];
    review?: string | string[];
    reviewResult?: string | string[];
    testLifecycle?: string | string[];
    paymentMode?: string | string[];
  }>();
  const productCode = getSingleParam(params.product);
  const relationType = getSingleParam(params.relationType);
  const channel: "app" | "web" =
    getSingleParam(params.channel) === "web" ? "web" : "app";
  const paymentKey = getSingleParam(params.paymentKey);
  const orderNumber = getSingleParam(params.orderId);
  const amount = Number(getSingleParam(params.amount));
  const failureCode = getSingleParam(params.code);
  const failureMessage = getSingleParam(params.message);
  const requestedCardReview =
    getSingleParam(params.review) === "toss-card-review";
  // Preview QA can opt into the persistent Toss test lifecycle without
  // changing the normal card-review path. The runtime/server guards still
  // reject this outside the explicitly configured Preview test environment.
  const requestedPreviewLifecycle =
    getSingleParam(params.testLifecycle) === "toss-test-lifecycle";
  const callbackPaymentMode =
    getSingleParam(params.paymentMode) === "live" ? "live" : "test";
  const reviewResult = getSingleParam(params.reviewResult);
  const product = productCode ? getCommerceProduct(productCode) : undefined;
  const [email, setEmail] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [otherCouponOpen, setOtherCouponOpen] = useState(false);
  const decemberOffer = isPaidAnalysisCode(productCode)
    ? getActiveDecemberOffer(december.isSuccess ? december.data : undefined, productCode)
    : undefined;
  const autoDecember = trpc.commerce.coupons.autoDecember.useMutation();
  type AutoDecemberResult = Awaited<ReturnType<typeof autoDecember.mutateAsync>>;
  const [autoResolution, setAutoResolution] = useState<{
    scope: string;
    result: AutoDecemberResult;
  } | null>(null);
  const [autoErrorScope, setAutoErrorScope] = useState<string | null>(null);
  const autoScope = `${auth.user?.id ?? "guest"}:${productCode ?? ""}:${december.data?.active ?? "unknown"}:${decemberOffer?.state ?? "none"}`;
  const autoResult = auth.isAuthenticated && autoResolution?.scope === autoScope ? autoResolution.result : undefined;
  // A previously applied quote is unusable as soon as the server closes the event.
  const autoQuote = december.data?.active === true && autoResult?.state === "applied" ? autoResult.quote : null;
  const autoMutateAsync = autoDecember.mutateAsync;
  const [autoAttempt, setAutoAttempt] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [returnedFailureChecked, setReturnedFailureChecked] = useState(false);
  const processedReturn = useRef(false);
  const createTossTestCheckout =
    trpc.commerce.checkout.createTossTest.useMutation();
  const createTossLiveCheckout =
    trpc.commerce.checkout.createTossLive.useMutation();
  const completeTossTestCheckout =
    trpc.commerce.checkout.completeTossTest.useMutation();
  const completeTossLiveCheckout =
    trpc.commerce.checkout.completeTossLive.useMutation();
  const completeTossTestFailure =
    trpc.commerce.checkout.completeTossTestFailure.useMutation();
  const completeTossLiveFailure =
    trpc.commerce.checkout.completeTossLiveFailure.useMutation();
  const funnel = trpc.conversionFunnel.track.useMutation();
  const testMode = trpc.commerce.checkout.testMode.useQuery();
  const paidAnalysisPublicEnabled =
    testMode.data?.paidAnalysisPublicEnabled ?? false;
  const tossLiveEnabled = testMode.data?.tossLiveEnabled === true;
  const tossTestEnabled = testMode.data?.tossTestEnabled === true;
  const tossPaymentEnabled = tossLiveEnabled || tossTestEnabled;
  // 심사용 review-only는 공개 유료 분석 gate가 닫힌 상태에서만 기본 경로다.
  // 공개 테스트 운영 중에는 일반 product URL도 persistent Toss test lifecycle으로
  // 들어가며, 심사용 화면은 명시적 review 파라미터로만 유지한다.
  const automaticCardReview = Boolean(
    testMode.data?.tossCardReviewEnabled &&
    isPaidAnalysisCode(productCode) &&
    !paidAnalysisPublicEnabled &&
    !requestedPreviewLifecycle,
  );
  const cardReviewMode = requestedCardReview || automaticCardReview;
  const cardReview = trpc.commerce.checkout.cardReview.useQuery(
    {
      productCode: productCode as
        | "personal_deep"
        | "couple_love_deep"
        | "parent_child_deep"
        | "personal_coaching"
        | "couple_coaching",
    },
    {
      enabled: cardReviewMode && isCardReviewProductCode(productCode),
      retry: false,
    },
  );
  const cardReviewServicePeriod = getCardReviewServicePeriod(productCode);
  const openingCampaignAvailable = isOpeningCampaignAvailable(productCode);
  const refetchDecember = december.refetch;
  useEffect(() => {
    if (!auth.loading) void refetchDecember();
    setCouponCode("");
    setOtherCouponOpen(false);
    setMessage(null);
  }, [auth.user?.id, auth.loading, productCode, refetchDecember]);
  useEffect(() => {
    if (!hydrated || auth.loading || !auth.isAuthenticated || !isPaidAnalysisCode(productCode) || !december.isSuccess || paymentKey || (failureCode && !returnedFailureChecked) || cardReviewMode) return;
    let cancelled = false;
    setAutoResolution(null);
    setAutoErrorScope(null);
    void autoMutateAsync({ productCode }).then((result) => {
      if (!cancelled) setAutoResolution({ scope: autoScope, result });
    }).catch(() => {
      if (!cancelled) setAutoErrorScope(autoScope);
    });
    return () => { cancelled = true; };
  }, [hydrated, auth.loading, auth.isAuthenticated, autoScope, december.isSuccess, paymentKey, failureCode, returnedFailureChecked, cardReviewMode, autoMutateAsync, autoAttempt]);
  const productGuide = isPaidAnalysisCode(productCode)
    ? ANALYSIS_PRODUCT_GUIDES[productCode]
    : undefined;
  const trackPaymentFunnelEvent = (
    eventName: Extract<
      ConversionEventName,
      | "toss_request"
      | "payment_success"
      | "payment_cancelled"
      | "payment_failed"
    >,
    paymentOrderNumber: string,
  ) => {
    if (!isPaidAnalysisCode(productCode)) return;
    void getPaymentConversionScope(paymentOrderNumber)
      .then((paymentScope) =>
        createConversionEventInput({
          eventName,
          productCode,
          scope: `payment-${paymentScope}`,
        }),
      )
      .then((event) => funnel.mutate(event))
      .catch(() => undefined);
  };
  useEffect(() => {
    if (!isPaidAnalysisCode(productCode) || cardReviewMode) return;
    void createConversionEventInput({
      eventName: "checkout_view",
      productCode,
      scope: `checkout-${productCode}`,
    })
      .then((event) => funnel.mutate(event))
      .catch(() => undefined);
  }, [productCode, cardReviewMode]);
  useEffect(() => {
    if (openingCampaignAvailable && december.data?.active === false && autoResult?.state === "inactive") {
      setCouponCode((current) => current || OPENING_CAMPAIGN_COUPON_CODE);
    }
  }, [openingCampaignAvailable, december.data?.active, autoResult?.state]);
  useEffect(() => {
    if (auth.user?.email) setEmail((current) => current || auth.user!.email!);
  }, [auth.user?.email]);
  const otherCouponsAllowed = december.data?.active === false && autoResult?.state === "inactive";
  const manualCouponCode = otherCouponsAllowed && !couponCode.trim().toUpperCase().startsWith("DEC2026-") ? couponCode.trim() : "";
  const couponQuote = trpc.commerce.coupons.preview.useQuery(
    {
      couponCode: manualCouponCode,
      productCode: productCode as
        | "personal_deep"
        | "couple_love_deep"
        | "parent_child_deep",
      listAmountKrw: product?.amountKrw ?? 0,
      email: email.trim() || undefined,
    },
    {
      enabled: Boolean(
        isPaidAnalysisCode(productCode) &&
        auth.isAuthenticated && manualCouponCode &&
        product?.amountKrw,
      ),
    },
  );
  const effectiveQuote = autoQuote ?? (manualCouponCode && couponQuote.isSuccess ? couponQuote.data : null);
  const effectiveCouponCode = effectiveQuote?.code;
  const displayedFinalAmountKrw = effectiveQuote?.finalAmountKrw ?? product?.amountKrw ?? 0;
  const quoteReady = Boolean(auth.isAuthenticated && autoResult && (autoResult.state !== "applied" || autoQuote) && !paymentKey && (!failureCode || returnedFailureChecked) && !autoDecember.isPending && !(manualCouponCode && (!couponQuote.isSuccess || couponQuote.isFetching)));
  const paymentDisabledReason = processing
    ? "결제 결과를 확인하고 있습니다. 다시 결제하지 마세요."
    : testMode.isLoading ? "결제 연결 상태를 확인하고 있습니다."
    : !tossPaymentEnabled ? "결제 연결이 꺼져 있어 결제를 진행할 수 없습니다. 실제 청구와 이용권 발급은 발생하지 않습니다."
    : !paidAnalysisPublicEnabled ? "이 상품은 결제 오픈 준비 중입니다."
    : auth.loading ? "로그인 상태를 확인하고 있습니다."
    : !auth.isAuthenticated ? "로그인이 필요합니다. 카카오 로그인 후 이 상품의 자동 할인 자격과 최종 금액을 확인해 주세요."
    : december.isError ? "이벤트 기간을 확인하지 못했습니다. 다시 확인해 주세요."
    : autoErrorScope === autoScope ? "자동 할인 자격을 확인하지 못했습니다. 다시 확인해 주세요."
    : autoResult?.state === "reserved" ? "이 상품의 쿠폰이 기존 주문에 예약되어 있습니다. 마이페이지에서 기존 결제 결과를 먼저 확인해 주세요."
    : !quoteReady || december.isLoading ? "자동 할인 자격과 결제 금액을 확인하고 있습니다."
    : Platform.OS !== "web" ? "토스 결제창은 웹앱에서 이용해 주세요."
    : null;
  const summaryAmountKnown = quoteReady && autoResult?.state !== "reserved";
  const checkoutScrollStyle = [styles.scroll, { paddingBottom: Math.max(insets.bottom, 24) + 64 }];
  const handleCheckoutLogin = () => {
    if (!startKakaoLogin(`/commerce-checkout?product=${productCode}${channel === "web" ? "&channel=web" : ""}`)) {
      setMessage("카카오 로그인은 휴심컬러 웹앱에서 이용해 주세요.");
    }
  };

  const moveToAnalysis = async (grant: {
    productCode: CommerceProductCode;
    accessToken: string;
    expiresAt: string;
  }) => {
    await saveCommerceStartGrant(grant);
    if (productCode === "personal_deep") {
      router.replace("/(tabs)/premium-info" as any);
      return;
    }
    if (
      productCode === "couple_love_deep" ||
      productCode === "parent_child_deep"
    ) {
      // 구 callback의 relationType은 호환용으로만 파싱한다. 새 관계/역할의 원천은 결제 후 entitlement별 setup이다.
      router.replace({
        pathname: "/(tabs)/relationship-setup",
        params: { product: productCode },
      } as any);
      return;
    }
    throw new Error("ANALYSIS_PRODUCT_ROUTE_UNAVAILABLE");
  };

  useEffect(() => {
    if (
      cardReviewMode ||
      !paymentKey ||
      !orderNumber ||
      !Number.isInteger(amount) ||
      amount < 0 ||
      processedReturn.current ||
      !isPaidAnalysisCode(productCode)
    )
      return;
    processedReturn.current = true;
    setProcessing(true);
    const completeCheckout =
      callbackPaymentMode === "live"
        ? completeTossLiveCheckout
        : completeTossTestCheckout;
    completeCheckout
      .mutateAsync({ paymentKey, orderNumber, amountKrw: amount })
      .then(async (result) => {
        if (!result.startGrant) throw new Error("PAYMENT_GRANT_NOT_ISSUED");
        trackPaymentFunnelEvent("payment_success", orderNumber);
        await moveToAnalysis(result.startGrant);
      })
      .catch(() =>
        setMessage(
          "결제 승인 확인에 실패했습니다. 동일 결제를 다시 요청하지 말고 관리자에게 주문번호를 알려 주세요.",
        ),
      )
      .finally(() => setProcessing(false));
  }, [
    cardReviewMode,
    callbackPaymentMode,
    paymentKey,
    orderNumber,
    amount,
    productCode,
  ]);

  useEffect(() => {
    if (
      cardReviewMode ||
      paymentKey ||
      !failureCode ||
      !orderNumber ||
      processedReturn.current ||
      !isPaidAnalysisCode(productCode)
    )
      return;
    processedReturn.current = true;
    setProcessing(true);
    const completeFailedCheckout =
      callbackPaymentMode === "live"
        ? completeTossLiveFailure
        : completeTossTestFailure;
    completeFailedCheckout
      .mutateAsync({
        orderNumber,
        errorCode: failureCode,
        errorMessage: failureMessage,
      })
      .then((result) => {
        trackPaymentFunnelEvent(
          result.status === "cancelled"
            ? "payment_cancelled"
            : "payment_failed",
          orderNumber,
        );
        setReturnedFailureChecked(true);
        setMessage(
          result.status === "cancelled"
            ? "결제가 취소되었습니다. 사용 예약된 쿠폰이 있었다면 다시 사용할 수 있습니다."
            : "결제에 실패했습니다. 사용 예약된 쿠폰이 있었다면 다시 사용할 수 있습니다.",
        );
      })
      .catch(() =>
        setMessage(
          "결제 결과를 확인하지 못했습니다. 동일 결제를 다시 요청하지 말고 관리자에게 주문번호를 알려 주세요.",
        ),
      )
      .finally(() => {
        setProcessing(false);
        void refetchDecember();
      });
  }, [
    cardReviewMode,
    callbackPaymentMode,
    paymentKey,
    failureCode,
    failureMessage,
    orderNumber,
    productCode,
  ]);

  const requestPayment = async () => {
    if (!isPaidAnalysisCode(productCode) || !product) return;
    if (paymentDisabledReason) {
      setMessage(paymentDisabledReason);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setMessage("결과와 주문 확인에 사용할 이메일을 입력해 주세요.");
      return;
    }
    if (Platform.OS !== "web") {
      setMessage("토스 결제창은 현재 웹 환경에서만 연결되어 있습니다.");
      return;
    }
    setProcessing(true);
    setMessage(null);
    let funnelOrderNumber: string | null = null;
    try {
      // No code entry or claim step: only this account/product is resolved again.
      const freshAuto = await autoMutateAsync({ productCode });
      setAutoResolution({ scope: autoScope, result: freshAuto });
      const freshQuote = freshAuto.state === "applied" ? freshAuto.quote : null;
      if (freshAuto.state === "reserved" || (freshAuto.state === "applied" && !freshQuote) || freshAuto.state !== autoResult?.state || freshQuote?.code !== autoQuote?.code || (freshQuote && freshQuote.finalAmountKrw !== displayedFinalAmountKrw)) {
        throw new Error("CHECKOUT_QUOTE_CHANGED");
      }
      const paymentMode = tossLiveEnabled ? "live" : "test";
      const checkoutInput = {
        productCode,
        email: email.trim(),
        idempotencyKey: getIdempotencyKey(),
        couponCode: freshQuote?.code ?? effectiveCouponCode,
        channel,
      };
      const checkout =
        paymentMode === "live"
          ? await createTossLiveCheckout.mutateAsync(checkoutInput)
          : await createTossTestCheckout.mutateAsync(checkoutInput);
      if (checkout.finalAmountKrw !== displayedFinalAmountKrw) {
        await december.refetch();
        if (manualCouponCode) await couponQuote.refetch();
        throw new Error("CHECKOUT_QUOTE_CHANGED");
      }
      if (checkout.status === "paid") {
        if (!checkout.startGrant) throw new Error("COUPON_GRANT_NOT_ISSUED");
        trackPaymentFunnelEvent("payment_success", checkout.orderNumber);
        await moveToAnalysis(checkout.startGrant);
        return;
      }
      funnelOrderNumber = checkout.orderNumber;
      trackPaymentFunnelEvent("toss_request", checkout.orderNumber);
      const TossPayments = await loadTossPaymentsScript();
      const tossPayments = TossPayments(checkout.tossClientKey);
      const payment = tossPayments.payment({ customerKey: "ANONYMOUS" });
      const origin = window.location.origin;
      const baseParams = new URLSearchParams({
        product: productCode,
        paymentMode,
        ...(relationType && productCode !== "couple_love_deep"
          ? { relationType }
          : {}),
        ...(channel === "web" ? { channel } : {}),
        ...(paymentMode === "test" && requestedPreviewLifecycle
          ? { testLifecycle: "toss-test-lifecycle" }
          : {}),
      }).toString();
      await payment.requestPayment({
        method: "CARD",
        amount: { currency: "KRW", value: checkout.finalAmountKrw },
        orderId: checkout.orderNumber,
        orderName: checkout.productName,
        customerEmail: email.trim(),
        successUrl: `${origin}/commerce-checkout?${baseParams}`,
        failUrl: `${origin}/commerce-checkout?${baseParams}`,
        card: { flowMode: "DEFAULT" },
        windowTarget: "self",
      });
    } catch (error) {
      if (funnelOrderNumber) {
        trackPaymentFunnelEvent("payment_failed", funnelOrderNumber);
      }
      setMessage(
        error instanceof Error && error.message === "CHECKOUT_QUOTE_CHANGED"
          ? "쿠폰 상태 또는 결제 금액이 변경되었습니다. 금액을 다시 확인해 주세요. 결제창은 열지 않았습니다."
          : error instanceof Error && error.message.includes("COUPON")
          ? "자동 할인 자격 또는 쿠폰 상태가 변경되었습니다. 금액을 다시 확인해 주세요."
          : "결제를 준비하지 못했습니다. 잠시 후 다시 시도해 주세요.",
      );
      void refetchDecember();
      setAutoAttempt((attempt) => attempt + 1);
    } finally {
      setProcessing(false);
    }
  };

  const requestCardReviewPayment = async () => {
    if (!cardReview.data || Platform.OS !== "web") {
      setMessage(
        "심사용 Toss 테스트 결제창은 현재 웹 환경에서만 연결되어 있습니다.",
      );
      return;
    }
    setProcessing(true);
    setMessage(null);
    try {
      const TossPayments = await loadTossPaymentsScript();
      const tossPayments = TossPayments(cardReview.data.tossClientKey);
      const payment = tossPayments.payment({ customerKey: "ANONYMOUS" });
      const origin = window.location.origin;
      const baseParams = new URLSearchParams({
        product: cardReview.data.productCode,
        ...(relationType && productCode !== "couple_love_deep"
          ? { relationType }
          : {}),
        ...(channel === "web" ? { channel } : {}),
        review: "toss-card-review",
        reviewResult: "returned",
      }).toString();
      await payment.requestPayment({
        method: "CARD",
        amount: { currency: "KRW", value: cardReview.data.amountKrw },
        orderId: cardReview.data.orderNumber,
        orderName: cardReview.data.productName,
        customerEmail: cardReview.data.customerEmail,
        successUrl: `${origin}/commerce-checkout?${baseParams}`,
        failUrl: `${origin}/commerce-checkout?${baseParams}`,
        card: { flowMode: "DEFAULT" },
        windowTarget: "self",
      });
    } catch {
      setMessage(
        "심사용 Toss 테스트 결제창을 열지 못했습니다. 결제 승인이나 주문 생성은 수행되지 않았습니다.",
      );
    } finally {
      setProcessing(false);
    }
  };

  // Coaching remains unavailable to the ordinary app checkout. It can render
  // only after the explicit review-only switch has selected its read-only
  // configuration above.
  const canRenderCardReview =
    cardReviewMode && isCardReviewProductCode(productCode);
  if (!hydrated) {
    return (
      <ScreenContainer>
        <View style={styles.center}>
          <ActivityIndicator />
          <Text style={styles.message}>결제 정보를 확인하고 있습니다.</Text>
        </View>
      </ScreenContainer>
    );
  }
  if ((!isPaidAnalysisCode(productCode) && !canRenderCardReview) || !product) {
    return (
      <ScreenContainer>
        <View style={styles.center}>
          <Text style={styles.message}>
            결제할 분석 상품을 먼저 선택해 주세요.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  if (cardReviewMode && reviewResult) {
    return (
      <ScreenContainer>
        <View style={styles.center}>
          <Text style={styles.title}>심사용 Toss 테스트 확인 완료</Text>
          <Text style={styles.reviewNotice}>
            이 화면은 카드사 심사용 결제창 확인 전용입니다. 결제 승인, 주문
            생성, 이용권 발급, 분석 시작은 수행하지 않았습니다.
          </Text>
          <Pressable
            onPress={() => router.replace("/(tabs)/index" as any)}
            style={styles.back}
          >
            <Text style={styles.backText}>홈으로 돌아가기</Text>
          </Pressable>
        </View>
      </ScreenContainer>
    );
  }

  if (cardReviewMode) {
    if (cardReview.isLoading) {
      return (
        <ScreenContainer>
          <View style={styles.center}>
            <ActivityIndicator color="#3f7b52" />
          </View>
        </ScreenContainer>
      );
    }
    if (!cardReview.data) {
      return (
        <ScreenContainer>
          <View style={styles.center}>
            <Text style={styles.message}>
              심사용 Toss 테스트 결제창은 현재 열 수 없습니다.
            </Text>
            <Pressable
              onPress={() => router.replace("/(tabs)/index" as any)}
              style={styles.back}
            >
              <Text style={styles.backText}>홈으로 돌아가기</Text>
            </Pressable>
          </View>
        </ScreenContainer>
      );
    }
    return (
      <ScreenContainer edges={["top", "left", "right"]}>
        <ScrollView contentContainerStyle={checkoutScrollStyle}>
          <Text style={styles.eyebrow}>TOSS PAYMENTS CARD REVIEW</Text>
          <Text style={styles.title}>{cardReview.data.productName}</Text>
          <Text style={styles.price}>
            {cardReview.data.amountKrw.toLocaleString()}원
          </Text>
          <View style={styles.servicePeriodCard}>
            <Text style={styles.servicePeriodTitle}>서비스 제공기간</Text>
            <Text style={styles.servicePeriodText}>
              {cardReviewServicePeriod}
            </Text>
            <Pressable
              onPress={() => Linking.openURL(REFUND_POLICY_URL)}
              accessibilityRole="link"
              accessibilityLabel="환불정책 확인하기"
            >
              <Text style={styles.policyLink}>환불정책 확인</Text>
            </Pressable>
          </View>
          <Text style={styles.reviewNotice}>
            카드사 심사용 Toss 테스트 결제창입니다. 실제 청구, 고객·주문·결제
            데이터 생성, 이용권 발급, 분석 시작은 수행하지 않습니다.
          </Text>
          {message ? <Text style={styles.error}>{message}</Text> : null}
          <Pressable
            disabled={processing}
            onPress={requestCardReviewPayment}
            style={({ pressed }) => [
              styles.button,
              processing && styles.buttonDisabled,
              pressed && !processing && { opacity: 0.86 },
            ]}
          >
            {processing ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <Text style={styles.buttonText}>Toss 테스트 결제창 열기</Text>
            )}
          </Pressable>
          <Pressable onPress={() => router.back()} style={styles.back}>
            <Text style={styles.backText}>이전으로 돌아가기</Text>
          </Pressable>
        </ScrollView>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer edges={["top", "left", "right"]}>
      <ScrollView
        testID="commerce-checkout-scroll"
        contentContainerStyle={checkoutScrollStyle}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.eyebrow}>결제금액 확인</Text>
        <Text style={styles.title}>{product.name}</Text>
        <View style={styles.statusCard} testID="checkout-payment-status" accessibilityLiveRegion="polite">
          <Text style={styles.servicePeriodTitle}>{testMode.isLoading ? "결제 연결 확인 중" : !tossPaymentEnabled ? "결제 연결 안 됨" : !paidAnalysisPublicEnabled ? "결제 오픈 준비 중" : tossLiveEnabled ? "토스페이먼츠 실제 결제" : "토스 테스트 결제"}</Text>
          <Text style={styles.servicePeriodText}>
            {testMode.isLoading ? "연결 상태 확인 전에는 결제할 수 없습니다."
              : !tossPaymentEnabled ? "현재 결제 서비스가 연결되어 있지 않습니다. 금액 안내만 확인할 수 있으며 실제 청구와 이용권 발급은 발생하지 않습니다."
              : !paidAnalysisPublicEnabled ? "결제는 아직 열리지 않았습니다. 아래에서 금액과 이용 절차를 확인할 수 있습니다."
              : tossLiveEnabled ? "결제 승인 시 실제 청구가 발생합니다. 승인된 주문에만 검사 이용권이 발급됩니다."
              : "토스 테스트 결제가 연결되어 있습니다. 테스트 결제이며 실제 청구는 발생하지 않습니다."}
          </Text>
          <Text style={styles.servicePeriodText}>결제 승인 확인 후에만 나이·프로필 또는 두 사람의 관계·역할을 입력합니다.</Text>
        </View>
        <View style={styles.summaryCard} testID="checkout-amount-summary" accessibilityLiveRegion="polite">
          <Text style={styles.productGuideTitle}>{summaryAmountKnown ? "최종 결제금액" : "결제 전 금액 안내"}</Text>
          <View style={styles.summaryRow}><Text style={styles.summaryLabel}>정가</Text><Text style={styles.summaryValue}>{formatDecemberKrw(product.amountKrw ?? 0)}</Text></View>
          <View style={styles.summaryRow}><Text style={styles.summaryLabel}>할인액</Text><Text style={styles.summaryValue}>{summaryAmountKnown ? formatDecemberKrw(effectiveQuote?.discountAmountKrw ?? 0) : "자격 확인 후 확정"}</Text></View>
          <View style={styles.summaryRow}><Text style={styles.summaryLabel}>최종 결제금액</Text><Text style={styles.summaryFinal}>{summaryAmountKnown ? formatDecemberKrw(displayedFinalAmountKrw) : autoResult?.state === "reserved" ? "기존 주문 확인 필요" : "로그인·자격 확인 후 확정"}</Text></View>
          {!summaryAmountKnown && !autoResult && decemberOffer ? <Text style={styles.openingCampaignPrompt}>자격 회원 행사가 {formatDecemberKrw(decemberOffer.finalAmountKrw)} · 정가 대비 {formatDecemberKrw(decemberOffer.listAmountKrw - decemberOffer.finalAmountKrw)} 할인. 로그인 후 해당 상품의 자격을 확인합니다.</Text> : null}
          {autoResult?.state === "applied" && autoQuote ? <Text style={styles.openingCampaignText}>12월 행사 자동 적용 · 다른 쿠폰과 중복 적용되지 않습니다.</Text> : null}
          {autoResult?.state === "used" ? <Text style={styles.openingCampaignPrompt}>이 상품의 12월 할인은 이미 사용했습니다. 재발급되지 않으며 이번 주문은 정가 {formatDecemberKrw(product.amountKrw ?? 0)}입니다. 기존 이용권·결과는 마이페이지에서 확인할 수 있습니다.</Text> : null}
          {autoResult?.state === "reserved" ? <Text style={styles.couponError}>기존 주문에서 이 상품의 할인이 예약되어 있습니다. 새 결제는 중복 진행하지 않습니다. 정가 {formatDecemberKrw(product.amountKrw ?? 0)}이며, 새 주문의 할인액·최종 금액은 기존 결제 결과 확인 후 확정됩니다.</Text> : null}
          {autoResult?.state === "inactive" ? <Text style={styles.openingCampaignPrompt}>{december.data?.active ? "이 상품은 행사 자동 적용 대상이 아닙니다." : "12월 행사 기간이 아닙니다."} 행사 할인 0원 · 정가 적용{manualCouponCode ? " (별도 쿠폰 적용 금액은 위 요약 참조)" : ""}.</Text> : null}
        </View>
        {!auth.loading && !auth.isAuthenticated ? <View style={styles.statusCard} testID="checkout-login-required">
          <Text style={styles.servicePeriodTitle}>로그인이 필요합니다</Text>
          <Text style={styles.servicePeriodText}>별도 쿠폰 받기나 코드 입력 없이, 로그인 후 선택한 상품의 할인 자격을 자동 확인합니다.</Text>
          <Pressable onPress={handleCheckoutLogin} accessibilityRole="button" testID="checkout-kakao-login" style={styles.loginButton}><Text style={styles.loginButtonText}>카카오 로그인 후 금액 확인</Text></Pressable>
        </View> : null}
        {auth.isAuthenticated && (autoErrorScope === autoScope || december.isError) ? <Pressable testID="checkout-auto-discount-retry" accessibilityRole="button" onPress={() => { void refetchDecember(); setAutoAttempt((attempt) => attempt + 1); }}><Text style={styles.policyLink}>자동 할인 자격 다시 확인</Text></Pressable> : null}
        {autoResult?.state === "reserved" || autoResult?.state === "used" ? <Pressable onPress={() => router.push("/my-page" as any)} accessibilityRole="link"><Text style={styles.policyLink}>기존 주문·이용권·결과 확인</Text></Pressable> : null}
        {productGuide ? (
          <View style={styles.productGuideCard}>
            <Text style={styles.productGuideTitle}>
              이 분석에서 확인하는 내용
            </Text>
            {productGuide.map((item) => (
              <Text key={item} style={styles.productGuideItem}>
                • {item}
              </Text>
            ))}
          </View>
        ) : null}
        <View style={styles.servicePeriodCard}>
          <Text style={styles.servicePeriodTitle}>서비스 제공기간</Text>
          <Text style={styles.servicePeriodText}>
            {ANALYSIS_SERVICE_PERIOD}
          </Text>
          <Pressable
            onPress={() => Linking.openURL(REFUND_POLICY_URL)}
            accessibilityRole="link"
            accessibilityLabel="환불정책 확인하기"
          >
            <Text style={styles.policyLink}>환불정책 확인</Text>
          </Pressable>
        </View>
        <Text style={styles.label}>주문 확인 이메일</Text>
        <Text style={styles.emailHelp}>
          주문 확인과 완성된 PDF 리포트를 받을 이메일입니다.
        </Text>
        <TextInput
          style={styles.input}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          placeholder="name@example.com"
          placeholderTextColor="#94887C"
        />
        {decemberOffer ? <Text style={styles.emailHelp}>12월 31일까지 (한국시간) · 계정당 상품별 1회 · 행사 기간 내 결제 완료 · 다른 쿠폰 중복 불가</Text> : null}
        {openingCampaignAvailable && otherCouponsAllowed && (
          <View style={styles.openingCampaignCard}>
            <Text style={styles.openingCampaignTitle}>오픈 기념 20% 할인</Text>
            <Text style={styles.openingCampaignDeadline}>10월 30일까지</Text>
            <Text style={styles.openingCampaignText}>
              회원·비회원 동일 · 결제 시 자동 적용
            </Text>
            <Text style={styles.openingCampaignPrompt}>오프라인 코칭 제외</Text>
          </View>
        )}
        {otherCouponsAllowed ? <View>
          <Pressable onPress={() => setOtherCouponOpen((open) => !open)} accessibilityRole="button" accessibilityState={{ expanded: otherCouponOpen }} testID="checkout-other-coupon-toggle"><Text style={styles.policyLink}>별도 쿠폰 {otherCouponOpen ? "접기" : "펼치기"}</Text></Pressable>
          {otherCouponOpen ? <>
            <Text style={styles.emailHelp}>12월 행사 외 기존 쿠폰만 사용할 수 있습니다. 중복 적용되지 않습니다.</Text>
            <TextInput style={styles.input} testID="checkout-other-coupon-input" value={couponCode} onChangeText={(value) => { setCouponCode(value); setMessage(null); }} autoCapitalize="characters" placeholder="별도 쿠폰 코드" placeholderTextColor="#94887C" />
          </> : null}
        </View> : null}
        {otherCouponOpen && couponCode.trim().toUpperCase().startsWith("DEC2026-") ? <Text style={styles.couponError}>12월 행사는 코드 입력 없이 자동 적용됩니다. 행사 코드는 수동 입력할 수 없습니다.</Text> : null}
        {couponQuote.isError && manualCouponCode ? (
          <Text style={styles.couponError}>
            별도 쿠폰을 적용할 수 없습니다. 코드를 지우거나 조건을 확인해 주세요.
          </Text>
        ) : null}
        {message ? <Text style={styles.error}>{message}</Text> : null}
        {paymentDisabledReason ? <Text style={styles.disabledReason} testID="checkout-payment-disabled-reason" accessibilityLiveRegion="polite">{paymentDisabledReason}</Text> : null}
        <Pressable
          testID="checkout-payment-button"
          accessibilityRole="button"
          accessibilityState={{ disabled: Boolean(paymentDisabledReason), busy: processing }}
          accessibilityHint={paymentDisabledReason ?? "표시된 최종 결제금액으로 토스 결제창을 엽니다."}
          disabled={Boolean(paymentDisabledReason)}
          onPress={requestPayment}
          style={({ pressed }) => [
            styles.button,
            Boolean(paymentDisabledReason) && styles.buttonDisabled,
            pressed && !paymentDisabledReason && { opacity: 0.86 },
          ]}
        >
          {processing ? (
            <ActivityIndicator color="#FFF" />
          ) : (
            <Text style={styles.buttonText}>
              {testMode.isLoading ? "결제 연결 확인 중"
                : !tossPaymentEnabled ? "결제 연결 안 됨"
                : !paidAnalysisPublicEnabled ? "결제 오픈 준비 중"
                : !auth.isAuthenticated ? "로그인 후 결제금액 확인"
                : autoResult?.state === "reserved" ? "기존 결제 결과 확인 필요"
                : !quoteReady ? "할인·금액 확인 중"
                : tossLiveEnabled
                ? `${displayedFinalAmountKrw.toLocaleString()}원 · 토스페이먼츠 결제하기`
                : tossTestEnabled
                  ? `${displayedFinalAmountKrw.toLocaleString()}원 · 토스 테스트 결제하기`
                  : "결제 연결 안 됨"}
            </Text>
          )}
        </Pressable>
        <Pressable onPress={() => router.back()} style={styles.back}>
          <Text style={styles.backText}>이전으로 돌아가기</Text>
        </Pressable>
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, padding: 24, backgroundColor: "#F8F3EA" },
  statusCard: { backgroundColor: "#EFF6EE", borderColor: "#B4CCB3", borderWidth: 1, borderRadius: 14, padding: 14, marginTop: 14, marginBottom: 14, gap: 4 },
  summaryCard: { backgroundColor: "#FFFDF9", borderColor: "#D9C7AE", borderWidth: 1, borderRadius: 14, padding: 16, marginBottom: 16, gap: 12 },
  summaryRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 },
  summaryLabel: { color: "#66594E", fontSize: 13, lineHeight: 20 },
  summaryValue: { color: "#3C312A", fontSize: 15, lineHeight: 22, fontWeight: "700" },
  summaryFinal: { color: "#705330", fontSize: 18, lineHeight: 26, fontWeight: "900", flexShrink: 1 },
  loginButton: { backgroundColor: "#FEE500", borderRadius: 12, minHeight: 48, paddingHorizontal: 12, paddingVertical: 12, alignItems: "center", justifyContent: "center", marginTop: 8 },
  loginButtonText: { color: "#3B3422", fontSize: 14, lineHeight: 21, fontWeight: "800", textAlign: "center" },
  disabledReason: { color: "#6D6258", fontSize: 13, lineHeight: 20, marginTop: 18, marginBottom: 8 },
  center: {
    flex: 1,
    padding: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  eyebrow: {
    color: "#8B6B4A",
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 0.8,
    marginTop: 16,
  },
  title: {
    color: "#2D2420",
    fontSize: 25,
    fontWeight: "800",
    marginTop: 10,
    textAlign: "center",
  },
  price: {
    color: "#7D5E38",
    fontSize: 20,
    fontWeight: "800",
    marginTop: 8,
    textAlign: "center",
  },
  priceGroup: { alignItems: "center", marginTop: 8, gap: 1 },
  regularPrice: {
    color: "#8B7054",
    fontSize: 13,
    fontWeight: "700",
    textDecorationLine: "line-through",
  },
  discountPrice: {
    color: "#7D5E38",
    fontSize: 22,
    lineHeight: 29,
    fontWeight: "900",
  },
  notice: {
    color: "#6D6258",
    fontSize: 14,
    lineHeight: 22,
    marginTop: 18,
    marginBottom: 28,
  },
  reviewNotice: {
    color: "#5C4B3E",
    fontSize: 14,
    lineHeight: 22,
    marginTop: 18,
    marginBottom: 28,
    textAlign: "center",
  },
  productGuideCard: {
    backgroundColor: "#F7F1E8",
    borderColor: "#D9C7AE",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginBottom: 4,
    gap: 5,
  },
  productGuideTitle: {
    color: "#654C35",
    fontSize: 14,
    fontWeight: "800",
    marginBottom: 3,
  },
  productGuideItem: { color: "#66594E", fontSize: 13, lineHeight: 20 },
  servicePeriodCard: {
    backgroundColor: "#EFF6EE",
    borderColor: "#B4CCB3",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginTop: 14,
    marginBottom: 22,
  },
  servicePeriodTitle: { color: "#3D6645", fontSize: 14, fontWeight: "800" },
  servicePeriodText: {
    color: "#4D594D",
    fontSize: 13,
    lineHeight: 20,
    marginTop: 5,
  },
  policyLink: {
    color: "#3F7B52",
    fontSize: 13,
    fontWeight: "800",
    textDecorationLine: "underline",
    marginTop: 8,
  },
  label: { color: "#3C312A", fontSize: 15, fontWeight: "700", marginBottom: 9 },
  emailHelp: {
    color: "#76675A",
    fontSize: 12,
    lineHeight: 18,
    marginTop: -4,
    marginBottom: 8,
  },
  optional: { color: "#897D72", fontSize: 13, fontWeight: "400" },
  input: {
    backgroundColor: "#FFFDF9",
    borderColor: "#D9CDBF",
    borderWidth: 1,
    borderRadius: 12,
    color: "#2D2420",
    fontSize: 16,
    paddingHorizontal: 14,
    paddingVertical: 14,
    marginBottom: 20,
  },
  openingCampaignCard: {
    backgroundColor: "#FFF7DA",
    borderColor: "#E4C978",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginBottom: 13,
    gap: 6,
  },
  openingCampaignTitle: { color: "#75561B", fontSize: 14, fontWeight: "800" },
  openingCampaignDeadline: {
    color: "#5E4512",
    fontSize: 22,
    lineHeight: 28,
    fontWeight: "900",
  },
  openingCampaignText: {
    color: "#8D6B25",
    fontSize: 12,
    lineHeight: 18,
    fontWeight: "800",
  },
  openingCampaignPrompt: { color: "#806F50", fontSize: 12, lineHeight: 18 },
  couponQuote: {
    backgroundColor: "#EFF6EE",
    borderColor: "#B4CCB3",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: -8,
    marginBottom: 16,
    gap: 4,
  },
  couponQuoteTitle: { color: "#3D6645", fontSize: 13, fontWeight: "800" },
  couponQuoteText: { color: "#4D594D", fontSize: 12, lineHeight: 18 },
  couponError: {
    color: "#9D3A34",
    fontSize: 13,
    lineHeight: 19,
    marginTop: -8,
    marginBottom: 16,
  },
  error: { color: "#9D3A34", fontSize: 14, lineHeight: 21, marginBottom: 16 },
  button: {
    backgroundColor: "#8BAF8B",
    alignItems: "center",
    borderRadius: 14,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 17,
    marginTop: 10,
  },
  buttonDisabled: { backgroundColor: "#B9B0A6" },
  buttonText: { color: "#FFF", fontSize: 16, lineHeight: 24, fontWeight: "800", textAlign: "center" },
  back: { alignItems: "center", paddingVertical: 18 },
  backText: { color: "#796B5D", fontSize: 14, fontWeight: "600" },
  message: { color: "#5C4B3E", fontSize: 16, textAlign: "center" },
});
