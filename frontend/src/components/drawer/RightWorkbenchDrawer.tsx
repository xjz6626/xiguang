import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  Database,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Shield,
  Sliders,
  Sparkles,
  Sun,
  Volume2,
  X,
  XCircle,
} from "lucide-react";

import { ApiSettingsCard } from "@/components/drawer/ApiSettingsCard";
import { LorebookPanel } from "@/components/drawer/LorebookPanel";
import { StudioPanel } from "@/components/drawer/StudioPanel";
import { VoiceGpuPanel } from "@/components/drawer/VoiceGpuPanel";
import { cn, formatPercent, formatUsd } from "@/lib/utils";
import { useWorkspaceStore, type RightDrawerTab } from "@/stores/useWorkspaceStore";
import type { AccentTheme, ThemeMode } from "@/types";

const THEME_OPTIONS: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
  { id: "light", label: "浅色", icon: Sun },
  { id: "dark", label: "深色", icon: Moon },
  { id: "system", label: "跟随系统", icon: Monitor },
];

const ACCENT_SWATCHES: { id: AccentTheme; label: string; light: string; dark: string }[] = [
  { id: "rose", label: "微醺玫瑰红", light: "#BE4B62", dark: "#E57F95" },
  { id: "terracotta", label: "暖陶土色", light: "#C25E4A", dark: "#E78E72" },
];

export function RightWorkbenchDrawer() {
  const {
    rightOpen,
    setRightOpen,
    rightTab,
    setRightTab,
    accent,
    setAccent,
    themeMode,
    resolvedTheme,
    setThemeMode,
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

  const session = sessionTree?.session;
  const llmCfg = session?.llm_config ?? {};
  const activeModel = llmCfg.model ?? systemStatus?.default_model ?? "demo/warm-preview";

  useEffect(() => {
    setAuthorsNote(session?.authors_note ?? "");
    setCustomModel(activeModel);
  }, [session?.id, session?.authors_note, activeModel]);

  const handleSaveAuthorsNote = async () => {
    setSaving(true);
    try {
      await updateSessionConfig({ authors_note: authorsNote });
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateLLM = async (patch: Record<string, unknown>) => {
    await updateSessionConfig({
      llm_config: {
        model: activeModel,
        temperature: llmCfg.temperature ?? 0.85,
        top_p: llmCfg.top_p ?? 0.95,
        max_tokens: llmCfg.max_tokens ?? 1200,
        include_status_instruction: llmCfg.include_status_instruction ?? true,
        inject_runtime_clock: llmCfg.inject_runtime_clock ?? true,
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
  const totalTok = z1 + z2 + z3;
  const zones = [
    { id: "z1", label: "Zone 1 锁定", hint: "静态前缀", tokens: z1, swatch: "bg-zone-1" },
    { id: "z2", label: "Zone 2 历史", hint: "稳定历史", tokens: z2, swatch: "bg-zone-2" },
    { id: "z3", label: "Zone 3 动态尾", hint: "动态尾部", tokens: z3, swatch: "bg-zone-3" },
  ];

  return (
    <AnimatePresence>
      {rightOpen && (
        <div className="fixed inset-0 z-40 flex items-end justify-end md:items-stretch">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setRightOpen(false)}
            className="absolute inset-0 bg-scrim backdrop-blur-[2px]"
          />

          <motion.aside
            initial={isMobile ? { y: "100%" } : { x: 440 }}
            animate={isMobile ? { y: 0 } : { x: 0 }}
            exit={isMobile ? { y: "100%" } : { x: 440 }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            className={cn(
              "relative flex flex-col bg-surface shadow-2xl",
              isMobile
                ? "max-h-[86vh] w-full rounded-t-[28px] border-t border-line pb-[env(safe-area-inset-bottom)]"
                : "h-full w-full max-w-[436px] border-l border-line"
            )}
          >
            {isMobile && (
              <div className="flex justify-center pt-2.5 pb-1">
                <span className="h-1 w-10 rounded-full bg-line-strong" />
              </div>
            )}
            {/* Header Tabs */}
            <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-3">
              <div className="flex items-center gap-0.5 overflow-x-auto rounded-full bg-track p-1">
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
                          ? "bg-pill text-accent shadow-2xs"
                          : "text-ink-subtle hover:text-ink"
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {t.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => setRightOpen(false)}
                className="shrink-0 rounded-full p-1.5 text-ink-faint hover:bg-tint hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* TAB 1: Prompt Caching & Context */}
              {rightTab === "context" && session && (
                <>
                  <div className="warm-card rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                        <Sparkles className="h-3.5 w-3.5 text-accent" />
                        三区护缓存实时体检
                      </span>
                      <button
                        type="button"
                        onClick={() => refreshPromptPreview()}
                        className="inline-flex items-center gap-1 text-[11px] text-ink-faint hover:text-accent"
                      >
                        <RefreshCw className="h-3 w-3" />
                        刷新
                      </button>
                    </div>

                    {promptPreview && (
                      <>
                        {totalTok > 0 ? (
                          <div
                            role="img"
                            aria-label={zones.map((z) => `${z.label} ${z.tokens} tokens`).join("，")}
                            className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full"
                          >
                            {zones
                              .filter((z) => z.tokens > 0)
                              .map((z) => (
                                <div
                                  key={z.id}
                                  className={cn("h-full min-w-[3px]", z.swatch)}
                                  style={{ flexGrow: z.tokens, flexBasis: 0 }}
                                  title={`${z.label}（${z.hint}）: ${z.tokens} tokens`}
                                />
                              ))}
                          </div>
                        ) : (
                          <div className="h-2 w-full rounded-full bg-track" />
                        )}

                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          {zones.map((z) => (
                            <div key={z.id} className="rounded-xl bg-sunken p-2">
                              <div className="flex items-center gap-1.5 text-ink-faint">
                                <span className={cn("h-2 w-2 shrink-0 rounded-full", z.swatch)} />
                                <span className="truncate">{z.label}</span>
                              </div>
                              <div className="mt-0.5 font-medium tabular-nums text-ink">
                                {z.tokens} tok
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-ink-subtle">
                          <span>
                            前缀指纹：
                            <code className="rounded bg-tint px-1.5 py-0.5 font-mono text-[10.5px]">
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
                                className="rounded-full bg-success-soft px-2 py-0.5 text-success"
                              >
                                🟢 {n}
                              </span>
                            ))}
                            {promptPreview.selective_lore_names.map((n, i) => (
                              <span
                                key={`s-${i}`}
                                className="rounded-full bg-info-soft px-2 py-0.5 text-info"
                              >
                                🔵 {n}
                              </span>
                            ))}
                          </div>
                        )}

                        {promptPreview.warnings.length > 0 && (
                          <div className="space-y-1.5 rounded-xl border border-warning-line bg-warning-soft p-2.5 text-[11px] text-warning">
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

                    <div className="flex items-center justify-between border-t border-line-soft pt-2.5 text-xs">
                      <span className="text-ink-subtle">动态注入策略</span>
                      <div className="inline-flex rounded-full bg-track p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => updateSessionConfig({ cache_mode: "strict" })}
                          className={cn(
                            "rounded-full px-2.5 py-0.5 transition",
                            session.cache_mode === "strict"
                              ? "bg-pill font-medium text-accent shadow-2xs"
                              : "text-ink-subtle"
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
                              ? "bg-pill font-medium text-accent shadow-2xs"
                              : "text-ink-subtle"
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
                      <span className="text-xs font-medium text-ink">
                        Author&apos;s Note（动态尾部注入）
                      </span>
                      <span className="text-[10.5px] text-ink-quiet">
                        支持 {`{{time}}`} · 不破坏顶部缓存
                      </span>
                    </div>
                    <textarea
                      rows={3}
                      value={authorsNote}
                      onChange={(e) => setAuthorsNote(e.target.value)}
                      placeholder="例如：放慢节奏，多描写雨声、暖黄灯光与微醺情绪..."
                      className="w-full rounded-xl border border-line bg-field px-3 py-2 text-xs leading-relaxed text-ink placeholder:text-ink-ghost focus:border-accent focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleSaveAuthorsNote}
                        disabled={saving}
                        className="rounded-full bg-accent px-3.5 py-1 text-xs font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
                      >
                        {saving ? "保存中..." : "应用 Author's Note"}
                      </button>
                    </div>
                  </div>

                  {personas.length > 0 && (
                    <div className="warm-card rounded-2xl p-4 space-y-2">
                      <span className="text-xs font-medium text-ink">
                        当前扮演人设（{`{{user}}`}）
                      </span>
                      <select
                        value={session.persona_id ?? ""}
                        onChange={(e) =>
                          updateSessionConfig({ persona_id: e.target.value || null })
                        }
                        className="w-full rounded-xl border border-line bg-field px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        {personas.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {sessionTree?.character && (
                    <div className="warm-card rounded-2xl p-4 space-y-2">
                      <span className="text-xs font-medium text-ink">
                        角色档案速览（{sessionTree.character.name}）
                      </span>
                      <p className="privacy-prose m-0 text-xs leading-relaxed text-ink-subtle whitespace-pre-wrap">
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
                  {/* Appearance: light / dark / system + accent */}
                  <div className="warm-card rounded-2xl p-4 space-y-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-ink">外观与主题</span>
                      <span className="text-[10.5px] text-ink-quiet">
                        当前：{resolvedTheme === "dark" ? "烛光深色" : "暖光浅色"}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-1 rounded-2xl bg-track p-1">
                      {THEME_OPTIONS.map((opt) => {
                        const Icon = opt.icon;
                        const active = themeMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setThemeMode(opt.id)}
                            aria-pressed={active}
                            className={cn(
                              "inline-flex items-center justify-center gap-1.5 rounded-xl py-1.5 text-[11px] font-medium transition",
                              active
                                ? "bg-pill text-accent shadow-2xs"
                                : "text-ink-subtle hover:text-ink"
                            )}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      {ACCENT_SWATCHES.map((sw) => {
                        const active = accent === sw.id;
                        const hex = resolvedTheme === "dark" ? sw.dark : sw.light;
                        return (
                          <button
                            key={sw.id}
                            type="button"
                            onClick={() => setAccent(sw.id)}
                            aria-pressed={active}
                            className={cn(
                              "flex items-center gap-2.5 rounded-2xl border p-3 text-left transition",
                              active
                                ? "border-accent/60 bg-accent-soft"
                                : "border-line bg-field hover:border-line-strong hover:bg-card"
                            )}
                          >
                            <span
                              className="h-5 w-5 shrink-0 rounded-full shadow-xs ring-2 ring-card"
                              style={{ backgroundColor: hex }}
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-ink">{sw.label}</div>
                              <div className="font-mono text-[10px] uppercase text-ink-faint">{hex}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <ApiSettingsCard />

                  {session && (
                    <>
                  <div className="warm-card rounded-2xl p-4 space-y-3">
                    <span className="block text-xs font-medium text-ink">
                      NanoGPT 对话模型
                    </span>

                    <div className="space-y-1.5">
                      {(systemStatus?.recommended_models ?? []).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => handleUpdateLLM({ model: m.id })}
                          className={cn(
                            "flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition",
                            activeModel === m.id
                              ? "border-accent/55 bg-accent-soft/70 font-medium text-accent"
                              : "border-line bg-field text-ink-soft hover:bg-card"
                          )}
                        >
                          <span className="truncate">{m.label}</span>
                          {m.supports_cache_control && (
                            <span className="ml-2 shrink-0 rounded-full bg-card/90 px-2 py-0.5 text-[10px] text-accent">
                              断点缓存
                            </span>
                          )}
                        </button>
                      ))}
                    </div>

                    <div className="pt-1">
                      <label className="mb-1 block text-[11px] text-ink-faint">
                        自定义 NanoGPT 模型 ID
                      </label>
                      <div className="flex gap-2">
                        <input
                          value={customModel}
                          onChange={(e) => setCustomModel(e.target.value)}
                          placeholder="输入任意 NanoGPT 模型名..."
                          className="flex-1 rounded-xl border border-line bg-field px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            customModel.trim() && handleUpdateLLM({ model: customModel.trim() })
                          }
                          className="rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-on-accent hover:bg-accent-hover"
                        >
                          切换
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Sampling */}
                  <div className="warm-card rounded-2xl p-4 space-y-3.5 text-xs">
                    <div>
                      <div className="mb-1 flex justify-between text-ink-muted">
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
                      <div className="mb-1 flex justify-between text-ink-muted">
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

                    <label className="flex cursor-pointer items-center justify-between border-t border-line-soft pt-3">
                      <span className="text-ink-muted">自动注入 &lt;status&gt; 状态卡片规范</span>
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
                      <span className="text-ink-muted">在尾部注入实时时钟参考</span>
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
                    <span className="text-xs font-medium text-ink">
                      本篇章缓存与开销统计
                    </span>
                    <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-xl bg-sunken p-2.5">
                        <div className="text-[10px] text-ink-faint">平均缓存命中</div>
                        <div className="mt-1 text-sm font-semibold tabular-nums text-accent">
                          {formatPercent(session.summary_stats.avg_cache_hit_ratio)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-sunken p-2.5">
                        <div className="text-[10px] text-ink-faint">预估累计花费</div>
                        <div className="mt-1 text-sm font-semibold tabular-nums text-ink">
                          {formatUsd(session.summary_stats.total_cost_usd)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-sunken p-2.5">
                        <div className="text-[10px] text-ink-faint">AI 生成轮次</div>
                        <div className="mt-1 text-sm font-semibold tabular-nums text-ink">
                          {session.summary_stats.assistant_turns ?? 0}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Network & Proxy Split Health */}
                  <div className="warm-card rounded-2xl p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-ink">网络分流与密钥状态</span>
                      <button
                        type="button"
                        onClick={() => refreshSystemStatus()}
                        className="inline-flex items-center gap-1 text-[11px] text-ink-faint hover:text-accent"
                      >
                        <RefreshCw className="h-3 w-3" />
                        检测
                      </button>
                    </div>
                    {systemStatus && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between rounded-xl bg-sunken px-3 py-2">
                          <span className="text-ink-subtle">
                            出站代理 ({systemStatus.proxy_url ?? "直连"})
                          </span>
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 font-medium",
                              systemStatus.proxy_ok ? "text-success" : "text-danger"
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
                        <div className="flex items-center justify-between rounded-xl bg-sunken px-3 py-2">
                          <span className="text-ink-subtle">NanoGPT / Runware Key</span>
                          <span className="font-medium text-ink-soft">
                            {systemStatus.nanogpt_configured ? "Nano✓" : "Nano·演示"} /{" "}
                            {systemStatus.runware_configured ? "Runware✓" : "Runware·演示"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between rounded-xl bg-sunken px-3 py-2">
                          <span className="inline-flex items-center gap-1 text-ink-subtle">
                            <Shield className="h-3.5 w-3.5" />
                            单用户 PIN 锁
                          </span>
                          <span className="font-medium text-ink-soft">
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
