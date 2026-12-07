"use client";

import React, { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { Motif } from "../ui/culture.js";

/**
 * "Thử xem sản phẩm trông thế nào" — bảy mảng đang chạy trong phần mềm, mỗi
 * mảng một khung xem trước tĩnh. Đây là phần duy nhất của trang chủ cần
 * JavaScript, nên nó tách riêng thành client component; phần còn lại render
 * hoàn toàn trên server.
 */

type TabId = "ga" | "tv" | "sl" | "de" | "ph" | "so" | "tkb";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "ga", label: "Tạo giáo án AI" },
  { id: "tv", label: "Thư viện chia sẻ" },
  { id: "sl", label: "Slide bài giảng" },
  { id: "de", label: "Đề kiểm tra" },
  { id: "ph", label: "Phiếu học tập" },
  { id: "so", label: "Sổ chủ nhiệm" },
  { id: "tkb", label: "Thời khoá biểu & Zalo" },
];

export function ProductTabs() {
  const [active, setActive] = useState<TabId>("ga");
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = TABS[(index + step + TABS.length) % TABS.length];
    if (!next) return;
    setActive(next.id);
    tabRefs.current[TABS.indexOf(next)]?.focus();
  }

  return (
    <>
      <div className="tabs" role="tablist" aria-label="Sản phẩm mẫu">
        {TABS.map((tab, index) => (
          <button
            key={tab.id}
            ref={(node) => {
              tabRefs.current[index] = node;
            }}
            type="button"
            role="tab"
            id={`tab-${tab.id}`}
            className="tab"
            aria-selected={active === tab.id}
            aria-controls={`panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={(event) => {
              setActive(tab.id);
              centerInStrip(event.currentTarget);
            }}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <Panel id="ga" active={active}>
        <PanelCopy
          eyebrow="Ngữ văn 8 · Kết nối tri thức"
          title="Tạo giáo án bằng AI"
          lede="Chọn cấp học, môn học, lớp, gõ tên bài dạy và thời lượng rồi bấm “Tạo ngay”. Giáo án ra đủ mục tiêu, thiết bị, tiến trình 4 hoạt động và phần đánh giá."
          bullets={[
            "Mục tiêu viết theo yêu cầu cần đạt của chương trình GDPT 2018",
            "Neo theo đúng bài trong bộ sách trường đang dùng",
            "Sửa tay từng hoạt động rồi tải .docx theo mẫu 5512",
          ]}
          cta="Soạn thử bài này →"
        />
        <div>
          <div className="doc">
            <div className="dbar">
              <b>Tạo giáo án nhanh</b>
              <span className="pill">45 phút</span>
            </div>
            <div className="dbody dbody-form">
              <div className="formrow">
                <div className="fld">
                  <b>Cấp học</b>
                  <span>THCS</span>
                </div>
                <div className="fld">
                  <b>Môn học</b>
                  <span>Ngữ văn</span>
                </div>
                <div className="fld">
                  <b>Lớp</b>
                  <span>Lớp 8</span>
                </div>
              </div>
              <div className="fld">
                <b>Tên bài dạy</b>
                <span>Bài 5: Những ngôi sao xa xôi — tiết 1/2</span>
              </div>
              <div className="hl hl-tight">I. Mục tiêu</div>
              <div className="ln w90" />
              <div className="ln w75" />
              <div className="hl">III. Tiến trình dạy học</div>
              <div className="cols">
                <div className="stack8">
                  <div className="ln w90" />
                  <div className="ln w60" />
                  <div className="ln w75" />
                </div>
                <div className="stack8">
                  <Derivative tone="gold" label="Tạo slide từ giáo án" />
                  <Derivative tone="jade" label="Đề kiểm tra 15 phút" />
                  <Derivative tone="plum" label="Phiếu học tập nhóm" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </Panel>

      <Panel id="tv" active={active}>
        <PanelCopy
          eyebrow="Của thầy cô, cho thầy cô"
          title="Thư viện chia sẻ"
          lede="Kho giáo án, slide và phiếu học tập được đồng nghiệp chia sẻ. Bấm “Dùng mẫu” là có ngay bản sao trong kho của mình để sửa theo lớp."
          bullets={[
            "Lọc theo môn, lớp, bộ sách và loại sản phẩm",
            "Bản sao tách hoàn toàn — sửa thoải mái, không đụng bản gốc",
            "Chia sẻ ngược lại cho tổ chuyên môn hoặc công khai",
          ]}
          cta="Vào thư viện →"
        />
        <div>
          <div className="doc">
            <div className="dbar">
              <b>Thư viện chia sẻ</b>
              <span>· 1.248 sản phẩm</span>
              <span className="pill">Mới nhất</span>
            </div>
            <div className="dbody">
              <div className="libgrid">
                <LibCard title="Bài 38: Nhân với số có một chữ số" subject="Toán 3" tone="" owner="Cô Hồng Nhung" />
                <LibCard title="Unit 4: Ethnic groups of Viet Nam" subject="Tiếng Anh 8" tone="g" owner="Thầy Nam Khánh" />
                <LibCard title="Ôn tập chương 4 — bộ 24 slide" subject="Toán 11" tone="o" owner="Thầy Đức Long" />
                <LibCard title="Phiếu luyện đọc hiểu tuần 6" subject="Ngữ văn 8" tone="p" owner="Cô Lan Anh" />
              </div>
              <div className="mini mini-split">
                <span>Đang lọc: THCS · Ngữ văn · Kết nối tri thức</span>
                <span className="link-b">Chia sẻ sản phẩm của tôi</span>
              </div>
            </div>
          </div>
        </div>
      </Panel>

      <Panel id="sl" active={active}>
        <PanelCopy
          eyebrow="12 slide · bố cục “Bảng phấn”"
          title="Slide bài giảng"
          lede="Mỗi hoạt động trong giáo án thành một nhóm slide, có trang mở đầu, trang hoạt động nhóm và trang củng cố."
          bullets={[
            "10 bố cục, 4 bộ màu thuần Việt, chữ tiếng Việt không vỡ dấu",
            "Ảnh minh hoạ thật, chọn theo chủ đề bài học",
            "Trình chiếu ngay trên trình duyệt hoặc tải .pptx",
          ]}
          cta="Tạo bộ slide đầu tiên →"
        />
        <div>
          <div className="doc">
            <div className="dbar">
              <b>Những ngôi sao xa xôi</b>
              <span>· 12 slide</span>
              <span className="pill">Trình chiếu</span>
            </div>
            <div className="dbody">
              <div className="slides">
                <Slide title="Những ngôi sao xa xôi" bars={[70, 45]} motif="crane" />
                <Slide title="Khởi động: 3 từ khoá" bars={[80, 55]} motif="lotus" alt />
                <Slide title="Nhân vật Phương Định" bars={[65, 80]} />
                <Slide title="Hoạt động nhóm" bars={[75, 40]} alt />
                <Slide title="Ngôi kể thứ nhất" bars={[60, 70]} motif="chim-lac" />
                <Slide title="Củng cố & dặn dò" bars={[85, 50]} alt />
              </div>
              <div className="mini mini-split">
                <span>Bố cục: Bảng phấn · Màu: Xanh chàm</span>
                <span className="link-b">Tải .pptx</span>
              </div>
            </div>
          </div>
        </div>
      </Panel>

      <Panel id="de" active={active}>
        <PanelCopy
          eyebrow="Đề 15 phút · 12 câu"
          title="Đề kiểm tra kèm ma trận"
          lede="Chọn số câu cho từng mức độ, hệ thống dựng đề và bảng đặc tả tương ứng — nộp tổ chuyên môn là vừa."
          bullets={[
            "Nhận biết · thông hiểu · vận dụng · vận dụng cao",
            "Trộn 4 mã đề từ cùng một ngân hàng câu hỏi",
            "Đáp án và hướng dẫn chấm tách riêng",
          ]}
          cta="Ra đề thử →"
        />
        <div>
          <div className="doc">
            <div className="dbar">
              <b>Ma trận đề · Ngữ văn 8</b>
              <span className="pill">4 mã đề</span>
            </div>
            <div className="dbody dbody-t8">
              <div className="scrollx">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Mức độ</th>
                      <th>Nội dung</th>
                      <th className="num">Số câu</th>
                      <th className="num">Điểm</th>
                      <th>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Nhận biết</td>
                      <td>Ngôi kể, nhân vật</td>
                      <td className="num">4</td>
                      <td className="num">2,0</td>
                      <td>
                        <span className="chip chip-ok">Đủ</span>
                      </td>
                    </tr>
                    <tr>
                      <td>Thông hiểu</td>
                      <td>Chi tiết tiêu biểu</td>
                      <td className="num">4</td>
                      <td className="num">3,0</td>
                      <td>
                        <span className="chip chip-ok">Đủ</span>
                      </td>
                    </tr>
                    <tr>
                      <td>Vận dụng</td>
                      <td>Phân tích tâm lí</td>
                      <td className="num">3</td>
                      <td className="num">3,0</td>
                      <td>
                        <span className="chip chip-ok">Đủ</span>
                      </td>
                    </tr>
                    <tr>
                      <td>Vận dụng cao</td>
                      <td>Liên hệ thực tế</td>
                      <td className="num">1</td>
                      <td className="num">2,0</td>
                      <td>
                        <span className="chip chip-warn">Nên thêm 1 câu</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="mini mini-split">
                <span>Tổng: 12 câu · 10,0 điểm · 15 phút</span>
                <span className="link-b">Tải đề + đáp án</span>
              </div>
            </div>
          </div>
        </div>
      </Panel>

      <Panel id="ph" active={active}>
        <PanelCopy
          eyebrow="In A4 là dùng được"
          title="Phiếu học tập"
          lede="Phiếu cá nhân, phiếu nhóm hay phiếu trò chơi khởi động, sinh theo đúng hoạt động trong giáo án."
          bullets={[
            "Chừa sẵn chỗ trống cho học sinh viết",
            "Một bản cho học sinh, một bản có đáp án cho giáo viên",
            "Tải .docx để sửa hoặc PDF để in thẳng",
          ]}
          cta="Tạo phiếu học tập →"
        />
        <div>
          <div className="doc">
            <div className="dbar">
              <b>Phiếu học tập số 1</b>
              <span>· nhóm 4 học sinh</span>
              <span className="pill">Bản học sinh</span>
            </div>
            <div className="dbody dbody-t12">
              <div className="wsheet">
                <div className="wt">PHIẾU HỌC TẬP SỐ 1</div>
                <div className="ws">
                  Bài 5: Những ngôi sao xa xôi · Họ tên: <span className="blank" /> Lớp:{" "}
                  <span className="blank blank-sm" />
                </div>
                <div className="qq">
                  <div>
                    <b>Câu 1.</b> Truyện được kể theo ngôi thứ mấy? Vì sao em biết?{" "}
                    <span className="blank blank-lg" />
                  </div>
                  <div>
                    <b>Câu 2.</b> Ghi lại 3 chi tiết miêu tả công việc của tổ trinh sát mặt đường.
                  </div>
                  <div className="ln w90" />
                  <div className="ln w75" />
                  <div>
                    <b>Câu 3.</b> Hoàn thành bảng: nét chung và nét riêng của ba nhân vật nữ.
                  </div>
                  <div className="ln w90" />
                  <div className="ln w60" />
                </div>
              </div>
              <div className="mini mini-split">
                <span>Kèm bản giáo viên có gợi ý trả lời</span>
                <span className="link-b">Tải .docx · PDF</span>
              </div>
            </div>
          </div>
        </div>
      </Panel>

      <Panel id="so" active={active}>
        <PanelCopy
          eyebrow="Lớp 8A2 · 41 học sinh"
          title="Sổ chủ nhiệm"
          lede="Cả năm học của lớp chủ nhiệm gói trong một sổ: học sinh, điểm danh, điểm số, bài tập & chấm bài, rèn luyện, thi đua, sơ đồ chỗ ngồi, sinh hoạt lớp, phụ huynh, báo cáo và trò chơi."
          bullets={[
            "Điểm danh và ghi nhận xét ngay trên điện thoại",
            "Sổ điểm theo đúng cách đánh giá từng cấp học",
            "Trò chơi gọi tên ngẫu nhiên, vòng quay cho giờ sinh hoạt",
          ]}
          cta="Mở sổ chủ nhiệm →"
        />
        <div>
          <div className="doc">
            <div className="dbar">
              <b>Lớp 8A2</b>
              <span>· năm học 2026–2027</span>
              <span className="pill">Tuần 6</span>
            </div>
            <div className="dbody dbody-t10">
              <div className="hrtabs">
                <span className="on">Điểm danh</span>
                <span>Học sinh</span>
                <span>Điểm số</span>
                <span>Bài tập &amp; Chấm bài</span>
                <span>Rèn luyện</span>
                <span>Thi đua</span>
                <span>Sơ đồ chỗ ngồi</span>
                <span>Sinh hoạt lớp</span>
                <span>Phụ huynh</span>
                <span>Báo cáo</span>
                <span>Trò chơi</span>
              </div>
              <div className="scrollx">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Học sinh</th>
                      <th>Hai</th>
                      <th>Ba</th>
                      <th>Tư</th>
                      <th>Năm</th>
                      <th>Ghi nhận tuần</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Nguyễn Bảo An</td>
                      <td>✓</td>
                      <td>✓</td>
                      <td>✓</td>
                      <td>✓</td>
                      <td>
                        <span className="chip chip-ok">Tiến bộ</span>
                      </td>
                    </tr>
                    <tr>
                      <td>Trần Gia Hân</td>
                      <td>✓</td>
                      <td>P</td>
                      <td>✓</td>
                      <td>✓</td>
                      <td>Nghỉ có phép</td>
                    </tr>
                    <tr>
                      <td>Lê Minh Khôi</td>
                      <td>✓</td>
                      <td>✓</td>
                      <td>✓</td>
                      <td>K</td>
                      <td>
                        <span className="chip chip-warn">Cần chú ý</span>
                      </td>
                    </tr>
                    <tr>
                      <td>Phạm Thuỳ Linh</td>
                      <td>✓</td>
                      <td>✓</td>
                      <td>✓</td>
                      <td>✓</td>
                      <td>
                        <span className="chip chip-ok">Thi đua tốt</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="mini mini-split">
                <span>Nhận xét tuần: 38/41 học sinh đã ghi</span>
                <span className="link-b">Xuất báo cáo</span>
              </div>
            </div>
          </div>
        </div>
      </Panel>

      <Panel id="tkb" active={active}>
        <PanelCopy
          eyebrow="Nhắc lịch tự động mỗi sáng"
          title="Thời khoá biểu & nhắc lịch qua Zalo"
          lede="Nhập thời khoá biểu từ Excel một lần, xem theo ngày / tuần / tháng. Mỗi sáng bot Zalo nhắn đúng các tiết dạy hôm đó — không cần mở phần mềm."
          bullets={[
            "Kết nối một lần bằng mã, ví dụ TKB-X3FHTB",
            "Tin nhắn ghi rõ tiết, giờ, môn, lớp và phòng học",
            "Xuất PDF để dán bàn hoặc file .ics cho lịch điện thoại",
          ]}
          cta="Bật nhắc lịch Zalo →"
        />
        <div>
          <div className="doc">
            <div className="dbar">
              <b>Thời khoá biểu tuần 6</b>
              <span className="pill">Đã bật nhắc lịch</span>
            </div>
            <div className="dbody dbody-t10">
              <div className="tkbzalo">
                <div className="scrollx">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Thứ</th>
                        <th>Tiết 1</th>
                        <th>Tiết 2</th>
                        <th>Tiết 7</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Hai</td>
                        <td>Chào cờ</td>
                        <td>Hoá · 8A1</td>
                        <td>—</td>
                      </tr>
                      <tr>
                        <td>Ba</td>
                        <td>Hoá · 9A3</td>
                        <td>KHTN · 8A2</td>
                        <td>Phụ đạo · 6A2</td>
                      </tr>
                      <tr>
                        <td>Tư</td>
                        <td>—</td>
                        <td>Hoá · 8A1</td>
                        <td>—</td>
                      </tr>
                      <tr>
                        <td>Năm</td>
                        <td>Hoá · 8A1</td>
                        <td>—</td>
                        <td>Phụ đạo · 6A2</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="chat" aria-label="Tin nhắn Zalo nhắc lịch dạy">
                  <div className="stamp">06:00 Hôm nay</div>
                  <div className="bub">
                    <b>📢 Lịch dạy hôm nay — Thứ Năm, 10/09/2026</b>
                    <br />✅ Tiết 1 · 07:00–07:45
                    <br />
                    Hoá · Lớp 8A1 · P.204
                    <br />✅ Tiết 7 · 14:20–15:05
                    <br />
                    Phụ đạo · Lớp 6A2 · P.102
                    <br />———
                    <br />
                    Tổng: 2 tiết
                  </div>
                  <div className="bub me">TKB-X3FHTB</div>
                  <div className="bub">Đã kết nối. Từ giờ thầy cô sẽ nhận lịch dạy hằng ngày tại đây.</div>
                </div>
              </div>
              <div className="mini mini-split">
                <span>Nhập từ Excel · lịch ngày / tuần / tháng</span>
                <span className="link-b">Xuất PDF · ICS</span>
              </div>
            </div>
          </div>
        </div>
      </Panel>
    </>
  );
}

/**
 * Kéo thẻ vừa chọn vào giữa băng trượt.
 *
 * CỐ Ý không dùng `scrollIntoView`: nó cuộn mọi tổ tiên cuộn được, mà
 * `section.sec` để `overflow:hidden` vẫn cuộn được bằng lập trình — bấm thẻ
 * cuối là cả khối nội dung lệch hẳn sang trái. Ở đây chỉ cuộn đúng băng thẻ.
 */
function centerInStrip(tab: HTMLButtonElement) {
  const strip = tab.parentElement;
  if (!strip || strip.scrollWidth <= strip.clientWidth) return;
  const left = tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
  if (typeof strip.scrollTo === "function") strip.scrollTo({ left, behavior: "smooth" });
  else strip.scrollLeft = left;
}

function Panel({ id, active, children }: { id: TabId; active: TabId; children: ReactNode }) {
  return (
    <div className="demo" id={`panel-${id}`} role="tabpanel" aria-labelledby={`tab-${id}`} hidden={active !== id}>
      {children}
    </div>
  );
}

/**
 * Phần chữ của mỗi khung xem trước. Trên điện thoại, mô tả dài gập lại sau nút
 * "Xem chi tiết" để thầy cô thấy ngay khung xem trước; từ 900px trở lên CSS
 * giấu nút và luôn mở phần mô tả.
 */
function PanelCopy({
  eyebrow,
  title,
  lede,
  bullets,
  cta,
}: {
  eyebrow: string;
  title: string;
  lede: string;
  bullets: string[];
  cta: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div>
      <div className="tl">{eyebrow}</div>
      <h3>{title}</h3>
      <button type="button" className="copy-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Thu gọn" : "Xem chi tiết"}
        <span aria-hidden="true">{open ? "▲" : "▼"}</span>
      </button>
      <div className={open ? "copy-body open" : "copy-body"}>
        <p>{lede}</p>
        <ul>
          {bullets.map((bullet) => (
            <li key={bullet}>{bullet}</li>
          ))}
        </ul>
      </div>
      <Link className="btn btn-brand mt-cta-sm" href="/login?mode=sign-up">
        {cta}
      </Link>
    </div>
  );
}

/** Sản phẩm phái sinh gợi ý ngay trong giáo án (slide / đề / phiếu). */
function Derivative({ tone, label }: { tone: "gold" | "jade" | "plum"; label: string }) {
  return (
    <div className="mini">
      <span className={`sq sq-${tone}`} aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          {tone === "gold" ? <rect x="3" y="5" width="18" height="12" rx="2" /> : null}
          {tone === "jade" ? <path d="m5 13 4 4 10-10" /> : null}
          {tone === "plum" ? <path d="M6 3h12v18l-6-3-6 3z" /> : null}
        </svg>
      </span>
      {label}
    </div>
  );
}

function LibCard({ title, subject, tone, owner }: { title: string; subject: string; tone: string; owner: string }) {
  return (
    <div className="libcard">
      <b>{title}</b>
      <div className="row2">
        <span className={tone ? `subj ${tone}` : "subj"}>{subject}</span>
        <span>{owner}</span>
        <span className="use">Dùng mẫu</span>
      </div>
    </div>
  );
}

function Slide({
  title,
  bars,
  motif,
  alt,
}: {
  title: string;
  bars: number[];
  motif?: "crane" | "lotus" | "chim-lac";
  alt?: boolean;
}) {
  return (
    <div className={alt ? "sl alt" : "sl"}>
      <b>{title}</b>
      {bars.map((width, index) => (
        <i key={index} style={{ width: `${width}%` }} />
      ))}
      {motif ? <Motif name={motif} className={motif === "chim-lac" ? "sm sm-wide" : "sm"} /> : null}
    </div>
  );
}
