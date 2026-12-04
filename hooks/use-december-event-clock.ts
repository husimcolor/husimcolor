import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createDecemberEventClock, type DecemberClockStatus } from "../shared/december-event-clock";

type Clock = ReturnType<typeof createDecemberEventClock>;
// Share receipt anchors across screens/remounts; a cached response must not restart its countdown.
let latest: { serverNow: number; endsAt: number; clock: Clock } | undefined;
const expiredEnds = new Set<number>();
const monotonicNow = () => typeof performance !== "undefined" ? performance.now() : NaN;

export function useDecemberEventClock(status: DecemberClockStatus | undefined, refetch: () => unknown) {
  const [, redraw] = useState(0);
  const refetchRef = useRef(refetch);
  const resumeAnchor = useRef<number | null>(null);
  refetchRef.current = refetch;
  const serverNow = status ? new Date(status.serverNow).getTime() : NaN;
  const endsAt = status ? new Date(status.endsAt).getTime() : NaN;
  const startsAt = status ? new Date(status.startsAt).getTime() : NaN;
  const validStatus = [serverNow, startsAt, endsAt].every(Number.isFinite) && startsAt < endsAt;
  if (status && validStatus &&
      (!latest || latest.endsAt !== endsAt || serverNow > latest.serverNow)) {
    latest = { serverNow, endsAt, clock: createDecemberEventClock(status, monotonicNow()) };
  }
  const clock = validStatus && latest?.endsAt === endsAt ? latest.clock : undefined;
  const isActive = () => {
    const resumed = resumeAnchor.current === null || serverNow > resumeAnchor.current;
    const active = resumed && status?.active === true && Boolean(clock?.active(monotonicNow())) && !expiredEnds.has(endsAt);
    if (clock && clock.remaining(monotonicNow()) === 0) expiredEnds.add(endsAt);
    return active;
  };
  const active = isActive();
  useEffect(() => {
    if (!clock || !status?.active || expiredEnds.has(endsAt)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { void Promise.resolve().then(() => refetchRef.current()).catch(() => undefined); };
    const check = () => {
      if (timer) clearTimeout(timer);
      if (!clock.active(monotonicNow()) || expiredEnds.has(endsAt)) {
        expiredEnds.add(endsAt);
        redraw(value => value + 1);
        refresh();
        return;
      }
      // Long campaigns exceed the native timer range; split without changing the deadline.
      timer = setTimeout(check, Math.min(clock.remaining(monotonicNow()), 2_147_483_647));
    };
    // Some devices pause performance.now while asleep. Never infer remaining eligibility on resume.
    const wake = () => { resumeAnchor.current = serverNow; redraw(value => value + 1); check(); refresh(); };
    check();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") wake(); });
    const visible = () => { if (document.visibilityState === "visible") wake(); };
    if (typeof window !== "undefined") window.addEventListener("focus", wake);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", visible);
    return () => {
      if (timer) clearTimeout(timer);
      subscription.remove();
      if (typeof window !== "undefined") window.removeEventListener("focus", wake);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", visible);
    };
  }, [clock, endsAt, serverNow, status?.active]);
  return { active, isActive };
}
