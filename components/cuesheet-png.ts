// 큐시트 팀별 PNG — 화면 표와 같은 배치(채널이 위, 노브가 아래로)를 기투 테마(다크+앰버)로 그린다. 공유·태블릿용.
import { CH_COLS, FADER, FADER_MARKS, MASTER_COLS, faderPos, knobAngle, type TeamCue } from "@/lib/cuesheet";
import { stagePalette, type StagePalette } from "@/lib/stage-palette";

const S = 2; // 고해상도
const M = 24;
const LABEL_W = 76;
const COL_W = 80;
const HEAD_H = 40;
const KNOB_H = 64;
const MUTE_H = 36;
const FADER_H = 140;
/** 큐시트 색 — 앱 테마 토큰에서. 눈금은 흐린 글자색, 트랙은 진한 테두리색 */
const cueColors = (P: StagePalette) => ({ ...P, tick: P.dim, track: P.line });
type CueColors = ReturnType<typeof cueColors>;

const rad = (deg: number) => ((deg - 90) * Math.PI) / 180; // 12시=0 → 캔버스 각도

function drawKnob(ctx: CanvasRenderingContext2D, C: CueColors, cx: number, cy: number, size: number, v: string, center?: string) {
  const deg = knobAngle(v);
  const c = size / 2;
  const from = center ? 0 : -150;
  const lo = deg == null ? 0 : Math.min(from, deg);
  const hi = deg == null ? 0 : Math.max(from, deg);
  ctx.lineCap = "round";
  for (let a = -150; a <= 150; a += 30) {
    const major = a === -150 || a === 0 || a === 150;
    const r2 = c * (major ? 0.74 : 0.8);
    ctx.strokeStyle = deg != null && a >= lo && a <= hi ? C.accent : C.tick;
    ctx.lineWidth = major ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + (c - 0.5) * Math.cos(rad(a)), cy + (c - 0.5) * Math.sin(rad(a)));
    ctx.lineTo(cx + r2 * Math.cos(rad(a)), cy + r2 * Math.sin(rad(a)));
    ctx.stroke();
  }
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = C.track;
  ctx.beginPath();
  ctx.arc(cx, cy, c * 0.62, rad(-150), rad(150));
  ctx.stroke();
  if (deg != null && deg !== from) {
    ctx.strokeStyle = C.accent;
    ctx.beginPath();
    ctx.arc(cx, cy, c * 0.62, rad(lo), rad(hi));
    ctx.stroke();
  }
  ctx.fillStyle = C.head;
  ctx.strokeStyle = C.muted;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, c * 0.48, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  if (deg != null) {
    ctx.strokeStyle = C.text;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + c * 0.42 * Math.cos(rad(deg)), cy + c * 0.42 * Math.sin(rad(deg)));
    ctx.stroke();
  }
}

/** 페이더 — x: 트랙 중심, top~top+h. 왼쪽 눈금(0dB 굵게), 캡 */
function drawFader(ctx: CanvasRenderingContext2D, C: CueColors, x: number, top: number, h: number, v: string) {
  const yOf = (p: number) => top + (1 - p) * h;
  for (const [m, p] of FADER_MARKS) {
    ctx.strokeStyle = m === "0" ? C.text : C.tick;
    ctx.lineWidth = m === "0" ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(x - (m === "0" ? 18 : 14), yOf(p));
    ctx.lineTo(x - 8, yOf(p));
    ctx.stroke();
  }
  ctx.strokeStyle = C.track;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, top + h);
  ctx.stroke();
  const pos = faderPos(v);
  if (pos == null) return;
  const y = yOf(pos);
  ctx.fillStyle = C.muted; // 페이더 캡
  ctx.beginPath();
  ctx.roundRect(x - 9, y - 7, 18, 14, 2);
  ctx.fill();
  ctx.strokeStyle = C.bg;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x - 7, y);
  ctx.lineTo(x + 7, y);
  ctx.stroke();
}

/** 칸 폭에 맞게 글자 크기를 줄여 한 줄로 */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, font: string, weight = 700) {
  let s = size;
  ctx.font = `${weight} ${s}px ${font}`;
  while (s > 9 && ctx.measureText(text).width > maxW) ctx.font = `${weight} ${--s}px ${font}`;
  ctx.fillText(text, x, y);
}

type MasterCell = { label: string; kind: "knob" | "fader" | "text"; v: string; center?: string };

const SIDE_W = 360; // 가로 배치의 오른쪽 칸(마스터·이펙터) 폭
const GAP = 24;

/** landscape: 태블릿 가로용 — 채널 표는 왼쪽, 마스터·개인 이펙터는 오른쪽 칸에 쌓는다 */
export function downloadCuePng(opts: { title: string; date: string; team: string; cue: TeamCue; landscape?: boolean }) {
  const { title, date, team, cue, landscape = false } = opts;
  const font = getComputedStyle(document.body).fontFamily || "sans-serif";
  const C = cueColors(stagePalette());
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const n = cue.ch.length;
  const tableW = LABEL_W + COL_W * n;
  const rowH = CH_COLS.map((c) => (c.options === "toggle" ? MUTE_H : c.options === FADER ? FADER_H : KNOB_H));
  const chH = HEAD_H + rowH.reduce((a, b) => a + b, 0);
  const cells: MasterCell[] = [
    ...MASTER_COLS.map((c) => ({ label: c.label, kind: c.options === FADER ? ("fader" as const) : ("knob" as const), v: cue.master[c.key], center: c.center })),
    { label: "FX 프리셋", kind: "text", v: cue.master.fxPreset },
  ];
  // 세로: 한 줄에 전부. 가로: 좁은 칸이라 노브 / 페이더 / 프리셋 세 줄로
  const masterRows = landscape ? (["knob", "fader", "text"] as const).map((k) => cells.filter((c) => c.kind === k)) : [cells];
  const bodyH = (row: MasterCell[]) => (row.some((c) => c.kind === "fader") ? FADER_H : KNOB_H);
  const masterH = masterRows.reduce((a, row) => a + HEAD_H + bodyH(row), 0);
  const fx = cue.fx.filter((f) => f.part || f.gear || f.vol || f.memo);
  const fxH = fx.length ? HEAD_H + fx.length * 36 : 0;
  const SEC = 34; // 섹션 제목 높이
  const top = 96;
  const sideW = landscape ? SIDE_W : tableW; // 마스터·이펙터 표 폭
  const chBlock = SEC + chH;
  const sideBlock = SEC + masterH + (fx.length ? 24 + SEC + fxH : 0);
  const W = M * 2 + tableW + (landscape ? GAP + SIDE_W : 0);
  const H = top + (landscape ? Math.max(chBlock, sideBlock) : chBlock + 24 + sideBlock) + M;

  canvas.width = W * S;
  canvas.height = H * S;
  ctx.scale(S, S);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "middle";

  // 제목
  ctx.textAlign = "left";
  ctx.fillStyle = C.text;
  ctx.font = `800 26px ${font}`;
  ctx.fillText(`${team}`, M, 40);
  ctx.fillStyle = C.muted;
  ctx.font = `500 15px ${font}`;
  ctx.fillText(`${title} · ${date} · 큐시트`, M, 72);

  const section = (label: string, x: number, y: number) => {
    ctx.textAlign = "left";
    ctx.fillStyle = C.text;
    ctx.font = `800 16px ${font}`;
    ctx.fillText(label, x, y + SEC / 2);
  };
  const grid = (x: number, y: number, colWs: number[], rowHs: number[]) => {
    const w = colWs.reduce((a, b) => a + b, 0);
    const h = rowHs.reduce((a, b) => a + b, 0);
    ctx.fillStyle = C.head;
    ctx.fillRect(x, y, w, rowHs[0]);
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    let yy = y;
    for (const rh of [0, ...rowHs]) {
      yy += rh;
      ctx.moveTo(x, yy);
      ctx.lineTo(x + w, yy);
    }
    let xx = x;
    for (const cw of [0, ...colWs]) {
      xx += cw;
      ctx.moveTo(xx, y);
      ctx.lineTo(xx, y + h);
    }
    ctx.stroke();
  };
  const dash = (cx: number, cy: number) => {
    ctx.fillStyle = C.tick;
    ctx.font = `400 13px ${font}`;
    ctx.fillText("—", cx, cy);
  };
  const knobCell = (cx: number, y: number, h: number, v: string, center?: string) => {
    if (!v) return dash(cx, y + h / 2);
    drawKnob(ctx, C, cx, y + h / 2 - 7, 38, v, center);
    ctx.fillStyle = C.text;
    ctx.font = `700 12px ${font}`;
    ctx.fillText(v, cx, y + h - 9);
  };
  const faderCell = (cx: number, y: number, h: number, v: string) => {
    if (!v) return dash(cx, y + h / 2);
    drawFader(ctx, C, cx - 4, y + 14, h - 28, v);
    ctx.textAlign = "left";
    ctx.fillStyle = C.text;
    ctx.font = `700 13px ${font}`;
    ctx.fillText(v, cx + 10, y + 14 + (1 - (faderPos(v) ?? 0)) * (h - 28));
    ctx.textAlign = "center";
  };

  // 채널 — 채널이 위, 노브가 아래로
  let y = top;
  section("채널", M, y);
  y += SEC;
  grid(M, y, [LABEL_W, ...cue.ch.map(() => COL_W)], [HEAD_H, ...rowH]);
  ctx.textAlign = "center";
  ctx.fillStyle = C.muted;
  ctx.font = `700 12px ${font}`;
  ctx.fillText("CH", M + LABEL_W / 2, y + HEAD_H / 2);
  ctx.fillStyle = C.text;
  cue.ch.forEach((r, i) => fitText(ctx, r.name, M + LABEL_W + COL_W * (i + 0.5), y + HEAD_H / 2, COL_W - 8, 13, font));
  let ry = y + HEAD_H;
  CH_COLS.forEach((col, k) => {
    const h = rowH[k];
    ctx.fillStyle = C.muted;
    ctx.font = `700 12px ${font}`;
    ctx.fillText(col.label, M + LABEL_W / 2, ry + h / 2);
    cue.ch.forEach((r, i) => {
      const x0 = M + LABEL_W + COL_W * i;
      const cx = x0 + COL_W / 2;
      const v = r[col.key];
      if (col.options === "toggle") {
        if (v) {
          ctx.fillStyle = C.dangerSoft;
          ctx.fillRect(x0 + 1, ry + 1, COL_W - 2, h - 2);
          ctx.fillStyle = C.danger;
          ctx.font = `800 12px ${font}`;
          ctx.fillText("MUTE", cx, ry + h / 2);
        } else dash(cx, ry + h / 2);
      } else if (col.options === FADER) faderCell(cx, ry, h, v);
      else knobCell(cx, ry, h, v, col.center);
    });
    ry += h;
  });
  // 마스터·이펙터 — 세로는 채널 표 아래, 가로는 오른쪽 칸
  const sx = landscape ? M + tableW + GAP : M;
  y = landscape ? top : y + chH + 24;

  // 마스터
  section("마스터", sx, y);
  y += SEC;
  for (const row of masterRows) {
    const cw = sideW / row.length;
    const bh = bodyH(row);
    grid(sx, y, row.map(() => cw), [HEAD_H, bh]);
    ctx.textAlign = "center";
    row.forEach((c, i) => {
      const cx = sx + cw * (i + 0.5);
      const by = y + HEAD_H;
      ctx.fillStyle = C.muted;
      ctx.font = `700 12px ${font}`;
      ctx.fillText(c.label, cx, y + HEAD_H / 2);
      if (c.kind === "fader") faderCell(cx, by, bh, c.v);
      else if (c.kind === "knob") knobCell(cx, by + (bh - KNOB_H) / 2, KNOB_H, c.v, c.center);
      else if (c.v) {
        ctx.fillStyle = C.text;
        fitText(ctx, c.v, cx, by + bh / 2, cw - 16, 16, font, 800);
      } else dash(cx, by + bh / 2);
    });
    y += HEAD_H + bh;
  }
  y += 24;

  // 개인 이펙터 (입력된 줄만)
  if (fx.length) {
    section("개인 이펙터", sx, y);
    y += SEC;
    const fw = landscape ? [64, 120, 56] : [110, 240, 100];
    const cols = [...fw, sideW - fw.reduce((a, b) => a + b, 0)];
    grid(sx, y, cols, [HEAD_H, ...fx.map(() => 36)]);
    ctx.textAlign = "center"; // section()이 left 로 바꿔 둔다 — 안 돌리면 칸 가운데부터 그려져 넘친다
    const xs = cols.map((_, i) => sx + cols.slice(0, i).reduce((a, b) => a + b, 0));
    ["파트", "장비", "볼륨", "메모"].forEach((h, i) => {
      ctx.fillStyle = C.muted;
      ctx.font = `700 12px ${font}`;
      ctx.fillText(h, xs[i] + cols[i] / 2, y + HEAD_H / 2);
    });
    fx.forEach((f, r) => {
      const cy = y + HEAD_H + 36 * r + 18;
      ctx.fillStyle = C.text;
      [f.part, f.gear, f.vol, f.memo].forEach((t, i) => fitText(ctx, t || "", xs[i] + cols[i] / 2, cy, cols[i] - 12, 13, font, i === 0 ? 700 : 500));
    });
  }

  canvas.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `큐시트_${date}_${team}${landscape ? "_가로" : ""}.png`.replace(/[\\/:*?"<>|]/g, "_");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, "image/png");
}
