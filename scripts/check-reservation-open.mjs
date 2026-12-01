// 예약 오픈 기간 계산 자가검사 — `node scripts/check-reservation-open.mjs` (Node 23.6+ 가 .ts 를 직접 읽는다)
import assert from "node:assert/strict";
import { isResvOpen, suggestNextOpen, addDaysYmd, isYmd } from "../lib/reservation-open.ts";

// 기간 미설정 = 전부 가능
assert.equal(isResvOpen("2027-05-05", null), true);
// until 당일까지 가능, 다음 날부터 불가. 직전 기간(from 이전)도 계속 가능
const open = { from: "2026-12-07", until: "2026-12-20" };
assert.equal(isResvOpen("2026-12-20", open), true);
assert.equal(isResvOpen("2026-12-21", open), false);
assert.equal(isResvOpen("2026-12-06", open), true);

// 열린 기간 다음 날부터 2주
assert.deepEqual(suggestNextOpen({ from: "2026-11-23", until: "2026-12-06" }, "2026-12-05"), {
  from: "2026-12-07",
  until: "2026-12-20",
});
// 기간이 지났거나 없으면 다음 월요일부터 (2026-12-01 화 → 12-07 월), 월요일이면 오늘부터
assert.deepEqual(suggestNextOpen(null, "2026-12-01"), { from: "2026-12-07", until: "2026-12-20" });
assert.deepEqual(suggestNextOpen({ from: "2026-11-09", until: "2026-11-22" }, "2026-12-07"), {
  from: "2026-12-07",
  until: "2026-12-20",
});
// 월·연 넘김 + 입력 검증
assert.equal(addDaysYmd("2026-12-31", 1), "2027-01-01");
assert.equal(isYmd("2026-13-01"), false);
assert.equal(isYmd("2026-02-30"), false);
assert.equal(isYmd("2028-02-29"), true);
assert.equal(isYmd("12/01"), false);
assert.equal(isYmd("2026-12-01"), true);

console.log("reservation-open OK");
