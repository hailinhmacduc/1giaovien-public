import type { AgeGroup } from "./workspace.js";

const COMMON = ["Bản thân", "Gia đình", "Trường mầm non", "Động vật", "Cây và hoa", "Tết và mùa xuân"] as const;

export const TOPIC_SUGGESTIONS: Record<AgeGroup, readonly string[]> = {
  nursery: ["Bé và các bạn", "Đồ chơi của bé", "Con vật đáng yêu", "Rau quả bé thích", "Mẹ của bé", "Bé đi nhà trẻ"],
  "3-4": [...COMMON, "Giao thông", "Nước"],
  "4-5": [...COMMON, "Giao thông", "Nghề nghiệp", "Nước và hiện tượng tự nhiên"],
  "5-6": [...COMMON, "Giao thông", "Nghề nghiệp", "Nước và hiện tượng tự nhiên", "Quê hương – Đất nước", "Chuẩn bị vào lớp 1"],
};
