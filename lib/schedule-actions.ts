"use server";

import { can } from "./roles";
import { getSession } from "./session";
import { getSupabaseAdmin } from "./supabase-admin";
import { notifyChanged } from "./realtime";
import { getReservationOpen, type ScheduleRow } from "./db";
import { addDaysYmd, isYmd, MAX_OPEN_DAYS, type ReservationOpen } from "./reservation-open";
import { kstYmd } from "./date";

const MAX_ROWS = 8;
const MAX_LEN = 60;

/** 월별 일정 저장 — 운영진 전용. app_settings(key='schedule:YYYY-MM') upsert. 빈 행은 버린다. */
export async function saveSchedule(ym: string, input: unknown): Promise<{ ok: true } | { error: string }> {
  const session = await getSession();
  if (!can.manageMembers(session?.role)) return { error: "권한이 없습니다. (운영진 전용)" };
  if (!/^\d{4}-\d{2}$/.test(ym)) return { error: "잘못된 월입니다." };
  if (!Array.isArray(input) || input.length > MAX_ROWS) return { error: "잘못된 데이터입니다." };
  const rows: ScheduleRow[] = [];
  for (const r of input) {
    if (!r || typeof r !== "object") return { error: "잘못된 데이터입니다." };
    const o = r as Record<string, unknown>;
    const pick = (k: string) => (typeof o[k] === "string" ? (o[k] as string).trim().slice(0, MAX_LEN) : "");
    const row = { date: pick("date"), topic: pick("topic"), detail: pick("detail") };
    if (row.date || row.topic || row.detail) rows.push(row);
  }
  const sb = getSupabaseAdmin();
  if (!sb) return { error: "Supabase 미연결 — 저장할 수 없습니다." };
  const { error } = await sb
    .from("app_settings")
    .upsert({ key: `schedule:${ym}`, value: rows, updated_at: new Date().toISOString() });
  if (error) return { error: "저장 실패(schema.sql의 app_settings 테이블이 필요합니다): " + error.message };
  notifyChanged("app_settings");
  return { ok: true };
}

/** 합주 예약 오픈 — 운영진 전용. 회원은 until 까지 예약 가능(lib/reservation-open.ts). */
export async function saveReservationOpen(from: unknown, until: unknown): Promise<{ ok: true } | { error: string }> {
  const session = await getSession();
  if (!can.manageReservations(session?.role)) return { error: "권한이 없습니다. (운영진 전용)" };
  if (!isYmd(from) || !isYmd(until)) return { error: "날짜를 확인해 주세요." };
  if (from > until) return { error: "시작 날짜가 끝 날짜보다 늦습니다." };
  if (from < addDaysYmd(until, -(MAX_OPEN_DAYS - 1))) return { error: `한 번에 최대 ${MAX_OPEN_DAYS}일까지 열 수 있습니다.` };
  if (until > addDaysYmd(kstYmd(), 180)) return { error: "끝 날짜가 너무 멉니다. 연도를 확인해 주세요." };
  const sb = getSupabaseAdmin();
  if (!sb) return { error: "Supabase 미연결 — 저장할 수 없습니다." };
  const { error } = await sb
    .from("app_settings")
    .upsert({ key: "reservation_open", value: { from, until }, updated_at: new Date().toISOString() });
  if (error) return { error: "저장 실패: " + error.message };
  notifyChanged("app_settings");
  return { ok: true };
}

/** 예약 저장 직전 최신 오픈 기간 재조회 — 화면이 오래돼도 운영진이 바꾼 기간을 따르게 */
export async function fetchReservationOpen(): Promise<ReservationOpen> {
  return getReservationOpen();
}
