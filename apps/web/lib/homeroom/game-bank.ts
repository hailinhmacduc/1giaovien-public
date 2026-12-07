export type ChoiceQuestion = {
  prompt: string;
  options: string[];
  answer: string;
};

export type TrueFalseQuestion = { text: string; answer: boolean };
export type DoorChallenge = { challenge: string; reward: number };
export type RelayRound = { prompt: string; words: string[] };
export type CodePuzzle = { clue: string; code: string };
export type MatchPair = { left: string; right: string };
export type MatchRound = { pairs: MatchPair[] };

export type GameQuestionBank = {
  quickQuestions: ChoiceQuestion[];
  treasureQuestions: ChoiceQuestion[];
  boatQuestions: ChoiceQuestion[];
  trueFalseStatements: TrueFalseQuestion[];
  doorChallenges: DoorChallenge[];
  relayRounds: RelayRound[];
  bingoCells: string[];
  codePuzzles: CodePuzzle[];
  matchRounds: MatchRound[];
  hotSeatPrompts: string[];
};

export type GameRound =
  | { gameId: "secret-doors"; doors: DoorChallenge[] }
  | { gameId: "word-relay"; relay: RelayRound }
  | { gameId: "quickest" | "treasure-rescue" | "knowledge-boats"; questions: ChoiceQuestion[] }
  | { gameId: "knowledge-bingo"; bingoCells: string[] }
  | { gameId: "true-false"; statements: TrueFalseQuestion[] }
  | { gameId: "team-code"; puzzle: CodePuzzle }
  | { gameId: "speed-match"; pairs: MatchPair[] }
  | { gameId: "hot-seat"; prompts: string[] };

const choices = (prompt: string, options: string[], answer: string): ChoiceQuestion => ({ prompt, options, answer });

/**
 * A deliberately broad offline bank. The game surface samples from this bank
 * on every new round, so a teacher can keep using the tools without waiting
 * for an AI provider or repeating the same three demo prompts.
 */
export const DEFAULT_GAME_BANK: GameQuestionBank = {
  quickQuestions: [
    choices("Hành tinh nào được gọi là Hành tinh Đỏ?", ["Sao Kim", "Sao Hỏa", "Sao Mộc"], "Sao Hỏa"),
    choices("5 × 6 bằng bao nhiêu?", ["25", "30", "35"], "30"),
    choices("Từ nào là động từ?", ["chạy", "xanh", "chiếc bàn"], "chạy"),
    choices("Phân số nào bằng 1/2?", ["2/3", "3/6", "4/6"], "3/6"),
    choices("Thủ đô của Nhật Bản là gì?", ["Kyoto", "Tokyo", "Osaka"], "Tokyo"),
    choices("Âm thanh truyền nhanh nhất trong môi trường nào?", ["Chân không", "Không khí", "Chất rắn"], "Chất rắn"),
    choices("Tác giả của Truyện Kiều là ai?", ["Nguyễn Du", "Nam Cao", "Tố Hữu"], "Nguyễn Du"),
    choices("Số nguyên tố nhỏ nhất là số nào?", ["0", "1", "2"], "2"),
    choices("Từ đồng nghĩa với ‘siêng năng’ là gì?", ["lười biếng", "chăm chỉ", "ồn ào"], "chăm chỉ"),
    choices("Cơ quan nào giúp cây hút nước?", ["Rễ", "Hoa", "Quả"], "Rễ"),
    choices("Một thế kỷ có bao nhiêu năm?", ["10", "50", "100"], "100"),
    choices("Khi đun nóng, phần lớn vật rắn sẽ…", ["nở ra", "co lại", "biến mất"], "nở ra"),
    choices("Từ nào viết đúng chính tả?", ["sáng lạng", "xán lạn", "sán lạng"], "xán lạn"),
    choices("12 : 3 + 4 bằng bao nhiêu?", ["7", "8", "12"], "8"),
    choices("Động vật nào đẻ trứng?", ["Mèo", "Gà", "Cá voi"], "Gà"),
    choices("Châu lục nào có diện tích lớn nhất?", ["Châu Á", "Châu Âu", "Châu Úc"], "Châu Á"),
  ],
  treasureQuestions: [
    choices("Nước sôi ở nhiệt độ bao nhiêu trong điều kiện thường?", ["50°C", "80°C", "100°C"], "100°C"),
    choices("Tam giác có tổng ba góc bằng bao nhiêu?", ["90°", "180°", "360°"], "180°"),
    choices("Từ trái nghĩa với ‘cao’ là gì?", ["dài", "thấp", "rộng"], "thấp"),
    choices("Muốn tìm diện tích hình chữ nhật, ta…", ["dài + rộng", "dài × rộng", "dài − rộng"], "dài × rộng"),
    choices("Quang hợp tạo ra khí nào?", ["O₂", "CO₂", "N₂"], "O₂"),
    choices("Nhân vật chính trong ‘Dế Mèn phiêu lưu ký’ là…", ["Dế Mèn", "Lão Hạc", "Chí Phèo"], "Dế Mèn"),
    choices("Từ ‘beautiful’ có nghĩa là…", ["nhanh", "xinh đẹp", "yên tĩnh"], "xinh đẹp"),
    choices("Số đối của −7 là…", ["−7", "0", "7"], "7"),
    choices("Việt Nam nằm ở khu vực nào của châu Á?", ["Đông Nam Á", "Tây Á", "Bắc Á"], "Đông Nam Á"),
    choices("Chất nào cần cho sự cháy?", ["Ô-xy", "Muối", "Nước"], "Ô-xy"),
    choices("Một hình lập phương có bao nhiêu mặt?", ["4", "6", "8"], "6"),
    choices("Dấu câu kết thúc câu hỏi là…", [".", "!", "?"], "?"),
    choices("Số thập phân 0,75 bằng phân số nào?", ["1/2", "3/4", "4/5"], "3/4"),
    choices("Năng lượng Mặt Trời thuộc dạng năng lượng…", ["tái tạo", "hóa thạch", "hạt nhân nhân tạo"], "tái tạo"),
    choices("Ai là người đọc Tuyên ngôn Độc lập năm 1945?", ["Hồ Chí Minh", "Trần Hưng Đạo", "Lý Thường Kiệt"], "Hồ Chí Minh"),
    choices("Từ nào là quan hệ từ?", ["và", "đẹp", "chạy"], "và"),
  ],
  boatQuestions: [
    choices("Thủ đô của Việt Nam là gì?", ["Huế", "Hà Nội", "Đà Nẵng"], "Hà Nội"),
    choices("Hình có bốn cạnh bằng nhau là hình gì?", ["Hình vuông", "Hình tròn", "Hình tam giác"], "Hình vuông"),
    choices("Cây xanh hấp thụ khí nào để quang hợp?", ["CO₂", "O₂", "N₂"], "CO₂"),
    choices("7 × 8 bằng…", ["54", "56", "64"], "56"),
    choices("Kim loại nào ở thể lỏng trong điều kiện thường?", ["Sắt", "Nhôm", "Thủy ngân"], "Thủy ngân"),
    choices("Từ ‘nhanh’ thuộc nhóm từ nào?", ["Tính từ", "Danh từ", "Đại từ"], "Tính từ"),
    choices("Hành tinh gần Mặt Trời nhất là…", ["Trái Đất", "Sao Thủy", "Sao Thổ"], "Sao Thủy"),
    choices("1 giờ 30 phút bằng bao nhiêu phút?", ["60", "90", "130"], "90"),
    choices("Nhà Trần đánh thắng quân nào trên sông Bạch Đằng?", ["Nguyên – Mông", "Thanh", "Minh"], "Nguyên – Mông"),
    choices("Bộ phận nào của cơ thể dùng để hô hấp?", ["Phổi", "Dạ dày", "Xương"], "Phổi"),
    choices("Hình tròn có bao nhiêu đường kính đi qua tâm?", ["Một", "Hai", "Vô số"], "Vô số"),
    choices("Từ nào là từ láy?", ["long lanh", "bàn ghế", "xe đạp"], "long lanh"),
    choices("Nước đá chuyển thành nước là quá trình…", ["đông đặc", "nóng chảy", "bay hơi"], "nóng chảy"),
    choices("Số nào chia hết cho 5?", ["27", "35", "42"], "35"),
    choices("Biển báo hình tròn viền đỏ thường biểu thị…", ["cấm", "chỉ dẫn", "nguy hiểm cháy"], "cấm"),
    choices("Trong câu ‘Bạn Lan học giỏi’, chủ ngữ là…", ["Bạn Lan", "học", "giỏi"], "Bạn Lan"),
  ],
  trueFalseStatements: [
    { text: "Mặt Trời là một ngôi sao.", answer: true },
    { text: "1 kilômét bằng 100 mét.", answer: false },
    { text: "Cá voi là động vật có vú.", answer: true },
    { text: "Số 0 là số nguyên tố.", answer: false },
    { text: "Nước biển có thể uống trực tiếp an toàn.", answer: false },
    { text: "Hình vuông cũng là hình chữ nhật.", answer: true },
    { text: "Cây xanh chỉ hô hấp vào ban ngày.", answer: false },
    { text: "Việt Nam có đường bờ biển dài.", answer: true },
    { text: "3/4 lớn hơn 1.", answer: false },
    { text: "Âm thanh không truyền được trong chân không.", answer: true },
    { text: "Từ ‘xanh’ là một động từ.", answer: false },
    { text: "Trái Đất quay quanh Mặt Trời.", answer: true },
    { text: "Mọi tam giác đều có một góc vuông.", answer: false },
    { text: "O₂ là công thức hóa học của khí oxi.", answer: true },
    { text: "Một năm nhuận có 366 ngày.", answer: true },
    { text: "Thực vật không cần ánh sáng.", answer: false },
  ],
  doorChallenges: [
    { challenge: "Kể tên 3 đồ vật có dạng hình tròn.", reward: 10 },
    { challenge: "Đọc một câu thật nhanh có từ ‘tri thức’.", reward: 15 },
    { challenge: "Cả đội vỗ tay theo nhịp 3–2–1!", reward: 20 },
    { challenge: "Nêu một ví dụ về lực đẩy trong đời sống.", reward: 15 },
    { challenge: "Tạo dáng mô phỏng một hành tinh trong 5 giây.", reward: 10 },
    { challenge: "Nói một từ đồng nghĩa với ‘dũng cảm’.", reward: 15 },
    { challenge: "Cùng đội đếm ngược từ 10 về 1 thật đều.", reward: 10 },
    { challenge: "Tìm nhanh một vật có thể tái chế trong lớp.", reward: 20 },
    { challenge: "Mô tả một hình vuông mà không nói từ ‘vuông’.", reward: 20 },
    { challenge: "Kể tên 3 nguồn năng lượng sạch.", reward: 15 },
    { challenge: "Đặt một câu hỏi ‘Vì sao?’ về bài hôm nay.", reward: 10 },
    { challenge: "Cả đội tạo âm thanh mưa rơi bằng tay.", reward: 20 },
    { challenge: "Nêu một việc làm thể hiện tinh thần hợp tác.", reward: 15 },
    { challenge: "Giải thích một thuật ngữ bằng đúng 5 từ.", reward: 20 },
  ],
  relayRounds: [
    { prompt: "Ghép thành cụm từ đúng.", words: ["KHÁI", "NIỆM", "QUAN", "TRỌNG"] },
    { prompt: "Ghép thành quy trình.", words: ["QUAN", "SÁT", "DỰ", "ĐOÁN"] },
    { prompt: "Ghép thành câu nhắc học tập.", words: ["HỌC", "ĐI", "ĐÔI", "VỚI", "HÀNH"] },
    { prompt: "Ghép các bước giải toán.", words: ["ĐỌC", "HIỂU", "TÍNH", "KIỂM", "TRA"] },
    { prompt: "Ghép cụm từ khoa học.", words: ["NĂNG", "LƯỢNG", "TÁI", "TẠO"] },
    { prompt: "Ghép cụm từ về môi trường.", words: ["BẢO", "VỆ", "MÔI", "TRƯỜNG"] },
    { prompt: "Ghép câu tục ngữ.", words: ["CÓ", "CÔNG", "MÀI", "SẮT"] },
    { prompt: "Ghép mục tiêu nhóm.", words: ["CÙNG", "NHAU", "TIẾN", "BỘ"] },
    { prompt: "Ghép câu hỏi khám phá.", words: ["ĐIỀU", "GÌ", "SẼ", "XẢY", "RA"] },
    { prompt: "Ghép cụm từ lịch sử.", words: ["ĐỘC", "LẬP", "TỰ", "DO"] },
  ],
  bingoCells: [
    "H₂O", "O₂", "CO₂", "12", "180°", "3 × 4", "Hà Nội", "chạy", "Sao Hỏa", "rễ", "100°C", "Nguyễn Du", "3/4", "hình vuông", "quang hợp", "7 × 8", "Mặt Trời", "tái tạo", "phổi", "Hồ Chí Minh", "100 năm", "xán lạn", "Đông Nam Á", "số nguyên tố", "nóng chảy", "hình tròn", "chăm chỉ", "Thủy ngân", "Bạch Đằng", "dấu hỏi", "ánh sáng", "hợp tác", "từ láy", "366 ngày", "Sao Thủy", "dài × rộng",
  ],
  codePuzzles: [
    { clue: "Manh mối: 2 + 2 · 8 ÷ 2 · 5 − 2", code: "443" },
    { clue: "Manh mối: 3 + 4 · 12 ÷ 2 · 9 − 3", code: "764" },
    { clue: "Manh mối: 5 − 2 · 3 × 2 · 10 ÷ 2", code: "365" },
    { clue: "Manh mối: 9 ÷ 3 · 2 + 6 · 7 − 2", code: "3815" },
    { clue: "Manh mối: số cạnh tam giác · số chân nhện ÷ 2 · số ngón một bàn tay", code: "3485" },
    { clue: "Manh mối: số ngày cuối tuần · số góc vuông hình vuông · 10 − 6", code: "224" },
    { clue: "Manh mối: 4 × 2 · 18 ÷ 3 · 7 + 1", code: "861" },
    { clue: "Manh mối: số mùa trong năm · số mặt lập phương · 20 ÷ 4", code: "465" },
  ],
  matchRounds: [
    { pairs: [{ left: "Mặt trời", right: "Nguồn sáng" }, { left: "Lá cây", right: "Quang hợp" }, { left: "H₂O", right: "Nước" }] },
    { pairs: [{ left: "3 × 4", right: "12" }, { left: "1/2", right: "0,5" }, { left: "Hình vuông", right: "4 cạnh bằng nhau" }] },
    { pairs: [{ left: "Rễ", right: "Hút nước" }, { left: "Phổi", right: "Hô hấp" }, { left: "Hoa", right: "Sinh sản" }] },
    { pairs: [{ left: "Nguyễn Du", right: "Truyện Kiều" }, { left: "Nam Cao", right: "Lão Hạc" }, { left: "Dế Mèn", right: "Tô Hoài" }] },
    { pairs: [{ left: "O₂", right: "Khí oxi" }, { left: "CO₂", right: "Khí cacbonic" }, { left: "NaCl", right: "Muối ăn" }] },
    { pairs: [{ left: "Đông", right: "Mặt Trời mọc" }, { left: "Tây", right: "Mặt Trời lặn" }, { left: "Bắc", right: "La bàn" }] },
    { pairs: [{ left: "Năng lượng gió", right: "Tái tạo" }, { left: "Than đá", right: "Hóa thạch" }, { left: "Pin mặt trời", right: "Ánh sáng" }] },
    { pairs: [{ left: "Chủ ngữ", right: "Ai? Cái gì?" }, { left: "Vị ngữ", right: "Làm gì? Thế nào?" }, { left: "Dấu hỏi", right: "Câu hỏi" }] },
  ],
  hotSeatPrompts: [
    "QUANG HỢP", "PHÂN SỐ", "DÒNG SÔNG", "NĂNG LƯỢNG", "TỪ ĐỒNG NGHĨA", "HÌNH CHỮ NHẬT", "MÔI TRƯỜNG", "VÒNG ĐỜI", "TRUYỆN CỔ TÍCH", "SỐ NGUYÊN TỐ", "HỢP TÁC", "BIỂN BÁO", "ÂM THANH", "LỰC ĐẨY", "BẢN ĐỒ", "TỰ TIN", "TẾ BÀO", "DANH TỪ", "NƯỚC SẠCH", "ĐỘC LẬP",
  ],
};

export function cloneGameBank(bank: GameQuestionBank = DEFAULT_GAME_BANK): GameQuestionBank {
  return JSON.parse(JSON.stringify(bank)) as GameQuestionBank;
}

export function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

export function sample<T>(items: T[], count: number): T[] {
  return shuffle(items).slice(0, Math.min(count, items.length));
}

export function cloneGameRound(round: GameRound): GameRound {
  return JSON.parse(JSON.stringify(round)) as GameRound;
}

/** Creates one editable, in-memory round. It never writes back to the bank. */
export function createGameRound(gameId: string, bank: GameQuestionBank = DEFAULT_GAME_BANK): GameRound {
  switch (gameId) {
    case "secret-doors":
      return { gameId, doors: sample(bank.doorChallenges.length ? bank.doorChallenges : DEFAULT_GAME_BANK.doorChallenges, 3) };
    case "word-relay":
      return { gameId, relay: sample(bank.relayRounds.length ? bank.relayRounds : DEFAULT_GAME_BANK.relayRounds, 1)[0] ?? DEFAULT_GAME_BANK.relayRounds[0]! };
    case "quickest":
      return { gameId, questions: sample(bank.quickQuestions.length ? bank.quickQuestions : DEFAULT_GAME_BANK.quickQuestions, 5) };
    case "treasure-rescue":
      return { gameId, questions: sample(bank.treasureQuestions.length ? bank.treasureQuestions : DEFAULT_GAME_BANK.treasureQuestions, 5) };
    case "knowledge-bingo":
      return { gameId, bingoCells: sample(bank.bingoCells.length >= 9 ? bank.bingoCells : DEFAULT_GAME_BANK.bingoCells, 9) };
    case "knowledge-boats":
      return { gameId, questions: sample(bank.boatQuestions.length ? bank.boatQuestions : DEFAULT_GAME_BANK.boatQuestions, 5) };
    case "true-false":
      return { gameId, statements: sample(bank.trueFalseStatements.length ? bank.trueFalseStatements : DEFAULT_GAME_BANK.trueFalseStatements, 6) };
    case "team-code":
      return { gameId, puzzle: sample(bank.codePuzzles.length ? bank.codePuzzles : DEFAULT_GAME_BANK.codePuzzles, 1)[0] ?? DEFAULT_GAME_BANK.codePuzzles[0]! };
    case "speed-match":
      return { gameId, pairs: sample(bank.matchRounds.length ? bank.matchRounds : DEFAULT_GAME_BANK.matchRounds, 1)[0]?.pairs ?? DEFAULT_GAME_BANK.matchRounds[0]!.pairs };
    case "hot-seat":
      return { gameId, prompts: sample(bank.hotSeatPrompts.length ? bank.hotSeatPrompts : DEFAULT_GAME_BANK.hotSeatPrompts, 8) };
    default:
      return { gameId: "quickest", questions: sample(DEFAULT_GAME_BANK.quickQuestions, 5) };
  }
}

export function normalizeGameBank(value: unknown): GameQuestionBank {
  if (!value || typeof value !== "object") return cloneGameBank();
  const candidate = value as Partial<GameQuestionBank>;
  const fallback = cloneGameBank(DEFAULT_GAME_BANK);
  const validChoice = (item: unknown): item is ChoiceQuestion => {
    if (!item || typeof item !== "object") return false;
    const q = item as Partial<ChoiceQuestion>;
    return typeof q.prompt === "string" && q.prompt.trim().length > 0 && Array.isArray(q.options) && q.options.length >= 2 && q.options.every((option) => typeof option === "string" && option.trim().length > 0) && typeof q.answer === "string" && q.options.includes(q.answer);
  };
  const choicesOr = (value: unknown, fallbackValue: ChoiceQuestion[]) => {
    const valid = Array.isArray(value) ? value.filter(validChoice) : [];
    return valid.length > 0 ? valid : fallbackValue;
  };
  const trueFalse = Array.isArray(candidate.trueFalseStatements) ? candidate.trueFalseStatements.filter((item): item is TrueFalseQuestion => Boolean(item && typeof item === "object" && typeof (item as TrueFalseQuestion).text === "string" && typeof (item as TrueFalseQuestion).answer === "boolean")) : [];
  const doors = Array.isArray(candidate.doorChallenges) ? candidate.doorChallenges.filter((item): item is DoorChallenge => Boolean(item && typeof item === "object" && typeof (item as DoorChallenge).challenge === "string" && Number.isFinite((item as DoorChallenge).reward))) : [];
  const relays = Array.isArray(candidate.relayRounds) ? candidate.relayRounds.filter((item): item is RelayRound => Boolean(item && typeof item === "object" && typeof (item as RelayRound).prompt === "string" && Array.isArray((item as RelayRound).words) && (item as RelayRound).words.length >= 2 && (item as RelayRound).words.every((word) => typeof word === "string" && word.trim().length > 0))) : [];
  const cells = Array.isArray(candidate.bingoCells) ? candidate.bingoCells.filter((cell): cell is string => typeof cell === "string" && cell.trim().length > 0) : [];
  const codes = Array.isArray(candidate.codePuzzles) ? candidate.codePuzzles.filter((item): item is CodePuzzle => Boolean(item && typeof item === "object" && typeof (item as CodePuzzle).clue === "string" && typeof (item as CodePuzzle).code === "string" && /^[0-9]{3,8}$/.test((item as CodePuzzle).code))) : [];
  const matches = Array.isArray(candidate.matchRounds) ? candidate.matchRounds.filter((item): item is MatchRound => Boolean(item && typeof item === "object" && Array.isArray((item as MatchRound).pairs) && (item as MatchRound).pairs.length >= 2 && (item as MatchRound).pairs.every((pair) => Boolean(pair && typeof pair.left === "string" && typeof pair.right === "string")))) : [];
  const prompts = Array.isArray(candidate.hotSeatPrompts) ? candidate.hotSeatPrompts.filter((prompt): prompt is string => typeof prompt === "string" && prompt.trim().length > 0) : [];
  return {
    quickQuestions: choicesOr(candidate.quickQuestions, fallback.quickQuestions),
    treasureQuestions: choicesOr(candidate.treasureQuestions, fallback.treasureQuestions),
    boatQuestions: choicesOr(candidate.boatQuestions, fallback.boatQuestions),
    trueFalseStatements: trueFalse.length > 0 ? trueFalse : fallback.trueFalseStatements,
    doorChallenges: doors.length > 0 ? doors : fallback.doorChallenges,
    relayRounds: relays.length > 0 ? relays : fallback.relayRounds,
    bingoCells: cells.length >= 9 ? cells : fallback.bingoCells,
    codePuzzles: codes.length > 0 ? codes : fallback.codePuzzles,
    matchRounds: matches.length > 0 ? matches : fallback.matchRounds,
    hotSeatPrompts: prompts.length > 0 ? prompts : fallback.hotSeatPrompts,
  };
}
