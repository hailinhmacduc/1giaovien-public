import Link from "next/link";
import { Sparkles } from "../ui/icons.js";
import { ChimLac, Crane, DongSonDrum } from "../ui/culture.js";

export type Gender = "male" | "female" | "other" | null;

/** Vietnamese honorific from the stored gender; neutral "Thầy/Cô" when unset. */
function honorificFor(gender: Gender): string {
  if (gender === "male") return "Thầy";
  if (gender === "female") return "Cô";
  return "Thầy/Cô";
}

/** "Chào Cô Minh Anh" / "Chào Thầy/Cô Minh Anh" — falls back to "Chào bạn" with no name. */
function greetingFor(name: string, gender: Gender): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "bạn") return "Chào bạn";
  return `Chào ${honorificFor(gender)} ${trimmed}`;
}

/** "Thứ Năm, 21/08/2026" — capitalised weekday for a warm, human header line. */
function todayLabel(): string {
  const formatted = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date());
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

/**
 * Dashboard hero (blue-gold Đông Sơn): deep-blue gradient banner with a faint
 * gold trống-đồng watermark and a gliding crane. Greets the teacher by
 * honorific + name with today's date, a warm intro line, and one gold CTA.
 */
export function HeroBanner({ greetingName, gender = null }: { greetingName: string; gender?: Gender }) {
  return (
    <section className="relative overflow-hidden rounded-2xl bg-hero-gradient px-6 py-7 text-white shadow-soft md:px-9 md:py-9">
      {/* Culture watermarks */}
      <DongSonDrum
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-28 h-[26rem] w-[26rem] text-[rgba(255,226,150,0.16)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(130%_120%_at_88%_-15%,rgba(242,197,104,0.20),transparent_55%)]"
      />

      <div className="relative z-10 flex items-center gap-6">
        <div className="max-w-xl">
          <ChimLac aria-hidden="true" className="mb-3 h-8 w-auto text-gold-400 drop-shadow-sm" />
          <h1 className="font-display text-2xl font-extrabold tracking-tight md:text-[2rem]">
            {greetingFor(greetingName, gender)}! <span className="align-middle">👋</span>
          </h1>
          <p className="mt-1 text-sm font-medium text-[rgba(255,238,200,0.92)]">{todayLabel()}</p>
          <p className="mt-3 max-w-lg text-sm text-white/85 md:text-base">
            1giaovien đồng hành cùng thầy cô sáng tạo bài giảng, tiết kiệm thời gian để tập trung vào điều quan trọng
            nhất: truyền cảm hứng cho học sinh.
          </p>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/lessons/new"
              className="inline-flex items-center gap-2 rounded-xl bg-gold-gradient px-5 py-3 text-sm font-bold text-[#5a3208] shadow-[0_6px_18px_rgba(180,120,20,0.35)] ring-1 ring-white/30 transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Tạo giáo án bằng AI
            </Link>
          </div>
        </div>

        {/* Right side — the gold crane gliding across the drum, trailed by a
            small chim Lạc from the same motif set. */}
        <div className="pointer-events-none relative ml-auto hidden h-44 w-80 shrink-0 items-center justify-center lg:flex" aria-hidden="true">
          <Crane className="h-36 w-auto text-gold-400 drop-shadow-[0_6px_16px_rgba(0,0,0,0.28)]" />
          <ChimLac className="absolute -top-4 right-4 h-10 w-auto text-[rgba(255,226,150,0.85)]" />
          <Sparkles className="absolute right-4 top-2 h-5 w-5 text-gold-300" />
          <Sparkles className="absolute left-6 bottom-4 h-4 w-4 text-[rgba(255,238,200,0.72)]" />
        </div>
      </div>
    </section>
  );
}
