import { useEffect, useState, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  BookMarked,
  Check,
  CheckCircle2,
  Database,
  Loader2,
  Maximize2,
  Minimize2,
  Palette,
  Pencil,
  RefreshCw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Star,
  Volume2,
  X,
  XCircle,
} from "lucide-react";

import { ApiSettingsCard } from "@/components/drawer/ApiSettingsCard";
import { LorebookPanel } from "@/components/drawer/LorebookPanel";
import { StudioPanel } from "@/components/drawer/StudioPanel";
import { VoiceGpuPanel } from "@/components/drawer/VoiceGpuPanel";
import { api } from "@/lib/api";
import { cn, formatPercent, formatUsd } from "@/lib/utils";
import { useWorkspaceStore, type RightDrawerTab } from "@/stores/useWorkspaceStore";

export function RightWorkbenchDrawer() {
  const {
    rightOpen,
    setRightOpen,
    rightTab,
    setRightTab,
    accent,
    setAccent,
    sessionTree,
    personas,
    promptPreview,
    systemStatus,
    updateSessionConfig,
    refreshPromptPreview,
    refreshSystemStatus,
  } = useWorkspaceStore();

  const [authorsNote, setAuthorsNote] = useState("");
  const [customModel, setCustomModel] = useState("");
  const [globalIntimatePrompt, setGlobalIntimatePrompt] = useState("");
  const [defaultIntimatePrompt, setDefaultIntimatePrompt] = useState("");
  const [customSystemPrompt, setCustomSystemPrompt] = useState("");
  const [styleSavedToast, setStyleSavedToast] = useState<string | null>(null);
  const [liveModels, setLiveModels] = useState<
    { id: string; label: string; supports_cache_control: boolean }[]
  >([]);
  const [liveModelsOpen, setLiveModelsOpen] = useState(false);
  const [liveModelsLoading, setLiveModelsLoading] = useState(false);
  const [liveModelsError, setLiveModelsError] = useState<string | null>(null);
  const [liveModelSearch, setLiveModelSearch] = useState("");
  const [modelFilter, setModelFilter] = useState<
    "all" | "favs" | "xai" | "uncensored" | "deepseek" | "claude"
  >("all");
  const [chatModelFavs, setChatModelFavs] = useState<Record<string, string>>(() => {
    if (typeof window === "undefined") return {};
    try {
      const raw = window.localStorage.getItem("doai_chat_model_favs_v1");
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [editingFavId, setEditingFavId] = useState<string | null>(null);
  const [favNoteDraft, setFavNoteDraft] = useState("");
  const [drawerWide, setDrawerWide] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("doai_drawer_wide") === "1";
  });
  const [defaultSavedToast, setDefaultSavedToast] = useState<string | null>(null);
  const touchStartX = useRef<number | null>(null);
  const [modelListStart, setModelListStart] = useState(0);
  const [showWideHint, setShowWideHint] = useState(() => {
    try { return window.localStorage.getItem("doai_drawer_wide_hint_seen") !== "1"; } catch { return false; }
  });

  useEffect(() => {
    try {
      const preferences = JSON.parse(window.localStorage.getItem("doai_drawer_tab_widths_v1") || "{}");
      if (typeof preferences[rightTab] === "boolean") setDrawerWide(preferences[rightTab]);
    } catch { /* ignore invalid stored preferences */ }
  }, [rightTab]);

  const toggleTabWidth = () => {
    const next = !drawerWide;
    try {
      const preferences = JSON.parse(window.localStorage.getItem("doai_drawer_tab_widths_v1") || "{}");
      window.localStorage.setItem("doai_drawer_tab_widths_v1", JSON.stringify({ ...preferences, [rightTab]: next }));
    } catch { /* ignore storage errors */ }
    setDrawerWide(next);
    try { window.localStorage.setItem("doai_drawer_wide", next ? "1" : "0"); } catch { /* ignore */ }
  };

  const persistChatFavs = (next: Record<string, string>) => {
    setChatModelFavs(next);
    try {
      window.localStorage.setItem("doai_chat_model_favs_v1", JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const toggleChatModelFav = (modelId: string) => {
    const next = { ...chatModelFavs };
    if (modelId in next) {
      delete next[modelId];
      if (editingFavId === modelId) setEditingFavId(null);
    } else {
      next[modelId] = "";
      setFavNoteDraft("");
      setEditingFavId(modelId);
    }
    persistChatFavs(next);
  };

  const saveChatModelFavNote = (modelId: string, note: string) => {
    persistChatFavs({ ...chatModelFavs, [modelId]: note.trim() });
    setEditingFavId(null);
  };
  const [saving, setSaving] = useState(false);
  const [isMobile, setIsMobile] = useState(
    typeof window !== "undefined" ? window.innerWidth < 768 : false
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setRightOpen(!rightOpen);
        return;
      }
      if (rightOpen && event.key === "Escape") setRightOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [rightOpen, setRightOpen]);

  const session = sessionTree?.session;
  const llmCfg = session?.llm_config ?? {};
  const activeModel = llmCfg.model ?? systemStatus?.default_model ?? "demo/warm-preview";
  const activeStylePreset = (llmCfg.rp_style_preset ?? "intimate") as
    | "intimate"
    | "standard"
    | "custom";

  useEffect(() => {
    setAuthorsNote(session?.authors_note ?? "");
    setCustomModel(activeModel);
    setCustomSystemPrompt(llmCfg.custom_system_prompt ?? "");
  }, [session?.id, session?.authors_note, activeModel, llmCfg.custom_system_prompt]);

  useEffect(() => {
    if (!rightOpen || rightTab !== "model") return;
    api
      .getRuntimeSettings()
      .then((res) => {
        setGlobalIntimatePrompt(res.global_rp_system_prompt ?? "");
        setDefaultIntimatePrompt(res.default_intimate_prompt ?? "");
      })
      .catch(() => {});
  }, [rightOpen, rightTab]);

  const handleSaveAuthorsNote = async () => {
    setSaving(true);
    try {
      await updateSessionConfig({ authors_note: authorsNote });
    } finally {
      setSaving(false);
    }
  };

  const handleLoadLiveModels = async (refresh = false) => {
    setLiveModelsOpen(true);
    setLiveModelsLoading(true);
    setLiveModelsError(null);
    try {
      const res = await api.listNanoGPTModels(refresh);
      setLiveModels(res.models);
    } catch (err: any) {
      setLiveModelsError(err?.message ?? "拉取实时模型列表失败");
    } finally {
      setLiveModelsLoading(false);
    }
  };

  const handleSetAsGlobalDefault = async (modelId: string) => {
    const clean = modelId.trim();
    if (!clean) return;
    await handleUpdateLLM({ model: clean });
    await api.updateRuntimeSettings({ nanogpt_default_model: clean });
    await refreshSystemStatus();
    setDefaultSavedToast(`已将 ${clean} 设为全局默认模型`);
    window.setTimeout(() => setDefaultSavedToast(null), 2600);
  };

  const filteredLiveModels = (() => {
    // Combine live models + any starred favorites not yet fetched
    const mergedMap = new Map<
      string,
      { id: string; label: string; supports_cache_control: boolean }
    >();
    for (const m of liveModels) {
      mergedMap.set(m.id, m);
    }
    for (const favId of Object.keys(chatModelFavs)) {
      if (!mergedMap.has(favId)) {
        mergedMap.set(favId, {
          id: favId,
          label: favId,
          supports_cache_control: favId.toLowerCase().includes("claude"),
        });
      }
    }
    const allItems = Array.from(mergedMap.values());
    const tokens = liveModelSearch
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    return allItems
      .filter((m) => {
        const low = m.id.toLowerCase();
        const note = (chatModelFavs[m.id] || "").toLowerCase();
        if (modelFilter === "favs" && !(m.id in chatModelFavs)) return false;
        if (modelFilter === "xai" && !low.startsWith("xai/") && !low.includes("grok")) return false;
        if (
          modelFilter === "uncensored" &&
          !low.includes("uncensored") &&
          !low.includes("heretic") &&
          !low.includes("grok") &&
          !low.includes("abliterated")
        )
          return false;
        if (modelFilter === "deepseek" && !low.includes("deepseek")) return false;
        if (modelFilter === "claude" && !low.includes("claude")) return false;
        if (tokens.length === 0) return true;
        return tokens.every((tok) => low.includes(tok) || note.includes(tok));
      })
      .sort((a, b) => {
        const aFav = a.id in chatModelFavs ? 0 : 1;
        const bFav = b.id in chatModelFavs ? 0 : 1;
        if (aFav !== bFav) return aFav - bFav;
        return a.id.localeCompare(b.id);
      });
  })();
  const MODEL_ROW_HEIGHT = 38;
  const MODEL_VIEWPORT_HEIGHT = 256;
  const visibleLiveModels = filteredLiveModels.slice(
    modelListStart,
    modelListStart + Math.ceil(MODEL_VIEWPORT_HEIGHT / MODEL_ROW_HEIGHT) + 2
  );
  useEffect(() => setModelListStart(0), [liveModelSearch, modelFilter, liveModels.length]);

  const handleUpdateLLM = async (patch: Record<string, unknown>) => {
    await updateSessionConfig({
      llm_config: {
        model: activeModel,
        temperature: llmCfg.temperature ?? 0.85,
        top_p: llmCfg.top_p ?? 0.95,
        max_tokens: llmCfg.max_tokens ?? 1200,
        include_status_instruction: llmCfg.include_status_instruction ?? true,
        inject_runtime_clock: llmCfg.inject_runtime_clock ?? true,
        rp_style_preset: activeStylePreset,
        custom_system_prompt: llmCfg.custom_system_prompt ?? "",
        ...patch,
      },
    });
  };

  const tabs: { id: RightDrawerTab; label: string; icon: typeof Database }[] = [
    { id: "context", label: "缓存", icon: Database },
    { id: "lorebook", label: "世界书", icon: BookMarked },
    { id: "studio", label: "画室", icon: Palette },
    { id: "voice", label: "语音", icon: Volume2 },
    { id: "model", label: "设置", icon: Sliders },
  ];

  const z1 = promptPreview?.zone1_tokens ?? 0;
  const z2 = promptPreview?.zone2_tokens ?? 0;
  const z3 = promptPreview?.zone3_tokens ?? 0;
  const totalTok = Math.max(1, z1 + z2 + z3);

  return (
    <AnimatePresence>
      {rightOpen && (
        <div className="fixed inset-0 z-40 flex items-stretch justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setRightOpen(false)}
            className="absolute inset-0 bg-[#1F1A17]/24 backdrop-blur-[2px]"
          />

          <motion.aside
            initial={{ x: 440 }}
            animate={{ x: 0 }}
            exit={{ x: 440 }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            className={cn(
              "relative flex flex-col bg-[#F7F3EE] shadow-2xl transition-[max-width] duration-200",
              isMobile
                ? "h-full w-[min(85vw,420px)] border-l border-[#E6DCD2] pb-[env(safe-area-inset-bottom)]"
                : drawerWide
                  ? "h-full w-full max-w-[680px] border-l border-[#EAE0D6]"
                  : "h-full w-full max-w-[500px] border-l border-[#EAE0D6]"
            )}
            onTouchStart={(event) => { touchStartX.current = event.touches[0]?.clientX ?? null; }}
            onTouchEnd={(event) => {
              const start = touchStartX.current;
              const end = event.changedTouches[0]?.clientX;
              if (start !== null && end !== undefined && end - start > 90) setRightOpen(false);
              touchStartX.current = null;
            }}
          >
            {/* Header Tabs */}
            <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#EAE0D6] px-3">
              <div className="flex items-center gap-0.5 overflow-x-auto rounded-full bg-[#ECE5DC] p-1">
                {tabs.map((t) => {
                  const Icon = t.icon;
                  const active = rightTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setRightTab(t.id)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition whitespace-nowrap",
                        active
                          ? "bg-white text-[var(--accent)] shadow-2xs"
                          : "text-[#786B65] hover:text-[#1F1A17]"
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {t.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {!isMobile && (
                  <div className="relative">
                  {showWideHint && <div className="absolute right-0 top-10 z-10 w-36 rounded-xl bg-[#1F1A17] px-2.5 py-2 text-[10px] text-white shadow-lg">💡 点击切换宽屏<div className="mt-1 text-right"><button type="button" onClick={() => { setShowWideHint(false); try { window.localStorage.setItem("doai_drawer_wide_hint_seen", "1"); } catch { /* ignore */ } }} className="underline">知道了</button></div></div>}
                  <button
                    type="button"
                    onClick={toggleTabWidth}
                    title={drawerWide ? "切换标准宽度 (500px)" : "切换宽屏阅读模式 (680px)"}
                    className="inline-flex items-center gap-1 rounded-full bg-white/70 px-2 py-1.5 text-[10px] text-[#8A7D76] hover:bg-white hover:text-[#1F1A17]"
                    aria-label={drawerWide ? "切换标准宽度" : "切换宽屏模式"}
                  >
                    {drawerWide ? (
                      <Minimize2 className="h-3.5 w-3.5" />
                    ) : (
                      <Maximize2 className="h-3.5 w-3.5" />
                    )}
                    <span className="hidden xl:inline">{drawerWide ? "标准" : "宽屏"}</span>
                  </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setRightOpen(false)}
                  className="rounded-full p-1.5 text-[#8A7D76] hover:bg-black/5 hover:text-[#1F1A17]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Body */}
              <div className="flex-1 overflow-y-auto bg-[#F9F5F0] p-4 space-y-4">
              {/* TAB 1: Prompt Caching & Context */}
              {rightTab === "context" && session && (
                <>
                  <div className="warm-card rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1F1A17]">
                        <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                        三区护缓存实时体检
                      </span>
                      <button
                        type="button"
                        onClick={() => refreshPromptPreview()}
                        className="inline-flex items-center gap-1 text-[11px] text-[#8A7D76] hover:text-[var(--accent)]"
                      >
                        <RefreshCw className="h-3 w-3" />
                        刷新
                      </button>
                    </div>

                    {promptPreview && (
                      <>
                        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#EFE7DF]">
                          <div
                            style={{
                              width: `${(z1 / totalTok) * 100}%`,
                              backgroundColor: "var(--accent)",
                            }}
                            title={`Zone 1 静态前缀: ${z1} tokens`}
                          />
                          <div
                            style={{ width: `${(z2 / totalTok) * 100}%` }}
                            className="bg-[#C9AE9B]"
                            title={`Zone 2 稳定历史: ${z2} tokens`}
                          />
                          <div
                            style={{ width: `${(z3 / totalTok) * 100}%` }}
                            className="bg-[#8E827B]"
                            title={`Zone 3 动态尾部: ${z3} tokens`}
                          />
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div className="rounded-xl bg-[#FAF6F1] p-2">
                            <div className="text-[#8E817A]">Zone 1 锁定</div>
                            <div className="mt-0.5 font-medium tabular-nums text-[var(--accent)]">
                              {z1} tok
                            </div>
                          </div>
                          <div className="rounded-xl bg-[#FAF6F1] p-2">
                            <div className="text-[#8E817A]">Zone 2 历史</div>
                            <div className="mt-0.5 font-medium tabular-nums text-[#5F524C]">
                              {z2} tok
                            </div>
                          </div>
                          <div className="rounded-xl bg-[#FAF6F1] p-2">
                            <div className="text-[#8E817A]">Zone 3 动态尾</div>
                            <div className="mt-0.5 font-medium tabular-nums text-[#5F524C]">
                              {z3} tok
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#786B65]">
                          <span>
                            前缀指纹：
                            <code className="rounded bg-[#F2EBE3] px-1.5 py-0.5 font-mono text-[10.5px]">
                              {promptPreview.zone1_prefix_hash}
                            </code>
                          </span>
                          <span>
                            显式断点：{promptPreview.cache_breakpoints_applied} 个
                          </span>
                        </div>

                        {(promptPreview.constant_lore_names.length > 0 ||
                          promptPreview.selective_lore_names.length > 0) && (
                          <div className="flex flex-wrap gap-1 pt-0.5 text-[10.5px]">
                            {promptPreview.constant_lore_names.map((n, i) => (
                              <span
                                key={`c-${i}`}
                                className="rounded-full bg-[#E7F4EC] px-2 py-0.5 text-[#2E744E]"
                              >
                                🟢 {n}
                              </span>
                            ))}
                            {promptPreview.selective_lore_names.map((n, i) => (
                              <span
                                key={`s-${i}`}
                                className="rounded-full bg-[#EBF3FC] px-2 py-0.5 text-[#2E598A]"
                              >
                                🔵 {n}
                              </span>
                            ))}
                          </div>
                        )}

                        {promptPreview.warnings.length > 0 && (
                          <div className="space-y-1.5 rounded-xl border border-[#F0D1B8] bg-[#FDF5EE] p-2.5 text-[11px] text-[#9A5326]">
                            {promptPreview.warnings.map((w, i) => (
                              <div key={i} className="flex items-start gap-1.5">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>{w}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}

                    <div className="flex items-center justify-between border-t border-[#EFE7DE] pt-2.5 text-xs">
                      <span className="text-[#6B5E57]">动态注入策略</span>
                      <div className="inline-flex rounded-full bg-[#F2ECE5] p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => updateSessionConfig({ cache_mode: "strict" })}
                          className={cn(
                            "rounded-full px-2.5 py-0.5 transition",
                            session.cache_mode === "strict"
                              ? "bg-white font-medium text-[var(--accent)] shadow-2xs"
                              : "text-[#786B65]"
                          )}
                        >
                          严护缓存（推荐）
                        </button>
                        <button
                          type="button"
                          onClick={() => updateSessionConfig({ cache_mode: "classic_st" })}
                          className={cn(
                            "rounded-full px-2.5 py-0.5 transition",
                            session.cache_mode === "classic_st"
                              ? "bg-white font-medium text-[var(--accent)] shadow-2xs"
                              : "text-[#786B65]"
                          )}
                        >
                          酒馆经典深度
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Author's Note */}
                  <div className="warm-card rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[#1F1A17]">
                        Author&apos;s Note（动态尾部注入）
                      </span>
                      <span className="text-[10.5px] text-[#9A8E88]">
                        支持 {`{{time}}`} · 不破坏顶部缓存
                      </span>
                    </div>
                    <textarea
                      rows={3}
                      value={authorsNote}
                      onChange={(e) => setAuthorsNote(e.target.value)}
                      placeholder="例如：放慢节奏，多描写雨声、暖黄灯光与微醺情绪..."
                      className="w-full rounded-xl border border-[#E7DDD3] bg-[#FAF8F5] px-3 py-2 text-xs leading-relaxed text-[#1F1A17] placeholder:text-[#A89C96] focus:border-[var(--accent)] focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleSaveAuthorsNote}
                        disabled={saving}
                        className="rounded-full bg-[var(--accent)] px-3.5 py-1 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                      >
                        {saving ? "保存中..." : "应用 Author's Note"}
                      </button>
                    </div>
                  </div>

                  {personas.length > 0 && (
                    <div className="warm-card rounded-2xl p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-[#1F1A17]">
                          当前扮演人设（{`{{user}}`}）
                        </span>
                        <span className="text-[10.5px] text-[#8E817A]">
                          切换后即时注入 Zone 1
                        </span>
                      </div>
                      <select
                        value={session.persona_id ?? ""}
                        onChange={(e) =>
                          updateSessionConfig({ persona_id: e.target.value || null })
                        }
                        className="w-full rounded-xl border border-[#E7DDD3] bg-[#FAF8F5] px-3 py-2 text-xs text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                      >
                        {personas.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      {sessionTree?.persona?.description && (
                        <p className="m-0 rounded-xl bg-[#FAF6F1] px-3 py-2 text-[11px] leading-relaxed text-[#6B5E57]">
                          {sessionTree.persona.description}
                        </p>
                      )}
                    </div>
                  )}

                  {sessionTree?.character && (
                    <div className="warm-card rounded-2xl p-4 space-y-2">
                      <span className="text-xs font-medium text-[#1F1A17]">
                        角色档案速览（{sessionTree.character.name}）
                      </span>
                      <p className="privacy-prose m-0 text-xs leading-relaxed text-[#6B5E57] whitespace-pre-wrap">
                        {sessionTree.character.description || "暂无描述"}
                      </p>
                    </div>
                  )}
                </>
              )}

              {/* TAB 2: Lorebooks */}
              {rightTab === "lorebook" && <LorebookPanel />}

              {/* TAB 3: Visual Studio (Runware Civitai+LoRA + NanoGPT Spicy Video) */}
              {rightTab === "studio" && <StudioPanel />}

              {/* TAB 4: Dual-Engine Voice & RTX 3060 VRAM */}
              {rightTab === "voice" && <VoiceGpuPanel />}

              {/* TAB 5: API Keys, Model, Billing, Proxy & Theme */}
              {rightTab === "model" && (
                <>
                  <ApiSettingsCard />

                  {session && (
                    <>
                  <div className="warm-card rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#1F1A17]">
                        对话模型（NanoGPT + xAI Grok）
                      </span>
                      <button
                        type="button"
                        onClick={() => handleLoadLiveModels(liveModels.length > 0)}
                        disabled={liveModelsLoading}
                        className="inline-flex items-center gap-1 rounded-full border border-[#E6DCD2] bg-[#FAF8F5] px-2.5 py-0.5 text-[10.5px] text-[#5F524C] hover:border-[var(--accent)]/45 hover:text-[var(--accent)] disabled:opacity-50"
                      >
                        {liveModelsLoading ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3 w-3" />
                        )}
                        {liveModels.length > 0 ? `刷新全部 (${liveModels.length})` : "搜索全部模型"}
                      </button>
                    </div>

                    {/* Starred Chat Model Favorites with Editable Notes */}
                    {Object.keys(chatModelFavs).length > 0 && (
                      <div className="space-y-1.5 rounded-xl border border-[#EAE0D6] bg-[#FAF6F1] p-2.5">
                        <div className="flex items-center justify-between text-[10.5px] font-medium text-[#786B65]">
                          <span>⭐ 我的对话模型收藏夹（{Object.keys(chatModelFavs).length}）</span>
                        </div>
                        <div className="space-y-1.5">
                          {Object.entries(chatModelFavs).map(([favId, note]) => {
                            const isXai = favId.toLowerCase().startsWith("xai/");
                            const isEditing = editingFavId === favId;
                            return (
                              <div
                                key={favId}
                                className={cn(
                                  "rounded-lg border bg-white px-2.5 py-1.5 transition",
                                  activeModel === favId
                                    ? "border-[var(--accent)]/60 bg-[var(--accent-soft)]/35"
                                    : "border-[#EFE6DD]"
                                )}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCustomModel(favId);
                                      handleUpdateLLM({ model: favId });
                                    }}
                                    className="min-w-0 flex-1 text-left"
                                  >
                                    <div className="flex items-center gap-1.5">
                                      <span
                                        className={cn(
                                          "shrink-0 rounded px-1.5 py-0.2 text-[9.5px] font-medium",
                                          isXai
                                            ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                                            : "bg-[#F3ECE4] text-[#6B5E57]"
                                        )}
                                      >
                                        {isXai ? "xAI" : "Nano"}
                                      </span>
                                      <span className="truncate font-mono text-[11px] font-medium text-[#1F1A17]">
                                        {favId}
                                      </span>
                                    </div>
                                  </button>
                                  <div className="flex shrink-0 items-center gap-0.5">
                                    <button
                                      type="button"
                                      title="编辑备注"
                                      onClick={() => {
                                        setEditingFavId(isEditing ? null : favId);
                                        setFavNoteDraft(note);
                                      }}
                                      className="rounded p-1 text-[#8E817A] hover:bg-[#F3ECE4] hover:text-[var(--accent)]"
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      title="取消收藏"
                                      onClick={() => toggleChatModelFav(favId)}
                                      className="rounded p-1 text-amber-500 hover:bg-[#FCECEE] hover:text-[#B04558]"
                                    >
                                      <Star className="h-3 w-3 fill-current" />
                                    </button>
                                  </div>
                                </div>
                                {isEditing ? (
                                  <div className="mt-1.5 flex gap-1">
                                    <input
                                      autoFocus
                                      value={favNoteDraft}
                                      onChange={(e) => setFavNoteDraft(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          saveChatModelFavNote(favId, favNoteDraft);
                                        }
                                      }}
                                      placeholder="写一句备注（如：无审查主力 / 缓存稳 90%+）"
                                      className="flex-1 rounded-md border border-[#E5DBD0] bg-[#FAF8F5] px-2 py-0.5 text-[11px] focus:border-[var(--accent)] focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => saveChatModelFavNote(favId, favNoteDraft)}
                                      className="rounded-md bg-[var(--accent)] px-2 py-0.5 text-[10.5px] font-medium text-white"
                                    >
                                      <Check className="h-3 w-3" />
                                    </button>
                                  </div>
                                ) : note ? (
                                  <button type="button" onClick={() => { setEditingFavId(favId); setFavNoteDraft(note); }} className="mt-1 block w-full text-left text-[10.5px] leading-snug text-[#6B5E57] hover:text-[var(--accent)]">
                                    {note}
                                  </button>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      {(systemStatus?.recommended_models ?? []).map((m) => {
                        const isFav = m.id in chatModelFavs;
                        const isXai = m.id.toLowerCase().startsWith("xai/");
                        return (
                          <div
                            key={m.id}
                            className={cn(
                              "flex w-full items-center justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-xs transition",
                              activeModel === m.id
                                ? "border-[var(--accent)]/55 bg-[var(--accent-soft)]/70 font-medium text-[var(--accent)]"
                                : "border-[#EAE0D6] bg-[#FAF8F5] text-[#4F433D] hover:bg-white"
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => handleUpdateLLM({ model: m.id })}
                              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                            >
                              {isXai && (
                                <span className="shrink-0 rounded bg-indigo-50 px-1.5 py-0.2 text-[9.5px] font-medium text-indigo-700 border border-indigo-200">
                                  xAI
                                </span>
                              )}
                              <span className="truncate">{m.label}</span>
                            </button>
                            <div className="flex shrink-0 items-center gap-1">
                              {m.supports_cache_control && (
                                <span className="rounded-full bg-white/90 px-2 py-0.5 text-[10px] text-[var(--accent)]">
                                  断点缓存
                                </span>
                              )}
                              <button
                                type="button"
                                title={isFav ? "移出收藏夹" : "加入收藏夹（可写备注）"}
                                onClick={() => toggleChatModelFav(m.id)}
                                className={cn(
                                  "rounded-full p-1 transition",
                                  isFav
                                    ? "text-amber-500"
                                    : "text-[#C0B4AC] hover:text-amber-500"
                                )}
                              >
                                <Star className={cn("h-3.5 w-3.5", isFav && "fill-current")} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {liveModelsOpen && (
                      <div className="space-y-2 rounded-xl border border-[#EAE0D6] bg-[#FAF8F5] p-2.5">
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#9C8F88]" />
                          <input
                            value={liveModelSearch}
                            onChange={(e) => setLiveModelSearch(e.target.value)}
                            placeholder="多词空格搜索（如 deepseek flash / grok fast / uncensored）"
                            className="w-full rounded-lg border border-[#E5DBD0] bg-white py-1.5 pl-8 pr-2.5 text-[11.5px] text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                          />
                        </div>
                        <div className="flex flex-wrap gap-1 text-[10.5px]">
                          {(
                            [
                              { id: "all", label: "全部" },
                              { id: "xai", label: "xAI Grok" },
                              { id: "favs", label: "⭐ 收藏" },
                              { id: "uncensored", label: "无审查" },
                              { id: "deepseek", label: "DeepSeek" },
                              { id: "claude", label: "Claude" },
                            ] as const
                          ).map((chip) => (
                            <button
                              key={chip.id}
                              type="button"
                              onClick={() => setModelFilter(chip.id)}
                              className={cn(
                                "rounded-full border px-2 py-0.5 transition",
                                modelFilter === chip.id
                                  ? "border-[var(--accent)]/55 bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                                  : "border-[#E6DCD2] bg-white text-[#6B5E57] hover:border-[var(--accent)]/35"
                              )}
                            >
                              {chip.label}
                            </button>
                          ))}
                        </div>
                        {liveModelsError && (
                          <p className="text-[11px] text-[#B84A39]">{liveModelsError}</p>
                        )}
                        <div
                          className="h-64 overflow-y-auto pr-0.5"
                          onScroll={(event) => setModelListStart(Math.max(0, Math.floor(event.currentTarget.scrollTop / MODEL_ROW_HEIGHT)))}
                        >
                          <div style={{ height: filteredLiveModels.length * MODEL_ROW_HEIGHT, position: "relative" }}>
                          <div className="space-y-1" style={{ position: "absolute", top: modelListStart * MODEL_ROW_HEIGHT, left: 0, right: 0 }}>
                          {visibleLiveModels.map((m) => {
                            const isFav = m.id in chatModelFavs;
                            const isXai = m.id.toLowerCase().startsWith("xai/");
                            return (
                              <div
                                key={m.id}
                                className={cn(
                                  "flex w-full items-center justify-between gap-1 rounded-lg px-2 py-1.5 text-[11px] transition",
                                  activeModel === m.id
                                    ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                                    : "text-[#4F433D] hover:bg-white"
                                )}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCustomModel(m.id);
                                    handleUpdateLLM({ model: m.id });
                                  }}
                                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono"
                                >
                                  <span
                                    className={cn(
                                      "shrink-0 rounded px-1 py-0.2 font-sans text-[9.5px]",
                                      isXai
                                        ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                                        : "bg-[#EFE7DE] text-[#786B65]"
                                    )}
                                  >
                                    {isXai ? "xAI" : "Nano"}
                                  </span>
                                  <span className="truncate">{m.id}</span>
                                </button>
                                <button
                                  type="button"
                                  title={isFav ? "移出收藏夹" : "收藏此模型（可加备注）"}
                                  onClick={() => toggleChatModelFav(m.id)}
                                  className={cn(
                                    "shrink-0 rounded p-0.5 transition",
                                    isFav
                                      ? "text-amber-500"
                                      : "text-[#C0B4AC] hover:text-amber-500"
                                  )}
                                >
                                  <Star className={cn("h-3 w-3", isFav && "fill-current")} />
                                </button>
                              </div>
                            );
                          })}
                          </div>
                          </div>
                          {!liveModelsLoading && filteredLiveModels.length === 0 && (
                            <p className="py-2 text-center text-[11px] text-[#8A7D76]">
                              未匹配到模型
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="pt-1">
                      <label className="mb-1 block text-[11px] text-[#8A7D76]">
                        自定义模型 ID（NanoGPT 或 xai/grok-... 直连）
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          value={customModel}
                          onChange={(e) => setCustomModel(e.target.value)}
                          placeholder="如 xai/grok-4-fast-non-reasoning 或任意 NanoGPT 模型..."
                          className="flex-1 rounded-xl border border-[#E7DDD3] bg-[#FAF8F5] px-3 py-1.5 font-mono text-[11.5px] text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            customModel.trim() && handleUpdateLLM({ model: customModel.trim() })
                          }
                          className="rounded-xl bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                        >
                          切换
                        </button>
                        <button
                          type="button"
                          title="切换到该模型，并设为所有新对话的全局默认模型"
                          onClick={() => handleSetAsGlobalDefault(customModel || activeModel)}
                          className="rounded-xl border border-[#E7DDD3] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#5F524C] hover:border-[var(--accent)]/45 hover:text-[var(--accent)]"
                        >
                          设默认
                        </button>
                      </div>
                      {defaultSavedToast && (
                        <p className="mt-1.5 text-[11px] text-[#3E7B5A]">{defaultSavedToast}</p>
                      )}
                    </div>
                  </div>

                  {/* Adult Sensory / RP Style System Prompt (Zone 1 Cache-Safe) */}
                  <div className="warm-card rounded-2xl p-4 space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#1F1A17]">
                        叙事尺度与系统提示词（Zone 1 护缓存）
                      </span>
                      <span className="text-[10px] text-[#8E817A]">适配无审查模型</span>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: "intimate", label: "成人模板(可改)" },
                          { id: "standard", label: "标准暖光" },
                          { id: "custom", label: "仅本会话" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleUpdateLLM({ rp_style_preset: opt.id })}
                          className={cn(
                            "rounded-xl border px-2 py-1.5 text-[11px] font-medium transition",
                            activeStylePreset === opt.id
                              ? "border-[var(--accent)]/55 bg-[var(--accent-soft)]/75 text-[var(--accent)]"
                              : "border-[#EAE0D6] bg-[#FAF8F5] text-[#5F524C] hover:bg-white"
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {activeStylePreset === "intimate" && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-medium text-[#5F524C]">
                            全局「成人深度感官」模板（可直接修改或往下追加，所有会话共用）
                          </label>
                          {defaultIntimatePrompt && (
                            <button
                              type="button"
                              onClick={() => setGlobalIntimatePrompt(defaultIntimatePrompt)}
                              className="shrink-0 text-[10.5px] text-[#8E817A] hover:text-[var(--accent)] hover:underline"
                            >
                              恢复默认
                            </button>
                          )}
                        </div>
                        <textarea
                          rows={7}
                          value={globalIntimatePrompt}
                          onChange={(e) => setGlobalIntimatePrompt(e.target.value)}
                          placeholder="在这里直接编辑或追加你的成人系统提示词（支持 {{char}} / {{user}}）..."
                          className="w-full resize-y rounded-xl border border-[#E7DDD3] bg-[#FAF8F5] px-3 py-2 text-[11.5px] leading-relaxed text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] text-[#3E7B5A]">
                            {styleSavedToast ?? ""}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.updateRuntimeSettings({
                                global_rp_system_prompt: globalIntimatePrompt,
                              });
                              await refreshPromptPreview();
                              setStyleSavedToast("已保存为全局模板并热生效");
                              window.setTimeout(() => setStyleSavedToast(null), 2400);
                            }}
                            className="rounded-xl bg-[var(--accent)] px-3 py-1 text-[11px] font-medium text-white hover:bg-[var(--accent-hover)]"
                          >
                            保存全局模板
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5 border-t border-[#EFE7DE] pt-2.5">
                      <label className="block text-[11px] text-[#8A7D76]">
                        {activeStylePreset === "custom"
                          ? "本会话专属系统写作指令（支持 {{char}} / {{user}}）"
                          : "本会话单独追加指令（可选，仅对当前对话叠加在全局模板之后）"}
                      </label>
                      <textarea
                        rows={3}
                        value={customSystemPrompt}
                        onChange={(e) => setCustomSystemPrompt(e.target.value)}
                        placeholder="只针对当前角色的额外要求（留空则直接用上方全局模板）..."
                        className="w-full resize-y rounded-xl border border-[#E7DDD3] bg-[#FAF8F5] px-3 py-2 text-[11.5px] leading-relaxed text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] text-[#3E7B5A]">
                          {activeStylePreset !== "intimate" ? (styleSavedToast ?? "") : ""}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await handleUpdateLLM({ custom_system_prompt: customSystemPrompt });
                            setStyleSavedToast("已保存本会话追加指令");
                            window.setTimeout(() => setStyleSavedToast(null), 2200);
                          }}
                          className="rounded-xl border border-[#E5DBD0] bg-white px-3 py-1 text-[11px] font-medium text-[#5F524C] hover:border-[var(--accent)]/45 hover:text-[var(--accent)]"
                        >
                          保存本会话指令
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Sampling */}
                  <div className="warm-card rounded-2xl p-4 space-y-3.5 text-xs">
                    <div>
                      <div className="mb-1 flex justify-between text-[#5F524C]">
                        <span>Temperature（温度）</span>
                        <span className="tabular-nums font-medium">
                          {(llmCfg.temperature ?? 0.85).toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1.6}
                        step={0.05}
                        value={llmCfg.temperature ?? 0.85}
                        onChange={(e) =>
                          handleUpdateLLM({ temperature: parseFloat(e.target.value) })
                        }
                        className="w-full accent-[var(--accent)]"
                      />
                    </div>

                    <div>
                      <div className="mb-1 flex justify-between text-[#5F524C]">
                        <span>Max Tokens（最大输出）</span>
                        <span className="tabular-nums font-medium">
                          {llmCfg.max_tokens ?? 1200}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={256}
                        max={4096}
                        step={128}
                        value={llmCfg.max_tokens ?? 1200}
                        onChange={(e) =>
                          handleUpdateLLM({ max_tokens: parseInt(e.target.value, 10) })
                        }
                        className="w-full accent-[var(--accent)]"
                      />
                    </div>

                    <label className="flex cursor-pointer items-center justify-between border-t border-[#EFE7DE] pt-3">
                      <span className="text-[#5F524C]">自动注入 &lt;status&gt; 状态卡片规范</span>
                      <input
                        type="checkbox"
                        checked={llmCfg.include_status_instruction ?? true}
                        onChange={(e) =>
                          handleUpdateLLM({ include_status_instruction: e.target.checked })
                        }
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                    </label>

                    <label className="flex cursor-pointer items-center justify-between">
                      <span className="text-[#5F524C]">在尾部注入实时时钟参考</span>
                      <input
                        type="checkbox"
                        checked={llmCfg.inject_runtime_clock ?? true}
                        onChange={(e) =>
                          handleUpdateLLM({ inject_runtime_clock: e.target.checked })
                        }
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                    </label>
                  </div>

                  {/* Billing */}
                  <div className="warm-card rounded-2xl p-4">
                    <span className="text-xs font-medium text-[#1F1A17]">
                      本篇章缓存与开销统计
                    </span>
                    <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-xl bg-[#FAF6F1] p-2.5">
                        <div className="text-[10px] text-[#8E817A]">平均缓存命中</div>
                        <div className="mt-1 text-sm font-semibold tabular-nums text-[var(--accent)]">
                          {formatPercent(session.summary_stats.avg_cache_hit_ratio)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#FAF6F1] p-2.5">
                        <div className="text-[10px] text-[#8E817A]">预估累计花费</div>
                        <div className="mt-1 text-sm font-semibold tabular-nums text-[#1F1A17]">
                          {formatUsd(session.summary_stats.total_cost_usd)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#FAF6F1] p-2.5">
                        <div className="text-[10px] text-[#8E817A]">AI 生成轮次</div>
                        <div className="mt-1 text-sm font-semibold tabular-nums text-[#1F1A17]">
                          {session.summary_stats.assistant_turns ?? 0}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Theme Switcher */}
                  <div className="warm-card rounded-2xl p-4 space-y-3">
                    <span className="block text-xs font-medium text-[#1F1A17]">
                      暖光私密主题强调色
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setAccent("rose")}
                        className={cn(
                          "flex items-center gap-2.5 rounded-2xl border p-3 text-left transition",
                          accent === "rose"
                            ? "border-[#BE4B62] bg-[#F9ECEF]"
                            : "border-[#EAE0D6] bg-[#FAF8F5] hover:bg-white"
                        )}
                      >
                        <span className="h-5 w-5 rounded-full bg-[#BE4B62] shadow-xs" />
                        <div>
                          <div className="text-xs font-medium text-[#1F1A17]">微醺玫瑰红</div>
                          <div className="text-[10px] text-[#8E817A]">#BE4B62</div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setAccent("terracotta")}
                        className={cn(
                          "flex items-center gap-2.5 rounded-2xl border p-3 text-left transition",
                          accent === "terracotta"
                            ? "border-[#C25E4A] bg-[#FAEEEB]"
                            : "border-[#EAE0D6] bg-[#FAF8F5] hover:bg-white"
                        )}
                      >
                        <span className="h-5 w-5 rounded-full bg-[#C25E4A] shadow-xs" />
                        <div>
                          <div className="text-xs font-medium text-[#1F1A17]">暖陶土色</div>
                          <div className="text-[10px] text-[#8E817A]">#C25E4A</div>
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Network & Proxy Split Health */}
                  <div className="warm-card rounded-2xl p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[#1F1A17]">网络分流与密钥状态</span>
                      <button
                        type="button"
                        onClick={() => refreshSystemStatus()}
                        className="inline-flex items-center gap-1 text-[11px] text-[#8A7D76] hover:text-[var(--accent)]"
                      >
                        <RefreshCw className="h-3 w-3" />
                        检测
                      </button>
                    </div>
                    {systemStatus && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between rounded-xl bg-[#FAF6F1] px-3 py-2">
                          <span className="text-[#6B5E57]">
                            出站代理 ({systemStatus.proxy_url ?? "直连"})
                          </span>
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 font-medium",
                              systemStatus.proxy_ok ? "text-[#3E7B5A]" : "text-[#B84A39]"
                            )}
                          >
                            {systemStatus.proxy_ok ? (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5" />
                            )}
                            {systemStatus.proxy_ok ? "可达" : "未启动"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between rounded-xl bg-[#FAF6F1] px-3 py-2">
                          <span className="text-[#6B5E57]">NanoGPT / Runware Key</span>
                          <span className="font-medium text-[#4F433D]">
                            {systemStatus.nanogpt_configured ? "Nano✓" : "Nano·演示"} /{" "}
                            {systemStatus.runware_configured ? "Runware✓" : "Runware·演示"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between rounded-xl bg-[#FAF6F1] px-3 py-2">
                          <span className="inline-flex items-center gap-1 text-[#6B5E57]">
                            <Shield className="h-3.5 w-3.5" />
                            单用户 PIN 锁
                          </span>
                          <span className="font-medium text-[#4F433D]">
                            {systemStatus.pin_enabled ? "已开启" : "未开启"}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                    </>
                  )}
                </>
              )}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
