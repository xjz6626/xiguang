export type AccentTheme = "rose" | "terracotta";
export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export interface AuthStatus {
  pin_enabled: boolean;
  authenticated: boolean;
}

export interface Character {
  id: string;
  name: string;
  nickname: string | null;
  avatar_url: string | null;
  spec_version: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  alternate_greetings: string[];
  mes_example: string;
  system_prompt: string;
  post_history_instructions: string;
  creator: string;
  character_version: string;
  tags: string[];
  default_voice_profile_id: string | null;
  visual_anchor: Record<string, unknown>;
  is_pinned: boolean;
  session_count: number;
  created_at: string;
  updated_at: string;
}

export interface Persona {
  id: string;
  name: string;
  avatar_url: string | null;
  description: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface LLMConfig {
  model: string;
  temperature: number;
  top_p: number;
  max_tokens: number;
  include_status_instruction: boolean;
  inject_runtime_clock: boolean;
  rp_style_preset?: "intimate" | "standard" | "custom";
  custom_system_prompt?: string;
}

export interface SessionSummaryStats {
  total_cost_usd?: number;
  avg_cache_hit_ratio?: number;
  assistant_turns?: number;
}

export interface SessionSummary {
  id: string;
  character_id: string;
  persona_id: string | null;
  title: string;
  active_leaf_message_id: string | null;
  authors_note: string;
  authors_note_depth: number;
  cache_mode: "strict" | "classic_st";
  llm_config: Partial<LLMConfig>;
  summary_stats: SessionSummaryStats;
  created_at: string;
  updated_at: string;
}

export interface StatusData {
  affinity?: number;
  intimacy?: number;
  mood?: string;
  outfit?: string;
  location?: string;
  time?: string;
  emo_vector?: number[];
  emo_alpha?: number;
  extras?: Record<string, unknown>;
}

export interface MediaAsset {
  id: string;
  media_type: "image" | "video" | "audio";
  provider: string;
  url: string;
  thumbnail_url: string | null;
  mime_type: string;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  source_media_id: string | null;
  model_name: string | null;
  prompt: string | null;
  params: Record<string, unknown>;
  created_at: string;
}

export interface MessageSwipe {
  id: string;
  message_id: string;
  swipe_index: number;
  raw_content: string;
  think_content: string | null;
  spoken_text: string | null;
  visual_cue: string | null;
  status_json: StatusData | null;
  model_name: string | null;
  prefix_hash: string | null;
  prompt_tokens: number;
  cached_tokens: number;
  completion_tokens: number;
  cache_hit_ratio: number;
  estimated_cost_usd: number;
  finish_reason: string | null;
  media_assets: MediaAsset[];
  created_at: string;
}

export interface MessageNode {
  id: string;
  session_id: string;
  parent_id: string | null;
  parent_swipe_id: string | null;
  role: "user" | "assistant" | "system";
  active_swipe_id: string | null;
  depth: number;
  swipes: MessageSwipe[];
  child_count: number;
  created_at: string;
}

export interface CompactTreeNode {
  id: string;
  parent_id: string | null;
  parent_swipe_id: string | null;
  role: "user" | "assistant" | "system";
  depth: number;
  preview: string;
  swipe_count: number;
  active_swipe_index: number;
  is_on_active_path: boolean;
  created_at: string;
}

export interface ChatBranch {
  id: string;
  session_id: string;
  name: string;
  fork_message_id: string | null;
  leaf_message_id: string | null;
  created_at: string;
}

export interface SessionTreeResponse {
  session: SessionSummary;
  character: Character;
  persona: Persona | null;
  active_path: MessageNode[];
  tree_nodes: CompactTreeNode[];
  branches: ChatBranch[];
}

export interface PromptPreview {
  zone1_tokens: number;
  zone2_tokens: number;
  zone3_tokens: number;
  total_estimated_tokens: number;
  zone1_prefix_hash: string;
  cache_breakpoints_applied: number;
  cache_mode: string;
  constant_lore_names: string[];
  selective_lore_names: string[];
  budget_dropped_lore_names?: string[];
  warnings: string[];
}

export interface LorebookSummary {
  id: string;
  name: string;
  description: string;
  scan_depth: number;
  token_budget: number;
  recursive_scanning: boolean;
  is_global: boolean;
  source_character_id: string | null;
  entry_count: number;
  constant_count: number;
  selective_count: number;
  bound_to_character: boolean;
  bound_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface LorebookEntry {
  id: string;
  lorebook_id: string;
  uid: number | null;
  name: string;
  content: string;
  enabled: boolean;
  trigger_mode: "constant" | "selective";
  keys: string[];
  secondary_keys: string[];
  selective_logic: "AND_ANY" | "AND_ALL" | "NOT_ANY" | "NOT_ALL";
  use_regex: boolean;
  case_sensitive: boolean;
  insertion_position: "before_char" | "after_char" | "at_depth";
  insertion_depth: number;
  insertion_order: number;
  role: "system" | "user" | "assistant";
  token_count: number;
  warnings: string[];
  updated_at: string;
}

export interface LorebookDetail extends LorebookSummary {
  entries: LorebookEntry[];
}

export interface LorebookMatchedEntry {
  id: string;
  lorebook_id: string;
  lorebook_name: string;
  name: string;
  trigger_mode: string;
  matched_key: string | null;
  insertion_position: string;
  insertion_depth: number;
  insertion_order: number;
  token_count: number;
  content_preview: string;
}

export interface LorebookSimulateResult {
  constant_entries: LorebookMatchedEntry[];
  triggered_selective_entries: LorebookMatchedEntry[];
  budget_dropped: LorebookMatchedEntry[];
  total_constant_tokens: number;
  total_selective_tokens: number;
  zone1_prefix_hash: string;
  warnings: string[];
}

export interface CharacterImportResult {
  character: Character;
  imported_lorebook: LorebookSummary | null;
  alternate_greetings_count: number;
  warnings: string[];
}

export interface RecommendedModel {
  id: string;
  label: string;
  supports_cache_control: boolean;
}

export interface SystemStatus {
  app_env: string;
  pin_enabled: boolean;
  proxy_url: string | null;
  proxy_ok: boolean;
  proxy_detail: string;
  nanogpt_configured: boolean;
  xai_configured?: boolean;
  runware_configured: boolean;
  default_model: string;
  fast_model: string;
  tts_engine: "audiocpp" | "indextts" | "edge";
  indextts_mode: string;
  indextts_loaded: boolean;
  indextts_warmed_up: boolean;
  gpu_name: string | null;
  vram_used_mb: number | null;
  vram_total_mb: number | null;
  active_jobs_count: number;
  recommended_models: RecommendedModel[];
  edge_voices: { id: string; label: string }[];
  emotion_presets: { id: string; label: string; alpha: number }[];
  spicy_video_models: { id: string; label: string; default_duration: number }[];
}

export interface TTSResponse {
  media_asset: MediaAsset;
  cached: boolean;
  engine_used: string;
  fallback_used: boolean;
  fallback_reason: string | null;
}

export interface PromptEnhanceResponse {
  positive_prompt: string;
  negative_prompt: string;
  suggested_aspect_ratio: string;
  used_llm: boolean;
  model_profile: string;
  recommended_steps: number;
  recommended_cfg_scale: number;
}

export interface LoRAWeightItem {
  air_id: string;
  name?: string;
  weight: number;
}

export interface MediaJob {
  id: string;
  session_id: string | null;
  message_id: string | null;
  swipe_id: string | null;
  source_media_id: string | null;
  job_type: "image_gen" | "video_gen" | "tts_gen";
  provider: string;
  external_task_id: string | null;
  status:
    | "queued"
    | "preparing"
    | "submitting"
    | "polling"
    | "downloading"
    | "completed"
    | "failed"
    | "cancelled";
  progress_pct: number;
  status_message: string;
  elapsed_sec?: number;
  result_media_id: string | null;
  result_media_asset: MediaAsset | null;
  error_message: string | null;
  retry_count: number;
  created_at?: string;
  updated_at?: string;
}

export interface CivitaiResource {
  id: string;
  resource_type: "checkpoint" | "lora" | "vae";
  air_id: string;
  name: string;
  base_model: string;
  default_weight: number;
  trigger_words: string;
  notes: string;
  is_favorite: boolean;
}

export interface VoiceProfile {
  id: string;
  name: string;
  indextts_ref_audio_url: string | null;
  indextts_params: Record<string, unknown>;
  edge_voice_id: string;
  edge_rate: string;
  edge_pitch: string;
  created_at: string;
}

export interface RuntimeSettings {
  nanogpt_api_key_set: boolean;
  nanogpt_api_key_masked: string | null;
  xai_api_key_set?: boolean;
  xai_api_key_masked?: string | null;
  xai_base_url?: string;
  runware_api_key_set: boolean;
  runware_api_key_masked: string | null;
  openrouter_api_key_set: boolean;
  openrouter_api_key_masked: string | null;
  groq_api_key_set: boolean;
  groq_api_key_masked: string | null;
  nanogpt_base_url: string;
  nanogpt_default_model: string;
  nanogpt_fast_model: string;
  outbound_proxy_url: string;
  pin_enabled: boolean;
  indextts_dir: string;
  indextts_preload_on_startup: boolean;
  indextts_idle_unload_seconds: number;
  audiocpp_base_url?: string;
  audiocpp_model?: string;
  audiocpp_voice?: string;
  global_rp_system_prompt?: string;
  default_intimate_prompt?: string;
}

export interface AudioCppInfo {
  reachable: boolean;
  base_url: string;
  active_model: string;
  active_voice: string;
  voice_dir: string;
  models: { id: string; family: string; loaded: boolean }[];
  voices: { id: string; prompt_text: string }[];
  error?: string | null;
}
