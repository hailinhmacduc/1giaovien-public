import type { ExtractedPdfPage, PageTextAssessment } from "./page-types.js";

const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;
const WHITESPACE = /\s/u;
const MOJIBAKE = /(?:Ã|Â|Ä|Æ|áº|á»|â|ï¿½)/gu;

export function assessPageText(page: Pick<ExtractedPdfPage, "text" | "blocks" | "width" | "height">): PageTextAssessment {
  const text = page.text.trim();
  const replacementCharCount = [...text].filter((character) => character === "�").length;
  const mojibakeCount = text.match(MOJIBAKE)?.length ?? 0;
  const nonWhitespaceCharacters = [...text].filter((character) => !WHITESPACE.test(character));
  const letterOrNumberCount = nonWhitespaceCharacters.filter((character) => LETTER_OR_NUMBER.test(character)).length;
  const letterRatio = nonWhitespaceCharacters.length === 0 ? 0 : letterOrNumberCount / nonWhitespaceCharacters.length;

  if (!text) return { needsOcr: true, reason: "empty", letterRatio, replacementCharCount, mojibakeCount };
  if (letterOrNumberCount < 40) return { needsOcr: true, reason: "too_short", letterRatio, replacementCharCount, mojibakeCount };
  if (replacementCharCount >= 2) return { needsOcr: true, reason: "replacement_chars", letterRatio, replacementCharCount, mojibakeCount };
  if (mojibakeCount >= 2) return { needsOcr: true, reason: "mojibake", letterRatio, replacementCharCount, mojibakeCount };
  const pageArea = page.width * page.height;
  const singleBlockArea = page.blocks.length === 1 ? page.blocks[0]!.width * page.blocks[0]!.height : 0;
  if (page.blocks.length === 1 && letterOrNumberCount < 120
    && Number.isFinite(pageArea) && pageArea > 0
    && singleBlockArea / pageArea < 0.15) {
    return { needsOcr: true, reason: "sparse_layout", letterRatio, replacementCharCount, mojibakeCount };
  }
  if (letterRatio < 0.45) return { needsOcr: true, reason: "low_letter_ratio", letterRatio, replacementCharCount, mojibakeCount };
  return { needsOcr: false, reason: "text_layer_ok", letterRatio, replacementCharCount, mojibakeCount };
}
