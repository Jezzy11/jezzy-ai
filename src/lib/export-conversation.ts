import { formatFileSize } from "@/lib/attachments";
import type { Conversation } from "@/types/chat";

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "conversation";
}

export function buildExportFilename(
  title: string,
  extension: "txt" | "pdf",
  now: Date = new Date()
): string {
  const datePart = now.toISOString().slice(0, 10);
  return `jezzy-ai-${slugifyTitle(title)}-${datePart}.${extension}`;
}

function formatExportTimestamp(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function formatAttachmentsLine(
  attachments: Conversation["messages"][number]["attachments"]
): string | null {
  if (!attachments || attachments.length === 0) return null;
  const labels = attachments.map(
    (att) => `${att.name} (${formatFileSize(att.size)})`
  );
  return `Attachments: ${labels.join(", ")}`;
}

/**
 * Formats a conversation into a clean plain-text transcript
 * without internal system instructions or credentials.
 */
export function formatConversationAsTxt(conversation: Conversation): string {
  const exportedAt = formatExportTimestamp(Date.now());
  const lines: string[] = [
    conversation.title,
    `Exported from Jezzy AI on ${exportedAt}`,
    "=".repeat(60),
    "",
  ];

  for (const message of conversation.messages) {
    const speaker = message.role === "user" ? "You" : "Jezzy AI";
    const time = formatExportTimestamp(message.createdAt);
    lines.push(`[${speaker}] (${time})`);

    const attachmentLine = formatAttachmentsLine(message.attachments);
    if (attachmentLine) {
      lines.push(attachmentLine);
    }

    if (message.content.trim()) {
      lines.push(message.content.trim());
    }

    lines.push("");
    lines.push("-".repeat(40));
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

export function exportConversationAsTxt(conversation: Conversation): void {
  const content = formatConversationAsTxt(conversation);
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = buildExportFilename(conversation.title, "txt");
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Generates and downloads a paginated PDF transcript of a conversation.
 */
export async function exportConversationAsPdf(
  conversation: Conversation
): Promise<void> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 48;
  const maxWidth = pageWidth - margin * 2;
  let y = margin;

  function ensureSpace(requiredHeight: number) {
    if (y + requiredHeight > pageHeight - margin) {
      doc.addPage();
      y = margin;
    }
  }

  // Document header
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  const titleLines = doc.splitTextToSize(conversation.title, maxWidth) as string[];
  for (const line of titleLines) {
    ensureSpace(20);
    doc.text(line, margin, y);
    y += 20;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  ensureSpace(16);
  doc.text(
    `Jezzy AI Conversation · Exported ${formatExportTimestamp(Date.now())}`,
    margin,
    y
  );
  y += 14;

  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 20;

  // Conversation turns
  for (const message of conversation.messages) {
    const speaker = message.role === "user" ? "You" : "Jezzy AI";
    const time = formatExportTimestamp(message.createdAt);

    ensureSpace(28);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    if (message.role === "user") {
      doc.setTextColor(37, 99, 235);
    } else {
      doc.setTextColor(15, 23, 42);
    }
    doc.text(`${speaker}  ·  ${time}`, margin, y);
    y += 15;

    const attachmentLine = formatAttachmentsLine(message.attachments);
    if (attachmentLine) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(100, 116, 139);
      const wrappedAtt = doc.splitTextToSize(
        attachmentLine,
        maxWidth
      ) as string[];
      for (const line of wrappedAtt) {
        ensureSpace(14);
        doc.text(line, margin, y);
        y += 13;
      }
      y += 2;
    }

    const bodyText = message.content.trim();
    if (bodyText) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(30, 41, 59);

      const paragraphs = bodyText.split(/\r?\n/);
      for (const paragraph of paragraphs) {
        if (!paragraph.trim()) {
          y += 8;
          continue;
        }
        const wrappedLines = doc.splitTextToSize(
          paragraph,
          maxWidth
        ) as string[];
        for (const line of wrappedLines) {
          ensureSpace(15);
          doc.text(line, margin, y);
          y += 14.5;
        }
      }
    }

    y += 10;
    ensureSpace(14);
    doc.setDrawColor(241, 245, 249);
    doc.line(margin, y, pageWidth - margin, y);
    y += 16;
  }

  doc.save(buildExportFilename(conversation.title, "pdf"));
}
