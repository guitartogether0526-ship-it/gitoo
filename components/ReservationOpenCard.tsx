"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveReservationOpen } from "@/lib/schedule-actions";
import { addDaysYmd, dowOf, suggestNextOpen, type ReservationOpen } from "@/lib/reservation-open";
import { kstYmd, koDateLabel } from "@/lib/date";
import { toast } from "@/components/Toaster";
import { stagePalette } from "@/lib/stage-palette";

const FONT = '"Noto Sans KR", sans-serif';
const DOW_MON = ["월", "화", "수", "목", "금", "토", "일"];
// 공지 이미지에 함께 싣는 연습실 이용 규칙 (안내만 — 앱에서 막지는 않는다)
const RULES = ["1주당 2회 예약 가능 (평일 1회 · 주말 1회)", "22시 이후 콘솔 사용 금지"];
const RULE_H = 28;

/** 카톡 공지용 PNG — 기투 테마(다크+앰버). 기간이 칠해진 주 단위 달력 포함 */
function drawOpenPng(open: { from: string; until: string }) {
  const S = 2;
  const W = 480;
  const M = 24;
  const P = stagePalette();
  const blue = P.accent; // 강조색 (변수명은 예전 파란 테마 그대로)
  const blueSoft = P.accentSoft;
  const text = P.text;
  const dim = P.dim;

  // 달력: from 이 속한 주 월요일 ~ until 이 속한 주 일요일
  const start = addDaysYmd(open.from, -((dowOf(open.from) + 6) % 7));
  const end = addDaysYmd(open.until, (7 - dowOf(open.until)) % 7);
  const days: string[] = [];
  for (let d = start; d <= end; d = addDaysYmd(d, 1)) days.push(d);
  const weeks = days.length / 7;

  const cell = (W - M * 2) / 7;
  const CELL_H = 52;
  const gridTop = 214;
  const rulesTop = gridTop + 28 + weeks * CELL_H + 20; // 달력 아래 규칙 칸
  const rulesH = RULES.length * RULE_H + 20;
  const H = rulesTop + rulesH + 84;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.width = W * S;
  canvas.height = H * S;
  ctx.scale(S, S);
  ctx.fillStyle = P.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // 알약 라벨 + 제목 + 기간
  const pillW = 170;
  ctx.fillStyle = blue;
  ctx.beginPath();
  ctx.roundRect((W - pillW) / 2, 36, pillW, 30, 6);
  ctx.fill();
  ctx.fillStyle = P.onAccent;
  ctx.font = `700 14px ${FONT}`;
  ctx.fillText("기타투게더 연습실", W / 2, 51);
  ctx.fillStyle = text;
  ctx.font = `800 30px ${FONT}`;
  ctx.fillText("합주 예약 오픈", W / 2, 106);
  ctx.fillStyle = blue;
  ctx.font = `800 20px ${FONT}`;
  ctx.fillText(`${koDateLabel(open.from)} ~ ${koDateLabel(open.until)}`, W / 2, 152);
  ctx.fillStyle = dim;
  ctx.font = `14px ${FONT}`;
  ctx.fillText(`${koDateLabel(open.until)}까지 예약할 수 있어요`, W / 2, 182);

  // 요일 머리글
  ctx.font = `700 13px ${FONT}`;
  DOW_MON.forEach((d, i) => {
    ctx.fillStyle = i === 6 ? P.danger : text;
    ctx.fillText(d, M + cell * i + cell / 2, gridTop + 12);
  });

  // 날짜 칸 — 기간 안은 파란 칸, 밖은 흐리게. 첫 칸·매월 1일은 "M/D"
  days.forEach((d, i) => {
    const x = M + cell * (i % 7);
    const y = gridTop + 28 + Math.floor(i / 7) * CELL_H;
    const on = open.from <= d && d <= open.until;
    if (on) {
      ctx.fillStyle = blueSoft;
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 2, cell - 4, CELL_H - 4, 8);
      ctx.fill();
    }
    const [, mm, dd] = d.split("-").map(Number);
    ctx.fillStyle = on ? blue : dim;
    ctx.font = `${on ? 800 : 500} 16px ${FONT}`;
    ctx.fillText(i === 0 || dd === 1 ? `${mm}/${dd}` : String(dd), x + cell / 2, y + CELL_H / 2);
  });

  ctx.fillStyle = dim;
  ctx.font = `13px ${FONT}`;
  ctx.fillText("앱 > 연습실 예약에서 날짜를 눌러 예약하세요", W / 2, H - 44);

  // 이용 규칙 — 면 카드에 한 줄씩, 앞에 앰버 점
  ctx.fillStyle = P.head;
  ctx.beginPath();
  ctx.roundRect(M, rulesTop, W - M * 2, rulesH, 10);
  ctx.fill();
  ctx.textAlign = "left";
  ctx.font = `700 15px ${FONT}`;
  RULES.forEach((r, i) => {
    const y = rulesTop + 10 + RULE_H * i + RULE_H / 2;
    ctx.fillStyle = blue;
    ctx.beginPath();
    ctx.arc(M + 20, y, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = text;
    ctx.fillText(r, M + 34, y);
  });
  ctx.textAlign = "center";

  canvas.toBlob(async (blob) => {
    if (!blob) return;
    const name = `합주예약_${open.from}_${open.until}.png`;
    // 폰에서는 공유 시트로 바로 카톡에 보낼 수 있게, 안 되면 내려받기
    const file = new File([blob], name, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return; // 사용자가 공유 취소
      }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, "image/png");
}

/** 운영진 탭 — 합주 예약 오픈. 기본값은 지금 열린 기간 다음 날부터 2주 (부모가 key={from~until} 로 새 기간마다 다시 제안) */
export default function ReservationOpenCard({ open }: { open: ReservationOpen }) {
  const router = useRouter();
  const [next] = useState(() => suggestNextOpen(open, kstYmd()));
  const [from, setFrom] = useState(next.from);
  const [until, setUntil] = useState(next.until);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (busy) return;
    if (!from || !until || from > until) {
      toast("기간을 확인해 주세요.", "error");
      return;
    }
    setBusy(true);
    try {
      const res = await saveReservationOpen(from, until);
      if ("error" in res) toast(res.error, "error");
      else {
        toast(`${koDateLabel(until)}까지 예약을 열었습니다.`, "ok");
        router.refresh();
      }
    } catch {
      toast("저장 요청이 실패했습니다. 네트워크를 확인해 주세요.", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="section-title">합주 예약 오픈</div>
      <div className="card">
        <p className="dim" style={{ fontSize: 13, margin: "0 0 12px" }}>
          {open
            ? `지금 회원 예약 가능: ${koDateLabel(open.until)}까지 (최근 오픈 ${koDateLabel(open.from)} ~)`
            : "아직 오픈한 적 없음 — 지금은 회원이 날짜 제한 없이 예약할 수 있습니다."}
        </p>
        <div className="form-grid">
          <div className="field">
            <label>오픈할 기간</label>
            <div className="flex items-center gap-8">
              <input className="input grow" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              <span className="dim">~</span>
              <input className="input grow" type="date" value={until} min={from} onChange={(e) => setUntil(e.target.value)} />
            </div>
          </div>
          <div className="btn-row" style={{ margin: 0 }}>
            <button className="btn amber grow" disabled={busy} onClick={save}>
              {busy && <span className="spinner" />}
              {busy ? "저장 중…" : "예약 오픈"}
            </button>
            <button className="btn" disabled={!open} onClick={() => open && drawOpenPng(open)}>
              공지 이미지
            </button>
          </div>
        </div>
        <p className="dim" style={{ fontSize: 12, margin: "8px 0 0" }}>
          회원은 끝 날짜까지만 예약할 수 있고, 운영진은 언제든 예약할 수 있습니다. 공지 이미지는 지금 열린 기간으로 만들어집니다.
        </p>
      </div>
    </>
  );
}
