import type { ReactNode } from "react";

/**
 * Tiêu đề chung cho mọi màn trong một lớp: tranh vẽ nhỏ, tên màn, một dòng nói
 * rõ đang xem cái gì, và chỗ đặt nút hành động.
 *
 * Mỗi màn tự viết tiêu đề theo một kiểu thì mười lăm màn ra mười lăm dáng, và
 * giáo viên phải tìm lại bằng mắt mỗi lần đổi chức năng. Một khối duy nhất giữ
 * cho tên màn và nút hành động luôn nằm đúng chỗ cũ.
 *
 * `spot` là tên tệp trong `public/homeroom/` (không có đuôi). Tranh thuần trang
 * trí nên `alt` rỗng — mọi thông tin đã nằm trong phần chữ ngay cạnh.
 */
export function ScreenHeader({
  spot,
  title,
  description,
  actions,
}: {
  spot: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="hr-screen-head">
      <div className="hr-screen-title">
        <img className="hr-spot" src={`/homeroom/${spot}.webp`} alt="" aria-hidden="true" width={52} height={52} />
        <div>
          <h1>{title}</h1>
          {description ? <p>{description}</p> : null}
        </div>
      </div>
      {actions ? <div className="hr-screen-actions">{actions}</div> : null}
    </header>
  );
}
