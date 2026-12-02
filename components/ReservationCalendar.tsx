"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { Reservation } from "@/lib/types";
import { getSupabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/roles";
import { kstParts, koDateLabel } from "@/lib/date";
import { isResvOpen, type ReservationOpen } from "@/lib/reservation-open";
import { sendReservationPush } from "@/lib/push-actions";
import { fetchReservationOpen } from "@/lib/schedule-actions";
import { useRefreshHold } from "@/lib/refresh-hold";
import { useSyncedState } from "@/lib/use-synced-state";

const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

// 시작/종료 시간 선택용 (시 09~23, 분 10분 단위)
const HOURS = Array.from({ length: 15 }, (_, i) => 9 + i); // 9..23
const MINUTES = [0, 10, 20, 30, 40, 50];

// 용도(운영진 전용) — 레슨/정기공연/MT/운영진회의/리허설(음향체크)/중간점검/재롱페스티벌/기투 정비
const OP_PURPOSES = [
  "레슨",
  "정기공연",
  "MT",
  "운영진회의",
  "리허설(음향체크)",
  "중간점검",
  "재롱페스티벌",
  "기투 정비",
];
// 캘린더에 빨간 점으로 표시하는 용도 (공연·행사 계열)
const RED_DOT_PURPOSES = ["정기공연", "리허설(음향체크)", "중간점검", "재롱페스티벌"];
// MT 처럼 여러 날에 걸치는(기간) 용도
const MULTI_DAY_PURPOSE = "MT";

// "HH:MM - HH:MM" → [시작분, 끝분]
const parseRange = (label: string): [number, number] | null => {
  const m = label.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
};

// DB 겹침 제약 위반 (supabase/schema.sql reservations_no_overlap — 같은 날 시간 구간 겹침)
const OVERLAP_CODE = "23P01";

// 두 시간대가 겹치는지
const overlaps = (a: [number, number] | null, b: [number, number] | null) =>
  !!a && !!b && a[0] < b[1] && b[0] < a[1];

// YYYY-MM-DD 문자열 날짜 헬퍼 (로컬 자정 기준 — 화면 표시용, TZ 안전한 문자열 비교 위주)
const parseYmd = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const addDaysStr = (s: string, n: number) => {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const diffDays = (a: string, b: string) =>
  Math.round((parseYmd(b).getTime() - parseYmd(a).getTime()) / 86400000);
const nightsLabelOf = (start: string, end: string) => {
  const n = diffDays(start, end);
  return n > 0 ? `${n}박${n + 1}일` : "";
};
const mdLabel = (s: string) => {
  const [, m, d] = s.split("-");
  return `${Number(m)}월 ${Number(d)}일`;
};
// MT 종료 날짜(최소 1박) — 유효하지 않으면 시작 다음 날로 보정
const mtEndOf = (start: string, end: string, multi: boolean) =>
  multi ? (end && end > start ? end : addDaysStr(start, 1)) : "";

// 예약이 특정 날짜를 포함하는지 (MT 등 기간 예약은 시작~종료 사이 모든 날 포함)
const spans = (r: Reservation, dateStr: string) =>
  r.end_date && r.end_date > r.date
    ? r.date <= dateStr && dateStr <= r.end_date
    : r.date === dateStr;

// 용도 → 캘린더 칩 색상 클래스 (""=앰버 기본)
const chipClassFor = (purpose: string) =>
  RED_DOT_PURPOSES.includes(purpose)
    ? "perf" // 빨강 (정기공연/리허설/중간점검/재롱페스티벌)
    : purpose === "MT"
      ? "mt" // 초록
      : purpose === "운영진회의" || purpose === "기투 정비"
        ? "meeting" // 파랑
        : purpose === "개인연습"
          ? "personal" // 회색
          : ""; // 앰버 (합주/레슨)
// 캘린더 칸에 쓰는 짧은 라벨: 합주 = 팀명(노랑), 개인연습 = 이름(회색) — 색이 종류를 말해 주므로 문구는 생략
const chipLabelOf = (r: Reservation) =>
  r.purpose === "합주" || r.purpose === "개인연습"
    ? r.reserved_by
    : r.purpose === "리허설(음향체크)"
      ? "리허설"
      : r.purpose;
// 캘린더 아래 색상 범례
const LEGEND: [string, string, string][] = [
  ["", "합주", ""],
  ["personal", "개인연습", ""],
  ["perf", "행사", ""],
  ["mt", "MT", ""],
  ["meeting", "운영진", ""],
];
// 한 칸에 보여줄 최대 칩 수 (넘치면 "+n")
const MAX_CHIPS = 3;

export default function ReservationCalendar({
  initial,
  myTeamNames,
  open,
}: {
  initial: Reservation[];
  myTeamNames: string[];
  open: ReservationOpen; // 운영진이 연 예약 기간 (null = 제한 없음)
}) {
  const { user } = useAuth();
  const router = useRouter();
  const canManage = can.manageReservations(user?.role);
  // 회원은 운영진이 연 기간(끝 날짜)까지만 새 예약 가능. 운영진은 항상 가능. 수정·취소는 막지 않는다.
  // 표시(X)는 모두 같게, 막는 건 회원만
  const notOpen = (d: string) => !isResvOpen(d, open);
  const closedFor = (d: string) => !canManage && notOpen(d);
  const myName = user?.name ?? "나";
  // 팀 배정 시 기본 예약자 = 첫 팀 (개인연습 체크 시에만 개인 이름)
  const defaultReserver = myTeamNames[0] ?? myName;

  // 오늘 = 한국시간 기준 (m: 1~12 → 내부는 0~11로 변환)
  const { y: ty, m: tm, d: td } = useMemo(() => kstParts(), []);
  const todayStr = ymd(ty, tm - 1, td);

  const [view, setView] = useState({ y: ty, m: tm - 1 });
  const [selected, setSelected] = useState<string>(todayStr);
  // 다른 사람이 등록한 예약 등 서버 최신 데이터를 반영하되, 내용이 같으면 리렌더 없음
  const [reservations, setReservations] = useSyncedState<Reservation[]>(initial);
  // 수정 중인 예약 id (인라인 편집 폼 노출)
  const [editId, setEditId] = useState<string | null>(null);
  // 예약 수정 폼이 열려 있는 동안 자동 동기화 보류
  useRefreshHold(editId !== null);

  // 예약 등록 폼 — 시작/종료 시간(시·분)
  const [sh, setSh] = useState(19);
  const [sm, setSm] = useState(0);
  const [eh, setEh] = useState(21);
  const [em, setEm] = useState(0);
  const [by, setBy] = useState(defaultReserver);
  const [purpose, setPurpose] = useState("합주");
  const [endDate, setEndDate] = useState(""); // MT 종료 날짜(YYYY-MM-DD)
  const [timeError, setTimeError] = useState(""); // 등록 폼 내 시간/겹침 오류
  const [notice, setNotice] = useState(""); // 저장 결과 안내(실패·부분저장). 등록/수정 공용
  const [busy, setBusy] = useState(false); // 등록 저장 중 — 버튼 잠금 + 스피너

  // 개인연습이면 개인 이름으로만 등록 → 팀 합주일정에 안 뜸
  const isPersonal = purpose === "개인연습";
  // MT 등 기간(여러 날) 예약 여부
  const isMulti = purpose === MULTI_DAY_PURPOSE;
  const mtEnd = mtEndOf(selected, endDate, isMulti);
  const mtLabel = mtEnd ? nightsLabelOf(selected, mtEnd) : "";

  const firstDay = new Date(view.y, view.m, 1).getDay();
  const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();

  // 선택한 날짜에 걸치는 예약(기간 예약 포함)
  const selectedDayRes = useMemo(
    () => reservations.filter((r) => spans(r, selected)),
    [reservations, selected],
  );
  const selectedList = selectedDayRes
    .slice()
    .sort((a, b) => a.time_label.localeCompare(b.time_label));

  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  const timeLabel = `${pad(sh)}:${pad(sm)} - ${pad(eh)}:${pad(em)}`;

  const move = (delta: number) =>
    setView((v) => {
      const d = new Date(v.y, v.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  const addReservation = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await addReservationInner();
    } catch {
      // 기간 재확인(서버 액션)은 네트워크 오류 시 throw 한다
      setTimeError("저장 요청이 실패했습니다. 네트워크를 확인해 주세요.");
    } finally {
      setBusy(false);
    }
  };

  const addReservationInner = async () => {
    setTimeError("");
    // ponytail: 화면에서만 막는다 — reservations 는 anon 키로 누구나 쓰는 테이블(public_all)이라 원래 신뢰 모델이 같다.
    // 우회가 문제 되면 Supabase Auth 도입 후 DB 트리거로 app_settings.reservation_open 을 검사할 것.
    if (closedFor(selected)) {
      setTimeError("아직 예약이 열리지 않은 날짜입니다.");
      return;
    }
    // 화면의 기간은 페이지를 연 시점 값 — 그 사이 운영진이 바꿨을 수 있어 저장 직전 최신값으로 재확인
    if (!canManage && !isResvOpen(selected, await fetchReservationOpen())) {
      setTimeError("예약 가능 기간이 바뀌었습니다. 화면을 새로 불러옵니다.");
      router.refresh();
      return;
    }
    const range: [number, number] = [startMin, endMin];
    if (!isMulti) {
      // 당일 예약: 시간 유효성 + 겹침 검사 (MT는 기간 예약이라 시간 검사 없음)
      if (endMin <= startMin) {
        setTimeError("종료 시간이 시작 시간보다 늦어야 합니다.");
        return;
      }
      const conflict = selectedDayRes.some((r) => overlaps(range, parseRange(r.time_label)));
      if (conflict) {
        setTimeError("이미 예약된 시간과 겹칩니다. 다른 시간을 선택해 주세요.");
        return;
      }
    }
    // 개인연습이면 개인 이름으로만 등록 (팀 합주일정에 안 뜸)
    const reservedBy = isPersonal ? myName : by;
    if (!reservedBy.trim()) return;
    const payload = {
      date: selected,
      end_date: isMulti ? mtEnd : null,
      time_label: isMulti ? mtLabel : timeLabel,
      reserved_by: reservedBy.trim(),
      purpose,
      created_by_id: user?.id ?? null, // 등록자 본인 수정·취소 권한 판별용
    };
    const sb = getSupabase();
    if (sb) {
      // ⚠️ 저장 직전 서버 최신 목록으로 겹침 재검사 — 위 검사는 화면(로컬) 데이터 기준이라,
      // 화면이 오래된 사이 다른 사람이 등록한 예약을 놓쳐 같은 시간에 중복 예약이 생겼었다.
      // 최신 목록을 받아 검사하고, 화면 상태도 그 데이터로 맞춰 상대 예약이 바로 보이게 한다.
      const { data: latest } = await sb.from("reservations").select();
      if (latest) {
        const rows = latest as Reservation[];
        setReservations(rows);
        if (
          !isMulti &&
          rows.some((r) => spans(r, selected) && overlaps(range, parseRange(r.time_label)))
        ) {
          setTimeError("그 사이 등록된 예약과 시간이 겹칩니다. 예약 현황을 확인해 주세요.");
          return;
        }
      }
      // 새 컬럼(created_by_id/end_date)이 아직 없을 수 있어 실패 시 컬럼을 빼며 재시도
      let res = await sb.from("reservations").insert(payload).select().single();
      let noCreator = false; // 등록자 id를 저장하지 못함(본인 수정 권한 미반영)
      let noEndDate = false; // MT 기간(end_date)을 저장하지 못하고 당일로 저장됨
      if (res.error?.code === OVERLAP_CODE) {
        // 거의 동시에 들어온 다른 예약과 겹침 — DB 제약(reservations_no_overlap)이 막았다
        const { data: now } = await sb.from("reservations").select();
        if (now) setReservations(now as Reservation[]);
        setTimeError("방금 다른 예약이 먼저 등록되어 시간이 겹칩니다. 예약 현황을 확인해 주세요.");
        return;
      }
      if (res.error) {
        const { created_by_id: _cb, ...withoutCreator } = payload;
        res = await sb.from("reservations").insert(withoutCreator).select().single();
        noCreator = !res.error;
        if (res.error) {
          const { end_date: _ed, ...rest } = withoutCreator;
          res = await sb.from("reservations").insert(rest).select().single();
          noCreator = !res.error;
          noEndDate = !res.error && isMulti;
        }
      }
      if (res.error || !res.data) {
        // 저장 실패 — 조용히 넘어가지 않고 알리고 폼 값 유지
        setTimeError("예약 저장에 실패했습니다. 잠시 후 다시 시도해 주세요.");
        return;
      }
      setReservations((prev) => [...prev, res.data as Reservation]);
      // 합주(팀 예약)면 그 팀에게, 개인연습이면 본인에게 푸시 (그 외 용도는 서버에서 무시)
      if (payload.purpose === "합주" || payload.purpose === "개인연습") {
        void sendReservationPush(
          payload.purpose,
          payload.reserved_by,
          payload.date,
          payload.time_label,
        );
      }
      const missing = [
        noEndDate ? "MT 기간(종료 날짜)" : "",
        noCreator ? "등록자 정보(본인 수정 권한)" : "",
      ].filter(Boolean);
      setNotice(
        missing.length
          ? `예약은 저장됐지만 ${missing.join(" · ")}가 반영되지 않았습니다. 운영진에게 스키마 반영(supabase/schema.sql 재실행)을 요청하세요.`
          : "",
      );
      router.refresh();
    } else {
      // 목업 모드: 로컬 상태에만 추가
      setReservations((prev) => [...prev, { id: `rv-${selected}-${prev.length}`, ...payload }]);
      setNotice("");
    }
    setBy(defaultReserver);
    setPurpose("합주");
    setEndDate("");
  };

  const remove = async (id: string) => {
    const before = reservations;
    setReservations((prev) => prev.filter((r) => r.id !== id));
    if (editId === id) setEditId(null);
    const sb = getSupabase();
    if (sb) {
      const { error } = await sb.from("reservations").delete().eq("id", id);
      if (error) {
        // 삭제 실패 — 화면에서만 사라진 것처럼 보이지 않게 복원하고 알림
        setReservations(before);
        setNotice("예약 취소에 실패했습니다. 잠시 후 다시 시도해 주세요.");
        return;
      }
      router.refresh();
    }
  };

  // 겹침이면 오류 문구를 돌려주고(편집 폼에 표시, 폼 유지) 저장하지 않는다. 성공 시 null.
  const update = async (
    id: string,
    payload: {
      time_label: string;
      reserved_by: string;
      purpose: string;
      end_date: string | null;
    },
  ): Promise<string | null> => {
    const sb = getSupabase();
    // 등록과 동일하게 저장 직전 서버 최신 목록으로 겹침 재검사 (기간 예약은 시간 검사 없음)
    if (sb && payload.end_date == null) {
      const target = reservations.find((r) => r.id === id);
      const range = parseRange(payload.time_label);
      const { data: latest } = await sb.from("reservations").select();
      if (latest && target && range) {
        const rows = latest as Reservation[];
        setReservations(rows);
        if (
          rows.some(
            (r) =>
              r.id !== id && spans(r, target.date) && overlaps(range, parseRange(r.time_label)),
          )
        ) {
          return "그 사이 등록된 예약과 시간이 겹칩니다. 예약 현황을 확인해 주세요.";
        }
      }
    }
    setReservations((prev) => prev.map((r) => (r.id === id ? { ...r, ...payload } : r)));
    setEditId(null);
    setNotice("");
    if (sb) {
      // end_date 컬럼이 아직 없을 수 있어 실패 시 컬럼 없이 재시도
      let { error } = await sb.from("reservations").update(payload).eq("id", id);
      let degraded = false;
      if (error && error.code !== OVERLAP_CODE) {
        const { end_date: _ed, ...rest } = payload;
        const retry = await sb.from("reservations").update(rest).eq("id", id);
        error = retry.error;
        degraded = !error && payload.end_date != null; // 기간(end_date)을 저장 못함
      }
      if (error?.code === OVERLAP_CODE) {
        setNotice("방금 등록된 다른 예약과 시간이 겹쳐 수정하지 못했습니다. 예약 현황을 확인해 주세요.");
      } else if (error) {
        setNotice("수정 저장에 실패했습니다. 새로고침 후 다시 시도해 주세요.");
      } else if (degraded) {
        setNotice("수정은 저장됐지만 MT 기간(종료 날짜)이 반영되지 않았습니다. 스키마 반영(supabase/schema.sql 재실행)이 필요합니다.");
      }
      router.refresh();
    }
    return null;
  };

  const cells: (number | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const selectedLabel = mdLabel(selected);

  return (
    <>
      {open && (
        <p className="resv-open-note">
          합주 예약 가능 기간 <strong>~ {koDateLabel(open.until)}</strong>
          {canManage && " · 운영진은 기간과 무관하게 예약 가능"}
        </p>
      )}
      <div className="card">
        <div className="cal-head">
          <button className="cal-nav" onClick={() => move(-1)} aria-label="이전 달">
            ‹
          </button>
          <span className="cal-title">
            {view.y}년 {view.m + 1}월
          </span>
          <button className="cal-nav" onClick={() => move(1)} aria-label="다음 달">
            ›
          </button>
        </div>

        <div className="cal-grid">
          {DOW.map((d) => (
            <div key={d} className="cal-dow">
              {d}
            </div>
          ))}
          {cells.map((day, i) => {
            if (day === null) return <div key={`e${i}`} className="cal-cell empty" />;
            const dateStr = ymd(view.y, view.m, day);
            const dow = (firstDay + day - 1) % 7;
            // 이 날짜에 걸치는 예약들 — 시간순, 칩으로 표시
            const dayRes = reservations
              .filter((r) => spans(r, dateStr))
              .sort((a, b) => a.time_label.localeCompare(b.time_label));
            const cls = [
              "cal-cell",
              dow === 0 ? "sun" : "",
              dateStr === todayStr ? "today" : "",
              dateStr === selected ? "selected" : "",
              notOpen(dateStr) ? "closed" : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button
                key={dateStr}
                className={cls}
                title={notOpen(dateStr) ? (canManage ? "회원 예약 기간 외" : "예약 불가") : undefined}
                onClick={() => setSelected(dateStr)}
              >
                <span className="cal-day">{day}</span>
                {dayRes.slice(0, MAX_CHIPS).map((r) => {
                  const cat = chipClassFor(r.purpose);
                  return (
                    <span key={r.id} className={`cal-chip${cat ? " " + cat : ""}`}>
                      {chipLabelOf(r)}
                    </span>
                  );
                })}
                {dayRes.length > MAX_CHIPS && (
                  <span className="cal-more">+{dayRes.length - MAX_CHIPS}</span>
                )}
              </button>
            );
          })}
        </div>
        <div className="cal-legend">
          {LEGEND.map(([cat, sample, label]) => (
            <span key={cat || "band"} className="cal-legend-item">
              <span className={`cal-chip${cat ? " " + cat : ""}`}>{sample}</span>
              {label || null}
            </span>
          ))}
        </div>
      </div>

      {notice && (
        <div className="card" style={{ borderColor: "var(--danger)" }}>
          <div className="flex items-center gap-8">
            <p className="form-error" style={{ margin: 0, flex: 1 }}>{notice}</p>
            <button className="btn ghost btn-sm" onClick={() => setNotice("")} aria-label="안내 닫기">
              닫기
            </button>
          </div>
        </div>
      )}

      <div className="section-title">{selectedLabel} 예약 현황</div>
      <div className="card">
        {selectedList.length === 0 ? (
          <p className="dim" style={{ fontSize: 13, margin: 0 }}>
            예약이 없습니다. 아래에서 등록하세요.
          </p>
        ) : (
          selectedList.map((r) => {
            // 수정·취소 = 운영진 또는 등록자 본인.
            // created_by_id 없는 기존 예약은 예약자명이 본인 이름일 때만 (팀명 예약은 운영진만)
            const canCancel =
              canManage ||
              (!!user?.id && r.created_by_id === user.id) ||
              (!r.created_by_id && r.reserved_by === myName);
            const editing = editId === r.id;
            const isSpan = !!r.end_date && r.end_date !== r.date;
            return (
              <div key={r.id}>
                <div className="res-item">
                  <span className="res-time">{r.time_label}</span>
                  <div className="grow">
                    <div className="res-by">{r.reserved_by}</div>
                    <div className="res-purpose">
                      {r.purpose}
                      {isSpan && ` · ${mdLabel(r.date)}~${mdLabel(r.end_date as string)}`}
                    </div>
                  </div>
                  {canCancel && (
                    <>
                      <button
                        className="btn ghost btn-sm"
                        onClick={() => setEditId(editing ? null : r.id)}
                        aria-label="예약 수정"
                      >
                        {editing ? "닫기" : "수정"}
                      </button>
                      <button
                        className="btn ghost btn-sm"
                        onClick={() => remove(r.id)}
                        aria-label="예약 취소"
                      >
                        취소
                      </button>
                    </>
                  )}
                </div>
                {editing && (
                  <ReservationEditor
                    res={r}
                    others={selectedDayRes.filter((x) => x.id !== r.id)}
                    canManage={canManage}
                    myName={myName}
                    myTeamNames={myTeamNames}
                    onSave={(payload) => update(r.id, payload)}
                    onCancel={() => setEditId(null)}
                  />
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="section-title">{selectedLabel} 예약 등록</div>
      {open && closedFor(selected) ? (
        <div className="card">
          <p className="dim" style={{ fontSize: 13, margin: 0 }}>
            아직 예약이 열리지 않은 날짜입니다. 지금은 {koDateLabel(open.until)}까지 예약할 수 있어요.
            다음 기간은 운영진 오픈 공지 후 예약할 수 있습니다.
          </p>
        </div>
      ) : (
      <div className="card">
        {canManage && notOpen(selected) && (
          <p className="dim" style={{ fontSize: 13, margin: "0 0 12px" }}>
            회원은 아직 예약할 수 없는 날짜입니다. 운영진은 예약할 수 있어요.
          </p>
        )}
        <div className="form-grid">
          {isMulti ? (
            // MT 등 기간 예약 — 시작일(선택 날짜) ~ 종료 날짜
            <div className="field">
              <label>MT 기간 (1박2일 등)</label>
              <div className="flex items-center gap-8">
                <input className="input grow" value={mdLabel(selected)} disabled readOnly />
                <span className="dim">~</span>
                <input
                  className="input grow"
                  type="date"
                  min={addDaysStr(selected, 1)}
                  value={mtEnd}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
              <p className="dim" style={{ fontSize: 12, marginTop: 4 }}>
                {mtLabel} · 시작일은 위 달력에서 선택한 날짜입니다.
              </p>
            </div>
          ) : (
            <>
              <TimeField label="시작 시간" h={sh} m={sm} setH={setSh} setM={setSm} />
              <TimeField label="종료 시간" h={eh} m={em} setH={setEh} setM={setEm} />
            </>
          )}
          {timeError && <p className="form-error">{timeError}</p>}
          <div className="field">
            <label>예약자</label>
            <div className="flex items-center gap-8">
              {!isPersonal && myTeamNames.length > 0 ? (
                <select className="select grow" value={by} onChange={(e) => setBy(e.target.value)}>
                  <option value={myName}>{myName} (개인)</option>
                  {myTeamNames.map((tn) => (
                    <option key={tn} value={tn}>{tn} (팀)</option>
                  ))}
                </select>
              ) : (
                <input className="input grow" value={myName} disabled readOnly />
              )}
              {(purpose === "합주" || purpose === "개인연습") && (
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={isPersonal}
                    onChange={(e) => setPurpose(e.target.checked ? "개인연습" : "합주")}
                  />
                  개인연습
                </label>
              )}
            </div>
          </div>
          <div className="field">
            <label>용도</label>
            <select className="select" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
              <option>합주</option>
              <option>개인연습</option>
              {canManage && OP_PURPOSES.map((p) => <option key={p}>{p}</option>)}
            </select>
          </div>
          <button className="btn amber" disabled={busy} onClick={addReservation}>
            {busy && <span className="spinner" />}
            {busy ? "저장 중…" : `${selectedLabel}에 예약 추가`}
          </button>
        </div>
      </div>
      )}

      <p className="dim" style={{ fontSize: 12, textAlign: "center", marginTop: 8 }}>
        날짜를 누르면 그날 예약 현황과 등록 폼이 아래에 나옵니다.
      </p>
    </>
  );
}

// 시작/종료 시간(시·분) 선택 쌍 — 등록 폼·편집 폼 공용
function TimeField({
  label,
  h,
  m,
  setH,
  setM,
}: {
  label: string;
  h: number;
  m: number;
  setH: (n: number) => void;
  setM: (n: number) => void;
}) {
  return (
    <div className="field">
      <label>{label}</label>
      <div className="flex items-center gap-8">
        <select className="select" value={h} onChange={(e) => setH(Number(e.target.value))}>
          {HOURS.map((hh) => (
            <option key={hh} value={hh}>{pad(hh)}시</option>
          ))}
        </select>
        <select className="select" value={m} onChange={(e) => setM(Number(e.target.value))}>
          {MINUTES.map((mm) => (
            <option key={mm} value={mm}>{pad(mm)}분</option>
          ))}
        </select>
      </div>
    </div>
  );
}

// 기존 예약의 시간·예약자·용도(및 MT 기간)를 인라인 편집하는 폼
function ReservationEditor({
  res,
  others,
  canManage,
  myName,
  myTeamNames,
  onSave,
  onCancel,
}: {
  res: Reservation;
  others: Reservation[]; // 같은 날 다른 예약(겹침 검사용)
  canManage: boolean;
  myName: string;
  myTeamNames: string[];
  onSave: (payload: {
    time_label: string;
    reserved_by: string;
    purpose: string;
    end_date: string | null;
  }) => Promise<string | null>; // 겹침 등 오류면 문구 반환(폼에 표시), 성공이면 null
  onCancel: () => void;
}) {
  const init = parseRange(res.time_label) ?? [19 * 60, 21 * 60];
  const [sh, setSh] = useState(Math.floor(init[0] / 60));
  const [sm, setSm] = useState(init[0] % 60);
  const [eh, setEh] = useState(Math.floor(init[1] / 60));
  const [em, setEm] = useState(init[1] % 60);
  const [by, setBy] = useState(res.reserved_by);
  const [purpose, setPurpose] = useState(res.purpose);
  const [endDate, setEndDate] = useState(res.end_date ?? "");
  const [err, setErr] = useState("");

  const isMulti = purpose === MULTI_DAY_PURPOSE;
  const mtEnd = mtEndOf(res.date, endDate, isMulti);
  const mtLabel = mtEnd ? nightsLabelOf(res.date, mtEnd) : "";

  // 예약자 선택지: 현재 값 + 본인 이름 + 소속 팀명(최대 3개)
  const reserverOpts = Array.from(new Set([res.reserved_by, myName, ...myTeamNames]));
  // 용도 선택지: 현재 값 + 기본. 레슨/정기공연/MT/운영진회의는 운영진만
  const purposeOpts = Array.from(
    new Set([res.purpose, "합주", "개인연습", ...(canManage ? OP_PURPOSES : [])]),
  );

  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    setErr("");
    if (!isMulti) {
      const startMin = sh * 60 + sm;
      const endMin = eh * 60 + em;
      if (endMin <= startMin) {
        setErr("종료 시간이 시작 시간보다 늦어야 합니다.");
        return;
      }
      const range: [number, number] = [startMin, endMin];
      if (others.some((r) => overlaps(range, parseRange(r.time_label)))) {
        setErr("이미 예약된 시간과 겹칩니다. 다른 시간을 선택해 주세요.");
        return;
      }
    }
    const reservedBy = by.trim();
    if (!reservedBy) return;
    setBusy(true);
    try {
      const msg = await onSave({
        time_label: isMulti ? mtLabel : `${pad(sh)}:${pad(sm)} - ${pad(eh)}:${pad(em)}`,
        reserved_by: reservedBy,
        purpose,
        end_date: isMulti ? mtEnd : null,
      });
      if (msg) setErr(msg); // 서버 최신 데이터와 겹침 — 폼 유지한 채 오류 표시
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card mt-12">
      <div className="form-grid">
        {isMulti ? (
          <div className="field">
            <label>MT 기간 (1박2일 등)</label>
            <div className="flex items-center gap-8">
              <input className="input grow" value={mdLabel(res.date)} disabled readOnly />
              <span className="dim">~</span>
              <input
                className="input grow"
                type="date"
                min={addDaysStr(res.date, 1)}
                value={mtEnd}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
            <p className="dim" style={{ fontSize: 12, marginTop: 4 }}>{mtLabel}</p>
          </div>
        ) : (
          <>
            <TimeField label="시작 시간" h={sh} m={sm} setH={setSh} setM={setSm} />
            <TimeField label="종료 시간" h={eh} m={em} setH={setEh} setM={setEm} />
          </>
        )}
        {err && <p className="form-error">{err}</p>}
        <div className="field">
          <label>예약자</label>
          {reserverOpts.length > 1 ? (
            <select className="select" value={by} onChange={(e) => setBy(e.target.value)}>
              {reserverOpts.map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          ) : (
            <input className="input" value={by} disabled readOnly />
          )}
        </div>
        <div className="field">
          <label>용도</label>
          <select className="select" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
            {purposeOpts.map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-8">
          <button className="btn amber grow" disabled={busy} onClick={save}>
            {busy && <span className="spinner" />}
            {busy ? "저장 중…" : "수정 저장"}
          </button>
          <button className="btn ghost" disabled={busy} onClick={onCancel}>
            취소
          </button>
        </div>
      </div>
    </div>
  );
}
