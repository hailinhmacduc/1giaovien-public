import type { CognitiveLevel } from "./assessment-policy.js";
import type { ExamBlueprintCell, ExamBlueprintV1 } from "./blueprint.js";
import { comparableText, type ExamQuestionFormat, type ExamQuestionV1 } from "./question.js";

/**
 * Bốc câu hỏi từ ngân hàng để lấp từng ô ma trận.
 *
 * Tất định theo `seed`: cùng một seed luôn cho cùng một đề, nên giáo viên in lại
 * vẫn ra đúng đề cũ, còn bấm "bốc lại" thì đổi seed và ra đề khác. Không dùng
 * `Math.random` ở đây — nếu dùng thì không test được và không tái lập được đề.
 *
 * Thiếu câu thì BÁO THIẾU, tuyệt đối không tự hạ số câu hay mượn câu của ô khác:
 * một đề lặng lẽ ngắn đi là lỗi nặng hơn một đề báo đỏ.
 */

export interface AssembleOptions {
  seed: string;
}

export interface CellSelection {
  cell: ExamBlueprintCell;
  questions: ExamQuestionV1[];
}

export interface CellShortage {
  topicId: string;
  cognitiveLevel: CognitiveLevel;
  format: ExamQuestionFormat;
  needed: number;
  available: number;
}

export interface AssembleResult {
  selections: CellSelection[];
  shortages: CellShortage[];
}

export function assembleFromBank(
  blueprint: ExamBlueprintV1,
  bank: readonly ExamQuestionV1[],
  options: AssembleOptions,
): AssembleResult {
  const topicNameById = new Map(blueprint.topics.map((topic) => [topic.id, comparableText(topic.name)]));
  const selections: CellSelection[] = [];
  const shortages: CellShortage[] = [];

  // Một câu đã vào đề thì không vào lần hai, kể cả ở ô khác; và hai câu trùng
  // nội dung thì chỉ một câu được vào — giáo viên không bao giờ muốn thấy cùng
  // một câu hỏi hai lần trong một đề.
  const usedQuestionIds = new Set<string>();
  const usedWordings = new Set<string>();

  for (const cell of blueprint.cells) {
    const wantedTopic = topicNameById.get(cell.topicId);
    const candidates = bank.filter((question) =>
      comparableText(question.topic) === wantedTopic
      && question.cognitiveLevel === cell.cognitiveLevel
      && question.format === cell.format
      && !usedQuestionIds.has(question.id));

    const shuffled = shuffleDeterministically(
      candidates,
      `${options.seed}|${cell.topicId}|${cell.cognitiveLevel}|${cell.format}`,
    );

    const picked: ExamQuestionV1[] = [];
    for (const question of shuffled) {
      if (picked.length >= cell.questionCount) break;
      const wording = comparableText(question.prompt);
      if (usedWordings.has(wording)) continue;
      picked.push(question);
      usedQuestionIds.add(question.id);
      usedWordings.add(wording);
    }

    selections.push({ cell, questions: picked });
    if (picked.length < cell.questionCount) {
      shortages.push({
        topicId: cell.topicId,
        cognitiveLevel: cell.cognitiveLevel,
        format: cell.format,
        needed: cell.questionCount,
        available: picked.length,
      });
    }
  }

  return { selections, shortages };
}

/** Fisher–Yates với nguồn ngẫu nhiên tất định, để đề tái lập được. */
export function shuffleDeterministically<T>(items: readonly T[], seed: string): T[] {
  const shuffled = [...items];
  const random = mulberry32(hashSeed(seed));
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapWith = Math.floor(random() * (index + 1));
    const current = shuffled[index] as T;
    shuffled[index] = shuffled[swapWith] as T;
    shuffled[swapWith] = current;
  }
  return shuffled;
}

/** FNV-1a 32 bit: đủ tốt để rải seed chuỗi thành số, không dùng cho bảo mật. */
function hashSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mulberry32: PRNG 32 bit gọn, đủ chất lượng để trộn đề. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let drawn = Math.imul(state ^ (state >>> 15), 1 | state);
    drawn = (drawn + Math.imul(drawn ^ (drawn >>> 7), 61 | drawn)) ^ drawn;
    return ((drawn ^ (drawn >>> 14)) >>> 0) / 4294967296;
  };
}
