import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  BookMarked,
  Check,
  Download,
  ImagePlus,
  Pin,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  User,
  X,
} from "lucide-react";

import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { Character, CharacterImportResult } from "@/types";

export function CardImportModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { importCharacterCard } = useWorkspaceStore();
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CharacterImportResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await importCharacterCard(file);
      setResult(res);
    } catch (err: any) {
      setError(err?.message ?? "解析失败，请确认文件为标准酒馆 V2 / V3 卡片");
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    handleFile(e.dataTransfer.files?.[0]);
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1A17]/30 p-4 backdrop-blur-[2px]">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            className="warm-card w-full max-w-md rounded-[26px] p-6"
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="font-serif text-base font-medium text-[#1F1A17]">
                  导入酒馆 V2 / V3 角色卡
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setError(null);
                  onClose();
                }}
                className="rounded-full p-1 text-[#8A7D76] hover:bg-[#F4EFEA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              onClick={() => inputRef.current?.click()}
              className={cn(
                "cursor-pointer rounded-2xl border-2 border-dashed p-7 text-center transition",
                dragging
                  ? "border-[var(--accent)] bg-[var(--accent-soft)]/60"
                  : "border-[#E3D8CC] bg-[#FAF7F2] hover:border-[var(--accent)]/50 hover:bg-white"
              )}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".png,.json,image/png,application/json"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
              <div
                className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-xs"
                style={{
                  background:
                    "linear-gradient(135deg, var(--accent) 0%, var(--accent-grad-end) 100%)",
                }}
              >
                <Sparkles className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium text-[#1F1A17]">
                {busy ? "正在无损解码 ccv3 / chara 区块..." : "拖拽或点击选择 .png / .json 角色卡"}
              </p>
              <p className="mt-1 text-xs text-[#8E817A]">
                自动提取立绘、多开场白（转为 Swipes）、内嵌世界书与全部 V3 扩展字段
              </p>
            </div>

            {error && (
              <div className="mt-3.5 rounded-2xl border border-[#F0C8D0] bg-[#FDF2F4] px-3.5 py-2.5 text-xs text-[#A3364B]">
                {error}
              </div>
            )}

            {result && (
              <div className="mt-4 space-y-2.5 rounded-2xl border border-[#DCE8DC] bg-[#F5FAF5] p-3.5 text-xs text-[#345C42]">
                <div className="flex items-center justify-between font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="h-4 w-4" />
                    导入成功：{result.character.name}
                  </span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] uppercase">
                    {result.character.spec_version}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] text-[#4E6E58]">
                  <span>开场白总数：{1 + result.alternate_greetings_count} 条</span>
                  {result.imported_lorebook && (
                    <span className="inline-flex items-center gap-1">
                      <BookMarked className="h-3 w-3" />
                      已自动挂载内嵌世界书（{result.imported_lorebook.entry_count} 条）
                    </span>
                  )}
                </div>
                {result.warnings.length > 0 && (
                  <div className="rounded-xl bg-[#FDF6EE] px-2.5 py-1.5 text-[11px] text-[#9A5326]">
                    {result.warnings.map((w, i) => (
                      <div key={i} className="flex items-start gap-1">
                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setResult(null);
                      onClose();
                    }}
                    className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    进入故事
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function CharacterEditorModal({
  character,
  onClose,
}: {
  character: Character | null;
  onClose: () => void;
}) {
  const { updateCharacter, uploadCharacterAvatar, deleteCharacter } = useWorkspaceStore();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [personality, setPersonality] = useState("");
  const [scenario, setScenario] = useState("");
  const [firstMes, setFirstMes] = useState("");
  const [postHistory, setPostHistory] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [visualTags, setVisualTags] = useState("");
  const [isPinned, setIsPinned] = useState(false);
  const [saving, setSaving] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!character) return;
    setName(character.name);
    setDescription(character.description);
    setPersonality(character.personality);
    setScenario(character.scenario);
    setFirstMes(character.first_mes);
    setPostHistory(character.post_history_instructions);
    setTagsText(character.tags.join(", "));
    setVisualTags(String(character.visual_anchor?.character_tags ?? ""));
    setIsPinned(character.is_pinned);
  }, [character]);

  if (!character) return null;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateCharacter(character.id, {
        name: name.trim() || character.name,
        description,
        personality,
        scenario,
        first_mes: firstMes,
        post_history_instructions: postHistory,
        tags: tagsText
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
        visual_anchor: {
          ...character.visual_anchor,
          character_tags: visualTags.trim(),
        },
        is_pinned: isPinned,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1A17]/30 p-4 backdrop-blur-[2px]">
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        className="warm-card flex max-h-[88vh] w-full max-w-xl flex-col rounded-[26px]"
      >
        <div className="flex items-center justify-between border-b border-[#EFE7DE] px-6 py-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              title="点击更换立绘"
              className="group relative h-12 w-12 overflow-hidden rounded-2xl border border-[#E6DCD2] bg-[#F2EAE2]"
            >
              {character.avatar_url ? (
                <img
                  src={character.avatar_url}
                  alt={character.name}
                  className="privacy-media h-full w-full object-cover"
                />
              ) : (
                <div
                  className="flex h-full w-full items-center justify-center font-serif text-lg text-white"
                  style={{
                    background:
                      "linear-gradient(135deg, var(--accent) 0%, var(--accent-grad-end) 100%)",
                  }}
                >
                  {character.name.slice(0, 1)}
                </div>
              )}
              <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white opacity-0 transition group-hover:opacity-100">
                <ImagePlus className="h-4 w-4" />
              </span>
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) uploadCharacterAvatar(character.id, file);
              }}
            />
            <div>
              <h2 className="font-serif text-base font-medium text-[#1F1A17]">
                编辑角色档案 · {character.name}
              </h2>
              <p className="text-[11px] text-[#8E817A]">
                格式 {character.spec_version.toUpperCase()} · {character.alternate_greetings.length + 1} 条开场白
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <a
              href={api.getCharacterExportUrl(character.id, "png")}
              download
              className="inline-flex items-center gap-1 rounded-full border border-[#E6DCD2] bg-[#FAF8F5] px-2.5 py-1 text-[11px] text-[#5F524C] hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
              title="无损导出为含 ccv3 + chara 双区块的酒馆 PNG 卡片"
            >
              <Download className="h-3 w-3" />
              PNG
            </a>
            <a
              href={api.getCharacterExportUrl(character.id, "json")}
              download
              className="inline-flex items-center gap-1 rounded-full border border-[#E6DCD2] bg-[#FAF8F5] px-2.5 py-1 text-[11px] text-[#5F524C] hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
              title="无损导出为 V3 JSON"
            >
              <Download className="h-3 w-3" />
              JSON
            </a>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full p-1.5 text-[#8A7D76] hover:bg-[#F4EFEA]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto px-6 py-4 space-y-3.5 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[#6B5E57]">角色名</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-sm text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[#6B5E57]">标签（逗号分隔）</label>
              <input
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="暖光私密, 现代都市"
                className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-sm text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[#6B5E57]">角色设定（Description · 锁定于 Zone 1）</label>
            <textarea
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 leading-relaxed text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[#6B5E57]">性格摘要（Personality）</label>
              <textarea
                rows={2}
                value={personality}
                onChange={(e) => setPersonality(e.target.value)}
                className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[#6B5E57]">故事场景（Scenario）</label>
              <textarea
                rows={2}
                value={scenario}
                onChange={(e) => setScenario(e.target.value)}
                className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[#6B5E57]">主开场白（First Message）</label>
            <textarea
              rows={3}
              value={firstMes}
              onChange={(e) => setFirstMes(e.target.value)}
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 leading-relaxed text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-[#6B5E57]">生图视觉锚点标签（Runware 外貌固定词）</label>
            <input
              value={visualTags}
              onChange={(e) => setVisualTags(e.target.value)}
              placeholder="1girl, long dark wavy hair, warm amber eyes, soft indoor lighting..."
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-[#6B5E57]">历史尾部指令（Post-History · 注入 Zone 3）</label>
            <textarea
              rows={2}
              value={postHistory}
              onChange={(e) => setPostHistory(e.target.value)}
              className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between border-t border-[#EFE7DE] pt-3">
            <div className="flex items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#5F524C]">
                <input
                  type="checkbox"
                  checked={isPinned}
                  onChange={(e) => setIsPinned(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <Pin className="h-3.5 w-3.5 text-[var(--accent)]" />
                角色墙置顶
              </label>

              <button
                type="button"
                onClick={async () => {
                  if (window.confirm(`确定删除角色「${character.name}」及其所有故事吗？`)) {
                    await deleteCharacter(character.id);
                    onClose();
                  }
                }}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[#B04558] hover:bg-[#FCECEE]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                删除角色
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full px-4 py-1.5 text-[#786B65] hover:bg-[#F4EFEA]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-full bg-[var(--accent)] px-5 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {saving ? "保存中..." : "保存设定"}
              </button>
            </div>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

export function PersonaManagerModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const {
    personas,
    sessionTree,
    createPersona,
    updatePersona,
    deletePersona,
    updateSessionConfig,
  } = useWorkspaceStore();
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const activePersonaId = sessionTree?.session.persona_id ?? null;

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await createPersona({ name: name.trim(), description: desc.trim(), is_default: isDefault });
    setName("");
    setDesc("");
    setIsDefault(false);
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1A17]/30 p-4 backdrop-blur-[2px]">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            className="warm-card flex max-h-[85vh] w-full max-w-md flex-col rounded-[26px] p-6"
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <User className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="font-serif text-base font-medium text-[#1F1A17]">
                  我的扮演人设（{`{{user}}`}）
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-full p-1 text-[#8A7D76] hover:bg-[#F4EFEA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {personas.map((p) => {
                const isActive = activePersonaId === p.id;
                return (
                <div
                  key={p.id}
                  className={cn(
                    "rounded-2xl border p-3 text-xs transition",
                    isActive
                      ? "border-[var(--accent)]/55 bg-white shadow-2xs"
                      : "border-[#EAE0D6] bg-[#FAF8F5]"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="truncate font-medium text-[#1F1A17]">{p.name}</span>
                      {isActive && (
                        <span className="shrink-0 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] text-white">
                          当前使用
                        </span>
                      )}
                      {p.is_default && (
                        <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] text-[var(--accent)]">
                          默认
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {sessionTree && !isActive && (
                        <button
                          type="button"
                          disabled={switchingId === p.id}
                          onClick={async () => {
                            setSwitchingId(p.id);
                            try {
                              await updateSessionConfig({ persona_id: p.id });
                            } finally {
                              setSwitchingId(null);
                            }
                          }}
                          className="rounded-full border border-[var(--accent)]/40 bg-white px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                        >
                          {switchingId === p.id ? "切换中..." : "用于当前"}
                        </button>
                      )}
                      {!p.is_default && (
                        <button
                          type="button"
                          onClick={() => updatePersona(p.id, { is_default: true })}
                          className="rounded-full px-2 py-0.5 text-[11px] text-[#786B65] hover:bg-white hover:text-[var(--accent)]"
                        >
                          设为默认
                        </button>
                      )}
                      {personas.length > 1 && (
                        <button
                          type="button"
                          onClick={() => deletePersona(p.id)}
                          className="rounded-full p-1 text-[#9A8E88] hover:bg-[#FCECEE] hover:text-[#B04558]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="mt-1.5 m-0 leading-relaxed text-[#786B65]">
                    {p.description || "（无额外人设描述）"}
                  </p>
                </div>
                );
              })}
            </div>

            <form onSubmit={handleAdd} className="mt-4 space-y-2.5 border-t border-[#EFE7DE] pt-4 text-xs">
              <div className="font-medium text-[#4F433D]">新增人设身份</div>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="扮演称呼（替换 {{user}}）"
                className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
              />
              <textarea
                rows={2}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="外貌、性格、与角色的关系背景（注入 Zone 1 静态区）..."
                className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
              />
              <div className="flex items-center justify-between">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#6B5E57]">
                  <input
                    type="checkbox"
                    checked={isDefault}
                    onChange={(e) => setIsDefault(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  设为默认人设
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-4 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
