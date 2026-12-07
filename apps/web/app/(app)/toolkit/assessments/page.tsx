import Link from "next/link";
import { ArrowRight, CheckCircle2, ClipboardList, FileSpreadsheet } from "../../../../components/ui/icons.js";

/**
 * Màn chọn của mục "Kiểm tra & phiếu học".
 *
 * Hai công cụ này trước đây là hai mục sidebar riêng, nhưng với giáo viên đều là
 * việc ra bài cho học sinh làm — gộp lại để danh sách bên trái ngắn đi và chỗ
 * tìm rõ hơn.
 *
 * Hai thẻ cố ý CÂN NHAU, không thẻ nào gắn nhãn "khuyên dùng": chọn cái nào là
 * do tiết học cần gì, không có cái nào tốt hơn cái nào.
 *
 * Hai đường dẫn cũ (`/toolkit/quizzes`, `/toolkit/worksheets`) giữ nguyên nên
 * mọi liên kết sâu đang có — từ dashboard, bản demo, prefetch điều hướng — vẫn
 * chạy; màn này chỉ thêm một cửa vào.
 */

const OPTIONS = [
  {
    href: "/toolkit/quizzes",
    icon: ClipboardList,
    title: "Đề kiểm tra",
    description:
      "Tạo đề từ một bài đã soạn, tải đề tham khảo lên để hệ thống bóc câu hỏi, và soát ngân hàng câu hỏi của bạn.",
    points: [
      "Bám khung mức độ theo đúng cấp học",
      "Tải đề PDF/Word lên để dùng lại câu hỏi",
      "Kèm đáp án trong bản dành cho giáo viên",
    ],
    cta: "Vào đề kiểm tra",
  },
  {
    href: "/toolkit/worksheets",
    icon: FileSpreadsheet,
    title: "Phiếu học tập",
    description:
      "Thiết kế phiếu bám sát nguồn nội dung đã chọn, xem trước kế hoạch rồi chỉnh sửa trực tiếp trên khổ A4.",
    points: [
      "Chọn nguồn: giáo án, SGK hoặc mô tả tự do",
      "Chọn mục đích: khởi động, luyện tập, về nhà…",
      "Chỉnh trực tiếp trên khổ A4 rồi in",
    ],
    cta: "Vào phiếu học tập",
  },
] as const;

export default function AssessmentsChooserPage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-ink-900 md:text-3xl">Kiểm tra &amp; phiếu học</h1>
        <p className="mt-1 text-sm text-ink-500">Bạn muốn tạo gì cho học sinh?</p>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {OPTIONS.map((option) => (
          <Link
            key={option.href}
            href={option.href}
            className="group flex flex-col gap-4 rounded-2xl border border-canvas-300 bg-canvas-50 p-6 shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-100 md:p-8"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
              <option.icon className="h-6 w-6" aria-hidden="true" />
            </span>
            <span>
              <span className="block text-xl font-bold text-ink-900">{option.title}</span>
              <span className="mt-2 block text-sm leading-6 text-ink-700">{option.description}</span>
            </span>
            <ul className="flex flex-col gap-1.5 text-sm text-ink-700">
              {option.points.map((point) => (
                <li key={point} className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
                  {point}
                </li>
              ))}
            </ul>
            <span className="mt-auto inline-flex items-center gap-2 self-start rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm font-semibold text-brand-700 transition group-hover:gap-3">
              {option.cta}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
