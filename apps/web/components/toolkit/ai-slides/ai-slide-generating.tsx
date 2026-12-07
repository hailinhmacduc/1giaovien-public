"use client";

import React, { useEffect, useMemo, useState } from "react";

import { Check } from "../../ui/icons.js";

/**
 * The wait screen while the worker designs a deck (2–5 minutes in
 * production). The one memorable element is a 16:9 sheet that assembles a
 * slide in front of the teacher — their lesson title typed out, content
 * blocks settling in, an illustration drawn stroke by stroke, a formula box —
 * cycling through three layouts. Beside it, the real pipeline stages, timed
 * from when the deck was created (so a reload does not restart the clock).
 */

const STAGES: Array<{ label: string; until: number }> = [
  { label: "Đọc giáo án", until: 15 },
  { label: "Lên dàn ý và chọn bố cục", until: 45 },
  { label: "Viết nội dung từng slide", until: 130 },
  { label: "Vẽ tranh minh hoạ", until: 220 },
  { label: "Hoàn thiện bộ slide", until: Number.POSITIVE_INFINITY },
];

const TIPS = [
  "Khi bộ slide xong, bấm vào từng ô chữ bên phải để sửa trực tiếp.",
  "Slide nào chưa ưng, gõ lời dặn rồi bấm “Làm lại slide này”.",
  "Muốn tranh khác, bấm “Vẽ lại tranh” và mô tả thêm điều bạn cần.",
  "File PowerPoint tải về giữ nguyên chữ để bạn chỉnh tiếp trên máy.",
  "Nhấn “Trình chiếu” rồi dùng phím ← → để giảng trên lớp.",
];

const SCENE_MS = 6500;

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds} giây`;
  return `${Math.floor(seconds / 60)} phút ${seconds % 60} giây`;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = () => setReduced(query.matches);
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

const STYLES = `
.aisg-sheet{position:relative;aspect-ratio:16/9;width:100%;border-radius:14px;background:#fffdf8;box-shadow:0 1px 0 rgba(20,32,70,.06),0 18px 40px -18px rgba(22,44,110,.35);overflow:hidden}
.aisg-sheet::before{content:"";position:absolute;inset:10px;border:1px dashed rgba(196,150,52,.45);border-radius:9px;pointer-events:none}
.aisg-ribbon{position:absolute;left:0;right:0;top:0;height:6px;background:linear-gradient(90deg,#2448b8,#3d6cf0 55%,#d7a531)}
.aisg-scene{position:absolute;inset:0;padding:8% 7%}
.aisg-pop{opacity:0;transform:translateY(8px) scale(.98);animation:aisg-pop .55s cubic-bezier(.2,.8,.2,1) forwards}
.aisg-grow{transform-origin:left center;transform:scaleX(0);animation:aisg-grow .7s cubic-bezier(.2,.8,.2,1) forwards}
.aisg-draw{stroke-dasharray:420;stroke-dashoffset:420;animation:aisg-draw 1.8s ease-out forwards}
.aisg-fill{opacity:0;animation:aisg-fade .6s ease-out forwards}
.aisg-caret{display:inline-block;width:2px;height:1em;margin-left:2px;vertical-align:-.12em;background:#2448b8;animation:aisg-blink 1s steps(1) infinite}
.aisg-sweep{position:relative;overflow:hidden}
.aisg-sweep::after{content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 30%,rgba(215,165,49,.28) 50%,transparent 70%);transform:translateX(-100%);animation:aisg-sweep 1.6s ease-in-out .9s forwards}
.aisg-bar{position:relative;height:6px;border-radius:999px;background:#e7ecfb;overflow:hidden}
.aisg-bar>span{position:absolute;inset:0 auto 0 0;border-radius:inherit;background:linear-gradient(90deg,#2448b8,#3d6cf0);transition:width 1s ease}
.aisg-bar>span::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.55),transparent);animation:aisg-shine 1.8s linear infinite}
.aisg-dot{animation:aisg-pulse 1.4s ease-in-out infinite}
@keyframes aisg-pop{to{opacity:1;transform:none}}
@keyframes aisg-grow{to{transform:scaleX(1)}}
@keyframes aisg-draw{to{stroke-dashoffset:0}}
@keyframes aisg-fade{to{opacity:1}}
@keyframes aisg-blink{50%{opacity:0}}
@keyframes aisg-sweep{to{transform:translateX(100%)}}
@keyframes aisg-shine{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
@keyframes aisg-pulse{0%,100%{box-shadow:0 0 0 0 rgba(61,108,240,.45)}50%{box-shadow:0 0 0 6px rgba(61,108,240,0)}}
@media (prefers-reduced-motion: reduce){
  .aisg-pop,.aisg-grow,.aisg-draw,.aisg-fill{animation:none;opacity:1;transform:none;stroke-dashoffset:0}
  .aisg-caret,.aisg-sweep::after,.aisg-bar>span::after,.aisg-dot{animation:none}
}
`;

function delay(ms: number): React.CSSProperties {
  return { animationDelay: `${ms}ms` };
}

function CoverScene({ title, typed }: { title: string; typed: number }) {
  return (
    <div className="aisg-scene flex flex-col justify-center">
      <span className="aisg-pop mb-[4%] w-fit rounded-full bg-[#e8eefe] px-[3%] py-[1%] text-[clamp(8px,1.6vw,12px)] font-semibold text-[#2448b8]" style={delay(100)}>Bài học hôm nay</span>
      <p className="max-w-[80%] text-[clamp(14px,3.4vw,30px)] font-bold leading-tight text-[#14224d]">
        {title.slice(0, typed)}
        <span className="aisg-caret" aria-hidden="true" />
      </p>
      <span className="aisg-grow mt-[5%] block h-[3%] w-[22%] rounded-full bg-[#d7a531]" style={delay(900)} />
      <div className="mt-[5%] flex gap-[3%]">
        <span className="aisg-pop h-[1.1em] w-[18%] rounded-md bg-[#eef2fd]" style={delay(1300)} />
        <span className="aisg-pop h-[1.1em] w-[14%] rounded-md bg-[#fbf1d8]" style={delay(1500)} />
      </div>
    </div>
  );
}

function IllustrationScene() {
  return (
    <div className="aisg-scene grid grid-cols-[1.1fr_1fr] items-center gap-[5%]">
      <div>
        <span className="aisg-grow block h-[0.9em] w-[70%] rounded bg-[#2448b8] text-[clamp(12px,2.6vw,22px)]" />
        <div className="mt-[10%] space-y-[6%]">
          {[88, 76, 82].map((width, index) => (
            <div key={width} className="flex items-center gap-[4%]">
              <span className="aisg-pop h-[0.55em] w-[0.55em] shrink-0 rounded-full bg-[#d7a531] text-[clamp(12px,2vw,18px)]" style={delay(500 + index * 350)} />
              <span className="aisg-grow block h-[0.5em] rounded bg-[#d9e1f7] text-[clamp(12px,2vw,18px)]" style={{ width: `${width}%`, ...delay(600 + index * 350) }} />
            </div>
          ))}
        </div>
      </div>
      <svg viewBox="0 0 200 150" className="h-full max-h-[85%] w-full" aria-hidden="true">
        <circle className="aisg-fill" style={delay(1900)} cx="152" cy="34" r="16" fill="#fbe7b0" />
        <path className="aisg-draw" d="M20 120 L100 108 L180 120 L180 40 L100 28 L20 40 Z" fill="none" stroke="#2448b8" strokeWidth="3" strokeLinejoin="round" />
        <path className="aisg-draw" style={delay(500)} d="M100 28 L100 108" fill="none" stroke="#2448b8" strokeWidth="3" />
        <path className="aisg-draw" style={delay(900)} d="M36 58 L84 50 M36 74 L84 66 M36 90 L72 84 M116 50 L164 58 M116 66 L164 74 M116 82 L150 88" fill="none" stroke="#9fb3ea" strokeWidth="3" strokeLinecap="round" />
        <path className="aisg-draw" style={delay(1400)} d="M150 22 l3 -8 3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 Z" fill="none" stroke="#d7a531" strokeWidth="2.5" strokeLinejoin="round" />
        <path className="aisg-fill" style={delay(2000)} d="M20 120 L100 108 L180 120 L180 128 L100 116 L20 128 Z" fill="#e8eefe" />
      </svg>
    </div>
  );
}

function FormulaScene() {
  return (
    <div className="aisg-scene flex flex-col justify-center gap-[6%]">
      <span className="aisg-grow block h-[0.9em] w-[46%] rounded bg-[#2448b8] text-[clamp(12px,2.6vw,22px)]" />
      <div className="aisg-pop aisg-sweep flex items-center justify-center gap-[3%] rounded-xl border border-[#c9d5f6] bg-[#f3f6fe] py-[5%] font-serif text-[clamp(14px,3vw,28px)] italic text-[#14224d]" style={delay(300)}>
        <Fraction top="a" bottom="b" /> = <Fraction top="c" bottom="d" /> = <Fraction top="a + c" bottom="b + d" />
      </div>
      <div className="grid grid-cols-3 gap-[4%]">
        {["#eef2fd", "#fbf1d8", "#e8f5ee"].map((color, index) => (
          <span key={color} className="aisg-pop block aspect-[3/1] rounded-lg" style={{ background: color, ...delay(900 + index * 220) }} />
        ))}
      </div>
    </div>
  );
}

function Fraction({ top, bottom }: { top: string; bottom: string }) {
  return (
    <span className="inline-flex flex-col items-center leading-none">
      <span className="px-1">{top}</span>
      <span className="my-[0.12em] h-px w-full bg-current" />
      <span className="px-1">{bottom}</span>
    </span>
  );
}

export function AiSlideGenerating({ title, createdAt }: { title: string; createdAt?: string | null }) {
  const reducedMotion = usePrefersReducedMotion();
  const startedAt = useMemo(() => {
    const parsed = createdAt ? Date.parse(createdAt) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : Date.now();
  }, [createdAt]);
  const [now, setNow] = useState(() => Date.now());
  const [scene, setScene] = useState(0);
  const [typed, setTyped] = useState(0);
  const cleanTitle = title.trim() || "Bài giảng của bạn";

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const timer = window.setInterval(() => setScene((value) => (value + 1) % 3), SCENE_MS);
    return () => window.clearInterval(timer);
  }, [reducedMotion]);

  useEffect(() => {
    if (scene !== 0) return;
    if (reducedMotion) {
      setTyped(cleanTitle.length);
      return;
    }
    setTyped(0);
    const timer = window.setInterval(() => {
      setTyped((value) => {
        if (value >= cleanTitle.length) {
          window.clearInterval(timer);
          return value;
        }
        return value + 1;
      });
    }, 45);
    return () => window.clearInterval(timer);
  }, [scene, cleanTitle, reducedMotion]);

  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const stageIndex = STAGES.findIndex((stage) => seconds < stage.until);
  // Estimated only: approaches but never reaches 100% until the deck is ready.
  const percent = Math.min(96, Math.round(100 * (1 - Math.exp(-seconds / 150))));
  const tip = TIPS[Math.floor(seconds / 8) % TIPS.length];

  return (
    <section
      role="status"
      aria-label="Tiến trình tạo slide"
      className="overflow-hidden rounded-2xl border border-[#dfe5f6] bg-white/80 p-5 shadow-sm sm:p-8"
    >
      <style>{STYLES}</style>
      <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="aisg-sheet" aria-hidden="true">
          <div className="aisg-ribbon" />
          {scene === 0 ? <CoverScene key={`cover-${scene}`} title={cleanTitle} typed={typed} /> : null}
          {scene === 1 ? <IllustrationScene key="illustration" /> : null}
          {scene === 2 ? <FormulaScene key="formula" /> : null}
        </div>

        <div className="flex flex-col gap-5">
          <div>
            <h2 className="text-xl font-semibold text-[#14224d]">AI đang thiết kế bộ slide của bạn</h2>
            <p className="mt-1 text-sm leading-6 text-ink-600">{cleanTitle}</p>
          </div>

          <ol className="flex flex-col gap-3" aria-label="Các bước">
            {STAGES.map((stage, index) => {
              const done = index < stageIndex;
              const current = index === stageIndex;
              return (
                <li key={stage.label} aria-current={current ? "step" : undefined} className="flex items-center gap-3 text-sm">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                      done ? "bg-[#2448b8] text-white" : current ? "aisg-dot bg-white text-[#2448b8] ring-2 ring-[#3d6cf0]" : "bg-[#eef1f8] text-[#9aa3b8]"
                    }`}
                  >
                    {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}
                  </span>
                  <span className={done ? "text-ink-500" : current ? "font-semibold text-[#14224d]" : "text-[#9aa3b8]"}>{stage.label}</span>
                </li>
              );
            })}
          </ol>

          <div>
            <div className="aisg-bar"><span style={{ width: `${percent}%` }} /></div>
            <p className="mt-2 flex justify-between text-xs text-ink-500">
              <span>Đã chạy {formatElapsed(seconds)}</span>
              <span>Thường mất 2–5 phút</span>
            </p>
          </div>

          <p className="rounded-lg bg-[#fbf6e8] px-3 py-2 text-xs leading-5 text-[#6b5518]">{tip}</p>
          <p className="text-xs leading-5 text-ink-500">Bạn có thể rời trang này. Bộ slide vẫn được tạo tiếp và sẽ nằm trong “Bộ slide gần đây”.</p>
        </div>
      </div>
    </section>
  );
}
