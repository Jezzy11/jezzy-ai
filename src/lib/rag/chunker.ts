import type { DocumentExtractionResult } from "@/lib/rag/extractors";

const DEFAULT_CHUNK_CHARS = 1_400;
const DEFAULT_OVERLAP_CHARS = 200;
const MAX_CHUNK_CHARS_LARGE_DOC = 3_800;
const MAX_CHUNKS_PER_DOCUMENT = 550;

export interface PreparedDocumentChunk {
  chunkIndex: number;
  content: string;
  tokenEstimate: number;
  pageStart: number | null;
  pageEnd: number | null;
  sectionTitle: string | null;
  rowStart: number | null;
  rowEnd: number | null;
}

function sanitizeChunkText(text: string): string {
  // Neutralize prompt-boundary XML-like tags inside untrusted document text.
  return text.replace(
    /<\/?(retrieved_document_context|attached_text_file|document_knowledge_instructions|system)/gi,
    (tag) => tag.replace("<", "[")
  );
}

function findCleanSplitIndex(text: string, maxLen: number): number {
  if (text.length <= maxLen) return text.length;
  const minCut = Math.floor(maxLen * 0.55);

  const paraIdx = text.lastIndexOf("\n\n", maxLen);
  if (paraIdx >= minCut) return paraIdx + 2;

  const lineIdx = text.lastIndexOf("\n", maxLen);
  if (lineIdx >= minCut) return lineIdx + 1;

  const sentenceIdx = text.lastIndexOf(". ", maxLen);
  if (sentenceIdx >= minCut) return sentenceIdx + 2;

  const spaceIdx = text.lastIndexOf(" ", maxLen);
  if (spaceIdx >= minCut) return spaceIdx + 1;

  return maxLen;
}

export function chunkExtractedDocument(
  extraction: DocumentExtractionResult
): PreparedDocumentChunk[] {
  const adaptiveTarget =
    extraction.charCount > 450_000
      ? Math.min(
          MAX_CHUNK_CHARS_LARGE_DOC,
          Math.max(
            DEFAULT_CHUNK_CHARS,
            Math.ceil(extraction.charCount / (MAX_CHUNKS_PER_DOCUMENT - 40))
          )
        )
      : DEFAULT_CHUNK_CHARS;
  const overlapChars = Math.min(
    DEFAULT_OVERLAP_CHARS,
    Math.floor(adaptiveTarget * 0.15)
  );

  const chunks: PreparedDocumentChunk[] = [];
  let chunkIndex = 0;

  for (const segment of extraction.segments) {
    if (chunks.length >= MAX_CHUNKS_PER_DOCUMENT) break;

    const clean = sanitizeChunkText(segment.text).trim();
    if (!clean) continue;

    if (clean.length <= adaptiveTarget) {
      chunks.push({
        chunkIndex,
        content: clean,
        tokenEstimate: Math.max(1, Math.ceil(clean.length / 4)),
        pageStart: segment.pageStart,
        pageEnd: segment.pageEnd,
        sectionTitle: segment.sectionTitle,
        rowStart: segment.rowStart,
        rowEnd: segment.rowEnd,
      });
      chunkIndex += 1;
      continue;
    }

    let cursor = 0;
    while (cursor < clean.length && chunks.length < MAX_CHUNKS_PER_DOCUMENT) {
      const remaining = clean.slice(cursor);
      const splitOffset = findCleanSplitIndex(remaining, adaptiveTarget);
      const slice = remaining.slice(0, splitOffset).trim();

      if (slice) {
        chunks.push({
          chunkIndex,
          content: slice,
          tokenEstimate: Math.max(1, Math.ceil(slice.length / 4)),
          pageStart: segment.pageStart,
          pageEnd: segment.pageEnd,
          sectionTitle: segment.sectionTitle,
          rowStart: segment.rowStart,
          rowEnd: segment.rowEnd,
        });
        chunkIndex += 1;
      }

      if (cursor + splitOffset >= clean.length) break;
      const nextCursor = cursor + Math.max(1, splitOffset - overlapChars);
      cursor = nextCursor > cursor ? nextCursor : cursor + splitOffset;
    }
  }

  return chunks;
}
