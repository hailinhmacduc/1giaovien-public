import { z } from "zod";
import {
  preschoolPlanContentSchema,
  type PreschoolPlanContent,
  type PreschoolPlanContentV3,
} from "@soanday/ai-contracts/src/preschool.js";
import { ageGroupSchema, type AgeGroup } from "./workspace.js";

export const planContentSchema = preschoolPlanContentSchema;
export type PlanContent = PreschoolPlanContent;
export type RichPlanContent = Extract<PlanContent, { schemaVersion: "preschool-plan-v2" }>;
export type VisualPlanContent = PreschoolPlanContentV3;
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    );
  });
export const planInputSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    ageGroup: ageGroupSchema,
    kind: z.enum(["theme", "week", "day", "activity"]),
    content: planContentSchema,
    scheduledDate: dateSchema.nullable(),
    scheduledTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .nullable(),
  })
  .strict()
  .refine((value) => !value.scheduledTime || value.scheduledDate, {
    message: "Chọn ngày trước khi đặt giờ.",
    path: ["scheduledDate"],
  });
export type PlanInput = z.infer<typeof planInputSchema>;
export type PreschoolPlan = PlanInput & {
  id: string;
  revision: number;
  updatedAt: string;
  archived: boolean;
  generationStatus?: "generating" | "ready" | "failed";
  generationSource?: "fake" | "ai" | null;
  generationError?: string | null;
};
export type VisualPlanInput = Omit<PlanInput, "content"> & { content: VisualPlanContent };

export function isVisualPlan(plan: Pick<PlanInput, "content">): plan is VisualPlanInput {
  return plan.content.schemaVersion === "preschool-plan-v3";
}

export function splitLines(text: string): string[] {
  return text.split("\n");
}

export function joinLines(items: readonly string[]): string {
  return items.join("\n");
}

const cleanList = (items: readonly string[]) => items.map((item) => item.trim()).filter(Boolean);
const cleanMaterials = (items: VisualPlanContent["materials"]["teacher"]) =>
  items.map((item) => ({ ...item, name: item.name.trim() })).filter((item) => item.name);

export function normalizePlanV3(plan: VisualPlanInput): VisualPlanInput {
  const content = plan.content;
  return {
    ...plan,
    content: {
      ...content,
      objectives: {
        knowledge: cleanList(content.objectives.knowledge),
        skills: cleanList(content.objectives.skills),
        attitude: cleanList(content.objectives.attitude),
      },
      expectedOutcomes: cleanList(content.expectedOutcomes),
      materials: { teacher: cleanMaterials(content.materials.teacher), children: cleanMaterials(content.materials.children) },
      steps: content.steps.map((step) => ({ ...step, title: step.title.trim(), teacher: cleanList(step.teacher), children: cleanList(step.children) })),
    },
  };
}

export const DOMAINS = [
  { value: "physical", label: "Phát triển thể chất" },
  { value: "cognitive", label: "Phát triển nhận thức" },
  { value: "language", label: "Phát triển ngôn ngữ" },
  { value: "social", label: "Tình cảm & kỹ năng xã hội" },
  { value: "aesthetic", label: "Phát triển thẩm mỹ" },
  { value: "integrated", label: "Tích hợp nhiều lĩnh vực" },
] as const;

export const PLAN_KINDS = [
  { value: "theme", label: "Kế hoạch chủ đề" },
  { value: "week", label: "Kế hoạch tuần" },
  { value: "day", label: "Kế hoạch ngày" },
  { value: "activity", label: "Kế hoạch hoạt động (giáo án)" },
] as const;

export function planKindLabel(kind: PlanInput["kind"]) {
  return PLAN_KINDS.find((item) => item.value === kind)?.label ?? "Kế hoạch";
}

const STEP_TITLES: Record<PlanInput["kind"], readonly string[]> = {
  week: ["Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu"],
  day: ["Đón trẻ", "Hoạt động học và chơi", "Hoạt động ngoài trời hoặc góc", "Ăn, ngủ và vệ sinh", "Hoạt động chiều và trả trẻ"],
  theme: ["Mục tiêu chủ đề", "Nội dung và hoạt động trọng tâm", "Môi trường giáo dục", "Phối hợp gia đình"],
  activity: ["Gây hứng thú", "Trải nghiệm & khám phá", "Củng cố & kết thúc"],
};

export function emptyPlan(ageGroup: AgeGroup, kind: PlanInput["kind"] = "activity"): VisualPlanInput {
  const durationMinutes = 25;
  const activityMinutes = [5, durationMinutes - 10, 5];
  return {
    title: "",
    ageGroup,
    kind,
    scheduledDate: null,
    scheduledTime: null,
    content: {
      schemaVersion: "preschool-plan-v3",
      theme: "",
      domain: "integrated",
      durationMinutes,
      summary: "",
      cover: null,
      objectives: { knowledge: [], skills: [], attitude: [] },
      expectedOutcomes: [],
      materials: { teacher: [], children: [] },
      steps: STEP_TITLES[kind].map((title, index) => ({
        title,
        minutes: kind === "activity" ? activityMinutes[index]! : durationMinutes,
        teacher: [],
        children: [],
        observationCue: "",
        illustration: null,
      })),
      details: { childContext: "", organization: "", safetyAndInclusion: "", familyConnection: "", evaluationAndAdjustment: "" },
    },
  };
}
export const ACTIVITY_TEMPLATES = [
  {
    id: "rabbit",
    title: "Thỏ con tìm bạn",
    subtitle: "Vận động & kết nối bạn bè",
    image: "/preschool/rabbit.png",
    domain: "physical",
    duration: 20,
    ages: ["nursery", "3-4", "4-5", "5-6"],
  },
  {
    id: "habitats",
    title: "Ai sống ở đâu?",
    subtitle: "Khám phá thế giới động vật",
    image: "/preschool/habitats.png",
    domain: "cognitive",
    duration: 25,
    ages: ["4-5", "5-6"],
  },
  {
    id: "cards",
    title: "Bé gọi tên con vật",
    subtitle: "Quan sát tranh & phát triển ngôn ngữ",
    image: "/preschool/cards.png",
    domain: "language",
    duration: 15,
    ages: ["nursery", "3-4", "4-5", "5-6"],
  },
] as const;
export function templatePlan(id: string, age: AgeGroup): VisualPlanInput {
  const template = ACTIVITY_TEMPLATES.find((item) => item.id === id);
  const plan = emptyPlan(age);
  if (!template) return plan;
  const nursery = age === "nursery";
  const duration = nursery ? 10 : template.duration;
  const opening = nursery ? 2 : 5;
  const closing = nursery ? 2 : 5;
  plan.title = template.title;
  plan.content.theme = "Thế giới động vật";
  plan.content.domain = template.domain;
  plan.content.durationMinutes = duration;
  plan.content.cover = template.id === "rabbit" ? "rabbit" : template.id === "habitats" ? "bird" : "books";
  plan.content.summary = template.id === "rabbit"
    ? "Trẻ vận động nhẹ nhàng như thỏ con và tìm bạn cùng chơi."
    : template.id === "habitats"
      ? "Trẻ ghép con vật với nơi sống qua tranh."
      : "Trẻ quan sát tranh, gọi tên và mô tả con vật quen thuộc.";
  plan.content.objectives = nursery
    ? { knowledge: ["Chú ý quan sát 2–3 tranh con vật quen thuộc."], skills: ["Chỉ tranh và gọi tên theo khả năng."], attitude: ["Vui vẻ tham gia cùng cô."] }
    : template.id === "rabbit"
      ? { knowledge: ["Biết bước nhún nhẹ như thỏ."], skills: ["Phản ứng với hiệu lệnh.", "Phối hợp vận động đơn giản."], attitude: ["Mời bạn cùng chơi, chờ lượt."] }
      : { knowledge: ["Nhận biết con vật qua đặc điểm bên ngoài."], skills: ["Nói được tên con vật."], attitude: ["Lắng nghe và trao đổi với bạn."] };
  plan.content.expectedOutcomes = nursery
    ? ["Trẻ chỉ hoặc gọi tên con vật theo khả năng.", "Trẻ thể hiện cảm xúc tích cực."]
    : ["Trẻ diễn đạt ít nhất một đặc điểm.", "Trẻ hợp tác với bạn theo khả năng."];
  plan.content.materials = {
    teacher: [{ name: "Tranh con vật rõ nét", illustration: "books" }],
    children: template.id === "rabbit"
      ? [{ name: "Khoảng sân thông thoáng", illustration: "kindergarten" }]
      : [{ name: "Thẻ tranh con vật", illustration: "cat" }],
  };
  plan.content.steps = [
    { title: "Gây hứng thú", minutes: opening, teacher: ["Cho trẻ quan sát tranh, hỏi: ‘Con nhìn thấy con gì?’"], children: ["Nhìn, chỉ, bắt chước tiếng kêu."], observationCue: "Trẻ chú ý vào tranh nào?", illustration: "circle-time" },
    {
      title: "Trải nghiệm & khám phá",
      minutes: duration - opening - closing,
      teacher: nursery
        ? ["Đưa từng tranh, gọi tên chậm rãi.", "Chơi nhóm nhỏ, cô hỗ trợ trực tiếp."]
        : template.id === "rabbit"
          ? ["Làm mẫu bước nhún như thỏ.", "Hiệu lệnh: tìm một bạn và chào bạn.", "Không thi loại, không ép chạy nhanh."]
          : template.id === "habitats"
            ? ["Giới thiệu bãi cỏ, ao nước, tán cây.", "Mời trẻ ghép con vật với nơi sống."]
            : ["Mời trẻ chọn tranh yêu thích.", "Gợi ý mô tả một đặc điểm, không chấm điểm."],
      children: nursery ? ["Quan sát, chỉ tranh, bắt chước."] : ["Lựa chọn, thử và trao đổi với bạn."],
      observationCue: "Cách trẻ thử, giao tiếp và mức hỗ trợ cần.",
      illustration: template.id === "rabbit" ? "jumping" : template.id === "habitats" ? "fish" : "cat",
    },
    { title: "Củng cố & kết thúc", minutes: closing, teacher: ["Mời trẻ chia sẻ điều thích nhất.", "Cùng trẻ cất đồ dùng."], children: ["Nói hoặc chỉ điều mình thích."], observationCue: "Điều trẻ nhớ và muốn khám phá tiếp.", illustration: "tidy-up-toys" },
  ];
  plan.content.details = {
    childContext: "Cô quan sát vốn từ, khả năng vận động và mức độ sẵn sàng của từng trẻ trước hoạt động.",
    organization: nursery ? "Cá nhân và nhóm rất nhỏ, cô ở gần trẻ." : "Nhóm nhỏ kết hợp cả lớp; cho trẻ tự chọn cách tham gia.",
    safetyAndInclusion: "Không thi loại, không ép trẻ trả lời; vật liệu đủ lớn, không dùng chi tiết nhỏ với trẻ dưới 3 tuổi.",
    familyConnection: "Khuyến khích gia đình cùng trẻ gọi tên hoặc quan sát con vật quen thuộc tại nhà.",
    evaluationAndAdjustment: "Dựa trên quan sát để thay đổi số lượng tranh, câu hỏi và nhịp độ ở lần sau.",
  };
  return plan;
}
export function vietnamToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
