import type { AgeGroup } from "./workspace.js";

export type LearningMode =
  | "game"
  | "slides"
  | "print"
  | "animal-slides"
  | "emotion-slides"
  | "routine-slides"
  | "color-slides"
  | "animal-print"
  | "emotion-print"
  | "color-print"
  | "routine-print"
  | "habitat-game"
  | "emotion-game"
  | "color-game"
  | "memory-game"
  | "sound-game"
  | "routine-game"
  | "counting-game"
  | "shadow-game"
  | "sorting-game";

export type LearningResource = {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  domain: string;
  ages: readonly AgeGroup[];
  mode: LearningMode;
  action: string;
};

const ALL_AGES: readonly AgeGroup[] = ["nursery", "3-4", "4-5", "5-6"];

export const VISUAL_RESOURCES: readonly LearningResource[] = [
  {
    id: "emotions",
    title: "Cảm xúc của bé",
    subtitle: "Nhận biết vui, buồn, ngạc nhiên và bình tĩnh qua nét mặt gần gũi",
    image: "/preschool/emotions-routines-v2.png",
    domain: "Phát triển tình cảm",
    ages: ALL_AGES,
    mode: "emotion-slides",
    action: "Mở bộ tranh cảm xúc",
  },
  {
    id: "routines",
    title: "Một ngày của bé",
    subtitle: "Các bước chào cô, cất đồ, rửa tay, vui chơi và nghỉ trưa",
    image: "/preschool/emotions-routines-v2.png",
    domain: "Kỹ năng sống",
    ages: ALL_AGES,
    mode: "routine-slides",
    action: "Mở tranh thói quen",
  },
  {
    id: "colors-shapes",
    title: "Màu sắc & hình khối",
    subtitle: "Quan sát màu cơ bản và hình tròn, vuông, tam giác trong đồ vật",
    image: "/preschool/colors-shapes-v2.png",
    domain: "Nhận thức",
    ages: ALL_AGES,
    mode: "color-slides",
    action: "Mở tranh màu và hình",
  },
  {
    id: "animals",
    title: "Thế giới động vật",
    subtitle: "Làm quen với thỏ, cá, chim và mèo bằng câu hỏi gợi mở",
    image: "/preschool/cards.png",
    domain: "Khám phá khoa học",
    ages: ALL_AGES,
    mode: "animal-slides",
    action: "Mở bộ tranh con vật",
  },
];

export const PRINTABLE_RESOURCES: readonly LearningResource[] = [
  {
    id: "emotion-cards",
    title: "Thẻ cảm xúc",
    subtitle: "Bốn thẻ nét mặt để cô trò chuyện và gọi tên cảm xúc cùng bé",
    image: "/preschool/flashcards-emotions-v2.png",
    domain: "Phát triển tình cảm",
    ages: ALL_AGES,
    mode: "emotion-print",
    action: "Xem thẻ cảm xúc",
  },
  {
    id: "color-shape-cards",
    title: "Thẻ màu & hình",
    subtitle: "Bộ thẻ màu cơ bản và hình khối dùng cho hoạt động phân loại",
    image: "/preschool/flashcards-colors-shapes-v2.png",
    domain: "Nhận thức",
    ages: ALL_AGES,
    mode: "color-print",
    action: "Xem thẻ màu và hình",
  },
  {
    id: "routine-sequence",
    title: "Trình tự thói quen tốt",
    subtitle: "Thẻ sắp xếp các bước rửa tay và chuẩn bị vào lớp",
    image: "/preschool/flashcards-routines-v2.png",
    domain: "Kỹ năng sống",
    ages: ALL_AGES,
    mode: "routine-print",
    action: "Xem thẻ thói quen",
  },
  {
    id: "animal-cards",
    title: "Bộ thẻ động vật",
    subtitle: "Bốn con vật thân thuộc để gọi tên, bắt chước tiếng kêu và phân nhóm",
    image: "/preschool/flashcards-animals-v2.png",
    domain: "Ngôn ngữ",
    ages: ALL_AGES,
    mode: "animal-print",
    action: "Xem bộ thẻ động vật",
  },
];

export const GAME_RESOURCES: readonly LearningResource[] = [
  {
    id: "emotion-game",
    title: "Nhận biết cảm xúc",
    subtitle: "Cùng bé nhìn nét mặt và gọi tên cảm xúc",
    image: "/preschool/emotions-routines-v2.png",
    domain: "Tình cảm - xã hội",
    ages: ALL_AGES,
    mode: "emotion-game",
    action: "Chơi nhận biết cảm xúc",
  },
  {
    id: "sound-game",
    title: "Nghe và chọn con vật",
    subtitle: "Cô đọc tiếng kêu, bé chỉ vào người bạn phù hợp",
    image: "/preschool/cards.png",
    domain: "Ngôn ngữ",
    ages: ALL_AGES,
    mode: "sound-game",
    action: "Chơi nghe và chọn con vật",
  },
  {
    id: "color-game",
    title: "Phân loại màu",
    subtitle: "Đưa đồ vật về ngôi nhà có màu giống nhau",
    image: "/preschool/colors-shapes-v2.png",
    domain: "Nhận thức",
    ages: ALL_AGES,
    mode: "color-game",
    action: "Chơi phân loại màu",
  },
  {
    id: "memory-game",
    title: "Tìm cặp giống nhau",
    subtitle: "Lật hai thẻ và cùng nhớ vị trí những người bạn",
    image: "/preschool/cards.png",
    domain: "Ghi nhớ - chú ý",
    ages: ["3-4", "4-5", "5-6"],
    mode: "memory-game",
    action: "Chơi tìm cặp giống nhau",
  },
  {
    id: "routine-game",
    title: "Sắp xếp thói quen",
    subtitle: "Chọn việc làm đầu tiên trong một trình tự quen thuộc",
    image: "/preschool/emotions-routines-v2.png",
    domain: "Kỹ năng sống",
    ages: ["3-4", "4-5", "5-6"],
    mode: "routine-game",
    action: "Chơi sắp xếp thói quen",
  },
  {
    id: "habitat-game",
    title: "Ai sống ở đâu?",
    subtitle: "Quan sát con vật và chọn môi trường sống phù hợp",
    image: "/preschool/habitats.png",
    domain: "Khám phá khoa học",
    ages: ["4-5", "5-6"],
    mode: "habitat-game",
    action: "Chơi Ai sống ở đâu?",
  },
  {
    id: "counting-game",
    title: "Bé đếm thật tài",
    subtitle: "Đếm những đồ vật gần gũi bằng hình ảnh lớn và vui nhộn",
    image: "/preschool/colors-shapes-v2.png",
    domain: "Làm quen với toán",
    ages: ["3-4", "4-5", "5-6"],
    mode: "counting-game",
    action: "Chơi Bé đếm thật tài",
  },
  {
    id: "shadow-game",
    title: "Tìm bóng của bạn",
    subtitle: "Quan sát đường nét và tìm hình bóng đúng của con vật",
    image: "/preschool/cards.png",
    domain: "Quan sát - chú ý",
    ages: ["3-4", "4-5", "5-6"],
    mode: "shadow-game",
    action: "Chơi Tìm bóng của bạn",
  },
  {
    id: "sorting-game",
    title: "Chiếc giỏ kỳ diệu",
    subtitle: "Đưa từng đồ vật về đúng nhóm trái cây, con vật hoặc đồ chơi",
    image: "/preschool/habitats.png",
    domain: "Phân loại - nhận thức",
    ages: ["3-4", "4-5", "5-6"],
    mode: "sorting-game",
    action: "Chơi Chiếc giỏ kỳ diệu",
  },
];

export function resourcesForAge<T extends { ages: readonly AgeGroup[] }>(
  resources: readonly T[],
  age: AgeGroup,
) {
  return resources.filter((resource) => resource.ages.includes(age));
}
