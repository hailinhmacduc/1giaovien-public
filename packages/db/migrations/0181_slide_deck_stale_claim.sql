-- Gỡ kẹt deck đứng mãi ở 'composing'.
--
-- `claim_slide_deck_compose` (0180) chỉ nhận 'awaiting_review'/'ready'/'failed'.
-- Nếu worker chết GIỮA lúc dựng — một lượt deploy Coolify rơi vào đúng 60-120
-- giây chạy AI là chuyện thường ngày — thì hàng `slide_decks` nằm lại ở
-- 'composing', derivative nằm lại ở 'processing', màn hình hiện "Đang tạo…"
-- vĩnh viễn, và `patchSlideDeckSlide` từ chối mọi chỉnh sửa vì nó đòi
-- 'ready'/'failed'. BullMQ có thử lại job thì claim vẫn trả false rồi đứng im.
--
-- `processing_started_at` đã được ghi từ 0180 nhưng CHƯA AI ĐỌC. Đây là chỗ
-- đọc nó: một deck đang 'composing' quá 15 phút chắc chắn không còn worker nào
-- giữ (compose lâu nhất ước tính 120 giây, gấp hơn 7 lần biên), nên cho claim
-- lại. `processing_token` bị ghi đè nên nếu worker cũ có sống dậy thì nó cũng
-- không còn là chủ.
--
-- Viết thành migration MỚI chứ không sửa 0180: phải coi như 0180 đã được áp ở
-- đâu đó (`verifyLedger` so cả checksum theo vị trí, sửa file đã áp là làm lệch
-- sổ).
create or replace function public.claim_slide_deck_compose(p_deck_id uuid, p_token uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_claimed integer;
begin
  update public.slide_decks
     set status = 'composing', processing_token = p_token, processing_started_at = now(),
         updated_at = now(), error_code = null
   where id = p_deck_id
     and (
       status in ('awaiting_review','ready','failed')
       or (status = 'composing' and processing_started_at < now() - interval '15 minutes')
     )
  returning 1 into v_claimed;
  return coalesce(v_claimed, 0) = 1;
end;
$$;

revoke all on function public.claim_slide_deck_compose(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_slide_deck_compose(uuid, uuid) to service_role, postgres;

notify pgrst, 'reload schema';
