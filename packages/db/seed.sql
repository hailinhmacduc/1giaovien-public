insert into education_levels (code, name_vi) values
  ('primary','Tiểu học'), ('lower_secondary','THCS'), ('upper_secondary','THPT')
on conflict do nothing;

insert into grades (id, education_level_code, name_vi) values
  (1,'primary','Lớp 1'),(2,'primary','Lớp 2'),(3,'primary','Lớp 3'),(4,'primary','Lớp 4'),(5,'primary','Lớp 5'),
  (6,'lower_secondary','Lớp 6'),(7,'lower_secondary','Lớp 7'),(8,'lower_secondary','Lớp 8'),(9,'lower_secondary','Lớp 9'),
  (10,'upper_secondary','Lớp 10'),(11,'upper_secondary','Lớp 11'),(12,'upper_secondary','Lớp 12')
on conflict do nothing;

insert into subjects (id, name_vi, slug) values
  ('11111111-1111-1111-1111-111111111111','Toán','toan'),
  ('22222222-2222-2222-2222-222222222222','Ngữ văn','ngu-van'),
  ('33333333-3333-3333-3333-333333333333','Tiếng Việt','tieng-viet')
on conflict do nothing;

insert into curriculum_outcomes (grade_id, subject_id, code, text_vi, tags) values
  (3,'11111111-1111-1111-1111-111111111111','T3.PC.1','Thực hiện được phép cộng các số có ba chữ số trong phạm vi 1000.', '{"phep-cong"}'),
  (3,'11111111-1111-1111-1111-111111111111','T3.PC.2','Vận dụng phép cộng để giải quyết vấn đề đơn giản trong cuộc sống.', '{"van-dung"}')
on conflict do nothing;

-- 0072 is applied before this seed file on a clean local reset.  Older
-- migration-runner fixtures intentionally seed before 0072, so guard the
-- additive taxonomy seed until its table exists.
do $$
begin
  if to_regclass('public.grade_subject_catalog') is not null then
    execute $sql$
      insert into public.grade_subject_catalog (grade_id, subject_id, education_level, curriculum_version)
      select g.id,
             s.id,
             case g.education_level_code
               when 'primary' then 'PRIMARY'
               when 'lower_secondary' then 'LOWER_SECONDARY'
               when 'upper_secondary' then 'UPPER_SECONDARY'
             end,
             'default'
        from public.grades g
        cross join public.subjects s
      on conflict (grade_id, subject_id, curriculum_version) do nothing
    $sql$;

    execute $sql$
      insert into public.grade_subject_catalog (grade_id, subject_id, education_level, curriculum_version)
      select distinct g.id,
             outcome.subject_id,
             case g.education_level_code
               when 'primary' then 'PRIMARY'
               when 'lower_secondary' then 'LOWER_SECONDARY'
               when 'upper_secondary' then 'UPPER_SECONDARY'
             end,
             'default'
        from public.curriculum_outcomes outcome
        join public.grades g on g.id = outcome.grade_id
      on conflict (grade_id, subject_id, curriculum_version) do nothing
    $sql$;
  end if;
end
$$;
