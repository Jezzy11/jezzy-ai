import dns from "node:dns/promises";
import net from "node:net";
import type { WebSourceCitation } from "@/types/chat";

export type WebSearchProviderId =
  | "auto"
  | "tavily"
  | "brave"
  | "serper"
  | "public";

export interface WebSearchResponse {
  ok: boolean;
  providerUsed: string;
  isDedicatedWebSearch: boolean;
  results: WebSourceCitation[];
  note?: string;
}

const SEARCH_TIMEOUT_MS = 8_000;
const PAGE_READ_TIMEOUT_MS = 8_000;
const MAX_PAGE_BYTES = 140_000;
const MAX_PAGE_TEXT_CHARS = 4_000;
const MAX_WEBPAGE_REDIRECTS = 3;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

function sanitizeHttpUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function getDomainLabel(url: string, fallback = "web"): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return fallback;
  }
}

function normalizeDateString(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const trimmed = raw.trim();
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return trimmed.slice(0, 32);
}

function stripHtmlText(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isPrivateOrBlockedIp(ip: string): boolean {
  const cleaned = ip.toLowerCase();
  if (cleaned === "::1" || cleaned === "::") return true;
  if (cleaned.startsWith("fe80:") || cleaned.startsWith("fc") || cleaned.startsWith("fd")) {
    return true;
  }
  if (cleaned.startsWith("::ffff:")) {
    return isPrivateOrBlockedIp(cleaned.slice(7));
  }
  const v4 = net.isIPv4(cleaned);
  if (v4) {
    const parts = cleaned.split(".").map((n) => Number(n));
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  const safe = sanitizeHttpUrl(rawUrl);
  if (!safe) {
    throw new Error("Only public http:// or https:// URLs can be read.");
  }
  const parsed = new URL(safe);
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("Local or private hostnames cannot be accessed.");
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error("Private network IP addresses cannot be accessed.");
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true }).catch(() => []);
  if (records.length === 0) {
    throw new Error(`Could not resolve host "${host}".`);
  }
  for (const record of records) {
    if (isPrivateOrBlockedIp(record.address)) {
      throw new Error("Target host resolves to a restricted network address.");
    }
  }
  return parsed;
}

function resolveConfiguredSearchProvider(): WebSearchProviderId {
  const raw = process.env.WEB_SEARCH_PROVIDER?.trim().toLowerCase();
  if (
    raw === "tavily" ||
    raw === "brave" ||
    raw === "serper" ||
    raw === "public"
  ) {
    return raw;
  }
  if (process.env.TAVILY_API_KEY?.trim()) return "tavily";
  if (process.env.BRAVE_SEARCH_API_KEY?.trim()) return "brave";
  if (process.env.SERPER_API_KEY?.trim()) return "serper";
  return "public";
}

export function getSearchConfigurationStatus(): {
  activeProvider: WebSearchProviderId;
  hasDedicatedSearchApiKey: boolean;
} {
  const activeProvider = resolveConfiguredSearchProvider();
  return {
    activeProvider,
    hasDedicatedSearchApiKey: activeProvider !== "public",
  };
}

async function searchWithTavily(
  query: string,
  maxResults: number,
  topic: "general" | "news"
): Promise<WebSearchResponse> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("TAVILY_API_KEY is not configured.");
  }

  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      topic,
      search_depth: "basic",
      max_results: maxResults,
      include_answer: false,
    }),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Tavily search failed (${res.status}).`);
  }

  const data = (await res.json()) as {
    results?: Array<{
      title?: unknown;
      url?: unknown;
      content?: unknown;
      published_date?: unknown;
    }>;
  };

  const results: WebSourceCitation[] = [];
  for (const item of data.results ?? []) {
    const url = sanitizeHttpUrl(item.url);
    if (!url) continue;
    results.push({
      title:
        typeof item.title === "string" && item.title.trim()
          ? item.title.trim().slice(0, 180)
          : url,
      url,
      snippet:
        typeof item.content === "string"
          ? item.content.replace(/\s+/g, " ").trim().slice(0, 480)
          : "",
      publishedDate: normalizeDateString(item.published_date),
      source: getDomainLabel(url),
    });
  }

  return {
    ok: results.length > 0,
    providerUsed: "Tavily Web Search",
    isDedicatedWebSearch: true,
    results,
  };
}

async function searchWithBrave(
  query: string,
  maxResults: number
): Promise<WebSearchResponse> {
  const apiKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("BRAVE_SEARCH_API_KEY is not configured.");
  }

  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`;
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "X-Subscription-Token": apiKey,
    },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Brave search failed (${res.status}).`);
  }

  const data = (await res.json()) as {
    web?: {
      results?: Array<{
        title?: unknown;
        url?: unknown;
        description?: unknown;
        page_age?: unknown;
      }>;
    };
  };

  const results: WebSourceCitation[] = [];
  for (const item of data.web?.results ?? []) {
    const itemUrl = sanitizeHttpUrl(item.url);
    if (!itemUrl) continue;
    results.push({
      title:
        typeof item.title === "string" && item.title.trim()
          ? item.title.trim().slice(0, 180)
          : itemUrl,
      url: itemUrl,
      snippet:
        typeof item.description === "string"
          ? stripHtmlText(item.description).slice(0, 480)
          : "",
      publishedDate: normalizeDateString(item.page_age),
      source: getDomainLabel(itemUrl),
    });
  }

  return {
    ok: results.length > 0,
    providerUsed: "Brave Search",
    isDedicatedWebSearch: true,
    results,
  };
}

async function searchWithSerper(
  query: string,
  maxResults: number
): Promise<WebSearchResponse> {
  const apiKey = process.env.SERPER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("SERPER_API_KEY is not configured.");
  }

  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-KEY": apiKey,
    },
    body: JSON.stringify({ q: query, num: maxResults }),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Serper search failed (${res.status}).`);
  }

  const data = (await res.json()) as {
    organic?: Array<{
      title?: unknown;
      link?: unknown;
      snippet?: unknown;
      date?: unknown;
    }>;
  };

  const results: WebSourceCitation[] = [];
  for (const item of data.organic ?? []) {
    const itemUrl = sanitizeHttpUrl(item.link);
    if (!itemUrl) continue;
    results.push({
      title:
        typeof item.title === "string" && item.title.trim()
          ? item.title.trim().slice(0, 180)
          : itemUrl,
      url: itemUrl,
      snippet:
        typeof item.snippet === "string"
          ? item.snippet.replace(/\s+/g, " ").trim().slice(0, 480)
          : "",
      publishedDate: normalizeDateString(item.date),
      source: getDomainLabel(itemUrl),
    });
  }

  return {
    ok: results.length > 0,
    providerUsed: "Serper Google Search",
    isDedicatedWebSearch: true,
    results,
  };
}

async function searchWikipedia(query: string): Promise<WebSourceCitation[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=3`;
  const res = await fetch(url, {
    headers: { "User-Agent": "JezzyAI/1.0" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    query?: {
      search?: Array<{
        title?: string;
        snippet?: string;
        timestamp?: string;
      }>;
    };
  };
  const out: WebSourceCitation[] = [];
  for (const item of data.query?.search ?? []) {
    if (!item.title) continue;
    const articleUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(
      item.title.replace(/\s+/g, "_")
    )}`;
    out.push({
      title: item.title,
      url: articleUrl,
      snippet: item.snippet ? stripHtmlText(item.snippet).slice(0, 420) : "",
      publishedDate: normalizeDateString(item.timestamp),
      source: "en.wikipedia.org",
    });
  }
  return out;
}

async function searchHackerNews(query: string): Promise<WebSourceCitation[]> {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=4`;
  const res = await fetch(url, {
    headers: { "User-Agent": "JezzyAI/1.0" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    hits?: Array<{
      title?: string;
      url?: string;
      story_text?: string;
      created_at?: string;
      objectID?: string;
    }>;
  };
  const out: WebSourceCitation[] = [];
  for (const hit of data.hits ?? []) {
    if (!hit.title) continue;
    const targetUrl =
      sanitizeHttpUrl(hit.url) ??
      (hit.objectID
        ? `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.objectID)}`
        : null);
    if (!targetUrl) continue;
    out.push({
      title: hit.title.slice(0, 180),
      url: targetUrl,
      snippet: hit.story_text
        ? stripHtmlText(hit.story_text).slice(0, 380)
        : `Discussion / link shared on Hacker News (${getDomainLabel(targetUrl)}).`,
      publishedDate: normalizeDateString(hit.created_at),
      source: getDomainLabel(targetUrl),
    });
  }
  return out;
}

async function searchDuckDuckGoInstant(
  query: string
): Promise<WebSourceCitation[]> {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const res = await fetch(url, {
    headers: { "User-Agent": "JezzyAI/1.0" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    Heading?: string;
    Abstract?: string;
    AbstractURL?: string;
    AbstractSource?: string;
  };
  const itemUrl = sanitizeHttpUrl(data.AbstractURL);
  if (!itemUrl || !data.Abstract?.trim()) return [];
  return [
    {
      title: data.Heading?.trim() || data.AbstractSource || itemUrl,
      url: itemUrl,
      snippet: data.Abstract.trim().slice(0, 420),
      publishedDate: null,
      source: getDomainLabel(itemUrl),
    },
  ];
}

async function searchArxiv(query: string): Promise<WebSourceCitation[]> {
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=3&sortBy=submittedDate&sortOrder=descending`;
  const res = await fetch(url, {
    headers: { "User-Agent": "JezzyAI/1.0" },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const xml = await res.text();
  const entries = xml.split("<entry>").slice(1, 4);
  const out: WebSourceCitation[] = [];
  for (const entry of entries) {
    const idMatch = /<id>([^<]+)<\/id>/.exec(entry);
    const titleMatch = /<title>([\s\S]*?)<\/title>/.exec(entry);
    const summaryMatch = /<summary>([\s\S]*?)<\/summary>/.exec(entry);
    const publishedMatch = /<published>([^<]+)<\/published>/.exec(entry);
    const itemUrl = sanitizeHttpUrl(idMatch?.[1]);
    if (!itemUrl || !titleMatch?.[1]) continue;
    out.push({
      title: titleMatch[1].replace(/\s+/g, " ").trim().slice(0, 180),
      url: itemUrl,
      snippet: summaryMatch?.[1]
        ? summaryMatch[1].replace(/\s+/g, " ").trim().slice(0, 400)
        : "",
      publishedDate: normalizeDateString(publishedMatch?.[1]),
      source: "arxiv.org",
    });
  }
  return out;
}

async function searchWithPublicSources(
  query: string,
  maxResults: number
): Promise<WebSearchResponse> {
  const settled = await Promise.allSettled([
    searchWikipedia(query),
    searchHackerNews(query),
    searchDuckDuckGoInstant(query),
    searchArxiv(query),
  ]);

  const seenUrls = new Set<string>();
  const combined: WebSourceCitation[] = [];

  for (const outcome of settled) {
    if (outcome.status !== "fulfilled") continue;
    for (const item of outcome.value) {
      if (seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      combined.push(item);
      if (combined.length >= maxResults) break;
    }
    if (combined.length >= maxResults) break;
  }

  return {
    ok: combined.length > 0,
    providerUsed: "Public Web Sources (Wikipedia, Hacker News, arXiv, DuckDuckGo Instant)",
    isDedicatedWebSearch: false,
    results: combined,
    note:
      combined.length > 0
        ? "Using public API sources (for broad real-time open-web search across all websites, set TAVILY_API_KEY, BRAVE_SEARCH_API_KEY, or SERPER_API_KEY in .env.local)."
        : "No matching public web results were found for this query.",
  };
}

/**
 * Executes a live web search through the configured server-side provider
 * with strict timeouts, sanitized URLs, and safe fallback behavior.
 */
export async function performWebSearch(input: {
  query: string;
  maxResults?: number;
  topic?: "general" | "news";
}): Promise<WebSearchResponse> {
  const query = input.query.trim().slice(0, 400);
  if (!query) {
    return {
      ok: false,
      providerUsed: "none",
      isDedicatedWebSearch: false,
      results: [],
      note: "Search query was empty.",
    };
  }

  const maxResults = Math.min(Math.max(1, input.maxResults ?? 6), 8);
  const topic = input.topic === "news" ? "news" : "general";
  const provider = resolveConfiguredSearchProvider();

  try {
    switch (provider) {
      case "tavily":
        return await searchWithTavily(query, maxResults, topic);
      case "brave":
        return await searchWithBrave(query, maxResults);
      case "serper":
        return await searchWithSerper(query, maxResults);
      case "public":
      default:
        return await searchWithPublicSources(query, maxResults);
    }
  } catch (error) {
    return {
      ok: false,
      providerUsed: provider,
      isDedicatedWebSearch: provider !== "public",
      results: [],
      note:
        error instanceof Error
          ? `Live web search failed: ${error.message}`
          : "Live web search failed due to a network or provider error.",
    };
  }
}

/**
 * Safely reads text content from a public http(s) webpage with SSRF guards,
 * manual redirect validation (blocking localhost/private/metadata hops and loops),
 * bounded download size, and untrusted-content isolation.
 */
export async function fetchPublicWebpage(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<{
  ok: boolean;
  url: string;
  title: string;
  excerpt: string;
  error?: string;
}> {
  try {
    let currentUrl = await assertSafePublicUrl(rawUrl);
    const visited = new Set<string>([currentUrl.toString()]);
    let res: Response | null = null;

    for (let redirectCount = 0; redirectCount <= MAX_WEBPAGE_REDIRECTS; redirectCount += 1) {
      res = await fetchImpl(currentUrl.toString(), {
        headers: {
          "User-Agent": "JezzyAI/1.0",
          Accept: "text/html, text/plain, application/json",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(PAGE_READ_TIMEOUT_MS),
      });

      if (!REDIRECT_STATUS_CODES.has(res.status)) {
        break;
      }

      const locationHeader = res.headers.get("location")?.trim();
      if (!locationHeader) {
        return {
          ok: false,
          url: currentUrl.toString(),
          title: "",
          excerpt: "",
          error: "Website returned a redirect without a valid destination.",
        };
      }

      if (redirectCount >= MAX_WEBPAGE_REDIRECTS) {
        return {
          ok: false,
          url: currentUrl.toString(),
          title: "",
          excerpt: "",
          error: `Website exceeded the maximum of ${MAX_WEBPAGE_REDIRECTS} redirects.`,
        };
      }

      let resolvedTarget: string;
      try {
        resolvedTarget = new URL(locationHeader, currentUrl).toString();
      } catch {
        return {
          ok: false,
          url: currentUrl.toString(),
          title: "",
          excerpt: "",
          error: "Website returned a malformed redirect location.",
        };
      }

      const validatedNext = await assertSafePublicUrl(resolvedTarget);
      const nextStr = validatedNext.toString();
      if (visited.has(nextStr)) {
        return {
          ok: false,
          url: nextStr,
          title: "",
          excerpt: "",
          error: "Website entered a redirect loop.",
        };
      }

      visited.add(nextStr);
      currentUrl = validatedNext;
    }

    if (!res) {
      return {
        ok: false,
        url: rawUrl,
        title: "",
        excerpt: "",
        error: "Unable to read the requested webpage.",
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        url: currentUrl.toString(),
        title: "",
        excerpt: "",
        error: `Website returned HTTP ${res.status}.`,
      };
    }

    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (
      !contentType.includes("text/") &&
      !contentType.includes("application/json") &&
      !contentType.includes("application/xml")
    ) {
      return {
        ok: false,
        url: currentUrl.toString(),
        title: "",
        excerpt: "",
        error: `Unsupported webpage content type (${contentType || "binary"}).`,
      };
    }

    const raw = (await res.text()).slice(0, MAX_PAGE_BYTES);
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
    const title = titleMatch?.[1]
      ? stripHtmlText(titleMatch[1]).slice(0, 180)
      : currentUrl.hostname;
    const excerpt = stripHtmlText(raw).slice(0, MAX_PAGE_TEXT_CHARS);

    return {
      ok: Boolean(excerpt),
      url: currentUrl.toString(),
      title,
      excerpt: excerpt || "The page did not contain readable text.",
    };
  } catch (error) {
    return {
      ok: false,
      url: rawUrl,
      title: "",
      excerpt: "",
      error:
        error instanceof Error
          ? error.message
          : "Unable to read the requested webpage.",
    };
  }
}
