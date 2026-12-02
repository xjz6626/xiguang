import { create } from "zustand";

import { api } from "@/lib/api";
import type {
  CivitaiResource,
  LoRAWeightItem,
  MediaAsset,
  MediaJob,
  VoiceProfile,
} from "@/types";

export type StudioMode = "image" | "video";

interface MediaStoreState {
  jobsById: Record<string, MediaJob>;
  civitaiResources: CivitaiResource[];
  voiceProfiles: VoiceProfile[];

  // Active Studio Context (4-in-1 handoff from chat bubbles)
  studioMode: StudioMode;
  targetSwipeId: string | null;
  targetVisualCue: string;
  draftPositivePrompt: string;
  draftNegativePrompt: string;
  sourceVideoAsset: MediaAsset | null;

  // Fullscreen Media Lightbox
  lightboxAsset: MediaAsset | null;

  loadPresets: () => Promise<void>;
  loadSessionJobs: (sessionId: string) => Promise<void>;
  upsertJobFromSSE: (partial: Partial<MediaJob> & { job_id?: string }) => void;

  openIllustrateForSwipe: (swipeId: string, visualCue: string) => void;
  openVideoFromImage: (asset: MediaAsset, swipeId: string | null) => void;
  setStudioMode: (mode: StudioMode) => void;
  setDraftPrompts: (positive: string, negative?: string) => void;
  setLightboxAsset: (asset: MediaAsset | null) => void;

  submitImageJob: (payload: {
    swipe_id: string;
    model_air_id: string;
    loras: LoRAWeightItem[];
    positive_prompt: string;
    negative_prompt: string;
    width: number;
    height: number;
    steps: number;
    cfg_scale: number;
    seed?: number | null;
    reference_mode?: "none" | "img2img" | "ip_adapter" | "both";
    reference_source?: "character_avatar" | "media_asset";
    reference_media_id?: string | null;
    reference_strength?: number;
    ip_adapter_model?: string;
    ip_adapter_weight?: number;
  }) => Promise<MediaJob>;
  submitVideoJob: (payload: {
    source_media_id: string;
    swipe_id: string | null;
    model: string;
    motion_prompt: string;
    duration_sec: number;
    aspect_ratio?: string | null;
  }) => Promise<MediaJob>;
  retryJob: (jobId: string) => Promise<void>;
  cancelJob: (jobId: string) => Promise<void>;

  createCivitaiResource: (payload: {
    resource_type: "checkpoint" | "lora" | "vae";
    air_id: string;
    name: string;
    base_model?: string;
    default_weight?: number;
    trigger_words?: string;
    notes?: string;
    is_favorite?: boolean;
  }) => Promise<void>;
  updateCivitaiResource: (
    id: string,
    payload: {
      name?: string;
      notes?: string;
      default_weight?: number;
      is_favorite?: boolean;
    }
  ) => Promise<void>;
  deleteCivitaiResource: (id: string) => Promise<void>;

  createVoiceProfile: (payload: {
    name: string;
    edge_voice_id: string;
    edge_rate?: string;
    edge_pitch?: string;
  }) => Promise<void>;
  updateVoiceProfile: (id: string, payload: Record<string, unknown>) => Promise<void>;
  uploadVoiceRefAudio: (id: string, file: File) => Promise<void>;
  deleteVoiceProfile: (id: string) => Promise<void>;
}

export const useMediaStore = create<MediaStoreState>((set, get) => ({
  jobsById: {},
  civitaiResources: [],
  voiceProfiles: [],

  studioMode: "image",
  targetSwipeId: null,
  targetVisualCue: "",
  draftPositivePrompt: "",
  draftNegativePrompt:
    "lowres, bad anatomy, bad hands, extra digits, blurry, watermark, signature, text, worst quality",
  sourceVideoAsset: null,

  lightboxAsset: null,

  loadPresets: async () => {
    const [civitaiResources, voiceProfiles] = await Promise.all([
      api.listCivitaiResources(),
      api.listVoiceProfiles(),
    ]);
    set({ civitaiResources, voiceProfiles });
  },

  loadSessionJobs: async (sessionId) => {
    const jobs = await api.listMediaJobs(sessionId);
    const map: Record<string, MediaJob> = {};
    for (const j of jobs) {
      map[j.id] = j;
    }
    set({ jobsById: map });
  },

  upsertJobFromSSE: (partial) => {
    const id = partial.id ?? partial.job_id;
    if (!id) return;
    set((state) => {
      const existing = state.jobsById[id];
      const merged: MediaJob = {
        id,
        session_id: partial.session_id ?? existing?.session_id ?? null,
        message_id: partial.message_id ?? existing?.message_id ?? null,
        swipe_id: partial.swipe_id ?? existing?.swipe_id ?? null,
        source_media_id: partial.source_media_id ?? existing?.source_media_id ?? null,
        job_type: (partial.job_type ?? existing?.job_type ?? "image_gen") as MediaJob["job_type"],
        provider: partial.provider ?? existing?.provider ?? "runware",
        external_task_id: partial.external_task_id ?? existing?.external_task_id ?? null,
        status: (partial.status ?? existing?.status ?? "polling") as MediaJob["status"],
        progress_pct: partial.progress_pct ?? existing?.progress_pct ?? 0,
        status_message: partial.status_message ?? existing?.status_message ?? "",
        elapsed_sec: partial.elapsed_sec ?? existing?.elapsed_sec,
        result_media_id: partial.result_media_id ?? existing?.result_media_id ?? null,
        result_media_asset: partial.result_media_asset ?? existing?.result_media_asset ?? null,
        error_message: partial.error_message ?? existing?.error_message ?? null,
        retry_count: partial.retry_count ?? existing?.retry_count ?? 0,
      };
      return { jobsById: { ...state.jobsById, [id]: merged } };
    });
  },

  openIllustrateForSwipe: (swipeId, visualCue) => {
    set({
      studioMode: "image",
      targetSwipeId: swipeId,
      targetVisualCue: visualCue,
      draftPositivePrompt: visualCue,
    });
  },

  openVideoFromImage: (asset, swipeId) => {
    set({
      studioMode: "video",
      sourceVideoAsset: asset,
      targetSwipeId: swipeId,
    });
  },

  setStudioMode: (mode) => set({ studioMode: mode }),

  setDraftPrompts: (positive, negative) =>
    set((s) => ({
      draftPositivePrompt: positive,
      draftNegativePrompt: negative !== undefined ? negative : s.draftNegativePrompt,
    })),

  setLightboxAsset: (asset) => set({ lightboxAsset: asset }),

  submitImageJob: async (payload) => {
    const job = await api.submitImageGen(payload);
    set((s) => ({ jobsById: { ...s.jobsById, [job.id]: job } }));
    return job;
  },

  submitVideoJob: async (payload) => {
    const job = await api.submitVideoGen(payload);
    set((s) => ({ jobsById: { ...s.jobsById, [job.id]: job } }));
    return job;
  },

  retryJob: async (jobId) => {
    const job = await api.retryMediaJob(jobId);
    set((s) => ({ jobsById: { ...s.jobsById, [job.id]: job } }));
  },

  cancelJob: async (jobId) => {
    await api.cancelMediaJob(jobId);
    set((s) => {
      const prev = s.jobsById[jobId];
      if (!prev) return s;
      return {
        jobsById: {
          ...s.jobsById,
          [jobId]: { ...prev, status: "cancelled", status_message: "已取消" },
        },
      };
    });
  },

  createCivitaiResource: async (payload) => {
    await api.createCivitaiResource(payload);
    await get().loadPresets();
  },

  updateCivitaiResource: async (id, payload) => {
    const updated = await api.updateCivitaiResource(id, payload);
    set((s) => ({
      civitaiResources: s.civitaiResources.map((r) => (r.id === id ? updated : r)),
    }));
  },

  deleteCivitaiResource: async (id) => {
    await api.deleteCivitaiResource(id);
    await get().loadPresets();
  },

  createVoiceProfile: async (payload) => {
    await api.createVoiceProfile(payload);
    await get().loadPresets();
  },

  updateVoiceProfile: async (id, payload) => {
    await api.updateVoiceProfile(id, payload);
    await get().loadPresets();
  },

  uploadVoiceRefAudio: async (id, file) => {
    await api.uploadVoiceRefAudio(id, file);
    await get().loadPresets();
  },

  deleteVoiceProfile: async (id) => {
    await api.deleteVoiceProfile(id);
    await get().loadPresets();
  },
}));
