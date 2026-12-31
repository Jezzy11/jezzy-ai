import fs from "node:fs";
import fsp from "node:fs/promises";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { extractText as extractPdfText } from "unpdf";
import type { SupportedAttachmentMimeType } from "@/types/chat";

const MAX_EXTRACTED_CHARS = 2_000_000;
const MAX_SUMMARY_CHARS = 2_400;
const CSV_ROWS_PER_SEGMENT = 35;
const XLSX_ROWS_PER_SEGMENT = 30;

export class DocumentExtractionError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "DocumentExtractionError";
    this.status = status;
  }
}

export interface ExtractedSegment {
  text: string;
  pageStart: number | null;
  pageEnd: number | null;
  sectionTitle: string | null;
  rowStart: number | null;
  rowEnd: number | null;
}

export interface DocumentExtractionResult {
  segments: ExtractedSegment[];
  pageCount: number | null;
  sheetCount: number | null;
  charCount: number;
  summaryText: string;
}

function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeHtmlEntities(html: string): string {
  return html
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function htmlBlockToPlainText(html: string): string {
  const withBreaks = html
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<(br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<[^>]+>/g, "");
  return normalizeText(decodeHtmlEntities(withBreaks));
}

async function extractPdfFromFile(
  filePath: string,
  fileName: string
): Promise<DocumentExtractionResult> {
  const fileBuffer = await fsp.readFile(filePath);
  const uint8 = new Uint8Array(
    fileBuffer.buffer,
    fileBuffer.byteOffset,
    fileBuffer.byteLength
  );

  let parsed: { totalPages: number; text: string | string[] };
  try {
    parsed = await extractPdfText(uint8, { mergePages: false });
  } catch {
    throw new DocumentExtractionError(
      `Could not extract text from "${fileName}". The PDF may be corrupted or password-protected.`
    );
  }

  const pages = Array.isArray(parsed.text) ? parsed.text : [parsed.text];
  const segments: ExtractedSegment[] = [];
  let totalChars = 0;

  for (let i = 0; i < pages.length; i += 1) {
    const pageText = normalizeText(pages[i] ?? "");
    if (!pageText) continue;

    const remaining = MAX_EXTRACTED_CHARS - totalChars;
    if (remaining <= 0) break;

    const boundedText =
      pageText.length > remaining ? pageText.slice(0, remaining) : pageText;
    totalChars += boundedText.length;

    const pageNum = i + 1;
    segments.push({
      text: boundedText,
      pageStart: pageNum,
      pageEnd: pageNum,
      sectionTitle: `Page ${pageNum}`,
      rowStart: null,
      rowEnd: null,
    });
  }

  if (segments.length === 0) {
    throw new DocumentExtractionError(
      `No selectable text was found in "${fileName}". Scanned image-only PDFs cannot be text-indexed without OCR.`
    );
  }

  const summaryHeader = `PDF Document: ${fileName} (${parsed.totalPages} page${parsed.totalPages === 1 ? "" : "s"}, ${totalChars.toLocaleString()} extracted characters)`;
  const openingSnippet = segments
    .slice(0, 2)
    .map((seg) => `[Page ${seg.pageStart}] ${seg.text}`)
    .join("\n\n")
    .slice(0, MAX_SUMMARY_CHARS);

  return {
    segments,
    pageCount: parsed.totalPages,
    sheetCount: null,
    charCount: totalChars,
    summaryText: `${summaryHeader}\n\n${openingSnippet}`,
  };
}

async function extractDocxFromFile(
  filePath: string,
  fileName: string
): Promise<DocumentExtractionResult> {
  let htmlResult: { value: string };
  try {
    htmlResult = await mammoth.convertToHtml({ path: filePath });
  } catch {
    throw new DocumentExtractionError(
      `Could not read DOCX "${fileName}". The document may be corrupted or encrypted.`
    );
  }

  const segments: ExtractedSegment[] = [];
  const headingMatches = [
    ...htmlResult.value.matchAll(/<(h[1-4])[^>]*>([\s\S]*?)<\/\1>/gi),
  ];

  let totalChars = 0;

  if (headingMatches.length > 0) {
    const firstIndex = headingMatches[0].index ?? 0;
    if (firstIndex > 0) {
      const intro = htmlBlockToPlainText(htmlResult.value.slice(0, firstIndex));
      if (intro) {
        totalChars += intro.length;
        segments.push({
          text: intro,
          pageStart: null,
          pageEnd: null,
          sectionTitle: "Introduction",
          rowStart: null,
          rowEnd: null,
        });
      }
    }

    for (let i = 0; i < headingMatches.length; i += 1) {
      if (totalChars >= MAX_EXTRACTED_CHARS) break;
      const match = headingMatches[i];
      const headingText = htmlBlockToPlainText(match[2] ?? "") || "Section";
      const start = (match.index ?? 0) + match[0].length;
      const end =
        i + 1 < headingMatches.length
          ? (headingMatches[i + 1].index ?? htmlResult.value.length)
          : htmlResult.value.length;
      const bodyText = htmlBlockToPlainText(htmlResult.value.slice(start, end));
      const combined = bodyText ? `${headingText}\n${bodyText}` : headingText;
      const bounded = combined.slice(0, MAX_EXTRACTED_CHARS - totalChars);
      if (!bounded) continue;

      totalChars += bounded.length;
      segments.push({
        text: bounded,
        pageStart: null,
        pageEnd: null,
        sectionTitle: headingText.slice(0, 120),
        rowStart: null,
        rowEnd: null,
      });
    }
  } else {
    const raw = await mammoth.extractRawText({ path: filePath });
    const text = normalizeText(raw.value ?? "").slice(0, MAX_EXTRACTED_CHARS);
    if (text) {
      totalChars = text.length;
      segments.push({
        text,
        pageStart: null,
        pageEnd: null,
        sectionTitle: "Document body",
        rowStart: null,
        rowEnd: null,
      });
    }
  }

  if (segments.length === 0) {
    throw new DocumentExtractionError(
      `No readable text content was found in "${fileName}".`
    );
  }

  const headingsList = segments
    .map((s) => s.sectionTitle)
    .filter((t): t is string => Boolean(t))
    .slice(0, 20)
    .join(", ");
  const openingSnippet = segments
    .slice(0, 3)
    .map((s) => s.text)
    .join("\n\n")
    .slice(0, MAX_SUMMARY_CHARS);

  const summaryText = `DOCX Document: ${fileName} (${totalChars.toLocaleString()} characters)\nSections: ${headingsList || "Document body"}\n\n${openingSnippet}`;

  return {
    segments,
    pageCount: null,
    sheetCount: null,
    charCount: totalChars,
    summaryText,
  };
}

async function extractTxtFromFile(
  filePath: string,
  fileName: string
): Promise<DocumentExtractionResult> {
  const segments: ExtractedSegment[] = [];
  let totalChars = 0;
  let bufferText = "";
  let partNum = 1;

  const stream = fs.createReadStream(filePath, {
    encoding: "utf8",
    highWaterMark: 64 * 1024,
  });

  for await (const chunk of stream) {
    if (typeof chunk === "string" && chunk.includes("\u0000")) {
      stream.destroy();
      throw new DocumentExtractionError(
        `"${fileName}" contains binary null bytes and cannot be parsed as text.`
      );
    }

    bufferText += chunk;
    if (bufferText.length >= 16_000) {
      const splitIdx = bufferText.lastIndexOf("\n\n");
      const cutIdx = splitIdx > 4_000 ? splitIdx : bufferText.lastIndexOf("\n");
      const flushIdx = cutIdx > 2_000 ? cutIdx : bufferText.length;
      const piece = normalizeText(bufferText.slice(0, flushIdx));
      bufferText = bufferText.slice(flushIdx);

      if (piece) {
        const bounded = piece.slice(0, MAX_EXTRACTED_CHARS - totalChars);
        if (bounded) {
          totalChars += bounded.length;
          segments.push({
            text: bounded,
            pageStart: null,
            pageEnd: null,
            sectionTitle: `Part ${partNum}`,
            rowStart: null,
            rowEnd: null,
          });
          partNum += 1;
        }
      }

      if (totalChars >= MAX_EXTRACTED_CHARS) {
        stream.destroy();
        break;
      }
    }
  }

  const tail = normalizeText(bufferText);
  if (tail && totalChars < MAX_EXTRACTED_CHARS) {
    const bounded = tail.slice(0, MAX_EXTRACTED_CHARS - totalChars);
    if (bounded) {
      totalChars += bounded.length;
      segments.push({
        text: bounded,
        pageStart: null,
        pageEnd: null,
        sectionTitle: segments.length === 0 ? "Full text" : `Part ${partNum}`,
        rowStart: null,
        rowEnd: null,
      });
    }
  }

  if (segments.length === 0) {
    throw new DocumentExtractionError(`"${fileName}" contains no readable text.`);
  }

  const summaryText = `Text Document: ${fileName} (${totalChars.toLocaleString()} characters)\n\n${segments[0].text.slice(0, MAX_SUMMARY_CHARS)}`;
  return {
    segments,
    pageCount: null,
    sheetCount: null,
    charCount: totalChars,
    summaryText,
  };
}

function formatSpreadsheetRow(values: string[]): string {
  return values.map((v) => v.replace(/\s+/g, " ").trim()).join(" | ");
}

async function extractCsvFromFile(
  filePath: string,
  fileName: string
): Promise<DocumentExtractionResult> {
  const segments: ExtractedSegment[] = [];
  let totalChars = 0;

  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let sawQuoteEnd = false;
  let headerRow: string[] | null = null;
  let rowNumber = 0;
  let batchLines: string[] = [];
  let batchStartRow = 1;

  const flushBatch = () => {
    if (batchLines.length === 0 || totalChars >= MAX_EXTRACTED_CHARS) {
      batchLines = [];
      return;
    }
    const headerPrefix = headerRow
      ? `Columns: ${formatSpreadsheetRow(headerRow)}\n`
      : "";
    const text = `${headerPrefix}${batchLines.join("\n")}`.slice(
      0,
      MAX_EXTRACTED_CHARS - totalChars
    );
    const batchEndRow = rowNumber;
    if (text.trim()) {
      totalChars += text.length;
      segments.push({
        text,
        pageStart: null,
        pageEnd: null,
        sectionTitle: `CSV Rows ${batchStartRow}–${batchEndRow}`,
        rowStart: batchStartRow,
        rowEnd: batchEndRow,
      });
    }
    batchLines = [];
    batchStartRow = rowNumber + 1;
  };

  const commitRow = () => {
    currentRow.push(currentField);
    currentField = "";
    sawQuoteEnd = false;

    const hasContent = currentRow.some((cell) => cell.trim() !== "");
    const completed = currentRow;
    currentRow = [];
    if (!hasContent) return;

    rowNumber += 1;
    if (!headerRow) {
      headerRow = completed.map((c) => c.trim() || "Column");
      batchStartRow = 2;
      return;
    }

    batchLines.push(`Row ${rowNumber}: ${formatSpreadsheetRow(completed)}`);
    if (batchLines.length >= CSV_ROWS_PER_SEGMENT) {
      flushBatch();
    }
  };

  const stream = fs.createReadStream(filePath, {
    encoding: "utf8",
    highWaterMark: 64 * 1024,
  });

  for await (const rawChunk of stream) {
    const chunk = typeof rawChunk === "string" ? rawChunk : String(rawChunk);
    if (chunk.includes("\u0000")) {
      stream.destroy();
      throw new DocumentExtractionError(
        `"${fileName}" contains binary null bytes and is not a valid CSV file.`
      );
    }

    for (let i = 0; i < chunk.length; i += 1) {
      const ch = chunk[i];
      if (inQuotes) {
        if (ch === '"') {
          if (chunk[i + 1] === '"') {
            currentField += '"';
            i += 1;
          } else {
            inQuotes = false;
            sawQuoteEnd = true;
          }
        } else {
          currentField += ch;
        }
      } else if (ch === '"' && currentField === "" && !sawQuoteEnd) {
        inQuotes = true;
      } else if (ch === ",") {
        currentRow.push(currentField);
        currentField = "";
        sawQuoteEnd = false;
      } else if (ch === "\n") {
        commitRow();
      } else if (ch === "\r") {
        if (chunk[i + 1] !== "\n") {
          commitRow();
        }
      } else {
        currentField += ch;
      }
    }

    if (totalChars >= MAX_EXTRACTED_CHARS) {
      stream.destroy();
      break;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    commitRow();
  }
  flushBatch();

  if (segments.length === 0 && headerRow) {
    const onlyHeader = `Columns: ${formatSpreadsheetRow(headerRow)}`;
    totalChars = onlyHeader.length;
    segments.push({
      text: onlyHeader,
      pageStart: null,
      pageEnd: null,
      sectionTitle: "CSV Header",
      rowStart: 1,
      rowEnd: 1,
    });
  }

  if (segments.length === 0) {
    throw new DocumentExtractionError(
      `"${fileName}" has no readable rows or columns.`
    );
  }

  const columnsSummary = headerRow ? formatSpreadsheetRow(headerRow) : "Unknown";
  const summaryText = `CSV Spreadsheet: ${fileName} (${rowNumber.toLocaleString()} rows)\nColumns: ${columnsSummary}\n\n${segments[0].text.slice(0, MAX_SUMMARY_CHARS)}`;

  return {
    segments,
    pageCount: null,
    sheetCount: 1,
    charCount: totalChars,
    summaryText,
  };
}

function cellValueToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object") {
    if ("result" in value && value.result !== undefined) {
      return cellValueToString(value.result as ExcelJS.CellValue);
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text;
    }
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((item) => item.text ?? "").join("");
    }
  }
  return "";
}

function createXlsxSheetAccumulator(
  sheetName: string,
  segments: ExtractedSegment[],
  sheetSummaries: string[],
  getTotalChars: () => number,
  addChars: (n: number) => void
) {
  let headerRow: string[] | null = null;
  let rowCount = 0;
  let batchLines: string[] = [];
  let batchStartRow = 1;

  const flush = () => {
    const remaining = MAX_EXTRACTED_CHARS - getTotalChars();
    if (batchLines.length === 0 || remaining <= 0) {
      batchLines = [];
      return;
    }
    const headerPrefix = headerRow
      ? `Sheet "${sheetName}" Columns: ${formatSpreadsheetRow(headerRow)}\n`
      : `Sheet "${sheetName}"\n`;
    const text = `${headerPrefix}${batchLines.join("\n")}`.slice(0, remaining);
    if (text.trim()) {
      addChars(text.length);
      segments.push({
        text,
        pageStart: null,
        pageEnd: null,
        sectionTitle: `Sheet: ${sheetName}`,
        rowStart: batchStartRow,
        rowEnd: rowCount,
      });
    }
    batchLines = [];
    batchStartRow = rowCount + 1;
  };

  return {
    pushRow(rowValues: ExcelJS.CellValue[] | Record<string, ExcelJS.CellValue>, rowNumber: number) {
      if (getTotalChars() >= MAX_EXTRACTED_CHARS) return;
      const rawValues = Array.isArray(rowValues) ? rowValues.slice(1) : [];
      const cells = rawValues.map((v) => cellValueToString(v));
      if (!cells.some((c) => c.trim() !== "")) return;

      rowCount = rowNumber || rowCount + 1;
      if (!headerRow) {
        headerRow = cells.map((c) => c.trim() || "Column");
        batchStartRow = rowCount + 1;
        return;
      }

      batchLines.push(`Row ${rowCount}: ${formatSpreadsheetRow(cells)}`);
      if (batchLines.length >= XLSX_ROWS_PER_SEGMENT) {
        flush();
      }
    },
    finish() {
      flush();
      if (headerRow) {
        sheetSummaries.push(
          `- ${sheetName} (${rowCount} rows): ${formatSpreadsheetRow(headerRow).slice(0, 300)}`
        );
      }
    },
  };
}

async function extractXlsxWithWorkbookReader(
  filePath: string
): Promise<{
  segments: ExtractedSegment[];
  sheetSummaries: string[];
  totalChars: number;
  sheetCount: number;
}> {
  const segments: ExtractedSegment[] = [];
  const sheetSummaries: string[] = [];
  let totalChars = 0;
  let sheetCount = 0;

  const reader = new ExcelJS.stream.xlsx.WorkbookReader(filePath, {
    worksheets: "emit",
    sharedStrings: "cache",
    hyperlinks: "ignore",
    entries: "ignore",
    styles: "ignore",
  });

  for await (const worksheetReader of reader) {
    if (totalChars >= MAX_EXTRACTED_CHARS) break;
    const sheetName =
      (worksheetReader as unknown as { name?: string }).name ||
      `Sheet ${sheetCount + 1}`;
    sheetCount += 1;
    const acc = createXlsxSheetAccumulator(
      sheetName,
      segments,
      sheetSummaries,
      () => totalChars,
      (n) => {
        totalChars += n;
      }
    );
    for await (const row of worksheetReader) {
      if (totalChars >= MAX_EXTRACTED_CHARS) break;
      acc.pushRow(row.values as ExcelJS.CellValue[], row.number);
    }
    acc.finish();
  }

  return { segments, sheetSummaries, totalChars, sheetCount };
}

async function extractXlsxWithStandardReader(
  filePath: string
): Promise<{
  segments: ExtractedSegment[];
  sheetSummaries: string[];
  totalChars: number;
  sheetCount: number;
}> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);

  const segments: ExtractedSegment[] = [];
  const sheetSummaries: string[] = [];
  let totalChars = 0;
  let sheetCount = 0;

  workbook.eachSheet((worksheet) => {
    if (totalChars >= MAX_EXTRACTED_CHARS) return;
    const sheetName = worksheet.name || `Sheet ${sheetCount + 1}`;
    sheetCount += 1;
    const acc = createXlsxSheetAccumulator(
      sheetName,
      segments,
      sheetSummaries,
      () => totalChars,
      (n) => {
        totalChars += n;
      }
    );
    worksheet.eachRow((row, rowNumber) => {
      acc.pushRow(row.values as ExcelJS.CellValue[], rowNumber);
    });
    acc.finish();
  });

  return { segments, sheetSummaries, totalChars, sheetCount };
}

async function extractXlsxFromFile(
  filePath: string,
  fileName: string
): Promise<DocumentExtractionResult> {
  let extracted: {
    segments: ExtractedSegment[];
    sheetSummaries: string[];
    totalChars: number;
    sheetCount: number;
  };

  try {
    extracted = await extractXlsxWithWorkbookReader(filePath);
  } catch {
    try {
      extracted = await extractXlsxWithStandardReader(filePath);
    } catch (error) {
      if (error instanceof DocumentExtractionError) throw error;
      throw new DocumentExtractionError(
        `Could not read Excel workbook "${fileName}". The file may be corrupted or password-protected.`
      );
    }
  }

  const { segments, sheetSummaries, totalChars, sheetCount } = extracted;

  if (segments.length === 0) {
    throw new DocumentExtractionError(
      `No readable spreadsheet data was found in "${fileName}".`
    );
  }

  const summaryHeader = `Excel Workbook: ${fileName} (${sheetCount} sheet${sheetCount === 1 ? "" : "s"})\n${sheetSummaries.join("\n")}`;
  const sample = segments[0]?.text ?? "";
  const summaryText = `${summaryHeader}\n\n${sample}`.slice(0, MAX_SUMMARY_CHARS);

  return {
    segments,
    pageCount: null,
    sheetCount,
    charCount: totalChars,
    summaryText,
  };
}

export async function extractDocumentFromFile(
  filePath: string,
  fileName: string,
  mimeType: SupportedAttachmentMimeType
): Promise<DocumentExtractionResult> {
  switch (mimeType) {
    case "application/pdf":
      return extractPdfFromFile(filePath, fileName);
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return extractDocxFromFile(filePath, fileName);
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
      return extractXlsxFromFile(filePath, fileName);
    case "text/csv":
      return extractCsvFromFile(filePath, fileName);
    case "text/plain":
      return extractTxtFromFile(filePath, fileName);
    default:
      throw new DocumentExtractionError(
        `Text extraction is not supported for format ${mimeType}.`
      );
  }
}
