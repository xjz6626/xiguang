import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Heart, MapPin, Shirt, Sparkles, Flame, Clock } from "lucide-react";

import { parseTavernContent, type InlineToken } from "@/lib/tavernParser";
import { cn } from "@/lib/utils";
import type { StatusData } from "@/types";

interface TavernRichTextProps {
  rawContent: string;
  externalThink?: string | null;
  persistedStatus?: StatusData | null;
  isStreaming?: boolean;
}

function renderToken(token: InlineToken, idx: number) {
  switch (token.type) {
    case "dialogue":
      return (
        <span key={idx} className="rp-dialogue">
          {token.text}
        </span>
      );
    case "action":
      return (
        <em key={idx} className="rp-action">
          {token.text}
        </em>
      );
    case "thought":
      return (
        <span key={idx} className="rp-ooc mx-0.5">
          {token.text}
        </span>
      );
    default:
      return <span key={idx}>{token.text}</span>;
  }
}

export function ThinkCapsule({
  content,
  streaming,
}: {
  content: string;
  streaming: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="mb-3.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="group inline-flex items-center gap-2 rounded-full border border-line bg-sunken/90 px-3 py-1 text-xs text-ink-subtle transition-colors hover:border-line-strong hover:text-ink-soft"
      >
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full bg-accent",
            streaming && "animate-pulse"
          )}
        />
        <Sparkles className="h-3 w-3 text-accent/80" />
        <span>
          {streaming ? "正在轻声思索..." : `思绪沉淀 · ${content.length} 字`}
        </span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 transition-transform duration-200",
            open && "rotate-180"
          )}
        />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="privacy-prose mt-2 rounded-2xl border border-line-soft bg-sunken px-4 py-3 text-[13px] leading-relaxed text-ink-subtle whitespace-pre-wrap">
              {content}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function StatusCard({ status }: { status: StatusData }) {
  const [showExtras, setShowExtras] = useState(false);
  const hasAffinity = typeof status.affinity === "number";
  const hasIntimacy = typeof status.intimacy === "number";
  const extrasEntries = status.extras ? Object.entries(status.extras) : [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="privacy-prose mt-4 rounded-2xl border border-line bg-sunken/90 px-4 py-3.5"
    >
      {(hasAffinity || hasIntimacy) && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {hasAffinity && (
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink-muted">
                  <Heart className="h-3.5 w-3.5 text-accent" />
                  好感度
                </span>
                <span className="font-medium tabular-nums text-accent">
                  {status.affinity}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-accent-soft">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(0, Math.min(100, status.affinity ?? 0))}%` }}
                  transition={{ duration: 0.55, ease: "easeOut" }}
                  className="accent-gradient-x h-full rounded-full"
                />
              </div>
            </div>
          )}

          {hasIntimacy && (
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink-muted">
                  <Flame className="h-3.5 w-3.5 text-accent" />
                  亲密度
                </span>
                <span className="font-medium tabular-nums text-accent">
                  {status.intimacy}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-accent-soft">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(0, Math.min(100, status.intimacy ?? 0))}%` }}
                  transition={{ duration: 0.55, ease: "easeOut" }}
                  className="accent-gradient-x h-full rounded-full"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {(status.mood || status.outfit || status.location || status.time) && (
        <div
          className={cn(
            "flex flex-wrap items-center gap-2 text-xs text-ink-muted",
            (hasAffinity || hasIntimacy) && "mt-3 border-t border-line pt-2.5"
          )}
        >
          {status.mood && (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-accent">
              <Sparkles className="h-3 w-3" />
              {status.mood}
            </span>
          )}
          {status.outfit && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-card/80 px-2.5 py-1">
              <Shirt className="h-3 w-3 text-ink-faint" />
              {status.outfit}
            </span>
          )}
          {status.location && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-card/80 px-2.5 py-1">
              <MapPin className="h-3 w-3 text-ink-faint" />
              {status.location}
            </span>
          )}
          {status.time && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-card/80 px-2.5 py-1">
              <Clock className="h-3 w-3 text-ink-faint" />
              {status.time}
            </span>
          )}
          {extrasEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setShowExtras((v) => !v)}
              className="ml-auto text-[11px] text-ink-faint underline-offset-2 hover:text-accent hover:underline"
            >
              {showExtras ? "收起详情" : `+${extrasEntries.length} 项情境`}
            </button>
          )}
        </div>
      )}

      {showExtras && extrasEntries.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-line pt-2 text-[11px] text-ink-subtle">
          {extrasEntries.map(([k, v]) => (
            <span
              key={k}
              className="rounded-lg bg-card/75 px-2 py-0.5 border border-line-soft"
            >
              <span className="text-ink-quiet">{k}: </span>
              <span>{typeof v === "object" ? JSON.stringify(v) : String(v)}</span>
            </span>
          ))}
        </div>
      )}
    </motion.div>
  );
}

export function TavernRichText({
  rawContent,
  externalThink,
  persistedStatus,
  isStreaming = false,
}: TavernRichTextProps) {
  const parsed = parseTavernContent(
    rawContent,
    externalThink,
    persistedStatus,
    isStreaming
  );

  return (
    <div>
      {parsed.thinkText && (
        <ThinkCapsule
          content={parsed.thinkText}
          streaming={parsed.isThinkingStreaming || (isStreaming && parsed.paragraphs.length === 0)}
        />
      )}

      <div className="rp-prose privacy-prose space-y-3.5">
        {parsed.paragraphs.length === 0 && isStreaming ? (
          <div className="flex items-center gap-2 py-1 text-sm text-ink-quiet">
            <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent" />
            <span>正在书写回复...</span>
          </div>
        ) : (
          parsed.paragraphs.map((tokens, pIdx) => (
            <p key={pIdx} className="m-0 break-words">
              {tokens.map(renderToken)}
            </p>
          ))
        )}
      </div>

      {parsed.isStatusStreaming && !parsed.statusData && (
        <div className="mt-4 flex items-center gap-2 rounded-2xl border border-line-soft bg-sunken/70 px-4 py-2.5 text-xs text-ink-faint">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
          正在同步情境状态卡片...
        </div>
      )}

      {parsed.statusData && <StatusCard status={parsed.statusData} />}
    </div>
  );
}
