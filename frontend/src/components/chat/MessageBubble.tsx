import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  GitBranch,
  Loader2,
  Maximize2,
  Palette,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

import { TavernRichText } from "@/components/chat/TavernRichText";
import { cn, formatPercent, formatTimeShort, formatUsd } from "@/lib/utils";
import { useAudioStore } from "@/stores/useAudioStore";
import { useMediaStore } from "@/stores/useMediaStore";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { Character, MediaAsset, MediaJob, MessageNode, MessageSwipe, Persona } from "@/types";

interface MessageBubbleProps {
  node: MessageNode;
  character: Character;
  persona: Persona | null;
  isStreamingTarget: boolean;
  streamRawBuffer: string;
  streamReasoningBuffer: string;
}

function LoopingVideoCard({
  asset,
  onFullscreen,
}: {
  asset: MediaAsset;
  onFullscreen: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);

  // Viewport-aware auto pause/play so scrolling long sessions stays smooth & cool
  useEffect(() => {
    const el = videoRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            el.play().catch(() => {});
          } else {
            el.pause();
          }
        }
      },
      { threshold: 0.25 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !muted;
    setMuted(!muted);
  };

  return (
    <div className="group/media relative overflow-hidden rounded-[18px] bg-[#EFE9E1]">
      <video
        ref={videoRef}
        src={asset.url}
        poster={asset.thumbnail_url ?? undefined}
        autoPlay
        loop
        muted={muted}
        playsInline
        className="privacy-media block w-full max-h-[580px] object-cover"
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between bg-gradient-to-t from-black/40 via-transparent to-transparent p-3 opacity-90 transition-opacity sm:opacity-0 sm:group-hover/media:opacity-100">
        <span className="rounded-full bg-black/45 px-2.5 py-1 text-[11px] text-white/95 backdrop-blur-md">
          🎬 {asset.model_name ?? "Spicy Video"}
        </span>
        <div className="pointer-events-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleMute}
            title={muted ? "开启声音" : "静音"}
            className="rounded-full bg-white/88 p-1.5 text-[#1F1A17] shadow-xs backdrop-blur-md transition hover:bg-white"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onFullscreen}
            title="一键全屏"
            className="rounded-full bg-white/88 p-1.5 text-[#1F1A17] shadow-xs backdrop-blur-md transition hover:bg-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

function ImmersiveMediaGrid({
  assets,
  swipeId,
}: {
  assets: MediaAsset[];
  swipeId: string;
}) {
  const { openVideoFromImage, setLightboxAsset } = useMediaStore();
  const { setRightOpen } = useWorkspaceStore();

  const visualAssets = assets.filter(
    (a) => a.media_type === "image" || a.media_type === "video"
  );
  if (visualAssets.length === 0) return null;

  return (
    <div
      className={cn(
        "mt-4 grid gap-3",
        visualAssets.length === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"
      )}
    >
      {visualAssets.map((asset) =>
        asset.media_type === "video" ? (
          <LoopingVideoCard
            key={asset.id}
            asset={asset}
            onFullscreen={() => setLightboxAsset(asset)}
          />
        ) : (
          <div
            key={asset.id}
            className="group/media relative overflow-hidden rounded-[18px] bg-[#EFE9E1]"
          >
            <img
              src={asset.url}
              alt={asset.prompt ?? "场景画幅"}
              loading="lazy"
              onClick={() => setLightboxAsset(asset)}
              className="privacy-media block w-full max-h-[600px] cursor-zoom-in object-cover"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between bg-gradient-to-t from-black/40 via-transparent to-transparent p-3 opacity-95 transition-opacity sm:opacity-0 sm:group-hover/media:opacity-100">
              <span className="max-w-[55%] truncate rounded-full bg-black/45 px-2.5 py-1 text-[11px] text-white/95 backdrop-blur-md">
                {asset.model_name ?? asset.provider}
              </span>
              <div className="pointer-events-auto flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openVideoFromImage(asset, swipeId);
                    setRightOpen(true, "studio");
                  }}
                  title="以此图提交 NanoGPT Spicy 图生视频"
                  className="inline-flex items-center gap-1 rounded-full bg-white/92 px-3 py-1 text-[11px] font-medium text-[#1F1A17] shadow-sm backdrop-blur-md transition hover:bg-white hover:text-[var(--accent)]"
                >
                  <Film className="h-3 w-3 text-[var(--accent)]" />
                  转视频
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightboxAsset(asset);
                  }}
                  title="全屏灯箱"
                  className="rounded-full bg-white/88 p-1.5 text-[#1F1A17] backdrop-blur-md transition hover:bg-white"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )
      )}
    </div>
  );
}

function JobShimmerCard({ job }: { job: MediaJob }) {
  const { cancelJob, retryJob } = useMediaStore();
  const isFailed = job.status === "failed";

  return (
    <div className="mt-4 overflow-hidden rounded-[18px] border border-[#EAE0D6] bg-gradient-to-br from-[#F9F4EE] via-[#F5ECE6] to-[#F2E6E2] p-4">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-medium text-[#4F433D]">
          {isFailed ? (
            <span className="h-2 w-2 rounded-full bg-[#B83B52]" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
          )}
          <span>
            {job.job_type === "video_gen" ? "🎬 Spicy 视频渲染" : "🎨 Runware 场景绘制"}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[11px]">
          {!isFailed && (
            <span className="tabular-nums text-[var(--accent)]">{job.progress_pct}%</span>
          )}
          {isFailed ? (
            <button
              type="button"
              onClick={() => retryJob(job.id)}
              className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[var(--accent)] border border-[#E5DBD0]"
            >
              <RefreshCw className="h-3 w-3" />
              重试
            </button>
          ) : (
            <button
              type="button"
              onClick={() => cancelJob(job.id)}
              className="rounded-full px-2 py-0.5 text-[#8A7D76] hover:bg-white/60 hover:text-[#1F1A17]"
            >
              取消
            </button>
          )}
        </div>
      </div>

      <p className="mt-1.5 m-0 text-[11.5px] text-[#786B65]">
        {isFailed ? job.error_message || "任务失败" : job.status_message}
      </p>

      {!isFailed && (
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/75">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${Math.max(10, job.progress_pct)}%`,
              background:
                "linear-gradient(90deg, var(--accent) 0%, var(--accent-grad-end) 100%)",
            }}
          />
        </div>
      )}
    </div>
  );
}

function InlineAudioBar({ swipeId }: { swipeId: string }) {
  const {
    activeSwipeId,
    isLoading,
    isPlaying,
    isStreamingChunks,
    chunkIndex,
    chunkTotal,
    currentTime,
    duration,
    engineUsed,
    emotionUsed,
    error,
    notice,
    togglePlayPause,
    seek,
    stop,
  } = useAudioStore();

  if (activeSwipeId !== swipeId) return null;
  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="mt-3.5 rounded-2xl border border-[#ECE1D8] bg-[#FAF6F1] px-3.5 py-2.5 text-xs">
      {error ? (
        <div className="flex items-center justify-between text-[#B03C52]">
          <span>{error}</span>
          <button type="button" onClick={stop} className="p-0.5">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={isLoading}
              onClick={togglePlayPause}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-2xs transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {isLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />
              )}
            </button>

            <div className="min-w-0 flex-1">
              <div
                onClick={(e) => {
                  if (!duration) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = (e.clientX - rect.left) / rect.width;
                  seek(ratio * duration);
                }}
                className="h-1.5 w-full cursor-pointer overflow-hidden rounded-full bg-[#E8DDD4]"
              >
                <div
                  className="h-full rounded-full transition-all duration-150"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: "var(--accent)",
                  }}
                />
              </div>
            </div>

            {isStreamingChunks && chunkTotal > 1 && (
              <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                流式 {chunkIndex + 1}/{chunkTotal} 句
              </span>
            )}

            {emotionUsed && engineUsed === "indextts" && (
              <span className="hidden shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] text-[#786B65] border border-[#EAE0D6] sm:inline">
                情绪:{emotionUsed}
              </span>
            )}

            <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] text-[#786B65] border border-[#EAE0D6]">
              {isLoading
                ? "首句合成中..."
                : engineUsed === "audiocpp"
                  ? "audio.cpp"
                  : engineUsed === "indextts"
                    ? "IndexTTS-2.5"
                    : "Edge-TTS"}
            </span>
          </div>
          {notice && <p className="m-0 text-[10.5px] text-[#8E817A]">{notice}</p>}
        </div>
      )}
    </div>
  );
}

export function MessageBubble({
  node,
  character,
  persona,
  isStreamingTarget,
  streamRawBuffer,
  streamReasoningBuffer,
}: MessageBubbleProps) {
  const {
    streaming,
    switchSwipe,
    regenerateMessage,
    editSwipe,
    forkBranch,
    deleteMessage,
    setRightOpen,
  } = useWorkspaceStore();

  const { speakSwipe, activeSwipeId, isPlaying, isLoading: audioLoading } = useAudioStore();
  const { jobsById, openIllustrateForSwipe } = useMediaStore();

  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [forking, setForking] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [showMetrics, setShowMetrics] = useState(false);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);

  const swipes = node.swipes;
  const activeIdx = Math.max(
    0,
    swipes.findIndex((s) => s.id === node.active_swipe_id)
  );
  const activeSwipe: MessageSwipe | undefined = swipes[activeIdx] ?? swipes[0];
  const isAssistant = node.role === "assistant";

  const swipeJobs = activeSwipe
    ? Object.values(jobsById).filter(
        (j) =>
          j.swipe_id === activeSwipe.id &&
          j.status !== "completed" &&
          j.status !== "cancelled"
      )
    : [];

  const displayRaw = isStreamingTarget
    ? streamRawBuffer
    : activeSwipe?.raw_content ?? "";
  const displayThink = isStreamingTarget
    ? streamReasoningBuffer
    : activeSwipe?.think_content ?? null;

  const isSpeakingThis = activeSwipe && activeSwipeId === activeSwipe.id;

  const handleStartEdit = () => {
    setEditDraft(activeSwipe?.raw_content ?? "");
    setEditing(true);
    setShowMetrics(false);
  };

  const handleSaveEdit = async () => {
    if (!activeSwipe || !editDraft.trim()) return;
    await editSwipe(activeSwipe.id, editDraft);
    setEditing(false);
  };

  const handleConfirmFork = async () => {
    const name = branchName.trim() || `分支 · 第 ${node.depth + 1} 轮`;
    await forkBranch(node.id, name);
    setForking(false);
    setBranchName("");
  };

  const handleSwipeDelta = async (delta: number) => {
    if (swipes.length <= 1 || streaming.active) return;
    const nextIdx = (activeIdx + delta + swipes.length) % swipes.length;
    await switchSwipe(node.id, swipes[nextIdx].id);
  };

  if (!isAssistant) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="group flex flex-col items-end"
      >
        <div className="mb-1 flex items-center gap-2 pr-1 text-[11px] text-[#9A8E87]">
          <span>{persona?.name ?? "你"}</span>
          <span>{formatTimeShort(node.created_at)}</span>
        </div>

        <div
          onClick={() => setMobileActionsOpen((v) => !v)}
          className="relative max-w-[88%] rounded-[20px] rounded-tr-md border border-[#EEDFD9] bg-[var(--bg-user-bubble)] px-5 py-3.5 sm:max-w-[78%]"
        >
          {editing ? (
            <div className="space-y-2.5 min-w-[260px]">
              <textarea
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                rows={4}
                className="w-full rounded-xl border border-[#DFD2C8] bg-white px-3 py-2 text-sm text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded-full px-3 py-1 text-xs text-[#786B65] hover:bg-black/5"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  className="rounded-full bg-[var(--accent)] px-3.5 py-1 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  保存
                </button>
              </div>
            </div>
          ) : (
            <TavernRichText rawContent={displayRaw} />
          )}
        </div>

        <div
          className={cn(
            "mt-1.5 flex items-center gap-1 pr-1 transition-opacity",
            mobileActionsOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          )}
        >
          <button
            type="button"
            onClick={handleStartEdit}
            title="编辑此消息"
            className="rounded-full p-1.5 text-[#8E817A] hover:bg-[#EFE8E0] hover:text-[#1F1A17]"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setForking((v) => !v)}
            title="从此节点分叉新剧情"
            className="rounded-full p-1.5 text-[#8E817A] hover:bg-[#EFE8E0] hover:text-[var(--accent)]"
          >
            <GitBranch className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => deleteMessage(node.id)}
            title="删除此消息及后续分支"
            className="rounded-full p-1.5 text-[#8E817A] hover:bg-[#FCECEE] hover:text-[#B9384F]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {forking && (
          <div className="mt-2 flex items-center gap-2 rounded-2xl border border-[#EAE1D7] bg-white px-3 py-2 shadow-sm">
            <input
              type="text"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="输入新分支名称..."
              className="w-44 bg-transparent text-xs text-[#1F1A17] placeholder:text-[#A89C96] focus:outline-none"
              onKeyDown={(e) => e.key === "Enter" && handleConfirmFork()}
            />
            <button
              type="button"
              onClick={handleConfirmFork}
              className="rounded-full bg-[var(--accent)] px-2.5 py-1 text-xs text-white"
            >
              分叉
            </button>
            <button
              type="button"
              onClick={() => setForking(false)}
              className="p-1 text-[#9C928C] hover:text-[#1F1A17]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </motion.div>
    );
  }

  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="group flex flex-col items-start"
    >
      {/* Editorial Author Header */}
      <div className="mb-2 flex w-full items-center justify-between px-1">
        <div className="flex items-center gap-2.5">
          {character.avatar_url ? (
            <img
              src={character.avatar_url}
              alt={character.name}
              className="privacy-media h-8 w-8 rounded-full border border-[#E8DED3] object-cover"
            />
          ) : (
            <div
              className="privacy-media flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium text-white shadow-xs"
              style={{
                background:
                  "linear-gradient(135deg, var(--accent) 0%, var(--accent-grad-end) 100%)",
              }}
            >
              {character.name.slice(0, 1)}
            </div>
          )}
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-medium text-[#1F1A17]">
              {character.name}
            </span>
            <span className="text-[11px] text-[#9E928C]">
              {formatTimeShort(activeSwipe?.created_at ?? node.created_at)}
            </span>
          </div>
        </div>

        {activeSwipe && activeSwipe.prompt_tokens > 0 && (
          <button
            type="button"
            onClick={() => setShowMetrics((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#ECE3DA] bg-white/80 px-2.5 py-0.5 text-[11px] text-[#7D6F68] transition hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
          >
            <span>缓存 {formatPercent(activeSwipe.cache_hit_ratio)}</span>
            <span className="text-[#C8BCB4]">·</span>
            <span className="tabular-nums">
              {formatUsd(activeSwipe.estimated_cost_usd)}
            </span>
          </button>
        )}
      </div>

      {/* Main Warm Editorial Prose + Media Card */}
      <div
        onClick={() => setMobileActionsOpen((v) => !v)}
        className="warm-card w-full rounded-[22px] rounded-tl-md px-5 py-5 sm:px-7 sm:py-6"
      >
        {editing ? (
          <div className="space-y-3">
            <textarea
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              rows={8}
              className="w-full rounded-2xl border border-[#DFD2C8] bg-[#FCF9F6] px-4 py-3 font-serif text-sm leading-relaxed text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#9A8E88]">
                保存后自动重新分流纯台词、画词与状态卡片
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs text-[#786B65] hover:bg-[#F4EFEA]"
                >
                  <X className="h-3.5 w-3.5" />
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  <Check className="h-3.5 w-3.5" />
                  保存并刷新
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <TavernRichText
              rawContent={displayRaw}
              externalThink={displayThink}
              persistedStatus={isStreamingTarget ? null : activeSwipe?.status_json}
              isStreaming={isStreamingTarget}
            />

            {/* Inline Voice Bar when playing/synthesizing */}
            {activeSwipe && <InlineAudioBar swipeId={activeSwipe.id} />}

            {/* Generated Images & Looping Spicy Videos */}
            {activeSwipe && activeSwipe.media_assets.length > 0 && (
              <ImmersiveMediaGrid assets={activeSwipe.media_assets} swipeId={activeSwipe.id} />
            )}

            {/* In-Flight Runware / Spicy Video Job Shimmer Cards */}
            {swipeJobs.map((job) => (
              <JobShimmerCard key={job.id} job={job} />
            ))}
          </>
        )}
      </div>

      {/* 4-in-1 Native Closed-Loop Micro-Action Bar */}
      {!isStreamingTarget && !editing && activeSwipe && (
        <div
          className={cn(
            "mt-2 flex flex-wrap items-center gap-1.5 px-1 transition-opacity duration-150",
            mobileActionsOpen || swipes.length > 1 || showMetrics || isSpeakingThis
              ? "opacity-100"
              : "opacity-80 sm:opacity-0 sm:group-hover:opacity-100"
          )}
        >
          {swipes.length > 1 && (
            <div className="mr-1 inline-flex items-center rounded-full border border-[#E7DDD3] bg-white px-1 py-0.5 text-xs text-[#6B5E57]">
              <button
                type="button"
                onClick={() => handleSwipeDelta(-1)}
                disabled={streaming.active}
                className="rounded-full p-1 hover:bg-[#F5EFEA] hover:text-[var(--accent)] disabled:opacity-40"
                title="上一个版本"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[34px] text-center text-[11px] font-medium tabular-nums">
                {activeIdx + 1}/{swipes.length}
              </span>
              <button
                type="button"
                onClick={() => handleSwipeDelta(1)}
                disabled={streaming.active}
                className="rounded-full p-1 hover:bg-[#F5EFEA] hover:text-[var(--accent)] disabled:opacity-40"
                title="下一个版本"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* 1. Speak Pure Dialogue Only */}
          <button
            type="button"
            onClick={() => speakSwipe(activeSwipe.id)}
            disabled={!activeSwipe.spoken_text}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition disabled:opacity-40",
              isSpeakingThis
                ? "border-[var(--accent)]/45 bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                : "border-[#EAE0D7] bg-white/90 text-[#6B5E57] hover:border-[var(--accent)]/35 hover:text-[var(--accent)]"
            )}
            title={
              activeSwipe.spoken_text
                ? "朗读本条纯台词（自动剥离 *动作描写*）"
                : "本条回复无双引号台词"
            }
          >
            {isSpeakingThis && audioLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : isSpeakingThis && isPlaying ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
            <span>{isSpeakingThis && isPlaying ? "暂停" : "朗读"}</span>
          </button>

          {/* 2. Illustrate Scene -> Opens Runware Civitai+LoRA Studio */}
          <button
            type="button"
            onClick={() => {
              openIllustrateForSwipe(activeSwipe.id, activeSwipe.visual_cue ?? "");
              setRightOpen(true, "studio");
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#EAE0D7] bg-white/90 px-2.5 py-1 text-xs text-[#6B5E57] transition hover:border-[var(--accent)]/35 hover:text-[var(--accent)]"
            title="打开 Runware 画室（Civitai 大模型 + LoRA + NanoGPT 画词润色）"
          >
            <Palette className="h-3.5 w-3.5" />
            <span>绘此场景</span>
          </button>

          {/* 3. Regenerate New Swipe */}
          {node.parent_id && (
            <button
              type="button"
              onClick={() => regenerateMessage(node.id)}
              disabled={streaming.active}
              className="inline-flex items-center gap-1 rounded-full border border-[#EAE0D7] bg-white/90 px-2.5 py-1 text-xs text-[#6B5E57] transition hover:border-[var(--accent)]/35 hover:text-[var(--accent)] disabled:opacity-40"
              title="重抽一个新版本（追加 Swipe）"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>重抽</span>
            </button>
          )}

          {/* 4. Fork Branch */}
          <button
            type="button"
            onClick={() => setForking((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full border border-[#EAE0D7] bg-white/90 px-2.5 py-1 text-xs text-[#6B5E57] transition hover:border-[var(--accent)]/35 hover:text-[var(--accent)]"
            title="从此节点分叉新故事线"
          >
            <GitBranch className="h-3.5 w-3.5" />
            <span>分叉</span>
          </button>

          <button
            type="button"
            onClick={handleStartEdit}
            className="rounded-full border border-transparent p-1.5 text-[#8A7D76] hover:border-[#EAE0D7] hover:bg-white hover:text-[#1F1A17]"
            title="编辑原文"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setShowMetrics((v) => !v)}
            className="rounded-full border border-transparent p-1.5 text-[#8A7D76] hover:border-[#EAE0D7] hover:bg-white hover:text-[var(--accent)]"
            title="查看 Token 缓存命中与花费详情"
          >
            <BarChart3 className="h-3.5 w-3.5" />
          </button>

          {node.parent_id && (
            <button
              type="button"
              onClick={() => deleteMessage(node.id)}
              className="rounded-full border border-transparent p-1.5 text-[#8A7D76] hover:bg-[#FCECEE] hover:text-[#B9384F]"
              title="删除节点"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {forking && (
        <div className="mt-2 flex items-center gap-2 rounded-2xl border border-[#EAE1D7] bg-white px-3.5 py-2 shadow-sm">
          <GitBranch className="h-3.5 w-3.5 text-[var(--accent)]" />
          <input
            type="text"
            value={branchName}
            onChange={(e) => setBranchName(e.target.value)}
            placeholder="为新故事分支起个名字..."
            className="w-48 bg-transparent text-xs text-[#1F1A17] placeholder:text-[#A89C96] focus:outline-none"
            onKeyDown={(e) => e.key === "Enter" && handleConfirmFork()}
          />
          <button
            type="button"
            onClick={handleConfirmFork}
            className="rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            在此分叉
          </button>
          <button
            type="button"
            onClick={() => setForking(false)}
            className="p-1 text-[#9C928C] hover:text-[#1F1A17]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showMetrics && activeSwipe && (
        <div className="mt-2.5 w-full rounded-2xl border border-[#EAE1D7] bg-[#FAF6F1] px-4 py-3 text-xs text-[#645750]">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-medium text-[#3F3530]">护缓存账单与模型指标</span>
            <button
              type="button"
              onClick={() => setShowMetrics(false)}
              className="rounded-full p-0.5 text-[#9A8E88] hover:text-[#1F1A17]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-white/85 px-3 py-2">
              <div className="text-[10px] text-[#9A8E88]">输入 / 缓存命中</div>
              <div className="mt-0.5 font-medium tabular-nums text-[#1F1A17]">
                {activeSwipe.prompt_tokens} / {activeSwipe.cached_tokens}
              </div>
            </div>
            <div className="rounded-xl bg-white/85 px-3 py-2">
              <div className="text-[10px] text-[#9A8E88]">缓存命中率</div>
              <div className="mt-0.5 font-medium tabular-nums text-[var(--accent)]">
                {formatPercent(activeSwipe.cache_hit_ratio)}
              </div>
            </div>
            <div className="rounded-xl bg-white/85 px-3 py-2">
              <div className="text-[10px] text-[#9A8E88]">输出 / 预估费用</div>
              <div className="mt-0.5 font-medium tabular-nums text-[#1F1A17]">
                {activeSwipe.completion_tokens} · {formatUsd(activeSwipe.estimated_cost_usd)}
              </div>
            </div>
            <div className="rounded-xl bg-white/85 px-3 py-2">
              <div className="text-[10px] text-[#9A8E88]">静态前缀指纹</div>
              <div className="mt-0.5 font-mono text-[11px] text-[#5F524C]">
                {activeSwipe.prefix_hash ?? "—"}
              </div>
            </div>
          </div>
        </div>
      )}
    </motion.article>
  );
}
