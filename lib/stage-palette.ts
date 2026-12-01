// 공유 이미지(PNG) 공용 색 — 앱과 같은 기투 Dark Stage 토큰(app/globals.css :root)을 그대로 읽는다.
// 브라우저 전용(canvas 그릴 때 호출). 토큰을 바꾸면 이미지도 같이 바뀐다.
export function stagePalette() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    bg: v("--bg"),
    head: v("--surface-2"), // 표 머리글·노브 면
    line: v("--border-strong"),
    text: v("--text"),
    muted: v("--text-muted"),
    dim: v("--text-dim"),
    accent: v("--accent"),
    accentSoft: v("--accent-soft"),
    onAccent: v("--on-accent"), // 앰버 위 글자
    danger: v("--danger"),
    dangerSoft: v("--danger-soft"),
  };
}

export type StagePalette = ReturnType<typeof stagePalette>;
