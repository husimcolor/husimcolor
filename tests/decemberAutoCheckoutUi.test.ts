import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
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

type HarnessOptions = { authenticated?: boolean; state?: "applied" | "used" | "reserved" | "inactive"; active?: boolean; test?: boolean; live?: boolean; publicEnabled?: boolean; autoError?: boolean; grant?: any; delivery?: any; started?: boolean; cards?: any[]; selectedColors?: any[] };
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
  const status = query({ active: options.active ?? true, offers: [offer] });
  const auto = { mutateAsync: vi.fn(async (input: any) => {
    if (options.autoError) throw new Error("unavailable");
    return { state: options.state ?? "applied", quote: (options.state ?? "applied") === "applied" ? quote : null };
  }), isPending: false };
  const preview = vi.fn(() => query(undefined));
  const createTest = { mutateAsync: vi.fn(async () => { throw new Error("NO_PAYMENT_ALLOWED_IN_UI_TEST"); }) };
  const createLive = { mutateAsync: vi.fn(async () => { throw new Error("NO_PAYMENT_ALLOWED_IN_UI_TEST"); }) };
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
    react, "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": { ...native, Platform: { OS: "web" }, Linking: { openURL: vi.fn() }, StyleSheet: { create: (styles: any) => styles } },
    "expo-router": { useRouter: () => ({ replace, push, back: vi.fn() }), useLocalSearchParams: () => ({ product: "personal_deep" }) },
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ bottom: 0 }) },
    "@/components/screen-container": { ScreenContainer: "ScreenContainer" },
    "@/components/december-event-banner": { formatDecemberKrw: (value: number) => `${value.toLocaleString("ko-KR")}원`, getActiveDecemberOffer: (data: any, code: string) => data?.active ? data.offers.find((item: any) => item.productCode === code) : undefined },
    "@/shared/commerce": { getCommerceProduct: (code: keyof typeof products) => products[code], isPaidAnalysisProduct: (code: string) => code in products },
    "@/lib/commerce-access": { saveCommerceStartGrant: vi.fn(), getCommerceStartGrant: getStartGrant, getCommerceAnalysisDelivery: getDelivery, hasCommerceAnalysisStarted: vi.fn(async () => options.started ?? false), markCommerceAnalysisStarted: vi.fn(), removeCommerceStartGrant: vi.fn(), saveCommerceAnalysisDelivery: vi.fn() },
    "@/lib/conversion-tracking": { createConversionEventInput: vi.fn(async () => ({})), getPaymentConversionScope: vi.fn(async () => "scope") },
    "@/hooks/use-auth": { useAuth: () => auth },
    "@/hooks/use-colors": { useColors: () => ({ foreground: "#333", muted: "#888", primary: "#456" }) },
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
  runInNewContext(compiled.outputText, { module, exports: module.exports, require: (name: string) => {
    if (!(name in modules)) throw new Error(`Unexpected UI dependency ${name}`);
    return modules[name];
  }, crypto: { randomUUID: () => "ui-test" }, Date });
  let tree: any;
  const settle = async () => {
    dirty = true;
    for (let attempt = 0; attempt < 12; attempt++) {
      if (dirty) {
        dirty = false; stateIndex = 0; tree = module.exports.default();
        const jobs = queued; queued = []; jobs.forEach((job) => job());
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!dirty && !queued.length) break;
    }
    return tree;
  };
  return { settle, byId: (id: string) => flatten(tree).find((node) => node.props.testID === id)!, rendered: () => text(tree), all: () => flatten(tree), auto, preview, createTest, createLive, login, replace, push, auth, status };
}

describe("12월 자동 적용 checkout 실제 UI mock", () => {
  it("provider 플래그가 모두 false여도 요약·미연결 이유·완전히 비활성인 최종 버튼을 표시한다", async () => {
    const ui = harness(checkoutSource, { publicEnabled: false });
    await ui.settle();
    expect(text(ui.byId("checkout-payment-status"))).toContain("결제 연결 안 됨");
    expect(ui.rendered()).not.toContain("현재 테스트 운영 중");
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

  it("로그인 없이 행사 API를 호출하지 않고 해당 상품 checkout 복귀 경로로 로그인한다", async () => {
    const ui = harness(checkoutSource, { authenticated: false, test: true });
    await ui.settle();
    expect(ui.auto.mutateAsync).not.toHaveBeenCalled();
    expect(ui.rendered()).toContain("로그인이 필요합니다");
    expect(ui.rendered()).toContain("자격 회원 행사가 9,900원");
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(true);
    expect(ui.all().some((node) => node.type === "TextInput" && node.props.value === "DEC2026-PERSONAL")).toBe(false);
    ui.byId("checkout-kakao-login").props.onPress();
    expect(ui.login).toHaveBeenCalledWith("/commerce-checkout?product=personal_deep");
  });

  it("선택한 한 상품만 자동 적용하고 실제 토스 테스트 플래그가 켜진 때에만 테스트 CTA를 활성화한다", async () => {
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    expect(ui.auto.mutateAsync).toHaveBeenCalledWith({ productCode: "personal_deep" });
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(false);
    expect(text(ui.byId("checkout-payment-button"))).toBe("9,900원 · 토스 테스트 결제하기");
    expect(ui.byId("checkout-other-coupon-toggle")).toBeUndefined();
    expect(ui.rendered()).not.toContain("할인 쿠폰 받기");
    expect(ui.preview.mock.calls.every((args: any[]) => args[1].enabled === false)).toBe(true);
    expect(ui.createTest.mutateAsync).not.toHaveBeenCalled();
  });

  it.each(["used", "inactive"] as const)("%s 응답은 행사 할인을 만들지 않고 정확한 정가와 사유를 표시한다", async (state) => {
    const ui = harness(checkoutSource, { state, test: true, active: state !== "inactive" });
    await ui.settle();
    expect(text(ui.byId("checkout-amount-summary"))).toContain("정가29,000원할인액0원최종 결제금액29,000원");
    expect(ui.rendered()).toContain(state === "used" ? "이미 사용했습니다" : "행사 기간이 아닙니다");
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(false);
  });

  it("reserved는 추측 금액으로 재결제하지 않고 기존 주문 확인으로 유도한다", async () => {
    const ui = harness(checkoutSource, { state: "reserved", test: true });
    await ui.settle();
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(true);
    expect(ui.rendered()).toContain("기존 주문 확인 필요");
    expect(ui.rendered()).toContain("정가 29,000원");
    expect(ui.rendered()).toContain("할인액·최종 금액은 기존 결제 결과 확인 후 확정");
  });

  it("자동 적용 오류나 계정 전환 시 이전 할인 견적으로 결제하지 않는다", async () => {
    const failed = harness(checkoutSource, { test: true, autoError: true });
    await failed.settle();
    expect(failed.byId("checkout-payment-button").props.disabled).toBe(true);
    expect(failed.byId("checkout-auto-discount-retry")).toBeTruthy();
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    ui.auth.isAuthenticated = false;
    ui.auth.user = null;
    await ui.settle();
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(true);
  });

  it("열린 화면에서 서버 active가 종료되면 이전 적용 견적을 버린다", async () => {
    const ui = harness(checkoutSource, { test: true });
    await ui.settle();
    expect(text(ui.byId("checkout-payment-button"))).toContain("9,900원");
    ui.status.data.active = false;
    ui.auto.mutateAsync.mockResolvedValue({ state: "inactive", quote: null });
    await ui.settle();
    expect(ui.rendered()).not.toContain("자격 회원 행사가");
    expect(text(ui.byId("checkout-payment-button"))).toContain("29,000원");
    expect(checkoutSource).toContain('december.data?.active === true && autoResult?.state === "applied"');
  });

  it("라이브 플래그가 true일 때만 실제 청구 안내와 라이브 CTA를 표시한다", async () => {
    const ui = harness(checkoutSource, { live: true });
    await ui.settle();
    expect(text(ui.byId("checkout-payment-status"))).toContain("실제 청구가 발생");
    expect(text(ui.byId("checkout-payment-button"))).toContain("9,900원 · 토스페이먼츠 결제하기");
    expect(ui.byId("checkout-payment-button").props.disabled).toBe(false);
    expect(ui.rendered()).not.toContain("토스 테스트 결제가 연결");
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
