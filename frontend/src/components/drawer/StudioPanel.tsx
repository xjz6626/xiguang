import { useEffect, useState, type FormEvent } from "react";
import {
  ChevronDown,
  Film,
  Image as ImageIcon,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";

import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useMediaStore } from "@/stores/useMediaStore";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { LoRAWeightItem, MediaAsset } from "@/types";

const ASPECT_PRESETS = [
  { id: "2:3", label: "2:3 人像", width: 832, height: 1216 },
  { id: "3:4", label: "3:4 画报", width: 896, height: 1152 },
  { id: "1:1", label: "1:1 方构图", width: 1024, height: 1024 },
  { id: "16:9", label: "16:9 电影", width: 1280, height: 720 },
] as const;

const MOTION_HINTS = [
  "subtle natural breathing, gentle hair sway in warm ambient candlelight, soft eye contact",
  "slow cinematic camera push-in, delicate smile forming, warm dust motes floating in golden light",
  "gentle head tilt, fingers softly tracing teacup rim, intimate warm atmosphere",
];

export function StudioPanel() {
  const { sessionTree, systemStatus } = useWorkspaceStore();
  const {
    studioMode,
    setStudioMode,
    targetSwipeId,
    draftPositivePrompt,
    draftNegativePrompt,
    setDraftPrompts,
    sourceVideoAsset,
    openVideoFromImage,
    civitaiResources,
    jobsById,
    submitImageJob,
    submitVideoJob,
    retryJob,
    cancelJob,
    createCivitaiResource,
    deleteCivitaiResource,
  } = useMediaStore();

  // Checkpoints & LoRAs
  const checkpoints = civitaiResources.filter((r) => r.resource_type === "checkpoint");
  const loraPresets = civitaiResources.filter((r) => r.resource_type === "lora");

  const defaultCheckpoint =
    (!systemStatus?.runware_configured
      ? checkpoints.find((c) => c.air_id === "demo/warm-canvas")?.air_id
      : checkpoints.find((c) => c.air_id !== "demo/warm-canvas")?.air_id) ??
    checkpoints[0]?.air_id ??
    "demo/warm-canvas";

  const [modelAirId, setModelAirId] = useState(defaultCheckpoint);
  const [selectedLoras, setSelectedLoras] = useState<LoRAWeightItem[]>([]);
  const [customLoraAir, setCustomLoraAir] = useState("");
  const [aspectId, setAspectId] = useState<string>("3:4");
  const [stylePreset, setStylePreset] = useState<"anime" | "semi_realistic" | "realistic">(
    "semi_realistic"
  );
  const [steps, setSteps] = useState(28);
  const [cfgScale, setCfgScale] = useState(6.5);
  const [seedInput, setSeedInput] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showAddPreset, setShowAddPreset] = useState(false);
  const [presetType, setPresetType] = useState<"checkpoint" | "lora">("lora");
  const [presetName, setPresetName] = useState("");
  const [presetAir, setPresetAir] = useState("");
  const [presetWeight, setPresetWeight] = useState(0.8);

  const [enhancing, setEnhancing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Video panel state
  const [videoModel, setVideoModel] = useState<"wan-22-spicy" | "ltx-2.3-spicy">("wan-22-spicy");
  const [motionPrompt, setMotionPrompt] = useState(MOTION_HINTS[0]);
  const [durationSec, setDurationSec] = useState(5);

  useEffect(() => {
    if (!modelAirId && defaultCheckpoint) {
      setModelAirId(defaultCheckpoint);
    }
  }, [defaultCheckpoint, modelAirId]);

  // Resolve target swipe fallback: last assistant swipe on active path
  const activePath = sessionTree?.active_path ?? [];
  const fallbackAssistantNode = [...activePath].reverse().find((n) => n.role === "assistant");
  const fallbackSwipe = fallbackAssistantNode?.swipes.find(
    (s) => s.id === fallbackAssistantNode.active_swipe_id
  ) ?? fallbackAssistantNode?.swipes[0];
  const resolvedSwipeId = targetSwipeId ?? fallbackSwipe?.id ?? null;

  // Gather session images so user can also pick a source image inside Spicy Video mode
  const sessionImages: MediaAsset[] = [];
  for (const node of activePath) {
    for (const sw of node.swipes) {
      for (const a of sw.media_assets) {
        if (a.media_type === "image") sessionImages.push(a);
      }
    }
  }
  const activeSourceImage = sourceVideoAsset ?? sessionImages[sessionImages.length - 1] ?? null;

  const recentJobs = Object.values(jobsById)
    .filter((j) => j.job_type === "image_gen" || j.job_type === "video_gen")
    .slice(0, 5);

  const handleEnhance = async () => {
    if (!resolvedSwipeId || enhancing) return;
    setEnhancing(true);
    setError(null);
    try {
      const res = await api.enhanceVisualPrompt({
        swipe_id: resolvedSwipeId,
        target_style: stylePreset,
      });
      setDraftPrompts(res.positive_prompt, res.negative_prompt);
      if (ASPECT_PRESETS.some((p) => p.id === res.suggested_aspect_ratio)) {
        setAspectId(res.suggested_aspect_ratio);
      }
    } catch (err: any) {
      setError(err?.message ?? "画词润色失败");
    } finally {
      setEnhancing(false);
    }
  };

  const handleAddLoraPreset = (airId: string, name: string, weight: number, triggerWords?: string) => {
    if (selectedLoras.some((l) => l.air_id === airId)) return;
    setSelectedLoras((prev) => [...prev, { air_id: airId, name, weight }]);
    if (triggerWords && !draftPositivePrompt.includes(triggerWords)) {
      setDraftPrompts(
        draftPositivePrompt ? `${draftPositivePrompt}, ${triggerWords}` : triggerWords
      );
    }
  };

  const handleSubmitImage = async () => {
    if (!resolvedSwipeId || submitting) return;
    const promptToSend = (draftPositivePrompt || fallbackSwipe?.visual_cue || "").trim();
    if (!promptToSend) {
      setError("请先填写画面提示词或点击「AI 润色画词」");
      return;
    }
    const preset = ASPECT_PRESETS.find((p) => p.id === aspectId) ?? ASPECT_PRESETS[1];
    setSubmitting(true);
    setError(null);
    try {
      await submitImageJob({
        swipe_id: resolvedSwipeId,
        model_air_id: modelAirId.trim(),
        loras: selectedLoras,
        positive_prompt: promptToSend,
        negative_prompt: draftNegativePrompt,
        width: preset.width,
        height: preset.height,
        steps,
        cfg_scale: cfgScale,
        seed: seedInput.trim() ? parseInt(seedInput.trim(), 10) : null,
      });
    } catch (err: any) {
      setError(err?.message ?? "提交生图任务失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitVideo = async () => {
    if (!activeSourceImage || submitting) return;
    if (!motionPrompt.trim()) {
      setError("请输入镜头与肢体动作描述词");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await submitVideoJob({
        source_media_id: activeSourceImage.id,
        swipe_id: resolvedSwipeId,
        model: videoModel,
        motion_prompt: motionPrompt.trim(),
        duration_sec: durationSec,
      });
    } catch (err: any) {
      setError(err?.message ?? "提交 Spicy 视频任务失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveCivitaiPreset = async (e: FormEvent) => {
    e.preventDefault();
    if (!presetName.trim() || !presetAir.trim()) return;
    await createCivitaiResource({
      resource_type: presetType,
      name: presetName.trim(),
      air_id: presetAir.trim(),
      default_weight: presetWeight,
    });
    setPresetName("");
    setPresetAir("");
    setShowAddPreset(false);
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Mode Switcher: Runware Image vs NanoGPT Spicy Video */}
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[#ECE5DC] p-1">
        <button
          type="button"
          onClick={() => setStudioMode("image")}
          className={cn(
            "inline-flex items-center justify-center gap-1.5 rounded-xl py-1.5 font-medium transition",
            studioMode === "image"
              ? "bg-white text-[var(--accent)] shadow-2xs"
              : "text-[#786B65] hover:text-[#1F1A17]"
          )}
        >
          <Palette className="h-3.5 w-3.5" />
          Runware 生图
        </button>
        <button
          type="button"
          onClick={() => setStudioMode("video")}
          className={cn(
            "inline-flex items-center justify-center gap-1.5 rounded-xl py-1.5 font-medium transition",
            studioMode === "video"
              ? "bg-white text-[var(--accent)] shadow-2xs"
              : "text-[#786B65] hover:text-[#1F1A17]"
          )}
        >
          <Film className="h-3.5 w-3.5" />
          Spicy 转视频
        </button>
      </div>

      {error && (
        <div className="rounded-2xl border border-[#F0C8D0] bg-[#FDF2F4] px-3 py-2 text-[11.5px] text-[#A3364B]">
          {error}
        </div>
      )}

      {/* ==================== RUNWARE IMAGE STUDIO ==================== */}
      {studioMode === "image" && (
        <>
          {/* Civitai Checkpoint Selection */}
          <div className="warm-card rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-[#1F1A17]">Civitai 大模型（Checkpoint AIR）</span>
              <button
                type="button"
                onClick={() => setShowAddPreset((v) => !v)}
                className="inline-flex items-center gap-0.5 text-[11px] text-[var(--accent)] hover:underline"
              >
                <Plus className="h-3 w-3" />
                管理预设
              </button>
            </div>

            <select
              value={checkpoints.some((c) => c.air_id === modelAirId) ? modelAirId : "__custom__"}
              onChange={(e) => {
                if (e.target.value !== "__custom__") setModelAirId(e.target.value);
              }}
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-2 text-xs text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            >
              {checkpoints.map((cp) => (
                <option key={cp.id} value={cp.air_id}>
                  {cp.name}
                </option>
              ))}
              <option value="__custom__">自定义 Civitai AIR ID...</option>
            </select>

            <input
              value={modelAirId}
              onChange={(e) => setModelAirId(e.target.value)}
              placeholder="例如: civitai:827184@1190596"
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-1.5 font-mono text-[11px] text-[#4F433D] focus:border-[var(--accent)] focus:outline-none"
            />

            {showAddPreset && (
              <form
                onSubmit={handleSaveCivitaiPreset}
                className="space-y-2 rounded-xl border border-[#EAE0D6] bg-[#FAF6F1] p-2.5"
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-[#5F524C]">
                  <span>新增 Civitai 模型 / LoRA 收藏</span>
                  <div className="flex gap-1">
                    {(["checkpoint", "lora"] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setPresetType(t)}
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[10px]",
                          presetType === t ? "bg-[var(--accent)] text-white" : "bg-white text-[#786B65]"
                        )}
                      >
                        {t === "checkpoint" ? "大模型" : "LoRA"}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  required
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="显示名称（如：柔光电影 LoRA）"
                  className="w-full rounded-lg border border-[#E5DBD0] bg-white px-2.5 py-1 text-[11px]"
                />
                <input
                  required
                  value={presetAir}
                  onChange={(e) => setPresetAir(e.target.value)}
                  placeholder="Civitai AIR（如：civitai:12345@67890）"
                  className="w-full rounded-lg border border-[#E5DBD0] bg-white px-2.5 py-1 font-mono text-[11px]"
                />
                {presetType === "lora" && (
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#786B65]">默认权重：{presetWeight.toFixed(2)}</span>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={presetWeight}
                      onChange={(e) => setPresetWeight(parseFloat(e.target.value))}
                      className="w-32 accent-[var(--accent)]"
                    />
                  </div>
                )}
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowAddPreset(false)}
                    className="rounded-full px-2.5 py-0.5 text-[11px] text-[#786B65]"
                  >
                    收起
                  </button>
                  <button
                    type="submit"
                    className="rounded-full bg-[var(--accent)] px-3 py-0.5 text-[11px] font-medium text-white"
                  >
                    保存预设
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Multi-LoRA Stack with Individual Weight Sliders */}
          <div className="warm-card rounded-2xl p-3.5 space-y-2.5">
            <span className="block font-medium text-[#1F1A17]">
              LoRA 挂载与权重调节（支持多叠加）
            </span>

            {loraPresets.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {loraPresets.map((lr) => {
                  const mounted = selectedLoras.some((s) => s.air_id === lr.air_id);
                  return (
                    <div key={lr.id} className="inline-flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          mounted
                            ? setSelectedLoras((prev) =>
                                prev.filter((x) => x.air_id !== lr.air_id)
                              )
                            : handleAddLoraPreset(
                                lr.air_id,
                                lr.name,
                                lr.default_weight,
                                lr.trigger_words
                              )
                        }
                        className={cn(
                          "rounded-full border px-2.5 py-0.5 text-[11px] transition",
                          mounted
                            ? "border-[var(--accent)]/50 bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                            : "border-[#E5DBD0] bg-[#FAF8F5] text-[#6B5E57] hover:border-[var(--accent)]/40"
                        )}
                      >
                        {mounted ? "✓ " : "+ "}
                        {lr.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteCivitaiResource(lr.id)}
                        title="删除预设"
                        className="p-0.5 text-[#B5A9A2] hover:text-[#B04558]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex gap-1.5">
              <input
                value={customLoraAir}
                onChange={(e) => setCustomLoraAir(e.target.value)}
                placeholder="手动挂载 LoRA AIR（civitai:...@...）"
                className="flex-1 rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-1.5 font-mono text-[11px] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!customLoraAir.trim()) return;
                  handleAddLoraPreset(customLoraAir.trim(), customLoraAir.trim(), 0.8);
                  setCustomLoraAir("");
                }}
                className="rounded-xl border border-[#E5DBD0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#5F524C] hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
              >
                挂载
              </button>
            </div>

            {selectedLoras.length > 0 && (
              <div className="space-y-2 pt-1">
                {selectedLoras.map((l, idx) => (
                  <div
                    key={l.air_id}
                    className="rounded-xl border border-[#EFE7DE] bg-[#FAF6F1] px-3 py-2"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="truncate font-medium text-[#3F3530]">
                        {l.name || l.air_id}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-medium text-[var(--accent)]">
                          {l.weight.toFixed(2)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedLoras((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-[#9A8E88] hover:text-[#B04558]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={l.weight}
                      onChange={(e) => {
                        const w = parseFloat(e.target.value);
                        setSelectedLoras((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, weight: w } : item))
                        );
                      }}
                      className="mt-1.5 w-full accent-[var(--accent)]"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Prompt Editor + NanoGPT Fast Model AI Enhancer */}
          <div className="warm-card rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[#1F1A17]">画面提示词（Prompt）</span>
              <div className="flex items-center gap-1.5">
                <select
                  value={stylePreset}
                  onChange={(e) => setStylePreset(e.target.value as any)}
                  className="rounded-full border border-[#E5DBD0] bg-[#FAF8F5] px-2 py-0.5 text-[10.5px] text-[#5F524C]"
                >
                  <option value="semi_realistic">半写实</option>
                  <option value="anime">二次元</option>
                  <option value="realistic">写实摄影</option>
                </select>
                <button
                  type="button"
                  onClick={handleEnhance}
                  disabled={enhancing || !resolvedSwipeId}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white disabled:opacity-50"
                  title="调用 NanoGPT 轻量模型将本条动作与状态栏场景一键润色为英文画词"
                >
                  {enhancing ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Wand2 className="h-3 w-3" />
                  )}
                  AI 润色
                </button>
              </div>
            </div>

            <textarea
              rows={4}
              value={draftPositivePrompt}
              onChange={(e) => setDraftPrompts(e.target.value)}
              placeholder="点击气泡上的「绘此场景」自动带入，或点击右上角「AI 润色」转译为英文画词..."
              className="privacy-prose w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 leading-relaxed text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />

            {/* Aspect Ratio Presets */}
            <div className="grid grid-cols-4 gap-1.5">
              {ASPECT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setAspectId(p.id)}
                  className={cn(
                    "rounded-xl border py-1.5 text-[11px] transition",
                    aspectId === p.id
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                      : "border-[#E6DCD2] bg-[#FAF8F5] text-[#6B5E57] hover:bg-white"
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* Collapsible Advanced Controls */}
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between pt-1 text-[11px] text-[#8A7D76] hover:text-[#1F1A17]"
            >
              <span className="inline-flex items-center gap-1">
                <SlidersHorizontal className="h-3 w-3" />
                负向提示词 · Steps ({steps}) · CFG ({cfgScale}) · Seed
              </span>
              <ChevronDown className={cn("h-3.5 w-3.5 transition", showAdvanced && "rotate-180")} />
            </button>

            {showAdvanced && (
              <div className="space-y-2.5 border-t border-[#EFE7DE] pt-2.5">
                <textarea
                  rows={2}
                  value={draftNegativePrompt}
                  onChange={(e) => setDraftPrompts(draftPositivePrompt, e.target.value)}
                  placeholder="Negative Prompt..."
                  className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-1.5 text-[11px]"
                />
                <div className="grid grid-cols-3 gap-2 text-[11px]">
                  <label className="space-y-1">
                    <span className="text-[#8A7D76]">Steps</span>
                    <input
                      type="number"
                      min={4}
                      max={50}
                      value={steps}
                      onChange={(e) => setSteps(parseInt(e.target.value || "28", 10))}
                      className="w-full rounded-lg border border-[#E5DBD0] bg-[#FAF8F5] px-2 py-1"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#8A7D76]">CFG</span>
                    <input
                      type="number"
                      step={0.5}
                      min={1}
                      max={15}
                      value={cfgScale}
                      onChange={(e) => setCfgScale(parseFloat(e.target.value || "6.5"))}
                      className="w-full rounded-lg border border-[#E5DBD0] bg-[#FAF8F5] px-2 py-1"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#8A7D76]">Seed (可选)</span>
                    <input
                      type="text"
                      value={seedInput}
                      onChange={(e) => setSeedInput(e.target.value.replace(/\D/g, ""))}
                      placeholder="随机"
                      className="w-full rounded-lg border border-[#E5DBD0] bg-[#FAF8F5] px-2 py-1"
                    />
                  </label>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleSubmitImage}
              disabled={submitting || !resolvedSwipeId}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] py-2.5 text-xs font-medium text-white shadow-xs transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              绘制此场景并嵌入对话流
            </button>
          </div>
        </>
      )}

      {/* ==================== NANOGPT SPICY IMAGE-TO-VIDEO ==================== */}
      {studioMode === "video" && (
        <div className="warm-card rounded-2xl p-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="font-medium text-[#1F1A17]">NanoGPT Spicy 图生视频</span>
            <span className="text-[10.5px] text-[#8E817A]">后台持久化轮询 · 刷新不中断</span>
          </div>

          {/* Source Image Preview */}
          {activeSourceImage ? (
            <div className="flex items-center gap-3 rounded-2xl border border-[#EAE0D6] bg-[#FAF6F1] p-2.5">
              <img
                src={activeSourceImage.thumbnail_url ?? activeSourceImage.url}
                alt="源图预览"
                className="privacy-media h-16 w-16 rounded-xl object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-[#1F1A17]">已选定源画幅</div>
                <div className="mt-0.5 text-[10.5px] text-[#8E817A]">
                  {activeSourceImage.width ?? "—"} × {activeSourceImage.height ?? "—"} · 本地自动转 Base64 安全提交
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-[#E2D8CC] p-5 text-center text-[#8E817A]">
              <ImageIcon className="mx-auto mb-1.5 h-5 w-5 opacity-55" />
              请先用 Runware 绘制一张场景图，或点击对话流中任意图片的「🎬 转视频」角标。
            </div>
          )}

          {sessionImages.length > 1 && (
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {sessionImages.slice(-6).map((img) => (
                <button
                  key={img.id}
                  type="button"
                  onClick={() => openVideoFromImage(img, resolvedSwipeId)}
                  className={cn(
                    "h-12 w-12 shrink-0 overflow-hidden rounded-xl border-2 transition",
                    activeSourceImage?.id === img.id
                      ? "border-[var(--accent)]"
                      : "border-transparent opacity-70 hover:opacity-100"
                  )}
                >
                  <img
                    src={img.thumbnail_url ?? img.url}
                    alt=""
                    className="privacy-media h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}

          {/* Model Toggle: wan-22-spicy vs ltx-2.3-spicy */}
          <div className="space-y-1.5">
            <span className="text-[11px] text-[#6B5E57]">视频生成模型（走代理）</span>
            <div className="grid grid-cols-2 gap-2">
              {(["wan-22-spicy", "ltx-2.3-spicy"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setVideoModel(m)}
                  className={cn(
                    "rounded-xl border px-3 py-2 text-left transition",
                    videoModel === m
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                      : "border-[#E6DCD2] bg-[#FAF8F5] text-[#5F524C]"
                  )}
                >
                  <div className="font-mono text-[11px]">{m}</div>
                  <div className="mt-0.5 text-[10px] opacity-80">
                    {m === "wan-22-spicy" ? "细腻流畅动态" : "高速电影镜头"}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Motion Prompt */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#6B5E57]">动态与镜头提示词（Motion Prompt）</span>
              <span className="text-[10.5px] text-[#8E817A]">时长：{durationSec}s</span>
            </div>
            <textarea
              rows={3}
              value={motionPrompt}
              onChange={(e) => setMotionPrompt(e.target.value)}
              placeholder="描述画面中的呼吸、微风、表情变化与缓慢推镜..."
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 leading-relaxed text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex flex-wrap gap-1">
              {["微风轻拂呼吸感", "暖光缓慢推镜", "含笑低眸细节"].map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setMotionPrompt(MOTION_HINTS[idx])}
                  className="rounded-full border border-[#E6DCD2] bg-[#FAF8F5] px-2 py-0.5 text-[10.5px] text-[#786B65] hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 pt-1">
              {[5, 8].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDurationSec(d)}
                  className={cn(
                    "rounded-full border px-3 py-0.5 text-[11px]",
                    durationSec === d
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "border-[#E6DCD2] bg-[#FAF8F5] text-[#6B5E57]"
                  )}
                >
                  {d} 秒循环
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={handleSubmitVideo}
            disabled={submitting || !activeSourceImage}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] py-2.5 text-xs font-medium text-white shadow-xs transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
            提交 {videoModel} 异步渲染
          </button>
        </div>
      )}

      {/* Recent Async Job Queue */}
      {recentJobs.length > 0 && (
        <div className="warm-card rounded-2xl p-3.5 space-y-2">
          <span className="block text-[11px] font-medium text-[#5F524C]">
            后台媒体任务队列（断网/刷新不中断）
          </span>
          <div className="space-y-2">
            {recentJobs.map((job) => {
              const isActive = !["completed", "failed", "cancelled"].includes(job.status);
              return (
                <div
                  key={job.id}
                  className="rounded-xl border border-[#EFE7DE] bg-[#FAF6F1] px-3 py-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-[#3F3530]">
                      {job.job_type === "video_gen" ? "🎬 视频" : "🎨 生图"} · {job.status_message || job.status}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => cancelJob(job.id)}
                          className="rounded-full px-1.5 py-0.5 text-[10px] text-[#8E817A] hover:text-[#B04558]"
                        >
                          取消
                        </button>
                      )}
                      {job.status === "failed" && (
                        <button
                          type="button"
                          onClick={() => retryJob(job.id)}
                          className="inline-flex items-center gap-0.5 rounded-full bg-white px-2 py-0.5 text-[10px] text-[var(--accent)] border border-[#E6DCD2]"
                        >
                          <RefreshCw className="h-2.5 w-2.5" />
                          重试
                        </button>
                      )}
                    </div>
                  </div>
                  {isActive && (
                    <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#E8DDD4]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(8, job.progress_pct)}%`,
                          backgroundColor: "var(--accent)",
                        }}
                      />
                    </div>
                  )}
                  {job.error_message && (
                    <p className="mt-1 m-0 text-[10.5px] text-[#B03C52]">{job.error_message}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
