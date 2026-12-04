import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";

const read = (name: string) => readFileSync(`${process.cwd()}/${name}`, "utf8");
const checkoutSource = read("app/(tabs)/commerce-checkout.tsx");
const personalSource = read("app/(tabs)/premium-info.tsx");
type Element = { type: any; props: Record<string, any> };
const jsx = (type: any, props: any): Element => ({ type, props });
function flatten(value: any): Element[] {
  if (Array.isArray(value)) return value.flatMap(flatten);
  if (!value || typeof value !== "object" || !("type" in value)) return [];
  if (typeof value.type === "function") return flatten(value.type(value.props));
  return [value, ...flatten(value.props.children)];
}
function text(value: any): string {
  if (Array.isArray(value)) return value.map(text).join("");
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (!value || typeof value !== "object") return "";
  if (typeof value.type === "function") return text(value.type(value.props));
  return text(value.props.children);
}
const products = {
  personal_deep: { code: "personal_deep", name: "개인 심화분석", amountKrw: 29000 },
  couple_love_deep: { code: "couple_love_deep", name: "부부·연인", amountKrw: 59000 },
  parent_child_deep: { code: "parent_child_deep", name: "부모·자녀", amountKrw: 39000 },
};
const offer = { productCode: "personal_deep", couponCode: "DEC2026-PERSONAL", listAmountKrw: 29000, finalAmountKrw: 9900, discountType: "fixed", discountValue: 19100, state: "issued" };
const quote = { couponId: 1, code: "DEC2026-PERSONAL", discountType: "fixed", discountValue: 19100, discountAmountKrw: 19100, finalAmountKrw: 9900 };

type HarnessOptions = { product?: keyof typeof products; authenticated?: boolean; state?: "applied" | "used" | "reserved" | "inactive"; active?: boolean; test?: boolean; live?: boolean; publicEnabled?: boolean; autoError?: boolean; grant?: any; delivery?: any; started?: boolean; cards?: any[]; selectedColors?: any[] };
/** Stateful hook harness: runs the actual UI/effects without browser, backend, DB or SDK. */
function harness(source = checkoutSource, options: HarnessOptions = {}) {
  let stateIndex = 0;
  const state: any[] = [];
  const effects: Array<{ deps?: any[]; cleanup?: any }> = [];
  let queued: Array<() => void> = [];
  let dirty = true;
  const react = {
    useState: (initial: any) => {
      const index = stateIndex++;
      if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
      return [state[index], (next: any) => {
        const value = typeof next === "function" ? next(state[index]) : next;
        if (!Object.is(value, state[index])) { state[index] = value; dirty = true; }
      }];
    },
    useRef: (initial: any) => {
      const index = stateIndex++;
      state[index] ??= { current: initial };
      return state[index];
    },
    useEffect: (callback: () => any, deps?: any[]) => {
      const index = stateIndex++;
      const previous = effects[index];
      if (!previous || !deps || deps.some((dep, i) => !Object.is(dep, previous.deps?.[i]))) {
        effects[index] = { deps };
        queued.push(() => { previous?.cleanup?.(); effects[index].cleanup = callback(); });
      }
    },
  };
  const query = (data: any) => ({ data, isSuccess: true, isError: false, isLoading: false, isFetching: false, refetch: vi.fn(async () => ({ data })) });
  const params = { product: options.product ?? "personal_deep" };
  const status = query({ active: options.active ?? true, startsAt: "2026-12-01T00:00:00+09:00", endsAt: "2027-01-01T00:00:00+09:00", offers: Object.values(products).map((product) => ({ ...offer, productCode: product.code })) });
  const amounts = (code: keyof typeof products, state = options.state ?? "applied") => {
    const listAmountKrw = products[code].amountKrw;
    const finalAmountKrw = state === "applied" ? (code === "personal_deep" ? 9900 : code === "couple_love_deep" ? 23600 : 15600) : listAmountKrw;
    const discountAmountKrw = listAmountKrw - finalAmountKrw;
    return { state, listAmountKrw, discountAmountKrw, finalAmountKrw, quote: state === "applied" ? { ...quote, discountAmountKrw, finalAmountKrw } : null };
  };
  const auto = { mutateAsync: vi.fn(async (input: any) => {
    if (options.autoError) throw new Error("unavailable");
    return amounts(input.productCode);
  }), isPending: false };
  const preview = vi.fn(() => query(undefined));
  const createTest = { mutateAsync: vi.fn<(input: any) => Promise<any>>(async (_input: any) => { throw new Error("NO_PAYMENT_ALLOWED_IN_UI_TEST"); }) };
  const createLive = { mutateAsync: vi.fn<(input: any) => Promise<any>>(async (_input: any) => { throw new Error("NO_PAYMENT_ALLOWED_IN_UI_TEST"); }) };
  const mutation = { mutateAsync: vi.fn(async () => ({})), mutate: vi.fn() };
  const auth = { isAuthenticated: options.authenticated ?? true, loading: false, user: options.authenticated === false ? null : { id: 12, email: "member@example.com" } };
  const login = vi.fn(() => true);
  const replace = vi.fn();
  const push = vi.fn();
  const getStartGrant = vi.fn(async () => options.grant ?? null);
  const getDelivery = vi.fn(async () => options.delivery ?? null);
  const getStored = vi.fn(async (key: string) => key === "premiumSelectedCards" ? JSON.stringify(options.cards ?? []) : key === "premiumSelectedColors" ? JSON.stringify(options.selectedColors ?? []) : null);
  const native = Object.fromEntries(["ActivityIndicator", "KeyboardAvoidingView", "Pressable", "ScrollView", "Text", "TextInput", "TouchableOpacity", "View"].map((name) => [name, name]));
  const modules: Record<string, any> = {
    zod: { z }, react, "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": { ...native, Platform: { OS: "web" }, Linking: { openURL: vi.fn() }, StyleSheet: { create: (styles: any) => styles } },
    "expo-router": { useRouter: () => ({ replace, push, back: vi.fn() }), useLocalSearchParams: () => params },
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ bottom: 0 }) },
    "@/components/screen-container": { ScreenContainer: "ScreenContainer" },
    "@/components/december-event-banner": { formatDecemberKrw: (value: number) => `${value.toLocaleString("ko-KR")}원`, getActiveDecemberOffer: (data: any, code: string) => data?.active ? data.offers.find((item: any) => item.productCode === code) : undefined },
    "@/shared/commerce": { getCommerceProduct: (code: keyof typeof products) => products[code], isPaidAnalysisProduct: (code: string) => code in products },
    "@/lib/commerce-access": { saveCommerceStartGrant: vi.fn(), getCommerceStartGrant: getStartGrant, getCommerceAnalysisDelivery: getDelivery, hasCommerceAnalysisStarted: vi.fn(async () => options.started ?? false), markCommerceAnalysisStarted: vi.fn(), removeCommerceStartGrant: vi.fn(), saveCommerceAnalysisDelivery: vi.fn() },
    "@/lib/conversion-tracking": { createConversionEventInput: vi.fn(async () => ({})), getPaymentConversionScope: vi.fn(async () => "scope") },
    "@/hooks/use-auth": { useAuth: () => auth },
    "@/hooks/use-colors": { useColors: () => ({ foreground: "#333", muted: "#888", primary: "#456" }) },
    "@/hooks/use-december-event-clock": { useDecemberEventClock: (data: any) => ({ active: data?.active === true, isActive: () => status.data.active === true }) },
    "@/constants/oauth": { startKakaoLogin: login },
    "@/shared/opening-campaign": { isOpeningCampaignAvailable: () => false, OPENING_CAMPAIGN_COUPON_CODE: "OPENING" },
    "@react-native-async-storage/async-storage": { getItem: getStored, setItem: vi.fn() },
    "expo-haptics": {}, "@/lib/trialUtils": { getTrialStatus: vi.fn(), startTrial: vi.fn() },
    "@/lib/trpc": { trpc: {
      conversionFunnel: { track: { useMutation: () => mutation } },
      commerce: {
        coupons: { decemberStatus: { useQuery: () => status }, autoDecember: { useMutation: () => auto }, preview: { useQuery: preview } },
        entitlement: { consumeForAnalysisStart: { useMutation: () => mutation } },
        checkout: {
          decemberQuote: { useMutation: () => auto },
          testMode: { useQuery: () => query({ tossTestEnabled: options.test ?? false, tossLiveEnabled: options.live ?? false, paidAnalysisPublicEnabled: options.publicEnabled ?? true }) },
          cardReview: { useQuery: () => query(undefined) },
          createTossTest: { useMutation: () => createTest }, createTossLive: { useMutation: () => createLive },
          completeTossTest: { useMutation: () => mutation }, completeTossLive: { useMutation: () => mutation },
          completeTossTestFailure: { useMutation: () => mutation }, completeTossLiveFailure: { useMutation: () => mutation },
        },
      },
    } },
  };
  const module = { exports: {} as any };
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  const sdkLoad = vi.fn();
  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  runInNewContext(compiled.outputText, { window: { get TossPayments() { sdkLoad(); return undefined; } }, Error, setTimeout: (callback: () => void) => { const id = nextTimer++; timers.set(id, callback); return id; }, clearTimeout: (id: number) => timers.delete(id), module, exports: module.exports, require: (name: string) => {
    if (!(name in modules)) throw new Error(`Unexpected UI dependency ${name}`);
    return modules[name];
  }, crypto: { randomUUID: () => "ui-test" }, Date });
  let tree: any;
  const settle = async (flushTimers = true) => {
    dirty = true;
    for (let attempt = 0; attempt < 12; attempt++) {
      if (dirty) {
        dirty = false; stateIndex = 0; tree = module.exports.default();
        const jobs = queued; queued = []; jobs.forEach((job) => job());
      }
      if (flushTimers) { const pending = [...timers.values()]; timers.clear(); pending.forEach((run) => run()); }
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!dirty && !queued.length) break;
    }
    return tree;
  };
  return { settle, byId: (id: string) => flatten(tree).find((node) => node.props.testID === id)!, rendered: () => text(tree), all: () => flatten(tree), sdkLoad, auto, amounts, params, preview, createTest, createLive, login, replace, push, auth, status };
}

describe("12월 비회원 이메일 checkout 실제 UI mock", () => {
  it("provider 플래그가 모두 false여도 금액과 미연결 이유·비활성 최종 버튼을 표시한다", async () => {
    const ui = harness(checkoutSource, { authenticated: false, publicEnabled: false });
    await ui.settle();
    expect(text(ui.byId("checkout-payment-status"))).toContain("결제 연결 안 됨");
    expect(text(ui.byId("checkout-amount-summary"))).toContain("정가29,000원할인액19,100원최종 결제금액9,900원");
    const button = ui.byId("checkout-payment-button");
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState.disabled).toBe(true);
    expect(button.props.accessibilityHint).toContain("결제 연결이 꺼져");
    expect(text(button)).toBe("결제 연결 안 됨");
    expect(ui.byId("checkout-payment-disabled-reason")).toBeTruthy();
    expect(ui.byId("commerce-checkout-scroll").props.contentContainerStyle[1].paddingBottom).toBeGreaterThanOrEqual(88);
    await button.props.onPress();
    expect(ui.createTest.mutateAsync).not.toHaveBeenCalled();
    expect(ui.createLive.mutateAsync).not.toHaveBeenCalled();
  });

  it.each([
    ["personal_deep", "29,000원", "19,100원", "9,900원"],
    ["couple_love_deep", "59,000원", "35,400원", "23,600원"],
    ["parent_child_deep", "39,000원", "23,400원", "15,600원"],
  ] as const)("로그아웃 %s는 이메일 입력 전부터 정가·할인액·행사가를 표시하고 로그인 CTA가 없다", async (product, list, discount, final) => {
    const ui = harness(checkoutSource, { authenticated: false, product, test: true });
    await ui.settle();
    expect(ui.auto.mutateAsync).toHaveBeenCalledWith({ productCode: product });
    expect(text(ui.byId("checkout-amount-summary"))).toContain(`정가${list}할인액${discount}최종 결제금액${final}`);
    expect(ui.rendered()).not.toContain("로그인이 필요");
    expect(ui.rendered()).not.toContain("카카오");
    expect(ui.byId("checkout-order-email").props.value).toBe("");
    expect(ui.byId("checkout-kakao-login")).toBeUndefined();
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(true);
    expect(ui.rendered()).toContain("이메일 기준 상품별 1회 · 다른 쿠폰 중복 불가");
    expect(ui.byId("checkout-other-coupon-toggle")).toBeUndefined();
    expect(ui.all().filter((node) => node.type === "TextInput")).toHaveLength(1);
    expect(ui.preview).not.toHaveBeenCalled();
    expect(ui.login).not.toHaveBeenCalled();
  });

  it("빈 이메일과 잘못된 이메일은 provider가 열려도 각각 독립적으로 결제를 막는다", async () => {
    const ui = harness(checkoutSource, { authenticated: false, test: true });
    await ui.settle();
    expect(text(ui.byId("checkout-payment-disabled-reason"))).toContain("이메일을 입력");
    ui.byId("checkout-order-email").props.onChangeText("wrong-email");
    await ui.settle();
    expect(text(ui.byId("checkout-payment-disabled-reason"))).toContain("올바른 이메일 형식");
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(true);
    await ui.byId("checkout-payment-button").props.onPress();
    expect(ui.createTest.mutateAsync).not.toHaveBeenCalled();
    expect(ui.auto.mutateAsync.mock.calls.every(([input]) => !("email" in input))).toBe(true);
  });

  it("이메일을 debounce·정규화하여 mutation으로만 보내고 응답 전에는 낡은 금액으로 결제하지 않는다", async () => {
    const ui = harness(checkoutSource, { authenticated: false, test: true });
    await ui.settle();
    ui.byId("checkout-order-email").props.onChangeText(" FIRST@Example.com ");
    await ui.settle(false);
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(true);
    ui.byId("checkout-order-email").props.onChangeText(" LAST@Example.com ");
    await ui.settle(false);
    expect(ui.auto.mutateAsync).toHaveBeenCalledTimes(1);
    await ui.settle();
    expect(ui.auto.mutateAsync).toHaveBeenLastCalledWith({ productCode: "personal_deep", email: "last@example.com" });
    expect(ui.auto.mutateAsync).toHaveBeenCalledTimes(2);
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(false);
    expect(ui.rendered()).not.toContain("로그인 후");
    expect(checkoutSource).not.toContain("coupons.preview.useQuery");
    expect(checkoutSource).not.toContain("localStorage");
    expect(checkoutSource).not.toContain("console.");
    expect(checkoutSource.slice(checkoutSource.indexOf("const baseParams"), checkoutSource.indexOf("await payment.requestPayment"))).not.toContain("email");
  });

  it.each(["used", "inactive"] as const)("이메일 검증 후 %s는 정가와 사유를 표시한다", async (state) => {
    const ui = harness(checkoutSource, { authenticated: false, state, test: true, active: state !== "inactive" });
    await ui.settle();
    ui.byId("checkout-order-email").props.onChangeText("order@example.com");
    await ui.settle();
    expect(text(ui.byId("checkout-amount-summary"))).toContain("정가29,000원할인액0원최종 결제금액29,000원");
    expect(ui.rendered()).toContain(state === "used" ? "이미 사용했습니다" : "행사 기간이 아닙니다");
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(false);
  });

  it("reserved는 추측 금액으로 재결제하지 않는다", async () => {
    const ui = harness(checkoutSource, { authenticated: false, state: "reserved", test: true });
    await ui.settle();
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(true);
    expect(ui.rendered()).toContain("기존 주문 확인 필요");
    expect(ui.rendered()).toContain("할인액·최종 금액은 기존 결제 결과 확인 후 확정");
  });

  it("자동 적용 오류는 로그인 요구가 아닌 정상 오류·재시도를 표시한다", async () => {
    const ui = harness(checkoutSource, { authenticated: false, test: true, autoError: true });
    await ui.settle();
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(true);
    expect(ui.byId("checkout-auto-discount-retry")).toBeTruthy();
    expect(ui.rendered()).toContain("금액 확인 실패");
    expect(ui.rendered()).not.toContain("로그인");
  });

  it("계정 전환 또는 상품 변경 시 즉시 이전 견적을 버린다", async () => {
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    ui.auth.isAuthenticated = false;
    ui.auth.user = null;
    await ui.settle(false);
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(true);
    await ui.settle();
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(false);
    ui.params.product = "couple_love_deep";
    await ui.settle(false);
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(true);
    expect(text(ui.byId("checkout-amount-summary"))).not.toContain("9,900원");
    await ui.settle();
    expect(text(ui.byId("checkout-amount-summary"))).toContain("23,600원");
  });

  it("이전 이메일의 늦은 응답은 현재 이메일 견적을 덮어쓰지 않는다", async () => {
    const ui = harness(checkoutSource, { authenticated: false, test: true });
    await ui.settle();
    let resolveOld!: (value: any) => void;
    ui.auto.mutateAsync.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
    ui.byId("checkout-order-email").props.onChangeText("old@example.com");
    await ui.settle();
    ui.byId("checkout-order-email").props.onChangeText("new@example.com");
    await ui.settle();
    resolveOld(ui.amounts("personal_deep", "used"));
    await ui.settle();
    expect(text(ui.byId("checkout-amount-summary"))).toContain("9,900원");
    expect(ui.rendered()).not.toContain("이미 사용했습니다");
  });

  it("서버 active 종료 시 기존 행사 견적을 버리고 정가를 표시한다", async () => {
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    expect(text(ui.byId("checkout-payment-button"))).toContain("9,900원");
    ui.status.data.active = false;
    ui.auto.mutateAsync.mockResolvedValue(ui.amounts("personal_deep", "inactive"));
    await ui.settle();
    expect(text(ui.byId("checkout-payment-button"))).toContain("29,000원");
    expect(checkoutSource).toContain('decemberActive && autoResult?.state === "applied"');
  });

  it("클릭 직전 금액·상태가 바뀌면 요약을 갱신하고 다음 클릭 전에는 주문·SDK를 열지 않는다", async () => {
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    ui.auto.mutateAsync.mockResolvedValue(ui.amounts("personal_deep", "used"));
    await ui.byId("checkout-payment-button").props.onPress();
    await ui.settle();
    expect(ui.createTest.mutateAsync).not.toHaveBeenCalled();
    expect(ui.sdkLoad).not.toHaveBeenCalled();
    expect(text(ui.byId("checkout-amount-summary"))).toContain("최종 결제금액29,000원");
    expect(ui.rendered()).toContain("다시 눌러 주세요. 결제창은 열지 않았습니다");
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(false);
    await ui.byId("checkout-payment-button").props.onPress();
    expect(ui.createTest.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ email: "member@example.com", expectedFinalAmountKrw: 29000 }));
    expect(ui.createTest.mutateAsync.mock.calls[0][0]).not.toHaveProperty("couponCode");
  });

  it("동일 상태의 금액만 바뀌어도 주문 생성 전에 멈춘다", async () => {
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    ui.auto.mutateAsync.mockResolvedValue({ ...ui.amounts("personal_deep"), finalAmountKrw: 10000, discountAmountKrw: 19000, quote: { ...quote, finalAmountKrw: 10000, discountAmountKrw: 19000 } });
    await ui.byId("checkout-payment-button").props.onPress();
    await ui.settle();
    expect(ui.createTest.mutateAsync).not.toHaveBeenCalled();
    expect(text(ui.byId("checkout-amount-summary"))).toContain("10,000원");
  });

  it("주문 생성 서버 mismatch는 fresh quote와 사유를 표시하고 SDK 없이 멈춘다", async () => {
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    ui.createTest.mutateAsync.mockImplementationOnce(async () => {
      ui.auto.mutateAsync.mockResolvedValue(ui.amounts("personal_deep", "used"));
      throw new Error("CHECKOUT_EXPECTED_AMOUNT_MISMATCH");
    });
    await ui.byId("checkout-payment-button").props.onPress();
    await ui.settle();
    expect(ui.createTest.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ expectedFinalAmountKrw: 9900 }));
    expect(text(ui.byId("checkout-amount-summary"))).toContain("최종 결제금액29,000원");
    expect(ui.rendered()).toContain("서버에서 할인 상태 또는 결제 금액이 변경");
    expect(ui.rendered()).toContain("결제창은 열지 않았습니다");
    expect(ui.sdkLoad).not.toHaveBeenCalled();
  });

  it("주문 응답 금액이 expected 금액과 다르면 실제 SDK 로드 전에 멈춘다", async () => {
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    ui.createTest.mutateAsync.mockResolvedValueOnce({ finalAmountKrw: 29000, status: "pending", tossClientKey: "never-used", orderNumber: "never-used" });
    await ui.byId("checkout-payment-button").props.onPress();
    await ui.settle();
    expect(ui.sdkLoad).not.toHaveBeenCalled();
    expect(ui.rendered()).toContain("결제창은 열지 않았습니다");
  });

  it("새 견적 대기 중 만료되면 주문과 SDK를 열지 않는다", async () => {
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    ui.auto.mutateAsync.mockImplementationOnce(async () => { ui.status.data.active = false; return ui.amounts("personal_deep"); });
    await ui.byId("checkout-payment-button").props.onPress();
    expect(ui.createTest.mutateAsync).not.toHaveBeenCalled();
    expect(ui.sdkLoad).not.toHaveBeenCalled();
  });

  it("기생성 할인 주문 응답이 E 이후 도착하면 SDK 시작을 차단한다", async () => {
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    ui.createTest.mutateAsync.mockImplementationOnce(async () => {
      ui.status.data.active = false;
      return { finalAmountKrw: 9900, status: "pending", expiresAt: "2026-12-31T15:00Z", orderNumber: "HC-LOCAL", tossClientKey: "never-used" };
    });
    await ui.byId("checkout-payment-button").props.onPress();
    expect(ui.createTest.mutateAsync).toHaveBeenCalledOnce();
    expect(ui.sdkLoad).not.toHaveBeenCalled();
  });

  it("라이브 플래그에서만 실제 청구 안내와 CTA를 표시하고 expected 금액을 라이브 생성에 보낸다", async () => {
    const ui = harness(checkoutSource, { live: true });
    await ui.settle();
    expect(text(ui.byId("checkout-payment-status"))).toContain("실제 청구가 발생");
    expect(text(ui.byId("checkout-payment-button"))).toContain("9,900원 · 토스페이먼츠 결제하기");
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(false);
    await ui.byId("checkout-payment-button").props.onPress();
    expect(ui.createLive.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ expectedFinalAmountKrw: 9900 }));
    expect(ui.createTest.mutateAsync).not.toHaveBeenCalled();
  });
});

describe("개인 결제 후 프로필 입력 보호", () => {
  it("grant 없는 직접 진입은 나이 입력 전에 checkout으로 이동한다", async () => {
    const ui = harness(personalSource);
    await ui.settle();
    expect(ui.replace).toHaveBeenCalledWith("/(tabs)/commerce-checkout?product=personal_deep");
    expect(ui.all().some((node) => node.type === "TextInput")).toBe(false);
  });
  it("기존 미소비 grant는 결제 연결 플래그가 꺼져 있어도 프로필 입력을 허용한다", async () => {
    const ui = harness(personalSource, { grant: { productCode: "personal_deep", accessToken: "existing-grant" } });
    await ui.settle();
    expect(ui.replace).not.toHaveBeenCalled();
    expect(ui.all().some((node) => node.type === "TextInput" && node.props.placeholder?.includes("나이"))).toBe(true);
  });
  it("유효한 기존 run 전달 권한은 재결제 없이 완료된 개인 결과로 복귀한다", async () => {
    const ui = harness(personalSource, { started: true, delivery: { productCode: "personal_deep", analysisRunId: 42, accessToken: "existing-delivery", expiresAt: "2099-01-01T00:00:00Z" }, cards: [{}, {}, {}] });
    await ui.settle();
    expect(ui.replace).toHaveBeenCalledWith("/premium-result");
    expect(ui.replace).not.toHaveBeenCalledWith("/(tabs)/commerce-checkout?product=personal_deep");
  });
  it("로컬 started 표식만으로는 새 무료 분석을 열지 않는다", async () => {
    const ui = harness(personalSource, { started: true });
    await ui.settle();
    expect(ui.replace).toHaveBeenCalledWith("/(tabs)/commerce-checkout?product=personal_deep");
    expect(ui.all().some((node) => node.type === "TextInput")).toBe(false);
  });
});
