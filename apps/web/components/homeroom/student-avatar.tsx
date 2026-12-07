"use client";

import { useEffect, useState } from "react";
import { avatarKeyFor, type StudentGender } from "@soanday/domain";

/**
 * Ảnh vẽ tay của một học sinh — tranh màu nước chibi trong
 * `public/homeroom/kid-*.webp`, chọn theo id nên một em ở màn nào cũng cùng
 * một ảnh, và luôn đúng giới tính em đó (`packages/domain/src/homeroom/appearance.ts`).
 *
 * Không tải ảnh chụp thật: giáo viên không phải xin phép từng gia đình, và
 * không có ảnh trẻ em nào rời khỏi trường.
 *
 * Bộ tranh nằm trong `public/` nên gần như không thể thiếu; nhưng nếu một tệp
 * lỗi thì thà hiện chữ cái đầu tên còn hơn một ô vỡ ảnh giữa danh sách lớp.
 */

type AvatarSize = "sm" | "md" | "lg" | "xl";

const SIZE_PX: Record<AvatarSize, number> = { sm: 32, md: 40, lg: 56, xl: 88 };

function initial(name: string | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/u).filter(Boolean);
  return (parts[parts.length - 1]?.[0] ?? "?").toLocaleUpperCase("vi-VN");
}

export function StudentAvatar({
  seed,
  name,
  gender = null,
  size = "md",
  className = "",
}: {
  seed: string;
  name?: string;
  gender?: StudentGender;
  size?: AvatarSize;
  className?: string;
}) {
  const key = avatarKeyFor(seed, gender);
  const px = SIZE_PX[size];
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [key]);

  if (broken) {
    return (
      <span
        role="img"
        aria-label={name ?? "Học sinh"}
        title={name}
        className={`hr-av inline-flex items-center justify-center font-semibold text-ink-700 ${className}`}
        style={{ width: px, height: px, fontSize: Math.round(px * 0.42) }}
      >
        {initial(name)}
      </span>
    );
  }

  return (
    <img
      className={`hr-av ${className}`}
      src={`/homeroom/${key}.webp`}
      width={px}
      height={px}
      style={{ width: px, height: px }}
      loading="lazy"
      decoding="async"
      alt={name ? `Ảnh vẽ em ${name}` : "Ảnh vẽ học sinh"}
      title={name}
      onError={() => setBroken(true)}
    />
  );
}
