import { useRef, useState, type FormEvent } from "react";
import { Cpu, Flame, Plus, Power, Trash2, Upload, Volume2 } from "lucide-react";

import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useMediaStore } from "@/stores/useMediaStore";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export function VoiceGpuPanel() {
  const { systemStatus, sessionTree, refreshSystemStatus, updateCharacter } = useWorkspaceStore();
  const {
    voiceProfiles,
    createVoiceProfile,
    updateVoiceProfile,
    uploadVoiceRefAudio,
    deleteVoiceProfile,
  } = useMediaStore();

  const [switching, setSwitching] = useState(false);
  const [warmingUp, setWarmingUp] = useState(false);
  const [unloading, setUnloading] = useState(false);
  const [gpuError, setGpuError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState("");
  const [newEdgeVoice, setNewEdgeVoice] = useState("zh-CN-XiaoyiNeural");
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const activeEngine = systemStatus?.tts_engine ?? "indextts";
  const edgeVoices = systemStatus?.edge_voices ?? [
    { id: "zh-CN-XiaoyiNeural", label: "晓伊 · 温柔细腻女声" },
    { id: "zh-CN-XiaoxiaoNeural", label: "晓晓 · 自然清亮女声" },
  ];
  const emotionPresets = systemStatus?.emotion_presets ?? [
    { id: "auto", label: "跟随 <status> 情绪自动演技", alpha: 0.68 },
    { id: "shy", label: "害羞 / 微醺试探", alpha: 0.68 },
    { id: "gentle", label: "温柔 / 依恋纵容", alpha: 0.65 },
  ];
  const character = sessionTree?.character;

  const vramUsed = systemStatus?.vram_used_mb;
  const vramTotal = systemStatus?.vram_total_mb ?? 6144;
  const vramPct =
    typeof vramUsed === "number" && vramTotal > 0
      ? Math.min(100, Math.round((vramUsed / vramTotal) * 100))
      : 0;

  const handleSwitchEngine = async (engine: "indextts" | "edge") => {
    if (switching || engine === activeEngine) return;
    setSwitching(true);
    try {
      await api.switchTTSEngine(engine);
      await refreshSystemStatus();
    } finally {
      setSwitching(false);
    }
  };

  const handleWarmupGpu = async () => {
    setWarmingUp(true);
    setGpuError(null);
    try {
      await api.warmupGpuWorker();
      await refreshSystemStatus();
    } catch (err: any) {
      setGpuError(err?.message ?? "IndexTTS 预热失败");
    } finally {
      setWarmingUp(false);
    }
  };

  const handleUnloadGpu = async () => {
    setUnloading(true);
    setGpuError(null);
    try {
      await api.unloadGpuWorker();
      await refreshSystemStatus();
    } finally {
      setUnloading(false);
    }
  };

  const handleCreateProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    await createVoiceProfile({
      name: newName.trim(),
      edge_voice_id: newEdgeVoice,
    });
    setNewName("");
    setShowAdd(false);
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Dual-Engine Router Switch */}
      <div className="warm-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#1F1A17]">
            <Volume2 className="h-3.5 w-3.5 text-[var(--accent)]" />
            双引擎语音路由（均强制直连）
          </span>
          <span className="text-[10px] text-[#8E817A]">仅朗读纯台词</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={switching}
            onClick={() => handleSwitchEngine("indextts")}
            className={cn(
              "rounded-2xl border p-3 text-left transition",
              activeEngine === "indextts"
                ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                : "border-[#E6DCD2] bg-[#FAF8F5] hover:bg-white"
            )}
          >
            <div className="font-medium text-[#1F1A17]">IndexTTS-2.5</div>
            <div className="mt-0.5 text-[10.5px] text-[#786B65]">
              本地 BF16 独立子进程 · 情感克隆
            </div>
          </button>

          <button
            type="button"
            disabled={switching}
            onClick={() => handleSwitchEngine("edge")}
            className={cn(
              "rounded-2xl border p-3 text-left transition",
              activeEngine === "edge"
                ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                : "border-[#E6DCD2] bg-[#FAF8F5] hover:bg-white"
            )}
          >
            <div className="font-medium text-[#1F1A17]">Edge-TTS</div>
            <div className="mt-0.5 text-[10.5px] text-[#786B65]">
              微软直连零显存 · 秒级响应
            </div>
          </button>
        </div>

        <p className="m-0 text-[11px] leading-relaxed text-[#8E817A]">
          启用 IndexTTS-2.5 时，若宿主机尚未配置目录、未上传参考音频或显存异常，系统会自动无缝降级至直连 Edge-TTS，不中断对话氛围。
        </p>
      </div>

      {/* RTX 3060 6GB VRAM Monitor & One-Click Unload */}
      <div className="warm-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#1F1A17]">
            <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
            本地显存调度（6GB 护航）
          </span>
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[10.5px]",
              systemStatus?.indextts_loaded
                ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                : "bg-[#EFE8E0] text-[#786B65]"
            )}
          >
            {systemStatus?.indextts_loaded ? "子进程已驻留" : "未加载 · 0 占位"}
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#6B5E57]">
            <span className="truncate">{systemStatus?.gpu_name ?? "NVIDIA GPU (未检测到 nvidia-smi)"}</span>
            <span className="tabular-nums font-medium">
              {typeof vramUsed === "number"
                ? `${(vramUsed / 1024).toFixed(2)} / ${(vramTotal / 1024).toFixed(1)} GB`
                : "—"}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-[#ECE3D9]">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${vramPct}%`,
                background:
                  "linear-gradient(90deg, var(--accent) 0%, var(--accent-grad-end) 100%)",
              }}
            />
          </div>
        </div>

        <p className="m-0 text-[10.5px] leading-relaxed text-[#8E817A]">
          已针对 6GB 显存固化：离线无探测、BF16、禁用 QwenEmotion（省 1.2GB）、25–35 字硬切短句防 BigVGAN OOM，并按句 SSE 流式推送（首句 3–4 秒出声）。
        </p>

        {gpuError && (
          <div className="rounded-xl border border-[#F0C8D0] bg-[#FDF2F4] px-2.5 py-1.5 text-[11px] text-[#A3364B]">
            {gpuError}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleWarmupGpu}
            disabled={warmingUp || unloading}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] py-2 font-medium text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <Flame className="h-3.5 w-3.5" />
            {warmingUp
              ? "预热加载中..."
              : systemStatus?.indextts_warmed_up
                ? "已预热就绪"
                : "常驻预热加载"}
          </button>

          <button
            type="button"
            onClick={handleUnloadGpu}
            disabled={unloading || warmingUp}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] py-2 font-medium text-[#5F524C] transition hover:border-[var(--accent)]/45 hover:text-[var(--accent)] disabled:opacity-50"
          >
            <Power className="h-3.5 w-3.5" />
            {unloading ? "释放中..." : "100% 释放显存"}
          </button>
        </div>
      </div>

      {/* Character Default Voice Binding & Voice Profiles */}
      <div className="warm-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="font-medium text-[#1F1A17]">音色档案与参考音频 (.wav)</span>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] text-[var(--accent)] hover:underline"
          >
            <Plus className="h-3 w-3" />
            新建音色
          </button>
        </div>

        {character && voiceProfiles.length > 0 && (
          <div className="rounded-xl bg-[#FAF6F1] p-2.5">
            <label className="mb-1 block text-[11px] text-[#786B65]">
              当前角色「{character.name}」默认绑定音色
            </label>
            <select
              value={character.default_voice_profile_id ?? ""}
              onChange={(e) =>
                updateCharacter(character.id, {
                  default_voice_profile_id: e.target.value || null,
                })
              }
              className="w-full rounded-lg border border-[#E5DBD0] bg-white px-2.5 py-1.5 text-xs text-[#1F1A17]"
            >
              <option value="">跟随系统默认音色</option>
              {voiceProfiles.map((vp) => (
                <option key={vp.id} value={vp.id}>
                  {vp.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {showAdd && (
          <form onSubmit={handleCreateProfile} className="space-y-2 rounded-xl bg-[#FAF6F1] p-3">
            <input
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="音色名称（如：林清晏微醺声线）"
              className="w-full rounded-lg border border-[#E5DBD0] bg-white px-2.5 py-1.5 text-xs"
            />
            <select
              value={newEdgeVoice}
              onChange={(e) => setNewEdgeVoice(e.target.value)}
              className="w-full rounded-lg border border-[#E5DBD0] bg-white px-2.5 py-1.5 text-xs"
            >
              {edgeVoices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-full px-3 py-1 text-[11px] text-[#786B65]"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-full bg-[var(--accent)] px-3.5 py-1 text-[11px] font-medium text-white"
              >
                保存
              </button>
            </div>
          </form>
        )}

        <div className="space-y-2.5">
          {voiceProfiles.map((vp) => (
            <div
              key={vp.id}
              className="rounded-2xl border border-[#EFE7DE] bg-[#FAF8F5] p-3 space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#1F1A17]">{vp.name}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => fileInputRefs.current[vp.id]?.click()}
                    className="inline-flex items-center gap-1 rounded-full border border-[#E5DBD0] bg-white px-2.5 py-0.5 text-[10.5px] text-[#5F524C] hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
                  >
                    <Upload className="h-3 w-3" />
                    {vp.indextts_ref_audio_url ? "更换参考音" : "上传参考 .wav"}
                  </button>
                  <input
                    ref={(el) => {
                      fileInputRefs.current[vp.id] = el;
                    }}
                    type="file"
                    accept=".wav,.mp3,.flac,audio/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) uploadVoiceRefAudio(vp.id, f);
                    }}
                  />
                  {voiceProfiles.length > 1 && (
                    <button
                      type="button"
                      onClick={() => deleteVoiceProfile(vp.id)}
                      className="rounded-full p-1 text-[#A49892] hover:bg-[#FCECEE] hover:text-[#B04558]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <select
                value={vp.edge_voice_id}
                onChange={(e) => updateVoiceProfile(vp.id, { edge_voice_id: e.target.value })}
                className="w-full rounded-lg border border-[#E6DCD2] bg-white px-2.5 py-1 text-[11px] text-[#5F524C]"
              >
                {edgeVoices.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    Edge 备用音色: {ev.label}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={String(vp.indextts_params?.emo_preset ?? "auto")}
                  onChange={(e) =>
                    updateVoiceProfile(vp.id, {
                      indextts_params: {
                        ...vp.indextts_params,
                        emo_preset: e.target.value,
                      },
                    })
                  }
                  className="rounded-lg border border-[#E6DCD2] bg-white px-2 py-1 text-[11px] text-[#5F524C]"
                  title="零显存 8 维情绪向量预设"
                >
                  {emotionPresets.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      情绪: {ep.label}
                    </option>
                  ))}
                </select>
                <div className="flex items-center justify-between gap-1.5 rounded-lg border border-[#E6DCD2] bg-white px-2 py-1 text-[10.5px] text-[#6B5E57]">
                  <span>强度 {Number(vp.indextts_params?.emo_alpha ?? 0.68).toFixed(2)}</span>
                  <input
                    type="range"
                    min={0.3}
                    max={0.95}
                    step={0.05}
                    value={Number(vp.indextts_params?.emo_alpha ?? 0.68)}
                    onChange={(e) =>
                      updateVoiceProfile(vp.id, {
                        indextts_params: {
                          ...vp.indextts_params,
                          emo_alpha: parseFloat(e.target.value),
                        },
                      })
                    }
                    className="w-16 accent-[var(--accent)]"
                  />
                </div>
              </div>

              {vp.indextts_ref_audio_url && (
                <audio
                  controls
                  src={vp.indextts_ref_audio_url}
                  className="h-8 w-full"
                />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
