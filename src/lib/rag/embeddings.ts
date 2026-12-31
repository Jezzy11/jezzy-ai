import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { embed, embedMany } from "ai";

export const RAG_EMBEDDING_DIMENSIONS = 1536;
const EMBED_BATCH_SIZE = 48;

export interface EmbeddingProviderSelection {
  provider: "google" | "openai";
  model: string;
}

function getPreferredEmbeddingSelection(
  preferredModel?: string | null
): EmbeddingProviderSelection | null {
  const hasGoogle = Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim());
  const hasOpenAI = Boolean(process.env.OPENAI_API_KEY?.trim());

  if (preferredModel === "text-embedding-3-small" && hasOpenAI) {
    return { provider: "openai", model: "text-embedding-3-small" };
  }
  if (preferredModel === "gemini-embedding-001" && hasGoogle) {
    return { provider: "google", model: "gemini-embedding-001" };
  }

  if (hasGoogle) {
    return { provider: "google", model: "gemini-embedding-001" };
  }
  if (hasOpenAI) {
    return { provider: "openai", model: "text-embedding-3-small" };
  }
  return null;
}

export function getActiveEmbeddingInfo(): EmbeddingProviderSelection | null {
  return getPreferredEmbeddingSelection();
}

export async function embedDocumentChunks(
  texts: string[]
): Promise<{
  provider: string;
  model: string;
  embeddings: Array<number[] | null>;
}> {
  const selection = getPreferredEmbeddingSelection();
  if (!selection || texts.length === 0) {
    return {
      provider: "lexical",
      model: "none",
      embeddings: texts.map(() => null),
    };
  }

  const results: Array<number[] | null> = [];

  for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
    const batch = texts.slice(i, i + EMBED_BATCH_SIZE);
    try {
      if (selection.provider === "google") {
        const res = await embedMany({
          model: google.embedding("gemini-embedding-001"),
          values: batch,
          maxRetries: 2,
          providerOptions: {
            google: {
              outputDimensionality: RAG_EMBEDDING_DIMENSIONS,
              taskType: "RETRIEVAL_DOCUMENT",
            },
          },
        });
        for (const vec of res.embeddings) {
          results.push(vec);
        }
      } else {
        const res = await embedMany({
          model: openai.embedding("text-embedding-3-small"),
          values: batch,
          maxRetries: 2,
        });
        for (const vec of res.embeddings) {
          results.push(vec);
        }
      }
    } catch (error) {
      console.error(
        "[rag/embeddings] Batch embedding failed; falling back to lexical storage for batch:",
        error instanceof Error ? error.name : "UnknownError"
      );
      for (let j = 0; j < batch.length; j += 1) {
        results.push(null);
      }
    }
  }

  return {
    provider: selection.provider,
    model: selection.model,
    embeddings: results,
  };
}

export async function embedRetrievalQuery(
  query: string,
  targetModel?: string | null
): Promise<{
  model: string;
  embedding: number[];
} | null> {
  const selection = getPreferredEmbeddingSelection(targetModel);
  if (!selection) return null;

  const trimmed = query.trim().slice(0, 4_000);
  if (!trimmed) return null;

  try {
    if (selection.provider === "google") {
      const res = await embed({
        model: google.embedding("gemini-embedding-001"),
        value: trimmed,
        maxRetries: 1,
        providerOptions: {
          google: {
            outputDimensionality: RAG_EMBEDDING_DIMENSIONS,
            taskType: "RETRIEVAL_QUERY",
          },
        },
      });
      return {
        model: selection.model,
        embedding: res.embedding,
      };
    }

    const res = await embed({
      model: openai.embedding("text-embedding-3-small"),
      value: trimmed,
      maxRetries: 1,
    });
    return {
      model: selection.model,
      embedding: res.embedding,
    };
  } catch (error) {
    console.error(
      "[rag/embeddings] Query embedding failed; falling back to lexical retrieval:",
      error instanceof Error ? error.name : "UnknownError"
    );
    return null;
  }
}
