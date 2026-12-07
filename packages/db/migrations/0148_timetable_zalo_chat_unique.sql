-- Một tài khoản Zalo chỉ phục vụ đúng một tài khoản 1giaovien.
--
-- Vì sao cần ràng buộc ở tầng dữ liệu chứ không chỉ kiểm trong ứng dụng:
-- `zalo-link-reconciler` có kiểm trước khi ghi và trả lời giáo viên một câu
-- giải thích tử tế, nhưng phép kiểm đó là đọc-rồi-ghi, không nguyên tử. Hai
-- tin nhắn tới sát nhau từ cùng một Zalo (hai tài khoản khác nhau nhắn mã gần
-- như đồng thời) đều thấy "chưa ai chiếm" rồi cùng ghi. Ràng buộc này là chỗ
-- duy nhất chặn được trường hợp đó.
--
-- Hậu quả nếu không có: hai giáo viên nối chung một Zalo sẽ nhận bản tin của
-- cả hai vào cùng một hộp thoại, không phân biệt được tiết nào của ai — và cả
-- hai vẫn tin rằng lịch mình đang đúng.

-- Dọn trùng trước khi tạo ràng buộc, giữ lại liên kết được tạo SỚM NHẤT cho
-- mỗi `chat_id`: người nối trước là người đang thực sự dùng, người nối sau chỉ
-- vừa chiếm chỗ. Bảng này mới ra đời nên trong thực tế gần như luôn rỗng ở
-- bước này; câu lệnh tồn tại để migration chạy được trên mọi môi trường.
delete from public.timetable_zalo_links a
using public.timetable_zalo_links b
where a.chat_id = b.chat_id
  and (a.linked_at, a.id) > (b.linked_at, b.id);

alter table public.timetable_zalo_links
  add constraint timetable_zalo_links_chat_id_key unique (chat_id);
