"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LearningMode } from "../../lib/preschool/learning.js";
import { ArrowLeft, ArrowRight, Maximize2, Minimize2, Printer, Volume2, VolumeX, X } from "../ui/icons.js";

type SpritePosition = "top-left" | "top-right" | "bottom-left" | "bottom-right";
type Card = {
  name: string;
  symbol: string;
  prompt?: string;
  art: { src: string; position: SpritePosition };
};
type Quiz = {
  title: string;
  prompt: string;
  symbol: string;
  symbolLabel: string;
  options: string[];
  answer: string;
  success: string;
  optionSymbols?: Record<string, string>;
  optionStyle?: "number" | "shadow" | "basket";
};

const CELEBRATION_SPARKS = ["⭐", "✨", "🌟", "🎉", "💛", "⭐", "✨", "🌈", "🎉", "🌟"];

const ANIMALS: Card[] = [
  { name: "Thỏ", symbol: "🐰", prompt: "Con thỏ có đôi tai như thế nào?", art: { src: "/preschool/flashcards-animals-v2.png", position: "top-left" } },
  { name: "Cá", symbol: "🐟", prompt: "Con cá bơi bằng gì?", art: { src: "/preschool/flashcards-animals-v2.png", position: "top-right" } },
  { name: "Chim", symbol: "🐦", prompt: "Con chim di chuyển như thế nào?", art: { src: "/preschool/flashcards-animals-v2.png", position: "bottom-left" } },
  { name: "Mèo", symbol: "🐱", prompt: "Con mèo kêu như thế nào?", art: { src: "/preschool/flashcards-animals-v2.png", position: "bottom-right" } },
];
const EMOTIONS: Card[] = [
  { name: "Vui vẻ", symbol: "😊", prompt: "Khi vui, khuôn mặt của bé thay đổi thế nào?", art: { src: "/preschool/flashcards-emotions-v2.png", position: "top-left" } },
  { name: "Buồn", symbol: "😢", prompt: "Mình có thể làm gì khi một người bạn buồn?", art: { src: "/preschool/flashcards-emotions-v2.png", position: "top-right" } },
  { name: "Ngạc nhiên", symbol: "😮", prompt: "Điều gì làm bé thấy bất ngờ?", art: { src: "/preschool/flashcards-emotions-v2.png", position: "bottom-left" } },
  { name: "Bình tĩnh", symbol: "😌", prompt: "Cùng hít vào, thở ra thật chậm nhé.", art: { src: "/preschool/flashcards-emotions-v2.png", position: "bottom-right" } },
];
const COLORS: Card[] = [
  { name: "Màu đỏ", symbol: "🔴", prompt: "Tìm một đồ vật màu đỏ trong lớp.", art: { src: "/preschool/flashcards-colors-shapes-v2.png", position: "top-left" } },
  { name: "Màu vàng", symbol: "🟡", prompt: "Mặt trời thường được vẽ bằng màu gì?", art: { src: "/preschool/flashcards-colors-shapes-v2.png", position: "top-right" } },
  { name: "Hình tròn", symbol: "⚪", prompt: "Đồ vật nào quanh bé có dạng hình tròn?", art: { src: "/preschool/flashcards-colors-shapes-v2.png", position: "bottom-left" } },
  { name: "Hình vuông", symbol: "🟦", prompt: "Cùng dùng tay vẽ bốn cạnh của hình vuông.", art: { src: "/preschool/flashcards-colors-shapes-v2.png", position: "bottom-right" } },
];
const ROUTINES: Card[] = [
  { name: "Chào cô", symbol: "👋", prompt: "Mình chào cô và chào các bạn khi đến lớp.", art: { src: "/preschool/flashcards-routines-v2.png", position: "top-left" } },
  { name: "Cất ba lô", symbol: "🎒", prompt: "Ba lô được cất đúng nơi để lớp học gọn gàng.", art: { src: "/preschool/flashcards-routines-v2.png", position: "top-right" } },
  { name: "Rửa tay", symbol: "🫧", prompt: "Xoa tay với xà phòng và rửa sạch dưới vòi nước.", art: { src: "/preschool/flashcards-routines-v2.png", position: "bottom-left" } },
  { name: "Vui chơi", symbol: "🧸", prompt: "Cùng chia sẻ đồ chơi và chơi nhẹ nhàng.", art: { src: "/preschool/flashcards-routines-v2.png", position: "bottom-right" } },
];
const PRINT_SETS: Record<string, Card[]> = {
  "emotion-print": EMOTIONS,
  "color-print": COLORS,
  "routine-print": ROUTINES,
  "animal-print": ANIMALS,
  print: ANIMALS,
};

function normalizeMode(mode: LearningMode): LearningMode {
  if (mode === "game") return "habitat-game";
  if (mode === "slides") return "animal-slides";
  if (mode === "print") return "animal-print";
  return mode;
}

function quizFor(mode: LearningMode, index: number): Quiz | null {
  if (mode === "emotion-game") {
    const item = EMOTIONS[index % EMOTIONS.length]!;
    return {
      title: "Bé đang cảm thấy thế nào?",
      prompt: "Cô cùng bé quan sát khuôn mặt và chọn tên cảm xúc phù hợp.",
      symbol: item.symbol,
      symbolLabel: item.name,
      options: EMOTIONS.map((card) => card.name),
      answer: item.name,
      success: `Mình đã nhận ra cảm xúc ${item.name.toLocaleLowerCase("vi")} rồi!`,
    };
  }
  if (mode === "sound-game") {
    const rounds = [
      { symbol: "🔊", label: "Tiếng mèo kêu meo meo", answer: "Mèo", sound: "meo meo", options: ["Mèo", "Cá", "Chim"] },
      { symbol: "🎵", label: "Tiếng chim hót líu lo", answer: "Chim", sound: "líu lo", options: ["Thỏ", "Chim", "Cá"] },
    ];
    const item = rounds[index % rounds.length]!;
    return {
      title: "Nghe và chọn người bạn",
      prompt: `Cô đọc: “${item.sound}”. Bé chọn con vật phát ra âm thanh ấy nhé.`,
      symbol: item.symbol,
      symbolLabel: item.label,
      options: item.options,
      answer: item.answer,
      success: `Đúng rồi, tiếng ${item.sound} là của bạn ${item.answer.toLocaleLowerCase("vi")}!`,
    };
  }
  if (mode === "color-game") {
    return {
      title: "Bé tìm màu phù hợp",
      prompt: "Quả táo muốn về ngôi nhà có màu giống mình. Bé chọn giúp nhé.",
      symbol: "🍎",
      symbolLabel: "Quả táo đỏ",
      options: ["Màu đỏ", "Màu vàng", "Màu xanh"],
      answer: "Màu đỏ",
      success: "Quả táo đã về đúng ngôi nhà màu đỏ rồi!",
    };
  }
  if (mode === "routine-game") {
    return {
      title: "Việc nào làm trước?",
      prompt: "Trước khi ăn, chúng mình nên làm việc nào đầu tiên?",
      symbol: "🍽️",
      symbolLabel: "Giờ ăn của bé",
      options: ["Rửa tay", "Cất bát", "Đi ngủ"],
      answer: "Rửa tay",
      success: "Rửa tay là việc đầu tiên. Đôi tay sạch giúp bữa ăn vui khỏe!",
    };
  }
  if (mode === "habitat-game") {
    const homes = ["Bãi cỏ", "Ao nước", "Tán cây", "Ngôi nhà"];
    const item = ANIMALS[index % ANIMALS.length]!;
    return {
      title: "Ai sống ở đâu?",
      prompt: `Bạn ${item.name.toLocaleLowerCase("vi")} sống ở đâu?`,
      symbol: item.symbol,
      symbolLabel: item.name,
      options: homes,
      answer: homes[index % homes.length]!,
      success: "Đúng rồi! Cùng khám phá người bạn tiếp theo nhé.",
    };
  }
  if (mode === "counting-game") {
    const rounds = [
      { symbol: "🍓 🍓 🍓", label: "Ba quả dâu", answer: "3", options: ["2", "3", "4"], success: "Ba quả dâu! Bé đã đếm thật chính xác." },
      { symbol: "🎈 🎈 🎈 🎈", label: "Bốn quả bóng", answer: "4", options: ["3", "4", "5"], success: "Bốn quả bóng đang cùng bay lên rồi!" },
      { symbol: "🐞 🐞 🐞 🐞 🐞", label: "Năm bạn bọ rùa", answer: "5", options: ["4", "5", "6"], success: "Năm bạn bọ rùa! Bé quan sát rất chăm chú." },
    ];
    const item = rounds[index % rounds.length]!;
    return { title: "Bé đếm thật tài", prompt: "Có tất cả bao nhiêu bạn nhỏ? Bé cùng cô đếm thật chậm nhé.", symbol: item.symbol, symbolLabel: item.label, options: item.options, answer: item.answer, success: item.success, optionStyle: "number" };
  }
  if (mode === "shadow-game") {
    const rounds = [
      { symbol: "🐰", label: "Bạn thỏ", answer: "Bóng của Thỏ", success: "Đúng rồi, đôi tai dài là bóng của bạn thỏ!" },
      { symbol: "🐟", label: "Bạn cá", answer: "Bóng của Cá", success: "Đúng rồi, chiếc đuôi xinh là bóng của bạn cá!" },
      { symbol: "🐦", label: "Bạn chim", answer: "Bóng của Chim", success: "Đúng rồi, đôi cánh là bóng của bạn chim!" },
    ];
    const item = rounds[index % rounds.length]!;
    return {
      title: "Tìm bóng của bạn",
      prompt: "Bạn nhỏ đang tìm chiếc bóng của mình. Bé quan sát thật kỹ nhé!",
      symbol: item.symbol,
      symbolLabel: item.label,
      options: ["Bóng của Cá", "Bóng của Thỏ", "Bóng của Chim"],
      optionSymbols: { "Bóng của Cá": "🐟", "Bóng của Thỏ": "🐰", "Bóng của Chim": "🐦" },
      optionStyle: "shadow",
      answer: item.answer,
      success: item.success,
    };
  }
  if (mode === "sorting-game") {
    const rounds = [
      { symbol: "🍎", label: "Quả táo", answer: "Giỏ trái cây", success: "Quả táo đã về đúng giỏ trái cây rồi!" },
      { symbol: "🧸", label: "Gấu bông", answer: "Giỏ đồ chơi", success: "Gấu bông đã về đúng giỏ đồ chơi rồi!" },
      { symbol: "🐱", label: "Bạn mèo", answer: "Ngôi nhà con vật", success: "Bạn mèo đã về đúng ngôi nhà con vật rồi!" },
    ];
    const item = rounds[index % rounds.length]!;
    return {
      title: "Chiếc giỏ kỳ diệu",
      prompt: `${item.label} nên về ngôi nhà nào? Bé chọn giúp nhé.`,
      symbol: item.symbol,
      symbolLabel: item.label,
      options: ["Giỏ trái cây", "Ngôi nhà con vật", "Giỏ đồ chơi"],
      optionSymbols: { "Giỏ trái cây": "🧺🍎", "Ngôi nhà con vật": "🏡🐾", "Giỏ đồ chơi": "🧺🧸" },
      optionStyle: "basket",
      answer: item.answer,
      success: item.success,
    };
  }
  return null;
}

function Celebration({ nonce, message, visible }: { nonce: number; message: string; visible: boolean }) {
  if (!visible) return null;
  return (
    <div key={nonce} className="ps-celebration" aria-label="Ăn mừng câu trả lời đúng" aria-live="polite">
      {CELEBRATION_SPARKS.map((spark, sparkIndex) => <span className={`spark spark-${sparkIndex + 1}`} key={`${nonce}-${sparkIndex}`} aria-hidden="true">{spark}</span>)}
      <div className="ps-celebration-card"><span aria-hidden="true">🦊</span><strong>Giỏi quá!</strong><small>{message}</small></div>
    </div>
  );
}

function MemoryGame({ onCorrect }: { onCorrect: (message: string) => void }) {
  const cards = ["🐰", "🐟", "🐰", "🐟", "🐦", "🐦"];
  const [open, setOpen] = useState<number[]>([]);
  const [matched, setMatched] = useState<number[]>([]);
  const [feedback, setFeedback] = useState("Cô mời bé lật hai thẻ để tìm hai người bạn giống nhau.");

  function flip(cardIndex: number) {
    if (open.includes(cardIndex) || matched.includes(cardIndex) || open.length >= 2) return;
    if (open.length === 0) {
      setOpen([cardIndex]);
      setFeedback("Bé nhớ người bạn này rồi chọn thêm một thẻ nhé.");
      return;
    }
    const first = open[0]!;
    if (cards[first] === cards[cardIndex]) {
      setMatched([...matched, first, cardIndex]);
      setOpen([]);
      setFeedback("Một cặp bạn giống nhau! Mình cùng tìm cặp tiếp theo nhé.");
      onCorrect("Bé đã tìm được một cặp bạn giống nhau!");
    } else {
      setOpen([first, cardIndex]);
      setFeedback("Hai bạn chưa giống nhau. Cô cùng bé ghi nhớ rồi thử lại nhé.");
      window.setTimeout(() => setOpen([]), 700);
    }
  }

  return (
    <>
      <div className="ps-stage">
        <span className="ps-animal" role="img" aria-label="Kính lúp">🔎</span>
        <h3>Tìm hai người bạn giống nhau</h3>
        <p>Mỗi lượt lật hai thẻ. Cô có thể gợi ý khi bé cần.</p>
      </div>
      <div className="ps-memory-grid">
        {cards.map((symbol, cardIndex) => {
          const visible = open.includes(cardIndex) || matched.includes(cardIndex);
          return (
            <button key={cardIndex} type="button" className={matched.includes(cardIndex) ? "matched" : ""} aria-label={`Lật thẻ ${cardIndex + 1}`} onClick={() => flip(cardIndex)}>
              <span aria-hidden="true">{visible ? symbol : "🌿"}</span>
            </button>
          );
        })}
      </div>
      <p className="ps-feedback" role="status">{feedback}</p>
    </>
  );
}

export function LearningPlayer({ mode, onClose }: { mode: LearningMode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const normalized = normalizeMode(mode);
  const [index, setIndex] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [answerState, setAnswerState] = useState<"correct" | "wrong" | null>(null);
  const [celebrationNonce, setCelebrationNonce] = useState(0);
  const [celebrationMessage, setCelebrationMessage] = useState("");
  const [celebrating, setCelebrating] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const celebrationTimer = useRef<number | null>(null);
  const quiz = useMemo(() => quizFor(normalized, index), [normalized, index]);
  const printCards = PRINT_SETS[normalized];
  const slideCards = normalized === "emotion-slides" ? EMOTIONS : normalized === "routine-slides" ? ROUTINES : normalized === "color-slides" ? COLORS : ANIMALS;
  const slideTitles: Record<string, string> = {
    "animal-slides": "Bé khám phá con vật",
    "emotion-slides": "Cảm xúc của bé",
    "routine-slides": "Một ngày của bé",
    "color-slides": "Màu sắc & hình khối",
  };
  const printTitles: Record<string, string> = {
    "animal-print": "Bộ thẻ động vật",
    "emotion-print": "Thẻ cảm xúc",
    "color-print": "Thẻ màu & hình",
    "routine-print": "Trình tự thói quen tốt",
  };
  const title = normalized === "memory-game" ? "Tìm cặp giống nhau" : quiz?.title ?? printTitles[normalized] ?? slideTitles[normalized] ?? "Học liệu của bé";

  useEffect(() => {
    const node = ref.current;
    node?.showModal();
    return () => {
      node?.close();
      if (celebrationTimer.current !== null) window.clearTimeout(celebrationTimer.current);
    };
  }, []);

  function playCelebrationChime() {
    if (!soundEnabled || typeof window.AudioContext !== "function") return;
    try {
      const context = new window.AudioContext();
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.55);
      gain.connect(context.destination);
      [523.25, 659.25, 783.99].forEach((frequency, toneIndex) => {
        const oscillator = context.createOscillator();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        oscillator.connect(gain);
        oscillator.start(context.currentTime + toneIndex * 0.09);
        oscillator.stop(context.currentTime + 0.42 + toneIndex * 0.09);
      });
      window.setTimeout(() => void context.close(), 750);
    } catch {
      // Âm thanh chỉ là phần thưởng tùy chọn; trò chơi vẫn tiếp tục nếu thiết bị chặn Web Audio.
    }
  }

  function celebrate(message: string) {
    if (celebrationTimer.current !== null) window.clearTimeout(celebrationTimer.current);
    setCelebrationMessage(message);
    setCelebrationNonce((value) => value + 1);
    setCelebrating(true);
    celebrationTimer.current = window.setTimeout(() => setCelebrating(false), 1900);
    playCelebrationChime();
  }

  function chooseAnswer(option: string) {
    if (!quiz) return;
    const correct = option === quiz.answer;
    setSelectedOption(option);
    setAnswerState(correct ? "correct" : "wrong");
    setFeedback(correct ? quiz.success : "Chưa đúng rồi. Mình cùng quan sát, lắng nghe và thử lại nhé!");
    if (correct) celebrate(quiz.success);
  }

  function moveRound(nextIndex: number) {
    setIndex(nextIndex);
    setFeedback("");
    setSelectedOption(null);
    setAnswerState(null);
  }

  const slide = slideCards[index % slideCards.length]!;
  return createPortal(
    <dialog ref={ref} className={`ps-player${presenting ? " is-presenting" : ""}`} aria-labelledby="ps-learning-player-title" onCancel={onClose}>
      <header>
        <div><p className="ps-eyebrow">CÔ ĐỒNG HÀNH CÙNG BÉ</p><h2 id="ps-learning-player-title">{title}</h2></div>
        <div className="ps-player-actions">
          <button className="ps-icon-button" type="button" aria-label={soundEnabled ? "Tắt âm thanh" : "Bật âm thanh"} aria-pressed={soundEnabled} onClick={() => setSoundEnabled(!soundEnabled)}>{soundEnabled ? <Volume2 /> : <VolumeX />}</button>
          <button className="ps-icon-button" type="button" aria-label={presenting ? "Thu nhỏ trò chơi" : "Trình chiếu toàn màn hình"} aria-pressed={presenting} onClick={() => setPresenting(!presenting)}>{presenting ? <Minimize2 /> : <Maximize2 />}</button>
          <button className="ps-icon-button" aria-label="Đóng học liệu" onClick={onClose}><X /></button>
        </div>
      </header>
      <Celebration nonce={celebrationNonce} message={celebrationMessage} visible={celebrating} />
      {printCards ? (
        <div className="ps-player-body">
          <p className="ps-muted">In trên giấy A4. Cô chuẩn bị thẻ trước giờ học và luôn hỗ trợ bé khi sử dụng.</p>
          <div className="ps-flashcards">
            {printCards.map((item) => (
              <article className="ps-flashcard" key={item.name}>
                <div className="ps-flashcard-art">
                  <img className={`sprite-${item.art.position}`} src={item.art.src} alt={`Tranh ${item.name}`} />
                </div>
                <strong>{item.name}</strong>
              </article>
            ))}
          </div>
          <button className="ps-primary" onClick={() => window.print()}><Printer size={18} />In bộ thẻ</button>
        </div>
      ) : normalized === "memory-game" ? (
        <div className="ps-player-body"><MemoryGame onCorrect={celebrate} /></div>
      ) : quiz ? (
        <div className="ps-player-body">
          <div className="ps-stage">
            <span className="ps-animal" role="img" aria-label={quiz.symbolLabel}>{quiz.symbol}</span>
            <h3>{quiz.prompt}</h3>
            <p>Cô đọc chậm rãi và mời bé chọn theo khả năng.</p>
          </div>
          <div className={`ps-game-options${quiz.optionStyle ? ` ${quiz.optionStyle}` : ""}`}>
            {quiz.options.map((option) => {
              const resultClass = selectedOption === option ? answerState === "correct" ? " is-correct" : " is-wrong" : "";
              return <button key={option} className={`ps-secondary${resultClass}`} onClick={() => chooseAnswer(option)}>
                {quiz.optionSymbols?.[option] ? <span className="ps-option-symbol" aria-hidden="true">{quiz.optionSymbols[option]}</span> : null}
                <span>{option}</span>
              </button>;
            })}
          </div>
          <p className="ps-feedback" role="status">{feedback || "Cô có thể gợi ý và cùng bé chọn câu trả lời."}</p>
          <footer>
            <button className="ps-secondary" disabled={index === 0} onClick={() => moveRound(index - 1)}><ArrowLeft size={18} />Trước</button>
            <span>Lượt {index + 1}</span>
            <button className="ps-primary" onClick={() => moveRound(index + 1)}>Tiếp theo <ArrowRight size={18} /></button>
          </footer>
        </div>
      ) : (
        <div className="ps-player-body">
          <div className="ps-stage"><span className="ps-animal" role="img" aria-label={slide.name}>{slide.symbol}</span><h3>{slide.name}</h3><p>{slide.prompt}</p></div>
          <p className="ps-feedback" role="status">Cô đặt câu hỏi mở, chờ bé quan sát và trả lời theo cách của mình.</p>
          <footer>
            <button className="ps-secondary" disabled={index === 0} onClick={() => setIndex(index - 1)}><ArrowLeft size={18} />Trước</button>
            <span>{index + 1} / {slideCards.length}</span>
            <button className="ps-primary" onClick={() => setIndex((index + 1) % slideCards.length)}>{index === slideCards.length - 1 ? "Xem lại" : "Tiếp theo"}<ArrowRight size={18} /></button>
          </footer>
        </div>
      )}
    </dialog>,
    document.body,
  );
}
