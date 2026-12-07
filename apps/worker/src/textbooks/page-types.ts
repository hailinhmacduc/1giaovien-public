export interface TextBlock {
  /**
   * Axis-aligned text advance bbox in PDF.js viewport coordinates.
   * `x`/`y` are the top-left edge in a top-origin page coordinate system;
   * `width`/`height` are non-negative. The bbox is derived by transforming
   * all four corners of the TextItem width/height rectangle, not its baseline.
   */
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontName: string | null;
}

export interface ExtractedPdfPage {
  pdfPageNumber: number;
  width: number;
  height: number;
  text: string;
  blocks: TextBlock[];
}

export interface ExtractedPdfPages {
  pages: ExtractedPdfPage[];
}

export interface RenderedPdfPage {
  png: Buffer;
  pageWidth: number;
  pageHeight: number;
  pixelWidth: number;
  pixelHeight: number;
  scale: number;
}

export interface PageTextAssessment {
  needsOcr: boolean;
  reason: "empty" | "too_short" | "replacement_chars" | "mojibake" | "sparse_layout" | "low_letter_ratio" | "text_layer_ok";
  letterRatio: number;
  replacementCharCount: number;
  mojibakeCount: number;
}
