export type DecemberClockStatus = {
  active: boolean;
  serverNow: Date | string;
  startsAt: Date | string;
  endsAt: Date | string;
};

/** Only elapsed monotonic time is used; changing the device wall clock cannot extend an offer. */
export function createDecemberEventClock(status: DecemberClockStatus, monotonicNow: number) {
  const serverNow = new Date(status.serverNow).getTime();
  const startsAt = new Date(status.startsAt).getTime();
  const endsAt = new Date(status.endsAt).getTime();
  const valid = [serverNow, startsAt, endsAt, monotonicNow].every(Number.isFinite) && startsAt < endsAt;
  const deadline = monotonicNow + endsAt - serverNow;
  let ended = valid && serverNow >= endsAt;
  return {
    endsAt,
    remaining(now: number): number {
      if (!valid || !Number.isFinite(now) || now < monotonicNow) return 0;
      return Math.max(0, deadline - now);
    },
    active(now: number): boolean {
      if (!valid || !Number.isFinite(now) || now < monotonicNow) return false;
      if (now >= deadline) ended = true;
      return status.active === true && serverNow >= startsAt && !ended;
    },
  };
}
