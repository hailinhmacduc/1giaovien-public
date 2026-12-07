"use client";

import React from "react";

/**
 * Circular quality-score gauge for the inspector. Draws an SVG ring filled to
 * `score`/100 in the band colour, with the band label centred inside it. The
 * numeric score sits alongside in the inspector, not in here.
 *
 * `color` is a raw hex (matching the dashboard's accent convention) rather
 * than a Tailwind token because SVG `stroke` needs a concrete value.
 */
export function ScoreGauge({
  score,
  band,
  color,
}: {
  score: number;
  band: string;
  color: string;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const size = 84;
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const filled = (clamped / 100) * circumference;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--canvas-200)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference}`}
        />
      </svg>
      <span
        className="absolute inset-0 flex items-center justify-center text-center text-xs font-semibold leading-tight"
        style={{ color }}
      >
        {band}
      </span>
    </div>
  );
}
