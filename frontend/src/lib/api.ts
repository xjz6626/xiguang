import type {
  AudioCppInfo,
  AuthStatus,
  Character,
  CharacterImportResult,
  ChatBranch,
  CivitaiResource,
  LoRAWeightItem,
  LorebookDetail,
  LorebookEntry,
  LorebookSimulateResult,
  LorebookSummary,
  MediaAsset,
  MediaJob,
  MessageSwipe,
  Persona,
  PromptEnhanceResponse,
  PromptPreview,
  RuntimeSettings,
  SessionSummary,
  SessionTreeResponse,
  SystemStatus,
  TTSResponse,
  VoiceProfile,
} from "@/types";

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: () => void) {
  unauthorizedHandler = fn;
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (init.body && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const resp = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });
  if (resp.status === 401) {
    const data = await resp.json().catch(() => ({}));
    const code = data?.detail?.code ?? "UNAUTHORIZED";
    if (code === "PIN_REQUIRED" && unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw new ApiError(401, code, data?.detail?.message ?? "需要 PIN 解锁");
  }
  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    const msg =
      data?.detail?.message ??
      (typeof data?.detail === "string" ? data.detail : `请求失败 (${resp.status})`);
    throw new ApiError(resp.status, data?.detail?.code ?? "API_ERROR", msg);
  }
  return (await resp.json()) as T;
}

export const api = {
  // Auth
  getAuthStatus: () => request<AuthStatus>("/api/v1/auth/status"),
  unlockPin: (pin: string) =>
    request<AuthStatus>("/api/v1/auth/unlock", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  lockSession: () => request<AuthStatus>("/api/v1/auth/lock", { method: "POST" }),

  // System
  getSystemStatus: () => request<SystemStatus>("/api/v1/system/status"),
  getRuntimeSettings: () => request<RuntimeSettings>("/api/v1/system/settings"),
  updateRuntimeSettings: (payload: Record<string, unknown>) =>
    request<RuntimeSettings>("/api/v1/system/settings", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  testNanoGPT: () =>
    request<{ ok: boolean; message: string }>("/api/v1/system/test-nanogpt", {
      method: "POST",
    }),
  testXai: () =>
    request<{ ok: boolean; message: string }>("/api/v1/system/test-xai", {
      method: "POST",
    }),
  listXaiModels: (refresh = false) =>
    request<{
      models: { id: string; label: string; supports_cache_control: boolean }[];
      total: number;
      cached: boolean;
    }>(`/api/v1/system/xai-models${refresh ? "?refresh=true" : ""}`),
  listNanoGPTModels: (refresh = false) =>
    request<{
      models: { id: string; label: string; supports_cache_control: boolean }[];
      total: number;
      cached: boolean;
    }>(`/api/v1/system/nanogpt-models${refresh ? "?refresh=true" : ""}`),
  switchTTSEngine: (engine: "audiocpp" | "indextts" | "edge") =>
    request<{ tts_engine: "audiocpp" | "indextts" | "edge" }>("/api/v1/system/tts-engine", {
      method: "PATCH",
      body: JSON.stringify({ engine }),
    }),
  getAudioCppInfo: () => request<AudioCppInfo>("/api/v1/media/audiocpp/info"),
  unloadGpuWorker: () =>
    request<{
      unloaded: boolean;
      indextts_loaded: boolean;
      vram_used_mb: number | null;
      vram_total_mb: number | null;
    }>("/api/v1/system/gpu/unload", { method: "POST" }),
  warmupGpuWorker: () =>
    request<{
      ok: boolean;
      info: Record<string, unknown>;
      vram_used_mb: number | null;
      vram_total_mb: number | null;
    }>("/api/v1/system/gpu/warmup", { method: "POST" }),

  // Media, Voice, Runware & Spicy Video (M3)
  synthesizeTTS: (payload: {
    swipe_id: string;
    engine?: "audiocpp" | "indextts" | "edge";
    voice_profile_id?: string | null;
    text_override?: string | null;
    force_regenerate?: boolean;
  }) =>
    request<TTSResponse>("/api/v1/media/tts", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  enhanceVisualPrompt: (payload: {
    swipe_id: string;
    target_style: "anime" | "semi_realistic" | "realistic";
    model_profile?: "wai_illustrious" | "pony" | "z_image_turbo" | "qwen_image";
    extra_instructions?: string;
  }) =>
    request<PromptEnhanceResponse>("/api/v1/media/prompt-enhance", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  submitImageGen: (payload: {
    swipe_id: string;
    model_air_id: string;
    loras: LoRAWeightItem[];
    positive_prompt: string;
    negative_prompt?: string;
    width: number;
    height: number;
    steps?: number;
    cfg_scale?: number;
    seed?: number | null;
    reference_mode?: "none" | "img2img" | "ip_adapter" | "both";
    reference_source?: "character_avatar" | "media_asset";
    reference_media_id?: string | null;
    reference_strength?: number;
    ip_adapter_model?: string;
    ip_adapter_weight?: number;
  }) =>
    request<MediaJob>("/api/v1/media/image", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  enhanceVideoPrompt: (payload: {
    source_media_id?: string | null;
    swipe_id?: string | null;
    model?: string;
    extra_instructions?: string;
  }) =>
    request<{
      motion_prompt: string;
      suggested_duration_sec: number;
      used_llm: boolean;
    }>("/api/v1/media/video-prompt-enhance", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  submitVideoGen: (payload: {
    source_media_id: string;
    swipe_id?: string | null;
    model: string;
    motion_prompt: string;
    duration_sec: number;
    aspect_ratio?: string | null;
  }) =>
    request<MediaJob>("/api/v1/media/video", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listMediaJobs: (sessionId?: string) =>
    request<MediaJob[]>(
      `/api/v1/media/jobs${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ""}`
    ),
  retryMediaJob: (jobId: string) =>
    request<MediaJob>(`/api/v1/media/jobs/${jobId}/retry`, { method: "POST" }),
  cancelMediaJob: (jobId: string) =>
    request<{ cancelled: boolean }>(`/api/v1/media/jobs/${jobId}/cancel`, { method: "POST" }),
  listGallery: (mediaType?: "image" | "video") =>
    request<MediaAsset[]>(
      `/api/v1/media/gallery${mediaType ? `?media_type=${mediaType}` : ""}`
    ),
  toggleAssetFavorite: (assetId: string) =>
    request<{ id: string; is_favorite: boolean }>(`/api/v1/media/assets/${assetId}/favorite`, {
      method: "PATCH",
    }),
  deleteMediaAsset: (assetId: string) =>
    request<{ deleted: boolean }>(`/api/v1/media/assets/${assetId}`, { method: "DELETE" }),

  searchRunwareModels: (q: string, category: "checkpoint" | "lora" = "checkpoint") =>
    request<{
      results: {
        air_id: string;
        name: string;
        architecture: string;
        category: string;
        default_weight: number;
        trigger_words: string;
      }[];
      total: number;
    }>(
      `/api/v1/media/runware-models?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`
    ),
  listCivitaiResources: () => request<CivitaiResource[]>("/api/v1/civitai-resources"),
  createCivitaiResource: (payload: {
    resource_type: "checkpoint" | "lora" | "vae";
    air_id: string;
    name: string;
    base_model?: string;
    default_weight?: number;
    trigger_words?: string;
    notes?: string;
    is_favorite?: boolean;
  }) =>
    request<CivitaiResource>("/api/v1/civitai-resources", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateCivitaiResource: (
    id: string,
    payload: {
      name?: string;
      base_model?: string;
      default_weight?: number;
      trigger_words?: string;
      notes?: string;
      is_favorite?: boolean;
    }
  ) =>
    request<CivitaiResource>(`/api/v1/civitai-resources/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteCivitaiResource: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/civitai-resources/${id}`, { method: "DELETE" }),

  listVoiceProfiles: () => request<VoiceProfile[]>("/api/v1/voice-profiles"),
  createVoiceProfile: (payload: {
    name: string;
    edge_voice_id: string;
    edge_rate?: string;
    edge_pitch?: string;
  }) =>
    request<VoiceProfile>("/api/v1/voice-profiles", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateVoiceProfile: (id: string, payload: Record<string, unknown>) =>
    request<VoiceProfile>(`/api/v1/voice-profiles/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  uploadVoiceRefAudio: (id: string, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<VoiceProfile>(`/api/v1/voice-profiles/${id}/ref-audio`, {
      method: "POST",
      body: fd,
    });
  },
  deleteVoiceProfile: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/voice-profiles/${id}`, { method: "DELETE" }),

  // Characters & Personas
  listCharacters: (q = "") =>
    request<Character[]>(`/api/v1/characters${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  createCharacter: (payload: {
    name: string;
    description: string;
    personality?: string;
    scenario?: string;
    first_mes: string;
    alternate_greetings?: string[];
    tags?: string[];
  }) =>
    request<Character>("/api/v1/characters", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateCharacter: (id: string, payload: Record<string, unknown>) =>
    request<Character>(`/api/v1/characters/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteCharacter: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/characters/${id}`, { method: "DELETE" }),
  importCharacterCard: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<CharacterImportResult>("/api/v1/characters/import", {
      method: "POST",
      body: fd,
    });
  },
  uploadCharacterAvatar: (id: string, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<Character>(`/api/v1/characters/${id}/avatar`, {
      method: "POST",
      body: fd,
    });
  },
  getCharacterExportUrl: (id: string, format: "png" | "json") =>
    `/api/v1/characters/${id}/export?format=${format}`,

  listPersonas: () => request<Persona[]>("/api/v1/personas"),
  createPersona: (payload: { name: string; description: string; is_default?: boolean }) =>
    request<Persona>("/api/v1/personas", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updatePersona: (id: string, payload: { name?: string; description?: string; is_default?: boolean }) =>
    request<Persona>(`/api/v1/personas/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deletePersona: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/personas/${id}`, { method: "DELETE" }),

  // Lorebooks (M2)
  listLorebooks: (characterId?: string) =>
    request<LorebookSummary[]>(
      `/api/v1/lorebooks${characterId ? `?character_id=${encodeURIComponent(characterId)}` : ""}`
    ),
  createLorebook: (payload: {
    name: string;
    description?: string;
    scan_depth?: number;
    token_budget?: number;
    recursive_scanning?: boolean;
    is_global?: boolean;
    bind_character_id?: string | null;
  }) =>
    request<LorebookDetail>("/api/v1/lorebooks", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  importLorebookJson: (file: File, characterId?: string | null, isGlobal = false) => {
    const fd = new FormData();
    fd.append("file", file);
    if (characterId) fd.append("character_id", characterId);
    fd.append("is_global", String(isGlobal));
    return request<LorebookDetail>("/api/v1/lorebooks/import", {
      method: "POST",
      body: fd,
    });
  },
  getLorebookDetail: (lorebookId: string, characterId?: string) =>
    request<LorebookDetail>(
      `/api/v1/lorebooks/${lorebookId}${characterId ? `?character_id=${encodeURIComponent(characterId)}` : ""}`
    ),
  updateLorebook: (lorebookId: string, payload: Record<string, unknown>) =>
    request<LorebookSummary>(`/api/v1/lorebooks/${lorebookId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteLorebook: (lorebookId: string) =>
    request<{ deleted: boolean }>(`/api/v1/lorebooks/${lorebookId}`, { method: "DELETE" }),
  bindLorebook: (lorebookId: string, characterId: string, enabled: boolean, detach = false) =>
    request<{ bound: boolean; enabled: boolean }>(`/api/v1/lorebooks/${lorebookId}/bind`, {
      method: "POST",
      body: JSON.stringify({ character_id: characterId, enabled, detach }),
    }),
  createLorebookEntry: (lorebookId: string, payload: Record<string, unknown>) =>
    request<LorebookEntry>(`/api/v1/lorebooks/${lorebookId}/entries`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateLorebookEntry: (lorebookId: string, entryId: string, payload: Record<string, unknown>) =>
    request<LorebookEntry>(`/api/v1/lorebooks/${lorebookId}/entries/${entryId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteLorebookEntry: (lorebookId: string, entryId: string) =>
    request<{ deleted: boolean }>(`/api/v1/lorebooks/${lorebookId}/entries/${entryId}`, {
      method: "DELETE",
    }),
  simulateLorebooks: (sessionId: string, sampleText: string) =>
    request<LorebookSimulateResult>("/api/v1/lorebooks/simulate", {
      method: "POST",
      body: JSON.stringify({ session_id: sessionId, sample_text: sampleText }),
    }),

  // Sessions & Branching
  listSessions: (characterId?: string) =>
    request<SessionSummary[]>(
      `/api/v1/sessions${characterId ? `?character_id=${encodeURIComponent(characterId)}` : ""}`
    ),
  createSession: (payload: { character_id: string; persona_id?: string | null; title?: string }) =>
    request<SessionSummary>("/api/v1/sessions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSession: (sessionId: string, payload: Record<string, unknown>) =>
    request<SessionSummary>(`/api/v1/sessions/${sessionId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteSession: (sessionId: string) =>
    request<{ deleted: boolean }>(`/api/v1/sessions/${sessionId}`, { method: "DELETE" }),

  getSessionTree: (sessionId: string) =>
    request<SessionTreeResponse>(`/api/v1/sessions/${sessionId}/tree`),
  getPromptPreview: (sessionId: string, draftUserText = "") =>
    request<PromptPreview>(
      `/api/v1/sessions/${sessionId}/prompt-preview?draft_user_text=${encodeURIComponent(draftUserText)}`
    ),
  forkBranch: (sessionId: string, fromMessageId: string, branchName: string) =>
    request<ChatBranch>(`/api/v1/sessions/${sessionId}/fork`, {
      method: "POST",
      body: JSON.stringify({ from_message_id: fromMessageId, branch_name: branchName }),
    }),
  switchLeaf: (sessionId: string, leafMessageId: string) =>
    request<SessionSummary>(`/api/v1/sessions/${sessionId}/switch-leaf`, {
      method: "PATCH",
      body: JSON.stringify({ leaf_message_id: leafMessageId }),
    }),
  switchActiveSwipe: (messageId: string, swipeId: string) =>
    request<{
      message_id: string;
      active_swipe_id: string;
      switched_branch_leaf_id: string | null;
    }>(`/api/v1/messages/${messageId}/active-swipe`, {
      method: "PATCH",
      body: JSON.stringify({ swipe_id: swipeId }),
    }),
  editSwipe: (swipeId: string, rawContent: string) =>
    request<MessageSwipe>(`/api/v1/swipes/${swipeId}`, {
      method: "PATCH",
      body: JSON.stringify({ raw_content: rawContent }),
    }),
  deleteMessage: (messageId: string) =>
    request<{ deleted: boolean; new_active_leaf_message_id: string | null }>(
      `/api/v1/messages/${messageId}`,
      { method: "DELETE" }
    ),
  stopStream: (sessionId: string, swipeId: string) =>
    request<{ stopped: boolean }>(`/api/v1/sessions/${sessionId}/stop`, {
      method: "POST",
      body: JSON.stringify({ swipe_id: swipeId }),
    }),
};

export interface StreamCallbacks {
  onInit?: (data: {
    user_message_id: string | null;
    assistant_message_id: string;
    swipe_id: string;
    swipe_index: number;
    total_swipes: number;
    prefix_hash: string;
    model_name: string;
    warnings: string[];
  }) => void;
  onReasoningDelta?: (delta: string) => void;
  onContentDelta?: (delta: string) => void;
  onDone?: (data: {
    swipe_id: string;
    assistant_message_id: string;
    finish_reason: string;
    parsed: {
      think_content: string | null;
      spoken_text: string | null;
      visual_cue: string | null;
      status_json: Record<string, unknown> | null;
    };
    usage: {
      prompt_tokens: number;
      cached_tokens: number;
      completion_tokens: number;
      cache_hit_ratio: number;
      estimated_cost_usd: number;
    };
  }) => void;
  onError?: (err: { code: string; message: string }) => void;
}

export async function streamSessionMessage(
  sessionId: string,
  payload: {
    parent_message_id?: string | null;
    content?: string;
    regenerate_of_message_id?: string | null;
  },
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const resp = await fetch(`/api/v1/sessions/${sessionId}/messages/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    credentials: "include",
    body: JSON.stringify(payload),
    signal,
  });

  if (resp.status === 401) {
    unauthorizedHandler?.();
    callbacks.onError?.({ code: "PIN_REQUIRED", message: "工作台已锁定，请重新输入 PIN" });
    return;
  }

  if (!resp.ok || !resp.body) {
    const errBody = await resp.json().catch(() => ({}));
    callbacks.onError?.({
      code: errBody?.detail?.code ?? `HTTP_${resp.status}`,
      message: errBody?.detail?.message ?? `流式连接失败 (${resp.status})`,
    });
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";

    for (const block of blocks) {
      let eventName = "message";
      const dataLines: string[] = [];
      for (const rawLine of block.split("\n")) {
        const line = rawLine.trimEnd();
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) continue;
      const rawData = dataLines.join("\n");
      let parsed: any;
      try {
        parsed = JSON.parse(rawData);
      } catch {
        continue;
      }

      if (eventName === "message_init") {
        callbacks.onInit?.(parsed);
      } else if (eventName === "reasoning_delta") {
        callbacks.onReasoningDelta?.(String(parsed.delta ?? ""));
      } else if (eventName === "content_delta") {
        callbacks.onContentDelta?.(String(parsed.delta ?? ""));
      } else if (eventName === "message_done") {
        callbacks.onDone?.(parsed);
      } else if (eventName === "error") {
        callbacks.onError?.({
          code: String(parsed.code ?? "STREAM_ERROR"),
          message: String(parsed.message ?? "生成中断"),
        });
      }
    }
  }
}

export interface TTSStreamCallbacks {
  onChunk?: (data: {
    index: number;
    total: number;
    data_url: string;
    engine_used: string;
    emotion_used?: string;
  }) => void;
  onComplete?: (data: {
    media_asset: MediaAsset;
    cached: boolean;
    engine_used: string;
    emotion_used?: string | null;
    fallback_used?: boolean;
    fallback_reason?: string | null;
  }) => void;
  onError?: (err: { code: string; message: string }) => void;
}

export async function streamSwipeTTS(
  payload: {
    swipe_id: string;
    engine?: "audiocpp" | "indextts" | "edge";
    emo_preset?: string;
    force_regenerate?: boolean;
  },
  callbacks: TTSStreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  const resp = await fetch("/api/v1/media/tts/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    credentials: "include",
    body: JSON.stringify(payload),
    signal,
  });

  if (resp.status === 401) {
    unauthorizedHandler?.();
    callbacks.onError?.({ code: "PIN_REQUIRED", message: "工作台已锁定，请先输入 PIN" });
    return;
  }

  if (!resp.ok || !resp.body) {
    const errBody = await resp.json().catch(() => ({}));
    callbacks.onError?.({
      code: errBody?.detail?.code ?? `HTTP_${resp.status}`,
      message: errBody?.detail?.message ?? `语音流连接失败 (${resp.status})`,
    });
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";

    for (const block of blocks) {
      let eventName = "message";
      const dataLines: string[] = [];
      for (const rawLine of block.split("\n")) {
        const line = rawLine.trimEnd();
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) continue;
      let parsed: any;
      try {
        parsed = JSON.parse(dataLines.join("\n"));
      } catch {
        continue;
      }

      if (eventName === "audio_chunk") {
        callbacks.onChunk?.(parsed);
      } else if (eventName === "audio_complete") {
        callbacks.onComplete?.(parsed);
      } else if (eventName === "error") {
        callbacks.onError?.({
          code: String(parsed.code ?? "TTS_STREAM_ERROR"),
          message: String(parsed.message ?? "语音合成失败"),
        });
      }
    }
  }
}
