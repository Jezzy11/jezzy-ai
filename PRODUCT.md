# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are everyday knowledge workers, students, and software developers seeking quick, clear answers, writing and drafting help, code review/debugging, and question-answering over uploaded images, PDFs, and text files in a distraction-free workspace.

## Product Purpose

Jezzy AI provides a friendly, intelligent, conversational web assistant that helps users solve everyday problems, write clearly, understand technical concepts, and analyze documents or images without clutter or setup friction. Success means fast, natural, accurate answers—whether from text prompts or attached files—with reliable error recovery and zero lost user work.

## Positioning

A natural, clutter-free conversational assistant combining multi-provider flexibility (Google Gemini active, OpenAI and Anthropic Claude ready) with instant image, PDF, and text-file Q&A in a local-first workspace that requires no account to start.

## Operating Context

- Accessed via desktop and mobile web browsers (`http://localhost:3000` in development).
- Used for interactive multi-turn Q&A, code explanation and review (rendered with Markdown, GFM tables, and syntax highlighting), and ad-hoc document/image analysis.
- Local-first browser session workflow: conversations are stored in browser `localStorage`, while uploaded file binaries remain in session memory only and are not persisted across browser refreshes.

## Capabilities and Constraints

- **Active AI & streaming:** Next.js App Router `/api/chat` streaming endpoint powered by the Vercel AI SDK (`ai@7.1.21`), with Google Gemini (`gemini-3.5-flash-lite`) active and OpenAI / Anthropic Claude integrated in the provider registry (`src/lib/ai/providers.ts`).
- **Multimodal attachments:** Supports `JPG`, `JPEG`, `PNG`, `WebP`, `PDF`, and `TXT` uploads (`4 MB` per file, `8 MB` total, max `4` files per message) with magic-byte and size validation on the server (`src/lib/ai/attachment-server.ts`).
- **Conversation management:** Local browser `localStorage` persistence with auto-generated titles, stop-streaming control, per-conversation loading isolation, undoable deletion, and failed-submission retry/draft restoration.
- **Explicit constraints & undecided scope:**
  - Keep conversations local in browser `localStorage` for now (no authentication or database until explicitly planned in a later step).
  - Never expose server API keys (`OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `ANTHROPIC_API_KEY`) to frontend components or commit `.env.local`.
  - Never silently switch AI providers when a selected provider fails or lacks configuration.
  - OpenAI and Anthropic Claude live attachment/chat flows remain unverified until their API keys and model IDs are configured in `.env.local`.

## Brand Commitments

- **Name:** Jezzy AI.
- **Personality & voice:** Friendly, intelligent, helpful, professional, and conversational. Communicate naturally like a capable conversation partner; avoid filler greetings, repetitive sign-offs, and forced report-style formatting (`src/lib/ai/prompts.ts`).
- **Visual identity constraints:** Minimalist, professional chat workspace with a dark sidebar, clean white main chat area, and blue primary accents; preserve familiar, low-clutter chat ergonomics rather than over-decorating controls.

## Evidence on Hand

- Verified working frontend chat UI (`src/components/layout/chat-layout.tsx`, `src/components/chat/*`), `GET /api/providers`, and live streaming `POST /api/chat` with Google Gemini across single-turn, multi-turn, adaptive formatting, PNG image, PDF summary, and TXT analysis tests.
- Verified server-side validation rejections for spoofed MIME types, unsupported extensions, oversized files, invalid providers, and client-injected system roles.
- **Absences (do not fabricate):** No customer testimonials, usage benchmarks, pricing tiers, or live test results for OpenAI or Anthropic Claude.

## Product Principles

1. **Direct, natural conversation first:** Answer the user's question clearly without boilerplate greetings, forced headings, or repetitive sign-offs.
2. **Multi-provider choice without silent surprises:** Let users choose configured AI providers transparently, indicate readiness honestly, and surface clear recovery steps rather than switching providers silently.
3. **Instant file understanding without storage bloat:** Support everyday images, PDFs, and text files in-session while keeping `localStorage` fast and free of heavy binaries.
4. **Never strand the user's work:** Preserve drafts on error, allow stopping in-flight replies, and make destructive deletes recoverable.

## Accessibility & Inclusion

- Maintain WCAG AA text and UI contrast across both the white chat surface and dark sidebar.
- Support full keyboard operation, visible focus indicators, polite screen-reader status announcements, and comfortable `>= 44×44px` mobile touch targets.
