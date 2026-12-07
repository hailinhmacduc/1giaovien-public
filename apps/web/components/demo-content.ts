import type {
  QuizV1,
  WorksheetV1,
} from "@soanday/domain";

export interface DemoTemplateRecord {
  id: string;
  name: string;
  description: string;
  grade_id: number;
  subject_id: string;
  subject_name: string;
  duration_minutes: number;
  updated_at: string;
  isDemo: true;
}

export interface DemoMaterialRecord {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  status: "pending" | "processing" | "ready" | "failed";
  grade_id: number;
  subject_id: string;
  error_code: string | null;
  created_at: string;
  updated_at: string;
  isDemo: true;
}

export interface DemoToolkitLesson {
  id: string;
  title: string;
  current_version_id: string;
  version_number: number;
  isDemo: true;
}

export type DemoDerivativeContent = QuizV1 | WorksheetV1;

export interface DemoDerivativeRecord {
  content: DemoDerivativeContent;
  answerKey: Array<{ id?: string; taskId?: string; answer: string; explanation?: string }>;
  isDemo: true;
}

const DEMO_DATE = "2026-08-12T08:00:00.000Z";

export const DEMO_TEMPLATES: DemoTemplateRecord[] = [
  {
    id: "demo-template-toan-3-cong",
    name: "Phép cộng trong phạm vi 100",
    description: "Tiết luyện tập với hoạt động trực quan và trò chơi củng cố.",
    grade_id: 3,
    subject_id: "demo-toan",
    subject_name: "Toán",
    duration_minutes: 35,
    updated_at: DEMO_DATE,
    isDemo: true,
  },
  {
    id: "demo-template-tieng-viet-5-doc",
    name: "Đọc hiểu: Những hạt giống nhỏ",
    description: "Mẫu đọc hiểu theo hướng phát triển năng lực ngôn ngữ.",
    grade_id: 5,
    subject_id: "demo-tieng-viet",
    subject_name: "Tiếng Việt",
    duration_minutes: 40,
    updated_at: "2026-08-10T08:00:00.000Z",
    isDemo: true,
  },
  {
    id: "demo-template-khtn-7-nang-luong",
    name: "Năng lượng và sự biến đổi",
    description: "Khám phá hiện tượng qua thí nghiệm nhỏ và phiếu quan sát.",
    grade_id: 7,
    subject_id: "demo-khtn",
    subject_name: "Khoa học tự nhiên",
    duration_minutes: 45,
    updated_at: "2026-08-08T08:00:00.000Z",
    isDemo: true,
  },
];

export const DEMO_MATERIALS: DemoMaterialRecord[] = [
  {
    id: "demo-material-toan-3.pdf",
    filename: "Toán 3 · Phép cộng trong phạm vi 100.pdf",
    mime_type: "application/pdf",
    size_bytes: 2_400_000,
    status: "ready",
    grade_id: 3,
    subject_id: "demo-toan",
    error_code: null,
    created_at: DEMO_DATE,
    updated_at: DEMO_DATE,
    isDemo: true,
  },
  {
    id: "demo-material-tieng-viet-5.docx",
    filename: "Tiếng Việt 5 · Hướng dẫn đọc hiểu.docx",
    mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size_bytes: 1_200_000,
    status: "ready",
    grade_id: 5,
    subject_id: "demo-tieng-viet",
    error_code: null,
    created_at: "2026-08-11T08:00:00.000Z",
    updated_at: "2026-08-11T08:00:00.000Z",
    isDemo: true,
  },
  {
    id: "demo-material-khtn-7.pdf",
    filename: "KHTN 7 · Năng lượng và sự biến đổi.pdf",
    mime_type: "application/pdf",
    size_bytes: 3_800_000,
    status: "processing",
    grade_id: 7,
    subject_id: "demo-khtn",
    error_code: null,
    created_at: "2026-08-13T08:00:00.000Z",
    updated_at: "2026-08-13T08:00:00.000Z",
    isDemo: true,
  },
  {
    id: "demo-material-rubric.docx",
    filename: "Rubric đánh giá hoạt động nhóm.docx",
    mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size_bytes: 860_000,
    status: "pending",
    grade_id: 0,
    subject_id: "demo-general",
    error_code: null,
    created_at: "2026-08-14T08:00:00.000Z",
    updated_at: "2026-08-14T08:00:00.000Z",
    isDemo: true,
  },
];

export const DEMO_TOOLKIT_LESSONS: DemoToolkitLesson[] = [
  {
    id: "demo-lesson-toan-3",
    title: "Toán 3 · Phép cộng trong phạm vi 100",
    current_version_id: "demo-version-toan-3",
    version_number: 1,
    isDemo: true,
  },
];

const demoSourceVersionId = "demo-version-toan-3";

const demoQuiz: QuizV1 = {
  schemaVersion: "quiz-v1",
  sourceLessonPlanVersionId: demoSourceVersionId,
  title: "Đề kiểm tra — Phép cộng trong phạm vi 100",
  questions: [
    {
      id: "demo-question-1",
      kind: "multiple_choice",
      prompt: "Kết quả của 27 + 15 là bao nhiêu?",
      choices: ["32", "42", "52", "62"],
      correctAnswer: "42",
      explanation: "Cộng 7 với 5 được 12, viết 2 nhớ 1; 2 + 1 + 1 = 4.",
      difficulty: "Nhận biết",
      objectiveIds: ["demo-objective-1"],
    },
    {
      id: "demo-question-2",
      kind: "short_answer",
      prompt: "Em hãy trình bày cách đặt tính và tính 38 + 24.",
      correctAnswer: "62",
      explanation: "Đặt thẳng cột rồi cộng lần lượt hàng đơn vị và hàng chục.",
      difficulty: "Thông hiểu",
      objectiveIds: ["demo-objective-1"],
    },
    {
      id: "demo-question-3",
      kind: "true_false",
      prompt: "Khi đặt tính, các chữ số cùng hàng phải thẳng cột với nhau.",
      correctAnswer: "Đúng",
      explanation: "Đây là quy tắc cần nhớ khi thực hiện phép cộng theo cột.",
      difficulty: "Nhận biết",
      objectiveIds: ["demo-objective-1"],
    },
  ],
};

const demoWorksheet: WorksheetV1 = {
  schemaVersion: "worksheet-v1",
  sourceLessonPlanVersionId: demoSourceVersionId,
  title: "Phiếu bài tập — Phép cộng trong phạm vi 100",
  instructions: ["Đọc kỹ yêu cầu và trình bày phép tính rõ ràng.", "Kiểm tra lại kết quả trước khi nộp bài."],
  sections: [
    {
      id: "demo-section-1",
      title: "1. Tính nhẩm",
      tasks: [
        { id: "demo-task-1", prompt: "Tính: 20 + 30 = …", objectiveIds: ["demo-objective-1"] },
        { id: "demo-task-2", prompt: "Tính: 46 + 12 = …", objectiveIds: ["demo-objective-1"] },
      ],
    },
    {
      id: "demo-section-2",
      title: "2. Bài toán thực tế",
      tasks: [
        { id: "demo-task-3", prompt: "Lan có 28 nhãn vở, mẹ cho thêm 17 nhãn vở. Hỏi Lan có tất cả bao nhiêu nhãn vở?", objectiveIds: ["demo-objective-2"] },
      ],
    },
  ],
  answerKey: [
    { taskId: "demo-task-1", answer: "50" },
    { taskId: "demo-task-2", answer: "58" },
    { taskId: "demo-task-3", answer: "45 nhãn vở" },
  ],
};

export const DEMO_DERIVATIVES = {
  quiz: {
    content: demoQuiz,
    answerKey: demoQuiz.questions.map((question) => ({ id: question.id, answer: question.correctAnswer, explanation: question.explanation })),
    isDemo: true,
  },
  worksheet: {
    content: demoWorksheet,
    answerKey: demoWorksheet.answerKey,
    isDemo: true,
  },
} satisfies Record<"quiz" | "worksheet", DemoDerivativeRecord>;
