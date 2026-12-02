import { useEffect, useState, type FormEvent } from "react";
import {
  Check,
  ChevronDown,
  Film,
  Image as ImageIcon,
  Loader2,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Search,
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

// Prompt grammar + sampling defaults per checkpoint family. Selecting one rewrites
// the enhancer target and the steps/CFG the panel submits.
const MODEL_PROFILES = [
  {
    id: "wai_illustrious",
    label: "WAI-Illustrious",
    style: "anime",
    steps: 30,
    cfg: 5.5,
    note: "Danbooru tag · explicit 评级 · CFG 5.5",
  },
  {
    id: "pony",
    label: "Pony",
    style: "semi_realistic",
    steps: 30,
    cfg: 5,
    note: "score_9 评分链 · rating_explicit · CFG 5",
  },
  {
    id: "z_image_turbo",
    label: "Z-Image",
    style: "realistic",
    steps: 9,
    cfg: 1,
    note: "自然语言长句 · 无负向词 · 9 步 / CFG 1",
  },
  {
    id: "qwen_image",
    label: "Qwen-Edit",
    style: "realistic",
    steps: 20,
    cfg: 4,
    note: "锁脸换装修图指令 · 自动引用原图 referenceImages · 20 步 / CFG 4",
  },
] as const;

type ModelProfileId = (typeof MODEL_PROFILES)[number]["id"];

function inferProfileFromCheckpoint(
  airId: string,
  name = "",
  baseModel = ""
): ModelProfileId | null {
  const hay = `${airId} ${name} ${baseModel}`.toLowerCase();
  if (
    hay.includes("runware:108@20") ||
    hay.includes("runware:108@22") ||
    hay.includes("qwen-image-edit") ||
    hay.includes("qwen_image_edit") ||
    hay.includes("qwen-image")
  ) {
    return "qwen_image";
  }
  if (hay.includes("z-image") || hay.includes("z_image") || hay.includes("zimage")) {
    return "z_image_turbo";
  }
  if (
    hay.includes("pony") ||
    hay.includes("443821") ||
    hay.includes("709404") ||
    hay.includes("447307")
  ) {
    return "pony";
  }
  if (
    hay.includes("illustrious") ||
    hay.includes("wai") ||
    hay.includes("827184") ||
    hay.includes("818750") ||
    hay.includes("923659")
  ) {
    return "wai_illustrious";
  }
  return null;
}

const MOTION_HINTS = [
  "Slow intimate camera push-in, gentle chest rise and fall with soft breathing, subtle hair sway in warm ambient light, parted lips and lingering eye contact",
  "Rhythmic slow intimate body motion, trembling breath, flushed cheeks and glistening sweat under dim warm light, smooth handheld close-up camera sway",
  "Slow cinematic camera push-in, delicate smile forming, warm dust motes floating in golden light, soft eye contact",
  "Gentle head tilt and lingering glance back over shoulder, hair flowing softly, subtle lip movement and natural blinking",
];

const STUDIO_PREFS_KEY = "doai_studio_prefs_v1";

interface StudioPrefs {
  modelAirId?: string;
  modelProfile?: ModelProfileId;
  selectedLoras?: LoRAWeightItem[];
  aspectId?: string;
  steps?: number;
  cfgScale?: number;
  referenceMode?: "none" | "img2img" | "ip_adapter" | "both";
  referenceStrength?: number;
  ipAdapterModel?: string;
  ipAdapterWeight?: number;
  videoModel?: string;
  durationSec?: number;
}

function loadStudioPrefs(): StudioPrefs {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STUDIO_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as StudioPrefs) : {};
  } catch {
    return {};
  }
}

function saveStudioPrefs(prefs: StudioPrefs) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STUDIO_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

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
    updateCivitaiResource,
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

  const [initialPrefs] = useState<StudioPrefs>(() => loadStudioPrefs());

  const [modelAirId, setModelAirId] = useState(initialPrefs.modelAirId || defaultCheckpoint);
  const [selectedLoras, setSelectedLoras] = useState<LoRAWeightItem[]>(
    Array.isArray(initialPrefs.selectedLoras) ? initialPrefs.selectedLoras : []
  );
  const [customLoraAir, setCustomLoraAir] = useState("");
  const [aspectId, setAspectId] = useState<string>(initialPrefs.aspectId || "3:4");
  const [modelProfile, setModelProfile] = useState<ModelProfileId>(
    initialPrefs.modelProfile && MODEL_PROFILES.some((p) => p.id === initialPrefs.modelProfile)
      ? initialPrefs.modelProfile
      : "wai_illustrious"
  );
  const [steps, setSteps] = useState(
    typeof initialPrefs.steps === "number" ? initialPrefs.steps : 30
  );
  const [cfgScale, setCfgScale] = useState(
    typeof initialPrefs.cfgScale === "number" ? initialPrefs.cfgScale : 5.5
  );
  const [seedInput, setSeedInput] = useState("");
  const [referenceMode, setReferenceMode] = useState<"none" | "img2img" | "ip_adapter" | "both">(
    initialPrefs.referenceMode || "none"
  );
  const [referenceSource, setReferenceSource] = useState<"character_avatar" | "media_asset">(
    "character_avatar"
  );
  const [referenceMediaId, setReferenceMediaId] = useState<string | null>(null);
  const [referenceStrength, setReferenceStrength] = useState(
    typeof initialPrefs.referenceStrength === "number" ? initialPrefs.referenceStrength : 0.75
  );
  const [ipAdapterModel, setIpAdapterModel] = useState(
    initialPrefs.ipAdapterModel || "runware:55@1"
  );
  const [ipAdapterWeight, setIpAdapterWeight] = useState(
    typeof initialPrefs.ipAdapterWeight === "number" ? initialPrefs.ipAdapterWeight : 0.35
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [favMenuOpen, setFavMenuOpen] = useState(false);
  const [showAddPreset, setShowAddPreset] = useState(false);
  const [presetType, setPresetType] = useState<"checkpoint" | "lora">("checkpoint");
  const [presetName, setPresetName] = useState("");
  const [presetAir, setPresetAir] = useState("");
  const [presetNotes, setPresetNotes] = useState("");
  const [presetWeight, setPresetWeight] = useState(0.8);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteDraft, setEditingNoteDraft] = useState("");

  const [enhancing, setEnhancing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runwareSearchOpen, setRunwareSearchOpen] = useState(false);
  const [runwareSearchQuery, setRunwareSearchQuery] = useState("Illustrious");
  const [runwareSearchCat, setRunwareSearchCat] = useState<"checkpoint" | "lora">("checkpoint");
  const [runwareSearching, setRunwareSearching] = useState(false);
  const [runwareResults, setRunwareResults] = useState<
    {
      air_id: string;
      name: string;
      architecture: string;
      category: string;
      default_weight: number;
      trigger_words: string;
    }[]
  >([]);

  // Video panel state (leave motionPrompt empty by default so submit auto-generates tailored motion from image + RP)
  const [videoModel, setVideoModel] = useState<string>(
    initialPrefs.videoModel || "wan-22-spicy"
  );
  const [motionPrompt, setMotionPrompt] = useState("");
  const [durationSec, setDurationSec] = useState(
    typeof initialPrefs.durationSec === "number" ? initialPrefs.durationSec : 5
  );
  const [enhancingVideo, setEnhancingVideo] = useState(false);

  // Persist Studio settings so closing/reopening drawer or refreshing keeps all selections
  useEffect(() => {
    saveStudioPrefs({
      modelAirId,
      modelProfile,
      selectedLoras,
      aspectId,
      steps,
      cfgScale,
      referenceMode,
      referenceStrength,
      ipAdapterModel,
      ipAdapterWeight,
      videoModel,
      durationSec,
    });
  }, [
    modelAirId,
    modelProfile,
    selectedLoras,
    aspectId,
    steps,
    cfgScale,
    referenceMode,
    referenceStrength,
    ipAdapterModel,
    ipAdapterWeight,
    videoModel,
    durationSec,
  ]);

  const selectCheckpointAndSync = (airId: string) => {
    setModelAirId(airId);
    const cp = checkpoints.find((c) => c.air_id === airId);
    const inferred = inferProfileFromCheckpoint(airId, cp?.name, cp?.base_model);
    if (inferred) {
      const prof = MODEL_PROFILES.find((p) => p.id === inferred);
      if (prof) {
        const wasQwen = modelProfile === "qwen_image";
        setModelProfile(prof.id);
        setSteps(prof.steps);
        setCfgScale(prof.cfg);
        if (prof.id === "qwen_image") {
          setReferenceMode("img2img");
        } else if (wasQwen) {
          setReferenceMode("none");
        }
      }
    }
  };

  const selectProfileAndSync = (profileId: ModelProfileId) => {
    const prof = MODEL_PROFILES.find((p) => p.id === profileId);
    if (!prof) return;
    const wasQwen = modelProfile === "qwen_image";
    setModelProfile(prof.id);
    setSteps(prof.steps);
    setCfgScale(prof.cfg);
    if (prof.id === "qwen_image") {
      setReferenceMode("img2img");
    } else if (wasQwen) {
      setReferenceMode("none");
    }

    const curCp = checkpoints.find((c) => c.air_id === modelAirId);
    const curInferred = inferProfileFromCheckpoint(modelAirId, curCp?.name, curCp?.base_model);
    if (curInferred !== profileId) {
      const match =
        checkpoints.find(
          (c) =>
            c.is_favorite &&
            inferProfileFromCheckpoint(c.air_id, c.name, c.base_model) === profileId
        ) ??
        checkpoints.find(
          (c) => inferProfileFromCheckpoint(c.air_id, c.name, c.base_model) === profileId
        );
      if (match) {
        setModelAirId(match.air_id);
      }
    }
  };

  useEffect(() => {
    if (!modelAirId && defaultCheckpoint) {
      selectCheckpointAndSync(defaultCheckpoint);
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

  const handleSearchRunware = async (
    queryOverride?: string,
    catOverride?: "checkpoint" | "lora"
  ) => {
    const q = (queryOverride ?? runwareSearchQuery).trim();
    const cat = catOverride ?? runwareSearchCat;
    if (!q) return;
    setRunwareSearchOpen(true);
    setRunwareSearching(true);
    setError(null);
    try {
      const res = await api.searchRunwareModels(q, cat);
      setRunwareResults(res.results);
    } catch (err: any) {
      setError(err?.message ?? "搜索 Runware 模型失败");
    } finally {
      setRunwareSearching(false);
    }
  };

  const handleEnhance = async () => {
    if (!resolvedSwipeId || enhancing) return;
    setEnhancing(true);
    setError(null);
    try {
      const profile = MODEL_PROFILES.find((p) => p.id === modelProfile) ?? MODEL_PROFILES[0];
      const res = await api.enhanceVisualPrompt({
        swipe_id: resolvedSwipeId,
        target_style: profile.style,
        model_profile: profile.id,
      });
      setDraftPrompts(res.positive_prompt, res.negative_prompt);
      if (res.recommended_steps) setSteps(res.recommended_steps);
      if (res.recommended_cfg_scale) setCfgScale(res.recommended_cfg_scale);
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
      const hasRefImage =
        referenceSource === "media_asset"
          ? Boolean(referenceMediaId)
          : Boolean(sessionTree?.character?.avatar_url);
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
        reference_mode: hasRefImage ? referenceMode : "none",
        reference_source: referenceSource,
        reference_media_id: referenceSource === "media_asset" ? referenceMediaId : null,
        reference_strength: referenceStrength,
        ip_adapter_model: ipAdapterModel,
        ip_adapter_weight: ipAdapterWeight,
      });
    } catch (err: any) {
      setError(err?.message ?? "提交生图任务失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleEnhanceVideoPrompt = async () => {
    if (enhancingVideo) return;
    setEnhancingVideo(true);
    setError(null);
    try {
      const res = await api.enhanceVideoPrompt({
        source_media_id: activeSourceImage?.id ?? null,
        swipe_id: resolvedSwipeId,
        model: videoModel,
      });
      setMotionPrompt(res.motion_prompt);
      if (res.suggested_duration_sec === 5 || res.suggested_duration_sec === 8) {
        setDurationSec(res.suggested_duration_sec);
      }
    } catch (err: any) {
      setError(err?.message ?? "生成动态提示词失败");
    } finally {
      setEnhancingVideo(false);
    }
  };

  const handleSubmitVideo = async () => {
    if (!activeSourceImage || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      let finalMotion = motionPrompt.trim();
      let finalDuration = durationSec;
      // If user left motion prompt empty, automatically generate one matched to this source image & RP scene
      if (!finalMotion) {
        const enhanced = await api.enhanceVideoPrompt({
          source_media_id: activeSourceImage.id,
          swipe_id: resolvedSwipeId,
          model: videoModel,
        });
        finalMotion = enhanced.motion_prompt.trim();
        setMotionPrompt(finalMotion);
        if (enhanced.suggested_duration_sec === 5 || enhanced.suggested_duration_sec === 8) {
          finalDuration = enhanced.suggested_duration_sec;
          setDurationSec(finalDuration);
        }
      }
      await submitVideoJob({
        source_media_id: activeSourceImage.id,
        swipe_id: resolvedSwipeId,
        model: videoModel,
        motion_prompt: finalMotion,
        duration_sec: finalDuration,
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
      default_weight: presetType === "lora" ? presetWeight : 1.0,
      notes: presetNotes.trim() || undefined,
      is_favorite: true,
    });
    setPresetName("");
    setPresetAir("");
    setPresetNotes("");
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
          {/* Character Card Reference Image (Img2Img / IP-Adapter) */}
          <div className="warm-card rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[#1F1A17]">
                角色卡参考图（以图生图 / 外观锁定）
              </span>
              <span className="text-[10.5px] text-[#8E817A]">
                {sessionTree?.character?.avatar_url ? "已读取角色卡原图" : "当前角色无立绘"}
              </span>
            </div>

            <div className="flex items-start gap-2.5">
              <div className="h-16 w-12 shrink-0 overflow-hidden rounded-xl border border-[#E6DCD2] bg-[#F5EFE8]">
                {referenceSource === "media_asset" && referenceMediaId ? (
                  <img
                    src={
                      sessionImages.find((img) => img.id === referenceMediaId)?.thumbnail_url ??
                      sessionImages.find((img) => img.id === referenceMediaId)?.url ??
                      ""
                    }
                    alt="参考底图"
                    className="h-full w-full object-cover"
                  />
                ) : sessionTree?.character?.avatar_url ? (
                  <img
                    src={sessionTree.character.avatar_url}
                    alt={sessionTree.character.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[10px] text-[#A49892]">
                    无图
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: "none", label: "外貌锚点 (推荐)" },
                      { id: "img2img", label: "以图生图" },
                      { id: "ip_adapter", label: "IP-Adapter (SDXL)" },
                      { id: "both", label: "双开锁定" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setReferenceMode(m.id)}
                      className={cn(
                        "rounded-lg border px-2 py-1 text-[11px] font-medium transition",
                        referenceMode === m.id
                          ? "border-[var(--accent)]/55 bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "border-[#E6DCD2] bg-[#FAF8F5] text-[#6B5E57] hover:bg-white"
                      )}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {sessionImages.length > 0 && referenceMode !== "none" && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {sessionTree?.character?.avatar_url && (
                      <button
                        type="button"
                        onClick={() => {
                          setReferenceSource("character_avatar");
                          setReferenceMediaId(null);
                        }}
                        className={cn(
                          "shrink-0 rounded-full border px-2 py-0.5 text-[10px] transition",
                          referenceSource === "character_avatar"
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "border-[#E6DCD2] bg-white text-[#786B65]"
                        )}
                      >
                        角色卡原图
                      </button>
                    )}
                    {sessionImages.slice(-4).map((img, i) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => {
                          setReferenceSource("media_asset");
                          setReferenceMediaId(img.id);
                        }}
                        className={cn(
                          "shrink-0 rounded-full border px-2 py-0.5 text-[10px] transition",
                          referenceSource === "media_asset" && referenceMediaId === img.id
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "border-[#E6DCD2] bg-white text-[#786B65]"
                        )}
                      >
                        会话图#{i + 1}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {(referenceMode === "img2img" || referenceMode === "both") && (
              <div className="space-y-1 pt-0.5">
                <div className="flex items-center justify-between text-[11px] text-[#5F524C]">
                  <span>重绘幅度（Strength）</span>
                  <span className="font-mono font-medium text-[var(--accent)]">
                    {referenceStrength.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={0.95}
                  step={0.02}
                  value={referenceStrength}
                  onChange={(e) => setReferenceStrength(parseFloat(e.target.value))}
                  className="w-full accent-[var(--accent)]"
                />
                <p className="m-0 text-[10px] text-[#8E817A]">
                  数值越小越贴近原图构图；0.68~0.80 保留角色神韵并按剧情重画动作场景（全模型通用）。
                </p>
              </div>
            )}

            {(referenceMode === "ip_adapter" || referenceMode === "both") && (
              <div className="space-y-1.5 border-t border-[#EFE7DE] pt-2">
                <div className="flex items-center justify-between text-[11px] text-[#5F524C]">
                  <span>外观锁定强度（IP-Adapter）</span>
                  <span className="font-mono font-medium text-[var(--accent)]">
                    {ipAdapterWeight.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={0.85}
                  step={0.05}
                  value={ipAdapterWeight}
                  onChange={(e) => setIpAdapterWeight(parseFloat(e.target.value))}
                  className="w-full accent-[var(--accent)]"
                />
                <p className="m-0 text-[10px] text-[#A85D2E]">
                  注意：IP-Adapter 基于原生 SDXL 训练，在 Illustrious 模型上权重 &gt;0.4 易出现条纹炸图；Illustrious 优先用「外貌锚点 (推荐)」或「以图生图」。
                </p>
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-[#8E817A]">IP 引擎（适配 SDXL/Illustrious）</span>
                  <select
                    value={ipAdapterModel}
                    onChange={(e) => setIpAdapterModel(e.target.value)}
                    className="rounded-lg border border-[#E5DBD0] bg-[#FAF8F5] px-2 py-0.5 text-[10.5px] text-[#4F433D]"
                  >
                    <option value="runware:55@2">SDXL Plus（发色画风全锁）</option>
                    <option value="runware:55@3">SDXL Plus Face（侧重锁脸）</option>
                    <option value="runware:55@1">SDXL 标准参考</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Civitai Checkpoint Selection */}
          <div className="warm-card rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[#1F1A17]">Civitai 大模型（Checkpoint AIR）</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!runwareSearchOpen) {
                      handleSearchRunware();
                    } else {
                      setRunwareSearchOpen(false);
                    }
                  }}
                  className="inline-flex items-center gap-0.5 text-[11px] text-[#5F524C] hover:text-[var(--accent)]"
                >
                  <Search className="h-3 w-3" />
                  搜可用模型
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddPreset((v) => !v)}
                  className="inline-flex items-center gap-0.5 text-[11px] text-[var(--accent)] hover:underline"
                >
                  <Plus className="h-3 w-3" />
                  管理预设
                </button>
              </div>
            </div>

            {(() => {
              const activePreset = checkpoints.find((c) => c.air_id === modelAirId);
              return (
                <div className="relative space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFavMenuOpen((v) => !v)}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-2 text-left text-xs text-[#1F1A17] transition hover:border-[var(--accent)]/60 focus:border-[var(--accent)] focus:outline-none"
                    >
                      <span className="truncate">
                        {activePreset ? activePreset.name : "自定义 Civitai / Runware AIR ID..."}
                      </span>
                      <ChevronDown
                        className={cn(
                          "h-3.5 w-3.5 shrink-0 text-[#8E817A] transition",
                          favMenuOpen && "rotate-180"
                        )}
                      />
                    </button>

                    <button
                      type="button"
                      title="添加模型到收藏夹"
                      onClick={() => {
                        setPresetType("checkpoint");
                        if (!activePreset && modelAirId.trim()) {
                          setPresetAir(modelAirId.trim());
                        }
                        setFavMenuOpen(false);
                        setShowAddPreset(true);
                      }}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] text-[#5F524C] transition hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      title={activePreset ? `从收藏夹删除「${activePreset.name}」` : "当前为自定义 ID，无需删除"}
                      disabled={!activePreset}
                      onClick={async () => {
                        if (!activePreset) return;
                        const remaining = checkpoints.filter((c) => c.id !== activePreset.id);
                        await deleteCivitaiResource(activePreset.id);
                        if (remaining.length > 0) {
                          setModelAirId(remaining[0].air_id);
                        }
                      }}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] text-[#8E817A] transition hover:border-[#E5B8C0] hover:bg-[#FCECEE] hover:text-[#B04558] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {favMenuOpen && (
                    <div className="z-20 max-h-64 overflow-y-auto rounded-xl border border-[#E5DBD0] bg-white p-1.5 shadow-lg space-y-1">
                      {checkpoints.map((cp) => {
                        const isSelected = cp.air_id === modelAirId;
                        return (
                          <div
                            key={cp.id}
                            className={cn(
                              "flex items-start justify-between gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] transition",
                              isSelected
                                ? "bg-[var(--accent-soft)] text-[#1F1A17]"
                                : "hover:bg-[#FAF6F1] text-[#3F3530]"
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                selectCheckpointAndSync(cp.air_id);
                                setFavMenuOpen(false);
                              }}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="truncate font-medium">{cp.name}</div>
                              <div className="truncate font-mono text-[10px] text-[#8E817A]">
                                {cp.air_id}
                              </div>
                              {cp.notes && (
                                <div className="mt-0.5 line-clamp-1 text-[10px] text-[#786B65]">
                                  {cp.notes}
                                </div>
                              )}
                            </button>
                            <button
                              type="button"
                              title={`删除「${cp.name}」`}
                              onClick={async (e) => {
                                e.stopPropagation();
                                const remaining = checkpoints.filter((c) => c.id !== cp.id);
                                await deleteCivitaiResource(cp.id);
                                if (isSelected && remaining.length > 0) {
                                  setModelAirId(remaining[0].air_id);
                                }
                              }}
                              className="shrink-0 rounded-md p-1 text-[#A49892] hover:bg-[#FCECEE] hover:text-[#B04558]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => {
                          setPresetType("checkpoint");
                          setFavMenuOpen(false);
                          setShowAddPreset(true);
                        }}
                        className="flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-[#E0D4C8] py-1.5 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]/50"
                      >
                        <Plus className="h-3 w-3" />
                        添加模型到收藏夹
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            <input
              value={modelAirId}
              onChange={(e) => setModelAirId(e.target.value)}
              placeholder="例如: civitai:818750@915538 或 runware:100@1"
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-1.5 font-mono text-[11px] text-[#4F433D] focus:border-[var(--accent)] focus:outline-none"
            />

            {(() => {
              const activePreset = checkpoints.find((c) => c.air_id === modelAirId);
              if (!activePreset) return null;
              const isEditing = editingNoteId === activePreset.id;
              return (
                <div className="rounded-xl border border-[#EFE6DD] bg-[#FAF6F1] px-2.5 py-2 text-[11px] leading-relaxed text-[#6B5E57]">
                  {isEditing ? (
                    <div className="space-y-1.5">
                      <textarea
                        autoFocus
                        rows={2}
                        value={editingNoteDraft}
                        onChange={(e) => setEditingNoteDraft(e.target.value)}
                        placeholder="写下这个模型的适用画风、推荐参数或使用心得..."
                        className="w-full rounded-lg border border-[#E5DBD0] bg-white px-2 py-1 text-[11px] text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingNoteId(null)}
                          className="rounded-full px-2 py-0.5 text-[10.5px] text-[#786B65] hover:bg-white"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await updateCivitaiResource(activePreset.id, {
                              notes: editingNoteDraft.trim(),
                            });
                            setEditingNoteId(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[10.5px] font-medium text-white"
                        >
                          <Check className="h-3 w-3" />
                          保存备注
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <span className={activePreset.notes ? "text-[#5F524C]" : "text-[#A49892]"}>
                        {activePreset.notes || "暂无备注，点击右侧图标可添加模型使用说明"}
                      </span>
                      <button
                        type="button"
                        title="编辑此模型的备注"
                        onClick={() => {
                          setEditingNoteId(activePreset.id);
                          setEditingNoteDraft(activePreset.notes || "");
                        }}
                        className="shrink-0 rounded-md p-1 text-[#8E817A] hover:bg-white hover:text-[var(--accent)]"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            {runwareSearchOpen && (
              <div className="space-y-2 rounded-xl border border-[#EAE0D6] bg-[#FAF6F1] p-2.5">
                <div className="flex items-center gap-1.5">
                  <div className="flex rounded-lg bg-white p-0.5 text-[10.5px] border border-[#E5DBD0]">
                    {(["checkpoint", "lora"] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          setRunwareSearchCat(cat);
                          handleSearchRunware(runwareSearchQuery, cat);
                        }}
                        className={cn(
                          "rounded-md px-2 py-0.5 transition",
                          runwareSearchCat === cat
                            ? "bg-[var(--accent)] text-white"
                            : "text-[#786B65]"
                        )}
                      >
                        {cat === "checkpoint" ? "大模型" : "LoRA"}
                      </button>
                    ))}
                  </div>
                  <input
                    value={runwareSearchQuery}
                    onChange={(e) => setRunwareSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleSearchRunware();
                      }
                    }}
                    placeholder="搜 Illustrious / Pony / Anime / FLUX..."
                    className="min-w-0 flex-1 rounded-lg border border-[#E5DBD0] bg-white px-2.5 py-1 text-[11px]"
                  />
                  <button
                    type="button"
                    disabled={runwareSearching}
                    onClick={() => handleSearchRunware()}
                    className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50"
                  >
                    {runwareSearching ? <Loader2 className="h-3 w-3 animate-spin" /> : "搜"}
                  </button>
                </div>
                <div className="max-h-40 space-y-1 overflow-y-auto pr-0.5">
                  {runwareResults.map((item) => (
                    <div
                      key={item.air_id}
                      className="flex items-center justify-between gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[11px] border border-[#EFE6DD]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (runwareSearchCat === "lora") {
                            handleAddLoraPreset(
                              item.air_id,
                              item.name.slice(0, 24),
                              Math.min(1.2, item.default_weight || 0.8),
                              item.trigger_words
                            );
                          } else {
                            setModelAirId(item.air_id);
                          }
                        }}
                        className="min-w-0 flex-1 text-left hover:text-[var(--accent)]"
                      >
                        <div className="truncate font-medium text-[#1F1A17]">{item.name}</div>
                        <div className="truncate font-mono text-[10px] text-[#8E817A]">
                          {item.air_id} {item.architecture ? `· ${item.architecture}` : ""}
                        </div>
                      </button>
                      <button
                        type="button"
                        title="收藏到预设列表"
                        onClick={() =>
                          createCivitaiResource({
                            resource_type: runwareSearchCat,
                            air_id: item.air_id,
                            name: item.name.slice(0, 48),
                            base_model: item.architecture || "SDXL",
                            default_weight:
                              runwareSearchCat === "lora"
                                ? Math.min(1.2, item.default_weight || 0.8)
                                : 1.0,
                            trigger_words: item.trigger_words,
                          })
                        }
                        className="shrink-0 rounded-full border border-[#E5DBD0] px-2 py-0.5 text-[10px] text-[#5F524C] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        +收藏
                      </button>
                    </div>
                  ))}
                  {!runwareSearching && runwareResults.length === 0 && (
                    <p className="py-1.5 text-center text-[11px] text-[#8A7D76]">
                      输入关键词搜索 Runware 实时可用 AIR ID
                    </p>
                  )}
                </div>
              </div>
            )}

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
                  placeholder="Civitai / Runware AIR（如：civitai:12345@67890）"
                  className="w-full rounded-lg border border-[#E5DBD0] bg-white px-2.5 py-1 font-mono text-[11px]"
                />
                <input
                  value={presetNotes}
                  onChange={(e) => setPresetNotes(e.target.value)}
                  placeholder="备注（用途 / 适用场景，选填）"
                  className="w-full rounded-lg border border-[#E5DBD0] bg-white px-2.5 py-1 text-[11px]"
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

                {checkpoints.length > 0 && (
                  <div className="space-y-1.5 border-t border-[#EAE0D6] pt-2">
                    <div className="text-[10.5px] font-medium text-[#786B65]">
                      已保存的大模型预设（点击切换）
                    </div>
                    <div className="max-h-52 space-y-1.5 overflow-y-auto pr-0.5">
                      {checkpoints.map((cp) => (
                        <div
                          key={cp.id}
                          className={cn(
                            "flex items-start justify-between gap-1.5 rounded-lg border bg-white px-2.5 py-1.5 text-[11px]",
                            cp.air_id === modelAirId
                              ? "border-[var(--accent)]/60 bg-[var(--accent-soft)]/30"
                              : "border-[#EFE6DD]"
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => selectCheckpointAndSync(cp.air_id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate font-medium text-[#1F1A17]">{cp.name}</div>
                            <div className="truncate font-mono text-[10px] text-[#8E817A]">
                              {cp.air_id}
                            </div>
                            {cp.notes && (
                              <div className="mt-0.5 text-[10.5px] leading-snug text-[#6B5E57]">
                                {cp.notes}
                              </div>
                            )}
                          </button>
                          <button
                            type="button"
                            title="删除预设"
                            onClick={() => deleteCivitaiResource(cp.id)}
                            className="shrink-0 p-0.5 text-[#B5A9A2] hover:text-[#B04558]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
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

            <div className="grid grid-cols-4 gap-1.5">
              {MODEL_PROFILES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  title={p.note}
                  onClick={() => selectProfileAndSync(p.id)}
                  className={cn(
                    "rounded-xl border py-1.5 text-[11px] transition",
                    modelProfile === p.id
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                      : "border-[#E6DCD2] bg-[#FAF8F5] text-[#6B5E57] hover:bg-white"
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <p className="text-[10.5px] leading-snug text-[#8A7D76]">
              {MODEL_PROFILES.find((p) => p.id === modelProfile)?.note} · 切换后请重新点「AI 润色」
            </p>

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
                      min={0}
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

          {/* Model Toggle: wan-22-spicy / ltx-2.3-spicy + custom NanoGPT video slug */}
          <div className="space-y-1.5">
            <span className="text-[11px] text-[#6B5E57]">视频生成模型（走代理 · 支持自定义 NanoGPT 模型名）</span>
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
            <input
              value={videoModel}
              onChange={(e) => setVideoModel(e.target.value)}
              placeholder="可自定义其他 NanoGPT 视频模型 slug（如 wan-22-spicy）"
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-1.5 font-mono text-[11px] text-[#4F433D] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          {/* Motion Prompt */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#6B5E57]">动态与镜头提示词（Motion Prompt）</span>
              <button
                type="button"
                onClick={handleEnhanceVideoPrompt}
                disabled={enhancingVideo || (!activeSourceImage && !resolvedSwipeId)}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white disabled:opacity-50"
                title="结合当前剧情动作与源图内容，由无审查模型自动撰写英文动态运镜词"
              >
                {enhancingVideo ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Wand2 className="h-3 w-3" />
                )}
                AI 生成动态词
              </button>
            </div>
            <textarea
              rows={3}
              value={motionPrompt}
              onChange={(e) => setMotionPrompt(e.target.value)}
              placeholder="留空直接提交时会自动结合源图与剧情生成专属动态词；也可点右上角「AI 生成动态词」先预览或手写..."
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 leading-relaxed text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex flex-wrap gap-1">
              {["微醺呼吸推镜", "亲密慢节奏律动", "暖光缓慢推镜", "含笑低眸回眸"].map((label, idx) => (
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
              {[5, 8, 10].map((d) => (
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
                  {d} 秒
                </button>
              ))}
              <span className="ml-auto text-[10.5px] text-[#8E817A]">自动匹配源图比例</span>
            </div>
          </div>

          {(() => {
            const activeVideoJobs = recentJobs.filter(
              (j) =>
                j.job_type === "video_gen" &&
                !["completed", "failed", "cancelled"].includes(j.status)
            );
            const isRenderingThis = activeVideoJobs.some(
              (j) => j.source_media_id === activeSourceImage?.id
            );
            return (
              <div className="space-y-2">
                {activeVideoJobs.map((vj) => (
                  <div
                    key={vj.id}
                    className="rounded-xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/50 px-3 py-2 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-[var(--accent)]">
                        🎬 {vj.status_message || "正在渲染视频..."} ({Math.max(8, vj.progress_pct)}%)
                      </span>
                      <button
                        type="button"
                        onClick={() => cancelJob(vj.id)}
                        className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] text-[#786B65] hover:text-[#B04558]"
                      >
                        取消
                      </button>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/80">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(8, vj.progress_pct)}%`,
                          backgroundColor: "var(--accent)",
                        }}
                      />
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={handleSubmitVideo}
                  disabled={submitting || !activeSourceImage || isRenderingThis}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] py-2.5 text-xs font-medium text-white shadow-xs transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {submitting || isRenderingThis ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Film className="h-4 w-4" />
                  )}
                  {isRenderingThis
                    ? `${videoModel} 正在后台渲染中...`
                    : submitting
                      ? "正在提交任务..."
                      : `提交 ${videoModel} 异步渲染`}
                </button>
              </div>
            );
          })()}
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
