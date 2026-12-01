import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, Feather, Square, Sparkles } from "lucide-react";

import { MessageBubble } from "@/components/chat/MessageBubble";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export function ChatStage() {
  const {
    sessionTree,
    streaming,
    sendMessage,
    stopGeneration,
    setRightOpen,
  } = useWorkspaceStore();

  const [draft, setDraft] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const activePath = sessionTree?.active_path ?? [];
  const character = sessionTree?.character;
  const persona = sessionTree?.persona ?? null;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activePath.length, streaming.rawBuffer.length]);

  const handleSend = async () => {
    if (!draft.trim() || streaming.active) return;
    const text = draft;
    setDraft("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    await sendMessage(text);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const insertWrap = (left: string, right: string) => {
    const el = textareaRef.current;
    if (!el) {
      setDraft((d) => `${d}${left}${right}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = draft.slice(start, end);
    const next = draft.slice(0, start) + left + selected + right + draft.slice(end);
    setDraft(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + left.length + selected.length;
      el.setSelectionRange(pos, pos);
    });
  };

  if (!sessionTree || !character) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center">
        <div className="max-w-sm space-y-2">
          <Feather className="mx-auto h-7 w-7 text-[var(--accent)]/70" />
          <p className="font-serif text-base text-[#4F433D]">正在铺展你的私密叙事空间...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Scrollable Pure Editorial Stage (~70% focus measure) */}
      <div className="flex-1 overflow-y-auto px-4 pb-8 pt-6 sm:px-8">
        <div className="mx-auto w-full max-w-[760px] space-y-7">
          {activePath.map((node) => {
            const isTarget =
              streaming.active && streaming.assistantMessageId === node.id;
            return (
              <MessageBubble
                key={node.id}
                node={node}
                character={character}
                persona={persona}
                isStreamingTarget={isTarget}
                streamRawBuffer={isTarget ? streaming.rawBuffer : ""}
                streamReasoningBuffer={isTarget ? streaming.reasoningBuffer : ""}
              />
            );
          })}

          {streaming.error && (
            <div className="rounded-2xl border border-[#F0C8D0] bg-[#FDF2F4] px-4 py-3 text-xs text-[#A3364B]">
              {streaming.error}
            </div>
          )}

          <div ref={bottomRef} className="h-4" />
        </div>
      </div>

      {/* Warm Editorial Floating Composer */}
      <div className="shrink-0 bg-gradient-to-t from-[#FAF8F5] via-[#FAF8F5]/95 to-transparent px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 sm:px-8">
        <div className="mx-auto w-full max-w-[760px]">
          <div className="warm-card warm-shadow-soft rounded-[24px] px-4 pb-3 pt-3 transition-shadow focus-within:border-[var(--accent)]/45 focus-within:ring-2 focus-within:ring-[var(--accent-ring)]">
            <textarea
              ref={textareaRef}
              rows={2}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = `${Math.min(e.target.scrollHeight, 180)}px`;
              }}
              onKeyDown={handleKeyDown}
              placeholder={`对 ${character.name} 说点什么，或用 *动作描写* 推进夜色...（Enter 发送，Shift+Enter 换行）`}
              className="privacy-prose max-h-[180px] w-full resize-none bg-transparent text-[14.5px] leading-relaxed text-[#1F1A17] placeholder:text-[#ABA099] focus:outline-none"
            />

            <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#F2EAE2] pt-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => insertWrap("*", "*")}
                  className="rounded-full border border-[#EAE0D6] bg-[#FAF8F5] px-2.5 py-1 text-[11px] text-[#786B65] transition hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
                  title="插入 *动作描写*"
                >
                  *动作*
                </button>
                <button
                  type="button"
                  onClick={() => insertWrap("“", "”")}
                  className="rounded-full border border-[#EAE0D6] bg-[#FAF8F5] px-2.5 py-1 text-[11px] text-[#786B65] transition hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
                  title="插入 “台词”"
                >
                  “台词”
                </button>
                <button
                  type="button"
                  onClick={() => setRightOpen(true, "context")}
                  className="hidden items-center gap-1 rounded-full border border-[#EAE0D6] bg-[#FAF8F5] px-2.5 py-1 text-[11px] text-[#786B65] transition hover:border-[var(--accent)]/40 hover:text-[var(--accent)] sm:inline-flex"
                  title="编辑动态尾部 Author's Note"
                >
                  <Sparkles className="h-3 w-3 text-[var(--accent)]" />
                  Author&apos;s Note
                </button>
              </div>

              <div className="flex items-center gap-2">
                {streaming.active ? (
                  <button
                    type="button"
                    onClick={() => stopGeneration()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#3A302B] px-4 py-1.5 text-xs font-medium text-white transition hover:bg-[#1F1A17]"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    停止
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSend}
                    disabled={!draft.trim()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white shadow-xs transition hover:bg-[var(--accent-hover)] disabled:opacity-40"
                  >
                    <span>发送</span>
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
