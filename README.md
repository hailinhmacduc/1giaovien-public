# 1giaovien

Ứng dụng hỗ trợ giáo viên soạn giáo án, bài trình chiếu, đề kiểm tra, phiếu học tập, thời khóa biểu và sổ chủ nhiệm. Monorepo gồm web Next.js, worker xử lý hàng đợi Redis và các gói dùng chung. Supabase cung cấp PostgreSQL, đăng nhập và lưu trữ.

## Chạy cục bộ

Cần Node.js 22+, pnpm 9.12, Docker, Supabase CLI và Redis cục bộ.

```bash
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
supabase start
```

Điền URL và khóa dành cho **dự án Supabase cục bộ** vào `.env` theo kết quả của `supabase status`. Đặt cùng cấu hình Supabase trong `apps/web/.env.local` cho Next.js. Đặt `AI_PROVIDER=fake` khi chạy thử và cấu hình `REDIS_URL` trỏ tới Redis cục bộ. Supabase CLI và web mặc định dùng cổng 54321, 54322 và 3000. Chọn cổng riêng nếu máy đang chạy một dự án khác.

```bash
pnpm db:reset
pnpm dev
```

`pnpm db:reset` tạo lại schema ứng dụng trong database cục bộ. Dùng một instance riêng cho bản này. Mở [ứng dụng cục bộ](http://localhost:3000). Chạy `pnpm worker:dev` trong terminal thứ hai nếu cần xử lý hàng đợi.

Tài khoản quản trị do người cài đặt tạo và xác nhận trong Supabase Auth. Đặt `DATABASE_URL` trong môi trường terminal trỏ đến database vừa cài. Sau đó, quản trị viên database chạy lệnh sau với email của tài khoản đã xác nhận.

```bash
psql "$DATABASE_URL" -v admin_email='admin@example.test' -f packages/db/scripts/bootstrap-admin.sql
```

## Kiểm tra

```bash
pnpm -r typecheck
pnpm exec vitest run --exclude '**/*.int.test.*'
pnpm --filter @soanday/web build
```

Kiểm thử tích hợp và trình duyệt dùng Supabase/Redis riêng. Fixture Store yêu cầu đặt `E2E_ROOT_ADMIN_EMAIL` thành email quản trị của database kiểm thử. Tính năng AI thật, thanh toán, OAuth, email và bot dùng cấu hình của từng bản cài. Các bộ phông kèm theo có thông báo giấy phép trong thư mục tài sản tương ứng.
