-- Số ĐĐGtx của TT22 suy ra từ số tiết/năm, không cho giáo viên nhập tay
-- (`resolveTxCount` trong packages/domain/src/homeroom/gradebook-policy.ts).
-- Bảng `homeroom_subject_policies` (tạo ở 0050) chưa từng được seed nên mọi môn
-- rơi về mặc định 35 tiết ⇒ chỉ 2 cột TX. Toán/Ngữ văn/KHTN lớp 6–9 phải có 4.
--
-- Số tiết/năm dưới đây theo Chương trình GDPT 2018 (35 tuần thực học). Các môn
-- đánh giá bằng nhận xét (Giáo dục thể chất, Âm nhạc, Mĩ thuật, Hoạt động trải
-- nghiệm) đặt REMARK_ONLY đúng Điều 5 Thông tư 22.

insert into public.homeroom_subject_policies (education_level, grade_level, subject_id, annual_periods, assessment_mode)
select seed.education_level, grades.grade_level, s.id, seed.annual_periods, seed.assessment_mode
from (
  values
    ('LOWER_SECONDARY', 'ngu-van',                140, 'NUMERIC'),
    ('LOWER_SECONDARY', 'toan',                   140, 'NUMERIC'),
    ('LOWER_SECONDARY', 'tieng-anh',              105, 'NUMERIC'),
    ('LOWER_SECONDARY', 'khoa-hoc-tu-nhien',      140, 'NUMERIC'),
    ('LOWER_SECONDARY', 'lich-su-va-dia-li',      105, 'NUMERIC'),
    ('LOWER_SECONDARY', 'giao-duc-cong-dan',       35, 'NUMERIC'),
    ('LOWER_SECONDARY', 'cong-nghe',               35, 'NUMERIC'),
    ('LOWER_SECONDARY', 'tin-hoc',                 35, 'NUMERIC'),
    ('LOWER_SECONDARY', 'giao-duc-the-chat',       70, 'REMARK_ONLY'),
    ('LOWER_SECONDARY', 'am-nhac',                 35, 'REMARK_ONLY'),
    ('LOWER_SECONDARY', 'mi-thuat',                35, 'REMARK_ONLY'),
    ('LOWER_SECONDARY', 'hoat-dong-trai-nghiem',  105, 'REMARK_ONLY')
) as seed(education_level, slug, annual_periods, assessment_mode)
cross join (values ('6'), ('7'), ('8'), ('9')) as grades(grade_level)
join public.subjects s on s.slug = seed.slug
on conflict (education_level, grade_level, subject_id, policy_version)
do update set annual_periods = excluded.annual_periods, assessment_mode = excluded.assessment_mode;

-- Công nghệ lớp 8 là 52 tiết/năm (1,5 tiết/tuần) nên chỉ 3 ĐĐGtx.
update public.homeroom_subject_policies
   set annual_periods = 52
 where education_level = 'LOWER_SECONDARY'
   and grade_level = '8'
   and subject_id = (select id from public.subjects where slug = 'cong-nghe');

insert into public.homeroom_subject_policies (education_level, grade_level, subject_id, annual_periods, assessment_mode)
select seed.education_level, grades.grade_level, s.id, seed.annual_periods, seed.assessment_mode
from (
  values
    ('UPPER_SECONDARY', 'ngu-van',                        105, 'NUMERIC'),
    ('UPPER_SECONDARY', 'toan',                           105, 'NUMERIC'),
    ('UPPER_SECONDARY', 'tieng-anh',                      105, 'NUMERIC'),
    ('UPPER_SECONDARY', 'lich-su',                         52, 'NUMERIC'),
    ('UPPER_SECONDARY', 'dia-li',                          70, 'NUMERIC'),
    ('UPPER_SECONDARY', 'vat-li',                          70, 'NUMERIC'),
    ('UPPER_SECONDARY', 'hoa-hoc',                         70, 'NUMERIC'),
    ('UPPER_SECONDARY', 'sinh-hoc',                        70, 'NUMERIC'),
    ('UPPER_SECONDARY', 'giao-duc-kinh-te-va-phap-luat',   70, 'NUMERIC'),
    ('UPPER_SECONDARY', 'cong-nghe',                       70, 'NUMERIC'),
    ('UPPER_SECONDARY', 'tin-hoc',                         70, 'NUMERIC'),
    ('UPPER_SECONDARY', 'giao-duc-the-chat',               70, 'REMARK_ONLY'),
    ('UPPER_SECONDARY', 'am-nhac',                         70, 'REMARK_ONLY'),
    ('UPPER_SECONDARY', 'mi-thuat',                        70, 'REMARK_ONLY'),
    ('UPPER_SECONDARY', 'hoat-dong-trai-nghiem',          105, 'REMARK_ONLY')
) as seed(education_level, slug, annual_periods, assessment_mode)
cross join (values ('10'), ('11'), ('12')) as grades(grade_level)
join public.subjects s on s.slug = seed.slug
on conflict (education_level, grade_level, subject_id, policy_version)
do update set annual_periods = excluded.annual_periods, assessment_mode = excluded.assessment_mode;

notify pgrst, 'reload schema';
