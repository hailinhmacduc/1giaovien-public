"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Gamepad2,
  Play,
  RotateCcw,
  ShieldCheck,
  Users,
  X,
  Maximize2,
  Minimize2,
} from "../ui/icons.js";
import {
  DEFAULT_GAME_BANK,
  createGameRound,
  type ChoiceQuestion,
  type GameRound,
  type MatchPair,
} from "../../lib/homeroom/game-bank.js";
import { GameRoundEditor } from "./game-round-editor.js";

export type PlayableGame = {
  id: string;
  title: string;
  summary: string;
  objective: string;
  play: string;
  time: string;
  players: string;
  accent: string;
};

type GamePlayModalProps = {
  game: PlayableGame;
  onClose: () => void;
};

function ResultBanner({ title, detail, score }: { title: string; detail: string; score: number }) {
  return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center">
      <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden="true" />
      <h3 className="mt-2 text-xl font-bold text-emerald-800">{title}</h3>
      <p className="mt-1 text-sm text-emerald-700">{detail}</p>
      <p className="mt-3 text-lg font-bold text-emerald-800">Điểm: {score}</p>
    </div>
  );
}

function GameHeader({ game }: { game: PlayableGame }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-500">Đang chơi</p>
        <h3 className="mt-1 text-xl font-bold text-ink-900">{game.title}</h3>
      </div>
      <span className="rounded-full bg-brand-50 px-3 py-1 text-sm font-bold text-brand-700">Lượt chơi</span>
    </div>
  );
}

function SecretDoorsGame({ doors }: { doors: Extract<GameRound, { gameId: "secret-doors" }>["doors"] }) {
  const [opened, setOpened] = useState<number | null>(null);
  const score = opened === null ? 0 : doors[opened]!.reward;

  return (
    <div className="space-y-5">
      <p className="text-sm text-ink-600">Chọn một ô cửa để mở thử thách bất ngờ.</p>
      <div className="grid grid-cols-3 gap-3">
        {doors.map((door, index) => (
          <button
            key={index}
            type="button"
            aria-label={`Mở ô cửa ${index + 1}`}
            onClick={() => setOpened(index)}
            disabled={opened !== null}
            className={`flex min-h-28 flex-col items-center justify-center rounded-2xl border-2 text-center transition ${opened === index ? "border-amber-400 bg-amber-50 text-amber-700" : "border-indigo-200 bg-indigo-50 text-indigo-700 hover:-translate-y-0.5 hover:border-indigo-400"} disabled:cursor-default`}
          >
            <span className="text-3xl">🚪</span>
            <span className="mt-1 text-sm font-bold">Ô cửa {index + 1}</span>
          </button>
        ))}
      </div>
      {opened !== null ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-amber-600">Thử thách đã mở</p>
          <p className="mt-2 text-lg font-semibold text-amber-900">{doors[opened]!.challenge}</p>
          <p className="mt-3 font-bold text-amber-700">Điểm thưởng: +{doors[opened]!.reward}</p>
        </div>
      ) : null}
    </div>
  );
}

function WordRelayGame({ round }: { round: Extract<GameRound, { gameId: "word-relay" }>["relay"] }) {
  const relayWords = round.words;
  const [picked, setPicked] = useState<string[]>([]);
  const [feedback, setFeedback] = useState(`Hãy ghép từ theo gợi ý: ${round.prompt}`);
  const complete = picked.length === relayWords.length;

  function choose(word: string) {
    if (complete || picked.includes(word)) return;
    const expected = relayWords[picked.length];
    if (word === expected) {
      const next = [...picked, word];
      setPicked(next);
      setFeedback(next.length === relayWords.length ? "Ghép đúng rồi!" : "Chính xác, tiếp tục nào!");
    } else {
      setFeedback("Chưa đúng thứ tự — thử lại nhé!");
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-sky-50 p-4 text-center text-sm font-semibold text-sky-800">{feedback}</div>
      <div className="flex min-h-14 flex-wrap items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-sky-200 p-3">
        {relayWords.map((word, index) => <span key={word} className={`rounded-lg px-3 py-2 text-sm font-bold ${picked[index] ? "bg-sky-500 text-white" : "bg-sky-50 text-sky-300"}`}>{picked[index] ?? "?"}</span>)}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {[...relayWords].reverse().map((word) => (
          <button key={word} type="button" aria-label={`Mảnh từ ${word}`} onClick={() => choose(word)} disabled={picked.includes(word)} className="rounded-xl border border-sky-200 bg-white px-4 py-3 text-sm font-bold text-sky-700 transition hover:border-sky-500 disabled:opacity-40">{word}</button>
        ))}
      </div>
      {complete ? <ResultBanner title="Hoàn thành!" detail="Đội đã ghép đúng cả cụm từ." score={10} /> : null}
    </div>
  );
}

function MultipleChoiceGame({ game, questions, treasure = false, timed = false }: { game: PlayableGame; questions: ChoiceQuestion[]; treasure?: boolean; timed?: boolean }) {
  const [index, setIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [answer, setAnswer] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(timed ? 10 : 0);
  const done = index >= questions.length;
  const current = questions[index]!;

  useEffect(() => {
    if (!timed || done || answer !== null) return;
    const timer = window.setInterval(() => {
      setSeconds((value) => {
        if (value <= 1) {
          setAnswer("__timeout__");
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [answer, done, timed]);

  function choose(option: string) {
    if (!current || answer !== null) return;
    setAnswer(option);
    if (option === current.answer) setScore((value) => value + 1);
  }

  function next() {
    setIndex((value) => value + 1);
    setAnswer(null);
    setSeconds(timed ? 10 : 0);
  }

  if (done) return <ResultBanner title={treasure ? "Kho báu đã được giải cứu!" : "Nhanh và chính xác!"} detail={`Bạn đã hoàn thành ${questions.length} câu hỏi.`} score={score} />;

  const timedOut = answer === "__timeout__";
  const correct = answer !== null && !timedOut && answer === current.answer;
  return (
    <div className="space-y-5">
      {treasure ? <div className="rounded-2xl bg-amber-50 p-4"><div className="flex items-center justify-between text-sm font-semibold text-amber-800"><span>Hành trình kho báu</span><span>Chặng {index + 1}/{questions.length}</span></div><div className="mt-3 h-2 rounded-full bg-amber-100"><div className="h-full rounded-full bg-amber-500 transition-all" style={{ width: `${(index / questions.length) * 100}%` }} /></div></div> : <div className="flex items-center justify-between gap-3 text-sm font-semibold text-orange-600"><span>Câu {index + 1}/{questions.length} · Bấm nhanh để ghi điểm!</span>{timed ? <span className="rounded-full bg-orange-50 px-3 py-1">Còn {seconds}s</span> : null}</div>}
      <div className="rounded-2xl border border-canvas-200 bg-canvas-50 p-5"><p className="text-lg font-semibold leading-7 text-ink-900">{current.prompt}</p></div>
      <div className="grid gap-2 sm:grid-cols-3">
        {current.options.map((option) => <button key={option} type="button" onClick={() => choose(option)} disabled={answer !== null} className={`rounded-xl border px-4 py-3 text-left text-sm font-semibold transition ${answer === option ? (correct ? "border-emerald-400 bg-emerald-50 text-emerald-700" : "border-rose-400 bg-rose-50 text-rose-700") : "border-canvas-200 bg-white text-ink-700 hover:border-brand-300 hover:bg-brand-50"}`}>{option}</button>)}
      </div>
      {answer !== null ? <div className={`rounded-xl p-3 text-sm font-semibold ${correct ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{timedOut ? `Hết giờ! Đáp án đúng: ${current.answer}` : correct ? "Đúng rồi! +1 điểm" : `Đáp án đúng: ${current.answer}`}</div> : null}
      {answer !== null ? <button type="button" onClick={next} className="inline-flex items-center gap-2 rounded-xl bg-brand-500 px-4 py-3 text-sm font-bold text-white hover:bg-brand-600">{index === questions.length - 1 ? "Xem kết quả" : "Câu tiếp theo"}<ArrowRight className="h-4 w-4" aria-hidden="true" /></button> : null}
      <span className="sr-only">Trò chơi {game.title}</span>
    </div>
  );
}

function BingoGame({ cells }: { cells: string[] }) {
  const [selected, setSelected] = useState<number[]>([]);
  const rows = [[0, 1, 2], [3, 4, 5], [6, 7, 8]];
  const hasBingo = rows.some((row) => row.every((index) => selected.includes(index)));

  return (
    <div className="space-y-5">
      <p className="text-sm text-ink-600">Chọn các ô mà giáo viên đã gọi. Hoàn thành một hàng để Bingo!</p>
      <div className="mx-auto grid max-w-sm grid-cols-3 gap-2">
        {cells.map((cell, index) => <button key={`${cell}-${index}`} type="button" aria-label={`Ô bingo ${index + 1}`} onClick={() => setSelected((current) => current.includes(index) ? current.filter((value) => value !== index) : [...current, index])} disabled={hasBingo} className={`aspect-square rounded-xl border-2 text-sm font-bold transition ${selected.includes(index) ? "border-emerald-500 bg-emerald-500 text-white" : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:border-emerald-400"}`}>{cell}</button>)}
      </div>
      {hasBingo ? <div className="rounded-2xl bg-emerald-50 p-4 text-center text-lg font-bold text-emerald-700">BINGO! Bạn đã hoàn thành một hàng.</div> : <p className="text-center text-sm font-semibold text-emerald-700">Đã chọn: {selected.length} ô</p>}
      {hasBingo ? <ResultBanner title="Bingo kiến thức!" detail="Một hàng đã được hoàn thành." score={selected.length} /> : null}
    </div>
  );
}

function BoatRaceGame({ questions }: { questions: ChoiceQuestion[] }) {
  const teams = ["Đội Mặt Trời", "Đội Cầu Vồng", "Đội Sao Mai"];
  const [team, setTeam] = useState(teams[0]!);
  const [index, setIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [answer, setAnswer] = useState<string | null>(null);
  const [positions, setPositions] = useState<Record<string, number>>(() => Object.fromEntries(teams.map((name) => [name, 0])));
  const current = questions[index]!;
  const done = index >= questions.length;

  function choose(option: string) {
    if (!current || answer !== null) return;
    setAnswer(option);
    if (option === current.answer) {
      setScore((value) => value + 1);
      setPositions((value) => ({ ...value, [team]: Math.min(3, (value[team] ?? 0) + 1) }));
    }
  }

  if (done) return <ResultBanner title="Thuyền đã cập bến!" detail="Đội đã hoàn thành đường đua tri thức." score={score} />;
  const correct = answer === current.answer;

  return (
    <div className="space-y-5">
      <div className="space-y-2 rounded-2xl bg-blue-50 p-4">
        {teams.map((name) => <div key={name} className="flex items-center gap-2 text-sm"><span className="w-28 truncate font-semibold text-blue-800">{name}</span><div className="h-2 flex-1 rounded-full bg-blue-100"><div className="h-full rounded-full bg-blue-500 transition-all" style={{ width: `${(positions[name] ?? 0) * 33.333}%` }} /></div><span aria-label={`${name} tiến độ`} className="text-lg">🚤</span></div>)}
      </div>
      <div className="flex flex-wrap gap-2"><span className="self-center text-sm font-semibold text-ink-600">Chọn đội:</span>{teams.map((name) => <button key={name} type="button" onClick={() => setTeam(name)} disabled={answer !== null} className={`rounded-full px-3 py-1.5 text-xs font-bold ${team === name ? "bg-blue-500 text-white" : "bg-blue-50 text-blue-700"}`}>{name}</button>)}</div>
      <div className="rounded-2xl border border-canvas-200 bg-white p-5"><p className="text-lg font-semibold leading-7 text-ink-900">{current.prompt}</p></div>
      <div className="grid gap-2 sm:grid-cols-3">{current.options.map((option) => <button key={option} type="button" onClick={() => choose(option)} disabled={answer !== null} className={`rounded-xl border px-4 py-3 text-left text-sm font-semibold ${answer === option ? (correct ? "border-emerald-400 bg-emerald-50 text-emerald-700" : "border-rose-400 bg-rose-50 text-rose-700") : "border-blue-200 bg-blue-50 text-blue-800"}`}>{option}</button>)}</div>
      {answer !== null ? <div className="flex flex-wrap items-center justify-between gap-3"><span className={`text-sm font-semibold ${correct ? "text-emerald-700" : "text-rose-700"}`}>{correct ? `${team} tiến thêm một đoạn!` : `Đáp án đúng: ${current.answer}`}</span><button type="button" onClick={() => { setIndex((value) => value + 1); setAnswer(null); }} className="rounded-xl bg-blue-500 px-4 py-2.5 text-sm font-bold text-white">{index === questions.length - 1 ? "Về đích" : "Câu tiếp theo"}</button></div> : null}
    </div>
  );
}

function TrueFalseGame({ statements }: { statements: Array<{ text: string; answer: boolean }> }) {
  const [index, setIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [answer, setAnswer] = useState<boolean | null>(null);
  const done = index >= statements.length;
  const current = statements[index]!;

  if (done) return <ResultBanner title="Phán đoán chính xác!" detail="Cả lớp đã hoàn thành lượt Đúng hay Sai." score={score} />;

  function choose(value: boolean) {
    if (answer !== null) return;
    setAnswer(value);
    if (value === current.answer) setScore((currentScore) => currentScore + 1);
  }

  const correct = answer !== null && answer === current.answer;
  return (
    <div className="space-y-5">
      <p className="text-sm font-semibold text-pink-600">Mệnh đề {index + 1}/{statements.length}</p>
      <div className="rounded-2xl bg-pink-50 p-6 text-center text-xl font-bold text-pink-900">{current.text}</div>
      <div className="grid grid-cols-2 gap-3"><button type="button" onClick={() => choose(true)} disabled={answer !== null} className={`rounded-2xl border-2 px-4 py-5 text-lg font-black ${answer === true ? (correct ? "border-emerald-400 bg-emerald-50 text-emerald-700" : "border-rose-400 bg-rose-50 text-rose-700") : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>ĐÚNG</button><button type="button" onClick={() => choose(false)} disabled={answer !== null} className={`rounded-2xl border-2 px-4 py-5 text-lg font-black ${answer === false ? (correct ? "border-emerald-400 bg-emerald-50 text-emerald-700" : "border-rose-400 bg-rose-50 text-rose-700") : "border-rose-200 bg-rose-50 text-rose-700"}`}>SAI</button></div>
      {answer !== null ? <div className="flex items-center justify-between gap-3"><span className={`text-sm font-semibold ${correct ? "text-emerald-700" : "text-rose-700"}`}>{correct ? "Chính xác!" : `Đáp án là ${current.answer ? "ĐÚNG" : "SAI"}.`}</span><button type="button" onClick={() => { setIndex((value) => value + 1); setAnswer(null); }} className="rounded-xl bg-pink-500 px-4 py-2.5 text-sm font-bold text-white">{index === statements.length - 1 ? "Xem kết quả" : "Câu tiếp theo"}</button></div> : null}
    </div>
  );
}

function CodeGame({ puzzle }: { puzzle: { clue: string; code: string } }) {
  const code = puzzle.code.split("");
  const [input, setInput] = useState<string[]>([]);
  const [unlocked, setUnlocked] = useState(false);
  const [message, setMessage] = useState("Giải 3 manh mối để tìm mật mã.");
  const isCorrect = input.length === code.length && input.every((digit, index) => digit === code[index]);

  function press(digit: string) {
    if (unlocked || input.length >= code.length) return;
    setInput((value) => [...value, digit]);
    setMessage("Đã nhập một ký tự.");
  }

  function unlock() {
    if (input.length !== code.length) {
      setMessage("Mật mã cần đủ 3 số.");
      return;
    }
    if (isCorrect) {
      setUnlocked(true);
      setMessage("Mở khóa thành công!");
    } else {
      setMessage("Chưa đúng, hãy thử lại.");
      setInput([]);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-violet-50 p-4 text-center text-sm text-violet-800"><p>{puzzle.clue}</p><p className="mt-1 font-semibold">{message}</p></div>
      <div className="flex justify-center gap-2">{code.map((_, index) => <span key={index} className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-violet-200 bg-white text-xl font-black text-violet-700">{input[index] ?? "?"}</span>)}</div>
      <div className="mx-auto grid max-w-xs grid-cols-5 gap-2">{["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map((digit) => <button key={digit} type="button" aria-label={`Mật mã số ${digit}`} onClick={() => press(digit)} className="rounded-xl border border-violet-200 bg-violet-50 py-3 font-bold text-violet-800 hover:bg-violet-100">{digit}</button>)}</div>
      <button type="button" onClick={unlock} className={`w-full rounded-xl px-4 py-3 text-sm font-bold text-white ${unlocked ? "bg-emerald-500" : "bg-violet-500 hover:bg-violet-600"}`}>{unlocked ? "ĐÃ MỞ KHÓA ✓" : "MỞ KHÓA"}</button>
    </div>
  );
}

function MatchGame({ pairs }: { pairs: MatchPair[] }) {
  const matchCards = useMemo(() => pairs.flatMap((pair, index) => [
    { id: `left-${index}`, pair: String(index), label: pair.left },
    { id: `right-${index}`, pair: String(index), label: pair.right },
  ]), [pairs]);
  const [flipped, setFlipped] = useState<string[]>([]);
  const [matched, setMatched] = useState<string[]>([]);
  const [feedback, setFeedback] = useState("Lật hai thẻ để tìm cặp liên quan.");
  const score = matched.length / 2;

  function choose(id: string) {
    if (flipped.length >= 2 || flipped.includes(id) || matched.includes(id)) return;
    const next = [...flipped, id];
    setFlipped(next);
    if (next.length !== 2) return;
    const first = matchCards.find((card) => card.id === next[0]);
    const second = matchCards.find((card) => card.id === next[1]);
    if (first?.pair === second?.pair) {
      setMatched((value) => [...value, ...next]);
      setFlipped([]);
      setFeedback("Ghép đúng một cặp!");
    } else {
      setFlipped([]);
      setFeedback("Chưa đúng cặp — thử lại nhé!");
    }
  }

  const complete = matched.length === matchCards.length;
  return (
    <div className="space-y-5">
      <p className="text-sm text-cyan-700">{feedback}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{matchCards.map((card) => { const visible = flipped.includes(card.id) || matched.includes(card.id); return <button key={card.id} type="button" aria-label={`Thẻ ${card.label}`} onClick={() => choose(card.id)} disabled={matched.includes(card.id)} className={`min-h-20 rounded-2xl border-2 px-3 text-sm font-bold transition ${visible ? "border-cyan-400 bg-cyan-50 text-cyan-800" : "border-cyan-200 bg-cyan-500 text-white"}`}>{visible ? card.label : "?"}</button>; })}</div>
      {complete ? <ResultBanner title="Ghép cặp hoàn hảo!" detail="Bạn đã tìm được tất cả các cặp kiến thức." score={score} /> : <p className="text-center text-sm font-semibold text-cyan-700">Đã ghép: {score}/3 cặp</p>}
    </div>
  );
}

function HotSeatGame({ prompts }: { prompts: string[] }) {
  const [index, setIndex] = useState(0);
  const [score, setScore] = useState(0);
  const done = index >= prompts.length;

  if (done) return <ResultBanner title="Ghế nóng hoàn thành!" detail="Đội đã xử lý hết các từ khóa." score={score} />;

  function next(correct: boolean) {
    if (correct) setScore((value) => value + 1);
    setIndex((value) => value + 1);
  }

  return (
    <div className="space-y-5 text-center">
      <p className="text-sm font-semibold text-red-600">Từ khóa {index + 1}/{prompts.length}</p>
      <div className="relative mx-auto flex min-h-36 max-w-sm items-center justify-center rounded-3xl border-2 border-red-200 bg-red-50 px-5"><span className="absolute -top-4 flex h-9 w-9 items-center justify-center rounded-full bg-amber-400 font-black text-white">?</span><p className="text-2xl font-black tracking-wide text-red-700">{prompts[index]}</p></div>
      <p className="text-sm text-ink-600">Đồng đội đã đoán đúng từ khóa này chưa?</p>
      <div className="flex justify-center gap-2"><button type="button" onClick={() => next(true)} className="rounded-xl bg-emerald-500 px-5 py-3 text-sm font-bold text-white">Đoán đúng</button><button type="button" onClick={() => next(false)} className="rounded-xl bg-ink-700 px-5 py-3 text-sm font-bold text-white">Bỏ qua</button></div>
    </div>
  );
}

function GamePlaySurface({ game, round }: { game: PlayableGame; round: GameRound }) {
  switch (round.gameId) {
    case "secret-doors": return <SecretDoorsGame doors={round.doors} />;
    case "word-relay": return <WordRelayGame round={round.relay} />;
    case "quickest": return <MultipleChoiceGame game={game} questions={round.questions} timed />;
    case "treasure-rescue": return <MultipleChoiceGame game={game} questions={round.questions} treasure />;
    case "knowledge-bingo": return <BingoGame cells={round.bingoCells} />;
    case "knowledge-boats": return <BoatRaceGame questions={round.questions} />;
    case "true-false": return <TrueFalseGame statements={round.statements} />;
    case "team-code": return <CodeGame puzzle={round.puzzle} />;
    case "speed-match": return <MatchGame pairs={round.pairs} />;
    case "hot-seat": return <HotSeatGame prompts={round.prompts} />;
  }
}

export function GamePlayModal({ game, onClose }: GamePlayModalProps) {
  const [started, setStarted] = useState(false);
  const [round, setRound] = useState(0);
  const [roundContent, setRoundContent] = useState<GameRound>(() => createGameRound(game.id, DEFAULT_GAME_BANK));
  const [fullscreen, setFullscreen] = useState(false);
  const [editingRound, setEditingRound] = useState(false);
  const stageRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const onFullscreenChange = () => setFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
      setFullscreen(false);
      return;
    }
    const request = stageRef.current?.requestFullscreen;
    if (request) void request.call(stageRef.current).catch(() => undefined);
    setFullscreen(true);
  }

  function replay() {
    setRoundContent(createGameRound(game.id, DEFAULT_GAME_BANK));
    setRound((value) => value + 1);
  }

  function applyRound(nextRound: GameRound) {
    setRoundContent(nextRound);
    if (started) setRound((value) => value + 1);
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink-900/50 p-4 backdrop-blur-sm" role="presentation" onClick={onClose}>
      <section ref={stageRef} role="dialog" aria-modal="true" aria-labelledby={`play-game-${game.id}`} className={`${fullscreen ? "h-screen max-h-screen rounded-none p-5 sm:p-10" : "max-h-[min(820px,calc(100dvh-2rem))] rounded-3xl p-5 sm:p-7"} w-full max-w-2xl overflow-y-auto bg-white shadow-2xl`} onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3"><span className={`flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br ${game.accent} text-white`}><Gamepad2 className="h-6 w-6" aria-hidden="true" /></span><div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-500">Phòng chơi tương tác</p><h2 id={`play-game-${game.id}`} className="mt-1 text-xl font-bold text-ink-900">{game.title}</h2></div></div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={toggleFullscreen} aria-label={fullscreen ? "Thu nhỏ" : "Toàn màn hình"} title={fullscreen ? "Thu nhỏ" : "Toàn màn hình"} className="rounded-xl p-2 text-ink-500 hover:bg-canvas-100 hover:text-ink-800">{fullscreen ? <Minimize2 className="h-5 w-5" aria-hidden="true" /> : <Maximize2 className="h-5 w-5" aria-hidden="true" />}</button>
            <button type="button" aria-label="Thoát trò chơi" onClick={onClose} className="rounded-xl p-2 text-ink-400 hover:bg-canvas-100 hover:text-ink-800"><X className="h-5 w-5" aria-hidden="true" /></button>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 text-xs text-ink-600"><span className="inline-flex items-center gap-1.5 rounded-full border border-canvas-200 px-3 py-1.5"><Clock className="h-3.5 w-3.5 text-brand-500" aria-hidden="true" />{game.time}</span><span className="inline-flex items-center gap-1.5 rounded-full border border-canvas-200 px-3 py-1.5"><Users className="h-3.5 w-3.5 text-brand-500" aria-hidden="true" />{game.players}</span><span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-700"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Chơi ngay</span></div>
        {!started ? (
          <div className="mt-6 space-y-5">
            <div className="rounded-2xl bg-brand-50 p-5"><p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-500">Mục tiêu</p><p className="mt-2 text-sm leading-6 text-ink-700">{game.objective}</p><p className="mt-4 text-sm font-semibold uppercase tracking-[0.14em] text-brand-500">Cách chơi</p><p className="mt-2 text-sm leading-6 text-ink-700">{game.play}</p></div>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => setStarted(true)} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-500 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-brand-600"><Play className="h-5 w-5" aria-hidden="true" />Bắt đầu chơi</button>
              <button type="button" onClick={() => setEditingRound(true)} className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-brand-200 px-4 py-3.5 text-sm font-bold text-brand-700 hover:bg-brand-50">Chỉnh sửa lượt chơi</button>
            </div>
          </div>
        ) : (
          <div className="mt-6 space-y-5">
            <GameHeader game={game} />
            <div key={round}><GamePlaySurface game={game} round={roundContent} /></div>
            <div className="flex flex-wrap justify-between gap-2 border-t border-canvas-200 pt-4"><div className="flex flex-wrap gap-2"><button type="button" onClick={replay} className="inline-flex items-center gap-2 rounded-xl border border-canvas-200 px-3 py-2 text-sm font-semibold text-ink-700 hover:bg-canvas-50"><RotateCcw className="h-4 w-4" aria-hidden="true" />Chơi lại</button><button type="button" onClick={() => setEditingRound(true)} className="rounded-xl border border-brand-200 px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">Chỉnh sửa lượt này</button></div><button type="button" onClick={onClose} className="rounded-xl bg-ink-800 px-4 py-2 text-sm font-semibold text-white hover:bg-ink-900">Thoát phòng chơi</button></div>
          </div>
        )}
      </section>
      {editingRound ? <GameRoundEditor title={game.title} round={roundContent} onApply={applyRound} onClose={() => setEditingRound(false)} /> : null}
    </div>
  );
}
