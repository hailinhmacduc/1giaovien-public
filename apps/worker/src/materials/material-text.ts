import { inflateSync } from "node:zlib";
import { TextbookResourceLimitError } from "@soanday/domain";
import * as XLSX from "xlsx";

const MIB = 1024 * 1024;

/**
 * Material uploads are capped while compressed, but PDF/ZIP content can expand
 * dramatically after that boundary. Keep the worker's expansion and text
 * budgets independent from the upload transport limit.
 */
export const MATERIAL_RESOURCE_LIMITS = Object.freeze({
  sourceBytes: 20 * MIB,
  expandedBytes: 64 * MIB,
  pdfFlateStreamBytes: 16 * MIB,
  pdfImageStreamBytes: 16 * MIB,
  pdfTextScanBytes: 64 * MIB,
  pdfTextPieces: 50_000,
  pdfStreams: 2_000,
  pdfScanTokens: 50_000,
  zipEntryBytes: 32 * MIB,
  zipExpandedBytes: 64 * MIB,
  zipEntries: 2_000,
  textBytes: 16 * MIB,
  chunks: 20_000,
});

export class MaterialResourceLimitError extends Error {
  constructor(readonly resource: keyof typeof MATERIAL_RESOURCE_LIMITS) {
    super(`resource_limit_exceeded:${resource}`);
    this.name = "MaterialResourceLimitError";
  }
}

export interface ZipTextFile {
  async(type: "string"): Promise<string>;
}

export interface ZipLike {
  file(path: string): ZipTextFile | null | Promise<ZipTextFile | null>;
  files?: Record<string, ZipEntryLike>;
}

export interface ZipEntryLike {
  dir?: boolean;
  _data?: { uncompressedSize?: number };
}

export interface MaterialTextPage {
  text: string;
  pageNumber: number | null;
}

export interface MaterialTextChunk {
  text: string;
  pageStart: number | null;
  pageEnd: number | null;
}

export function extractPdfText(buffer: Buffer): string {
  assertMaterialSourceBytes(buffer.byteLength);
  const raw = buffer.toString("latin1");
  const streams = [raw, ...inflatePdfStreams(raw)];
  const pieces: string[] = [];
  let textBytes = 0;
  let textPieces = 0;
  const scanBudget = { used: 0 };
  const addPiece = (piece: string) => {
    textPieces += 1;
    if (textPieces > MATERIAL_RESOURCE_LIMITS.pdfTextPieces) throw new MaterialResourceLimitError("pdfTextPieces");
    textBytes += Buffer.byteLength(piece, "utf8");
    if (textBytes > MATERIAL_RESOURCE_LIMITS.textBytes) throw new MaterialResourceLimitError("textBytes");
    pieces.push(piece);
  };
  for (const stream of streams) scanPdfTextOperators(stream, addPiece, scanBudget);
  return pieces.join(" ").replace(/\s+/g, " ").trim();
}

function scanPdfTextOperators(stream: string, addPiece: (piece: string) => void, budget: { used: number }): void {
  let cursor = 0;
  while (cursor < stream.length) {
    const character = stream[cursor] ?? "";
    if (character === "%") {
      const next = skipPdfComment(stream, cursor);
      consumePdfTextWork(budget, next - cursor);
      cursor = next;
      continue;
    }
    if (character === "<" && stream[cursor + 1] !== "<") {
      const next = skipPdfHex(stream, cursor);
      consumePdfTextWork(budget, next - cursor);
      cursor = next;
      continue;
    }
    if (character === "(") {
      const next = skipPdfLiteral(stream, cursor);
      consumePdfTextWork(budget, next - cursor);
      const operator = skipPdfTriviaForward(stream, next, budget);
      if (next <= stream.length && isPdfTextOperator(stream, operator, "Tj")) addPiece(decodePdfLiteral(stream.slice(cursor + 1, next - 1)));
      cursor = isPdfTextOperator(stream, operator, "Tj") ? operator + 2 : next;
      continue;
    }
    if (character === "[") {
      const array = scanPdfTextArray(stream, cursor, budget);
      const operator = skipPdfTriviaForward(stream, array.end, budget);
      if (array.closed && isPdfTextOperator(stream, operator, "TJ")) {
        for (const literal of array.literals) addPiece(decodePdfLiteral(literal));
        cursor = operator + 2;
      } else {
        cursor = array.end;
      }
      continue;
    }
    consumePdfTextWork(budget, 1);
    cursor += 1;
  }
}

function scanPdfTextArray(stream: string, start: number, budget: { used: number }): { end: number; closed: boolean; literals: string[] } {
  const literals: string[] = [];
  let depth = 1;
  let cursor = start + 1;
  consumePdfTextWork(budget, 1);
  while (cursor < stream.length && depth > 0) {
    const character = stream[cursor] ?? "";
    if (character === "%") { const next = skipPdfComment(stream, cursor); consumePdfTextWork(budget, next - cursor); cursor = next; continue; }
    if (character === "<" && stream[cursor + 1] !== "<") { const next = skipPdfHex(stream, cursor); consumePdfTextWork(budget, next - cursor); cursor = next; continue; }
    if (character === "(") {
      const next = skipPdfLiteral(stream, cursor);
      consumePdfTextWork(budget, next - cursor);
      if (next <= stream.length && stream[next - 1] === ")") {
        if (literals.length >= MATERIAL_RESOURCE_LIMITS.pdfTextPieces) throw new MaterialResourceLimitError("pdfTextPieces");
        literals.push(stream.slice(cursor + 1, next - 1));
      }
      cursor = next;
      continue;
    }
    consumePdfTextWork(budget, 1);
    if (character === "[") depth += 1;
    if (character === "]") depth -= 1;
    cursor += 1;
  }
  return { end: cursor, closed: depth === 0, literals };
}

function skipPdfTriviaForward(value: string, start: number, budget: { used: number }): number {
  let cursor = start;
  while (cursor < value.length) {
    if (isPdfWhitespace(value[cursor] ?? "")) { consumePdfTextWork(budget, 1); cursor += 1; continue; }
    if (value[cursor] === "%") { const next = skipPdfComment(value, cursor); consumePdfTextWork(budget, next - cursor); cursor = next; continue; }
    break;
  }
  return cursor;
}

function isPdfTextOperator(value: string, offset: number, operator: "Tj" | "TJ"): boolean {
  const after = value[offset + operator.length] ?? "";
  return value.slice(offset, offset + operator.length) === operator && (!after || isPdfDelimiter(after));
}

function consumePdfTextWork(budget: { used: number }, amount: number): void {
  budget.used += amount;
  if (budget.used > MATERIAL_RESOURCE_LIMITS.pdfTextScanBytes) throw new MaterialResourceLimitError("pdfTextScanBytes");
}

export async function extractPdfTextPages(buffer: Buffer): Promise<MaterialTextPage[]> {
  assertMaterialSourceBytes(buffer.byteLength);
  // PDF.js has its own page/text limits, while this preflight protects the
  // legacy fallback and any Flate stream it would otherwise inflate eagerly.
  inflatePdfStreams(buffer.toString("latin1"));
  try {
    const { extractPdfPages } = await import("../textbooks/pdf-pages.js");
    const extracted = await extractPdfPages(buffer);
    return extracted.pages.map((page) => ({ text: page.text, pageNumber: page.pdfPageNumber }));
  } catch (error) {
    if (error instanceof MaterialResourceLimitError || error instanceof TextbookResourceLimitError || isTextbookResourceLimitError(error)) throw error;
    // Keep compatibility with small producer PDFs whose literal text streams
    // are extractable even when the file does not contain a complete page tree.
    const fallback = extractPdfText(buffer);
    return fallback ? [{ text: fallback, pageNumber: null }] : [];
  }
}

/**
 * Extract the non-PDF/DOCX formats accepted by the teaching library. The
 * worker still applies the same source/text/chunk budgets after this function
 * returns, and spreadsheet output is deliberately plain text so retrieval
 * does not need to understand workbook-specific markup.
 */
export async function extractMaterialPages(buffer: Buffer, mimeType: string): Promise<MaterialTextPage[]> {
  assertMaterialSourceBytes(buffer.byteLength);
  if (mimeType === "text/plain" || mimeType === "text/csv") {
    const text = new TextDecoder("utf-8").decode(buffer).replace(/\r\n?/g, "\n").trim();
    if (Buffer.byteLength(text, "utf8") > MATERIAL_RESOURCE_LIMITS.textBytes) {
      throw new MaterialResourceLimitError("textBytes");
    }
    return [{ text, pageNumber: null }];
  }
  if (mimeType !== "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" && mimeType !== "application/vnd.ms-excel") {
    throw new Error("unsupported_material_mime");
  }

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer", dense: true, cellText: true, cellDates: false });
  } catch {
    throw new Error("spreadsheet_parse_failed");
  }
  if (workbook.SheetNames.length > MATERIAL_RESOURCE_LIMITS.zipEntries) {
    throw new MaterialResourceLimitError("zipEntries");
  }
  let textBytes = 0;
  return workbook.SheetNames.map((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) return { text: "", pageNumber: null };
    const csv = XLSX.utils.sheet_to_csv(sheet, { FS: "\t", RS: "\n", blankrows: false }).trim();
    const text = csv ? `${sheetName}\n${csv}` : sheetName;
    textBytes += Buffer.byteLength(text, "utf8");
    if (textBytes > MATERIAL_RESOURCE_LIMITS.textBytes) throw new MaterialResourceLimitError("textBytes");
    return { text, pageNumber: null };
  }).filter((page) => page.text.length > 0);
}

function inflatePdfStreams(raw: string): string[] {
  const streams: string[] = [];
  let expandedBytes = 0;
  let cursor = 0;
  const inspectedStreams: PdfStreamRange[] = [];
  while (true) {
    const nextStream = findNextPdfStream(raw, cursor);
    if (!nextStream) break;
    const { streamStart, dictionary } = nextStream;
    if (inspectedStreams.length >= MATERIAL_RESOURCE_LIMITS.pdfStreams) throw new MaterialResourceLimitError("pdfStreams");

    const descriptor = parsePdfStream(raw, dictionary, streamStart);
    inspectedStreams.push({ start: dictionary.start, end: descriptor.afterEndstream });
    if (descriptor.filters[0] === "FlateDecode") {
      const remaining = MATERIAL_RESOURCE_LIMITS.expandedBytes - expandedBytes;
      if (remaining <= 0) throw new MaterialResourceLimitError("expandedBytes");
      let inflated: Buffer;
      try {
        inflated = inflateSync(Buffer.from(raw.slice(descriptor.dataStart, descriptor.dataEnd), "latin1"), {
          maxOutputLength: Math.min(MATERIAL_RESOURCE_LIMITS.pdfFlateStreamBytes, remaining),
        });
      } catch {
        throw new MaterialResourceLimitError("pdfFlateStreamBytes");
      }
      expandedBytes += inflated.byteLength;
      if (inflated.byteLength > MATERIAL_RESOURCE_LIMITS.pdfFlateStreamBytes || expandedBytes > MATERIAL_RESOURCE_LIMITS.expandedBytes) {
        throw new MaterialResourceLimitError("pdfFlateStreamBytes");
      }
      if (descriptor.filters.includes("DCTDecode")) {
        if (inflated.byteLength > MATERIAL_RESOURCE_LIMITS.pdfImageStreamBytes) throw new MaterialResourceLimitError("pdfImageStreamBytes");
      } else {
        streams.push(inflated.toString("latin1"));
      }
    } else if (descriptor.filters.includes("DCTDecode") && descriptor.dataEnd - descriptor.dataStart > MATERIAL_RESOURCE_LIMITS.pdfImageStreamBytes) {
      throw new MaterialResourceLimitError("pdfImageStreamBytes");
    }
    cursor = descriptor.afterEndstream;
  }
  if (hasUninspectedPdfFilter(raw, inspectedStreams)) throw new MaterialResourceLimitError("expandedBytes");
  return streams;
}

type PdfStreamFilter = "FlateDecode" | "DCTDecode";

interface PdfStreamDictionarySpan {
  start: number;
  end: number;
}

interface PdfStreamRange {
  start: number;
  end: number;
}

interface PdfStreamDescriptor {
  dataStart: number;
  dataEnd: number;
  afterEndstream: number;
  filters: PdfStreamFilter[];
}

type PdfDictionaryToken =
  | { kind: "name"; value: string }
  | { kind: "number"; value: string }
  | { kind: "word"; value: string }
  | { kind: "arrayStart" | "arrayEnd" | "dictStart" | "dictEnd" | "literal" | "hex" };

function findNextPdfStream(raw: string, from: number): { streamStart: number; dictionary: PdfStreamDictionarySpan } | null {
  let cursor = from;
  const dictionaries: number[] = [];
  let candidate: PdfStreamDictionarySpan | null = null;
  while (cursor < raw.length) {
    const character = raw[cursor] ?? "";
    if (character === "%") { cursor = skipPdfComment(raw, cursor); continue; }
    if (isPdfWhitespace(character)) { cursor += 1; continue; }
    if (character === "(") { candidate = null; cursor = skipPdfLiteral(raw, cursor); continue; }
    if (character === "<" && raw[cursor + 1] === "<") { candidate = null; dictionaries.push(cursor); cursor += 2; continue; }
    if (character === "<") { candidate = null; cursor = skipPdfHex(raw, cursor); continue; }
    if (character === ">" && raw[cursor + 1] === ">") {
      const start = dictionaries.pop();
      if (start === undefined) throw new MaterialResourceLimitError("expandedBytes");
      if (dictionaries.length === 0) candidate = { start, end: cursor + 2 };
      cursor += 2;
      continue;
    }
    if (character === ">") throw new MaterialResourceLimitError("expandedBytes");
    if (character === "/") {
      candidate = null;
      cursor += 1;
      while (cursor < raw.length && !isPdfDelimiter(raw[cursor] ?? "")) cursor += 1;
      continue;
    }
    if (raw.startsWith("stream", cursor)) {
      const before = cursor === 0 ? "" : raw[cursor - 1] ?? "";
      const after = raw[cursor + "stream".length] ?? "";
      if (candidate && isPdfWhitespace(before) && isPdfWhitespace(after)) return { streamStart: cursor, dictionary: candidate };
      candidate = null;
      cursor += "stream".length;
      continue;
    }
    candidate = null;
    cursor += 1;
  }
  return null;
}

function parsePdfStream(raw: string, dictionary: PdfStreamDictionarySpan, streamStart: number): PdfStreamDescriptor {
  const parsed = parsePdfStreamDictionary(raw.slice(dictionary.start, dictionary.end));
  const dataStart = consumePdfEol(raw, streamStart + "stream".length);
  if (dataStart < 0) throw new MaterialResourceLimitError("expandedBytes");
  const dataEnd = dataStart + parsed.length;
  if (!Number.isSafeInteger(dataEnd) || dataEnd < dataStart || dataEnd > raw.length) {
    throw new MaterialResourceLimitError("expandedBytes");
  }

  let endstreamStart = dataEnd;
  const afterDataEol = consumePdfEol(raw, dataEnd);
  if (afterDataEol >= 0) endstreamStart = afterDataEol;
  if (raw.slice(endstreamStart, endstreamStart + "endstream".length) !== "endstream") {
    throw new MaterialResourceLimitError("expandedBytes");
  }
  const endstreamAfter = endstreamStart + "endstream".length;
  const next = raw[endstreamAfter] ?? "";
  if (next && !isPdfWhitespace(next)) throw new MaterialResourceLimitError("expandedBytes");
  return { dataStart, dataEnd, afterEndstream: endstreamAfter, filters: parsed.filters };
}

function parsePdfStreamDictionary(dictionary: string): { length: number; filters: PdfStreamFilter[] } {
  const tokens = tokenizePdfDictionary(dictionary);
  let length: number | undefined;
  let filters: PdfStreamFilter[] = [];
  const filterNameIndexes = new Set<number>();
  const decodeParmsIndexes: number[] = [];
  let depth = 0;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token?.kind === "dictStart") { depth += 1; continue; }
    if (token?.kind === "dictEnd") { depth -= 1; continue; }
    if (depth !== 1) continue;
    if (!token || token.kind !== "name") continue;
    if (token.value === "Length") {
      if (length !== undefined) throw new MaterialResourceLimitError("expandedBytes");
      const value = tokens[index + 1];
      const following = tokens[index + 2];
      if (value?.kind !== "number" || !/^\d+$/.test(value.value) || !Number.isSafeInteger(Number(value.value))) {
        throw new MaterialResourceLimitError("expandedBytes");
      }
      // A second number after Length is an indirect reference (n 0 R), not
      // the direct integer required by this bounded preflight.
      if (following?.kind === "number" || (following && following.kind !== "name" && following.kind !== "dictEnd")) {
        throw new MaterialResourceLimitError("expandedBytes");
      }
      length = Number(value.value);
    } else if (token.value === "Filter") {
      if (filters.length > 0) throw new MaterialResourceLimitError("expandedBytes");
      const parsed = parseDirectPdfFilters(tokens, index + 1);
      const following = tokens[parsed.endIndex];
      if (following && following.kind !== "name" && following.kind !== "dictEnd") throw new MaterialResourceLimitError("expandedBytes");
      filters = parsed.filters;
      for (const filterIndex of parsed.nameIndexes) filterNameIndexes.add(filterIndex);
    } else if (token.value === "DecodeParms") {
      decodeParmsIndexes.push(index + 1);
    }
  }

  if (length === undefined) throw new MaterialResourceLimitError("expandedBytes");
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token?.kind === "name" && (token.value === "FlateDecode" || token.value === "DCTDecode") && !filterNameIndexes.has(index)) {
      throw new MaterialResourceLimitError("expandedBytes");
    }
  }
  if (length === undefined) throw new MaterialResourceLimitError("expandedBytes");
  if (filters.length > 1 && !(filters.length === 2 && filters[0] === "FlateDecode" && filters[1] === "DCTDecode")) {
    throw new MaterialResourceLimitError("expandedBytes");
  }
  if (decodeParmsIndexes.length > 0 && filters.length === 0) throw new MaterialResourceLimitError("expandedBytes");
  for (const decodeParmsIndex of decodeParmsIndexes) validatePdfDecodeParms(tokens, decodeParmsIndex, filters.length);
  return { length, filters };
}

function parseDirectPdfFilters(tokens: PdfDictionaryToken[], start: number): { filters: PdfStreamFilter[]; nameIndexes: number[]; endIndex: number } {
  const value = tokens[start];
  if (value?.kind === "name") return { filters: [requirePdfFilter(value.value)], nameIndexes: [start], endIndex: start + 1 };
  if (value?.kind !== "arrayStart") throw new MaterialResourceLimitError("expandedBytes");
  const filters: PdfStreamFilter[] = [];
  const nameIndexes: number[] = [];
  for (let index = start + 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token?.kind === "arrayEnd") {
      if (filters.length === 0) throw new MaterialResourceLimitError("expandedBytes");
      return { filters, nameIndexes, endIndex: index + 1 };
    }
    if (token?.kind !== "name") throw new MaterialResourceLimitError("expandedBytes");
    filters.push(requirePdfFilter(token.value));
    nameIndexes.push(index);
  }
  throw new MaterialResourceLimitError("expandedBytes");
}

function requirePdfFilter(value: string): PdfStreamFilter {
  if (value === "FlateDecode" || value === "DCTDecode") return value;
  throw new MaterialResourceLimitError("expandedBytes");
}

function validatePdfDecodeParms(tokens: PdfDictionaryToken[], start: number, filterCount: number): void {
  const value = tokens[start];
  if (value?.kind === "dictStart" || (value?.kind === "word" && value.value === "null")) {
    if (filterCount !== 1) throw new MaterialResourceLimitError("expandedBytes");
    return;
  }
  if (value?.kind !== "arrayStart") throw new MaterialResourceLimitError("expandedBytes");
  let values = 0;
  let depth = 0;
  for (let index = start + 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token) break;
    if (token.kind === "arrayEnd" && depth === 0) {
      if (values !== filterCount) throw new MaterialResourceLimitError("expandedBytes");
      return;
    }
    if (token.kind === "dictStart") {
      if (depth === 0) values += 1;
      depth += 1;
      continue;
    }
    if (token.kind === "dictEnd") { depth -= 1; if (depth < 0) throw new MaterialResourceLimitError("expandedBytes"); continue; }
    if (depth === 0) {
      if (token.kind !== "word" || token.value !== "null") throw new MaterialResourceLimitError("expandedBytes");
      values += 1;
    }
  }
  throw new MaterialResourceLimitError("expandedBytes");
}

function findPdfDictionaryEnd(raw: string, start: number): number {
  let depth = 0;
  for (let cursor = start; cursor < raw.length; cursor += 1) {
    if (raw[cursor] === "%") { cursor = skipPdfComment(raw, cursor); continue; }
    if (raw[cursor] === "(") { cursor = skipPdfLiteral(raw, cursor); continue; }
    if (raw[cursor] === "<" && raw[cursor + 1] !== "<") { cursor = skipPdfHex(raw, cursor); continue; }
    if (raw.startsWith("<<", cursor)) { depth += 1; cursor += 1; continue; }
    if (raw.startsWith(">>", cursor)) { depth -= 1; cursor += 1; if (depth === 0) return cursor + 1; }
  }
  return -1;
}

function hasUninspectedPdfFilter(raw: string, spans: PdfStreamRange[]): boolean {
  let cursor = 0;
  let spanIndex = 0;
  let tokenCount = 0;
  while (cursor < raw.length) {
    if (raw[cursor] === "%") { cursor = skipPdfComment(raw, cursor); continue; }
    if (raw[cursor] === "(") { cursor = skipPdfLiteral(raw, cursor); continue; }
    if (raw[cursor] === "<" && raw[cursor + 1] !== "<") { cursor = skipPdfHex(raw, cursor); continue; }
    if (raw[cursor] === "/") {
      if (++tokenCount > MATERIAL_RESOURCE_LIMITS.pdfScanTokens) throw new MaterialResourceLimitError("pdfScanTokens");
      const start = cursor;
      cursor += 1;
      while (cursor < raw.length && !isPdfDelimiter(raw[cursor] ?? "")) cursor += 1;
      const name = decodePdfName(raw.slice(start + 1, cursor));
      while (spanIndex < spans.length && (spans[spanIndex]?.end ?? 0) <= start) spanIndex += 1;
      const span = spans[spanIndex];
      const inspected = Boolean(span && start >= span.start && start < span.end);
      if ((name === "Filter" || name === "FlateDecode" || name === "DCTDecode") && !inspected) return true;
      continue;
    }
    cursor += 1;
  }
  return false;
}

function tokenizePdfDictionary(dictionary: string): PdfDictionaryToken[] {
  const tokens: PdfDictionaryToken[] = [];
  let cursor = 0;
  let work = 0;
  while (cursor < dictionary.length) {
    if (++work > MATERIAL_RESOURCE_LIMITS.pdfScanTokens) throw new MaterialResourceLimitError("pdfScanTokens");
    const character = dictionary[cursor] ?? "";
    if (isPdfWhitespace(character)) {
      cursor += 1;
      continue;
    }
    if (character === "%") {
      while (cursor < dictionary.length && !isPdfEol(dictionary[cursor] ?? "")) cursor += 1;
      continue;
    }
    if (dictionary.startsWith("<<", cursor)) {
      tokens.push({ kind: "dictStart" });
      cursor += 2;
      continue;
    }
    if (dictionary.startsWith(">>", cursor)) {
      tokens.push({ kind: "dictEnd" });
      cursor += 2;
      continue;
    }
    if (character === "/") {
      const start = ++cursor;
      while (cursor < dictionary.length && !isPdfDelimiter(dictionary[cursor] ?? "")) cursor += 1;
      tokens.push({ kind: "name", value: decodePdfName(dictionary.slice(start, cursor)) });
      continue;
    }
    if (character === "[") {
      tokens.push({ kind: "arrayStart" });
      cursor += 1;
      continue;
    }
    if (character === "]") {
      tokens.push({ kind: "arrayEnd" });
      cursor += 1;
      continue;
    }
    if (character === "(") {
      cursor = skipPdfLiteral(dictionary, cursor);
      tokens.push({ kind: "literal" });
      continue;
    }
    if (character === "<") {
      cursor = skipPdfHex(dictionary, cursor);
      tokens.push({ kind: "hex" });
      continue;
    }
    const number = dictionary.slice(cursor).match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)/)?.[0];
    if (number) {
      tokens.push({ kind: "number", value: number });
      cursor += number.length;
      continue;
    }
    const start = cursor;
    while (cursor < dictionary.length && !isPdfDelimiter(dictionary[cursor] ?? "")) cursor += 1;
    tokens.push({ kind: "word", value: dictionary.slice(start, cursor) });
  }
  return tokens;
}

function skipPdfLiteral(value: string, start: number): number {
  let cursor = start + 1;
  let depth = 1;
  while (cursor < value.length && depth > 0) {
    const character = value[cursor] ?? "";
    if (character === "\\") {
      cursor += 2;
      continue;
    }
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    cursor += 1;
  }
  return cursor;
}

function skipPdfComment(value: string, start: number): number {
  let cursor = start;
  while (cursor < value.length && !isPdfEol(value[cursor] ?? "")) cursor += 1;
  return cursor;
}

function decodePdfName(value: string): string {
  return value.replace(/#([0-9a-f]{2})/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function skipPdfHex(value: string, start: number): number {
  let cursor = start + 1;
  while (cursor < value.length && value[cursor] !== ">") cursor += 1;
  return Math.min(cursor + 1, value.length);
}

function consumePdfEol(value: string, start: number): number {
  if (value.startsWith("\r\n", start)) return start + 2;
  if (value[start] === "\r" || value[start] === "\n") return start + 1;
  return -1;
}

function skipPdfWhitespaceBackward(value: string, cursor: number): number {
  while (cursor > 0 && isPdfWhitespace(value[cursor - 1] ?? "")) cursor -= 1;
  return cursor;
}

function findPdfLineStart(value: string, cursor: number): number {
  return Math.max(value.lastIndexOf("\n", cursor - 1), value.lastIndexOf("\r", cursor - 1)) + 1;
}

function isPdfDelimiter(value: string): boolean {
  return isPdfWhitespace(value) || "()<>[]{}/%".includes(value);
}

function isPdfWhitespace(value: string): boolean {
  return value === "\0" || value === "\t" || value === "\n" || value === "\f" || value === "\r" || value === " ";
}

function isPdfEol(value: string): boolean {
  return value === "\n" || value === "\r";
}

export async function extractDocxText(zip: ZipLike): Promise<string> {
  assertZipResourceBudget(zip);
  const file = await zip.file("word/document.xml");
  if (!file) return "";
  const xml = await file.async("string");
  if (Buffer.byteLength(xml, "utf8") > MATERIAL_RESOURCE_LIMITS.textBytes) {
    throw new MaterialResourceLimitError("textBytes");
  }
  const text = decodeXmlEntities(
    xml
      .replace(/<w:tab\s*\/?\s*>/gi, "\t")
      .replace(/<w:br\s*\/?\s*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  if (Buffer.byteLength(text, "utf8") > MATERIAL_RESOURCE_LIMITS.textBytes) {
    throw new MaterialResourceLimitError("textBytes");
  }
  return text;
}

export function assertMaterialSourceBytes(byteLength: number): void {
  if (!Number.isSafeInteger(byteLength) || byteLength < 0 || byteLength > MATERIAL_RESOURCE_LIMITS.sourceBytes) {
    throw new MaterialResourceLimitError("sourceBytes");
  }
}

export function assertZipResourceBudget(zip: ZipLike): void {
  const files = zip.files;
  if (!files) return;
  const entries = Object.values(files);
  if (entries.length > MATERIAL_RESOURCE_LIMITS.zipEntries) {
    throw new MaterialResourceLimitError("zipEntries");
  }
  let expandedBytes = 0;
  for (const entry of entries) {
    if (entry.dir) continue;
    const size = entry._data?.uncompressedSize;
    if (!Number.isSafeInteger(size) || (size as number) < 0) {
      throw new MaterialResourceLimitError("zipEntryBytes");
    }
    if ((size as number) > MATERIAL_RESOURCE_LIMITS.zipEntryBytes) {
      throw new MaterialResourceLimitError("zipEntryBytes");
    }
    expandedBytes += size as number;
    if (expandedBytes > MATERIAL_RESOURCE_LIMITS.zipExpandedBytes) {
      throw new MaterialResourceLimitError("zipExpandedBytes");
    }
  }
}

export function chunkText(text: string, maxLength = 1200): string[] {
  if (!Number.isInteger(maxLength) || maxLength < 1) throw new Error("maxLength must be a positive integer");
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const chunks: string[] = [];
  let offset = 0;
  while (offset < normalized.length) {
    const hardEnd = Math.min(offset + maxLength, normalized.length);
    let end = hardEnd;
    if (hardEnd < normalized.length) {
      const boundary = normalized.lastIndexOf(" ", hardEnd);
      if (boundary > offset + Math.floor(maxLength / 2)) end = boundary;
    }
    chunks.push(normalized.slice(offset, end).trim());
    offset = end;
    while (normalized[offset] === " ") offset += 1;
  }
  return chunks;
}

export function chunkMaterialPages(pages: MaterialTextPage[], maxLength = 1200): MaterialTextChunk[] {
  const chunks: MaterialTextChunk[] = [];
  for (const page of pages) {
    for (const text of chunkText(page.text, maxLength)) {
      chunks.push({ text, pageStart: page.pageNumber, pageEnd: page.pageNumber });
    }
  }
  return chunks;
}

function decodePdfLiteral(value: string): string {
  const escaped = value.replace(/\\([\\()nrtbf])/g, (_match, escapedChar: string) => {
    const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
    return map[escapedChar] ?? escapedChar;
  }).replace(/\\([0-7]{1,3})/g, (_match, octal: string) => String.fromCharCode(parseInt(octal, 8)));
  // PDF literal strings often carry UTF-8 bytes while the PDF grammar itself
  // is byte-oriented. Decode that common case without corrupting ASCII or a
  // true single-byte WinAnsi string.
  const utf8 = Buffer.from(escaped, "latin1").toString("utf8");
  return utf8.includes("\uFFFD") ? escaped : utf8;
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_match, entity: string) => {
    if (entity.toLowerCase() === "amp") return "&";
    if (entity.toLowerCase() === "lt") return "<";
    if (entity.toLowerCase() === "gt") return ">";
    if (entity.toLowerCase() === "quot") return '"';
    if (entity.toLowerCase() === "apos") return "'";
    if (entity.toLowerCase().startsWith("#x")) return String.fromCodePoint(parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return String.fromCodePoint(parseInt(entity.slice(1), 10));
    return "";
  });
}

function isTextbookResourceLimitError(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith("textbook_resource_limit_exceeded:");
}
