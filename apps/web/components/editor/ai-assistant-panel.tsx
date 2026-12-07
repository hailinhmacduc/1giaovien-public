"use client";

import type { LucideIcon } from "../ui/icons.js";
import { Bot, HelpCircle, PencilLine, Scissors, Send, Users } from "../ui/icons.js";

const QUICK_ACTIONS: { icon: LucideIcon; tint: string; title: string; hint: string }[] = [
  { icon: Scissors, tint: "bg-brand-50 text-brand-600", title: "Rút gọn nội dung", hint: "Tối ưu ngôn ngữ, giữ ý chính" },
  { icon: Users, tint: "bg-[#e7f6ee] text-[#16a668]", title: "Thêm hoạt động nhóm", hint: "Gợi ý hoạt động tương tác" },
  { icon: HelpCircle, tint: "bg-[#f1ecfe] text-[#7c5cfc]", title: "Tạo câu hỏi kiểm tra", hint: "Sinh câu hỏi trắc nghiệm/tự luận" },
  { icon: PencilLine, tint: "bg-[#fdf3e0] text-[#e8a020]", title: "Viết lại dễ hiểu hơn", hint: "Giải thích ngắn gọn, dễ hiểu" },
];

/**
 * Right column, below the quality inspector: the "Trợ lý 1giaovien" card.
 * Every affordance here (quick actions, chat input, send) is a visual
 * placeholder for a later slice — disabled with a "Sắp có" title, never
 * relying on colour alone to signal that.
 */
export function AiAssistantPanel() {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-canvas-300 bg-canvas-50 p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-100 text-brand-600">
          <Bot className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-sm font-semibold text-ink-900">Trợ lý 1giaovien</h2>
          <p className="text-xs text-ink-500">Tôi có thể giúp gì cho bài dạy này?</p>
        </div>
      </div>

      <ul className="flex flex-col gap-2">
        {QUICK_ACTIONS.map((action) => {
          const Icon = action.icon;
          return (
            <li key={action.title}>
              <button
                type="button"
                disabled
                title="Sắp có"
                className="flex w-full cursor-not-allowed items-center gap-3 rounded-xl border border-canvas-300 px-3 py-2.5 text-left"
              >
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${action.tint}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink-700">{action.title}</span>
                  <span className="block truncate text-xs text-ink-500">{action.hint}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex items-center gap-2 rounded-xl border border-canvas-300 bg-canvas-100 px-3 py-2">
        <input
          type="text"
          disabled
          title="Sắp có"
          placeholder="Hỏi bất kỳ điều gì về bài dạy…"
          aria-label="Hỏi trợ lý AI"
          className="min-w-0 flex-1 cursor-not-allowed bg-transparent text-sm text-ink-700 placeholder:text-ink-500 outline-none"
        />
        <button
          type="button"
          disabled
          title="Sắp có"
          aria-label="Gửi"
          className="flex h-8 w-8 shrink-0 cursor-not-allowed items-center justify-center rounded-lg bg-brand-500 text-white opacity-60"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <p className="text-xs leading-relaxed text-ink-500">
        Nội dung AI có thể không hoàn toàn chính xác. Vui lòng kiểm tra trước khi sử dụng.
      </p>
    </div>
  );
}
