import { StyleSheet, Text, View } from "react-native";

export type DecemberProductCode =
  | "personal_deep"
  | "couple_love_deep"
  | "parent_child_deep";

export type DecemberCouponOffer = {
  productCode: DecemberProductCode;
  name: string;
  couponCode: string;
  listAmountKrw: number;
  finalAmountKrw: number;
  discountType: "fixed" | "percent";
  discountValue: number;
  state: "available" | "issued" | "reserved" | "used" | "expired";
};

export type DecemberEventStatus = {
  active: boolean;
  serverNow: Date;
  startsAt: Date;
  endsAt: Date;
  offers: DecemberCouponOffer[];
};

/** Event visibility and prices are server-authoritative, never device-date based. */
export function getActiveDecemberOffer(
  status: DecemberEventStatus | undefined,
  productCode: DecemberProductCode,
): DecemberCouponOffer | undefined {
  if (status?.active !== true) return undefined;
  return status.offers.find((offer) => offer.productCode === productCode);
}

export function formatDecemberKrw(amount: number) {
  return `${amount.toLocaleString("ko-KR")}원`;
}

export const DECEMBER_COUPON_STATE_LABELS: Record<
  DecemberCouponOffer["state"],
  string
> = {
  available: "자동 적용 대상",
  issued: "발급 완료",
  reserved: "결제 예약 중",
  used: "사용 완료",
  expired: "기간 만료",
};

/** Product-card offer, not a confirmed payable quote. Checkout confirms eligibility. */
export function DecemberOfferPrice({ offer }: { offer: DecemberCouponOffer }) {
  return (
    <View style={styles.priceGroup}>
      <Text style={styles.listPrice}>정가 {formatDecemberKrw(offer.listAmountKrw)}</Text>
      <Text style={styles.finalPrice}>{formatDecemberKrw(offer.finalAmountKrw)}</Text>
      {offer.discountType === "percent" ? <Text style={styles.discount}>{offer.discountValue}% 할인</Text> : null}
      <Text style={styles.priceNote}>회원가입 없이 자동 할인</Text>
    </View>
  );
}

export function DecemberEventBanner({ active }: { active: boolean }) {
  if (active !== true) return null;
  return (
    <View style={styles.banner} testID="december-event-banner">
      <Text style={styles.eyebrow}>12월 연말 감사 이벤트</Text>
      <Text style={styles.period}>12월 31일까지</Text>
      <Text style={styles.offerLine}>개인 심화 9,900원 · 관계 심화 60% 할인</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { width: "100%", maxWidth: 560, alignSelf: "center", borderRadius: 16, borderWidth: 1, borderColor: "#D8C5A1", backgroundColor: "#FFF9EE", paddingHorizontal: 12, paddingVertical: 14, flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 },
  eyebrow: { color: "#786044", fontSize: 18, lineHeight: 26, fontWeight: "800" },
  period: { color: "#796E5E", fontSize: 14, lineHeight: 21, fontWeight: "600" },
  offerLine: { width: "100%", color: "#705330", fontSize: 14, lineHeight: 22, fontWeight: "600", letterSpacing: -0.35 },
  priceGroup: { alignItems: "flex-end", gap: 2, flexShrink: 0 },
  listPrice: { color: "#827461", fontSize: 11, lineHeight: 17, fontWeight: "600", textDecorationLine: "line-through" },
  finalPrice: { color: "#705330", fontSize: 19, lineHeight: 25, fontWeight: "800" },
  discount: { color: "#536C58", fontSize: 12, lineHeight: 18, fontWeight: "800" },
  priceNote: { color: "#536C58", fontSize: 10, lineHeight: 16, fontWeight: "600" },
});
