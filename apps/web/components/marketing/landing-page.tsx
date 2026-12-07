import React, { type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { FACEBOOK_GROUP_URL, ZALO_GROUP_URL } from "../../lib/community-links.js";
import { Motif } from "../ui/culture.js";
import { PublicPauseNotice } from "./public-pause-notice.js";
import { ProductTabs } from "./product-tabs.js";
import { dancingScript, SiteFooter, SiteHeader, SIGN_UP_HREF } from "./site-chrome.js";
import { UnikornBadges } from "./unikorn-badges.js";
import "./landing.css";

/**
 * Trang chủ công khai của 1giaovien.example.
 *
 * Khi tạm dừng công khai, các liên kết vào ứng dụng mở thông báo trên trang chủ.
 * Máy chủ cũng chuyển hướng các đường dẫn cũ tới thông báo.
 *
 * Toàn bộ style nằm trong `landing.css`, mọi selector đã bọc dưới `.lp` nên
 * không rò sang giao diện trong app. Hoạ tiết Đông Sơn dùng lại <Motif> —
 * cùng bộ mask PNG với dashboard, không vẽ lại bộ mới.
 *
 * Header và footer đến từ `site-chrome.tsx` để trang chủ và các trang pháp lý
 * (`/privacy`, `/terms`) luôn dùng chung một bộ điều hướng.
 */

export function LandingPage({ paused = false }: { paused?: boolean }) {
  const content = (
    <>
      <SiteHeader paused={paused} />
      <Hero paused={paused} />
      <CapabilityStrip />
      <AboutSection />
      <div className="wrap">
        <div className="birdband" aria-hidden="true" />
      </div>
      <FeatureSection />
      <StepSection />
      <ExperienceSection />
      <WhySection />
      <CommunitySection />
      {!paused && <CallToActionBand />}
      <SiteFooter paused={paused} />
    </>
  );

  return (
    <div className={`lp ${dancingScript.variable}`}>
      {paused ? <PublicPauseNotice>{content}</PublicPauseNotice> : content}
    </div>
  );
}

function Hero({ paused }: { paused: boolean }) {
  return (
    <section className="hero" id="top">
      <Motif name="drum" className="deco h-drum" />
      <Motif name="crane" className="deco gold h-crane1" />
      <Motif name="crane" className="deco gold h-crane2" />
      <Motif name="crane" className="deco gold h-crane3" />
      <Motif name="chim-lac" className="deco h-lac" />
      <Motif name="lotus" className="deco lotus-pink h-lotus" />
      <Motif name="lotus" className="deco lotus-pink h-lotus2" />

      <div className="wrap inner">
        <div>
          <span className="eyebrow">Trợ lý AI cho thầy cô Việt Nam</span>
          <h1>
            Một nền tảng cho
            <br />
            <span className="gold">mọi việc dạy học</span>
          </h1>
          <p className="lede">
            Tiết kiệm <span className="lede-hl">5–10 giờ mỗi tuần</span> cho việc soạn bài — để dành thời gian cho
            điều quan trọng hơn.
          </p>
          <p className="sub">
            Soạn giáo án, tạo slide, ra đề kiểm tra, làm phiếu học tập, sổ chủ nhiệm và sắp xếp lịch công việc —
            trong cùng một chỗ.
          </p>
          <div className="cta">
            {!paused && (
              <Link className="btn btn-gold btn-lg" href={SIGN_UP_HREF}>
                Soạn giáo án bằng AI →
              </Link>
            )}
            <a className={`btn btn-lg ${paused ? "btn-gold" : "btn-onblue"}`} href="#trai-nghiem">
              ▶ Các chức năng
            </a>
          </div>
          <UnikornBadges />
        </div>

        <div className="stage">
          <div className="books" aria-hidden="true">
            <div className="book b1">GIÁO ÁN</div>
            <div className="book b2">BÀI GIẢNG</div>
            <div className="book b3">HỌC LIỆU</div>
          </div>
          <div className="scroll" aria-hidden="true">
            <span className="script">
              Tri thức
              <br />
              kiến tạo ngày mai
            </span>
            <Motif name="crane" className="gold mini-motif" />
          </div>

          <div className="shot">
            <div className="bar" aria-hidden="true">
              <i className="dot" />
              <i className="dot" />
              <i className="dot" />
            </div>
            <Image
              src="/login-illustration-wide.png"
              width={2000}
              height={1065}
              sizes="(max-width: 980px) 100vw, 600px"
              priority
              alt="Màn hình Tổng quan của 1giaovien: lời chào thầy cô, thẻ số liệu, ô tạo giáo án nhanh và trợ lý gợi ý bên phải"
            />
          </div>
        </div>
      </div>
    </section>
  );
}

function CapabilityStrip() {
  return (
    <div className="strip">
      <div className="wrap">
        <div className="grid">
          <div className="cap">
            <Ic name="doc" tone="brand" />
            <span>
              <b>Soạn giáo án bằng AI</b>
              <small>Đủ 4 hoạt động, đúng mẫu 5512</small>
            </span>
          </div>
          <div className="cap">
            <Ic name="slides" tone="gold" />
            <span>
              <b>Tạo slide bài giảng</b>
              <small>10 bố cục, 4 bộ màu thuần Việt</small>
            </span>
          </div>
          <div className="cap">
            <Ic name="quiz" tone="jade" />
            <span>
              <b>Đề &amp; phiếu học tập</b>
              <small>Ma trận theo 4 mức độ nhận thức</small>
            </span>
          </div>
          <div className="cap">
            <Ic name="folder" tone="plum" />
            <span>
              <b>Lớp học &amp; học liệu</b>
              <small>Sổ chủ nhiệm, TKB, kho dùng chung</small>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function AboutSection() {
  return (
    <section className="sec">
      <Motif name="lotus" className="amb amb-lotus-about" />
      <Motif name="crane" className="amb gold amb-crane-about" />
      <div className="wrap about">
        <div>
          <h2>
            <span className="k">1giaovien</span> lo được những gì cho thầy cô?
          </h2>
          <p>
            Không dừng ở soạn bài. AI dựng cả bộ hồ sơ bài dạy — giáo án, slide, phiếu học tập, đề kiểm tra — rồi lo
            tiếp lịch dạy cả tuần và lớp chủ nhiệm, trong cùng một tài khoản.
          </p>
          <p>
            Giáo án tích hợp trí tuệ nhân tạo AI theo QĐ 3439/BGD&amp;ĐT, năng lực số theo Thông tư 02/2025 và tích
            hợp liên môn — vẫn giữ nguyên thuật ngữ trong bộ sách trường đang dùng và luôn sửa được bằng tay trước khi
            tải về.
          </p>
          <a className="btn btn-brand mt-cta" href="#trai-nghiem">
            Xem các chức năng →
          </a>
        </div>
        <div className="benefits">
          <Benefit icon="doc" tone="brand" title="Soạn giáo án bằng AI">
            Chọn lớp, môn, bài — có giáo án đủ mục tiêu và 4 hoạt động trong vài phút, kèm slide trình chiếu.
          </Benefit>
          <Benefit icon="quiz" tone="jade" title="Tạo đề kiểm tra">
            Đề 15 phút, giữa kỳ, cuối kỳ kèm ma trận và đáp án; trộn được nhiều mã đề.
          </Benefit>
          <Benefit icon="calendar" tone="gold" title="Thời khoá biểu & nhắc Zalo">
            Xếp lịch dạy cả tuần, sáng nào Zalo cũng nhắn đúng tiết dạy hôm đó.
          </Benefit>
          <Benefit icon="book" tone="plum" title="Sổ chủ nhiệm">
            Điểm danh, điểm số, rèn luyện, thi đua, phụ huynh — cả lớp gói trong một sổ.
          </Benefit>
        </div>
      </div>
    </section>
  );
}

function Benefit({
  icon,
  tone,
  title,
  children,
}: {
  icon: IconName;
  tone: Tone;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="ben">
      <Ic name={icon} tone={tone} />
      <span>
        <b>{title}</b>
        <small>{children}</small>
      </span>
    </div>
  );
}

const FEATURES: Array<{
  icon: IconName;
  tone: Tone;
  motif: "drum" | "lotus" | "crane" | "chim-lac";
  title: string;
  body: string;
  meta: string;
}> = [
  {
    icon: "doc",
    tone: "brand",
    motif: "drum",
    title: "Tạo giáo án bằng AI",
    body: "Chọn cấp học, môn, lớp, tên bài và thời lượng — có ngay kế hoạch bài dạy đủ mục tiêu và 4 hoạt động.",
    meta: "Xuất .docx theo mẫu 5512",
  },
  {
    icon: "folder",
    tone: "brand-deep",
    motif: "crane",
    title: "Kho giáo án",
    body: "Mọi giáo án đã tạo nằm gọn một chỗ, mở lại sửa tiếp, nhân bản cho lớp khác hoặc dùng lại năm sau.",
    meta: "Lọc theo môn · lớp · trạng thái",
  },
  {
    icon: "users",
    tone: "rose",
    motif: "lotus",
    title: "Thư viện chia sẻ",
    body: "Giáo án, slide và phiếu do thầy cô khác chia sẻ — bấm “Dùng mẫu” là có bản của riêng mình để sửa.",
    meta: "Chia sẻ ngược lại cho tổ chuyên môn",
  },
  {
    icon: "slides",
    tone: "gold",
    motif: "crane",
    title: "Slide bài giảng",
    body: "Bộ slide dựng thẳng từ giáo án, có hoạ tiết và ảnh minh hoạ, trình chiếu ngay trên lớp.",
    meta: "Xuất .pptx · trình chiếu bằng phím ← →",
  },
  {
    icon: "quiz",
    tone: "jade",
    motif: "drum",
    title: "Đề kiểm tra",
    body: "Đề 15 phút, giữa kỳ, cuối kỳ kèm ma trận và đáp án; trộn được nhiều mã đề.",
    meta: "Trắc nghiệm · tự luận · 4 mức độ",
  },
  {
    icon: "worksheet",
    tone: "plum",
    motif: "chim-lac",
    title: "Phiếu học tập",
    body: "Phiếu bài tập, phiếu nhóm, trò chơi khởi động — in A4 là dùng được, kèm bản có đáp án cho giáo viên.",
    meta: "Bản học sinh · bản giáo viên",
  },
  {
    icon: "book",
    tone: "gold",
    motif: "lotus",
    title: "Sổ chủ nhiệm",
    body: "Học sinh, điểm danh, điểm số, rèn luyện, thi đua, sơ đồ chỗ ngồi, sinh hoạt lớp, phụ huynh, báo cáo và trò chơi.",
    meta: "13 mục trong một lớp chủ nhiệm",
  },
  {
    icon: "calendar",
    tone: "brand",
    motif: "crane",
    title: "Thời khoá biểu & nhắc lịch Zalo",
    body: "Lịch ngày / tuần / tháng, nhập từ Excel, xuất PDF và ICS — sáng nào Zalo cũng nhắc đúng tiết dạy hôm đó.",
    meta: "Nhắc tự động hằng ngày",
  },
];

function FeatureSection() {
  return (
    <section className="sec sec-tint" id="tinh-nang">
      <Motif name="drum" className="amb amb-drum-feats" />
      <Motif name="lotus" className="amb amb-lotus-feats" />
      <div className="wrap">
        <SectionHead
          title="Tám mảng việc, một tài khoản"
          lede="Đúng những gì đang có trong phần mềm — mỗi phần đều xuất được file để in, trình chiếu hoặc nộp tổ chuyên môn."
        />
        <div className="feats">
          {FEATURES.map((feature) => (
            <article className="feat" key={feature.title}>
              <Motif name={feature.motif} className={feature.motif === "chim-lac" ? "fm fm-wide" : "fm"} />
              <Ic name={feature.icon} tone={feature.tone} />
              <h3>{feature.title}</h3>
              <p>{feature.body}</p>
              <div className="meta">{feature.meta}</div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const STEPS = [
  { title: "Chọn lớp, môn, bài", body: "Chọn theo bộ sách của trường hoặc gõ thẳng yêu cầu của thầy cô." },
  { title: "AI dựng nội dung", body: "Nội dung bám yêu cầu cần đạt, giữ đúng thuật ngữ trong sách." },
  { title: "Sửa và xem trước", body: "Sửa từng hoạt động, thêm bớt slide, đổi câu hỏi ngay trên trình duyệt." },
  { title: "Tải về hoặc chia sẻ", body: "Xuất .docx, .pptx, PDF; lưu vào kho hoặc gửi cho tổ chuyên môn." },
];

function StepSection() {
  return (
    <section className="sec" id="cach-hoat-dong">
      <Motif name="chim-lac" className="amb gold amb-lac-left" />
      <Motif name="chim-lac" className="amb gold amb-lac-right" />
      <div className="wrap">
        <SectionHead
          title="Bốn bước, từ ý đến file"
          lede="Trình tự này giữ nguyên cho giáo án, slide, đề hay phiếu học tập."
        />
        <div className="steps">
          {STEPS.map((step, index) => (
            <div className="step" key={step.title}>
              <span className="n">{index + 1}</span>
              <h4>{step.title}</h4>
              <p>{step.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function ExperienceSection() {
  return (
    <section className="sec sec-tint" id="trai-nghiem">
      <Motif name="drum" className="amb amb-drum-demo" />
      <div className="wrap">
        <SectionHead
          title="Thử xem sản phẩm trông thế nào"
          lede="Bảy mảng đang chạy trong phần mềm — bấm từng thẻ để xem thứ thầy cô sẽ nhận được."
        />
        <ProductTabs />
        <div className="calli">
          <Calligraphy motif="crane" caption="lan toả tri thức Việt">
            Công nghệ đồng hành
            <br />
            cùng thầy cô
          </Calligraphy>
          <Calligraphy motif="lotus" caption="mỗi tiết dạy nhẹ nhàng hơn">
            Vì những người
            <br />
            gieo tri thức
          </Calligraphy>
          <Calligraphy motif="drum" caption="thắp sáng tương lai">
            Mỗi thầy cô
            <br />
            là một ngọn đèn
          </Calligraphy>
        </div>
      </div>
    </section>
  );
}

function Calligraphy({
  motif,
  caption,
  children,
}: {
  motif: "crane" | "lotus" | "drum";
  caption: string;
  children: ReactNode;
}) {
  return (
    <div className="cal">
      <span className="script">{children}</span>
      <small>{caption}</small>
      <Motif name={motif} className="cm" />
    </div>
  );
}

const LEGAL_BADGES = ["QĐ 3439/BGD&ĐT", "Thông tư 02/2025", "Năng lực số", "Tích hợp liên môn"];

/** Năm lý do còn lại, xếp quanh ô lớn: ô `wide` chiếm hai cột trong lưới bento. */
const REASONS: Array<{
  icon: IconName;
  tone: Tone;
  motif: "drum" | "lotus" | "crane" | "chim-lac";
  title: string;
  body: string;
  wide?: boolean;
  gold?: boolean;
}> = [
  {
    icon: "quiz",
    tone: "jade",
    motif: "drum",
    title: "Đề kiểm tra có ma trận",
    body: "Đề 15 phút, giữa kỳ, cuối kỳ kèm bảng đặc tả, đáp án và nhiều mã đề — nộp tổ chuyên môn là vừa.",
  },
  {
    icon: "slides",
    tone: "brand",
    motif: "crane",
    title: "Slide trong vài phút",
    body: "Dựng thẳng từ giáo án, bố cục và hoạ tiết thuần Việt, trình chiếu ngay hoặc tải .pptx.",
  },
  {
    icon: "calendar",
    tone: "gold",
    motif: "chim-lac",
    title: "Thời khoá biểu tự nhắc qua Zalo",
    body: "Xếp lịch dạy cả tuần, nhập từ Excel, xuất PDF và ICS. Mỗi sáng bot Zalo nhắn đúng tiết, đúng lớp, đúng phòng — không cần mở phần mềm.",
    wide: true,
    gold: true,
  },
  {
    icon: "users",
    tone: "rose",
    motif: "lotus",
    title: "Thư viện chia sẻ đa dạng",
    body: "Giáo án, slide, phiếu học tập và tiện ích dạy học do đồng nghiệp chia sẻ — bấm “Dùng mẫu” là có bản riêng để sửa.",
    wide: true,
  },
  {
    icon: "book",
    tone: "plum",
    motif: "drum",
    title: "Sổ chủ nhiệm, cả năm học một chỗ",
    body: "Điểm danh, điểm số, rèn luyện, thi đua, phụ huynh, báo cáo — hết chạy qua lại giữa Word, Excel và sổ giấy.",
    wide: true,
  },
];

function WhySection() {
  return (
    <section className="sec" id="vi-sao">
      <Motif name="lotus" className="amb amb-lotus-why" />
      <div className="wrap">
        <SectionHead
          title="Vì sao thầy cô chọn 1giaovien"
          lede="Không chỉ giáo án AI đúng khung của Bộ — cả những việc quanh tiết dạy cũng nằm trong một tài khoản."
        />
        <div className="bento">
          <div className="bt bt-lead">
            <div className="kicker">Điểm khác biệt</div>
            <h3>Giáo án AI đúng khung mới của Bộ</h3>
            <p>
              Bài dạy tích hợp trí tuệ nhân tạo theo QĐ 3439/BGD&amp;ĐT, khung năng lực số theo Thông tư 02/2025 và
              tích hợp liên môn — neo đúng bộ sách trường đang dùng, không phải bản dịch từ nước ngoài.
            </p>
            <div className="badges">
              {LEGAL_BADGES.map((badge) => (
                <span className="badge" key={badge}>
                  {badge}
                </span>
              ))}
            </div>
            <Motif name="drum" className="bm gold" />
          </div>
          {REASONS.map((reason) => (
            <div
              className={`bt${reason.wide ? " bt-wide" : ""}${reason.gold ? " bt-gold" : ""}`}
              key={reason.title}
            >
              <Ic name={reason.icon} tone={reason.tone} />
              <h3>{reason.title}</h3>
              <p>{reason.body}</p>
              <Motif name={reason.motif} className="bm" />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function CommunitySection() {
  return (
    <section className="sec" id="cong-dong">
      <Motif name="chim-lac" className="amb gold amb-lac-comm" />
      <div className="wrap">
        <SectionHead
          title="Tham gia cộng đồng thầy cô"
          lede="Hỏi đáp, xin mẫu giáo án, chia sẻ mẹo dạy học và nhận thông báo tính năng mới sớm nhất."
        />
        <div className="comm">
          <a className="ccard" href={ZALO_GROUP_URL} target="_blank" rel="noopener noreferrer">
            <span className="logo zalo" aria-hidden="true">
              Zalo
            </span>
            <span className="cb">
              <b>Cộng đồng 1giaovien</b>
              <small>Nhóm Zalo hỗ trợ nhanh: hỏi gì đáp nấy trong ngày, có cả đội ngũ phát triển.</small>
            </span>
            <span className="btn btn-brand go">Vào nhóm Zalo →</span>
            <Motif name="crane" className="cm2" />
          </a>
          <a className="ccard" href={FACEBOOK_GROUP_URL} target="_blank" rel="noopener noreferrer">
            <span className="logo fb" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M13.5 21v-8h2.7l.4-3.1h-3.1V7.9c0-.9.25-1.5 1.55-1.5h1.65V3.6c-.29-.04-1.27-.12-2.41-.12-2.39 0-4.03 1.46-4.03 4.14V9.9H7.5V13h2.76v8z" />
              </svg>
            </span>
            <span className="cb">
              <b>Giáo viên 5.0</b>
              <small>Nhóm Facebook của thầy cô: chia sẻ giáo án, học liệu và kinh nghiệm ứng dụng AI.</small>
            </span>
            <span className="btn btn-brand go">Vào nhóm Facebook →</span>
            <Motif name="lotus" className="cm2" />
          </a>
        </div>
      </div>
    </section>
  );
}

function CallToActionBand() {
  return (
    <section className="band" id="dang-ky">
      <Motif name="lotus" className="deco lotus-pink band-lotus" />
      <Motif name="crane" className="deco gold band-crane" />
      <Motif name="chim-lac" className="deco band-lac" />
      <div className="seal script" aria-hidden="true">
        Mỗi thầy cô
        <br />
        là một ngọn đèn
        <br />
        thắp sáng tương lai
      </div>
      <div className="wrap inner">
        <h2>Bắt đầu từ bài dạy ngày mai</h2>
        <p>Tạo tài khoản, chọn lớp và môn, có ngay giáo án đầu tiên trong hôm nay.</p>
        <div className="cta">
          <Link className="btn btn-gold btn-lg" href={SIGN_UP_HREF}>
            Dùng thử miễn phí →
          </Link>
          <Link className="btn btn-onblue btn-lg" href="/login">
            Đăng nhập
          </Link>
          <a className="btn btn-onblue btn-lg" href={ZALO_GROUP_URL} target="_blank" rel="noopener noreferrer">
            Cộng đồng Zalo
          </a>
          <a className="btn btn-onblue btn-lg" href={FACEBOOK_GROUP_URL} target="_blank" rel="noopener noreferrer">
            Nhóm Facebook
          </a>
        </div>
      </div>
    </section>
  );
}

function SectionHead({ title, lede }: { title: string; lede?: string }) {
  return (
    <div className="head">
      <div className="flourish" aria-hidden="true">
        <i />
        <Motif name="drum" className="gold m" />
        <i />
      </div>
      <h2>{title}</h2>
      {lede ? <p>{lede}</p> : null}
    </div>
  );
}

/* ---------- bộ icon dùng chung cho các thẻ ---------- */

type Tone = "brand" | "brand-deep" | "gold" | "jade" | "plum" | "rose";
type IconName =
  | "doc"
  | "slides"
  | "quiz"
  | "worksheet"
  | "folder"
  | "users"
  | "book"
  | "calendar"
  | "clock"
  | "plus"
  | "cap"
  | "devices"
  | "star"
  | "grid";

const ICON_PATHS: Record<IconName, ReactNode> = {
  doc: (
    <>
      <path d="M5 4h11l3 3v13H5z" />
      <path d="M8 10h8M8 14h6" />
    </>
  ),
  slides: (
    <>
      <rect x="3" y="5" width="18" height="12" rx="2" />
      <path d="M9 21h6" />
    </>
  ),
  quiz: (
    <>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="m9 13 2 2 4-4" />
    </>
  ),
  worksheet: <path d="M6 3h12v18l-6-3-6 3z" />,
  folder: <path d="M4 19V5h6l2 2h8v12z" />,
  users: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M2.8 19.5a6.2 6.2 0 0 1 12.4 0" />
      <path d="M16.2 5.6a3.2 3.2 0 0 1 0 5.6" />
      <path d="M17.4 13.9a6.2 6.2 0 0 1 3.8 5.6" />
    </>
  ),
  book: (
    <>
      <path d="M4 6h16v14H4z" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l3 2" />
    </>
  ),
  plus: <path d="M4 12h16M12 4v16" />,
  cap: (
    <>
      <path d="M3 9 12 4l9 5-9 5z" />
      <path d="M7 12v4c0 1 2 2 5 2s5-1 5-2v-4" />
    </>
  ),
  devices: (
    <>
      <rect x="3" y="4" width="13" height="16" rx="2" />
      <path d="M16 9h5v11h-5" />
    </>
  ),
  star: <path d="m12 3 2.6 5.6L21 9.4l-4.5 4.3 1.1 6.3L12 17l-5.6 3 1.1-6.3L3 9.4l6.4-.8z" />,
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" />
      <rect x="14" y="3" width="7" height="7" />
      <rect x="3" y="14" width="7" height="7" />
      <rect x="14" y="14" width="7" height="7" />
    </>
  ),
};

function Ic({ name, tone }: { name: IconName; tone: Tone }) {
  return (
    <span className={`ic-box ic-${tone}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        {ICON_PATHS[name]}
      </svg>
    </span>
  );
}
