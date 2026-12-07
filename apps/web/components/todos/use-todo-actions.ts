"use client";

import { useCallback } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { TeacherTodo, TodoCategory, TodoPriority, TodoStatus, TodoSubtask } from "@soanday/domain";
import { queryKeys } from "../../lib/client-data/query-keys.js";

export interface TodoDraft {
  title: string;
  notes?: string | null;
  status?: TodoStatus;
  priority?: TodoPriority;
  category?: TodoCategory;
  dueDate?: string | null;
  dueTime?: string | null;
  classLabel?: string | null;
  timetableEntryId?: string | null;
  occursOn?: string | null;
  subtasks?: TodoSubtask[];
}

export type TodoPatch = Partial<Omit<TodoDraft, "title">> & { title?: string };

/** Mã lỗi từ API → câu tiếng Việt cho người dùng. */
export function todoErrorMessage(code: string | undefined): string {
  switch (code) {
    case "occurrence_mismatch": return "Ngày đã chọn không có tiết này trong thời khoá biểu.";
    case "occurrence_required": return "Hãy chọn buổi dạy cụ thể để gắn việc.";
    case "entry_not_found": return "Tiết dạy này không còn trong thời khoá biểu.";
    case "due_time_requires_date": return "Hãy chọn ngày hạn trước khi đặt giờ.";
    case "not_found": return "Việc này không còn tồn tại.";
    case "unauthorized": return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
    case "invalid_input": return "Thông tin chưa hợp lệ. Kiểm tra lại tên việc và hạn.";
    default: return "Chưa lưu được. Vui lòng thử lại.";
  }
}

export class TodoRequestError extends Error {
  constructor(readonly code: string | undefined) {
    super(todoErrorMessage(code));
  }
}

async function send<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) throw new TodoRequestError(body?.error);
  return body as T;
}

type Holder = { todos: TeacherTodo[] };
const isHolder = (value: unknown): value is Holder =>
  typeof value === "object" && value !== null && Array.isArray((value as Holder).todos);

/** Áp một phép biến đổi lên mọi bản sao danh sách việc đang nằm trong cache. */
function patchCaches(client: QueryClient, transform: (todos: TeacherTodo[]) => TeacherTodo[]) {
  for (const key of [queryKeys.todos, queryKeys.dashboardTodayRoot]) {
    client.setQueriesData<unknown>({ queryKey: key }, (old: unknown) => (isHolder(old) ? { ...old, todos: transform(old.todos) } : old));
  }
}

function applyPatch(todo: TeacherTodo, patch: TodoPatch): TeacherTodo {
  const next: TeacherTodo = { ...todo };
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) (next as unknown as Record<string, unknown>)[key] = value;
  }
  if (patch.status !== undefined && patch.status !== todo.status) {
    next.completedAt = patch.status === "done" ? new Date().toISOString() : null;
  }
  if (patch.timetableEntryId === null) next.occursOn = null;
  if (patch.dueDate === null) next.dueTime = null;
  return next;
}

/**
 * Tạo / sửa / xoá việc với cập nhật lạc quan trên MỌI cache đang giữ việc
 * (trang Việc cần làm và dashboard), rồi làm mới từ máy chủ — nên đếm, xếp
 * hạng và nhãn buổi dạy luôn khớp sau mỗi thao tác.
 */
export function useTodoActions() {
  const client = useQueryClient();

  const refresh = useCallback(() => {
    void client.invalidateQueries({ queryKey: queryKeys.todos });
    void client.invalidateQueries({ queryKey: queryKeys.dashboardTodayRoot });
    void client.invalidateQueries({ queryKey: ["todos-week"] });
  }, [client]);

  const create = useCallback(async (draft: TodoDraft): Promise<TeacherTodo> => {
    try {
      const { todo } = await send<{ todo: TeacherTodo }>("/api/todos", { method: "POST", body: JSON.stringify(draft) });
      patchCaches(client, (todos) => [...todos, todo]);
      return todo;
    } finally {
      refresh();
    }
  }, [client, refresh]);

  const update = useCallback(async (id: string, patch: TodoPatch): Promise<TeacherTodo> => {
    patchCaches(client, (todos) => todos.map((todo) => (todo.id === id ? applyPatch(todo, patch) : todo)));
    try {
      const { todo } = await send<{ todo: TeacherTodo }>(`/api/todos/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
      patchCaches(client, (todos) => todos.map((item) => (item.id === id ? todo : item)));
      return todo;
    } finally {
      // Thành công hay thất bại đều làm mới: thất bại thì đây chính là bước hoàn nguyên.
      refresh();
    }
  }, [client, refresh]);

  const remove = useCallback(async (id: string): Promise<void> => {
    patchCaches(client, (todos) => todos.filter((todo) => todo.id !== id));
    try {
      await send<void>(`/api/todos/${id}`, { method: "DELETE" });
    } finally {
      refresh();
    }
  }, [client, refresh]);

  return { create, update, remove };
}
