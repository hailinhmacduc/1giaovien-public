import React, { type HTMLAttributes } from "react";

/**
 * The one Đông Sơn motif set for the whole product — dashboard hero, sidebar,
 * card decor and the ambient layer behind every feature page all draw from
 * here, so a screen never mixes motif families.
 *
 * Each motif ships as a greyscale PNG *mask* under `/public/motifs`, not as a
 * colour image. The element paints `currentColor` and the mask carves the
 * motif out of it, which means:
 *   - every placement tints from an ordinary Tailwind `text-*` colour, the way
 *     the previous inline-SVG motifs did;
 *   - the source art's cut-out background can't bleed a matte fringe, because
 *     its RGB channels are discarded entirely;
 *   - one file serves both the 11%-opacity watermarks and the solid gold birds
 *     in the hero.
 *
 * Motifs are decorative only and always `aria-hidden`.
 */

export type MotifName = "drum" | "lotus" | "crane" | "chim-lac";

/** Intrinsic ratio of each mask, so `h-16 w-auto` sizes the box correctly. */
const MOTIF_RATIO: Record<MotifName, string> = {
  drum: "1 / 1",
  lotus: "633 / 640",
  crane: "640 / 563",
  "chim-lac": "760 / 410",
};

export type MotifProps = HTMLAttributes<HTMLDivElement> & { name: MotifName };

/**
 * A single motif, tinted by the current text colour. Size it with Tailwind
 * (`h-96 w-96`, or `h-16 w-auto` to keep the artwork's own proportions).
 */
export function Motif({ name, className = "", style, ...props }: MotifProps) {
  return (
    <div
      aria-hidden="true"
      className={`motif ${className}`}
      style={
        {
          "--motif": `url(/motifs/${name}.png)`,
          aspectRatio: MOTIF_RATIO[name],
          ...style,
        } as React.CSSProperties
      }
      {...props}
    />
  );
}

type Preset = Omit<MotifProps, "name">;

/** Ngọc Lũ drum face — the anchor watermark for page and panel backgrounds. */
export function DongSonDrum(props: Preset) {
  return <Motif name="drum" {...props} />;
}

/** Lotus with cloud scrolls — the softer counterweight to the drum. */
export function Lotus(props: Preset) {
  return <Motif name="lotus" {...props} />;
}

/** Ornate gold crane in flight — the feature/hero motif. */
export function Crane(props: Preset) {
  return <Motif name="crane" {...props} />;
}

/** Chim Lạc straight off the drum's rim — the small accent bird. */
export function ChimLac(props: Preset) {
  return <Motif name="chim-lac" {...props} />;
}
