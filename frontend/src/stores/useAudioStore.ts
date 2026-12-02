import { create } from "zustand";

import { streamSwipeTTS } from "@/lib/api";

interface AudioPlayerState {
  activeSwipeId: string | null;
  audioUrl: string | null;
  engineUsed: string | null;
  emotionUsed: string | null;
  isLoading: boolean;
  isPlaying: boolean;
  isStreamingChunks: boolean;
  chunkIndex: number;
  chunkTotal: number;
  currentTime: number;
  duration: number;
  error: string | null;
  notice: string | null;

  speakSwipe: (
    swipeId: string,
    opts?: { engine?: "audiocpp" | "indextts" | "edge"; forceRegenerate?: boolean }
  ) => Promise<void>;
  togglePlayPause: () => void;
  seek: (sec: number) => void;
  stop: () => void;
}

let sharedAudio: HTMLAudioElement | null = null;
let ttsAbortController: AbortController | null = null;
let chunkQueue: string[] = [];
let playingFromQueue = false;
let queuePlayCursor = 0;

function getAudioElement(set: (fn: (s: AudioPlayerState) => Partial<AudioPlayerState>) => void) {
  if (!sharedAudio && typeof Audio !== "undefined") {
    sharedAudio = new Audio();
    sharedAudio.addEventListener("timeupdate", () => {
      set(() => ({ currentTime: sharedAudio?.currentTime ?? 0 }));
    });
    sharedAudio.addEventListener("loadedmetadata", () => {
      set(() => ({ duration: sharedAudio?.duration ?? 0 }));
    });
    sharedAudio.addEventListener("ended", () => {
      if (playingFromQueue && queuePlayCursor + 1 < chunkQueue.length) {
        queuePlayCursor += 1;
        set(() => ({ chunkIndex: queuePlayCursor }));
        sharedAudio!.src = chunkQueue[queuePlayCursor];
        sharedAudio!.play().catch(() => {});
        return;
      }
      if (playingFromQueue) {
        // Wait briefly in case next SSE chunk arrives; otherwise finish
        set((s) => ({
          isPlaying: false,
          currentTime: 0,
          isStreamingChunks: s.isStreamingChunks,
        }));
      } else {
        set(() => ({ isPlaying: false, currentTime: 0 }));
      }
    });
    sharedAudio.addEventListener("pause", () => {
      set(() => ({ isPlaying: false }));
    });
    sharedAudio.addEventListener("play", () => {
      set(() => ({ isPlaying: true }));
    });
  }
  return sharedAudio;
}

export const useAudioStore = create<AudioPlayerState>((set, get) => ({
  activeSwipeId: null,
  audioUrl: null,
  engineUsed: null,
  emotionUsed: null,
  isLoading: false,
  isPlaying: false,
  isStreamingChunks: false,
  chunkIndex: 0,
  chunkTotal: 0,
  currentTime: 0,
  duration: 0,
  error: null,
  notice: null,

  speakSwipe: async (swipeId, opts) => {
    const audio = getAudioElement(set);

    // Toggle play/pause on already-cached active swipe
    if (
      get().activeSwipeId === swipeId &&
      get().audioUrl &&
      !get().isStreamingChunks &&
      !opts?.forceRegenerate &&
      !opts?.engine
    ) {
      get().togglePlayPause();
      return;
    }

    ttsAbortController?.abort();
    ttsAbortController = new AbortController();
    chunkQueue = [];
    playingFromQueue = false;
    queuePlayCursor = 0;

    if (audio) {
      audio.pause();
    }

    set({
      activeSwipeId: swipeId,
      audioUrl: null,
      engineUsed: null,
      emotionUsed: null,
      isLoading: true,
      isPlaying: false,
      isStreamingChunks: false,
      chunkIndex: 0,
      chunkTotal: 0,
      currentTime: 0,
      duration: 0,
      error: null,
      notice: null,
    });

    let receivedStreamChunks = false;

    try {
      await streamSwipeTTS(
        {
          swipe_id: swipeId,
          engine: opts?.engine,
          force_regenerate: opts?.forceRegenerate,
        },
        {
          onChunk: (chunk) => {
            receivedStreamChunks = true;
            chunkQueue.push(chunk.data_url);
            playingFromQueue = true;

            set({
              isLoading: false,
              isStreamingChunks: true,
              engineUsed: chunk.engine_used,
              emotionUsed: chunk.emotion_used ?? null,
              chunkTotal: chunk.total,
            });

            // Start playing immediately on first chunk OR resume if audio finished waiting for next chunk
            if (audio && (chunkQueue.length === 1 || (audio.ended && queuePlayCursor + 1 < chunkQueue.length))) {
              if (chunkQueue.length > 1) {
                queuePlayCursor += 1;
              } else {
                queuePlayCursor = 0;
              }
              set({ chunkIndex: queuePlayCursor });
              audio.src = chunkQueue[queuePlayCursor];
              audio.play().catch(() => {});
            }
          },
          onComplete: (done) => {
            const fullUrl = done.media_asset.url;
            set({
              audioUrl: fullUrl,
              engineUsed: done.engine_used,
              emotionUsed: done.emotion_used ?? null,
              isLoading: false,
              isStreamingChunks: false,
              notice: done.fallback_used
                ? done.fallback_reason
                  ? `本地语音引擎已降级至 Edge-TTS：${done.fallback_reason}`
                  : "本地语音引擎未就绪，已自动平滑切换至直连 Edge-TTS"
                : done.cached
                  ? "已秒级命中本地语音缓存"
                  : null,
            });

            // If no incremental chunks were streamed (Edge-TTS or cache hit), play full URL directly
            if (!receivedStreamChunks && audio) {
              playingFromQueue = false;
              audio.src = fullUrl;
              audio.play().catch(() => {});
            }
          },
          onError: (err) => {
            playingFromQueue = false;
            set({
              isLoading: false,
              isPlaying: false,
              isStreamingChunks: false,
              error: err.message,
            });
          },
        },
        ttsAbortController.signal
      );
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        set({
          isLoading: false,
          isPlaying: false,
          isStreamingChunks: false,
          error: err?.message ?? "语音朗读失败",
        });
      }
    }
  },

  togglePlayPause: () => {
    const audio = sharedAudio;
    if (!audio) return;
    if (audio.paused) {
      if (!audio.src && get().audioUrl) {
        playingFromQueue = false;
        audio.src = get().audioUrl!;
      }
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  },

  seek: (sec) => {
    const audio = sharedAudio;
    if (!audio) return;
    audio.currentTime = Math.max(0, Math.min(sec, audio.duration || sec));
    set({ currentTime: audio.currentTime });
  },

  stop: () => {
    ttsAbortController?.abort();
    ttsAbortController = null;
    chunkQueue = [];
    playingFromQueue = false;
    queuePlayCursor = 0;
    if (sharedAudio) {
      sharedAudio.pause();
      sharedAudio.currentTime = 0;
    }
    set({ isPlaying: false, isLoading: false, isStreamingChunks: false, currentTime: 0 });
  },
}));
