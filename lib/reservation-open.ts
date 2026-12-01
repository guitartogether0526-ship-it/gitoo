// 합주 예약 오픈 기간 — 서버·브라우저 공용 순수 함수 (import 없음: scripts/check-reservation-open.mjs 가 node로 직접 실행).
// 저장: app_settings(key='reservation_open', value={from, until}). 키가 없으면 제한 없음(전부 예약 가능).
// 회원은 until 까지만 예약 가능. from 은 공지 이미지·안내 문구용 — 새 기간을 열어도 직전 기간 날짜는 계속 예약 가능해야 해서
// 차단 기준으로 쓰지 않는다. 운영진(can.manageReservations)은 기간과 무관하게 예약 가능.

export type ReservationOpen = { from: string; until: string } | null;

export const OPEN_DAYS = 14; // 한 번에 여는 기간(2주)

export const MAX_OPEN_DAYS = 60; // 한 번에 열 수 있는 최대 기간 (연도 오타로 수십 년 열리는 것 방지)

// 왕복 비교 — Date.parse 는 2월 30일 같은 없는 날짜도 다음 달로 넘겨 받아준다
export const isYmd = (s: unknown): s is string =>
  typeof s === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(s + "T00:00:00Z")) &&
  new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;

/** "YYYY-MM-DD" + n일 (UTC 계산 — 실행 타임존 무관) */
export function addDaysYmd(s: string, n: number): string {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** 0=일 … 6=토 */
export const dowOf = (s: string) => new Date(s + "T00:00:00Z").getUTCDay();

/** 회원이 이 날짜에 예약할 수 있는지 (기간 미설정이면 항상 가능) */
export const isResvOpen = (date: string, open: ReservationOpen) => !open || date <= open.until;

/**
 * 다음에 열 기간 제안 — 지금 열린 기간 다음 날부터 2주.
 * 열린 기간이 없거나 이미 지났으면 오늘 이후 첫 월요일(오늘이 월요일이면 오늘)부터 2주.
 */
export function suggestNextOpen(open: ReservationOpen, today: string): { from: string; until: string } {
  const from =
    open && open.until >= today ? addDaysYmd(open.until, 1) : addDaysYmd(today, (8 - dowOf(today)) % 7);
  return { from, until: addDaysYmd(from, OPEN_DAYS - 1) };
}
