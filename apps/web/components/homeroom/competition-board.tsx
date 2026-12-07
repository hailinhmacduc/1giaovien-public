"use client";

import { useState } from "react";
import Link from "next/link";
import { Trophy, Plus } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { EmptyState } from "./empty-state.js";
import { QuickEventModal, type QuickEventOption, type QuickEventRule } from "./quick-event-modal.js";
import { StudentAvatar } from "./student-avatar.js";
import { Chip } from "./chips.js";

interface Ranking {
  groups: Array<{ id: string; name: string; total: number; eventCount: number }>;
  students: Array<{ id: string; name: string; total: number; eventCount: number }>;
}

const RANK_LABEL = ["Hạng nhất", "Hạng nhì", "Hạng ba"];

/** Huy chương vẽ bằng SVG để đổi màu theo tông của lớp; emoji thì không. */
function Medal({ rank }: { rank: number }) {
  const disc = ["#e3b53f", "#c3ccd4", "#d8a879"][rank - 1];
  const ink = ["#5a3f06", "#4a535a", "#5c3b1c"][rank - 1];
  if (!disc) {
    return (
      <svg className="hr-medal" viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="24" r="11.5" fill="none" stroke="var(--hr-line)" strokeWidth="2.5" />
        <text x="20" y="28.5" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--hr-ink-faint)">{rank}</text>
      </svg>
    );
  }
  return (
    <svg className="hr-medal" viewBox="0 0 40 40" aria-hidden="true">
      <path d="M13 4h14l-4 11h-6z" fill="var(--hr-accent)" opacity={rank === 1 ? 1 : rank === 2 ? 0.7 : 0.55} />
      <circle cx="20" cy="24" r="13" fill={disc} />
      <circle cx="20" cy="24" r="9.5" fill="none" stroke="#ffffff" strokeOpacity=".55" strokeWidth="2" />
      <text x="20" y="28.5" textAnchor="middle" fontSize="13" fontWeight="700" fill={ink}>{rank}</text>
    </svg>
  );
}

export function CompetitionBoard({
  classId,
  ranking,
  students,
  studentGenders = {},
  groups,
  rules,
  journal,
}: {
  classId: string;
  ranking: Ranking;
  students: QuickEventOption[];
  /** Giới tính theo id học sinh, để bảng vàng chọn đúng ảnh vẽ. */
  studentGenders?: Record<string, string | null>;
  groups: QuickEventOption[];
  rules: QuickEventRule[];
  /** Xếp loại tiết 7 ngày gần nhất từ sổ đầu bài; `null` = chưa tiết nào xếp loại. */
  journal?: { ratingCounts: { A: number; B: number; C: number }; ratedPeriods: number; averagePoints: number | null } | null;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const maxGroup = Math.max(1, ...ranking.groups.map((g) => Math.abs(g.total)));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-end">
        <Button onClick={() => setModalOpen(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Ghi nhận thi đua</Button>
      </div>

      <section className="hr-honour">
        <h2>Bảng vàng tuần này</h2>
        <p>Ba bạn nhiều điểm thi đua nhất lớp</p>
        <div className="hr-podium">
          {/* Hạng nhì trái, hạng nhất giữa, hạng ba phải — đúng dáng bục trao giải. */}
          {[1, 0, 2].map((index) => {
            const top = ranking.students[index];
            if (!top) return <div key={index} className="hr-empty-pod">Chưa đủ dữ liệu</div>;
            return (
              <div key={top.id} className={index === 0 ? "hr-pod hr-pod-first" : "hr-pod"}>
                <span className="hr-rank">{RANK_LABEL[index]}</span>
                <StudentAvatar seed={top.id} name={top.name} gender={studentGenders[top.id] ?? null} size={index === 0 ? "xl" : "lg"} />
                <b>{top.name}</b>
                <span className="hr-pod-score">{top.total} điểm thi đua</span>
                <small>{top.eventCount} lượt ghi nhận</small>
              </div>
            );
          })}
        </div>
      </section>

      <Card>
        <h3 className="text-base font-semibold text-ink-900">Nề nếp theo sổ đầu bài (7 ngày gần nhất)</h3>
        {journal && journal.ratedPeriods > 0 ? (
          <p className="mt-1 text-sm text-ink-500">
            {`${journal.ratedPeriods} tiết đã xếp loại — A: ${journal.ratingCounts.A}, B: ${journal.ratingCounts.B}, C: ${journal.ratingCounts.C}. Điểm nề nếp trung bình ${journal.averagePoints}/10.`}
          </p>
        ) : (
          /* Bảo GVCN "ghi ở tab Sổ đầu bài" rồi bắt họ tự đi tìm tab đó là để
             họ ở ngõ cụt; ô trống nào cũng phải có đường đi tiếp. */
          <p className="mt-1 text-sm text-ink-500">
            Chưa tiết nào được xếp loại.{" "}
            <Link href={`/so-chu-nhiem/${classId}/so-dau-bai`} className="hr-link">Ghi sổ đầu bài</Link>{" "}
            để tính vào thi đua tuần.
          </p>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <h3 className="text-base font-semibold text-ink-900">Bảng xếp hạng tổ</h3>
          {ranking.groups.length > 0 ? (
            <ol className="hr-race mt-3">
              {ranking.groups.map((g, i) => (
                <li key={g.id} className="hr-race-row">
                  <Medal rank={i + 1} />
                  <div className="min-w-0">
                    <div className="hr-race-name">
                      <span>{g.name}</span>
                      <span>{g.total} điểm</span>
                    </div>
                    <div className="hr-bar">
                      <i style={{ width: `${(Math.max(0, g.total) / maxGroup) * 100}%` }} />
                    </div>
                  </div>
                  {i === 0 && g.total > 0 ? <Chip tone="success">Dẫn đầu</Chip> : <span />}
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-4 text-sm text-ink-500">Chưa có dữ liệu thi đua. Nhấn “Ghi nhận thi đua” để bắt đầu.</p>
          )}
        </Card>

        <Card>
          <h3 className="text-base font-semibold text-ink-900">Top học sinh</h3>
          {ranking.students.length > 0 ? (
            <ol className="mt-3 space-y-2">
              {ranking.students.slice(0, 10).map((s, i) => (
                <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2 text-ink-800">
                    <span className="w-4 shrink-0 text-ink-500">{i + 1}</span>
                    <StudentAvatar seed={s.id} name={s.name} gender={studentGenders[s.id] ?? null} size="sm" />
                    <span className="truncate">{s.name}</span>
                  </span>
                  <span className="shrink-0 font-medium text-ink-900">{s.total}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-4 text-sm text-ink-500">Chưa có điểm cá nhân.</p>
          )}
        </Card>
      </div>

      <Card>
        <h3 className="text-base font-semibold text-ink-900">Quy tắc thi đua</h3>
        {rules.length > 0 ? (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {rules.map((r) => (
              <div key={r.id} className="flex items-center justify-between rounded-lg border border-canvas-200 px-3 py-2 text-sm">
                <span className="text-ink-700">{r.name}</span>
                <span className={r.default_points >= 0 ? "font-medium text-emerald-600" : "font-medium text-rose-600"}>{r.default_points >= 0 ? "+" : ""}{r.default_points}</span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState icon={<Trophy className="h-6 w-6" />} title="Chưa có quy tắc thi đua" description="Thêm quy tắc trong phần Cài đặt." />
        )}
      </Card>

      <QuickEventModal classId={classId} students={students} groups={groups} rules={rules} open={modalOpen} onClose={() => setModalOpen(false)} defaultScope="group" />
    </div>
  );
}
