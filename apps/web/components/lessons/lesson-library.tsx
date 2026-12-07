"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, Trash2 } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { invalidateToolkitLessons } from "../../lib/client-data/invalidation.js";

export type LessonLibraryItem = {
  id: string;
  title: string;
  status: string;
  updatedAt: string;
};

export function LessonLibrary({ lessons: initialLessons }: { lessons: LessonLibraryItem[] }) {
  const queryClient = useQueryClient();
  const [lessons, setLessons] = useState(initialLessons);
  const [deleteCandidate, setDeleteCandidate] = useState<LessonLibraryItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setLessons(initialLessons), [initialLessons]);

  async function deleteLesson(lesson: LessonLibraryItem) {
    setDeleteCandidate(null);
    setDeletingId(lesson.id);
    setError(null);

    try {
      const response = await fetch(`/api/lesson-plans/${encodeURIComponent(lesson.id)}`, { method: "DELETE" });
      if (response.status !== 204) throw new Error("lesson deletion failed");
      queryClient.setQueryData<{ items: Array<{ id: string }> }>(queryKeys.lessons, (current) => current
        ? { ...current, items: current.items.filter((item) => item.id !== lesson.id) }
        : current);
      setLessons((current) => current.filter((item) => item.id !== lesson.id));
      void invalidateToolkitLessons(queryClient);
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard, refetchType: "active" });
    } catch {
      setError("Không thể xóa giáo án. Vui lòng thử lại.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      <Card>
        {lessons.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-canvas-300 text-xs uppercase tracking-wide text-ink-500">
                  <th scope="col" className="py-2 font-medium">Tên bài dạy</th>
                  <th scope="col" className="py-2 font-medium">Trạng thái</th>
                  <th scope="col" className="py-2 font-medium">Cập nhật lần cuối</th>
                  <th scope="col" className="py-2 text-right font-medium"><span className="sr-only">Thao tác</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-canvas-200">
                {lessons.map((lesson) => (
                  <tr key={lesson.id}>
                    <td className="py-3 font-medium text-ink-900">
                      {/* The title is the row's primary target — teachers reach
                          for the name, not the small eye icon at the far right. */}
                      <Link
                        href={`/lessons/${encodeURIComponent(lesson.id)}`}
                        className="rounded-sm text-ink-900 hover:text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                      >
                        {lesson.title}
                      </Link>
                    </td>
                    <td className="py-3 text-ink-700">{lesson.status}</td>
                    <td className="py-3 text-ink-500">{lesson.updatedAt}</td>
                    <td className="py-3">
                      <div className="flex justify-end gap-2">
                        <Link href={`/lessons/${encodeURIComponent(lesson.id)}`} aria-label={`Xem giáo án: ${lesson.title}`} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-canvas-300 text-ink-500 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        </Link>
                        <button type="button" disabled={deletingId === lesson.id} onClick={() => setDeleteCandidate(lesson)} aria-label={`Xóa giáo án: ${lesson.title}`} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-canvas-300 text-ink-500 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-50">
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-ink-500">Chưa có giáo án nào trong kho. Hãy tạo giáo án đầu tiên của bạn.</p>
        )}
      </Card>

      {deleteCandidate ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4" role="presentation">
          <div role="dialog" aria-modal="true" aria-label="Xác nhận xóa giáo án" className="w-full max-w-md rounded-2xl bg-canvas-50 p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-ink-900">Xóa giáo án?</h2>
            <p className="mt-2 text-sm text-ink-600">Giáo án “{deleteCandidate.title}” sẽ bị xóa khỏi kho của bạn.</p>
            <div className="mt-5 flex justify-end gap-3">
              <button type="button" onClick={() => setDeleteCandidate(null)} className="rounded-lg border border-canvas-300 px-4 py-2 text-sm font-medium text-ink-700">Hủy</button>
              <button type="button" disabled={deletingId === deleteCandidate.id} onClick={() => void deleteLesson(deleteCandidate)} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">Xóa giáo án</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
