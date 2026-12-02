import { useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  BookMarked,
  Check,
  ChevronDown,
  Copy,
  FlaskConical,
  Globe,
  Link2,
  Maximize2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { LorebookEntry, LorebookSimulateResult } from "@/types";

export function LorebookPanel() {
  const {
    sessionTree,
    lorebooks,
    activeLorebookDetail,
    selectLorebook,
    createLorebook,
    importLorebookFile,
    toggleLorebookBind,
    deleteLorebook,
    createLorebookEntry,
    updateLorebookEntry,
    deleteLorebookEntry,
  } = useWorkspaceStore();

  const character = sessionTree?.character;
  const session = sessionTree?.session;

  const [showNewBook, setShowNewBook] = useState(false);
  const [newBookName, setNewBookName] = useState("");
  const [newBookGlobal, setNewBookGlobal] = useState(false);

  const [editingEntry, setEditingEntry] = useState<Partial<LorebookEntry> | null>(null);
  const [keysInput, setKeysInput] = useState("");
  const [secKeysInput, setSecKeysInput] = useState("");

  // Reader & Filter UX
  const [entrySearch, setEntrySearch] = useState("");
  const [entryFilter, setEntryFilter] = useState<"all" | "enabled" | "constant" | "selective">("all");
  const [expandedEntryIds, setExpandedEntryIds] = useState<Record<string, boolean>>({});
  const [readingEntry, setReadingEntry] = useState<LorebookEntry | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Trigger Simulator
  const [simText, setSimText] = useState("");
  const [simResult, setSimResult] = useState<LorebookSimulateResult | null>(null);
  const [simRunning, setSimRunning] = useState(false);

  const importInputRef = useRef<HTMLInputElement>(null);

  const handleCreateBook = async (e: FormEvent) => {
    e.preventDefault();
    if (!newBookName.trim()) return;
    await createLorebook({
      name: newBookName.trim(),
      is_global: newBookGlobal,
      bind_character_id: !newBookGlobal ? character?.id ?? null : null,
    });
    setNewBookName("");
    setNewBookGlobal(false);
    setShowNewBook(false);
  };

  const handleImportBook = async (file: File | undefined) => {
    if (!file) return;
    await importLorebookFile(file, character?.id ?? null, false);
  };

  const openEntryEditor = (entry?: LorebookEntry) => {
    if (entry) {
      setEditingEntry(entry);
      setKeysInput(entry.keys.join(", "));
      setSecKeysInput(entry.secondary_keys.join(", "));
    } else {
      setEditingEntry({
        name: "",
        content: "",
        enabled: true,
        trigger_mode: "selective",
        selective_logic: "AND_ANY",
        use_regex: false,
        case_sensitive: false,
        insertion_position: "at_depth",
        insertion_depth: 1,
        insertion_order: 100,
        role: "system",
      });
      setKeysInput("");
      setSecKeysInput("");
    }
  };

  const handleSaveEntry = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeLorebookDetail || !editingEntry) return;
    const payload = {
      name: (editingEntry.name ?? "").trim() || "未命名条目",
      content: editingEntry.content ?? "",
      enabled: editingEntry.enabled ?? true,
      trigger_mode: editingEntry.trigger_mode ?? "selective",
      keys: keysInput
        .split(/[,，]/)
        .map((k) => k.trim())
        .filter(Boolean),
      secondary_keys: secKeysInput
        .split(/[,，]/)
        .map((k) => k.trim())
        .filter(Boolean),
      selective_logic: editingEntry.selective_logic ?? "AND_ANY",
      use_regex: editingEntry.use_regex ?? false,
      case_sensitive: editingEntry.case_sensitive ?? false,
      insertion_position:
        editingEntry.trigger_mode === "constant"
          ? editingEntry.insertion_position === "before_char"
            ? "before_char"
            : "after_char"
          : "at_depth",
      insertion_depth: editingEntry.insertion_depth ?? 1,
      insertion_order: editingEntry.insertion_order ?? 100,
      role: editingEntry.role ?? "system",
    };

    if (editingEntry.id) {
      await updateLorebookEntry(activeLorebookDetail.id, editingEntry.id, payload);
    } else {
      await createLorebookEntry(activeLorebookDetail.id, payload);
    }
    setEditingEntry(null);
  };

  const handleSimulate = async () => {
    if (!session) return;
    setSimRunning(true);
    try {
      const res = await api.simulateLorebooks(session.id, simText);
      setSimResult(res);
    } finally {
      setSimRunning(false);
    }
  };

  // Detail View for a single Lorebook's entries
  if (activeLorebookDetail) {
    return (
      <div className="space-y-3.5 text-xs">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setEditingEntry(null);
              selectLorebook(null);
            }}
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[#6B5E57] hover:bg-white hover:text-[#1F1A17]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回世界书列表
          </button>
          <button
            type="button"
            onClick={() => openEntryEditor()}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1 font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            <Plus className="h-3.5 w-3.5" />
            新增条目
          </button>
        </div>

        <div className="warm-card rounded-2xl p-3.5">
          <div className="flex items-center justify-between">
            <span className="font-medium text-sm text-[#1F1A17]">
              {activeLorebookDetail.name}
            </span>
            <span className="text-[10.5px] text-[#8E817A]">
              扫描 {activeLorebookDetail.scan_depth} 轮 · 预算 {activeLorebookDetail.token_budget} tok
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[#786B65]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#3E8E63]" />
              绿灯常驻 {activeLorebookDetail.constant_count}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#4A7BB8]" />
              蓝灯触发 {activeLorebookDetail.selective_count}
            </span>
            {activeLorebookDetail.recursive_scanning && (
              <span className="rounded-full bg-[#F2EBE3] px-2 py-0.5 text-[10px]">
                递归扫描
              </span>
            )}
          </div>
        </div>

        {/* Entry Add / Edit Form */}
        {editingEntry && (
          <form
            onSubmit={handleSaveEntry}
            className="warm-card rounded-2xl border-[var(--accent)]/40 p-3.5 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="font-medium text-[#1F1A17]">
                {editingEntry.id ? "编辑世界书条目" : "新建世界书条目"}
              </span>
              <div className="inline-flex rounded-full bg-[#F2ECE5] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() =>
                    setEditingEntry((prev) => ({ ...prev, trigger_mode: "constant" }))
                  }
                  className={cn(
                    "rounded-full px-2.5 py-0.5 transition",
                    editingEntry.trigger_mode === "constant"
                      ? "bg-[#E7F4EC] font-medium text-[#2E744E]"
                      : "text-[#786B65]"
                  )}
                >
                  🟢 绿灯常驻
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEditingEntry((prev) => ({ ...prev, trigger_mode: "selective" }))
                  }
                  className={cn(
                    "rounded-full px-2.5 py-0.5 transition",
                    editingEntry.trigger_mode !== "constant"
                      ? "bg-[#E9F1FA] font-medium text-[#34649C]"
                      : "text-[#786B65]"
                  )}
                >
                  🔵 蓝灯触发
                </button>
              </div>
            </div>

            <input
              required
              value={editingEntry.name ?? ""}
              onChange={(e) =>
                setEditingEntry((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="条目名称（例如：公寓书房暗格）"
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-1.5 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />

            {editingEntry.trigger_mode !== "constant" && (
              <>
                <input
                  value={keysInput}
                  onChange={(e) => setKeysInput(e.target.value)}
                  placeholder="主触发词（逗号分隔，支持 /regex/i 正则）"
                  className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-1.5 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={secKeysInput}
                    onChange={(e) => setSecKeysInput(e.target.value)}
                    placeholder="可选次级词"
                    className="rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-1.5 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <select
                    value={editingEntry.selective_logic ?? "AND_ANY"}
                    onChange={(e) =>
                      setEditingEntry((prev) => ({
                        ...prev,
                        selective_logic: e.target.value as LorebookEntry["selective_logic"],
                      }))
                    }
                    className="rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2 py-1.5 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                  >
                    <option value="AND_ANY">逻辑: AND_ANY</option>
                    <option value="AND_ALL">逻辑: AND_ALL</option>
                    <option value="NOT_ANY">逻辑: NOT_ANY</option>
                    <option value="NOT_ALL">逻辑: NOT_ALL</option>
                  </select>
                </div>
              </>
            )}

            <textarea
              required
              rows={8}
              value={editingEntry.content ?? ""}
              onChange={(e) =>
                setEditingEntry((prev) => ({ ...prev, content: e.target.value }))
              }
              placeholder={
                editingEntry.trigger_mode === "constant"
                  ? "写入常驻设定（锁定在 Zone 1 静态缓存区，请勿包含 {{time}}）..."
                  : "命中关键词时注入对话尾部的世界观/人物记忆..."
              }
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 leading-relaxed text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B5E57]">
              <div className="flex items-center gap-3">
                {editingEntry.trigger_mode !== "constant" && (
                  <label className="inline-flex cursor-pointer items-center gap-1">
                    <input
                      type="checkbox"
                      checked={editingEntry.use_regex ?? false}
                      onChange={(e) =>
                        setEditingEntry((prev) => ({ ...prev, use_regex: e.target.checked }))
                      }
                      className="accent-[var(--accent)]"
                    />
                    正则
                  </label>
                )}
                <label className="inline-flex items-center gap-1">
                  深度
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={editingEntry.insertion_depth ?? 1}
                    onChange={(e) =>
                      setEditingEntry((prev) => ({
                        ...prev,
                        insertion_depth: parseInt(e.target.value || "1", 10),
                      }))
                    }
                    className="w-11 rounded-lg border border-[#E5DBD0] bg-[#FAF8F5] px-1.5 py-0.5 text-center"
                  />
                </label>
                <label className="inline-flex items-center gap-1">
                  排序
                  <input
                    type="number"
                    value={editingEntry.insertion_order ?? 100}
                    onChange={(e) =>
                      setEditingEntry((prev) => ({
                        ...prev,
                        insertion_order: parseInt(e.target.value || "100", 10),
                      }))
                    }
                    className="w-12 rounded-lg border border-[#E5DBD0] bg-[#FAF8F5] px-1.5 py-0.5 text-center"
                  />
                </label>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="rounded-full px-3 py-1 text-[#786B65] hover:bg-[#F4EFEA]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-full bg-[var(--accent)] px-3.5 py-1 font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  保存条目
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Entry Search & Filter Bar */}
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#9C8F88]" />
            <input
              value={entrySearch}
              onChange={(e) => setEntrySearch(e.target.value)}
              placeholder="搜索条目名称、触发词或正文内容..."
              className="w-full rounded-xl border border-[#E5DBD0] bg-white py-1.5 pl-8 pr-3 text-[11.5px] text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            {(
              [
                { id: "all", label: `全部 (${activeLorebookDetail.entries.length})` },
                {
                  id: "enabled",
                  label: `已启用 (${activeLorebookDetail.entries.filter((e) => e.enabled).length})`,
                },
                { id: "constant", label: "🟢 绿灯常驻" },
                { id: "selective", label: "🔵 蓝灯触发" },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setEntryFilter(f.id)}
                className={cn(
                  "rounded-full border px-2.5 py-0.5 transition",
                  entryFilter === f.id
                    ? "border-[var(--accent)]/55 bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                    : "border-[#E6DCD2] bg-white text-[#6B5E57] hover:border-[var(--accent)]/35"
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Entry Cards */}
        <div className="space-y-2">
          {(() => {
            const q = entrySearch.trim().toLowerCase();
            const filteredEntries = activeLorebookDetail.entries.filter((e) => {
              if (entryFilter === "enabled" && !e.enabled) return false;
              if (entryFilter === "constant" && e.trigger_mode !== "constant") return false;
              if (entryFilter === "selective" && e.trigger_mode === "constant") return false;
              if (!q) return true;
              return (
                e.name.toLowerCase().includes(q) ||
                e.content.toLowerCase().includes(q) ||
                e.keys.some((k) => k.toLowerCase().includes(q))
              );
            });
            if (filteredEntries.length === 0) {
              return (
                <div className="rounded-2xl border border-dashed border-[#E2D8CC] p-6 text-center text-[#9A8E88]">
                  {activeLorebookDetail.entries.length === 0
                    ? "暂无条目，点击右上角「新增条目」添加绿灯常驻或蓝灯触发设定。"
                    : "没有匹配该筛选条件的世界书条目。"}
                </div>
              );
            }
            return filteredEntries.map((entry) => {
              const isConst = entry.trigger_mode === "constant";
              const isExpanded = !!expandedEntryIds[entry.id];
              return (
                <div
                  key={entry.id}
                  className={cn(
                    "warm-card rounded-2xl p-3 transition",
                    !entry.enabled && "opacity-55"
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedEntryIds((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))
                      }
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            "h-2 w-2 shrink-0 rounded-full",
                            isConst ? "bg-[#3E8E63]" : "bg-[#4A7BB8]"
                          )}
                          title={isConst ? "绿灯常驻 (Zone 1)" : "蓝灯关键词触发 (Zone 3)"}
                        />
                        <span className="truncate font-medium text-[#1F1A17]">
                          {entry.name}
                        </span>
                        <span className="shrink-0 text-[10px] text-[#9A8E88]">
                          {entry.token_count} tok
                        </span>
                        <ChevronDown
                          className={cn(
                            "h-3 w-3 shrink-0 text-[#A49892] transition",
                            isExpanded && "rotate-180"
                          )}
                        />
                      </div>

                      {!isConst && entry.keys.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {entry.keys.slice(0, isExpanded ? 20 : 5).map((k, idx) => (
                            <span
                              key={idx}
                              className="rounded-full bg-[#EDF3FA] px-2 py-0.5 text-[10px] text-[#356399]"
                            >
                              {k}
                            </span>
                          ))}
                        </div>
                      )}

                      <p
                        className={cn(
                          "mt-1.5 m-0 text-[11.5px] leading-relaxed text-[#5F524C] whitespace-pre-wrap break-words",
                          !isExpanded && "line-clamp-3 text-[#786B65]"
                        )}
                      >
                        {entry.content}
                      </p>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        title="大窗仔细阅读"
                        onClick={() => setReadingEntry(entry)}
                        className="rounded-full p-1 text-[#8E817A] hover:bg-[#F3ECE4] hover:text-[var(--accent)]"
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="编辑此条目"
                        onClick={() => openEntryEditor(entry)}
                        className="rounded-full p-1 text-[#8E817A] hover:bg-[#F3ECE4] hover:text-[#1F1A17]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <input
                        type="checkbox"
                        checked={entry.enabled}
                        onChange={(e) =>
                          updateLorebookEntry(activeLorebookDetail.id, entry.id, {
                            enabled: e.target.checked,
                          })
                        }
                        title="启用 / 停用"
                        className="mx-0.5 h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      <button
                        type="button"
                        title="删除条目"
                        onClick={() =>
                          deleteLorebookEntry(activeLorebookDetail.id, entry.id)
                        }
                        className="rounded-full p-1 text-[#A49892] hover:bg-[#FCECEE] hover:text-[#B04558]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {entry.warnings.length > 0 && (
                    <div className="mt-2 flex items-start gap-1 rounded-xl bg-[#FDF5EE] px-2.5 py-1.5 text-[10.5px] text-[#9A5326]">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{entry.warnings[0]}</span>
                    </div>
                  )}
                </div>
              );
            });
          })()}
        </div>

        {/* Full-Screen Reader Modal for Long Lorebook Entries */}
        {readingEntry && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
            onClick={() => setReadingEntry(null)}
          >
            <div
              className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[#E6DCD2] bg-[#FBF9F6] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-[#EAE0D6] px-5 py-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "h-2.5 w-2.5 shrink-0 rounded-full",
                        readingEntry.trigger_mode === "constant" ? "bg-[#3E8E63]" : "bg-[#4A7BB8]"
                      )}
                    />
                    <h3 className="m-0 truncate text-sm font-semibold text-[#1F1A17]">
                      {readingEntry.name}
                    </h3>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#8E817A]">
                    {readingEntry.trigger_mode === "constant" ? "绿灯常驻 (Zone 1)" : "蓝灯关键词触发 (Zone 3)"} ·{" "}
                    {readingEntry.content.length} 字 · 约 {readingEntry.token_count} tokens · 排序 {readingEntry.insertion_order}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(readingEntry.content);
                      setCopiedId(readingEntry.id);
                      setTimeout(() => setCopiedId(null), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-[#E5DBD0] bg-white px-2.5 py-1 text-[11px] text-[#5F524C] hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
                  >
                    {copiedId === readingEntry.id ? (
                      <>
                        <Check className="h-3 w-3 text-[#2E744E]" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        复制全文
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = readingEntry;
                      setReadingEntry(null);
                      openEntryEditor(target);
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1 text-[11px] font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    <Pencil className="h-3 w-3" />
                    去编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => setReadingEntry(null)}
                    className="rounded-full p-1.5 text-[#8A7D76] hover:bg-black/5 hover:text-[#1F1A17]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {readingEntry.keys.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-[#EFE7DE] bg-[#F7F3EE] px-5 py-2">
                  <span className="text-[11px] text-[#8E817A]">触发词：</span>
                  {readingEntry.keys.map((k, idx) => (
                    <span
                      key={idx}
                      className="rounded-full bg-[#EDF3FA] px-2.5 py-0.5 text-[11px] text-[#356399]"
                    >
                      {k}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex-1 overflow-y-auto px-6 py-4">
                <div className="whitespace-pre-wrap break-words text-[13.5px] leading-[1.8] text-[#2A231F]">
                  {readingEntry.content}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Main Lorebooks List + Trigger Simulator
  return (
    <div className="space-y-4 text-xs">
      {/* Quick Actions */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setShowNewBook((v) => !v)}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E5DBD0] bg-white px-3 py-2 font-medium text-[#4F433D] transition hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
        >
          <Plus className="h-3.5 w-3.5" />
          新建世界书
        </button>
        <button
          type="button"
          onClick={() => importInputRef.current?.click()}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E5DBD0] bg-white px-3 py-2 font-medium text-[#4F433D] transition hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
        >
          <Upload className="h-3.5 w-3.5" />
          导入酒馆 JSON
        </button>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => handleImportBook(e.target.files?.[0])}
        />
      </div>

      {showNewBook && (
        <form onSubmit={handleCreateBook} className="warm-card rounded-2xl p-3.5 space-y-2.5">
          <input
            required
            value={newBookName}
            onChange={(e) => setNewBookName(e.target.value)}
            placeholder="世界书名称（例如：城市夜色设定集）"
            className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-1.5 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
          />
          <div className="flex items-center justify-between">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#6B5E57]">
              <input
                type="checkbox"
                checked={newBookGlobal}
                onChange={(e) => setNewBookGlobal(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              全局生效（所有角色共享）
            </label>
            <button
              type="submit"
              className="rounded-full bg-[var(--accent)] px-3.5 py-1 font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              创建
            </button>
          </div>
        </form>
      )}

      {/* Lorebooks Catalog */}
      <div className="space-y-2">
        {lorebooks.length === 0 ? (
          <div className="warm-card rounded-2xl p-5 text-center text-[#8E817A]">
            <BookMarked className="mx-auto mb-2 h-6 w-6 opacity-50" />
            <p className="m-0">暂无世界书。导入含内嵌世界书的 V2/V3 角色卡，或在此新建/导入 JSON。</p>
          </div>
        ) : (
          lorebooks.map((book) => {
            const isActiveForChar = book.is_global || (book.bound_to_character && book.bound_enabled);
            return (
              <div
                key={book.id}
                className={cn(
                  "warm-card rounded-2xl p-3.5 transition",
                  isActiveForChar && "border-[var(--accent)]/35"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => selectLorebook(book.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      {book.is_global ? (
                        <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      ) : (
                        <BookMarked className="h-3.5 w-3.5 shrink-0 text-[#8A7D76]" />
                      )}
                      <span className="truncate font-medium text-[#1F1A17] hover:text-[var(--accent)]">
                        {book.name}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10.5px] text-[#8E817A]">
                      <span>🟢 {book.constant_count} 常驻</span>
                      <span>🔵 {book.selective_count} 触发</span>
                      <span>· 点击管理条目</span>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {!book.is_global && character && (
                      <button
                        type="button"
                        onClick={() =>
                          toggleLorebookBind(book.id, character.id, !isActiveForChar)
                        }
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] transition",
                          isActiveForChar
                            ? "border-[var(--accent)]/40 bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                            : "border-[#E5DBD0] bg-[#FAF8F5] text-[#8A7D76] hover:text-[#1F1A17]"
                        )}
                      >
                        <Link2 className="h-3 w-3" />
                        {isActiveForChar ? "已挂载" : "挂载"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`确定删除世界书「${book.name}」吗？`)) {
                          deleteLorebook(book.id);
                        }
                      }}
                      className="rounded-full p-1 text-[#A49892] hover:bg-[#FCECEE] hover:text-[#B04558]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Live Trigger Simulator */}
      {session && (
        <div className="warm-card rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#1F1A17]">
              <FlaskConical className="h-3.5 w-3.5 text-[var(--accent)]" />
              世界书触发模拟器
            </span>
            <span className="text-[10px] text-[#9A8E88]">验证蓝灯命中且顶部缓存不击穿</span>
          </div>

          <div className="flex gap-2">
            <input
              value={simText}
              onChange={(e) => setSimText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSimulate()}
              placeholder="输入一句测试台词检验蓝灯触发..."
              className="flex-1 rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-1.5 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSimulate}
              disabled={simRunning}
              className="rounded-xl bg-[var(--accent)] px-3 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {simRunning ? "..." : "测试"}
            </button>
          </div>

          {simResult && (
            <div className="space-y-2 rounded-xl bg-[#FAF6F1] p-3 text-[11px]">
              <div className="flex items-center justify-between text-[#6B5E57]">
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="h-3 w-3 text-[var(--accent)]" />
                  Zone 1 前缀锁：
                  <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px]">
                    {simResult.zone1_prefix_hash}
                  </code>
                </span>
                <span>
                  常驻 {simResult.total_constant_tokens} / 触发 {simResult.total_selective_tokens} tok
                </span>
              </div>

              {simResult.constant_entries.length > 0 && (
                <div>
                  <div className="mb-1 text-[10.5px] font-medium text-[#2E744E]">
                    🟢 绿灯常驻（Zone 1 静态缓存）
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {simResult.constant_entries.map((e) => (
                      <span
                        key={e.id}
                        className="rounded-full bg-[#E7F4EC] px-2 py-0.5 text-[10.5px] text-[#2E744E]"
                      >
                        {e.name} ({e.token_count})
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-1 text-[10.5px] font-medium text-[#34649C]">
                  🔵 蓝灯命中（Zone 3 动态尾部）
                </div>
                {simResult.triggered_selective_entries.length === 0 ? (
                  <span className="text-[#9A8E88]">未命中蓝灯关键词</span>
                ) : (
                  <div className="space-y-1">
                    {simResult.triggered_selective_entries.map((e) => (
                      <div
                        key={e.id}
                        className="flex items-center justify-between rounded-lg bg-[#EBF3FC] px-2.5 py-1 text-[#2E598A]"
                      >
                        <span className="truncate font-medium">{e.name}</span>
                        <span className="ml-2 shrink-0 text-[10px]">
                          命中「{e.matched_key}」· {e.token_count} tok
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {simResult.budget_dropped.length > 0 && (
                <div className="text-[10.5px] text-[#9A5326]">
                  超出 Token 预算未注入：{simResult.budget_dropped.map((d) => d.name).join("、")}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
