import React from "react";
import Link from "next/link";
import { LegalCite, LegalPage, type LegalSection } from "./legal-page.js";
import { SUPPORT_EMAIL } from "./site-chrome.js";

/**
 * Điều khoản sử dụng dịch vụ 1giaovien.example.
 *
 * Trang đăng nhập đã trỏ tới `/terms` từ trước, nên đường dẫn này phải giữ
 * nguyên. Nội dung bám sát sản phẩm đang chạy: gói trả phí theo hạn mức, nội
 * dung do AI sinh ra cần giáo viên kiểm duyệt, và ranh giới bản quyền với sách
 * giáo khoa.
 */

const EFFECTIVE_DATE = "01/01/2026";
const UPDATED_DATE = "21/09/2026";
const VERSION = "1.0";

function MailTo() {
  return <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>;
}

const SECTIONS: LegalSection[] = [
  {
    id: "chap-thuan",
    title: "Chấp thuận điều khoản",
    body: (
      <>
        <p>
          Điều khoản này là thoả thuận giữa bạn và 1giaovien về việc sử dụng website 1giaovien.example cùng các dịch vụ
          trên đó. Khi tạo tài khoản hoặc sử dụng dịch vụ, bạn xác nhận đã đọc, hiểu và đồng ý với các điều khoản này.
        </p>
        <p>
          <Link href="/privacy">Chính sách quyền riêng tư và bảo vệ dữ liệu cá nhân</Link> là một phần không tách rời
          của thoả thuận này.
        </p>
        <p>Nếu bạn không đồng ý với bất kỳ nội dung nào, vui lòng không sử dụng dịch vụ.</p>
        <LegalCite
          items={[
            "Điều 385 và Điều 405 Bộ luật Dân sự 2015 — hợp đồng và điều kiện giao dịch chung.",
            "Điều 8 Luật Giao dịch điện tử 2023 — giá trị pháp lý của thông điệp dữ liệu.",
          ]}
        />
      </>
    ),
  },
  {
    id: "tai-khoan",
    title: "Tài khoản và điều kiện sử dụng",
    body: (
      <>
        <ul>
          <li>
            Dịch vụ dành cho giáo viên, cán bộ quản lý giáo dục và người trưởng thành có nhu cầu soạn thảo học liệu. Bạn
            phải từ đủ 18 tuổi để tự tạo tài khoản.
          </li>
          <li>
            Thông tin bạn khai khi đăng ký phải chính xác. Bạn chịu trách nhiệm bảo mật mật khẩu và mọi hoạt động diễn
            ra dưới tài khoản của mình.
          </li>
          <li>
            Mỗi tài khoản dành cho một người dùng. Việc chia sẻ tài khoản cho nhiều người dùng chung không được phép
            trên các gói cá nhân.
          </li>
          <li>Hãy báo ngay cho chúng tôi tại <MailTo /> nếu bạn nghi ngờ tài khoản bị truy cập trái phép.</li>
        </ul>
      </>
    ),
  },
  {
    id: "su-dung-hop-phap",
    title: "Sử dụng hợp pháp",
    body: (
      <>
        <p>Khi dùng 1giaovien, bạn cam kết không:</p>
        <ul>
          <li>Sử dụng dịch vụ vào mục đích vi phạm pháp luật Việt Nam hoặc xâm phạm quyền của người khác.</li>
          <li>
            Tải lên, tạo hoặc phát tán nội dung vi phạm pháp luật, xúc phạm danh dự, nhân phẩm của học sinh, đồng
            nghiệp hay bất kỳ ai.
          </li>
          <li>
            Nhập vào hệ thống dữ liệu cá nhân của người khác khi không có căn cứ hợp pháp để thu thập và sử dụng dữ liệu
            đó.
          </li>
          <li>Tấn công, dò quét, khai thác lỗ hổng, hay cố truy cập dữ liệu của tài khoản khác.</li>
          <li>Tự động hoá việc khai thác dịch vụ ở quy mô bất thường nhằm vượt hạn mức hoặc bán lại dịch vụ.</li>
          <li>Sao chép, dịch ngược hoặc khai thác mã nguồn, giao diện của nền tảng để tạo sản phẩm cạnh tranh.</li>
        </ul>
        <p>
          Chúng tôi có quyền tạm khoá hoặc chấm dứt tài khoản vi phạm, và phối hợp với cơ quan chức năng khi hành vi vi
          phạm có dấu hiệu tội phạm.
        </p>
        <LegalCite
          items={[
            "Điều 7 Luật Bảo vệ dữ liệu cá nhân 2025 — các hành vi bị nghiêm cấm liên quan đến dữ liệu cá nhân.",
            "Điều 8 Luật An ninh mạng 2018 — các hành vi bị nghiêm cấm về an ninh mạng.",
            "Điều 8 Luật Công nghệ thông tin 2006 — hành vi bị nghiêm cấm trong ứng dụng công nghệ thông tin.",
          ]}
        />
      </>
    ),
  },
  {
    id: "noi-dung-ai",
    title: "Nội dung do AI tạo ra",
    body: (
      <>
        <p>
          1giaovien dùng mô hình ngôn ngữ lớn để tạo bản nháp giáo án, slide, đề kiểm tra, phiếu học tập và gợi ý nhận
          xét. Có vài điều bạn cần biết rõ:
        </p>
        <ul>
          <li>
            <strong>Kết quả AI là bản nháp, không phải sản phẩm cuối.</strong> Mô hình có thể sai kiến thức, sai số
            liệu, hoặc diễn đạt chưa phù hợp với lớp của bạn.
          </li>
          <li>
            <strong>Bạn là người chịu trách nhiệm chuyên môn cuối cùng.</strong> Trước khi đưa vào giảng dạy, kiểm tra
            hay gửi cho phụ huynh, thầy cô phải đọc lại và chỉnh sửa. Chúng tôi không chịu trách nhiệm về hậu quả
            chuyên môn của nội dung được dùng mà chưa qua kiểm duyệt.
          </li>
          <li>
            <strong>AI không tự ý hành động.</strong> Hệ thống không tự lưu điểm, không tự xếp loại học sinh và không tự
            gửi tin nhắn cho phụ huynh — mọi thao tác đó đều do bạn xác nhận.
          </li>
          <li>
            <strong>Kết quả không độc nhất.</strong> Với yêu cầu tương tự, hệ thống có thể tạo ra nội dung tương tự cho
            người dùng khác.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "so-huu-tri-tue",
    title: "Quyền sở hữu trí tuệ",
    body: (
      <>
        <h3>Nội dung của bạn</h3>
        <p>
          Giáo án, slide, đề kiểm tra và tài liệu bạn tạo hoặc tải lên vẫn thuộc về bạn. Bạn cấp cho chúng tôi quyền
          lưu trữ, sao lưu, hiển thị và xử lý kỹ thuật những nội dung đó trong phạm vi cần thiết để vận hành dịch vụ
          cho chính bạn — không hơn. Chúng tôi không dùng nội dung của bạn để huấn luyện mô hình AI và không công bố
          nội dung đó cho bên thứ ba.
        </p>
        <h3>Nền tảng của chúng tôi</h3>
        <p>
          Mã nguồn, giao diện, thương hiệu, bộ hoạ tiết và tài liệu của 1giaovien thuộc quyền sở hữu của chúng tôi.
          Việc sử dụng dịch vụ không chuyển giao cho bạn bất kỳ quyền sở hữu trí tuệ nào đối với nền tảng.
        </p>
        <h3>Học liệu và sách giáo khoa</h3>
        <p>
          Tính năng bám sát sách giáo khoa chỉ trích dẫn ở mức cần thiết để đối chiếu yêu cầu cần đạt và hỗ trợ soạn
          bài, có ghi nguồn. Đây không phải là bản sao sách giáo khoa và không thay thế sách. Quyền tác giả đối với sách
          giáo khoa thuộc về các nhà xuất bản tương ứng. Bạn không được dùng dịch vụ để tái tạo, phát hành lại toàn bộ
          hoặc phần đáng kể của sách giáo khoa.
        </p>
        <LegalCite
          items={[
            "Điều 25 Luật Sở hữu trí tuệ 2005 (sửa đổi, bổ sung 2009, 2019, 2022) — các trường hợp sử dụng tác phẩm đã công bố không phải xin phép.",
            "Điều 28 Luật Sở hữu trí tuệ — hành vi xâm phạm quyền tác giả.",
          ]}
        />
      </>
    ),
  },
  {
    id: "goi-dich-vu",
    title: "Gói dịch vụ, thanh toán và hoàn tiền",
    body: (
      <>
        <ul>
          <li>
            1giaovien cung cấp gói dùng thử miễn phí và các gói trả phí theo chu kỳ tháng hoặc năm. Mỗi gói đi kèm hạn
            mức sử dụng cho từng loại tính năng, được nêu rõ tại trang <Link href="/pricing">Bảng giá</Link>.
          </li>
          <li>
            Giá dịch vụ và hạn mức tại thời điểm bạn thanh toán là giá và hạn mức áp dụng cho chu kỳ đó. Khi thay đổi
            giá, chúng tôi thông báo trước và không áp dụng hồi tố cho chu kỳ bạn đã trả tiền.
          </li>
          <li>
            Hạn mức tạo nội dung bằng AI chỉ bị trừ khi hệ thống tạo ra kết quả thành công. Nếu lượt tạo thất bại do lỗi
            hệ thống hoặc lỗi nhà cung cấp mô hình, hạn mức được hoàn lại tự động.
          </li>
          <li>
            Bạn có thể huỷ gia hạn bất cứ lúc nào; dịch vụ tiếp tục chạy đến hết chu kỳ đã thanh toán. Chúng tôi không
            hoàn tiền cho phần thời gian còn lại của chu kỳ, trừ trường hợp lỗi thuộc về chúng tôi khiến dịch vụ không
            sử dụng được.
          </li>
          <li>
            Thanh toán được xử lý qua cổng trung gian. Chúng tôi không lưu số thẻ của bạn. Nếu phát sinh sai sót giao
            dịch, hãy liên hệ <MailTo /> kèm mã đơn hàng.
          </li>
        </ul>
        <LegalCite
          items={[
            "Điều 16 Luật Bảo vệ quyền lợi người tiêu dùng 2023 — trách nhiệm cung cấp thông tin chính xác, đầy đủ về sản phẩm, dịch vụ.",
            "Điều 25 Luật Bảo vệ quyền lợi người tiêu dùng 2023 — điều kiện giao dịch chung.",
            "Nghị định 52/2013/NĐ-CP (sửa đổi bởi Nghị định 85/2021/NĐ-CP) — về thương mại điện tử.",
          ]}
        />
      </>
    ),
  },
  {
    id: "du-lieu-hoc-sinh",
    title: "Trách nhiệm khi nhập dữ liệu học sinh",
    body: (
      <>
        <p>
          Khi bạn dùng tính năng Sổ chủ nhiệm và nhập dữ liệu của học sinh, phụ huynh vào hệ thống, bạn là bên quyết
          định việc thu thập đó. Vì vậy bạn cam kết:
        </p>
        <ul>
          <li>
            Chỉ nhập dữ liệu mà bạn có căn cứ hợp pháp để thu thập và sử dụng — thường là nhiệm vụ quản lý giáo dục được
            nhà trường giao, hoặc sự đồng ý của phụ huynh.
          </li>
          <li>Chỉ nhập những trường thật sự cần cho công tác chủ nhiệm, không thu thập dư thừa.</li>
          <li>
            Không dùng dữ liệu học sinh, phụ huynh lấy từ hệ thống vào mục đích ngoài công tác giáo dục — đặc biệt là
            không cung cấp cho bên thứ ba để tiếp thị.
          </li>
          <li>Xoá dữ liệu khi không còn cần thiết, hoặc khi phụ huynh rút lại sự đồng ý.</li>
        </ul>
        <p>
          Về phần mình, 1giaovien xử lý dữ liệu đó theo đúng thao tác của bạn và theo{" "}
          <Link href="/privacy">Chính sách quyền riêng tư</Link>, không dùng cho mục đích riêng.
        </p>
        <LegalCite
          items={[
            "Điều 24 Luật Bảo vệ dữ liệu cá nhân 2025 — bảo vệ dữ liệu cá nhân của trẻ em.",
            "Điều 37 Luật Bảo vệ dữ liệu cá nhân 2025 — trách nhiệm của bên kiểm soát và bên xử lý dữ liệu cá nhân.",
            "Điều 21 Luật Trẻ em 2016 — quyền bí mật đời sống riêng tư của trẻ em.",
          ]}
        />
      </>
    ),
  },
  {
    id: "gioi-han-trach-nhiem",
    title: "Giới hạn trách nhiệm và tính sẵn sàng của dịch vụ",
    body: (
      <>
        <ul>
          <li>
            Chúng tôi nỗ lực duy trì dịch vụ hoạt động liên tục nhưng không cam kết không bao giờ gián đoạn. Bảo trì,
            sự cố hạ tầng hoặc sự cố của nhà cung cấp bên thứ ba có thể làm dịch vụ tạm ngừng.
          </li>
          <li>
            Chúng tôi không chịu trách nhiệm về thiệt hại phát sinh từ việc bạn sử dụng nội dung do AI tạo ra mà chưa
            kiểm duyệt, hoặc từ việc bạn nhập dữ liệu không có căn cứ hợp pháp.
          </li>
          <li>
            Bạn nên tự lưu bản sao những nội dung quan trọng. Hệ thống có cơ chế sao lưu nhưng đó không thay thế bản lưu
            của bạn.
          </li>
          <li>
            Trong mọi trường hợp, trách nhiệm bồi thường của chúng tôi không vượt quá số tiền bạn đã thanh toán cho dịch
            vụ trong 12 tháng liền trước thời điểm phát sinh sự việc, trừ trường hợp pháp luật quy định khác.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "cham-dut",
    title: "Tạm ngừng và chấm dứt",
    body: (
      <>
        <ul>
          <li>Bạn có thể ngừng sử dụng và yêu cầu xoá tài khoản bất cứ lúc nào bằng cách viết tới <MailTo />.</li>
          <li>
            Chúng tôi có thể tạm ngừng hoặc chấm dứt tài khoản nếu bạn vi phạm nghiêm trọng điều khoản này, đặc biệt là
            các hành vi nêu tại mục <a href="#su-dung-hop-phap">Sử dụng hợp pháp</a>.
          </li>
          <li>
            Trừ trường hợp khẩn cấp hoặc theo yêu cầu của cơ quan có thẩm quyền, chúng tôi sẽ thông báo và cho bạn cơ
            hội khắc phục trước khi chấm dứt.
          </li>
          <li>
            Sau khi tài khoản chấm dứt, dữ liệu của bạn được xử lý theo mục thời hạn lưu trữ trong{" "}
            <Link href="/privacy#bao-mat">Chính sách quyền riêng tư</Link>.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "luat-ap-dung",
    title: "Luật áp dụng và giải quyết tranh chấp",
    body: (
      <>
        <p>
          Điều khoản này được điều chỉnh bởi pháp luật Việt Nam. Khi có tranh chấp, hai bên ưu tiên thương lượng, hoà
          giải thiện chí. Bạn có thể gửi khiếu nại tới <MailTo />; chúng tôi phản hồi trong vòng 72 giờ.
        </p>
        <p>
          Nếu thương lượng không thành, tranh chấp được giải quyết tại Toà án có thẩm quyền theo quy định của pháp luật
          tố tụng dân sự Việt Nam.
        </p>
        <LegalCite
          items={[
            "Điều 70 Luật Bảo vệ quyền lợi người tiêu dùng 2023 — phương thức giải quyết tranh chấp giữa người tiêu dùng và tổ chức, cá nhân kinh doanh.",
            "Bộ luật Tố tụng dân sự 2015 — thẩm quyền giải quyết của Toà án.",
          ]}
        />
      </>
    ),
  },
  {
    id: "lien-he-terms",
    title: "Liên hệ",
    body: (
      <>
        <p>
          Mọi câu hỏi về điều khoản, khiếu nại hay yêu cầu hỗ trợ xin gửi tới <MailTo /> (Thứ 2 – Thứ 6, 8:00 – 17:00).
        </p>
        <p>
          Với các yêu cầu liên quan đến dữ liệu cá nhân — truy cập, chỉnh sửa, xoá, rút lại sự đồng ý — xem hướng dẫn
          tại <Link href="/privacy#quyen-cua-ban">Quyền của bạn và cách thực hiện</Link>.
        </p>
      </>
    ),
  },
];

export function TermsPage() {
  return (
    <LegalPage
      title="Điều khoản sử dụng"
      lede="Thoả thuận giữa bạn và 1giaovien khi sử dụng nền tảng: quyền của bạn với nội dung mình tạo ra, trách nhiệm khi nhập dữ liệu học sinh, và giới hạn của nội dung do AI sinh ra."
      effectiveDate={EFFECTIVE_DATE}
      updatedDate={UPDATED_DATE}
      version={VERSION}
      sections={SECTIONS}
    />
  );
}

export default TermsPage;
