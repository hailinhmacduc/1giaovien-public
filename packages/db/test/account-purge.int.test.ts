import { config } from "dotenv";
import { existsSync } from "node:fs";

const localEnvPath = [
  new URL("../../../.env", import.meta.url).pathname,
  new URL("../../../../../.env", import.meta.url).pathname,
].find(existsSync);
if (localEnvPath) config({ path: localEnvPath });

import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
const { admin, makeTeacher } = await import("./helpers.js");

const databaseUrl = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = new pg.Pool({ connectionString: databaseUrl });
const organizationIds: string[] = [];
const userIds: string[] = [];

async function createTeacher(label: string) {
  const teacher = await makeTeacher(`account_purge_${label}_${Date.now()}_${crypto.randomUUID()}@t.test`);
  organizationIds.push(teacher.orgId);
  userIds.push(teacher.userId);
  return teacher;
}

afterAll(async () => {
  // Purge tests delete their own rows, so ignore whatever is already gone.
  if (organizationIds.length > 0) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
  await sql.end();
});

describe("account deletion requests", () => {
  it("chỉ cho service role đọc ghi và biến mất cùng tài khoản", async () => {
    const teacher = await createTeacher("queue");

    const rls = await sql.query<{ relrowsecurity: boolean }>(
      "select relrowsecurity from pg_class where oid = 'public.account_deletion_requests'::regclass",
    );
    expect(rls.rows[0]?.relrowsecurity).toBe(true);

    const policies = await sql.query("select policyname from pg_policies where tablename = 'account_deletion_requests'");
    expect(policies.rowCount).toBe(0);

    const inserted = await admin.from("account_deletion_requests").insert({
      user_id: teacher.userId,
      requested_by: teacher.userId,
      purge_after: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    }).select().single();
    expect(inserted.error).toBeNull();

    // Ở đây chỉ khẳng định hợp đồng schema: hàng chờ phải đi theo auth.users.
    // Không xóa thật được vì tài khoản mới nào cũng có sẵn hàng subscriptions
    // chặn — chính vấn đề mà admin_purge_account sinh ra để giải, nên hành vi
    // thật được kiểm chứng end-to-end ở test của hàm đó.
    const cascade = await sql.query<{ confdeltype: string }>(
      `select con.confdeltype
         from pg_constraint con
         join pg_class child on child.oid = con.conrelid
        where con.contype = 'f'
          and child.relname = 'account_deletion_requests'
          and con.conname like '%user_id%'`,
    );
    expect(cascade.rows.map((row) => row.confdeltype)).toContain("c");
  });
});

describe("account storage inventory", () => {
  it("chỉ liệt kê file thuộc về tài khoản", async () => {
    const teacher = await createTeacher("storage");
    const material = await admin.from("source_documents").insert({
      organization_id: teacher.orgId,
      uploaded_by_user_id: teacher.userId,
      filename: "bai-giang.pdf",
      mime_type: "application/pdf",
      size_bytes: 1024,
      storage_path: `${teacher.orgId}/bai-giang.pdf`,
      status: "ready",
    }).select().single();
    expect(material.error).toBeNull();

    const listed = await admin.rpc("admin_account_storage_objects", { p_user_id: teacher.userId });
    expect(listed.error).toBeNull();
    expect(listed.data).toContainEqual({ bucket_id: "materials", storage_path: `${teacher.orgId}/bai-giang.pdf` });
  });

  // Luật "thành viên cuối cùng" được soi qua hành vi quan sát được của RPC công
  // khai, không gọi thẳng hàm private: hàm đó cố ý không cấp quyền cho ai.
  it("thôi nhận ảnh học sinh của tổ chức ngay khi có đồng nghiệp thứ hai", async () => {
    const owner = await createTeacher("sole_owner");
    const mate = await createTeacher("sole_mate");
    const photoPath = `${owner.orgId}/hoc-sinh.jpg`;
    const student = await admin.from("homeroom_students").insert({
      organization_id: owner.orgId,
      student_code: `HS-${Date.now()}`,
      full_name: "Nguyễn Văn A",
      photo_path: photoPath,
    }).select().single();
    expect(student.error).toBeNull();

    const alone = await admin.rpc("admin_account_storage_objects", { p_user_id: owner.userId });
    expect(alone.data).toContainEqual({ bucket_id: "homeroom", storage_path: photoPath });

    const joined = await admin.from("organization_members").insert({
      organization_id: owner.orgId,
      user_id: mate.userId,
      role: "teacher",
    });
    expect(joined.error).toBeNull();

    const shared = await admin.rpc("admin_account_storage_objects", { p_user_id: owner.userId });
    expect(shared.data).not.toContainEqual({ bucket_id: "homeroom", storage_path: photoPath });
  });
});

const LESSON_FIXTURE = {
  education_level_code: "primary",
  grade_id: 2,
  subject_id: "11111111-1111-1111-1111-111111111111",
  duration_minutes: 45,
};

async function rootAdmin(): Promise<string> {
  const row = await sql.query<{ user_id: string }>("select user_id from private.platform_root_admin where singleton");
  return row.rows[0]!.user_id;
}

describe("admin_purge_account", () => {
  it("giữ lịch sử mã đã kích hoạt khi xóa người đã dùng mã", async () => {
    const connection = await sql.connect();
    const userId = crypto.randomUUID();
    const codeHash = crypto.randomUUID().replaceAll("-", "").repeat(2);
    try {
      await connection.query("begin");
      await connection.query("insert into auth.users (id, email) values ($1, $2)", [userId, `purge-${userId}@t.test`]);
      await connection.query(
        "insert into public.account_activation_codes (code_hash, plan, duration_days, status, redeemed_at, redeemed_by) values ($1, 'pro', 30, 'redeemed', now(), $2)",
        [codeHash, userId],
      );

      await connection.query("select public.admin_purge_account($1)", [userId]);

      const code = await connection.query<{ status: string; redeemed_at: Date | null; redeemed_by: string | null }>(
        "select status, redeemed_at, redeemed_by from public.account_activation_codes where code_hash = $1",
        [codeHash],
      );
      expect(code.rows[0]).toEqual({ status: "redeemed", redeemed_at: expect.any(Date), redeemed_by: null });
    } finally {
      await connection.query("rollback");
      connection.release();
    }
  });

  it("xóa sạch dữ liệu riêng nhưng giao mẫu công khai cho quản trị gốc", async () => {
    const teacher = await createTeacher("purge");
    const plan = await admin.from("lesson_plans").insert({
      ...LESSON_FIXTURE,
      organization_id: teacher.orgId,
      owner_user_id: teacher.userId,
      title: "Giáo án riêng",
    }).select().single();
    expect(plan.error).toBeNull();

    const shared = await admin.from("lesson_templates").insert({
      ...LESSON_FIXTURE,
      organization_id: teacher.orgId,
      owner_user_id: teacher.userId,
      name: "Mẫu chia sẻ",
      visibility: "PUBLIC",
    }).select().single();
    expect(shared.error).toBeNull();

    const purged = await admin.rpc("admin_purge_account", { p_user_id: teacher.userId });
    expect(purged.error).toBeNull();

    const plansLeft = await admin.from("lesson_plans").select("id").eq("id", plan.data!.id);
    expect(plansLeft.data).toEqual([]);

    const sharedLeft = await admin.from("lesson_templates").select("owner_user_id").eq("id", shared.data!.id).maybeSingle();
    expect(sharedLeft.data?.owner_user_id).toBe(await rootAdmin());

    const authLeft = await sql.query("select 1 from auth.users where id = $1", [teacher.userId]);
    expect(authLeft.rowCount).toBe(0);
  });

  it("giữ nguyên dữ liệu tổ chức khi còn đồng nghiệp", async () => {
    const owner = await createTeacher("team_owner");
    const mate = await createTeacher("team_mate");
    const joined = await admin.from("organization_members").insert({
      organization_id: owner.orgId,
      user_id: mate.userId,
      role: "teacher",
    });
    expect(joined.error).toBeNull();

    const student = await admin.from("homeroom_students").insert({
      organization_id: owner.orgId,
      student_code: `HS-${Date.now()}`,
      full_name: "Nguyễn Văn A",
    }).select().single();
    expect(student.error).toBeNull();

    const first = await admin.rpc("admin_purge_account", { p_user_id: owner.userId });
    expect(first.error).toBeNull();

    const studentLeft = await admin.from("homeroom_students").select("id").eq("id", student.data!.id);
    expect(studentLeft.data).toHaveLength(1);
    const orgLeft = await admin.from("organizations").select("id").eq("id", owner.orgId);
    expect(orgLeft.data).toHaveLength(1);

    const second = await admin.rpc("admin_purge_account", { p_user_id: mate.userId });
    expect(second.error).toBeNull();

    const studentGone = await admin.from("homeroom_students").select("id").eq("id", student.data!.id);
    expect(studentGone.data).toEqual([]);
  });

  it("từ chối purge quản trị gốc", async () => {
    const result = await admin.rpc("admin_purge_account", { p_user_id: await rootAdmin() });
    expect(result.error?.message).toContain("admin_purge_root_admin_protected");
  });
});
