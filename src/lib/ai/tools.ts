import { tool } from "ai";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { documents } from "@/lib/db/schema";
import { saveUserGeneratedArtifact } from "@/lib/generators/artifact-storage";
import { buildGeneratedDocumentBuffer } from "@/lib/generators/document-generator";
import { updateUserDocumentMetadata } from "@/lib/rag/service";
import {
  fetchPublicWebpage,
  performWebSearch,
} from "@/lib/search/web-search";
import type { GeneratedFileArtifact, WebSourceCitation } from "@/types/chat";

export const ALLOWED_AI_TOOL_NAMES = [
  "web_search",
  "read_webpage",
  "calculate",
  "convert_units",
  "analyze_structured_data",
  "process_text",
  "get_current_datetime",
  "generate_document",
  "learn_document",
] as const;

const TOOL_EXECUTION_TIMEOUT_MS = 5_000;
const MAX_MATH_EXPRESSION_LENGTH = 300;
const MAX_DATA_RECORDS = 1_500;
const MAX_TEXT_PROCESS_CHARS = 40_000;

async function withToolTimeout<T>(
  label: string,
  task: () => Promise<T> | T,
  timeoutMs = TOOL_EXECUTION_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} exceeded the ${timeoutMs}ms execution limit.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ============================================================================
// 1. Safe Recursive-Descent Math Evaluator (No eval / Function)
// ============================================================================

type MathToken =
  | { type: "number"; value: number }
  | { type: "ident"; value: string }
  | { type: "op"; value: string }
  | { type: "paren"; value: "(" | ")" }
  | { type: "comma" };

function tokenizeMathExpression(raw: string): MathToken[] {
  const tokens: MathToken[] = [];
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let numStr = "";
      let dotCount = 0;
      while (i < raw.length && /[0-9.]/.test(raw[i])) {
        if (raw[i] === ".") dotCount += 1;
        if (dotCount > 1) {
          throw new Error(`Invalid number format near "${numStr}."`);
        }
        numStr += raw[i];
        i += 1;
      }
      // Scientific notation (e.g., 1e6, 2.5e-3)
      if (i < raw.length && (raw[i] === "e" || raw[i] === "E")) {
        numStr += raw[i];
        i += 1;
        if (i < raw.length && (raw[i] === "+" || raw[i] === "-")) {
          numStr += raw[i];
          i += 1;
        }
        let expDigits = 0;
        while (i < raw.length && /[0-9]/.test(raw[i])) {
          numStr += raw[i];
          i += 1;
          expDigits += 1;
        }
        if (expDigits === 0) {
          throw new Error(`Invalid scientific notation near "${numStr}"`);
        }
      }
      const value = Number(numStr);
      if (!Number.isFinite(value)) {
        throw new Error(`Number "${numStr}" is out of range.`);
      }
      tokens.push({ type: "number", value });
      continue;
    }

    if (/[a-zA-Z_]/.test(ch)) {
      let ident = "";
      while (i < raw.length && /[a-zA-Z0-9_]/.test(raw[i])) {
        ident += raw[i];
        i += 1;
      }
      tokens.push({ type: "ident", value: ident.toLowerCase() });
      continue;
    }

    if (ch === "*" && raw[i + 1] === "*") {
      tokens.push({ type: "op", value: "^" });
      i += 2;
      continue;
    }

    if ("+-*/%^".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i += 1;
      continue;
    }

    if (ch === "(" || ch === ")") {
      tokens.push({ type: "paren", value: ch });
      i += 1;
      continue;
    }

    if (ch === ",") {
      tokens.push({ type: "comma" });
      i += 1;
      continue;
    }

    throw new Error(`Unsupported character "${ch}" in expression.`);
  }

  return tokens;
}

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const MATH_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => {
    if (x < 0) throw new Error("Cannot take sqrt of a negative number.");
    return Math.sqrt(x);
  },
  abs: (x) => Math.abs(x),
  round: (x, decimals = 0) => {
    const factor = Math.pow(10, Math.min(Math.max(0, Math.trunc(decimals)), 12));
    return Math.round(x * factor) / factor;
  },
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  log: (x) => {
    if (x <= 0) throw new Error("log10 requires a positive number.");
    return Math.log10(x);
  },
  ln: (x) => {
    if (x <= 0) throw new Error("ln requires a positive number.");
    return Math.log(x);
  },
  pow: (a, b) => Math.pow(a, b),
  min: (...args) => {
    if (args.length === 0) throw new Error("min requires at least one argument.");
    return Math.min(...args);
  },
  max: (...args) => {
    if (args.length === 0) throw new Error("max requires at least one argument.");
    return Math.max(...args);
  },
};

export function evaluateSafeMathExpression(rawExpression: string): number {
  const trimmed = rawExpression.trim();
  if (!trimmed) {
    throw new Error("Expression cannot be empty.");
  }
  if (trimmed.length > MAX_MATH_EXPRESSION_LENGTH) {
    throw new Error(
      `Expression exceeds the ${MAX_MATH_EXPRESSION_LENGTH}-character limit.`
    );
  }

  const tokens = tokenizeMathExpression(trimmed);
  if (tokens.length === 0) {
    throw new Error("Expression cannot be empty.");
  }

  let cursor = 0;
  const peek = () => tokens[cursor];
  const consume = () => {
    const tok = tokens[cursor];
    cursor += 1;
    return tok;
  };

  function parseExpression(): number {
    let left = parseTerm();
    while (true) {
      const tok = peek();
      if (tok?.type === "op" && (tok.value === "+" || tok.value === "-")) {
        consume();
        const right = parseTerm();
        left = tok.value === "+" ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (true) {
      const tok = peek();
      if (
        tok?.type === "op" &&
        (tok.value === "*" || tok.value === "/" || tok.value === "%")
      ) {
        consume();
        const right = parsePower();
        if (tok.value === "*") left *= right;
        else if (tok.value === "/") {
          if (right === 0) throw new Error("Division by zero is undefined.");
          left /= right;
        } else {
          if (right === 0) throw new Error("Modulo by zero is undefined.");
          left %= right;
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    const tok = peek();
    if (tok?.type === "op" && tok.value === "^") {
      consume();
      const exponent = parsePower();
      return Math.pow(base, exponent);
    }
    return base;
  }

  function parseUnary(): number {
    const tok = peek();
    if (tok?.type === "op" && (tok.value === "+" || tok.value === "-")) {
      consume();
      const val = parseUnary();
      return tok.value === "-" ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) {
      throw new Error("Unexpected end of math expression.");
    }

    if (tok.type === "number") {
      consume();
      return tok.value;
    }

    if (tok.type === "paren" && tok.value === "(") {
      consume();
      const inner = parseExpression();
      const closing = consume();
      if (!closing || closing.type !== "paren" || closing.value !== ")") {
        throw new Error("Mismatched parentheses in expression.");
      }
      return inner;
    }

    if (tok.type === "ident") {
      consume();
      const next = peek();
      if (next?.type === "paren" && next.value === "(") {
        const fn = MATH_FUNCTIONS[tok.value];
        if (!fn) {
          throw new Error(`Unsupported math function "${tok.value}".`);
        }
        consume(); // '('
        const args: number[] = [];
        const maybeClose = peek();
        if (maybeClose && !(maybeClose.type === "paren" && maybeClose.value === ")")) {
          args.push(parseExpression());
          while (peek()?.type === "comma") {
            consume();
            args.push(parseExpression());
          }
        }
        const closing = consume();
        if (!closing || closing.type !== "paren" || closing.value !== ")") {
          throw new Error(`Missing closing parenthesis for "${tok.value}()".`);
        }
        const out = fn(...args);
        if (!Number.isFinite(out)) {
          throw new Error(`Calculation "${tok.value}()" resulted in a non-finite value.`);
        }
        return out;
      }

      if (Object.hasOwn(MATH_CONSTANTS, tok.value)) {
        return MATH_CONSTANTS[tok.value];
      }

      throw new Error(`Unknown symbol "${tok.value}" in math expression.`);
    }

    throw new Error("Unexpected token in math expression.");
  }

  const result = parseExpression();
  if (cursor < tokens.length) {
    throw new Error("Unexpected trailing tokens in math expression.");
  }
  if (!Number.isFinite(result)) {
    throw new Error("Calculation produced a non-finite result.");
  }
  return result;
}

// ============================================================================
// 2. Unit Conversion Tool
// ============================================================================

interface LinearUnitDef {
  category: "length" | "mass" | "time" | "data" | "speed" | "area" | "volume";
  toBase: number;
  label: string;
}

const LINEAR_UNITS: Record<string, LinearUnitDef> = {
  // Length (base: meter)
  mm: { category: "length", toBase: 0.001, label: "millimeters" },
  cm: { category: "length", toBase: 0.01, label: "centimeters" },
  m: { category: "length", toBase: 1, label: "meters" },
  km: { category: "length", toBase: 1000, label: "kilometers" },
  in: { category: "length", toBase: 0.0254, label: "inches" },
  ft: { category: "length", toBase: 0.3048, label: "feet" },
  yd: { category: "length", toBase: 0.9144, label: "yards" },
  mi: { category: "length", toBase: 1609.344, label: "miles" },

  // Mass (base: gram)
  mg: { category: "mass", toBase: 0.001, label: "milligrams" },
  g: { category: "mass", toBase: 1, label: "grams" },
  kg: { category: "mass", toBase: 1000, label: "kilograms" },
  oz: { category: "mass", toBase: 28.349523125, label: "ounces" },
  lb: { category: "mass", toBase: 453.59237, label: "pounds" },
  ton: { category: "mass", toBase: 1_000_000, label: "metric tons" },

  // Time (base: second)
  ms: { category: "time", toBase: 0.001, label: "milliseconds" },
  s: { category: "time", toBase: 1, label: "seconds" },
  min: { category: "time", toBase: 60, label: "minutes" },
  h: { category: "time", toBase: 3600, label: "hours" },
  day: { category: "time", toBase: 86400, label: "days" },
  week: { category: "time", toBase: 604800, label: "weeks" },

  // Data size (base: byte)
  b: { category: "data", toBase: 1, label: "bytes" },
  kb: { category: "data", toBase: 1_000, label: "kilobytes" },
  mb: { category: "data", toBase: 1_000_000, label: "megabytes" },
  gb: { category: "data", toBase: 1_000_000_000, label: "gigabytes" },
  tb: { category: "data", toBase: 1_000_000_000_000, label: "terabytes" },
  kib: { category: "data", toBase: 1024, label: "kibibytes" },
  mib: { category: "data", toBase: 1024 ** 2, label: "mebibytes" },
  gib: { category: "data", toBase: 1024 ** 3, label: "gibibytes" },

  // Speed (base: m/s)
  mps: { category: "speed", toBase: 1, label: "meters/second" },
  kmh: { category: "speed", toBase: 1 / 3.6, label: "km/hour" },
  mph: { category: "speed", toBase: 0.44704, label: "miles/hour" },
  knot: { category: "speed", toBase: 0.514444, label: "knots" },

  // Area (base: sq meter)
  sqm: { category: "area", toBase: 1, label: "square meters" },
  sqkm: { category: "area", toBase: 1_000_000, label: "square kilometers" },
  sqft: { category: "area", toBase: 0.09290304, label: "square feet" },
  acre: { category: "area", toBase: 4046.8564224, label: "acres" },
  hectare: { category: "area", toBase: 10_000, label: "hectares" },

  // Volume (base: liter)
  ml: { category: "volume", toBase: 0.001, label: "milliliters" },
  l: { category: "volume", toBase: 1, label: "liters" },
  cup: { category: "volume", toBase: 0.2365882365, label: "US cups" },
  floz: { category: "volume", toBase: 0.0295735296, label: "US fl oz" },
  gal: { category: "volume", toBase: 3.785411784, label: "US gallons" },
};

const UNIT_ALIASES: Record<string, string> = {
  millimeter: "mm",
  millimeters: "mm",
  centimeter: "cm",
  centimeters: "cm",
  meter: "m",
  meters: "m",
  kilometer: "km",
  kilometers: "km",
  inch: "in",
  inches: "in",
  foot: "ft",
  feet: "ft",
  yard: "yd",
  yards: "yd",
  mile: "mi",
  miles: "mi",
  gram: "g",
  grams: "g",
  kilogram: "kg",
  kilograms: "kg",
  ounce: "oz",
  ounces: "oz",
  pound: "lb",
  pounds: "lb",
  lbs: "lb",
  tonne: "ton",
  tons: "ton",
  celsius: "c",
  fahrenheit: "f",
  kelvin: "k",
  second: "s",
  seconds: "s",
  sec: "s",
  minute: "min",
  minutes: "min",
  hour: "h",
  hours: "h",
  hr: "h",
  days: "day",
  weeks: "week",
  byte: "b",
  bytes: "b",
  "km/h": "kmh",
  kph: "kmh",
  "m/s": "mps",
  knots: "knot",
  "sq m": "sqm",
  m2: "sqm",
  "sq km": "sqkm",
  km2: "sqkm",
  "sq ft": "sqft",
  ft2: "sqft",
  acres: "acre",
  hectares: "hectare",
  liter: "l",
  liters: "l",
  litre: "l",
  litres: "l",
  milliliter: "ml",
  milliliters: "ml",
  gallon: "gal",
  gallons: "gal",
  cups: "cup",
};

function normalizeUnitKey(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/^°/, "");
  return UNIT_ALIASES[cleaned] ?? cleaned;
}

export function convertUnitValue(
  value: number,
  fromUnitRaw: string,
  toUnitRaw: string
): {
  ok: true;
  inputValue: number;
  fromUnit: string;
  toUnit: string;
  result: number;
  formula: string;
} | {
  ok: false;
  error: string;
} {
  if (!Number.isFinite(value)) {
    return { ok: false, error: "Input value must be a finite number." };
  }

  const from = normalizeUnitKey(fromUnitRaw);
  const to = normalizeUnitKey(toUnitRaw);

  // Temperature conversions
  const tempUnits = new Set(["c", "f", "k"]);
  if (tempUnits.has(from) || tempUnits.has(to)) {
    if (!tempUnits.has(from) || !tempUnits.has(to)) {
      return {
        ok: false,
        error: `Cannot convert between temperature ("${fromUnitRaw}") and non-temperature ("${toUnitRaw}").`,
      };
    }
    let celsius = value;
    if (from === "f") celsius = ((value - 32) * 5) / 9;
    else if (from === "k") {
      if (value < 0) return { ok: false, error: "Kelvin temperature cannot be negative." };
      celsius = value - 273.15;
    }
    if (celsius < -273.15) {
      return { ok: false, error: "Temperature is below absolute zero (-273.15°C)." };
    }
    let out = celsius;
    if (to === "f") out = (celsius * 9) / 5 + 32;
    else if (to === "k") out = celsius + 273.15;

    const rounded = Number(out.toFixed(6));
    return {
      ok: true,
      inputValue: value,
      fromUnit: from.toUpperCase(),
      toUnit: to.toUpperCase(),
      result: rounded,
      formula:
        from === "c" && to === "f"
          ? `(${value} × 9/5) + 32 = ${rounded}`
          : from === "f" && to === "c"
            ? `(${value} − 32) × 5/9 = ${rounded}`
            : `Converted via Celsius (${Number(celsius.toFixed(4))} °C)`,
    };
  }

  const fromDef = LINEAR_UNITS[from];
  const toDef = LINEAR_UNITS[to];
  if (!fromDef) {
    return { ok: false, error: `Unsupported source unit "${fromUnitRaw}".` };
  }
  if (!toDef) {
    return { ok: false, error: `Unsupported target unit "${toUnitRaw}".` };
  }
  if (fromDef.category !== toDef.category) {
    return {
      ok: false,
      error: `Cannot convert ${fromDef.category} (${fromUnitRaw}) to ${toDef.category} (${toUnitRaw}).`,
    };
  }

  const baseVal = value * fromDef.toBase;
  const converted = baseVal / toDef.toBase;
  const rounded = Number(converted.toPrecision(10));
  const factor = Number((fromDef.toBase / toDef.toBase).toPrecision(8));

  return {
    ok: true,
    inputValue: value,
    fromUnit: fromDef.label,
    toUnit: toDef.label,
    result: rounded,
    formula: `${value} ${fromDef.label} × ${factor} = ${rounded} ${toDef.label}`,
  };
}

// ============================================================================
// 3. Structured Data & Text Utilities
// ============================================================================

function computeColumnStats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mean = sum / count;
  const mid = Math.floor(count / 2);
  const median =
    count % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const variance =
    sorted.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / count;

  return {
    count,
    sum: Number(sum.toFixed(6)),
    mean: Number(mean.toFixed(6)),
    median: Number(median.toFixed(6)),
    min: sorted[0],
    max: sorted[count - 1],
    stdDev: Number(Math.sqrt(variance).toFixed(6)),
  };
}

function parseCsvRecords(csvText: string): Array<Record<string, string>> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error("CSV input must include a header row and at least one data row.");
  }
  const splitRow = (line: string) => {
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const headers = splitRow(lines[0]);
  const rows: Array<Record<string, string>> = [];
  for (let r = 1; r < lines.length && rows.length < MAX_DATA_RECORDS; r += 1) {
    const vals = splitRow(lines[r]);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = vals[idx] ?? "";
    });
    rows.push(obj);
  }
  return rows;
}

export function analyzeStructuredDataset(input: {
  numbers?: number[];
  records?: Array<Record<string, unknown>>;
  csvText?: string;
  groupByColumn?: string;
}) {
  if (input.numbers && input.numbers.length > 0) {
    const cleanNums = input.numbers.slice(0, MAX_DATA_RECORDS);
    return {
      ok: true as const,
      kind: "numeric_series" as const,
      stats: computeColumnStats(cleanNums),
    };
  }

  let rows: Array<Record<string, unknown>> = [];
  if (input.csvText) {
    if (input.csvText.length > 50_000) {
      return {
        ok: false as const,
        error: "CSV input exceeds 50,000 characters. Upload large spreadsheets as attachments instead.",
      };
    }
    rows = parseCsvRecords(input.csvText);
  } else if (input.records && input.records.length > 0) {
    rows = input.records.slice(0, MAX_DATA_RECORDS);
  } else {
    return {
      ok: false as const,
      error: "Provide numbers, records, or csvText to analyze.",
    };
  }

  const columns = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      columns.add(key);
    }
  }

  const numericColumns: Record<string, ReturnType<typeof computeColumnStats>> = {};
  for (const col of columns) {
    const nums: number[] = [];
    for (const row of rows) {
      const val = row[col];
      if (typeof val === "number" && Number.isFinite(val)) {
        nums.push(val);
      } else if (typeof val === "string" && val.trim() !== "") {
        const parsed = Number(val.replace(/[$,\s]/g, ""));
        if (Number.isFinite(parsed)) nums.push(parsed);
      }
    }
    if (nums.length > 0 && nums.length >= Math.ceil(rows.length * 0.5)) {
      numericColumns[col] = computeColumnStats(nums);
    }
  }

  let groupedCounts: Record<string, number> | undefined;
  if (input.groupByColumn && columns.has(input.groupByColumn)) {
    groupedCounts = {};
    for (const row of rows) {
      const rawKey: unknown = row[input.groupByColumn];
      const key =
        rawKey === null || rawKey === undefined || rawKey === ""
          ? "(empty)"
          : String(rawKey).slice(0, 80);
      groupedCounts[key] = (groupedCounts[key] ?? 0) + 1;
    }
  }

  return {
    ok: true as const,
    kind: "table" as const,
    rowCount: rows.length,
    columns: Array.from(columns),
    numericColumns,
    ...(groupedCounts ? { groupedCounts } : {}),
  };
}

export function processTextUtility(input: {
  text: string;
  operation: "metrics" | "extract_key_sentences" | "dedupe_lines" | "sort_lines";
  maxSentences?: number;
}) {
  const text = input.text.slice(0, MAX_TEXT_PROCESS_CHARS);
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false as const, error: "Input text cannot be empty." };
  }

  const words = trimmed.split(/\s+/).filter(Boolean);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const sentences = trimmed
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (input.operation === "metrics") {
    return {
      ok: true as const,
      characters: text.length,
      words: words.length,
      lines: lines.length,
      sentences: sentences.length,
      estimatedReadingMinutes: Math.max(1, Math.ceil(words.length / 200)),
    };
  }

  if (input.operation === "dedupe_lines") {
    const unique = Array.from(new Set(lines));
    return {
      ok: true as const,
      originalLineCount: lines.length,
      uniqueLineCount: unique.length,
      lines: unique.slice(0, 200),
    };
  }

  if (input.operation === "sort_lines") {
    const sorted = [...lines].sort((a, b) => a.localeCompare(b));
    return {
      ok: true as const,
      lineCount: sorted.length,
      lines: sorted.slice(0, 200),
    };
  }

  // extract_key_sentences: rank sentences by keyword frequency cleanly
  const freq = new Map<string, number>();
  for (const w of words) {
    const clean = w.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (clean.length >= 4) {
      freq.set(clean, (freq.get(clean) ?? 0) + 1);
    }
  }
  const limit = Math.min(Math.max(1, input.maxSentences ?? 4), 10);
  const ranked = sentences
    .map((sentence, idx) => {
      const tokens = sentence
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/);
      const score =
        tokens.reduce((sum, t) => sum + (freq.get(t) ?? 0), 0) /
        Math.max(1, Math.sqrt(tokens.length));
      return { sentence, idx, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .sort((a, b) => a.idx - b.idx)
    .map((s) => s.sentence);

  return {
    ok: true as const,
    totalSentences: sentences.length,
    selectedSentences: ranked,
  };
}

// ============================================================================
// 4. Unified Chat Toolset Factory (Strict Allowlist)
// ============================================================================

export function buildJezzyChatTools(context: {
  userId?: string;
  conversationId?: string;
  onWebSourcesCollected?: (sources: WebSourceCitation[]) => void;
  onGeneratedFileCollected?: (artifact: GeneratedFileArtifact) => void;
  onDocumentsLearned?: (documentIds: string[]) => void;
}) {
  const seenUrls = new Set<string>();
  const seenArtifactIds = new Set<string>();
  const learnedDocIds = new Set<string>();

  return {
    web_search: tool({
      description:
        "Search the internet for current information, news, recent releases, or factual web sources. Returns clickable URLs, titles, dates, and untrusted snippets.",
      inputSchema: z.object({
        query: z.string().min(2).max(400),
        topic: z.enum(["general", "news"]).optional(),
        maxResults: z.number().int().min(1).max(8).optional(),
      }),
      execute: async ({ query, topic, maxResults }) =>
        withToolTimeout(
          "web_search",
          async () => {
            const res = await performWebSearch({ query, topic, maxResults });
            const fresh: WebSourceCitation[] = [];
            for (const item of res.results) {
              if (!seenUrls.has(item.url) && seenUrls.size < 12) {
                seenUrls.add(item.url);
                fresh.push(item);
              }
            }
            if (fresh.length > 0) {
              context.onWebSourcesCollected?.(fresh);
            }
            return res;
          },
          10_000
        ),
    }),

    read_webpage: tool({
      description:
        "Fetch readable text from a public http(s) URL returned by web_search or supplied by the user.",
      inputSchema: z.object({
        url: z.string().url(),
      }),
      execute: async ({ url }) =>
        withToolTimeout("read_webpage", () => fetchPublicWebpage(url), 10_000),
    }),

    calculate: tool({
      description:
        "Evaluate mathematical expressions accurately or calculate percentage change / percentage of a number. Always use this instead of mental arithmetic for multi-step math, percentages, roots, powers, or financial numbers.",
      inputSchema: z.object({
        mode: z
          .enum(["expression", "percentage_change", "percentage_of"])
          .optional()
          .default("expression"),
        expression: z.string().max(300).optional(),
        fromValue: z.number().optional(),
        toValue: z.number().optional(),
        percent: z.number().optional(),
        baseValue: z.number().optional(),
      }),
      execute: async (args) =>
        withToolTimeout("calculate", () => {
          try {
            if (args.mode === "percentage_change") {
              if (
                typeof args.fromValue !== "number" ||
                typeof args.toValue !== "number"
              ) {
                return {
                  ok: false,
                  error:
                    "percentage_change requires both fromValue and toValue numbers.",
                };
              }
              if (args.fromValue === 0) {
                return {
                  ok: false,
                  error:
                    "Percentage change from 0 is undefined (division by zero).",
                };
              }
              const diff = args.toValue - args.fromValue;
              const pct = (diff / Math.abs(args.fromValue)) * 100;
              return {
                ok: true,
                mode: "percentage_change",
                fromValue: args.fromValue,
                toValue: args.toValue,
                difference: Number(diff.toFixed(6)),
                percentageChange: Number(pct.toFixed(6)),
                formula: `((${args.toValue} - ${args.fromValue}) / |${args.fromValue}|) × 100 = ${Number(pct.toFixed(6))}%`,
              };
            }

            if (args.mode === "percentage_of") {
              if (
                typeof args.percent !== "number" ||
                typeof args.baseValue !== "number"
              ) {
                return {
                  ok: false,
                  error:
                    "percentage_of requires both percent and baseValue numbers.",
                };
              }
              const value = (args.percent / 100) * args.baseValue;
              return {
                ok: true,
                mode: "percentage_of",
                percent: args.percent,
                baseValue: args.baseValue,
                result: Number(value.toFixed(6)),
                formula: `(${args.percent} / 100) × ${args.baseValue} = ${Number(value.toFixed(6))}`,
              };
            }

            const expr = args.expression ?? "";
            const value = evaluateSafeMathExpression(expr);
            return {
              ok: true,
              mode: "expression",
              expression: expr,
              result: Number(value.toPrecision(12)),
            };
          } catch (error) {
            return {
              ok: false,
              error:
                error instanceof Error
                  ? error.message
                  : "Invalid calculation input.",
            };
          }
        }),
    }),

    convert_units: tool({
      description:
        "Convert a numeric measurement between units of length, mass, temperature (C/F/K), time, data size (B/KB/MB/GB/TB/KiB/MiB/GiB), speed, area, or volume.",
      inputSchema: z.object({
        value: z.number(),
        fromUnit: z.string().min(1).max(32),
        toUnit: z.string().min(1).max(32),
      }),
      execute: async ({ value, fromUnit, toUnit }) =>
        withToolTimeout("convert_units", () =>
          convertUnitValue(value, fromUnit, toUnit)
        ),
    }),

    analyze_structured_data: tool({
      description:
        "Compute exact summary statistics (count, sum, mean, median, min, max, stdDev, optional groupBy counts) over numeric arrays, JSON record lists, or CSV data.",
      inputSchema: z.object({
        numbers: z.array(z.number()).max(MAX_DATA_RECORDS).optional(),
        records: z.array(z.record(z.string(), z.unknown())).max(MAX_DATA_RECORDS).optional(),
        csvText: z.string().max(50_000).optional(),
        groupByColumn: z.string().max(80).optional(),
      }),
      execute: async (args) =>
        withToolTimeout("analyze_structured_data", () => {
          try {
            return analyzeStructuredDataset(args);
          } catch (error) {
            return {
              ok: false,
              error:
                error instanceof Error
                  ? error.message
                  : "Unable to analyze structured data.",
            };
          }
        }),
    }),

    process_text: tool({
      description:
        "Analyze or summarize text metrics (word/sentence counts, reading time), extract key sentences, deduplicate lines, or sort lines.",
      inputSchema: z.object({
        text: z.string().min(1).max(MAX_TEXT_PROCESS_CHARS),
        operation: z.enum([
          "metrics",
          "extract_key_sentences",
          "dedupe_lines",
          "sort_lines",
        ]),
        maxSentences: z.number().int().min(1).max(10).optional(),
      }),
      execute: async (args) =>
        withToolTimeout("process_text", () => processTextUtility(args)),
    }),

    get_current_datetime: tool({
      description:
        "Get the current server UTC timestamp and formatted date/time for a given IANA time zone (e.g. 'Asia/Manila', 'America/New_York', 'UTC').",
      inputSchema: z.object({
        timeZone: z.string().max(64).optional(),
      }),
      execute: async ({ timeZone }) =>
        withToolTimeout("get_current_datetime", () => {
          const now = new Date();
          const tz = timeZone?.trim() || "UTC";
          try {
            const formatted = new Intl.DateTimeFormat("en-US", {
              timeZone: tz,
              dateStyle: "full",
              timeStyle: "long",
            }).format(now);
            return {
              ok: true,
              isoUtc: now.toISOString(),
              timeZone: tz,
              formatted,
            };
          } catch {
            return {
              ok: false,
              error: `Invalid IANA time zone "${tz}".`,
              isoUtc: now.toISOString(),
            };
          }
        }),
    }),

    generate_document: tool({
      description:
        "Generate a downloadable document file (.docx Word, .pdf PDF, .xlsx Excel, .pptx PowerPoint, .txt Plain Text, or .md Markdown) for the authenticated user and attach it to this conversation.",
      inputSchema: z.object({
        format: z.enum(["docx", "pdf", "xlsx", "pptx", "txt", "md"]),
        title: z.string().min(1).max(140),
        fileName: z.string().max(120).optional(),
        markdownContent: z.string().max(60_000).optional(),
        sections: z
          .array(
            z.object({
              heading: z.string().max(160).optional(),
              paragraphs: z.array(z.string().max(6_000)).max(25).optional(),
              bullets: z.array(z.string().max(1_000)).max(40).optional(),
              table: z
                .object({
                  headers: z.array(z.string().max(120)).max(15),
                  rows: z.array(z.array(z.string().max(400))).max(150),
                })
                .optional(),
            })
          )
          .max(25)
          .optional(),
        sheets: z
          .array(
            z.object({
              name: z.string().max(31).optional(),
              headers: z.array(z.string().max(120)).max(25),
              rows: z
                .array(
                  z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))
                )
                .max(1_000),
            })
          )
          .max(6)
          .optional(),
        slides: z
          .array(
            z.object({
              title: z.string().max(140),
              subtitle: z.string().max(240).optional(),
              bullets: z.array(z.string().max(500)).max(10).optional(),
              notes: z.string().max(1_000).optional(),
            })
          )
          .max(25)
          .optional(),
      }),
      execute: async (args) =>
        withToolTimeout(
          "generate_document",
          async () => {
            if (!context.userId) {
              return {
                ok: false,
                error: "Authentication is required to generate files.",
              };
            }
            try {
              const built = await buildGeneratedDocumentBuffer({
                format: args.format,
                title: args.title,
                fileName: args.fileName,
                markdownContent: args.markdownContent,
                sections: args.sections,
                sheets: args.sheets,
                slides: args.slides,
              });
              const saved = await saveUserGeneratedArtifact({
                userId: context.userId,
                conversationId: context.conversationId ?? null,
                kind: "document",
                format: args.format,
                title: args.title,
                fileName: built.fileName,
                mimeType: built.mimeType,
                buffer: built.buffer,
                prompt: args.title,
              });
              if (
                !seenArtifactIds.has(saved.artifact.id) &&
                seenArtifactIds.size < 8
              ) {
                seenArtifactIds.add(saved.artifact.id);
                context.onGeneratedFileCollected?.(saved.artifact);
              }
              return {
                ok: true,
                artifactId: saved.artifact.id,
                fileName: saved.artifact.fileName,
                format: saved.artifact.format,
                fileSize: saved.artifact.fileSize,
                deduplicated: saved.deduplicated,
              };
            } catch (error) {
              return {
                ok: false,
                error:
                  error instanceof Error
                    ? error.message
                    : "Unable to generate the requested document.",
              };
            }
          },
          15_000
        ),
    }),

    learn_document: tool({
      description:
        "Save uploaded documents from the current conversation into the user's permanent Knowledge library so they are available across future conversations. ONLY call this tool when the user explicitly asks to learn, study, remember, or save a document/notes/material for future questions.",
      inputSchema: z.object({
        documentName: z.string().max(120).optional(),
      }),
      execute: async ({ documentName }) =>
        withToolTimeout(
          "learn_document",
          async () => {
            if (!context.userId || !context.conversationId) {
              return {
                ok: false,
                error:
                  "An active conversation with uploaded documents is required to save them to permanent knowledge.",
              };
            }

            const db = getDb();
            const convDocs = await db
              .select()
              .from(documents)
              .where(
                and(
                  eq(documents.userId, context.userId),
                  eq(documents.conversationId, context.conversationId),
                  eq(documents.scope, "conversation"),
                  eq(documents.status, "ready")
                )
              )
              .orderBy(desc(documents.updatedAt))
              .limit(15);

            const targetFilter = documentName?.trim().toLowerCase();
            const matchingDocs = targetFilter
              ? convDocs.filter(
                  (d) =>
                    d.fileName.toLowerCase().includes(targetFilter) ||
                    d.title.toLowerCase().includes(targetFilter)
                )
              : convDocs;

            if (matchingDocs.length === 0) {
              // Check whether it is already saved in permanent knowledge.
              const alreadySaved = await db
                .select()
                .from(documents)
                .where(
                  and(
                    eq(documents.userId, context.userId),
                    eq(documents.scope, "saved"),
                    eq(documents.status, "ready")
                  )
                )
                .orderBy(desc(documents.updatedAt))
                .limit(10);

              if (
                targetFilter &&
                alreadySaved.some(
                  (d) =>
                    d.fileName.toLowerCase().includes(targetFilter) ||
                    d.title.toLowerCase().includes(targetFilter)
                )
              ) {
                return {
                  ok: true,
                  alreadySaved: true,
                  message: `"${documentName}" is already saved in your permanent Knowledge library.`,
                };
              }

              return {
                ok: false,
                error:
                  "No newly uploaded indexed document was found in this conversation to learn. Upload a PDF, DOCX, XLSX, CSV, or TXT file first.",
              };
            }

            const learned: Array<{
              id: string;
              fileName: string;
              chunkCount: number;
              pageCount: number | null;
            }> = [];

            for (const doc of matchingDocs) {
              const updated = await updateUserDocumentMetadata(
                context.userId,
                doc.id,
                { scope: "saved" }
              );
              if (updated) {
                learned.push({
                  id: updated.id,
                  fileName: updated.fileName,
                  chunkCount: updated.chunkCount,
                  pageCount: updated.pageCount,
                });
                learnedDocIds.add(updated.id);
              }
            }

            if (learned.length > 0) {
              context.onDocumentsLearned?.(Array.from(learnedDocIds));
            }

            return {
              ok: learned.length > 0,
              learnedDocuments: learned,
              message:
                learned.length > 0
                  ? `Saved ${learned.map((d) => d.fileName).join(", ")} to your permanent Knowledge library for future conversations.`
                  : "Could not promote the document to saved Knowledge.",
            };
          },
          10_000
        ),
    }),
  };
}
