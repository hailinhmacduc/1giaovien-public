"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Dices,
  Flag,
  Gamepad2,
  HelpCircle,
  LayoutGrid,
  ListChecks,
  Maximize2,
  Medal,
  Minimize2,
  Play,
  RotateCcw,
  Scissors,
  Sparkles,
  Star,
  Ticket,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  X,
  type LucideIcon,
} from "../ui/icons.js";
import { GamePlayModal } from "./playable-games.js";
import { StudentAvatar } from "./student-avatar.js";
import { wheelTargetRotation } from "../../lib/homeroom/wheel.js";

/**
 * "Trò chơi" screen (fun classroom tools) — random student pickers driven by
 * the class's real roster so the teacher can call someone to the board, reward
 * a random student, or just lighten the mood. Two modes share the same pool,
 * "no-repeat" option and call history:
 *   • Vòng quay may mắn  — a canvas spinning wheel (matches the mockup).
 *   • Bốc thăm ngẫu nhiên — a fast name-shuffle that slows to a winner.
 * Everything runs client-side; sound is synthesized with the Web Audio API so
 * there is no external asset (CSP-safe, works offline).
 */

type Student = { id: string; full_name: string; gender: string | null };

const COLORS = [
  "#f97316", "#f43f5e", "#ec4899", "#a855f7", "#6366f1", "#3b82f6",
  "#0ea5e9", "#14b8a6", "#22c55e", "#84cc16", "#eab308", "#f59e0b",
];

function shortName(full: string): string {
  const parts = full.trim().split(/\s+/);
  return parts[parts.length - 1] ?? full;
}

type GameIdea = {
  id: string;
  title: string;
  summary: string;
  objective: string;
  play: string;
  time: string;
  players: string;
  accent: string;
  icon: LucideIcon;
  visual: "doors" | "relay" | "speed" | "treasure" | "bingo" | "boats" | "true-false" | "code" | "match" | "hot-seat";
};

const GAME_IDEAS: GameIdea[] = [
  {
    id: "secret-doors",
    title: "Ô cửa bí mật",
    summary: "Mở từng ô cửa để khám phá câu hỏi, điểm thưởng hoặc thử thách bất ngờ.",
    objective: "Tạo nhịp khởi động hồi hộp và khuyến khích học sinh xung phong trả lời.",
    play: "Chia lớp thành đội, lần lượt chọn một ô cửa rồi hoàn thành nội dung phía sau.",
    time: "5–10 phút",
    players: "Cá nhân / đội",
    accent: "from-indigo-500 to-violet-500",
    icon: LayoutGrid,
    visual: "doors",
  },
  {
    id: "word-relay",
    title: "Tiếp sức ghép từ",
    summary: "Các đội chuyền lượt để ghép thuật ngữ, định nghĩa hoặc câu hoàn chỉnh.",
    objective: "Ôn từ khóa và rèn khả năng phối hợp nhanh giữa các thành viên.",
    play: "Mỗi bạn thêm một mảnh từ vào bảng; đội hoàn thành đúng trước sẽ ghi điểm.",
    time: "7–12 phút",
    players: "Theo đội",
    accent: "from-sky-500 to-cyan-500",
    icon: Scissors,
    visual: "relay",
  },
  {
    id: "quickest",
    title: "Ai nhanh hơn?",
    summary: "Một câu hỏi, nhiều đáp án – đội nào giơ tín hiệu đúng và nhanh nhất sẽ thắng.",
    objective: "Kiểm tra mức độ nắm bài trong thời gian ngắn mà cả lớp đều được tham gia.",
    play: "Hiển thị câu hỏi, bật đồng hồ đếm ngược và ghi điểm cho tín hiệu chính xác đầu tiên.",
    time: "3–8 phút",
    players: "Cả lớp",
    accent: "from-orange-500 to-rose-500",
    icon: Trophy,
    visual: "speed",
  },
  {
    id: "treasure-rescue",
    title: "Giải cứu kho báu",
    summary: "Mỗi câu trả lời đúng đưa đội tiến gần hơn tới chiếc rương kho báu cuối bản đồ.",
    objective: "Biến chuỗi câu hỏi luyện tập thành một hành trình có mục tiêu rõ ràng.",
    play: "Đặt các chặng trên bản đồ; vượt qua thử thách để mở khóa cờ đích và phần thưởng.",
    time: "10–15 phút",
    players: "Theo đội",
    accent: "from-amber-500 to-orange-500",
    icon: Flag,
    visual: "treasure",
  },
  {
    id: "knowledge-bingo",
    title: "Bingo kiến thức",
    summary: "Ôn tập nhanh theo ô bingo, cả lớp cùng săn đủ một hàng.",
    objective: "Lặp lại nhiều khái niệm nhỏ theo cách nhẹ nhàng, dễ nhớ và có tính thi đua.",
    play: "Mỗi ô là một đáp án hoặc nhiệm vụ; hoàn thành một hàng ngang, dọc hoặc chéo để bingo.",
    time: "8–12 phút",
    players: "Cá nhân / đội",
    accent: "from-emerald-500 to-teal-500",
    icon: CheckCircle2,
    visual: "bingo",
  },
  {
    id: "knowledge-boats",
    title: "Đua thuyền tri thức",
    summary: "Mỗi đáp án đúng giúp thuyền của đội lướt thêm một đoạn trên đường đua.",
    objective: "Tạo động lực tiến bộ liên tục và giúp học sinh nhìn thấy thành quả của đội.",
    play: "Cập nhật vị trí thuyền sau mỗi câu; đội chạm đích đầu tiên giành huy hiệu.",
    time: "8–15 phút",
    players: "Theo đội",
    accent: "from-blue-500 to-indigo-500",
    icon: BookOpen,
    visual: "boats",
  },
  {
    id: "true-false",
    title: "Đúng hay sai – giơ bảng",
    summary: "Học sinh chọn ĐÚNG hoặc SAI bằng bảng màu, sau đó giải thích thật ngắn gọn.",
    objective: "Phát hiện hiểu lầm nhanh và khuyến khích học sinh nói rõ lý do của mình.",
    play: "Đọc mệnh đề, cho 5 giây suy nghĩ, cả lớp giơ bảng cùng lúc rồi chốt đáp án.",
    time: "5–8 phút",
    players: "Cả lớp",
    accent: "from-pink-500 to-fuchsia-500",
    icon: HelpCircle,
    visual: "true-false",
  },
  {
    id: "team-code",
    title: "Mật mã đồng đội",
    summary: "Giải từng manh mối để ghép thành mật mã cuối cùng của bài học.",
    objective: "Rèn tư duy liên kết, phân công nhiệm vụ và giao tiếp trong nhóm.",
    play: "Mỗi câu đúng mở một ký tự; các đội ghép chuỗi và bấm nút giải mã khi sẵn sàng.",
    time: "10–20 phút",
    players: "Theo đội",
    accent: "from-violet-500 to-purple-500",
    icon: ListChecks,
    visual: "code",
  },
  {
    id: "speed-match",
    title: "Ghép cặp thần tốc",
    summary: "Lật thẻ và tìm cặp khái niệm – ví dụ, công thức – kết quả tương ứng.",
    objective: "Củng cố mối liên hệ giữa hai mảnh kiến thức bằng trí nhớ hình ảnh.",
    play: "Hai lượt lật thẻ mỗi vòng; cặp đúng được giữ lại và cặp nhiều nhất sẽ thắng.",
    time: "6–10 phút",
    players: "Cá nhân / đội",
    accent: "from-cyan-500 to-blue-500",
    icon: Medal,
    visual: "match",
  },
  {
    id: "hot-seat",
    title: "Chiếc ghế nóng",
    summary: "Một bạn ngồi ghế nóng, cả đội gợi ý để bạn đoán đúng từ khóa trong thời gian ngắn.",
    objective: "Luyện diễn đạt, lắng nghe và sử dụng ngôn ngữ bộ môn linh hoạt.",
    play: "Đội lần lượt mô tả mà không nói từ cấm; người trên ghế đoán càng nhiều càng tốt.",
    time: "5–10 phút",
    players: "Theo đội",
    accent: "from-red-500 to-orange-500",
    icon: Star,
    visual: "hot-seat",
  },
];

// ---- Web Audio (synthesized, no assets) -------------------------------------
let audioCtx: AudioContext | null = null;
function tone(freq: number, dur: number, type: OscillatorType, gain: number) {
  try {
    const AC = (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
    audioCtx ??= new AC();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.value = gain;
    o.connect(g);
    g.connect(audioCtx.destination);
    const t = audioCtx.currentTime;
    o.start(t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.stop(t + dur);
  } catch {
    /* audio is a nice-to-have; never let it break the game */
  }
}
const playTick = () => tone(760, 0.03, "square", 0.025);
const playDing = () => {
  [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.28, "sine", 0.07), i * 90));
};

// ---- Spinning wheel ---------------------------------------------------------
function Wheel({ pool, spinning, sound, onWinner, onStart, size = 360 }: {
  pool: Student[];
  spinning: boolean;
  sound: boolean;
  onWinner: (s: Student) => void;
  onStart: () => void;
  size?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rotRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  // Sau khi quay xong, người trúng bị gỡ khỏi pool. Vẽ lại bánh xe với danh
  // sách đã bớt ở đúng góc cũ sẽ đẩy một tên khác vào dưới kim chỉ — giáo viên
  // thấy bánh xe dừng ở "Tùng" trong khi "Đã gọi" ghi "Phạm Quang Vinh".
  // Giữ nguyên khung hình cho tới lượt quay kế tiếp.
  const frozenRef = useRef(false);
  const paintedCountRef = useRef(0);

  const draw = useCallback((list: Student[], rot: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== size * dpr) {
      canvas.width = size * dpr;
      canvas.height = size * dpr;
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const cx = size / 2;
    const cy = size / 2;
    const r = size / 2 - 6;
    const n = list.length;
    if (n === 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, 2 * Math.PI);
      ctx.fillStyle = "#e2e8f0";
      ctx.fill();
      ctx.fillStyle = "#64748b";
      ctx.font = "600 15px system-ui";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Đã gọi hết lớp 🎉", cx, cy);
      return;
    }
    const seg = (2 * Math.PI) / n;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    const fontSize = Math.min(size / 16, Math.max(size / 40, (size * 0.66) / n));
    for (let i = 0; i < n; i++) {
      const a0 = i * seg;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, a0, a0 + seg);
      ctx.closePath();
      ctx.fillStyle = COLORS[i % COLORS.length]!;
      ctx.fill();
      ctx.save();
      ctx.rotate(a0 + seg / 2);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#fff";
      ctx.font = `600 ${fontSize}px ui-sans-serif, system-ui`;
      ctx.fillText(shortName(list[i]!.full_name), r - 12, 0);
      ctx.restore();
    }
    ctx.restore();
    // hub
    const hub = Math.max(24, size * 0.078);
    ctx.beginPath();
    ctx.arc(cx, cy, hub, 0, 2 * Math.PI);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.lineWidth = Math.max(3, size / 90);
    ctx.strokeStyle = "#f59e0b";
    ctx.stroke();
    ctx.fillStyle = "#b45309";
    ctx.font = `700 ${Math.max(12, size / 26)}px system-ui`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("QUAY", cx, cy);
  }, [size]);

  useEffect(() => {
    if (spinning) return;
    if (frozenRef.current && pool.length < paintedCountRef.current) return;
    frozenRef.current = false;
    paintedCountRef.current = pool.length;
    draw(pool, rotRef.current);
  }, [pool, spinning, draw]);

  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); }, []);

  function spin() {
    if (spinning) return;
    const list = pool;
    const n = list.length;
    if (n === 0) return;
    onStart();
    frozenRef.current = false;
    paintedCountRef.current = n;
    const idx = Math.floor(Math.random() * n);
    const start = rotRef.current;
    const turns = 5 + Math.floor(Math.random() * 3);
    // Dừng sao cho tâm ô đã chọn nằm ngay dưới kim chỉ ở đỉnh bánh xe.
    const total = wheelTargetRotation(start, idx, n, turns) - start;
    const dur = 4200;
    const t0 = performance.now();
    let lastTick = 0;
    const frame = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3); // ease-out cubic
      rotRef.current = start + total * e;
      draw(list, rotRef.current);
      if (sound && now - lastTick > 55) { playTick(); lastTick = now; }
      if (p < 1) {
        rafRef.current = requestAnimationFrame(frame);
      } else {
        if (sound) playDing();
        frozenRef.current = true;
        onWinner(list[idx]!);
      }
    };
    rafRef.current = requestAnimationFrame(frame);
  }

  const big = size > 420;
  const pw = Math.round(size / 27); // pointer half-width
  return (
    <div className="flex flex-col items-center gap-6">
      <div className="relative">
        <div
          className="absolute left-1/2 z-10 -translate-x-1/2"
          style={{ top: -6, width: 0, height: 0, borderLeft: `${pw}px solid transparent`, borderRight: `${pw}px solid transparent`, borderTop: `${Math.round(pw * 1.7)}px solid #dc2626` }}
          aria-hidden="true"
        />
        <canvas ref={canvasRef} className="max-w-full rounded-full shadow-lg" aria-label="Vòng quay chọn học sinh" />
      </div>
      <button
        type="button"
        onClick={spin}
        disabled={spinning || pool.length === 0}
        className={`inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-orange-500 to-rose-500 font-semibold text-white shadow-md transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50 ${big ? "px-12 py-4 text-2xl" : "px-8 py-3 text-base"}`}
      >
        <RotateCcw className={big ? "h-7 w-7" : "h-5 w-5"} aria-hidden="true" />
        {spinning ? "Đang quay…" : "QUAY NGAY!"}
      </button>
    </div>
  );
}

// ---- Name shuffle (bốc thăm) ------------------------------------------------
function Shuffle({ pool, spinning, sound, onWinner, onStart, big = false }: {
  pool: Student[];
  spinning: boolean;
  sound: boolean;
  onWinner: (s: Student) => void;
  onStart: () => void;
  big?: boolean;
}) {
  const [display, setDisplay] = useState<string>("• • •");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);
  useEffect(() => { if (!spinning) setDisplay(pool.length ? "• • •" : "Đã gọi hết lớp 🎉"); }, [pool, spinning]);

  function run() {
    if (spinning || pool.length === 0) return;
    onStart();
    const idx = Math.floor(Math.random() * pool.length);
    const total = 28;
    let step = 0;
    const tick = () => {
      if (step >= total) {
        setDisplay(pool[idx]!.full_name);
        if (sound) playDing();
        onWinner(pool[idx]!);
        return;
      }
      setDisplay(pool[Math.floor(Math.random() * pool.length)]!.full_name);
      if (sound) playTick();
      const delay = 45 + Math.pow(step / total, 3) * 420; // ease-out: slows down
      step += 1;
      timerRef.current = setTimeout(tick, delay);
    };
    tick();
  }

  return (
    <div className="flex w-full flex-col items-center gap-6">
      <div className={`flex w-full items-center justify-center rounded-3xl bg-gradient-to-br from-violet-500 via-indigo-500 to-sky-500 shadow-lg ${big ? "min-h-[46vh] max-w-4xl px-8 py-16" : "min-h-[180px] max-w-md px-6 py-10"}`}>
        <span className={`text-center font-bold text-white drop-shadow ${big ? "text-6xl sm:text-7xl" : "text-3xl sm:text-4xl"}`}>{display}</span>
      </div>
      <button
        type="button"
        onClick={run}
        disabled={spinning || pool.length === 0}
        className={`inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-violet-600 to-indigo-600 font-semibold text-white shadow-md transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50 ${big ? "px-12 py-4 text-2xl" : "px-8 py-3 text-base"}`}
      >
        <Ticket className={big ? "h-7 w-7" : "h-5 w-5"} aria-hidden="true" />
        {spinning ? "Đang bốc…" : "BỐC THĂM!"}
      </button>
    </div>
  );
}

function GameIdeaMockup({ idea, large = false }: { idea: GameIdea; large?: boolean }) {
  const cellClass = "flex items-center justify-center rounded-lg bg-white/90 text-[10px] font-bold text-ink-700 shadow-sm";

  return (
    <div
      role="img"
      aria-label={`Mockup trò chơi: ${idea.title}`}
      className={`relative overflow-hidden rounded-xl bg-gradient-to-br ${idea.accent} ${large ? "h-52 sm:h-60" : "h-36"}`}
    >
      <div className="absolute -right-7 -top-10 h-28 w-28 rounded-full bg-white/15" aria-hidden="true" />
      <div className="absolute -bottom-12 -left-8 h-32 w-32 rounded-full bg-white/10" aria-hidden="true" />
      <div className="relative flex h-full flex-col gap-3 p-3">
        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.14em] text-white/85">
          <span>✦ Gợi ý hoạt động</span>
          <span className="rounded-full bg-white/20 px-2 py-1 normal-case tracking-normal">{idea.time}</span>
        </div>

        {idea.visual === "doors" ? (
          <div className="flex flex-1 items-center justify-center gap-2">
            {["01", "02", "03"].map((door, index) => <div key={door} className={`${cellClass} h-16 w-16 border-2 ${index === 1 ? "border-amber-300 bg-amber-50" : "border-white/70"}`}>{door}</div>)}
          </div>
        ) : idea.visual === "relay" ? (
          <div className="flex flex-1 flex-col justify-center gap-2 px-4">
            {["KHÁI", "NIỆM", "ĐÚNG"].map((word, index) => <div key={word} className={`flex items-center gap-2 ${index === 1 ? "translate-x-5" : ""}`}><span className={`${cellClass} h-7 flex-1 border border-white/60`}>{word}</span><ArrowRight className="h-3.5 w-3.5 text-white" aria-hidden="true" /></div>)}
          </div>
        ) : idea.visual === "speed" ? (
          <div className="flex flex-1 flex-col justify-center gap-2 px-4">
            {["Đội Mặt Trời", "Đội Cầu Vồng", "Đội Sao Mai"].map((team, index) => <div key={team} className="flex items-center gap-2"><span className="w-20 truncate text-[10px] font-semibold text-white">{team}</span><div className="h-2 flex-1 rounded-full bg-white/30"><div className="h-full rounded-full bg-white" style={{ width: `${[88, 66, 48][index]}%` }} /></div><span className="text-[10px] font-bold text-white">{[8, 6, 4][index]}</span></div>)}
          </div>
        ) : idea.visual === "treasure" ? (
          <div className="relative flex flex-1 items-center justify-center px-5">
            <div className="h-2 w-full rounded-full bg-white/35"><div className="h-full w-2/3 rounded-full bg-amber-100" /></div>
            <div className="absolute inset-x-6 flex justify-between text-sm"><span>●</span><span>●</span><span>●</span><Flag className="h-5 w-5 text-amber-100" aria-hidden="true" /></div>
            <span className="absolute bottom-1 rounded-full bg-white/90 px-2 py-1 text-[10px] font-bold text-amber-700">Còn 2 chặng!</span>
          </div>
        ) : idea.visual === "bingo" ? (
          <div className="grid flex-1 grid-cols-3 gap-1.5 p-3 sm:p-5">
            {["8", "✓", "12", "✓", "★", "5", "3", "✓", "9"].map((item, index) => <div key={`${item}-${index}`} className={`${cellClass} ${item === "✓" ? "bg-emerald-50 text-emerald-600" : ""}`}>{item}</div>)}
          </div>
        ) : idea.visual === "boats" ? (
          <div className="flex flex-1 flex-col justify-center gap-3 px-3">
            {["A", "B", "C"].map((boat, index) => <div key={boat} className="flex items-center gap-2"><span className="text-sm">🚤</span><div className="h-2 flex-1 rounded-full bg-white/30"><div className="h-full rounded-full bg-white" style={{ width: `${[74, 54, 38][index]}%` }} /></div><span className="rounded bg-white/90 px-1.5 py-0.5 text-[9px] font-bold text-blue-700">{boat}</span></div>)}
          </div>
        ) : idea.visual === "true-false" ? (
          <div className="flex flex-1 items-center justify-center gap-3">
            <div className={`${cellClass} h-16 flex-1 max-w-[110px] border-2 border-emerald-200 bg-emerald-50 text-emerald-600`}>ĐÚNG</div>
            <div className={`${cellClass} h-16 flex-1 max-w-[110px] border-2 border-rose-200 bg-rose-50 text-rose-600`}>SAI</div>
          </div>
        ) : idea.visual === "code" ? (
          <div className="flex flex-1 items-center justify-center gap-2">
            {["?", "8", "?", "4"].map((item, index) => <div key={`${item}-${index}`} className={`${cellClass} h-12 w-12 border-2 ${item === "?" ? "border-amber-200 bg-amber-50 text-amber-600" : "border-white/70"}`}>{item}</div>)}
          </div>
        ) : idea.visual === "match" ? (
          <div className="flex flex-1 items-center justify-center gap-4 px-5">
            <div className="flex flex-col gap-2"><span className={`${cellClass} h-8 w-20`}>MẶT TRỜI</span><span className={`${cellClass} h-8 w-20`}>LÁ CÂY</span></div>
            <div className="flex flex-col gap-2"><span className={`${cellClass} h-8 w-20 bg-amber-50 text-amber-700`}>NĂNG LƯỢNG</span><span className={`${cellClass} h-8 w-20 bg-emerald-50 text-emerald-700`}>QUANG HỢP</span></div>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center">
            <div className="relative flex h-20 w-40 items-center justify-center rounded-2xl border-2 border-white/70 bg-white/90 shadow-lg"><div className="absolute -top-3 flex h-8 w-8 items-center justify-center rounded-full bg-amber-400 text-xs font-bold text-white">?</div><span className="text-xs font-bold text-red-600">GHẾ NÓNG</span></div>
          </div>
        )}
      </div>
    </div>
  );
}

function GameIdeaCard({ idea, index, onOpen, onPlay }: { idea: GameIdea; index: number; onOpen: (idea: GameIdea) => void; onPlay: (idea: GameIdea) => void }) {
  const Icon = idea.icon;
  const titleId = `game-idea-${idea.id}`;

  return (
    <article aria-labelledby={titleId} className="group overflow-hidden rounded-2xl border border-canvas-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-lg">
      <div className="p-3.5 sm:p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className={`flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${idea.accent} text-white shadow-sm`}><Icon className="h-5 w-5" aria-hidden="true" /></span>
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-400">Trò {String(index + 1).padStart(2, "0")}</span>
          </div>
          <span className="rounded-full bg-canvas-50 px-2 py-1 text-[11px] font-medium text-ink-500">Ý tưởng mới</span>
        </div>
        <GameIdeaMockup idea={idea} />
        <div className="mt-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id={titleId} className="text-base font-semibold text-ink-900">{idea.title}</h3>
            <p className="mt-1.5 line-clamp-2 text-sm leading-5 text-ink-500">{idea.summary}</p>
          </div>
          <Icon className="mt-0.5 hidden h-5 w-5 shrink-0 text-brand-500 sm:block" aria-hidden="true" />
        </div>
        <div className="mt-3 flex items-center gap-3 text-xs text-ink-500">
          <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5 text-brand-500" aria-hidden="true" />{idea.time}</span>
          <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5 text-brand-500" aria-hidden="true" />{idea.players}</span>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={() => onOpen(idea)} aria-label={`Xem ý tưởng: ${idea.title}`} className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-canvas-200 px-3 py-2.5 text-sm font-semibold text-brand-600 transition hover:border-brand-200 hover:bg-brand-50">
            Xem cách chơi <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => onPlay(idea)} aria-label={`Chơi ngay: ${idea.title}`} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-500 px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-600">
            <Play className="h-4 w-4" aria-hidden="true" /> Chơi ngay
          </button>
        </div>
      </div>
    </article>
  );
}

function GameIdeasGallery() {
  const [selectedIdea, setSelectedIdea] = useState<GameIdea | null>(null);
  const [playingIdea, setPlayingIdea] = useState<GameIdea | null>(null);

  useEffect(() => {
    if (!selectedIdea) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedIdea(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [selectedIdea]);

  const SelectedIcon = selectedIdea?.icon;

  return (
    <section aria-labelledby="game-ideas-title" className="rounded-2xl border border-canvas-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2"><Gamepad2 className="h-5 w-5 text-brand-500" aria-hidden="true" /><h2 id="game-ideas-title" className="text-lg font-semibold text-ink-900">Kho trò chơi gợi ý</h2></div>
          <p className="mt-1 text-sm text-ink-500">10 hoạt động vui nhộn với kho câu đố đa dạng; mỗi lượt chơi sẽ tự chọn bộ mới.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-600"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Sẵn sàng dùng trong lớp</span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {GAME_IDEAS.map((idea, index) => <GameIdeaCard key={idea.id} idea={idea} index={index} onOpen={setSelectedIdea} onPlay={setPlayingIdea} />)}
      </div>

      {selectedIdea ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/45 p-4 backdrop-blur-sm" role="presentation" onClick={() => setSelectedIdea(null)}>
          <section role="dialog" aria-modal="true" aria-labelledby={`game-dialog-${selectedIdea.id}`} className="max-h-[min(760px,calc(100dvh-2rem))] w-full max-w-3xl overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl sm:p-7" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3"><span className={`flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br ${selectedIdea.accent} text-white`}>{SelectedIcon ? <SelectedIcon className="h-6 w-6" aria-hidden="true" /> : null}</span><div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-500">Chi tiết trò chơi</p><h2 id={`game-dialog-${selectedIdea.id}`} className="mt-1 text-xl font-bold text-ink-900">{selectedIdea.title}</h2></div></div>
              <button type="button" aria-label="Đóng" onClick={() => setSelectedIdea(null)} className="rounded-xl p-2 text-ink-400 transition hover:bg-canvas-100 hover:text-ink-800"><X className="h-5 w-5" aria-hidden="true" /></button>
            </div>
            <div className="mt-5 grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(260px,0.9fr)] md:items-start">
              <GameIdeaMockup idea={selectedIdea} large />
              <div className="space-y-3">
                <div className="rounded-2xl bg-canvas-50 p-4"><p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-400">Mục tiêu</p><p className="mt-1.5 text-sm leading-6 text-ink-700">{selectedIdea.objective}</p></div>
                <div className="rounded-2xl bg-brand-50 p-4"><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-500">Cách chơi</p><p className="mt-1.5 text-sm leading-6 text-ink-700">{selectedIdea.play}</p></div>
                <div className="flex flex-wrap gap-2 text-xs font-medium text-ink-600"><span className="inline-flex items-center gap-1.5 rounded-full border border-canvas-200 bg-white px-3 py-1.5"><Clock className="h-3.5 w-3.5 text-brand-500" aria-hidden="true" />{selectedIdea.time}</span><span className="inline-flex items-center gap-1.5 rounded-full border border-canvas-200 bg-white px-3 py-1.5"><Users className="h-3.5 w-3.5 text-brand-500" aria-hidden="true" />{selectedIdea.players}</span></div>
              </div>
            </div>
            <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-dashed border-brand-200 bg-brand-50/60 p-3.5 text-sm text-ink-600"><Gamepad2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" aria-hidden="true" /><p>Đây là mockup ý tưởng để thầy/cô hình dung hoạt động. Có thể biến thành bộ câu hỏi, thẻ từ hoặc bảng điểm riêng cho từng môn.</p></div>
            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => setSelectedIdea(null)} className="inline-flex w-full items-center justify-center rounded-xl border border-canvas-200 px-4 py-3 text-sm font-semibold text-ink-700 transition hover:bg-canvas-50">Đóng xem trước</button>
              <button type="button" onClick={() => { setSelectedIdea(null); setPlayingIdea(selectedIdea); }} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-500 px-4 py-3 text-sm font-semibold text-white transition hover:bg-brand-600"><Play className="h-4 w-4" aria-hidden="true" /> Bắt đầu chơi</button>
            </div>
          </section>
        </div>
      ) : null}
      {playingIdea ? <GamePlayModal game={playingIdea} onClose={() => setPlayingIdea(null)} /> : null}
    </section>
  );
}

// ---- Panel ------------------------------------------------------------------
export function GamesPanel({ classId, students }: { classId: string; students: Student[] }) {
  const [mode, setMode] = useState<"wheel" | "shuffle">("wheel");
  const [noRepeat, setNoRepeat] = useState(true);
  const [sound, setSound] = useState(true);
  const [calledIds, setCalledIds] = useState<string[]>([]);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<Student | null>(null);

  const pool = useMemo(
    () => (noRepeat ? students.filter((s) => !calledIds.includes(s.id)) : students),
    [students, calledIds, noRepeat],
  );
  const calledStudents = useMemo(
    () => calledIds.map((id) => students.find((s) => s.id === id)).filter((s): s is Student => !!s),
    [calledIds, students],
  );

  const handleWinner = useCallback((s: Student) => {
    setSpinning(false);
    setWinner(s);
    setCalledIds((prev) => (prev.includes(s.id) ? prev : [...prev, s.id]));
  }, []);

  const modeProps = { pool, spinning, sound, onWinner: handleWinner, onStart: () => setSpinning(true) };

  // Fullscreen the stage so a teacher can project the game on a screen and the
  // whole class sees it clearly. The wheel/name are scaled up while projected.
  const stageRef = useRef<HTMLElement>(null);
  const [fs, setFs] = useState(false);
  const [wheelSize, setWheelSize] = useState(360);
  useEffect(() => {
    const onChange = () => {
      const active = document.fullscreenElement === stageRef.current;
      setFs(active);
      if (active) {
        const s = Math.min(window.innerHeight - 240, window.innerWidth - 120, 760);
        setWheelSize(Math.max(360, Math.round(s)));
      } else {
        setWheelSize(360);
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFs = () => {
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void stageRef.current?.requestFullscreen();
    } catch { /* not supported → ignore */ }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      {/* Stage */}
      <section
        ref={stageRef}
        className={fs
          ? "flex min-h-screen flex-col items-center justify-center gap-6 bg-gradient-to-b from-indigo-50 via-white to-rose-50 p-8"
          : "rounded-2xl border border-canvas-300 bg-white p-5"}
      >
        <div className={`flex w-full flex-wrap items-center justify-between gap-3 ${fs ? "max-w-4xl" : "mb-4"}`}>
          <div className="flex items-center gap-2">
            <Sparkles className={fs ? "h-7 w-7 text-brand-500" : "h-5 w-5 text-brand-500"} aria-hidden="true" />
            <h2 className={fs ? "text-2xl font-bold text-ink-900" : "text-base font-semibold text-ink-900"}>Sân khấu gọi tên</h2>
          </div>
          <div className="flex items-center gap-2">
            <div className={`inline-flex rounded-lg bg-canvas-100 p-1 ${fs ? "text-base" : "text-sm"}`}>
              <button
                type="button"
                onClick={() => setMode("wheel")}
                disabled={spinning}
                className={`rounded-md px-3 py-1.5 font-medium transition ${mode === "wheel" ? "bg-white text-brand-600 shadow-sm" : "text-ink-500 hover:text-ink-800"}`}
              >
                🎡 Vòng quay
              </button>
              <button
                type="button"
                onClick={() => setMode("shuffle")}
                disabled={spinning}
                className={`rounded-md px-3 py-1.5 font-medium transition ${mode === "shuffle" ? "bg-white text-brand-600 shadow-sm" : "text-ink-500 hover:text-ink-800"}`}
              >
                🎟️ Bốc thăm
              </button>
            </div>
            <button
              type="button"
              onClick={toggleFs}
              aria-label={fs ? "Thu nhỏ" : "Toàn màn hình"}
              title={fs ? "Thu nhỏ" : "Toàn màn hình (chiếu máy chiếu)"}
              className="inline-flex items-center gap-1.5 rounded-lg border border-canvas-300 px-3 py-2 text-sm font-medium text-ink-700 transition hover:bg-canvas-100"
            >
              {fs ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              <span className="hidden sm:inline">{fs ? "Thu nhỏ" : "Toàn màn hình"}</span>
            </button>
          </div>
        </div>

        <div className={fs ? "flex flex-1 flex-col items-center justify-center" : "py-4"}>
          {mode === "wheel"
            ? <Wheel {...modeProps} size={wheelSize} />
            : <Shuffle {...modeProps} big={fs} />}
        </div>

        {pool.length === 0 ? (
          <p className={`text-center text-ink-500 ${fs ? "text-lg" : "mt-2 text-sm"}`}>
            Đã gọi hết cả lớp. Bấm <span className="font-medium">Chơi lại</span> để bắt đầu vòng mới.
          </p>
        ) : (
          <p className={`text-center text-ink-500 ${fs ? "text-lg" : "mt-2 text-sm"}`}>
            Còn <span className="font-semibold text-ink-800">{pool.length}</span> học sinh trong lượt này
            {noRepeat ? " (không lặp lại)" : ""}.
          </p>
        )}

        {/* Winner celebration — inside the stage so it also shows in fullscreen */}
        {winner ? (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => setWinner(null)}
          >
            <div className={`w-full rounded-3xl bg-white text-center shadow-2xl ${fs ? "max-w-lg p-12" : "max-w-sm p-8"}`} onClick={(e) => e.stopPropagation()}>
              <div className="mb-3 flex justify-center">
                <span className="animate-bounce"><Trophy className={fs ? "h-16 w-16 text-amber-500" : "h-10 w-10 text-amber-500"} aria-hidden="true" /></span>
              </div>
              <p className={`font-medium uppercase tracking-wide text-brand-500 ${fs ? "text-base" : "text-sm"}`}>Chúc mừng!</p>
              <div className="my-4 flex justify-center">
                <StudentAvatar seed={winner.id} name={winner.full_name} gender={winner.gender} size="xl" className={fs ? "!h-28 !w-28" : ""} />
              </div>
              <p className={`font-bold text-ink-900 ${fs ? "text-5xl" : "text-2xl"}`}>{winner.full_name}</p>
              <p className={`mt-1 text-ink-500 ${fs ? "text-lg" : "text-sm"}`}>được gọi lên bảng 🎉</p>
              <button
                type="button"
                onClick={() => setWinner(null)}
                className={`mt-6 inline-flex w-full items-center justify-center rounded-full bg-brand-500 font-semibold text-white transition hover:bg-brand-600 ${fs ? "px-8 py-3 text-lg" : "px-6 py-2.5 text-sm"}`}
              >
                Tuyệt vời!
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {/* Controls + history */}
      <aside className="flex flex-col gap-4">
        <div className="rounded-2xl border border-canvas-300 bg-white p-4">
          <h3 className="mb-3 text-sm font-semibold text-ink-900">Tùy chọn</h3>
          <label className="flex items-center justify-between gap-3 py-1.5 text-sm text-ink-700">
            <span>Không gọi lại HS đã gọi</span>
            <input type="checkbox" checked={noRepeat} onChange={(e) => setNoRepeat(e.target.checked)} className="h-4 w-4 accent-brand-500" />
          </label>
          <button
            type="button"
            onClick={() => setSound((v) => !v)}
            className="flex w-full items-center justify-between gap-3 py-1.5 text-sm text-ink-700"
          >
            <span>Âm thanh</span>
            {sound ? <Volume2 className="h-4 w-4 text-brand-500" /> : <VolumeX className="h-4 w-4 text-ink-400" />}
          </button>
          <button
            type="button"
            onClick={() => { setCalledIds([]); setWinner(null); }}
            disabled={spinning || calledIds.length === 0}
            className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-canvas-300 px-3 py-2 text-sm font-medium text-ink-700 transition hover:bg-canvas-100 disabled:opacity-40"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Chơi lại (xóa lịch sử)
          </button>
        </div>

        <div className="rounded-2xl border border-canvas-300 bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink-900">Đã gọi</h3>
            <span className="rounded-full bg-canvas-100 px-2 py-0.5 text-xs font-medium text-ink-600">{calledStudents.length}</span>
          </div>
          {calledStudents.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-ink-400"><Dices className="h-4 w-4" /> Chưa gọi ai. Quay đi nào!</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {calledStudents.map((s, i) => (
                <li key={s.id} className="flex items-center gap-2 text-sm text-ink-800">
                  <span className="w-4 text-right text-xs text-ink-400">{i + 1}</span>
                  <StudentAvatar seed={s.id} name={s.full_name} gender={s.gender} size="sm" />
                  <span className="truncate">{s.full_name}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </aside>
      </div>
      <GameIdeasGallery />
    </div>
  );
}
