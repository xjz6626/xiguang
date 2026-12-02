"""Pydantic v2 API request/response schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


# --- Auth ---
class AuthStatusResponse(BaseModel):
    pin_enabled: bool
    authenticated: bool


class PinUnlockRequest(BaseModel):
    pin: str = Field(..., min_length=1, max_length=64)


# --- Characters & Personas ---
class CharacterCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    nickname: str | None = None
    description: str = ""
    personality: str = ""
    scenario: str = ""
    first_mes: str = ""
    alternate_greetings: list[str] = Field(default_factory=list)
    mes_example: str = ""
    system_prompt: str = ""
    post_history_instructions: str = ""
    tags: list[str] = Field(default_factory=list)
    visual_anchor: dict[str, Any] = Field(default_factory=dict)
    is_pinned: bool = False


class CharacterUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    nickname: str | None = None
    description: str | None = None
    personality: str | None = None
    scenario: str | None = None
    first_mes: str | None = None
    alternate_greetings: list[str] | None = None
    mes_example: str | None = None
    system_prompt: str | None = None
    post_history_instructions: str | None = None
    tags: list[str] | None = None
    default_voice_profile_id: str | None = None
    visual_anchor: dict[str, Any] | None = None
    is_pinned: bool | None = None


class CharacterOut(BaseModel):
    id: str
    name: str
    nickname: str | None = None
    avatar_url: str | None = None
    spec_version: str
    description: str
    personality: str
    scenario: str
    first_mes: str
    alternate_greetings: list[str]
    mes_example: str
    system_prompt: str
    post_history_instructions: str
    creator: str
    character_version: str
    tags: list[str]
    default_voice_profile_id: str | None = None
    visual_anchor: dict[str, Any]
    is_pinned: bool
    session_count: int = 0
    created_at: datetime
    updated_at: datetime


class PersonaCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: str = ""
    is_default: bool = False


class PersonaUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    is_default: bool | None = None


class PersonaOut(BaseModel):
    id: str
    name: str
    avatar_url: str | None = None
    description: str
    is_default: bool
    created_at: datetime
    updated_at: datetime


# --- Sessions, Branches, Messages & Swipes ---
class LLMConfig(BaseModel):
    model: str = "demo/warm-preview"
    temperature: float = Field(default=0.85, ge=0.0, le=2.0)
    top_p: float = Field(default=0.95, ge=0.0, le=1.0)
    max_tokens: int = Field(default=1200, ge=64, le=8192)
    include_status_instruction: bool = True
    inject_runtime_clock: bool = True


class SessionCreate(BaseModel):
    character_id: str
    persona_id: str | None = None
    title: str | None = None
    greeting_index: int = 0
    llm_config: LLMConfig | None = None


class SessionUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    persona_id: str | None = None
    authors_note: str | None = None
    authors_note_depth: int | None = Field(default=None, ge=0, le=20)
    cache_mode: str | None = Field(default=None, pattern="^(strict|classic_st)$")
    llm_config: LLMConfig | None = None


class SessionSummaryOut(BaseModel):
    id: str
    character_id: str
    persona_id: str | None = None
    title: str
    active_leaf_message_id: str | None = None
    authors_note: str
    authors_note_depth: int
    cache_mode: str
    llm_config: dict[str, Any]
    summary_stats: dict[str, Any]
    created_at: datetime
    updated_at: datetime


class MediaAssetOut(BaseModel):
    id: str
    media_type: str
    provider: str
    url: str
    thumbnail_url: str | None = None
    mime_type: str
    width: int | None = None
    height: int | None = None
    duration_sec: float | None = None
    source_media_id: str | None = None
    model_name: str | None = None
    prompt: str | None = None
    params: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class MessageSwipeOut(BaseModel):
    id: str
    message_id: str
    swipe_index: int
    raw_content: str
    think_content: str | None = None
    spoken_text: str | None = None
    visual_cue: str | None = None
    status_json: dict[str, Any] | None = None
    model_name: str | None = None
    prefix_hash: str | None = None
    prompt_tokens: int = 0
    cached_tokens: int = 0
    completion_tokens: int = 0
    cache_hit_ratio: float = 0.0
    estimated_cost_usd: float = 0.0
    finish_reason: str | None = None
    media_assets: list[MediaAssetOut] = Field(default_factory=list)
    created_at: datetime


class MessageNodeOut(BaseModel):
    id: str
    session_id: str
    parent_id: str | None = None
    parent_swipe_id: str | None = None
    role: str
    active_swipe_id: str | None = None
    depth: int
    swipes: list[MessageSwipeOut] = Field(default_factory=list)
    child_count: int = 0
    created_at: datetime


class CompactTreeNodeOut(BaseModel):
    id: str
    parent_id: str | None = None
    parent_swipe_id: str | None = None
    role: str
    depth: int
    preview: str
    swipe_count: int
    active_swipe_index: int
    is_on_active_path: bool = False
    created_at: datetime


class ChatBranchOut(BaseModel):
    id: str
    session_id: str
    name: str
    fork_message_id: str | None = None
    leaf_message_id: str | None = None
    created_at: datetime


class SessionTreeResponse(BaseModel):
    session: SessionSummaryOut
    character: CharacterOut
    persona: PersonaOut | None = None
    active_path: list[MessageNodeOut]
    tree_nodes: list[CompactTreeNodeOut]
    branches: list[ChatBranchOut]


class StreamMessageRequest(BaseModel):
    parent_message_id: str | None = None
    content: str = ""
    regenerate_of_message_id: str | None = None
    llm_overrides: dict[str, Any] | None = None


class StopStreamRequest(BaseModel):
    swipe_id: str


class SwitchSwipeRequest(BaseModel):
    swipe_id: str


class EditSwipeRequest(BaseModel):
    raw_content: str = Field(..., min_length=1)


class ForkBranchRequest(BaseModel):
    from_message_id: str
    branch_name: str = Field(..., min_length=1, max_length=120)


class SwitchLeafRequest(BaseModel):
    leaf_message_id: str


class PromptPreviewResponse(BaseModel):
    zone1_tokens: int
    zone2_tokens: int
    zone3_tokens: int
    total_estimated_tokens: int
    zone1_prefix_hash: str
    cache_breakpoints_applied: int
    cache_mode: str
    constant_lore_names: list[str]
    selective_lore_names: list[str]
    budget_dropped_lore_names: list[str] = Field(default_factory=list)
    warnings: list[str]


# --- Lorebooks (M2) ---
class LorebookEntryCreate(BaseModel):
    name: str = Field(default="新设定条目", max_length=200)
    content: str = ""
    enabled: bool = True
    trigger_mode: str = Field(default="selective", pattern="^(constant|selective)$")
    keys: list[str] = Field(default_factory=list)
    secondary_keys: list[str] = Field(default_factory=list)
    selective_logic: str = Field(default="AND_ANY", pattern="^(AND_ANY|AND_ALL|NOT_ANY|NOT_ALL)$")
    use_regex: bool = False
    case_sensitive: bool = False
    insertion_position: str = Field(default="at_depth", pattern="^(before_char|after_char|at_depth)$")
    insertion_depth: int = Field(default=1, ge=0, le=50)
    insertion_order: int = Field(default=100, ge=-1000, le=10000)
    role: str = Field(default="system", pattern="^(system|user|assistant)$")


class LorebookEntryUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    content: str | None = None
    enabled: bool | None = None
    trigger_mode: str | None = Field(default=None, pattern="^(constant|selective)$")
    keys: list[str] | None = None
    secondary_keys: list[str] | None = None
    selective_logic: str | None = Field(default=None, pattern="^(AND_ANY|AND_ALL|NOT_ANY|NOT_ALL)$")
    use_regex: bool | None = None
    case_sensitive: bool | None = None
    insertion_position: str | None = Field(default=None, pattern="^(before_char|after_char|at_depth)$")
    insertion_depth: int | None = Field(default=None, ge=0, le=50)
    insertion_order: int | None = Field(default=None, ge=-1000, le=10000)
    role: str | None = Field(default=None, pattern="^(system|user|assistant)$")


class LorebookEntryOut(BaseModel):
    id: str
    lorebook_id: str
    uid: int | None = None
    name: str
    content: str
    enabled: bool
    trigger_mode: str
    keys: list[str]
    secondary_keys: list[str]
    selective_logic: str
    use_regex: bool
    case_sensitive: bool
    insertion_position: str
    insertion_depth: int
    insertion_order: int
    role: str
    token_count: int
    warnings: list[str] = Field(default_factory=list)
    updated_at: datetime


class LorebookCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: str = ""
    scan_depth: int = Field(default=6, ge=1, le=50)
    token_budget: int = Field(default=1200, ge=100, le=32000)
    recursive_scanning: bool = False
    is_global: bool = False
    bind_character_id: str | None = None


class LorebookUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    scan_depth: int | None = Field(default=None, ge=1, le=50)
    token_budget: int | None = Field(default=None, ge=100, le=32000)
    recursive_scanning: bool | None = None
    is_global: bool | None = None


class LorebookSummaryOut(BaseModel):
    id: str
    name: str
    description: str
    scan_depth: int
    token_budget: int
    recursive_scanning: bool
    is_global: bool
    source_character_id: str | None = None
    entry_count: int = 0
    constant_count: int = 0
    selective_count: int = 0
    bound_to_character: bool = False
    bound_enabled: bool = False
    created_at: datetime
    updated_at: datetime


class LorebookDetailOut(LorebookSummaryOut):
    entries: list[LorebookEntryOut] = Field(default_factory=list)


class LorebookBindRequest(BaseModel):
    character_id: str
    enabled: bool = True
    detach: bool = False


class LorebookSimulateRequest(BaseModel):
    session_id: str
    sample_text: str = ""


class LorebookMatchedEntryOut(BaseModel):
    id: str
    lorebook_id: str
    lorebook_name: str
    name: str
    trigger_mode: str
    matched_key: str | None = None
    insertion_position: str
    insertion_depth: int
    insertion_order: int
    token_count: int
    content_preview: str


class LorebookSimulateResponse(BaseModel):
    constant_entries: list[LorebookMatchedEntryOut]
    triggered_selective_entries: list[LorebookMatchedEntryOut]
    budget_dropped: list[LorebookMatchedEntryOut]
    total_constant_tokens: int
    total_selective_tokens: int
    zone1_prefix_hash: str
    warnings: list[str]


class CharacterImportResponse(BaseModel):
    character: CharacterOut
    imported_lorebook: LorebookSummaryOut | None = None
    alternate_greetings_count: int = 0
    warnings: list[str] = Field(default_factory=list)


# --- System ---
class SystemStatusResponse(BaseModel):
    app_env: str
    pin_enabled: bool
    proxy_url: str | None
    proxy_ok: bool
    proxy_detail: str
    nanogpt_configured: bool
    xai_configured: bool = False
    runware_configured: bool
    default_model: str
    fast_model: str
    tts_engine: str
    indextts_mode: str = "subprocess"
    indextts_loaded: bool = False
    indextts_warmed_up: bool = False
    gpu_name: str | None = None
    vram_used_mb: int | None = None
    vram_total_mb: int | None = None
    active_jobs_count: int = 0
    recommended_models: list[dict[str, Any]]
    edge_voices: list[dict[str, str]] = Field(default_factory=list)
    emotion_presets: list[dict[str, Any]] = Field(default_factory=list)
    spicy_video_models: list[dict[str, Any]] = Field(default_factory=list)


# --- Media, Voice, Runware & Spicy Video (M3) ---
class TTSRequest(BaseModel):
    swipe_id: str
    engine: str | None = Field(default=None, pattern="^(audiocpp|indextts|edge)$")
    voice_profile_id: str | None = None
    emo_preset: str | None = None
    emo_alpha: float | None = Field(default=None, ge=0.0, le=1.0)
    lang: str | None = Field(default=None, pattern="^(ZH|EN|JA)$")
    text_override: str | None = None
    force_regenerate: bool = False
    allow_fallback: bool = True


class TTSResponse(BaseModel):
    media_asset: MediaAssetOut
    cached: bool = False
    engine_used: str
    emotion_used: str | None = None
    fallback_used: bool = False
    fallback_reason: str | None = None


class PromptEnhanceRequest(BaseModel):
    swipe_id: str
    target_style: str = Field(default="semi_realistic", pattern="^(anime|semi_realistic|realistic)$")
    model_profile: str = Field(
        default="",
        pattern="^(wai_illustrious|pony|z_image_turbo|qwen_image)?$",
    )
    extra_instructions: str = ""


class PromptEnhanceResponse(BaseModel):
    positive_prompt: str
    negative_prompt: str
    suggested_aspect_ratio: str
    used_llm: bool
    model_profile: str = ""
    recommended_steps: int = 28
    recommended_cfg_scale: float = 6.5


class LoRAWeightItem(BaseModel):
    air_id: str
    name: str | None = None
    weight: float = Field(default=0.8, ge=-2.0, le=2.0)


class ImageGenRequest(BaseModel):
    swipe_id: str
    model_air_id: str = Field(..., min_length=1)
    loras: list[LoRAWeightItem] = Field(default_factory=list)
    positive_prompt: str = Field(..., min_length=1)
    negative_prompt: str = ""
    width: int = Field(default=832, ge=256, le=2048)
    height: int = Field(default=1216, ge=256, le=2048)
    steps: int = Field(default=28, ge=1, le=60)
    cfg_scale: float = Field(default=6.5, ge=0.0, le=20.0)
    seed: int | None = None
    reference_mode: str = Field(
        default="img2img",
        pattern="^(none|img2img|ip_adapter|both)$",
    )
    reference_source: str = Field(
        default="character_avatar",
        pattern="^(character_avatar|media_asset)$",
    )
    reference_media_id: str | None = None
    reference_strength: float = Field(default=0.72, ge=0.15, le=0.98)
    ip_adapter_model: str = Field(default="runware:55@2")
    ip_adapter_weight: float = Field(default=0.65, ge=0.1, le=1.5)


class VideoPromptEnhanceRequest(BaseModel):
    source_media_id: str | None = None
    swipe_id: str | None = None
    model: str = "wan-22-spicy"
    extra_instructions: str = ""


class VideoPromptEnhanceResponse(BaseModel):
    motion_prompt: str
    suggested_duration_sec: int = 5
    used_llm: bool = True


class VideoGenRequest(BaseModel):
    source_media_id: str
    swipe_id: str | None = None
    model: str = Field(default="wan-22-spicy", min_length=1, max_length=100)
    motion_prompt: str = Field(..., min_length=1)
    duration_sec: int = Field(default=5, ge=3, le=10)
    aspect_ratio: str | None = None


class MediaJobOut(BaseModel):
    id: str
    session_id: str | None = None
    message_id: str | None = None
    swipe_id: str | None = None
    source_media_id: str | None = None
    job_type: str
    provider: str
    external_task_id: str | None = None
    status: str
    progress_pct: int
    status_message: str
    result_media_id: str | None = None
    result_media_asset: MediaAssetOut | None = None
    error_message: str | None = None
    retry_count: int
    created_at: datetime
    updated_at: datetime
    completed_at: datetime | None = None


class CivitaiResourceCreate(BaseModel):
    resource_type: str = Field(..., pattern="^(checkpoint|lora|vae)$")
    air_id: str = Field(..., min_length=1, max_length=160)
    name: str = Field(..., min_length=1, max_length=200)
    base_model: str = "SDXL"
    default_weight: float = Field(default=0.8, ge=-2.0, le=2.0)
    trigger_words: str = ""
    notes: str = ""
    is_favorite: bool = False


class CivitaiResourceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    base_model: str | None = None
    default_weight: float | None = Field(default=None, ge=-2.0, le=2.0)
    trigger_words: str | None = None
    notes: str | None = None
    is_favorite: bool | None = None


class CivitaiResourceOut(BaseModel):
    id: str
    resource_type: str
    air_id: str
    name: str
    base_model: str
    default_weight: float
    trigger_words: str
    notes: str
    is_favorite: bool


class VoiceProfileCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    edge_voice_id: str = "zh-CN-XiaoyiNeural"
    edge_rate: str = "+0%"
    edge_pitch: str = "+0Hz"
    indextts_params: dict[str, Any] = Field(default_factory=dict)


class VoiceProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    edge_voice_id: str | None = None
    edge_rate: str | None = None
    edge_pitch: str | None = None
    indextts_params: dict[str, Any] | None = None


class VoiceProfileOut(BaseModel):
    id: str
    name: str
    indextts_ref_audio_url: str | None = None
    indextts_params: dict[str, Any] = Field(default_factory=dict)
    edge_voice_id: str
    edge_rate: str
    edge_pitch: str
    created_at: datetime


class TTSEngineSwitchRequest(BaseModel):
    engine: str = Field(..., pattern="^(audiocpp|indextts|edge)$")


class GPUUnloadResponse(BaseModel):
    unloaded: bool
    indextts_loaded: bool
    vram_used_mb: int | None = None
    vram_total_mb: int | None = None


class RuntimeSettingsOut(BaseModel):
    nanogpt_api_key_set: bool
    nanogpt_api_key_masked: str | None = None
    xai_api_key_set: bool = False
    xai_api_key_masked: str | None = None
    xai_base_url: str = "https://api.x.ai/v1"
    runware_api_key_set: bool
    runware_api_key_masked: str | None = None
    openrouter_api_key_set: bool
    openrouter_api_key_masked: str | None = None
    groq_api_key_set: bool
    groq_api_key_masked: str | None = None
    nanogpt_base_url: str
    nanogpt_default_model: str
    nanogpt_fast_model: str
    outbound_proxy_url: str
    pin_enabled: bool
    indextts_dir: str
    indextts_preload_on_startup: bool
    indextts_idle_unload_seconds: int
    audiocpp_base_url: str = "http://127.0.0.1:8080"
    audiocpp_model: str = "index-tts2.5"
    audiocpp_voice: str = "sample"
    global_rp_system_prompt: str = ""
    default_intimate_prompt: str = ""


class RuntimeSettingsUpdate(BaseModel):
    # Secret fields: None = leave unchanged, "" = clear, non-empty = update
    nanogpt_api_key: str | None = None
    xai_api_key: str | None = None
    xai_base_url: str | None = None
    runware_api_key: str | None = None
    openrouter_api_key: str | None = None
    groq_api_key: str | None = None
    app_pin: str | None = None

    nanogpt_base_url: str | None = None
    nanogpt_default_model: str | None = None
    nanogpt_fast_model: str | None = None
    outbound_proxy_url: str | None = None
    indextts_dir: str | None = None
    indextts_preload_on_startup: bool | None = None
    indextts_idle_unload_seconds: int | None = Field(default=None, ge=0, le=86400)
    audiocpp_base_url: str | None = None
    audiocpp_model: str | None = None
    audiocpp_voice: str | None = None
    global_rp_system_prompt: str | None = None
