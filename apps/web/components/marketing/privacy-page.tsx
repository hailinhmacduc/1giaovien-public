import React from "react";
import Link from "next/link";
import { LegalCite, LegalPage, LegalPledge, LegalTable, type LegalSection } from "./legal-page.js";
import { SUPPORT_EMAIL } from "./site-chrome.js";

/**
 * Chính sách quyền riêng tư & bảo vệ dữ liệu cá nhân của 1giaovien.example.
 *
 * Nguyên tắc biên tập: mọi câu ở đây phải đúng với hệ thống đang chạy. Không
 * hứa điều mà mã nguồn không làm. Cụ thể, ba sự thật khó chịu vẫn được nêu
 * thẳng thay vì giấu: (1) máy chủ đặt tại Singapore nên việc lưu trữ đã là
 * chuyển dữ liệu xuyên biên giới theo điểm a khoản 1 Điều 20; (2) các tính
 * năng AI gọi tới mô hình của bên thứ ba ở nước ngoài; (3) chính giáo viên —
 * không phải 1giaovien — là người quyết định nhập dữ liệu học sinh vào Sổ chủ
 * nhiệm, nên trách nhiệm được phân định rõ.
 *
 * Mọi số hiệu điều luật trích dẫn ở đây theo Luật Bảo vệ dữ liệu cá nhân số
 * 91/2025/QH15 (hiệu lực 01/01/2026) và Nghị định 356/2025/NĐ-CP (thay thế
 * Nghị định 13/2023/NĐ-CP). Khi sửa nội dung, phải kiểm lại số điều.
 */

const EFFECTIVE_DATE = "01/01/2026";
const UPDATED_DATE = "21/09/2026";
const VERSION = "1.0";

/** Thời hạn trả lời yêu cầu của chủ thể dữ liệu theo Luật BVDLCN 2025. */
const RESPONSE_HOURS = "72 giờ";

function MailTo() {
  return <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>;
}

const SECTIONS: LegalSection[] = [
  {
    id: "gioi-thieu",
    title: "Về chính sách này",
    body: (
      <>
        <p>
          1giaovien là nền tảng giúp giáo viên Việt Nam soạn giáo án, tạo slide bài giảng, ra đề kiểm tra, làm phiếu
          học tập và quản lý lớp chủ nhiệm. Để làm được những việc đó, chúng tôi phải xử lý một lượng dữ liệu cá nhân
          nhất định — của chính thầy cô, và trong tính năng Sổ chủ nhiệm là của học sinh cùng phụ huynh.
        </p>
        <p>
          Chính sách này nói rõ: chúng tôi thu thập gì, vì mục đích gì, dựa trên căn cứ pháp lý nào, giữ trong bao lâu,
          chia sẻ với ai, và bạn có những quyền gì. Chính sách áp dụng cho website <strong>1giaovien.example</strong>, các
          ứng dụng web liên quan và mọi dịch vụ chúng tôi cung cấp trên đó.
        </p>
        <p>
          Chính sách này là một phần không tách rời của <Link href="/terms">Điều khoản sử dụng</Link>. Nếu có điểm nào
          bạn thấy chưa rõ hoặc chưa đúng, hãy viết cho chúng tôi tại <MailTo /> — chúng tôi có trách nhiệm trả lời.
        </p>
        <LegalCite
          items={[
            "Điều 1 Luật Bảo vệ dữ liệu cá nhân 2025 (Luật số 91/2025/QH15) — phạm vi điều chỉnh và đối tượng áp dụng.",
            "Điều 37 Luật Bảo vệ dữ liệu cá nhân 2025 — trách nhiệm của bên kiểm soát dữ liệu cá nhân.",
          ]}
        />
      </>
    ),
  },
  {
    id: "cam-ket",
    title: "Cam kết của chúng tôi",
    body: (
      <>
        <p>
          Đây là những cam kết ràng buộc, không phải khẩu hiệu. Mỗi cam kết tương ứng với một quy định cụ thể của pháp
          luật Việt Nam mà chúng tôi bắt buộc phải tuân thủ.
        </p>
        <LegalPledge
          items={[
            <>
              <strong>Không thu thập, sử dụng dữ liệu của bạn vì bất kỳ mục đích trái pháp luật nào.</strong> Chúng tôi
              không xử lý dữ liệu cá nhân nhằm chống lại Nhà nước, xâm phạm quốc phòng, an ninh quốc gia, trật tự an
              toàn xã hội, hay quyền và lợi ích hợp pháp của bất kỳ cơ quan, tổ chức, cá nhân nào.
            </>,
            <>
              <strong>Không mua, không bán dữ liệu cá nhân — trong mọi trường hợp.</strong> Chúng tôi không bán, không
              cho thuê, không trao đổi dữ liệu của thầy cô, học sinh hay phụ huynh cho bên môi giới dữ liệu, công ty
              quảng cáo hay bất kỳ bên thứ ba nào để họ tự kinh doanh.
            </>,
            <>
              <strong>Chỉ thu thập đúng và đủ dữ liệu cần cho tính năng bạn dùng.</strong> Chúng tôi không thu thập dự
              phòng &ldquo;để sau này biết đâu dùng đến&rdquo;. Không dùng tính năng Sổ chủ nhiệm thì không có dữ liệu
              học sinh nào được tạo ra.
            </>,
            <>
              <strong>Không dùng dữ liệu của bạn sai mục đích đã thông báo.</strong> Dữ liệu thu cho mục đích nào chỉ
              dùng cho mục đích đó. Muốn dùng cho mục đích mới, chúng tôi phải thông báo và xin lại sự đồng ý của bạn.
            </>,
            <>
              <strong>Không dùng nội dung và dữ liệu lớp của bạn để huấn luyện mô hình AI.</strong> Giáo án, đề kiểm
              tra, nhận xét học sinh của bạn không được đưa vào bất kỳ tập huấn luyện nào, của chúng tôi hay của nhà
              cung cấp mô hình.
            </>,
            <>
              <strong>Không đưa dữ liệu lớp học vào hoạt động đo lường hay quảng cáo.</strong> Trang giới thiệu và ứng
              dụng có dùng công cụ đo lượt truy cập (xem mục <a href="#cookie">Cookie và công cụ đo lường</a>), nhưng
              các công cụ đó chỉ nhận thông tin điều hướng ẩn danh — không bao giờ nhận tên học sinh, điểm số, nhận xét
              hay nội dung giáo án của bạn.
            </>,
            <>
              <strong>Ẩn danh dữ liệu học sinh trước khi gửi sang mô hình AI của bên thứ ba.</strong> Tên thật của học
              sinh được thay bằng bí danh trước khi ngữ cảnh được gửi tới mô hình, và chỉ được khôi phục trên hệ thống
              của chúng tôi khi trả bản nháp về cho thầy cô.
            </>,
            <>
              <strong>Không tự ý gửi tin nhắn cho phụ huynh.</strong> AI chỉ tạo bản nháp; việc gửi hay không luôn do
              giáo viên quyết định và thực hiện.
            </>,
          ]}
        />
        <LegalCite
          items={[
            "Điều 7 Luật Bảo vệ dữ liệu cá nhân 2025 — 7 hành vi bị nghiêm cấm, trong đó khoản 4 cấm xử lý dữ liệu cá nhân trái quy định của pháp luật, khoản 5 cấm sử dụng dữ liệu cá nhân của người khác để thực hiện hành vi trái pháp luật, khoản 6 cấm mua, bán dữ liệu cá nhân, khoản 7 cấm chiếm đoạt, cố ý làm lộ, làm mất dữ liệu cá nhân.",
            "Điều 3 Luật Bảo vệ dữ liệu cá nhân 2025 — nguyên tắc hợp pháp, minh bạch, đúng mục đích, tối thiểu, chính xác, bảo mật và giới hạn thời gian lưu trữ.",
            "Điều 16 Luật Bảo vệ dữ liệu cá nhân 2025 — điều kiện công khai dữ liệu cá nhân.",
            "Điều 288 và Điều 291 Bộ luật Hình sự 2015 (sửa đổi, bổ sung 2017) — tội đưa hoặc sử dụng trái phép thông tin mạng và tội thu thập, tàng trữ, trao đổi, mua bán trái phép thông tin về tài khoản ngân hàng.",
          ]}
        />
      </>
    ),
  },
  {
    id: "ben-kiem-soat",
    title: "Ai chịu trách nhiệm về dữ liệu của bạn",
    body: (
      <>
        <p>
          <strong>Bên Kiểm soát và xử lý dữ liệu cá nhân:</strong> đội ngũ vận hành nền tảng 1giaovien, chủ quản
          website <strong>1giaovien.example</strong>.
        </p>
        <p>
          <strong>Đầu mối tiếp nhận mọi yêu cầu về dữ liệu cá nhân:</strong> <MailTo />. Đây cũng là địa chỉ để bạn
          khiếu nại, yêu cầu truy cập, chỉnh sửa, xoá dữ liệu hoặc rút lại sự đồng ý. Chúng tôi phản hồi trong vòng{" "}
          {RESPONSE_HOURS} kể từ khi nhận được yêu cầu hợp lệ.
        </p>
        <h3>Phân định trách nhiệm trong tính năng Sổ chủ nhiệm</h3>
        <p>
          Điểm này rất quan trọng và thường bị hiểu nhầm. Khi thầy cô nhập danh sách học sinh và thông tin phụ huynh
          vào Sổ chủ nhiệm:
        </p>
        <ul>
          <li>
            <strong>Giáo viên (và nhà trường)</strong> là bên quyết định thu thập dữ liệu nào của học sinh, vì mục đích
            gì, và chịu trách nhiệm bảo đảm việc thu thập đó có căn cứ hợp pháp — thường là nhiệm vụ quản lý giáo dục
            được giao, hoặc sự đồng ý của phụ huynh.
          </li>
          <li>
            <strong>1giaovien</strong> đóng vai trò bên xử lý dữ liệu theo uỷ quyền: chúng tôi lưu trữ và xử lý dữ liệu
            đó theo đúng thao tác thầy cô thực hiện, không dùng cho mục đích riêng của mình, không phân tích để bán
            quảng cáo, và xoá khi được yêu cầu.
          </li>
        </ul>
        <p>
          Vì vậy chúng tôi khuyến nghị thầy cô và nhà trường chỉ nhập những trường thật sự cần cho công tác chủ nhiệm,
          và thông báo cho phụ huynh về việc sử dụng phần mềm này.
        </p>
        <LegalCite
          items={[
            "Khoản 9, 10, 11 Điều 2 Luật Bảo vệ dữ liệu cá nhân 2025 — định nghĩa bên kiểm soát, bên xử lý, bên kiểm soát và xử lý dữ liệu cá nhân.",
            "Điều 37 Luật Bảo vệ dữ liệu cá nhân 2025 — trách nhiệm của từng bên.",
            "Điều 33 Luật Bảo vệ dữ liệu cá nhân 2025 và Nghị định 356/2025/NĐ-CP — lực lượng, bộ phận phụ trách bảo vệ dữ liệu cá nhân.",
          ]}
        />
      </>
    ),
  },
  {
    id: "du-lieu-thu-thap",
    title: "Dữ liệu cá nhân chúng tôi xử lý",
    body: (
      <>
        <p>
          Pháp luật chia dữ liệu cá nhân thành <strong>dữ liệu cơ bản</strong> (họ tên, ngày sinh, số điện thoại, email,
          địa chỉ…) và <strong>dữ liệu nhạy cảm</strong> (trong đó có dữ liệu về đời sống riêng tư và dữ liệu của trẻ
          em). Bảng dưới đây liệt kê đầy đủ những gì hệ thống thực sự lưu.
        </p>
        <LegalTable
          head={["Nhóm dữ liệu", "Bao gồm", "Mục đích xử lý", "Căn cứ pháp lý"]}
          rows={[
            [
              "Tài khoản giáo viên",
              "Email, mật khẩu đã băm, hoặc định danh Google nếu bạn chọn đăng nhập bằng Google.",
              "Tạo và bảo vệ tài khoản, đăng nhập, khôi phục mật khẩu.",
              "Thực hiện hợp đồng dịch vụ theo yêu cầu của bạn (điểm b khoản 1 Điều 19).",
            ],
            [
              "Hồ sơ nghề nghiệp",
              "Họ tên, giới tính, trường đang công tác, cấp học, môn dạy, tuỳ chọn soạn bài.",
              "Cá nhân hoá giáo án, slide, đề kiểm tra theo đúng cấp lớp và môn của bạn.",
              "Sự đồng ý của bạn khi khai hồ sơ (Điều 9).",
            ],
            [
              "Nội dung bạn tạo",
              "Giáo án, slide, đề kiểm tra, phiếu học tập, tài liệu bạn tải lên, lịch sử phiên bản.",
              "Lưu trữ, chỉnh sửa, xuất file và phục hồi công việc của bạn.",
              "Thực hiện hợp đồng dịch vụ.",
            ],
            [
              "Sổ chủ nhiệm — học sinh",
              "Họ tên, mã học sinh, ngày sinh, giới tính, biệt danh, đặc điểm nhận dạng, địa chỉ liên hệ, email, số điện thoại, ảnh, điểm số, chuyên cần, nhận xét, sự kiện thi đua.",
              "Phục vụ công tác chủ nhiệm do thầy cô thực hiện: điểm danh, sổ điểm, nhận xét, sơ đồ chỗ ngồi, báo cáo lớp.",
              "Do giáo viên/nhà trường quyết định; với trẻ em áp dụng Điều 24. Đây là dữ liệu nhạy cảm.",
            ],
            [
              "Sổ chủ nhiệm — phụ huynh",
              "Họ tên, quan hệ với học sinh, số điện thoại, email, địa chỉ, kênh liên lạc ưu tiên, nhật ký thông báo đã gửi.",
              "Để giáo viên liên hệ với gia đình học sinh khi cần.",
              "Do giáo viên/nhà trường quyết định, trên cơ sở thông tin phụ huynh đã cung cấp cho nhà trường.",
            ],
            [
              "Thời khoá biểu và nhắc lịch Zalo",
              "Lịch dạy của bạn, tuỳ chọn nhận bản tin, giờ muốn nhận, và định danh cuộc trò chuyện Zalo nếu bạn tự liên kết.",
              "Nhắc lịch dạy hằng ngày vào Zalo của chính bạn.",
              "Sự đồng ý của bạn — tính năng chỉ chạy sau khi bạn chủ động liên kết Zalo (Điều 9).",
            ],
            [
              "Thanh toán",
              "Gói dịch vụ, chu kỳ, mã đơn hàng, số tiền, trạng thái giao dịch, mã tham chiếu chuyển khoản.",
              "Xử lý đơn hàng, xuất hoá đơn, xử lý khiếu nại thanh toán.",
              "Thực hiện hợp đồng và nghĩa vụ kế toán, thuế theo luật định.",
            ],
            [
              "Nhật ký kỹ thuật",
              "Địa chỉ IP, loại trình duyệt, thời điểm truy cập, lỗi hệ thống, nhật ký thao tác quản trị.",
              "Bảo mật hệ thống, phát hiện truy cập trái phép, gỡ lỗi, chứng minh tuân thủ khi có sự cố.",
              "Lợi ích hợp pháp trong bảo đảm an toàn hệ thống và nghĩa vụ lưu vết theo pháp luật an ninh mạng.",
            ],
          ]}
        />
        <h3>Chúng tôi không thu thập</h3>
        <ul>
          <li>Số căn cước công dân, hộ chiếu hay giấy tờ tuỳ thân của thầy cô.</li>
          <li>Số thẻ ngân hàng, mã CVV — thanh toán đi qua cổng trung gian, chúng tôi không nhìn thấy các số này.</li>
          <li>Dữ liệu sinh trắc học, dữ liệu vị trí chính xác, dữ liệu sức khoẻ, quan điểm chính trị, tôn giáo.</li>
          <li>Danh bạ, tin nhắn, hay nội dung trên các ứng dụng khác trên thiết bị của bạn.</li>
        </ul>
        <LegalCite
          items={[
            "Khoản 1, 2, 3 Điều 2 Luật Bảo vệ dữ liệu cá nhân 2025 — dữ liệu cá nhân, dữ liệu cá nhân cơ bản, dữ liệu cá nhân nhạy cảm.",
            "Điều 11 Luật Bảo vệ dữ liệu cá nhân 2025 — thu thập, phân tích, tổng hợp dữ liệu cá nhân.",
            "Khoản 3 Điều 3 Luật Bảo vệ dữ liệu cá nhân 2025 — nguyên tắc tối thiểu: chỉ thu thập dữ liệu phù hợp và trong phạm vi cần thiết với mục đích đã xác định.",
            "Điều 31 Luật Bảo vệ dữ liệu cá nhân 2025 — bảo vệ dữ liệu vị trí cá nhân và dữ liệu sinh trắc học.",
          ]}
        />
      </>
    ),
  },
  {
    id: "su-dong-y",
    title: "Sự đồng ý và quyền rút lại",
    body: (
      <>
        <p>
          Với những hoạt động xử lý cần sự đồng ý, chúng tôi xin theo đúng cách luật yêu cầu: rõ ràng, tách biệt cho
          từng mục đích, bằng hành động khẳng định của bạn.
        </p>
        <ul>
          <li>
            <strong>Im lặng không phải là đồng ý.</strong> Chúng tôi không dùng ô tích sẵn (pre-checked) để suy đoán sự
            đồng ý của bạn.
          </li>
          <li>
            <strong>Không ép gộp.</strong> Bạn không bị buộc phải đồng ý cho những mục đích nằm ngoài dịch vụ bạn đăng
            ký mới được dùng sản phẩm.
          </li>
          <li>
            <strong>Rút lại bất cứ lúc nào.</strong> Việc rút lại sự đồng ý không ảnh hưởng tới tính hợp pháp của phần
            dữ liệu đã được xử lý hợp pháp trước đó, nhưng chúng tôi sẽ ngừng xử lý tiếp kể từ thời điểm nhận yêu cầu.
          </li>
          <li>
            <strong>Yêu cầu hạn chế xử lý.</strong> Bạn có thể yêu cầu tạm dừng xử lý một phần dữ liệu thay vì xoá hẳn.
          </li>
        </ul>
        <p>
          Một số trường hợp pháp luật cho phép xử lý mà không cần sự đồng ý — ví dụ để thực hiện hợp đồng bạn đã giao
          kết, để bảo vệ tính mạng sức khoẻ trong tình huống khẩn cấp, hoặc để thực hiện nghĩa vụ theo quy định của
          luật. Khi dựa vào các trường hợp này, chúng tôi vẫn nói rõ với bạn trong bảng ở mục trên.
        </p>
        <LegalCite
          items={[
            "Điều 9 Luật Bảo vệ dữ liệu cá nhân 2025 — sự đồng ý của chủ thể dữ liệu cá nhân; khoản 4 quy định sự im lặng hoặc không phản hồi không được coi là sự đồng ý.",
            "Điều 10 Luật Bảo vệ dữ liệu cá nhân 2025 — yêu cầu rút lại sự đồng ý, yêu cầu hạn chế xử lý dữ liệu cá nhân.",
            "Điều 19 Luật Bảo vệ dữ liệu cá nhân 2025 — các trường hợp xử lý dữ liệu cá nhân không cần sự đồng ý.",
          ]}
        />
      </>
    ),
  },
  {
    id: "tre-em",
    title: "Dữ liệu học sinh và dữ liệu trẻ em",
    body: (
      <>
        <p>
          Theo pháp luật Việt Nam, trẻ em là người dưới 16 tuổi. Phần lớn học sinh được quản lý trong Sổ chủ nhiệm là
          trẻ em, nên dữ liệu của các em được bảo vệ ở mức cao nhất mà hệ thống có thể làm.
        </p>
        <h3>Nguyên tắc chúng tôi áp dụng</h3>
        <ul>
          <li>
            <strong>Học sinh không có tài khoản trên 1giaovien.</strong> Các em không đăng nhập, không nhận email từ
            chúng tôi, không bị theo dõi hành vi. Dữ liệu chỉ tồn tại vì giáo viên chủ nhiệm nhập vào để làm sổ sách.
          </li>
          <li>
            <strong>Chỉ giáo viên quản lý lớp mới đọc được dữ liệu lớp đó.</strong> Quyền truy cập được chặn ở tầng cơ
            sở dữ liệu (Row Level Security), không chỉ ở giao diện — nghĩa là một tài khoản khác gọi thẳng API cũng
            không lấy được dữ liệu lớp của bạn.
          </li>
          <li>
            <strong>Ảnh học sinh nằm trong kho lưu trữ riêng tư.</strong> Không có đường dẫn công khai; ảnh chỉ mở được
            bằng liên kết ký số có thời hạn, cấp cho đúng giáo viên quản lý lớp.
          </li>
          <li>
            <strong>Tên học sinh được ẩn danh trước khi gửi sang mô hình AI.</strong> Xem chi tiết ở mục{" "}
            <a href="#ai">Sử dụng trí tuệ nhân tạo</a>.
          </li>
          <li>
            <strong>Không công khai, không đăng tải dữ liệu của trẻ em.</strong> Chúng tôi không đưa hình ảnh, tên hay
            thông tin đời sống riêng tư của bất kỳ học sinh nào lên website, mạng xã hội hay tài liệu tiếp thị.
          </li>
          <li>
            <strong>Ngừng xử lý ngay khi được yêu cầu.</strong> Khi cha mẹ hoặc người đại diện theo pháp luật rút lại sự
            đồng ý, hoặc khi cơ quan có thẩm quyền yêu cầu, chúng tôi ngừng xử lý và phối hợp xoá dữ liệu của em đó.
          </li>
        </ul>
        <h3>Quyền của cha mẹ và người đại diện</h3>
        <p>
          Cha mẹ hoặc người đại diện theo pháp luật thay mặt trẻ thực hiện các quyền của chủ thể dữ liệu. Với trẻ từ đủ
          07 tuổi trở lên, việc công bố hay tiết lộ thông tin về đời sống riêng tư, bí mật cá nhân của trẻ phải có sự
          đồng ý của cả trẻ em và người đại diện theo pháp luật.
        </p>
        <p>
          Nếu bạn là phụ huynh và muốn biết dữ liệu của con mình đang được lưu ra sao, hãy liên hệ trước với giáo viên
          chủ nhiệm — người trực tiếp nhập và quản lý dữ liệu đó. Bạn cũng có thể viết thẳng cho chúng tôi tại{" "}
          <MailTo />; chúng tôi sẽ phối hợp với giáo viên và nhà trường để xử lý yêu cầu trong {RESPONSE_HOURS}.
        </p>
        <LegalCite
          items={[
            "Điều 24 Luật Bảo vệ dữ liệu cá nhân 2025 — bảo vệ dữ liệu cá nhân của trẻ em; khoản 2 quy định người đại diện theo pháp luật thay mặt thực hiện quyền của chủ thể dữ liệu, và việc công bố, tiết lộ thông tin đời sống riêng tư của trẻ từ đủ 07 tuổi trở lên phải có sự đồng ý của cả trẻ em và người đại diện; khoản 3 quy định các trường hợp phải ngừng xử lý.",
            "Điều 1 Luật Trẻ em 2016 — trẻ em là người dưới 16 tuổi.",
            "Điều 21 Luật Trẻ em 2016 — quyền bí mật đời sống riêng tư của trẻ em.",
            "Điều 33, 36 và 37 Nghị định 56/2017/NĐ-CP — bảo vệ trẻ em trên môi trường mạng, trách nhiệm bảo mật thông tin bí mật đời sống riêng tư của trẻ em.",
            "Khoản 3 Điều 2 Luật Bảo vệ dữ liệu cá nhân 2025 — dữ liệu về đời sống riêng tư và dữ liệu trẻ em là dữ liệu cá nhân nhạy cảm.",
          ]}
        />
      </>
    ),
  },
  {
    id: "ai",
    title: "Sử dụng trí tuệ nhân tạo",
    body: (
      <>
        <p>
          Các tính năng soạn giáo án, tạo slide, ra đề, gợi ý nhận xét và soạn tin nhắn phụ huynh đều chạy qua mô hình
          ngôn ngữ lớn do bên thứ ba cung cấp. Đây là điều chúng tôi nói thẳng thay vì giấu sau chữ &ldquo;công nghệ
          AI&rdquo;.
        </p>
        <h3>Chúng tôi gửi gì sang mô hình AI</h3>
        <ul>
          <li>
            <strong>Với giáo án, slide, đề kiểm tra:</strong> yêu cầu soạn bài của bạn, khối lớp, môn học, thời lượng,
            yêu cầu cần đạt và trích đoạn sách giáo khoa liên quan. Không kèm thông tin định danh của bạn.
          </li>
          <li>
            <strong>Với các tính năng AI của Sổ chủ nhiệm:</strong> chỉ số liệu tổng hợp của lớp (tỉ lệ chuyên cần, phân
            bố điểm, số lượt sự kiện theo nhóm) và bí danh học sinh.
          </li>
        </ul>
        <h3>Ẩn danh hoá bắt buộc</h3>
        <p>
          Trước khi bất kỳ ngữ cảnh nào của Sổ chủ nhiệm được gửi tới mô hình của bên thứ ba, hệ thống thay tên thật của
          học sinh bằng bí danh dạng <strong>&ldquo;HS-1&rdquo;, &ldquo;HS-2&rdquo;</strong>. Việc thay thế áp dụng cho
          cả văn bản tự do do giáo viên gõ tay — ví dụ mô tả sự kiện thi đua hay nội dung nhắc việc, nơi tên học sinh
          hay xuất hiện lẫn trong câu. Khi mô hình trả về bản nháp, tên thật mới được ghép lại trên hệ thống của chúng
          tôi.
        </p>
        <p>
          Việc ẩn danh được thực thi ở đúng một chỗ trong mã nguồn — ngay tại ranh giới gọi mô hình — nên không có tính
          năng AI nào của Sổ chủ nhiệm đi vòng qua được nó.
        </p>
        <p>
          Hệ quả: nhà cung cấp mô hình không nhận được tên học sinh, ngày sinh, ảnh, địa chỉ hay thông tin liên hệ của
          phụ huynh. Bảng điểm gửi sang mô hình cũng chỉ có &ldquo;HS-1: 7,5&rdquo; chứ không có tên.
        </p>
        <h3>Giới hạn của AI trong sản phẩm này</h3>
        <ul>
          <li>
            <strong>AI chỉ tạo bản nháp.</strong> Không có bản nháp nào tự động được lưu, tự động chấm điểm, tự động
            chuyển trạng thái hồ sơ hay tự động gửi đi. Giáo viên luôn là người xem lại và quyết định.
          </li>
          <li>
            <strong>Không có quyết định tự động hoá gây ảnh hưởng pháp lý.</strong> AI không xếp loại học sinh, không
            đánh giá kết quả rèn luyện thay giáo viên.
          </li>
          <li>
            <strong>Không huấn luyện trên dữ liệu của bạn.</strong> Chúng tôi không dùng nội dung hay dữ liệu lớp của
            bạn để huấn luyện, tinh chỉnh mô hình, và yêu cầu nhà cung cấp mô hình cũng không làm vậy.
          </li>
        </ul>
        <LegalCite
          items={[
            "Điều 30 Luật Bảo vệ dữ liệu cá nhân 2025 — bảo vệ dữ liệu cá nhân trong xử lý dữ liệu lớn, trí tuệ nhân tạo, chuỗi khối, vũ trụ ảo, điện toán đám mây.",
            "Điều 14 Luật Bảo vệ dữ liệu cá nhân 2025 — xoá, huỷ, khử nhận dạng dữ liệu cá nhân.",
            "Khoản 3 Điều 3 Luật Bảo vệ dữ liệu cá nhân 2025 — nguyên tắc tối thiểu trong xử lý dữ liệu.",
            "Điều 17 Luật Bảo vệ dữ liệu cá nhân 2025 — điều kiện chuyển giao dữ liệu cá nhân cho bên thứ ba.",
          ]}
        />
      </>
    ),
  },
  {
    id: "chia-se",
    title: "Chia sẻ dữ liệu và chuyển dữ liệu ra nước ngoài",
    body: (
      <>
        <p>
          Chúng tôi chỉ chia sẻ dữ liệu với những nhà cung cấp hạ tầng cần thiết để vận hành dịch vụ, và chỉ ở mức tối
          thiểu. Dưới đây là danh sách đầy đủ.
        </p>
        <LegalTable
          head={["Bên nhận", "Loại dữ liệu", "Mục đích", "Vị trí xử lý"]}
          rows={[
            [
              "Hạ tầng máy chủ do 1giaovien tự vận hành (cơ sở dữ liệu, xác thực, lưu trữ tệp)",
              "Toàn bộ dữ liệu tài khoản, nội dung và Sổ chủ nhiệm",
              "Lưu trữ và vận hành dịch vụ",
              "Trung tâm dữ liệu tại Singapore",
            ],
            [
              "Nhà cung cấp mô hình ngôn ngữ lớn",
              "Yêu cầu soạn bài, số liệu tổng hợp lớp, bí danh học sinh (không có tên thật)",
              "Sinh nội dung giáo án, slide, đề kiểm tra và bản nháp nhận xét",
              "Ngoài lãnh thổ Việt Nam",
            ],
            [
              "Cổng thanh toán SePay",
              "Mã đơn hàng, số tiền, nội dung chuyển khoản",
              "Đối soát giao dịch thanh toán",
              "Việt Nam",
            ],
            [
              "Zalo (chỉ khi bạn tự liên kết để nhận nhắc lịch)",
              "Mã liên kết, định danh cuộc trò chuyện Zalo của bạn, nội dung bản tin lịch dạy",
              "Gửi nhắc lịch dạy và bản tin hằng ngày vào Zalo của chính bạn",
              "Việt Nam",
            ],
            [
              "Google (chỉ khi bạn chọn đăng nhập bằng Google)",
              "Email và định danh tài khoản Google của bạn",
              "Xác thực đăng nhập",
              "Ngoài lãnh thổ Việt Nam",
            ],
            [
              "Google Analytics / Google Tag Manager, Meta Pixel",
              "Đường dẫn trang, tiêu đề trang, thông tin trình duyệt. IP được ẩn với Google Analytics",
              "Đo lượt truy cập và hiệu quả giới thiệu sản phẩm. Không nhận dữ liệu lớp học",
              "Ngoài lãnh thổ Việt Nam",
            ],
            [
              "Pexels",
              "Từ khoá tìm ảnh minh hoạ cho slide. Không kèm dữ liệu cá nhân",
              "Lấy ảnh minh hoạ miễn phí bản quyền cho slide bài giảng",
              "Ngoài lãnh thổ Việt Nam",
            ],
            [
              "Telegram",
              "Thông báo vận hành nội bộ về đơn hàng (không gửi dữ liệu học sinh)",
              "Cảnh báo cho đội vận hành khi có giao dịch cần xử lý",
              "Ngoài lãnh thổ Việt Nam",
            ],
            [
              "Unikorn.vn",
              "Địa chỉ IP và thông tin trình duyệt phát sinh khi trang chủ tải ảnh badge. Không kèm dữ liệu tài khoản hay dữ liệu lớp học",
              "Hiển thị badge ghi nhận 1giaovien trên Unikorn.vn ở trang chủ",
              "Việt Nam",
            ],
            [
              "Cơ quan nhà nước có thẩm quyền",
              "Dữ liệu được nêu cụ thể trong yêu cầu",
              "Khi có yêu cầu hợp pháp bằng văn bản theo quy định của pháp luật",
              "Việt Nam",
            ],
          ]}
        />
        <h3>Về việc chuyển dữ liệu xuyên biên giới</h3>
        <p>
          Chúng tôi công bố rõ điều này: <strong>máy chủ của 1giaovien đặt tại Singapore</strong>, và các mô hình AI
          chúng tôi gọi tới cũng đặt ngoài lãnh thổ Việt Nam. Theo pháp luật hiện hành, cả hai đều là hoạt động chuyển
          dữ liệu cá nhân xuyên biên giới. Tương ứng, chúng tôi có nghĩa vụ lập hồ sơ đánh giá tác động chuyển dữ liệu
          cá nhân xuyên biên giới và gửi cho cơ quan chuyên trách bảo vệ dữ liệu cá nhân.
        </p>
        <p>
          Các biện pháp chúng tôi áp dụng để giảm rủi ro của việc này: ẩn danh hoá tên học sinh trước khi gửi sang mô
          hình AI, không gửi ảnh và thông tin liên hệ của học sinh hay phụ huynh ra ngoài, mã hoá đường truyền, và ràng
          buộc nhà cung cấp không dùng dữ liệu để huấn luyện.
        </p>
        <p>
          Bạn có quyền phản đối việc xử lý này. Nếu bạn không muốn dữ liệu lớp của mình đi qua mô hình AI, đừng dùng các
          tính năng AI của Sổ chủ nhiệm — mọi chức năng sổ sách còn lại vẫn hoạt động bình thường.
        </p>
        <LegalCite
          items={[
            "Điều 20 Luật Bảo vệ dữ liệu cá nhân 2025 — chuyển dữ liệu cá nhân xuyên biên giới; điểm a khoản 1 xác định việc chuyển dữ liệu đang lưu tại Việt Nam đến hệ thống lưu trữ đặt ngoài lãnh thổ Việt Nam là chuyển dữ liệu xuyên biên giới; khoản 2 quy định nghĩa vụ lập và gửi hồ sơ đánh giá tác động trong thời hạn 60 ngày kể từ ngày đầu tiên chuyển dữ liệu.",
            "Điều 21 và Điều 22 Luật Bảo vệ dữ liệu cá nhân 2025 — đánh giá tác động xử lý dữ liệu cá nhân và nghĩa vụ cập nhật hồ sơ.",
            "Điều 17 Luật Bảo vệ dữ liệu cá nhân 2025 — chuyển giao dữ liệu cá nhân.",
            "Điểm đ khoản 1 Điều 4 Luật Bảo vệ dữ liệu cá nhân 2025 — quyền phản đối xử lý dữ liệu cá nhân.",
            "Nghị định 356/2025/NĐ-CP — quy định chi tiết khoản 7 Điều 20, khoản 7 Điều 21 và khoản 4 Điều 22 của Luật.",
          ]}
        />
      </>
    ),
  },
  {
    id: "bao-mat",
    title: "Lưu trữ, bảo mật và thời hạn lưu",
    body: (
      <>
        <h3>Biện pháp bảo vệ</h3>
        <ul>
          <li>Toàn bộ kết nối tới 1giaovien.example được mã hoá bằng TLS/HTTPS.</li>
          <li>Mật khẩu được lưu dưới dạng băm một chiều; kể cả quản trị viên cũng không đọc được mật khẩu của bạn.</li>
          <li>
            Phân quyền được thực thi ở tầng cơ sở dữ liệu bằng Row Level Security, theo từng tổ chức và từng lớp — không
            có đường tắt nào cho phép một tài khoản đọc dữ liệu của tài khoản khác.
          </li>
          <li>
            Ảnh và tệp đính kèm nằm trong kho lưu trữ riêng tư, chỉ truy cập được qua liên kết ký số có thời hạn.
          </li>
          <li>Khoá API và thông tin kết nối cơ sở dữ liệu chỉ tồn tại ở phía máy chủ, không bao giờ gửi xuống trình duyệt.</li>
          <li>Thao tác quản trị nhạy cảm được ghi nhật ký để truy vết khi cần.</li>
        </ul>
        <h3>Thời hạn lưu trữ</h3>
        <ul>
          <li>
            <strong>Khi tài khoản còn hoạt động:</strong> dữ liệu được giữ để bạn tiếp tục sử dụng.
          </li>
          <li>
            <strong>Nội dung bạn xoá:</strong> chuyển sang trạng thái đã xoá để bạn kịp khôi phục nếu lỡ tay, sau đó xoá
            khỏi hệ thống.
          </li>
          <li>
            <strong>Khi bạn yêu cầu xoá tài khoản:</strong> chúng tôi xoá dữ liệu tài khoản, hồ sơ, nội dung và toàn bộ
            dữ liệu Sổ chủ nhiệm thuộc quyền quản lý của bạn.
          </li>
          <li>
            <strong>Hồ sơ giao dịch thanh toán:</strong> giữ theo thời hạn bắt buộc của pháp luật kế toán và thuế, kể cả
            sau khi tài khoản đã đóng.
          </li>
          <li>
            <strong>Nhật ký kỹ thuật:</strong> giữ trong thời gian cần thiết cho mục đích bảo mật rồi xoá.
          </li>
        </ul>
        <p>
          Chúng tôi không giữ dữ liệu lâu hơn mức cần thiết cho mục đích đã thông báo. Khi hết thời hạn, dữ liệu được
          xoá hoặc khử nhận dạng để không còn xác định được cá nhân nào.
        </p>
        <LegalCite
          items={[
            "Khoản 6 Điều 3 Luật Bảo vệ dữ liệu cá nhân 2025 — nguyên tắc giới hạn thời gian lưu trữ.",
            "Điều 12 Luật Bảo vệ dữ liệu cá nhân 2025 — mã hoá, giải mã dữ liệu cá nhân.",
            "Điều 14 Luật Bảo vệ dữ liệu cá nhân 2025 — xoá, huỷ, khử nhận dạng dữ liệu cá nhân.",
            "Điều 34 Luật Bảo vệ dữ liệu cá nhân 2025 — tiêu chuẩn, quy chuẩn kỹ thuật về bảo vệ dữ liệu cá nhân.",
            "Điều 41 Luật Kế toán 2015 — thời hạn lưu trữ tài liệu kế toán.",
          ]}
        />
      </>
    ),
  },
  {
    id: "quyen-cua-ban",
    title: "Quyền của bạn và cách thực hiện",
    body: (
      <>
        <p>Là chủ thể dữ liệu, bạn có các quyền sau và chúng tôi có nghĩa vụ đáp ứng:</p>
        <ul>
          <li>
            <strong>Quyền được biết:</strong> biết dữ liệu nào của bạn đang được xử lý, vì mục đích gì, chia sẻ với ai.
            Chính trang này là cách chúng tôi thực hiện nghĩa vụ đó.
          </li>
          <li>
            <strong>Quyền đồng ý và rút lại sự đồng ý</strong> đối với từng mục đích xử lý.
          </li>
          <li>
            <strong>Quyền truy cập, xem và chỉnh sửa</strong> dữ liệu cá nhân của mình. Phần lớn thông tin bạn sửa được
            ngay trong mục Cài đặt tài khoản.
          </li>
          <li>
            <strong>Quyền yêu cầu xoá dữ liệu hoặc hạn chế xử lý.</strong>
          </li>
          <li>
            <strong>Quyền phản đối việc xử lý</strong> — bao gồm phản đối việc gửi dữ liệu sang mô hình AI của bên thứ
            ba.
          </li>
          <li>
            <strong>Quyền khiếu nại, tố cáo, khởi kiện và yêu cầu bồi thường thiệt hại</strong> theo quy định của pháp
            luật nếu quyền của bạn bị xâm phạm.
          </li>
        </ul>
        <h3>Cách gửi yêu cầu</h3>
        <p>
          Gửi email tới <MailTo /> từ chính địa chỉ email bạn dùng để đăng ký tài khoản, nêu rõ yêu cầu của bạn (truy
          cập, chỉnh sửa, xoá, hạn chế, rút lại sự đồng ý, hay khiếu nại). Chúng tôi có thể cần xác minh danh tính của
          bạn trước khi thực hiện, để tránh việc người khác mạo danh bạn yêu cầu xoá dữ liệu.
        </p>
        <p>
          <strong>Thời hạn phản hồi: {RESPONSE_HOURS}</strong> kể từ khi nhận được yêu cầu hợp lệ. Nếu yêu cầu phức tạp
          và cần thêm thời gian, chúng tôi sẽ thông báo cho bạn lý do và tiến độ.
        </p>
        <p>
          Nếu bạn cho rằng chúng tôi xử lý dữ liệu không đúng quy định và việc khiếu nại trực tiếp không được giải
          quyết thoả đáng, bạn có quyền phản ánh tới cơ quan chuyên trách bảo vệ dữ liệu cá nhân thuộc Bộ Công an.
        </p>
        <LegalCite
          items={[
            "Khoản 1 Điều 4 Luật Bảo vệ dữ liệu cá nhân 2025 — sáu nhóm quyền của chủ thể dữ liệu cá nhân (điểm a đến điểm e).",
            "Điều 10 Luật Bảo vệ dữ liệu cá nhân 2025 — rút lại sự đồng ý, hạn chế xử lý.",
            "Điều 13 Luật Bảo vệ dữ liệu cá nhân 2025 — chỉnh sửa dữ liệu cá nhân.",
            "Điều 14 Luật Bảo vệ dữ liệu cá nhân 2025 — xoá, huỷ dữ liệu cá nhân.",
            "Điều 15 Luật Bảo vệ dữ liệu cá nhân 2025 — cung cấp dữ liệu cá nhân cho chủ thể dữ liệu.",
            "Điều 36 Luật Bảo vệ dữ liệu cá nhân 2025 — trách nhiệm quản lý nhà nước về bảo vệ dữ liệu cá nhân.",
          ]}
        />
      </>
    ),
  },
  {
    id: "su-co",
    title: "Khi xảy ra sự cố lộ, lọt dữ liệu",
    body: (
      <>
        <p>
          Không hệ thống nào tuyệt đối an toàn. Điều chúng tôi cam kết là xử lý minh bạch và đúng thời hạn luật định khi
          sự cố xảy ra:
        </p>
        <ul>
          <li>Khoanh vùng, ngăn chặn và khắc phục sự cố ngay khi phát hiện.</li>
          <li>
            Thông báo cho cơ quan chuyên trách bảo vệ dữ liệu cá nhân <strong>chậm nhất {RESPONSE_HOURS}</strong> kể từ
            khi phát hiện hành vi vi phạm. Nếu thông báo sau thời hạn, chúng tôi phải nêu rõ lý do.
          </li>
          <li>
            Thông báo cho những chủ thể dữ liệu bị ảnh hưởng: chuyện gì xảy ra, dữ liệu nào liên quan, hậu quả có thể
            có, và bạn nên làm gì.
          </li>
          <li>Lập biên bản xác nhận vi phạm, lưu hồ sơ xử lý để chứng minh việc tuân thủ.</li>
          <li>Rà soát nguyên nhân gốc và sửa để sự cố không lặp lại.</li>
        </ul>
        <LegalCite
          items={[
            "Điều 23 Luật Bảo vệ dữ liệu cá nhân 2025 — thông báo vi phạm quy định về bảo vệ dữ liệu cá nhân; khoản 1 quy định thời hạn chậm nhất 72 giờ kể từ khi phát hiện; khoản 2 quy định nghĩa vụ lập biên bản và phối hợp xử lý.",
            "Khoản 5 Điều 23 Luật Bảo vệ dữ liệu cá nhân 2025 và Nghị định 356/2025/NĐ-CP — mẫu và trình tự thông báo.",
            "Điều 7 khoản 7 Luật Bảo vệ dữ liệu cá nhân 2025 — nghiêm cấm hành vi chiếm đoạt, cố ý làm lộ, làm mất dữ liệu cá nhân.",
          ]}
        />
      </>
    ),
  },
  {
    id: "cookie",
    title: "Cookie và công cụ đo lường",
    body: (
      <>
        <h3>Cookie kỹ thuật</h3>
        <p>
          Cookie phiên đăng nhập giúp bạn không phải nhập lại mật khẩu ở mỗi trang; một vài tuỳ chọn giao diện được lưu
          trong bộ nhớ cục bộ của trình duyệt. Đây là những thứ bắt buộc phải có để dịch vụ chạy được.
        </p>
        <h3>Công cụ đo lường và tiếp thị</h3>
        <p>
          Chúng tôi nói thẳng thay vì viết chung chung: nền tảng có sẵn chỗ để người vận hành bật các công cụ sau. Công
          cụ nào chưa được cấu hình mã theo dõi thì không được nạp vào trang.
        </p>
        <ul>
          <li>
            <strong>Google Analytics 4</strong> — đếm lượt xem trang. Chúng tôi cấu hình bắt buộc ẩn địa chỉ IP
            (<code>anonymize_ip</code>), <strong>tắt Google Signals</strong> và{" "}
            <strong>tắt cá nhân hoá quảng cáo</strong>, nên dữ liệu này không được dùng để nhắm quảng cáo theo bạn.
          </li>
          <li>
            <strong>Google Tag Manager</strong> — bộ quản lý thẻ, dùng để nạp các thẻ đo lường nêu trên.
          </li>
          <li>
            <strong>Meta Pixel (Facebook)</strong> — ghi nhận lượt xem trang để đo hiệu quả giới thiệu sản phẩm trên
            Facebook. Đây là công cụ của nền tảng quảng cáo; nếu bạn không muốn bị ghi nhận, hãy dùng công cụ chặn theo
            dõi của trình duyệt hoặc tắt trong phần cài đặt quảng cáo của Facebook.
          </li>
          <li>
            <strong>Đoạn mã do người vận hành tự dán</strong> — dùng để xác minh quyền sở hữu tên miền hoặc đo lường
            chiến dịch. Chúng tôi chịu trách nhiệm chỉ dán mã từ nhà cung cấp đáng tin cậy.
          </li>
        </ul>
        <p>
          <strong>Ranh giới không được vượt qua:</strong> các công cụ này chỉ nhận đường dẫn trang, tiêu đề trang và
          thông tin trình duyệt. Chúng <strong>không</strong> nhận tên học sinh, điểm số, nhận xét, thông tin phụ huynh
          hay nội dung giáo án. Toàn bộ khu vực quản trị (<code>/admin</code>) được loại trừ khỏi mọi công cụ đo lường.
        </p>
        <h3>Nội dung nhúng từ bên ngoài</h3>
        <p>
          Một số trang nhúng video hướng dẫn từ YouTube ở chế độ không dùng cookie theo dõi
          (<code>youtube-nocookie.com</code>).
        </p>
        <p>
          Bạn có thể xoá cookie bất cứ lúc nào trong phần cài đặt trình duyệt. Xoá cookie phiên sẽ khiến bạn bị đăng
          xuất khỏi tài khoản.
        </p>
        <LegalCite
          items={[
            "Điều 11 Luật Bảo vệ dữ liệu cá nhân 2025 — thu thập, phân tích, tổng hợp dữ liệu cá nhân.",
            "Điều 28 Luật Bảo vệ dữ liệu cá nhân 2025 — bảo vệ dữ liệu cá nhân trong kinh doanh dịch vụ quảng cáo.",
            "Điều 29 Luật Bảo vệ dữ liệu cá nhân 2025 — bảo vệ dữ liệu cá nhân đối với nền tảng mạng xã hội, dịch vụ truyền thông trực tuyến.",
            "Điều 21 Luật An toàn thông tin mạng 2015 — thu thập và sử dụng thông tin cá nhân phải được sự đồng ý của chủ thể.",
          ]}
        />
      </>
    ),
  },
  {
    id: "trach-nhiem",
    title: "Trách nhiệm pháp lý nếu chúng tôi vi phạm",
    body: (
      <>
        <p>
          Chúng tôi nêu phần này để bạn biết cam kết ở trên không phải là lời hứa suông — vi phạm sẽ bị chế tài theo
          pháp luật Việt Nam, và đó là ràng buộc thực sự đối với chúng tôi.
        </p>
        <ul>
          <li>
            <strong>Xử phạt vi phạm hành chính.</strong> Với hành vi mua, bán dữ liệu cá nhân, mức phạt tiền tối đa là
            10 lần khoản thu có được từ hành vi vi phạm. Với hành vi vi phạm quy định về chuyển dữ liệu cá nhân xuyên
            biên giới, mức phạt tối đa là 5% doanh thu năm liền trước tại Việt Nam. Các vi phạm khác có mức phạt tiền
            tối đa tới 3 tỷ đồng.
          </li>
          <li>
            <strong>Biện pháp khắc phục hậu quả</strong> như buộc xoá dữ liệu tới mức không thể khôi phục, buộc nộp lại
            khoản thu bất hợp pháp, đình chỉ hoạt động xử lý dữ liệu cá nhân có thời hạn.
          </li>
          <li>
            <strong>Bồi thường thiệt hại</strong> theo pháp luật dân sự nếu vi phạm gây thiệt hại cho bạn.
          </li>
          <li>
            <strong>Truy cứu trách nhiệm hình sự</strong> đối với cá nhân vi phạm trong trường hợp nghiêm trọng.
          </li>
        </ul>
        <LegalCite
          items={[
            "Điều 8 Luật Bảo vệ dữ liệu cá nhân 2025 — xử lý vi phạm pháp luật về bảo vệ dữ liệu cá nhân và các mức phạt tiền tối đa.",
            "Điều 288 Bộ luật Hình sự 2015 (sửa đổi, bổ sung 2017) — tội đưa hoặc sử dụng trái phép thông tin mạng máy tính, mạng viễn thông.",
            "Điều 291 Bộ luật Hình sự 2015 (sửa đổi, bổ sung 2017) — tội thu thập, tàng trữ, trao đổi, mua bán, công khai hoá trái phép thông tin về tài khoản ngân hàng.",
            "Điều 584 và Điều 592 Bộ luật Dân sự 2015 — trách nhiệm bồi thường thiệt hại ngoài hợp đồng.",
          ]}
        />
      </>
    ),
  },
  {
    id: "thay-doi",
    title: "Thay đổi chính sách",
    body: (
      <>
        <p>
          Khi sản phẩm thay đổi hoặc pháp luật thay đổi, chính sách này sẽ được cập nhật. Số phiên bản và ngày cập nhật
          luôn hiển thị ở đầu trang.
        </p>
        <p>
          Với những thay đổi ảnh hưởng đáng kể tới quyền của bạn — ví dụ thêm một mục đích xử lý mới hay một bên nhận dữ
          liệu mới — chúng tôi sẽ thông báo trước qua email hoặc thông báo trong ứng dụng, và xin lại sự đồng ý nếu pháp
          luật yêu cầu.
        </p>
        <p>
          Chúng tôi cũng định kỳ rà soát chính sách và biện pháp bảo vệ dữ liệu, cập nhật hồ sơ đánh giá tác động khi có
          thay đổi.
        </p>
        <LegalCite
          items={[
            "Điều 22 Luật Bảo vệ dữ liệu cá nhân 2025 — cập nhật hồ sơ đánh giá tác động xử lý dữ liệu cá nhân và hồ sơ đánh giá tác động chuyển dữ liệu cá nhân xuyên biên giới.",
            "Điều 35 Luật Bảo vệ dữ liệu cá nhân 2025 — kiểm tra hoạt động bảo vệ dữ liệu cá nhân.",
          ]}
        />
      </>
    ),
  },
  {
    id: "van-ban",
    title: "Văn bản pháp luật tham chiếu",
    body: (
      <>
        <p>Toàn bộ trích dẫn trong trang này căn cứ vào các văn bản sau:</p>
        <ul>
          <li>
            <strong>Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15</strong> ngày 26/6/2025, có hiệu lực từ 01/01/2026.
          </li>
          <li>
            <strong>Nghị định số 356/2025/NĐ-CP</strong> ngày 31/12/2025 quy định chi tiết một số điều và biện pháp thi
            hành Luật Bảo vệ dữ liệu cá nhân, có hiệu lực từ 01/01/2026 và thay thế Nghị định 13/2023/NĐ-CP.
          </li>
          <li>
            <strong>Luật An toàn thông tin mạng số 86/2015/QH13</strong> — nguyên tắc bảo vệ thông tin cá nhân trên
            mạng.
          </li>
          <li>
            <strong>Luật An ninh mạng số 24/2018/QH14</strong> — bảo vệ thông tin cá nhân trên không gian mạng.
          </li>
          <li>
            <strong>Luật Trẻ em số 102/2016/QH13</strong> và <strong>Nghị định 56/2017/NĐ-CP</strong> — quyền bí mật đời
            sống riêng tư và bảo vệ trẻ em trên môi trường mạng.
          </li>
          <li>
            <strong>Luật Bảo vệ quyền lợi người tiêu dùng số 19/2023/QH15</strong> — bảo vệ thông tin của người tiêu
            dùng.
          </li>
          <li>
            <strong>Luật Giao dịch điện tử số 20/2023/QH15</strong> — giao dịch và chứng từ điện tử.
          </li>
          <li>
            <strong>Bộ luật Dân sự số 91/2015/QH13</strong> — quyền về đời sống riêng tư, bí mật cá nhân và bồi thường
            thiệt hại.
          </li>
          <li>
            <strong>Bộ luật Hình sự số 100/2015/QH13</strong> (sửa đổi, bổ sung năm 2017) — Điều 288, Điều 291.
          </li>
        </ul>
        <p>
          <strong>Lưu ý:</strong> Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân đã hết hiệu lực và được thay thế bởi
          Nghị định 356/2025/NĐ-CP kể từ ngày 01/01/2026. Nhiều tài liệu hướng dẫn trên mạng vẫn dẫn chiếu văn bản cũ.
        </p>
      </>
    ),
  },
];

export function PrivacyPage() {
  return (
    <LegalPage
      title="Chính sách quyền riêng tư và bảo vệ dữ liệu cá nhân"
      lede="Chúng tôi cam kết không thu thập, không sử dụng và không mua bán dữ liệu cá nhân vì bất kỳ mục đích trái pháp luật nào. Trang này nói rõ chúng tôi giữ dữ liệu gì của bạn, vì sao, trong bao lâu — kèm điều luật tương ứng để bạn tự kiểm chứng."
      effectiveDate={EFFECTIVE_DATE}
      updatedDate={UPDATED_DATE}
      version={VERSION}
      sections={SECTIONS}
    />
  );
}

export default PrivacyPage;
