"use client";
import React, { useEffect, useState } from "react";
import type { PlanVisual } from "@soanday/ai-contracts/src/preschool.js";
import { illustrationSrc, photoPublicUrl } from "../../lib/preschool/illustrations.js";
import type { LucideIcon } from "../ui/icons.js";

export function PreschoolIllustration({
  name,
  fallback: Fallback,
  size,
}: {
  name: PlanVisual;
  fallback: LucideIcon;
  size: "cover" | "step" | "chip";
}) {
  const [broken, setBroken] = useState(false);
  const identity = typeof name === "object" && name !== null ? name.path : name;
  useEffect(() => setBroken(false), [identity]);
  if (!name || broken) {
    return (
      <span className={`ps-illus ps-illus-${size} ps-illus-fallback`} aria-hidden="true">
        <Fallback />
      </span>
    );
  }
  if (typeof name === "object") {
    return (
      <figure className={`ps-illus-photo ps-illus-photo-${size}`}>
        <img
          className={`ps-illus ps-illus-${size}`}
          src={photoPublicUrl(name.path)}
          alt={name.alt}
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
        />
        <figcaption>Ảnh: {name.photographer} / Pexels</figcaption>
      </figure>
    );
  }
  return (
    <img
      className={`ps-illus ps-illus-${size}`}
      src={illustrationSrc(name)}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
    />
  );
}
