import type { PreschoolIllustrationKey } from "@soanday/ai-contracts/src/preschool-illustrations.js";
import { Atom, MessageSquare, Palette, SoccerBall, Sparkles, Users, type LucideIcon } from "../../components/ui/icons.js";
import type { PlanContent } from "./plans.js";

export function illustrationSrc(key: PreschoolIllustrationKey): string {
  return `/preschool/illustrations/${key}.webp`;
}

/** Public URL of a stored Pexels photo in the `preschool-photos` bucket. */
export function photoPublicUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/u, "");
  const encoded = path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
  return `${base}/storage/v1/object/public/preschool-photos/${encoded}`;
}

export const PRESCHOOL_ILLUSTRATION_CATEGORIES: Record<string, string> = {
  emotion: "Cảm xúc",
  body: "Cơ thể & vệ sinh",
  family: "Gia đình",
  school: "Trường lớp",
  animal: "Con vật",
  plant: "Cây, hoa, quả",
  transport: "Giao thông",
  job: "Nghề nghiệp",
  weather: "Thời tiết & mùa",
  festival: "Lễ hội",
  art: "Âm nhạc & tạo hình",
  movement: "Vận động",
  nature: "Thiên nhiên",
  math: "Số, hình, màu",
};

/** Lower-cases and strips Vietnamese diacritics so "con meo" finds "Con mèo". */
export function foldVietnamese(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/gu, "").replace(/đ/giu, "d").toLowerCase().trim();
}

export const DOMAIN_ICONS: Record<PlanContent["domain"], LucideIcon> = {
  physical: SoccerBall,
  cognitive: Atom,
  language: MessageSquare,
  social: Users,
  aesthetic: Palette,
  integrated: Sparkles,
};
