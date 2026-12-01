import { getMembers, getTeams, getReservationOpen } from "@/lib/db";
import ReservationOpenCard from "@/components/ReservationOpenCard";
import { getSession } from "@/lib/session";
import { can } from "@/lib/roles";
import { PARTS, partRank } from "@/lib/parts";
import MemberList from "@/components/MemberList";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function MembersPage() {
  const [session, members, teams] = await Promise.all([getSession(), getMembers(), getTeams()]);
  // 오픈 카드는 운영진에게만 — 일반 회원은 조회하지 않는다
  const canOpen = can.manageReservations(session?.role);
  const resvOpen = canOpen ? await getReservationOpen() : null;
  const approved = members.filter((m) => m.approved);
  const pending = members.length - approved.length;
  const staff = approved.filter((m) => m.role !== "member").length;

  // 파트별 인원수 — 악기1~3 모두 집계(여러 악기인 회원은 각각 포함). PARTS 순서, 그 외 파트는 뒤에.
  const partCounts = new Map<string, number>();
  for (const m of approved) {
    for (const p of [m.part, m.part2, m.part3]) {
      if (p) partCounts.set(p, (partCounts.get(p) ?? 0) + 1);
    }
  }
  const partSummary = [...partCounts.entries()]
    .sort(([a], [b]) => partRank(a) - partRank(b))
    .map(([p, n]) => `${p} ${n}`)
    .join(" · ");

  return (
    <>
      <div className="page-head">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <h1>운영진</h1>
          {can.manageMembers(session?.role) && (
            <div className="btn-row" style={{ margin: 0 }}>
              <Link href="/schedule" className="btn amber btn-sm" style={{ textDecoration: "none" }}>
                일정관리
              </Link>
              <Link href="/cuesheet" className="btn amber btn-sm" style={{ textDecoration: "none" }}>
                큐시트
              </Link>
              <Link href="/sound-guide/edit" className="btn btn-sm" style={{ textDecoration: "none" }}>
                음향 사용방법 수정
              </Link>
            </div>
          )}
        </div>
        <p>
          회원 {approved.length}명 · 운영진 {staff}명
          {pending > 0 ? ` · 승인 대기 ${pending}명` : ""}
          {partSummary && (
            <span style={{ display: "block", marginTop: 2 }}>{partSummary}</span>
          )}
        </p>
      </div>
      {canOpen && (
        <ReservationOpenCard key={resvOpen ? `${resvOpen.from}~${resvOpen.until}` : "none"} open={resvOpen} />
      )}
      {/* 명단(이름·연락처 포함)은 운영진에게만 전달 — 클라이언트 렌더 가드만으로는
          RSC 페이로드(페이지 소스)에 전체 개인정보가 실려 나간다 */}
      <MemberList initial={can.manageMembers(session?.role) ? members : []} teams={teams} />
    </>
  );
}
