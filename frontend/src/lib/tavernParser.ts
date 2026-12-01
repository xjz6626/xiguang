/**
 * Deterministic single-pass Tavern RP prose lexer (AST tokenizer).
 *
 * Handles:
 * - <think>...</think> (including streaming unclosed tags)
 * - <status>...</status> (hides incomplete JSON during streaming so immersion never breaks)
 * - "straight quotes", “Chinese quotes”, 「corner quotes」 -> DialogueNode
 * - *single-asterisk actions* -> ActionNode
 * - (inner thought / OOC) & （中文括号心理） -> ThoughtNode
 */

import type { StatusData } from "@/types";

export type InlineToken =
  | { type: "dialogue"; text: string }
  | { type: "action"; text: string }
  | { type: "thought"; text: string }
  | { type: "plain"; text: string };

export interface ParsedTavernMessage {
  thinkText: string | null;
  isThinkingStreaming: boolean;
  statusData: StatusData | null;
  isStatusStreaming: boolean;
  paragraphs: InlineToken[][];
}

const THINK_CLOSED_RE = /<think\b[^>]*>([\s\S]*?)<\/think>/gi;
const THINK_OPEN_RE = /<think\b[^>]*>([\s\S]*)$/i;
const STATUS_CLOSED_RE = /<status\b[^>]*>([\s\S]*?)<\/status>/gi;
const STATUS_OPEN_RE = /<status\b[^>]*>[\s\S]*$/i;

// Ordered inline tokenizer: quotes, single-asterisk action, parenthetical thought/OOC
const INLINE_TOKEN_RE =
  /(“[^”]+”|"[^"\n]+"|「[^」]+」)|((?<!\*)\*[^*\n]+\*(?!\*))|(\([^()\n]+\)|（[^（）\n]+）)/g;

function tryParseStatusClient(raw: string): StatusData | null {
  const cleaned = raw
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();
  if (!cleaned) return null;
  try {
    const fixed = cleaned
      .replace(/,\s*([}\]])/g, "$1")
      .replace(/[“”]/g, '"');
    const obj = JSON.parse(fixed);
    if (obj && typeof obj === "object") {
      return obj as StatusData;
    }
  } catch {
    return null;
  }
  return null;
}

export function tokenizeParagraph(line: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let lastIndex = 0;

  INLINE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "plain", text: line.slice(lastIndex, match.index) });
    }
    if (match[1]) {
      tokens.push({ type: "dialogue", text: match[1] });
    } else if (match[2]) {
      // Strip outer *...* markers cleanly for pure Warm Editorial rendering
      tokens.push({ type: "action", text: match[2].slice(1, -1) });
    } else if (match[3]) {
      tokens.push({ type: "thought", text: match[3] });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < line.length) {
    tokens.push({ type: "plain", text: line.slice(lastIndex) });
  }
  return tokens;
}

export function parseTavernContent(
  rawContent: string,
  externalThink?: string | null,
  persistedStatus?: StatusData | null,
  isStreaming = false
): ParsedTavernMessage {
  let working = rawContent || "";
  const thinkParts: string[] = [];
  let isThinkingStreaming = false;
  let isStatusStreaming = false;

  if (externalThink && externalThink.trim()) {
    thinkParts.push(externalThink.trim());
  }

  working = working.replace(THINK_CLOSED_RE, (_m, inner: string) => {
    if (inner.trim()) thinkParts.push(inner.trim());
    return "";
  });

  if (/<think\b/i.test(working)) {
    const openMatch = working.match(THINK_OPEN_RE);
    if (openMatch) {
      if (openMatch[1].trim()) thinkParts.push(openMatch[1].trim());
      working = working.slice(0, openMatch.index);
      if (isStreaming) isThinkingStreaming = true;
    }
  }

  let clientParsedStatus: StatusData | null = null;
  working = working.replace(STATUS_CLOSED_RE, (_m, inner: string) => {
    const parsed = tryParseStatusClient(inner);
    if (parsed) clientParsedStatus = parsed;
    return "";
  });

  // Hide partially streamed <status> JSON cleanly
  if (/<status\b/i.test(working)) {
    working = working.replace(STATUS_OPEN_RE, "");
    if (isStreaming) isStatusStreaming = true;
  } else if (isStreaming && /<statu?s?$/i.test(working.trimEnd())) {
    // Also hide partial opening tag like "<stat" at the tail while streaming
    working = working.replace(/<statu?s?$/i, "");
    isStatusStreaming = true;
  }

  const trimmed = working.trim();
  const paragraphs = trimmed
    ? trimmed
        .split(/\n{1,}/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map(tokenizeParagraph)
    : [];

  return {
    thinkText: thinkParts.length > 0 ? thinkParts.join("\n\n") : null,
    isThinkingStreaming,
    statusData: persistedStatus ?? clientParsedStatus,
    isStatusStreaming,
    paragraphs,
  };
}
