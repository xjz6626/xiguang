import { useEffect, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  PlugZap,
  Save,
  Shield,
  Trash2,
} from "lucide-react";

import { api } from "@/lib/api";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { RuntimeSettings } from "@/types";

export function ApiSettingsCard() {
  const { refreshSystemStatus } = useWorkspaceStore();
  const [current, setCurrent] = useState<RuntimeSettings | null>(null);

  // Secret draft inputs (empty string = leave untouched; explicit clear button wipes)
  const [nanogptKey, setNanogptKey] = useState("");
  const [xaiKey, setXaiKey] = useState("");
  const [runwareKey, setRunwareKey] = useState("");
  const [pinDraft, setPinDraft] = useState("");
  const [showSecrets, setShowSecrets] = useState(false);

  // Non-secret editable fields
  const [nanogptBaseUrl, setNanogptBaseUrl] = useState("https://nano-gpt.com/api/v1");
  const [xaiBaseUrl, setXaiBaseUrl] = useState("https://api.x.ai/v1");
  const [fastModel, setFastModel] = useState("deepseek/deepseek-v4.1-flash-uncensored");
  const [proxyUrl, setProxyUrl] = useState("http://127.0.0.1:7897");
  const [idleUnloadSec, setIdleUnloadSec] = useState(600);
  const [preloadOnStartup, setPreloadOnStartup] = useState(false);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testingXai, setTestingXai] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const loadSettings = async () => {
    try {
      const data = await api.getRuntimeSettings();
      setCurrent(data);
      setNanogptBaseUrl(data.nanogpt_base_url);
      if (data.xai_base_url) setXaiBaseUrl(data.xai_base_url);
      setFastModel(data.nanogpt_fast_model);
      setProxyUrl(data.outbound_proxy_url);
      setIdleUnloadSec(data.indextts_idle_unload_seconds);
      setPreloadOnStartup(data.indextts_preload_on_startup);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        nanogpt_base_url: nanogptBaseUrl.trim(),
        xai_base_url: xaiBaseUrl.trim() || "https://api.x.ai/v1",
        nanogpt_fast_model: fastModel.trim(),
        outbound_proxy_url: proxyUrl.trim(),
        indextts_idle_unload_seconds: Math.max(0, Number(idleUnloadSec) || 0),
        indextts_preload_on_startup: preloadOnStartup,
      };
      if (nanogptKey.trim()) payload.nanogpt_api_key = nanogptKey.trim();
      if (xaiKey.trim()) payload.xai_api_key = xaiKey.trim();
      if (runwareKey.trim()) payload.runware_api_key = runwareKey.trim();
      if (pinDraft.trim()) payload.app_pin = pinDraft.trim();

      const updated = await api.updateRuntimeSettings(payload);
      setCurrent(updated);
      setNanogptKey("");
      setXaiKey("");
      setRunwareKey("");
      setPinDraft("");
      await refreshSystemStatus();
      setFeedback({ ok: true, text: "已保存至 SQLite 并立即生效（无需重启服务）" });
    } catch (err: any) {
      setFeedback({ ok: false, text: err?.message ?? "保存配置失败" });
    } finally {
      setSaving(false);
    }
  };

  const handleClearSecret = async (
    field: "nanogpt_api_key" | "xai_api_key" | "runware_api_key" | "app_pin"
  ) => {
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await api.updateRuntimeSettings({ [field]: "" });
      setCurrent(updated);
      await refreshSystemStatus();
      setFeedback({ ok: true, text: "已清除该密钥并立即生效" });
    } finally {
      setSaving(false);
    }
  };

  const handleTestNanoGPT = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      if (nanogptKey.trim()) {
        const updated = await api.updateRuntimeSettings({
          nanogpt_api_key: nanogptKey.trim(),
          nanogpt_base_url: nanogptBaseUrl.trim(),
        });
        setCurrent(updated);
        setNanogptKey("");
        await refreshSystemStatus();
      }
      const res = await api.testNanoGPT();
      setFeedback({ ok: res.ok, text: res.message });
    } catch (err: any) {
      setFeedback({ ok: false, text: err?.message ?? "测试失败" });
    } finally {
      setTesting(false);
    }
  };

  const handleTestXai = async () => {
    setTestingXai(true);
    setFeedback(null);
    try {
      if (xaiKey.trim() || xaiBaseUrl.trim() !== (current?.xai_base_url || "https://api.x.ai/v1")) {
        const patch: Record<string, unknown> = {
          xai_base_url: xaiBaseUrl.trim() || "https://api.x.ai/v1",
        };
        if (xaiKey.trim()) patch.xai_api_key = xaiKey.trim();
        const updated = await api.updateRuntimeSettings(patch);
        setCurrent(updated);
        setXaiKey("");
        await refreshSystemStatus();
      }
      const res = await api.testXai();
      setFeedback({ ok: res.ok, text: res.message });
    } catch (err: any) {
      setFeedback({ ok: false, text: err?.message ?? "测试 xAI 失败" });
    } finally {
      setTestingXai(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="warm-card rounded-2xl p-4 space-y-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#1F1A17]">
          <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" />
          API 密钥、代理与 PIN 锁（热生效）
        </span>
        <button
          type="button"
          onClick={() => setShowSecrets((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] text-[#8A7D76] hover:text-[#1F1A17]"
        >
          {showSecrets ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          {showSecrets ? "隐藏" : "明文"}
        </button>
      </div>

      {/* NanoGPT API Key */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#5F524C]">NanoGPT API Key（对话 + 画词 + Spicy 视频）</span>
          <div className="flex items-center gap-1.5">
            {current?.nanogpt_api_key_set && (
              <>
                <span className="font-mono text-[10px] text-[#3E7B5A]">
                  {current.nanogpt_api_key_masked}
                </span>
                <button
                  type="button"
                  onClick={() => handleClearSecret("nanogpt_api_key")}
                  title="清除已保存的 NanoGPT Key"
                  className="text-[#A49892] hover:text-[#B04558]"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </>
            )}
          </div>
        </div>
        <div className="flex gap-1.5">
          <input
            type={showSecrets ? "text" : "password"}
            value={nanogptKey}
            onChange={(e) => setNanogptKey(e.target.value)}
            placeholder={
              current?.nanogpt_api_key_set
                ? "留空保持现有密钥不变，输入则覆盖..."
                : "粘贴 NanoGPT API Key..."
            }
            className="flex-1 rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-1.5 font-mono text-[11.5px] text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="button"
            onClick={handleTestNanoGPT}
            disabled={testing}
            title="经本地代理测试 NanoGPT 连通性"
            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#E5DBD0] bg-white px-2.5 py-1 text-[11px] text-[#5F524C] hover:border-[var(--accent)]/40 hover:text-[var(--accent)] disabled:opacity-50"
          >
            {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <PlugZap className="h-3 w-3" />}
            测试
          </button>
        </div>
      </div>

      {/* xAI Grok API Key (Dedicated Direct Provider) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#5F524C]">Grok / xAI API Key（独立接口 · 对话 &amp; 画词润色）</span>
          <div className="flex items-center gap-1.5">
            {current?.xai_api_key_set && (
              <>
                <span className="font-mono text-[10px] text-[#3E7B5A]">
                  {current.xai_api_key_masked}
                </span>
                <button
                  type="button"
                  onClick={() => handleClearSecret("xai_api_key")}
                  title="清除已保存的 xAI Grok Key"
                  className="text-[#A49892] hover:text-[#B04558]"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </>
            )}
          </div>
        </div>
        <div className="flex gap-1.5">
          <input
            type={showSecrets ? "text" : "password"}
            value={xaiKey}
            onChange={(e) => setXaiKey(e.target.value)}
            placeholder={
              current?.xai_api_key_set
                ? "留空保持现有 Grok Key 不变，输入则覆盖..."
                : "粘贴 xAI API Key（xai-...）"
            }
            className="flex-1 rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-1.5 font-mono text-[11.5px] text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="button"
            onClick={handleTestXai}
            disabled={testingXai}
            title="经本地代理测试 xAI Grok 连通性"
            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#E5DBD0] bg-white px-2.5 py-1 text-[11px] text-[#5F524C] hover:border-[var(--accent)]/40 hover:text-[var(--accent)] disabled:opacity-50"
          >
            {testingXai ? <Loader2 className="h-3 w-3 animate-spin" /> : <PlugZap className="h-3 w-3" />}
            测试
          </button>
        </div>
        <input
          value={xaiBaseUrl}
          onChange={(e) => setXaiBaseUrl(e.target.value)}
          placeholder="https://api.x.ai/v1"
          className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-1 font-mono text-[10.5px] text-[#6B5E57] focus:border-[var(--accent)] focus:outline-none"
        />
      </div>

      {/* Runware API Key */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#5F524C]">Runware API Key（Civitai 大模型 + LoRA 生图）</span>
          <div className="flex items-center gap-1.5">
            {current?.runware_api_key_set && (
              <>
                <span className="font-mono text-[10px] text-[#3E7B5A]">
                  {current.runware_api_key_masked}
                </span>
                <button
                  type="button"
                  onClick={() => handleClearSecret("runware_api_key")}
                  title="清除已保存的 Runware Key"
                  className="text-[#A49892] hover:text-[#B04558]"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </>
            )}
          </div>
        </div>
        <input
          type={showSecrets ? "text" : "password"}
          value={runwareKey}
          onChange={(e) => setRunwareKey(e.target.value)}
          placeholder={
            current?.runware_api_key_set
              ? "留空保持现有密钥不变，输入则覆盖..."
              : "粘贴 Runware API Key..."
          }
          className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-1.5 font-mono text-[11.5px] text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
        />
      </div>

      {/* Proxy & Fast Model */}
      <div className="grid grid-cols-2 gap-2 pt-0.5">
        <div className="space-y-1">
          <span className="block text-[11px] text-[#5F524C]">外部 API 代理</span>
          <input
            value={proxyUrl}
            onChange={(e) => setProxyUrl(e.target.value)}
            placeholder="http://127.0.0.1:7897"
            className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-1.5 font-mono text-[11px]"
          />
        </div>
        <div className="space-y-1">
          <span className="block text-[11px] text-[#5F524C]">画词润色模型（支持 xai/grok...）</span>
          <input
            value={fastModel}
            onChange={(e) => setFastModel(e.target.value)}
            placeholder="xai/grok-4-fast-non-reasoning"
            className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-1.5 font-mono text-[11px]"
          />
        </div>
      </div>

      {/* Built-in PIN Lock & IndexTTS Idle */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1 text-[#5F524C]">
              <Shield className="h-3 w-3 text-[var(--accent)]" />
              PIN 锁
            </span>
            {current?.pin_enabled && (
              <button
                type="button"
                onClick={() => handleClearSecret("app_pin")}
                className="text-[10px] text-[#B04558] hover:underline"
              >
                关闭 PIN
              </button>
            )}
          </div>
          <input
            type={showSecrets ? "text" : "password"}
            inputMode="numeric"
            value={pinDraft}
            onChange={(e) => setPinDraft(e.target.value)}
            placeholder={current?.pin_enabled ? "已开启 (输入新 PIN)" : "设置数字 PIN"}
            className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-1.5 text-[11px]"
          />
        </div>

        <div className="space-y-1">
          <span className="block text-[11px] text-[#5F524C]">显存自动释放 (秒, 0常驻)</span>
          <input
            type="number"
            min={0}
            max={86400}
            value={idleUnloadSec}
            onChange={(e) => setIdleUnloadSec(parseInt(e.target.value || "0", 10))}
            className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-2.5 py-1.5 text-[11px]"
          />
        </div>
      </div>

      <label className="flex cursor-pointer items-center justify-between text-[11px] text-[#5F524C]">
        <span>启动服务时自动预热 IndexTTS-2.5</span>
        <input
          type="checkbox"
          checked={preloadOnStartup}
          onChange={(e) => setPreloadOnStartup(e.target.checked)}
          className="h-3.5 w-3.5 accent-[var(--accent)]"
        />
      </label>

      {feedback && (
        <div
          className={
            feedback.ok
              ? "flex items-center gap-1.5 rounded-xl bg-[#F0F8F2] px-3 py-1.5 text-[11px] text-[#2F6E49]"
              : "rounded-xl bg-[#FDF2F4] px-3 py-1.5 text-[11px] text-[#A3364B]"
          }
        >
          {feedback.ok && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={saving}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] py-2 font-medium text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
      >
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
        保存配置（立即生效）
      </button>
    </form>
  );
}
