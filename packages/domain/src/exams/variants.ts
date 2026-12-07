import { shuffleDeterministically } from "./assemble.js";
import { comparableText, type ExamQuestionV1 } from "./question.js";

/**
 * Sinh mã đề từ một đề gốc.
 *
 * Hai nguyên tắc lấy từ thực tế coi thi:
 *
 * 1. Mọi mã đề phải chứa ĐÚNG cùng tập câu hỏi, chỉ khác thứ tự — nếu không thì
 *    hai học sinh ngồi cạnh nhau làm hai đề khó dễ khác nhau.
 * 2. Tự luận không đảo thứ tự và luôn nằm sau trắc nghiệm: đề tự luận xếp theo
 *    độ khó tăng dần, đảo lên là hỏng ý đồ sư phạm.
 *
 * Đảo phương án A/B/C/D thì đáp án đúng phải đi theo. Vì câu hỏi lưu đáp án
 * bằng CHỈ SỐ chứ không bằng nhãn, việc này chỉ là tìm lại vị trí mới của đúng
 * chuỗi đó — không có đường nào làm lệch đáp án.
 */

export interface BuildVariantsOptions {
  count: number;
  seed: string;
  shuffleQuestions: boolean;
  shuffleChoices: boolean;
}

export interface ExamVariant {
  /** Mã đề in trên đầu trang: 101, 102, … như các trường vẫn đánh. */
  code: string;
  questions: ExamQuestionV1[];
}

const FIRST_EXAM_CODE = 101;

/**
 * Những phương án tham chiếu tới vị trí của phương án khác. Đảo thứ tự các câu
 * này là làm sai đề, nên cả câu được giữ nguyên.
 */
const POSITION_DEPENDENT_CHOICE = [
  "cả ba đáp án trên",
  "cả hai đáp án trên",
  "cả bốn đáp án trên",
  "tất cả các đáp án trên",
  "tất cả đều đúng",
  "tất cả đều sai",
  "cả a và b",
  "cả a, b và c",
  "không có đáp án nào đúng",
  "đáp án khác",
];

export function buildVariants(
  questions: readonly ExamQuestionV1[],
  options: BuildVariantsOptions,
): ExamVariant[] {
  const objective = questions.filter((question) => question.format !== "essay");
  const essays = questions.filter((question) => question.format === "essay");

  return Array.from({ length: Math.max(1, options.count) }, (_, index) => {
    const code = String(FIRST_EXAM_CODE + index);
    // Mã đề đầu tiên giữ nguyên đề gốc, để giáo viên đối chiếu được với bản đã duyệt.
    const isOriginal = index === 0;
    const variantSeed = `${options.seed}|${code}`;

    const orderedObjective = options.shuffleQuestions && !isOriginal
      ? shuffleWithinTopic(objective, variantSeed)
      : [...objective];

    const withShuffledChoices = options.shuffleChoices && !isOriginal
      ? orderedObjective.map((question, position) => shuffleChoices(question, `${variantSeed}|${position}`))
      : orderedObjective;

    return { code, questions: [...withShuffledChoices, ...essays] };
  });
}

/**
 * Đảo thứ tự bên trong từng nhóm chủ đề, giữ nguyên thứ tự các nhóm. Đề vẫn đi
 * theo mạch nội dung như đề gốc, học sinh không bị nhảy chủ đề loạn xạ.
 */
function shuffleWithinTopic(questions: readonly ExamQuestionV1[], seed: string): ExamQuestionV1[] {
  const groupOrder: string[] = [];
  const groups = new Map<string, ExamQuestionV1[]>();
  for (const question of questions) {
    const key = comparableText(question.topic);
    if (!groups.has(key)) {
      groups.set(key, []);
      groupOrder.push(key);
    }
    groups.get(key)?.push(question);
  }
  return groupOrder.flatMap((key) =>
    shuffleDeterministically(groups.get(key) ?? [], `${seed}|${key}`));
}

function shuffleChoices(question: ExamQuestionV1, seed: string): ExamQuestionV1 {
  if (question.format !== "multiple_choice") return question;
  if (question.choices.some(isPositionDependent)) return question;

  const correctText = question.choices[question.correctChoiceIndex];
  const shuffled = shuffleDeterministically(question.choices, seed);
  const correctChoiceIndex = shuffled.findIndex((choice) => choice === correctText);
  // Không tìm thấy là chuyện không thể xảy ra (cùng tập chuỗi), nhưng nếu xảy ra
  // thì trả về câu gốc còn hơn trả về một câu sai đáp án.
  if (correctChoiceIndex < 0) return question;
  return { ...question, choices: shuffled, correctChoiceIndex };
}

function isPositionDependent(choice: string): boolean {
  const normalized = comparableText(choice);
  return POSITION_DEPENDENT_CHOICE.some((phrase) => normalized.includes(phrase));
}
