import { ContributionWizard } from "../../../../components/templates/contribution-wizard.js";
import { MyContributions } from "../../../../components/templates/my-contributions.js";
import { FileCheck2, ShieldCheck, Upload, Users } from "../../../../components/ui/icons.js";

export default async function TemplateContributionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const status = first(params.status);
  const view = first(params.view);
  if (status || view) return <MyContributions initialStatus={statusForFilter(status)} initialItemId={view} />;
  const step = first(params.step);
  return <div className="space-y-5"><ContributionWizard initialStep={step === "guide" || step === "policy" ? step : "source"} />{step === "guide" ? <ContributionGuidance kind="guide" /> : null}{step === "policy" ? <ContributionGuidance kind="policy" /> : null}</div>;
}

function ContributionGuidance({ kind }: { kind: "guide" | "policy" }) {
  if (kind === "guide") return <section className="mx-auto max-w-5xl rounded-2xl border border-canvas-300 bg-canvas-50 p-5 sm:p-6"><h2 className="text-lg font-semibold text-ink-900 sm:text-xl">Hướng dẫn chia sẻ giáo án</h2><div className="mt-4 grid gap-4 sm:grid-cols-3"><Guide icon={FileCheck2} title="1. Chọn nguồn" text="Dùng một giáo án đã soạn trong 1giaovien hoặc tải file PDF/DOCX tối đa 20 MB." /><Guide icon={ShieldCheck} title="2. Xác nhận" text="Kiểm tra metadata, quyền chia sẻ và loại bỏ dữ liệu cá nhân học sinh." /><Guide icon={Users} title="3. Chia sẻ ngay" text="Xem lại lần cuối rồi bấm Chia sẻ ngay. Mẫu sẽ xuất hiện công khai trong thư viện." /></div></section>;
  return <section className="mx-auto max-w-5xl rounded-2xl border border-canvas-300 bg-canvas-50 p-5 sm:p-6"><h2 className="text-lg font-semibold text-ink-900 sm:text-xl">Quy định cộng đồng</h2><ul className="mt-4 grid gap-3 text-sm leading-6 text-ink-500"><li className="flex gap-2"><ShieldCheck className="mt-1 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" /> Chỉ chia sẻ tài liệu bạn có quyền sử dụng và cho phép cộng đồng tham khảo.</li><li className="flex gap-2"><ShieldCheck className="mt-1 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" /> Không đưa tên, mã học sinh, điểm số hoặc dữ liệu định danh vào giáo án.</li><li className="flex gap-2"><ShieldCheck className="mt-1 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" /> Mỗi lần chia sẻ tạo một revision bất biến; nội dung đã công khai không bị thay đổi.</li></ul></section>;
}

function Guide({ icon: Icon, title, text }: { icon: typeof FileCheck2; title: string; text: string }) { return <div className="rounded-xl border border-canvas-300 bg-canvas-50 p-4"><Icon className="h-5 w-5 text-brand-600" aria-hidden="true" /><h3 className="mt-2 text-sm font-semibold text-ink-900">{title}</h3><p className="mt-1 text-sm leading-6 text-ink-500">{text}</p></div>; }
function first(value: string | string[] | undefined): string | undefined { return Array.isArray(value) ? value[0] : value; }

function statusForFilter(value: string | undefined): "ALL" | "DRAFT" | "PENDING_REVIEW" | "PUBLISHED" | "NEEDS_CHANGES" | "REJECTED" | "ARCHIVED" {
  const map: Record<string, "ALL" | "DRAFT" | "PENDING_REVIEW" | "PUBLISHED" | "NEEDS_CHANGES" | "REJECTED" | "ARCHIVED"> = {
    all: "ALL", draft: "DRAFT", pending: "PENDING_REVIEW", pending_review: "PENDING_REVIEW", published: "PUBLISHED", needs_changes: "NEEDS_CHANGES", rejected: "REJECTED", archived: "ARCHIVED",
  };
  return value ? map[value.toLowerCase()] ?? "ALL" : "ALL";
}
