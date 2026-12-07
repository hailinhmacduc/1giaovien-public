"use client";

import { useState } from "react";
import { CheckCircle2, X } from "../ui/icons.js";
import { cloneGameRound, type ChoiceQuestion, type GameRound, type TrueFalseQuestion } from "../../lib/homeroom/game-bank.js";

type GameRoundEditorProps = {
  title: string;
  round: GameRound;
  onApply: (round: GameRound) => void;
  onClose: () => void;
};

const inputClass = "w-full rounded-xl border border-canvas-300 bg-white px-3 py-2.5 text-sm text-ink-800 outline-none transition focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
const labelClass = "text-xs font-semibold text-ink-600";

function TextField({ label, value, onChange, multiline = false }: { label: string; value: string; onChange: (value: string) => void; multiline?: boolean }) {
  return (
    <label className="block space-y-1.5">
      <span className={labelClass}>{label}</span>
      {multiline ? <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} rows={2} className={`${inputClass} resize-y`} /> : <input aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={inputClass} />}
    </label>
  );
}

function ChoiceQuestionsEditor({ questions, onChange }: { questions: ChoiceQuestion[]; onChange: (questions: ChoiceQuestion[]) => void }) {
  function updateQuestion(index: number, update: (question: ChoiceQuestion) => ChoiceQuestion) {
    onChange(questions.map((question, questionIndex) => questionIndex === index ? update(question) : question));
  }

  return (
    <div className="space-y-4">
      {questions.map((question, index) => (
        <fieldset key={index} className="rounded-2xl border border-canvas-200 bg-canvas-50 p-4">
          <legend className="px-1 text-sm font-bold text-ink-800">Câu {index + 1}</legend>
          <div className="mt-2 space-y-3">
            <TextField label={`Câu hỏi ${index + 1}`} value={question.prompt} onChange={(prompt) => updateQuestion(index, (current) => ({ ...current, prompt }))} multiline />
            <div className="grid gap-2 sm:grid-cols-3">
              {question.options.map((option, optionIndex) => (
                <TextField key={optionIndex} label={`Lựa chọn ${index + 1}.${optionIndex + 1}`} value={option} onChange={(nextOption) => updateQuestion(index, (current) => ({ ...current, options: current.options.map((item, itemIndex) => itemIndex === optionIndex ? nextOption : item), answer: current.answer === option ? nextOption : current.answer }))} />
              ))}
            </div>
            <label className="block space-y-1.5">
              <span className={labelClass}>Đáp án đúng {index + 1}</span>
              <select aria-label={`Đáp án đúng ${index + 1}`} value={question.answer} onChange={(event) => updateQuestion(index, (current) => ({ ...current, answer: event.target.value }))} className={inputClass}>
                {question.options.map((option, optionIndex) => <option key={`${option}-${optionIndex}`} value={option}>{option || `Lựa chọn ${optionIndex + 1}`}</option>)}
              </select>
            </label>
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function TrueFalseEditor({ statements, onChange }: { statements: TrueFalseQuestion[]; onChange: (statements: TrueFalseQuestion[]) => void }) {
  return (
    <div className="space-y-3">
      {statements.map((statement, index) => (
        <div key={index} className="grid gap-2 rounded-2xl border border-canvas-200 bg-canvas-50 p-4 sm:grid-cols-[minmax(0,1fr)_150px] sm:items-end">
          <TextField label={`Mệnh đề ${index + 1}`} value={statement.text} onChange={(text) => onChange(statements.map((item, itemIndex) => itemIndex === index ? { ...item, text } : item))} multiline />
          <label className="block space-y-1.5"><span className={labelClass}>Đáp án {index + 1}</span><select aria-label={`Đáp án mệnh đề ${index + 1}`} value={String(statement.answer)} onChange={(event) => onChange(statements.map((item, itemIndex) => itemIndex === index ? { ...item, answer: event.target.value === "true" } : item))} className={inputClass}><option value="true">Đúng</option><option value="false">Sai</option></select></label>
        </div>
      ))}
    </div>
  );
}

function validateRound(round: GameRound): string | null {
  const nonEmpty = (value: string) => value.trim().length > 0;
  switch (round.gameId) {
    case "quickest":
    case "treasure-rescue":
    case "knowledge-boats":
      if (round.questions.some((question) => !nonEmpty(question.prompt) || question.options.some((option) => !nonEmpty(option)) || !question.options.includes(question.answer))) return "Mỗi câu cần có nội dung, đủ lựa chọn và đáp án đúng nằm trong các lựa chọn.";
      return null;
    case "secret-doors":
      return round.doors.some((door) => !nonEmpty(door.challenge) || !Number.isFinite(door.reward)) ? "Mỗi ô cửa cần có thử thách và điểm thưởng hợp lệ." : null;
    case "word-relay":
      return !nonEmpty(round.relay.prompt) || round.relay.words.some((word) => !nonEmpty(word)) ? "Cần có gợi ý và các mảnh từ không để trống." : null;
    case "knowledge-bingo":
      return round.bingoCells.length !== 9 || round.bingoCells.some((cell) => !nonEmpty(cell)) ? "Bingo cần đúng 9 ô và không ô nào được để trống." : null;
    case "true-false":
      return round.statements.some((statement) => !nonEmpty(statement.text)) ? "Mỗi mệnh đề Đúng/Sai cần có nội dung." : null;
    case "team-code":
      return !nonEmpty(round.puzzle.clue) || !/^\d{3,8}$/.test(round.puzzle.code) ? "Mật mã cần có 3–8 chữ số và phần manh mối." : null;
    case "speed-match":
      return round.pairs.some((pair) => !nonEmpty(pair.left) || !nonEmpty(pair.right)) ? "Mỗi cặp cần có đủ hai vế." : null;
    case "hot-seat":
      return round.prompts.some((prompt) => !nonEmpty(prompt)) ? "Mỗi từ khóa cần có nội dung." : null;
  }
}

function RoundFields({ round, onChange }: { round: GameRound; onChange: (round: GameRound) => void }) {
  switch (round.gameId) {
    case "quickest":
    case "treasure-rescue":
    case "knowledge-boats":
      return <ChoiceQuestionsEditor questions={round.questions} onChange={(questions) => onChange({ ...round, questions })} />;
    case "secret-doors":
      return <div className="space-y-3">{round.doors.map((door, index) => <div key={index} className="grid gap-2 rounded-2xl border border-canvas-200 bg-canvas-50 p-4 sm:grid-cols-[minmax(0,1fr)_130px] sm:items-end"><TextField label={`Thử thách ô cửa ${index + 1}`} value={door.challenge} onChange={(challenge) => onChange({ ...round, doors: round.doors.map((item, itemIndex) => itemIndex === index ? { ...item, challenge } : item) })} multiline /><label className="block space-y-1.5"><span className={labelClass}>Điểm thưởng</span><input aria-label={`Điểm thưởng ô cửa ${index + 1}`} type="number" value={door.reward} onChange={(event) => onChange({ ...round, doors: round.doors.map((item, itemIndex) => itemIndex === index ? { ...item, reward: Number(event.target.value) } : item) })} className={inputClass} /></label></div>)}</div>;
    case "word-relay":
      return <div className="space-y-4"><TextField label="Gợi ý ghép từ" value={round.relay.prompt} onChange={(prompt) => onChange({ ...round, relay: { ...round.relay, prompt } })} multiline /><div className="grid gap-2 sm:grid-cols-2">{round.relay.words.map((word, index) => <TextField key={index} label={`Mảnh từ ${index + 1}`} value={word} onChange={(nextWord) => onChange({ ...round, relay: { ...round.relay, words: round.relay.words.map((item, itemIndex) => itemIndex === index ? nextWord : item) } })} />)}</div></div>;
    case "knowledge-bingo":
      return <div className="grid grid-cols-3 gap-2">{round.bingoCells.map((cell, index) => <TextField key={index} label={`Ô Bingo ${index + 1}`} value={cell} onChange={(nextCell) => onChange({ ...round, bingoCells: round.bingoCells.map((item, itemIndex) => itemIndex === index ? nextCell : item) })} />)}</div>;
    case "true-false":
      return <TrueFalseEditor statements={round.statements} onChange={(statements) => onChange({ ...round, statements })} />;
    case "team-code":
      return <div className="space-y-4"><TextField label="Manh mối" value={round.puzzle.clue} onChange={(clue) => onChange({ ...round, puzzle: { ...round.puzzle, clue } })} multiline /><TextField label="Mật mã (3–8 chữ số)" value={round.puzzle.code} onChange={(code) => onChange({ ...round, puzzle: { ...round.puzzle, code: code.replace(/\D/g, "").slice(0, 8) } })} /></div>;
    case "speed-match":
      return <div className="space-y-3">{round.pairs.map((pair, index) => <div key={index} className="grid gap-2 rounded-2xl border border-canvas-200 bg-canvas-50 p-4 sm:grid-cols-2"><TextField label={`Vế trái ${index + 1}`} value={pair.left} onChange={(left) => onChange({ ...round, pairs: round.pairs.map((item, itemIndex) => itemIndex === index ? { ...item, left } : item) })} /><TextField label={`Vế phải ${index + 1}`} value={pair.right} onChange={(right) => onChange({ ...round, pairs: round.pairs.map((item, itemIndex) => itemIndex === index ? { ...item, right } : item) })} /></div>)}</div>;
    case "hot-seat":
      return <div className="grid gap-2 sm:grid-cols-2">{round.prompts.map((prompt, index) => <TextField key={index} label={`Từ khóa ${index + 1}`} value={prompt} onChange={(nextPrompt) => onChange({ ...round, prompts: round.prompts.map((item, itemIndex) => itemIndex === index ? nextPrompt : item) })} />)}</div>;
  }
}

export function GameRoundEditor({ title, round, onApply, onClose }: GameRoundEditorProps) {
  const [draft, setDraft] = useState<GameRound>(() => cloneGameRound(round));
  const [error, setError] = useState<string | null>(null);

  function apply() {
    const validationError = validateRound(draft);
    if (validationError) {
      setError(validationError);
      return;
    }
    onApply(cloneGameRound(draft));
    onClose();
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-ink-900/60 p-4 backdrop-blur-sm" role="presentation" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-labelledby="game-round-editor-title" className="flex max-h-[min(900px,calc(100dvh-2rem))] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 border-b border-canvas-200 p-5 sm:p-6">
          <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-brand-500">Nội dung lượt chơi</p><h2 id="game-round-editor-title" className="mt-1 text-xl font-bold text-ink-900">Chỉnh sửa lượt chơi</h2><p className="mt-1 text-sm leading-5 text-ink-500">{title} · Chỉ áp dụng cho lượt này, không thay đổi kho câu hỏi hệ thống.</p></div>
          <button type="button" aria-label="Đóng chỉnh sửa lượt chơi" onClick={onClose} className="rounded-xl p-2 text-ink-400 hover:bg-canvas-100 hover:text-ink-800"><X className="h-5 w-5" aria-hidden="true" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 sm:p-6"><RoundFields round={draft} onChange={(next) => { setDraft(next); setError(null); }} />{error ? <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p> : null}</div>
        <div className="flex justify-end gap-2 border-t border-canvas-200 p-5 sm:p-6"><button type="button" onClick={onClose} className="rounded-xl border border-canvas-300 px-4 py-2.5 text-sm font-semibold text-ink-700 hover:bg-canvas-50">Hủy</button><button type="button" onClick={apply} className="inline-flex items-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-bold text-white hover:bg-brand-600"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Áp dụng cho lượt này</button></div>
      </section>
    </div>
  );
}
