import {
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import { sanitizeFilename } from "@/lib/attachments";
import type { GeneratedDocumentFormat } from "@/types/chat";

export const ALLOWED_GENERATED_DOCUMENT_FORMATS: readonly GeneratedDocumentFormat[] =
  ["docx", "pdf", "xlsx", "pptx", "txt", "md"] as const;

export interface DocumentSectionInput {
  heading?: string;
  paragraphs?: string[];
  bullets?: string[];
  table?: {
    headers: string[];
    rows: string[][];
  };
}

export interface SpreadsheetSheetInput {
  name?: string;
  headers: string[];
  rows: Array<Array<string | number | boolean | null>>;
}

export interface PresentationSlideInput {
  title: string;
  subtitle?: string;
  bullets?: string[];
  notes?: string;
}

export interface GenerateDocumentRequestInput {
  format: GeneratedDocumentFormat;
  title: string;
  fileName?: string;
  markdownContent?: string;
  sections?: DocumentSectionInput[];
  sheets?: SpreadsheetSheetInput[];
  slides?: PresentationSlideInput[];
}

export const DOCUMENT_FORMAT_MIME: Record<GeneratedDocumentFormat, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
};

export function isValidGeneratedDocumentFormat(
  value: unknown
): value is GeneratedDocumentFormat {
  return (
    typeof value === "string" &&
    ALLOWED_GENERATED_DOCUMENT_FORMATS.includes(
      value.toLowerCase().trim() as GeneratedDocumentFormat
    )
  );
}

export function normalizeGeneratedDocumentFileName(
  rawFileName: string | undefined,
  title: string,
  format: GeneratedDocumentFormat
): string {
  const baseSeed = (rawFileName || title || "document")
    .replace(/\.[a-z0-9]{1,8}$/i, "")
    .replace(/[^a-zA-Z0-9._-\s]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 72);

  const base = baseSeed || "jezzy-document";
  return sanitizeFilename(`${base}.${format}`);
}

/**
 * Parses Markdown into structured sections (headings, paragraphs, bullet lists, tables)
 * so both LLM markdown drafts and manual user inputs convert cleanly into DOCX/PDF/PPTX/XLSX.
 */
function parseMarkdownIntoSections(
  title: string,
  markdown: string
): DocumentSectionInput[] {
  const lines = markdown.split(/\r?\n/);
  const sections: DocumentSectionInput[] = [];
  let current: DocumentSectionInput = { paragraphs: [], bullets: [] };

  const pushCurrent = () => {
    if (
      current.heading ||
      (current.paragraphs && current.paragraphs.length > 0) ||
      (current.bullets && current.bullets.length > 0) ||
      current.table
    ) {
      sections.push(current);
    }
    current = { paragraphs: [], bullets: [] };
  };

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const headingText = headingMatch[2].trim();
      if (
        sections.length === 0 &&
        !current.heading &&
        headingText.toLowerCase() === title.trim().toLowerCase()
      ) {
        i += 1;
        continue;
      }
      pushCurrent();
      current.heading = headingText;
      i += 1;
      continue;
    }

    // Detect Markdown pipe table
    if (
      trimmed.startsWith("|") &&
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      /^\|?[\s:|-]+\|?$/.test(lines[i + 1].trim())
    ) {
      const parseRow = (rowLine: string) =>
        rowLine
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());

      const headers = parseRow(trimmed);
      const rows: string[][] = [];
      i += 2; // Skip header + separator
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }
      if (current.table) {
        pushCurrent();
      }
      current.table = { headers, rows };
      continue;
    }

    const bulletMatch = /^(?:[-*+]|\d+[.)])\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      current.bullets = current.bullets ?? [];
      current.bullets.push(bulletMatch[1].replace(/\*\*(.*?)\*\*/g, "$1").trim());
      i += 1;
      continue;
    }

    const cleanParagraph = trimmed.replace(/\*\*(.*?)\*\*/g, "$1");
    current.paragraphs = current.paragraphs ?? [];
    current.paragraphs.push(cleanParagraph);
    i += 1;
  }

  pushCurrent();
  return sections;
}

function buildMarkdownFromStructured(input: GenerateDocumentRequestInput): string {
  if (input.markdownContent?.trim()) {
    const trimmed = input.markdownContent.trim();
    if (trimmed.startsWith("#")) return trimmed;
    return `# ${input.title}\n\n${trimmed}`;
  }

  const lines: string[] = [`# ${input.title}`, ""];
  for (const section of input.sections ?? []) {
    if (section.heading) {
      lines.push(`## ${section.heading}`, "");
    }
    for (const p of section.paragraphs ?? []) {
      lines.push(p, "");
    }
    for (const b of section.bullets ?? []) {
      lines.push(`- ${b}`);
    }
    if ((section.bullets?.length ?? 0) > 0) lines.push("");
    if (section.table && section.table.headers.length > 0) {
      lines.push(`| ${section.table.headers.join(" | ")} |`);
      lines.push(`| ${section.table.headers.map(() => "---").join(" | ")} |`);
      for (const row of section.table.rows) {
        lines.push(`| ${row.join(" | ")} |`);
      }
      lines.push("");
    }
  }

  for (const slide of input.slides ?? []) {
    lines.push(`## ${slide.title}`, "");
    if (slide.subtitle) lines.push(`*${slide.subtitle}*`, "");
    for (const b of slide.bullets ?? []) {
      lines.push(`- ${b}`);
    }
    lines.push("");
  }

  for (const sheet of input.sheets ?? []) {
    if (sheet.name) lines.push(`## ${sheet.name}`, "");
    if (sheet.headers.length > 0) {
      lines.push(`| ${sheet.headers.join(" | ")} |`);
      lines.push(`| ${sheet.headers.map(() => "---").join(" | ")} |`);
      for (const row of sheet.rows) {
        lines.push(`| ${row.map((c) => (c === null ? "" : String(c))).join(" | ")} |`);
      }
      lines.push("");
    }
  }

  return lines.join("\n").trim();
}

function buildPlainTextFromStructured(input: GenerateDocumentRequestInput): string {
  const md = buildMarkdownFromStructured(input);
  return md
    .replace(/^#{1,6}\s+(.+)$/gm, (_m, h: string) => `${h.toUpperCase()}\n${"-".repeat(Math.min(h.length, 48))}`)
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

async function generateDocxBuffer(
  title: string,
  sections: DocumentSectionInput[]
): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      text: title,
      heading: HeadingLevel.TITLE,
      spacing: { after: 240 },
    }),
  ];

  for (const section of sections) {
    if (section.heading) {
      children.push(
        new Paragraph({
          text: section.heading,
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 120 },
        })
      );
    }

    for (const p of section.paragraphs ?? []) {
      if (!p.trim()) continue;
      children.push(
        new Paragraph({
          children: [new TextRun({ text: p.trim(), size: 22 })],
          spacing: { after: 140 },
        })
      );
    }

    for (const b of section.bullets ?? []) {
      if (!b.trim()) continue;
      children.push(
        new Paragraph({
          text: b.trim(),
          bullet: { level: 0 },
          spacing: { after: 80 },
        })
      );
    }

    if (section.table && section.table.headers.length > 0) {
      const tableRows: TableRow[] = [
        new TableRow({
          tableHeader: true,
          children: section.table.headers.map(
            (header) =>
              new TableCell({
                shading: {
                  type: ShadingType.CLEAR,
                  color: "auto",
                  fill: "EFF6FF",
                },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: header,
                        bold: true,
                        size: 20,
                      }),
                    ],
                  }),
                ],
              })
          ),
        }),
        ...section.table.rows.map(
          (row) =>
            new TableRow({
              children: section.table!.headers.map(
                (_h, idx) =>
                  new TableCell({
                    children: [
                      new Paragraph({
                        children: [
                          new TextRun({
                            text: row[idx] ?? "",
                            size: 20,
                          }),
                        ],
                      }),
                    ],
                  })
              ),
            })
        ),
      ];

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
            bottom: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
            left: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
            right: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
            insideHorizontal: {
              style: BorderStyle.SINGLE,
              size: 1,
              color: "E2E8F0",
            },
            insideVertical: {
              style: BorderStyle.SINGLE,
              size: 1,
              color: "E2E8F0",
            },
          },
          rows: tableRows,
        })
      );
      children.push(new Paragraph({ text: "", spacing: { after: 140 } }));
    }
  }

  const doc = new Document({
    creator: "Jezzy AI",
    title,
    sections: [{ children }],
  });

  return Packer.toBuffer(doc);
}

function generatePdfBuffer(
  title: string,
  sections: DocumentSectionInput[]
): Buffer {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: "a4",
  });

  const marginX = 48;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 54;
  let y = 56;

  const ensureSpace = (neededPt: number) => {
    if (y + neededPt > bottomLimit) {
      doc.addPage();
      y = 54;
    }
  };

  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  const titleLines = doc.splitTextToSize(title, contentWidth) as string[];
  for (const line of titleLines) {
    ensureSpace(24);
    doc.text(line, marginX, y);
    y += 22;
  }
  y += 10;

  for (const section of sections) {
    if (section.heading) {
      ensureSpace(32);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(13);
      const hLines = doc.splitTextToSize(section.heading, contentWidth) as string[];
      for (const h of hLines) {
        ensureSpace(18);
        doc.text(h, marginX, y);
        y += 17;
      }
      y += 4;
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10.5);
    for (const p of section.paragraphs ?? []) {
      if (!p.trim()) continue;
      const lines = doc.splitTextToSize(p.trim(), contentWidth) as string[];
      for (const line of lines) {
        ensureSpace(15);
        doc.text(line, marginX, y);
        y += 14;
      }
      y += 6;
    }

    for (const b of section.bullets ?? []) {
      if (!b.trim()) continue;
      const lines = doc.splitTextToSize(`• ${b.trim()}`, contentWidth - 12) as string[];
      for (let idx = 0; idx < lines.length; idx += 1) {
        ensureSpace(15);
        doc.text(lines[idx], marginX + (idx === 0 ? 6 : 14), y);
        y += 14;
      }
      y += 3;
    }

    if (section.table && section.table.headers.length > 0) {
      y += 6;
      const colCount = section.table.headers.length;
      const colWidth = contentWidth / colCount;
      const renderRow = (cells: string[], isHeader: boolean) => {
        ensureSpace(22);
        doc.setFont("helvetica", isHeader ? "bold" : "normal");
        doc.setFontSize(9.5);
        let maxLines = 1;
        const wrapped = cells.map((c) => {
          const w = doc.splitTextToSize(c ?? "", colWidth - 8) as string[];
          maxLines = Math.max(maxLines, w.length);
          return w;
        });
        const rowHeight = maxLines * 12 + 8;
        ensureSpace(rowHeight);
        if (isHeader) {
          doc.setFillColor(239, 246, 255);
          doc.rect(marginX, y - 11, contentWidth, rowHeight, "F");
        }
        doc.setDrawColor(203, 213, 225);
        doc.rect(marginX, y - 11, contentWidth, rowHeight, "S");
        for (let cIdx = 0; cIdx < colCount; cIdx += 1) {
          const cellLines = wrapped[cIdx] ?? [""];
          cellLines.forEach((cl, lineIdx) => {
            doc.text(cl, marginX + cIdx * colWidth + 4, y + lineIdx * 12);
          });
        }
        y += rowHeight;
      };

      renderRow(section.table.headers, true);
      for (const row of section.table.rows) {
        renderRow(row, false);
      }
      y += 10;
    }
  }

  // Page footer numbering
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Generated by Jezzy AI · Page ${p} of ${totalPages}`,
      marginX,
      pageHeight - 24
    );
    doc.setTextColor(15, 23, 42);
  }

  const arrayBuffer = doc.output("arraybuffer");
  return Buffer.from(arrayBuffer);
}

async function generateXlsxBuffer(
  title: string,
  input: GenerateDocumentRequestInput
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Jezzy AI";
  workbook.created = new Date();

  const sheetsToWrite: SpreadsheetSheetInput[] = [];
  if (input.sheets && input.sheets.length > 0) {
    sheetsToWrite.push(...input.sheets);
  } else {
    const sections =
      input.sections && input.sections.length > 0
        ? input.sections
        : input.markdownContent
          ? parseMarkdownIntoSections(title, input.markdownContent)
          : [];

    for (const s of sections) {
      if (s.table && s.table.headers.length > 0) {
        sheetsToWrite.push({
          name: s.heading || "Data",
          headers: s.table.headers,
          rows: s.table.rows,
        });
      }
    }

    if (sheetsToWrite.length === 0) {
      const fallbackRows: Array<Array<string | number>> = [];
      for (const s of sections) {
        if (s.heading) fallbackRows.push([s.heading, "Section"]);
        for (const p of s.paragraphs ?? []) fallbackRows.push([p, "Paragraph"]);
        for (const b of s.bullets ?? []) fallbackRows.push([b, "Item"]);
      }
      if (fallbackRows.length === 0) {
        fallbackRows.push([title, "Document Summary"]);
      }
      sheetsToWrite.push({
        name: "Records",
        headers: ["Content", "Type"],
        rows: fallbackRows,
      });
    }
  }

  sheetsToWrite.slice(0, 10).forEach((sheetInput, index) => {
    const rawName = (sheetInput.name || `Sheet ${index + 1}`)
      .replace(/[*?:\\/[\]]/g, " ")
      .trim()
      .slice(0, 31);
    const worksheet = workbook.addWorksheet(rawName || `Sheet ${index + 1}`, {
      views: [{ state: "frozen", ySplit: 1 }],
    });

    const headerRow = worksheet.addRow(sheetInput.headers);
    headerRow.font = { bold: true, color: { argb: "FF0F172A" } };
    headerRow.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFEFF6FF" },
    };

    const colWidths = sheetInput.headers.map((h) => Math.max(12, h.length + 4));

    for (const row of sheetInput.rows.slice(0, 5_000)) {
      const normalizedCells = sheetInput.headers.map((_h, colIdx) => {
        const val = row[colIdx];
        if (val === null || val === undefined) return "";
        if (typeof val === "number") return val;
        if (typeof val === "string") {
          const trimmed = val.trim();
          if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
            const parsed = Number(trimmed);
            if (Number.isFinite(parsed)) return parsed;
          }
          if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
            const d = new Date(`${trimmed}T00:00:00Z`);
            if (!Number.isNaN(d.getTime())) return d;
          }
        }
        return val;
      });

      const added = worksheet.addRow(normalizedCells);
      added.eachCell((cell, colNumber) => {
        const val = cell.value;
        if (val instanceof Date) {
          cell.numFmt = "yyyy-mm-dd";
        } else if (typeof val === "number" && !Number.isInteger(val)) {
          cell.numFmt = "#,##0.00";
        }
        const len = String(val ?? "").length + 3;
        const idx = colNumber - 1;
        if (idx >= 0 && idx < colWidths.length) {
          colWidths[idx] = Math.min(48, Math.max(colWidths[idx], len));
        }
      });
    }

    colWidths.forEach((width, idx) => {
      worksheet.getColumn(idx + 1).width = width;
    });
  });

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

async function generatePptxBuffer(
  title: string,
  input: GenerateDocumentRequestInput
): Promise<Buffer> {
  const pptxModule = await import("pptxgenjs");
  const PptxGenJS =
    (pptxModule.default as unknown as { default?: typeof import("pptxgenjs").default })
      ?.default ?? pptxModule.default;
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.author = "Jezzy AI";
  pptx.title = title;

  // Title slide
  const cover = pptx.addSlide();
  cover.background = { color: "F8FAFC" };
  cover.addText(title, {
    x: 0.8,
    y: 2.0,
    w: 8.4,
    h: 1.5,
    fontSize: 32,
    bold: true,
    color: "0F172A",
  });
  cover.addText("Generated with Jezzy AI", {
    x: 0.8,
    y: 3.7,
    w: 8.4,
    h: 0.6,
    fontSize: 14,
    color: "2563EB",
  });

  let slides: PresentationSlideInput[] = input.slides ?? [];
  if (slides.length === 0) {
    const sections =
      input.sections && input.sections.length > 0
        ? input.sections
        : input.markdownContent
          ? parseMarkdownIntoSections(title, input.markdownContent)
          : [];

    slides = sections.map((s) => ({
      title: s.heading || title,
      bullets: [
        ...(s.bullets ?? []),
        ...(s.paragraphs ?? []),
      ].slice(0, 7),
    }));
  }

  for (const slideDef of slides.slice(0, 30)) {
    const slide = pptx.addSlide();
    slide.background = { color: "FFFFFF" };
    slide.addText(slideDef.title || title, {
      x: 0.7,
      y: 0.45,
      w: 8.6,
      h: 0.8,
      fontSize: 24,
      bold: true,
      color: "0F172A",
    });

    if (slideDef.subtitle) {
      slide.addText(slideDef.subtitle, {
        x: 0.7,
        y: 1.2,
        w: 8.6,
        h: 0.45,
        fontSize: 14,
        color: "475569",
      });
    }

    const bulletItems = (slideDef.bullets ?? [])
      .filter((b) => b.trim().length > 0)
      .slice(0, 8)
      .map((b) => ({
        text: b.trim(),
        options: { bullet: true, breakLine: true },
      }));

    if (bulletItems.length > 0) {
      slide.addText(bulletItems, {
        x: 0.75,
        y: slideDef.subtitle ? 1.8 : 1.4,
        w: 8.5,
        h: 3.4,
        fontSize: 15,
        color: "1E293B",
        valign: "top",
      });
    }

    if (slideDef.notes) {
      slide.addNotes(slideDef.notes);
    }
  }

  const out = await pptx.write({ outputType: "nodebuffer" });
  return Buffer.isBuffer(out) ? out : Buffer.from(out as Uint8Array);
}

/**
 * Generates a formatted downloadable document in DOCX, PDF, XLSX, PPTX, TXT, or MD.
 */
export async function buildGeneratedDocumentBuffer(
  input: GenerateDocumentRequestInput
): Promise<{
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}> {
  const title = input.title.trim().slice(0, 140) || "Jezzy Document";
  const fileName = normalizeGeneratedDocumentFileName(
    input.fileName,
    title,
    input.format
  );
  const mimeType = DOCUMENT_FORMAT_MIME[input.format];

  const resolvedSections: DocumentSectionInput[] =
    input.sections && input.sections.length > 0
      ? input.sections
      : input.markdownContent?.trim()
        ? parseMarkdownIntoSections(title, input.markdownContent)
        : [{ heading: title, paragraphs: ["Generated document content."] }];

  let buffer: Buffer;
  switch (input.format) {
    case "docx":
      buffer = await generateDocxBuffer(title, resolvedSections);
      break;
    case "pdf":
      buffer = generatePdfBuffer(title, resolvedSections);
      break;
    case "xlsx":
      buffer = await generateXlsxBuffer(title, input);
      break;
    case "pptx":
      buffer = await generatePptxBuffer(title, input);
      break;
    case "txt":
      buffer = Buffer.from(buildPlainTextFromStructured(input), "utf8");
      break;
    case "md":
      buffer = Buffer.from(buildMarkdownFromStructured(input), "utf8");
      break;
  }

  return {
    buffer,
    fileName,
    mimeType,
  };
}
