import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpen,
  GitBranch,
  Search,
  MessageSquarePlus,
  Pencil,
  Pin,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  User,
  UserPlus,
  X,
} from "lucide-react";

import {
  CardImportModal,
  CharacterEditorModal,
  PersonaManagerModal,
} from "@/components/sidebar/CharacterModals";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";
import type { Character, CompactTreeNode } from "@/types";

function buildTreeRenderList(nodes: CompactTreeNode[]) {
  const childrenMap = new Map<string | null, CompactTreeNode[]>();
  for (const n of nodes) {
    const key = n.parent_id ?? null;
    const arr = childrenMap.get(key) ?? [];
    arr.push(n);
    childrenMap.set(key, arr);
  }

  const ordered: { node: CompactTreeNode; indent: number; isForkPoint: boolean }[] = [];
  const visit = (parentId: string | null, indent: number) => {
    const kids = childrenMap.get(parentId) ?? [];
    for (const k of kids) {
      const subKids = childrenMap.get(k.id) ?? [];
      ordered.push({ node: k, indent, isForkPoint: subKids.length > 1 });
      visit(k.id, indent + (kids.length > 1 ? 1 : 0));
    }
  };
  visit(null, 0);
  return ordered;
}

export function LeftSidebar() {
  const {
    leftOpen,
    setLeftOpen,
    characters,
    sessions,
    activeSessionId,
    sessionTree,
    selectSession,
    createNewSession,
    deleteSession,
    createCharacterAndStart,
    switchLeaf,
  } = useWorkspaceStore();

  const [showNewCharModal, setShowNewCharModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showPersonaModal, setShowPersonaModal] = useState(false);
  const [editingCharacter, setEditingCharacter] = useState<Character | null>(null);

  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newFirstMes, setNewFirstMes] = useState("");
  const [creating, setCreating] = useState(false);
  const [characterSearch, setCharacterSearch] = useState("");
  const [characterFilter, setCharacterFilter] = useState("全部");
  const [storiesOpen, setStoriesOpen] = useState(true);
  const [branchTreeOpen, setBranchTreeOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [characterOrder, setCharacterOrder] = useState<string[]>(() => {
    try {
      const saved = window.localStorage.getItem("doai.sidebar.characterOrder");
      const parsed: unknown = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) && parsed.every((id) => typeof id === "string") ? parsed : [];
    } catch {
      return [];
    }
  });
  const [draggedCharacterId, setDraggedCharacterId] = useState<string | null>(null);

  const activeCharId = sessionTree?.character.id ?? characters[0]?.id ?? null;
  const charSessions = sessions.filter((s) => s.character_id === activeCharId);
  const treeItems = buildTreeRenderList(sessionTree?.tree_nodes ?? []);
  const characterFilters = useMemo(() => {
    const tags = Array.from(new Set(characters.flatMap((character) => character.tags))).filter(Boolean);
    return ["全部", "自建角色", "导入", "收藏", ...tags.filter((tag) => tag !== "自建角色")];
  }, [characters]);
  const filteredCharacters = useMemo(() => {
    const query = characterSearch.trim().toLocaleLowerCase();
    const orderedCharacters = [...characters].sort((first, second) => {
      const firstIndex = characterOrder.indexOf(first.id);
      const secondIndex = characterOrder.indexOf(second.id);
      return (firstIndex < 0 ? Number.MAX_SAFE_INTEGER : firstIndex) - (secondIndex < 0 ? Number.MAX_SAFE_INTEGER : secondIndex);
    });
    return orderedCharacters.filter((character) => {
      const matchesFilter = characterFilter === "全部" ||
        (characterFilter === "收藏" ? character.is_pinned :
          characterFilter === "导入" ? !character.tags.includes("自建角色") : character.tags.includes(characterFilter));
      return matchesFilter && (!query || [character.name, ...character.tags].some((value) => value.toLocaleLowerCase().includes(query)));
    });
  }, [characters, characterSearch, characterFilter, characterOrder]);

  const reorderCharacters = (targetId: string) => {
    if (!draggedCharacterId || draggedCharacterId === targetId) return;
    const ids = characters.map((character) => character.id);
    const currentOrder = [...characterOrder, ...ids.filter((id) => !characterOrder.includes(id))];
    const fromIndex = currentOrder.indexOf(draggedCharacterId);
    const toIndex = currentOrder.indexOf(targetId);
    if (fromIndex < 0 || toIndex < 0) return;
    currentOrder.splice(fromIndex, 1);
    currentOrder.splice(toIndex, 0, draggedCharacterId);
    setCharacterOrder(currentOrder);
    try {
      window.localStorage.setItem("doai.sidebar.characterOrder", JSON.stringify(currentOrder));
    } catch {
      // Ordering remains available for this session when storage is unavailable.
    }
    setDraggedCharacterId(null);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "");
      if (event.key === "Escape") {
        setLeftOpen(false);
        setShowNewCharModal(false);
        setShowImportModal(false);
        setShowPersonaModal(false);
        setEditingCharacter(null);
        return;
      }
      if (typing || !(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === "b") {
        event.preventDefault();
        setLeftOpen(!leftOpen);
      } else if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        setLeftOpen(true);
        requestAnimationFrame(() => searchRef.current?.focus());
      } else if (/^[1-9]$/.test(event.key)) {
        const session = charSessions[Number(event.key) - 1];
        if (session) {
          event.preventDefault();
          void selectSession(session.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [charSessions, leftOpen, selectSession, setLeftOpen]);

  const handleSelectCharacter = async (charId: string) => {
    const existing = sessions.find((s) => s.character_id === charId);
    if (existing) {
      await selectSession(existing.id);
    } else {
      await createNewSession(charId);
    }
    if (window.innerWidth < 1024) setLeftOpen(false);
  };

  const handleCreateCharacter = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || creating) return;
    setCreating(true);
    try {
      await createCharacterAndStart({
        name: newName.trim(),
        description: newDesc.trim() || "一位性格细腻、充满故事感的角色。",
        first_mes:
          newFirstMes.trim() ||
          `*柔和的暖光洒在桌面上，${newName.trim()}轻轻抬头望向你。*\n\n“你终于来了，{{user}}。先坐下来歇一会儿吧。”`,
        tags: ["自建角色"],
      });
      setShowNewCharModal(false);
      setNewName("");
      setNewDesc("");
      setNewFirstMes("");
    } finally {
      setCreating(false);
    }
  };

  const sidebarBody = (
    <div className="flex h-full flex-col border-r border-[#EBE2D8] bg-[#F4EFEA]">
      {/* Brand / Header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#EAE0D6] px-4">
        <div className="flex items-center gap-2">
          <span
            className="flex h-7 w-7 items-center justify-center rounded-xl text-white shadow-xs"
            style={{
              background:
                "linear-gradient(135deg, var(--accent) 0%, var(--accent-grad-end) 100%)",
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span className="font-serif text-[15px] font-medium tracking-wide text-[#1F1A17]">
            栖光工坊
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowPersonaModal(true)}
            title="管理我的扮演人设 ({{user}})"
            className="rounded-lg p-1.5 text-[#786B65] transition hover:bg-white/80 hover:text-[var(--accent)]"
          >
            <User className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setLeftOpen(false)}
            className="rounded-lg p-1.5 text-[#8A7D76] hover:bg-black/5 hover:text-[#1F1A17] lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 py-4 space-y-6">
        {/* Character Wall */}
        <section>
          <div className="mb-2.5 flex items-center justify-between px-1">
            <span className="text-[11px] font-medium tracking-wider text-[#8C7F78] uppercase">
              角色墙
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[11px] font-medium text-white transition hover:bg-[var(--accent-hover)]"
                title="导入酒馆 V2 / V3 .png 或 .json 角色卡"
              >
                <Upload className="h-3 w-3" />
                导入卡片
              </button>
              <button
                type="button"
                onClick={() => setShowNewCharModal(true)}
                className="inline-flex items-center gap-1 rounded-full bg-white/85 px-2 py-0.5 text-[11px] font-medium text-[#5E514B] border border-[#E6DCD2] transition hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
                title="手动新建角色"
              >
                <UserPlus className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div className="relative mb-2.5">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#9C8F88]" />
            <input
              type="search"
              aria-label="搜索角色名称或标签"
              value={characterSearch}
              ref={searchRef}
              onChange={(event) => setCharacterSearch(event.target.value)}
              placeholder="搜索角色名称或标签..."
              className="w-full rounded-xl border border-[#E5DBD0] bg-white/80 py-1.5 pl-8 pr-3 text-xs text-[#1F1A17] placeholder:text-[#A49892] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20 transition-shadow duration-150"
            />
          </div>
          <div className="mb-2 flex flex-wrap gap-1">
            {characterFilters.map((filter) => (
              <button key={filter} type="button" onClick={() => setCharacterFilter(filter)} className={cn("rounded-full px-2 py-0.5 text-[10px] transition", characterFilter === filter ? "bg-[var(--accent)] text-white" : "bg-white/70 text-[#786B65] hover:bg-white")}>{filter}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-3">
            {filteredCharacters.map((char) => {
              const isSelected = char.id === activeCharId;
              return (
                <div
                  key={char.id}
                  draggable
                  onDragStart={() => setDraggedCharacterId(char.id)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => { event.preventDefault(); reorderCharacters(char.id); }}
                  onDragEnd={() => setDraggedCharacterId(null)}
                  onClick={() => handleSelectCharacter(char.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && handleSelectCharacter(char.id)}
                  className={cn(
                    "group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border p-2.5 text-left transition",
                    isSelected
                      ? "border-[var(--accent)]/55 bg-white shadow-sm ring-1 ring-[var(--accent-ring)]"
                      : "border-[#E9E0D6] bg-white/75 hover:border-[#D9CCC0] hover:bg-white"
                  )}
                >
                  <div className="relative mb-2 flex h-24 w-full items-center justify-center overflow-hidden rounded-xl bg-[#EFE7DF]">
                    {char.avatar_url ? (
                      <img
                        src={char.avatar_url}
                        alt={char.name}
                        className="privacy-media h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div
                        className="privacy-media flex h-full w-full items-center justify-center font-serif text-2xl font-medium text-white/95"
                        style={{
                          background: isSelected
                            ? "linear-gradient(145deg, var(--accent) 0%, var(--accent-grad-end) 100%)"
                            : "linear-gradient(145deg, #B89D91 0%, #D9C5B8 100%)",
                        }}
                      >
                        {char.name.slice(0, 1)}
                      </div>
                    )}
                    {char.is_pinned && (
                      <span className="absolute left-1.5 top-1.5 rounded-full bg-white/85 p-1 text-[var(--accent)] backdrop-blur-xs">
                        <Pin className="h-2.5 w-2.5" />
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingCharacter(char);
                      }}
                      title="编辑 / 无损导出角色卡"
                      className="absolute right-1.5 top-1.5 rounded-full bg-white/90 p-1 text-[#5F524C] opacity-0 shadow-xs backdrop-blur-xs transition group-hover:opacity-100 hover:text-[var(--accent)]"
                    >
                      <Pencil className="h-2.5 w-2.5" />
                    </button>
                  </div>
                  <span className="privacy-prose truncate text-xs font-medium text-[#1F1A17]">
                    {char.name}
                  </span>
                  <span className="mt-0.5 truncate text-[10px] text-[#9A8E88]">
                    {char.tags[0] ?? `${char.session_count} 篇故事`}
                  </span>
                </div>
              );
            })}
          </div>
          {filteredCharacters.length === 0 && (
            <p className="py-3 text-center text-[11px] text-[#8A7D76]">没有找到匹配的角色</p>
          )}
        </section>

        {/* Stories (Sessions) */}
        {activeCharId && (
          <section>
            <div className="mb-2 flex items-center justify-between px-1">
              <button type="button" aria-expanded={storiesOpen} onClick={() => setStoriesOpen((open) => !open)} className="text-[11px] font-medium tracking-wider text-[#8C7F78] uppercase">
                故事篇章
              </button>
              <button
                type="button"
                onClick={() => createNewSession(activeCharId)}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-[#6B5E57] transition hover:bg-white/80 hover:text-[var(--accent)]"
                title="开启新篇章"
              >
                <MessageSquarePlus className="h-3 w-3" />
                新篇章
              </button>
            </div>
            {storiesOpen && <div className="space-y-1">
              {charSessions.map((sess) => {
                const active = sess.id === activeSessionId;
                return (
                  <div
                    key={sess.id}
                    className={cn(
                      "group flex w-full items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs transition",
                      active
                        ? "bg-white font-medium text-[var(--accent)] shadow-2xs border border-[#EAE0D7]"
                        : "text-[#5C504A] hover:bg-white/60"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        selectSession(sess.id);
                        if (window.innerWidth < 1024) setLeftOpen(false);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left"
                    >
                      <BookOpen className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      <span className="privacy-prose truncate">{sess.title}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (window.confirm(`确定删除篇章「${sess.title}」吗？`)) {
                          await deleteSession(sess.id);
                        }
                      }}
                      title="删除此篇章"
                      className="shrink-0 rounded-lg p-1 text-[#A49892] opacity-70 transition hover:bg-[#FCECEE] hover:text-[#B04558] group-hover:opacity-100"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>}
          </section>
        )}

        {/* Branch Bookmarks & Interactive Tree */}
        {sessionTree && (
          <section>
            <div className="mb-2 flex items-center justify-between px-1">
              <button type="button" onClick={() => setBranchTreeOpen((open) => !open)} aria-expanded={branchTreeOpen} className="inline-flex items-center gap-1 text-[11px] font-medium tracking-wider text-[#8C7F78] uppercase hover:text-[var(--accent)]">
                <GitBranch className="h-3 w-3" />
                剧情分支树 · {branchTreeOpen ? "收起" : "展开"}
              </button>
              <span className="text-[10px] tabular-nums text-[#9C9089]">
                {sessionTree.tree_nodes.length} 节点
              </span>
            </div>

            {sessionTree.branches.length > 0 && (
              <div className="mb-2.5 flex flex-wrap gap-1.5 px-0.5">
                {sessionTree.branches.map((br) => {
                  const isCurrent =
                    br.leaf_message_id === sessionTree.session.active_leaf_message_id;
                  return (
                    <button
                      key={br.id}
                      type="button"
                      onClick={() => br.leaf_message_id && switchLeaf(br.leaf_message_id)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] transition",
                        isCurrent
                          ? "border-[var(--accent)]/50 bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                          : "border-[#E6DCD2] bg-white/80 text-[#6B5E57] hover:border-[var(--accent)]/30"
                      )}
                    >
                      <GitBranch className="h-2.5 w-2.5" />
                      <span className="privacy-prose max-w-[110px] truncate">{br.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {branchTreeOpen && <div className="max-h-[40vh] space-y-1 overflow-y-auto rounded-2xl border border-[#EAE0D6] bg-white/70 p-2">
              {treeItems.map(({ node, indent, isForkPoint }) => (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => switchLeaf(node.id)}
                  style={{ paddingLeft: `${8 + Math.min(indent, 4) * 14}px` }}
                  className={cn(
                    "group flex w-full items-center gap-2 rounded-xl py-1.5 pr-2 text-left text-[11.5px] transition",
                    node.is_on_active_path
                      ? "bg-[var(--accent-soft)]/70 text-[#1F1A17]"
                      : "text-[#8A7D76] hover:bg-[#F5EFEA]"
                  )}
                >
                  <span
                    className={cn(
                      "h-2 w-2 shrink-0 rounded-full",
                      node.id === sessionTree.session.active_leaf_message_id
                        ? "bg-[var(--accent)] ring-3 ring-[var(--accent-ring)]"
                        : node.is_on_active_path
                          ? "bg-[var(--accent)]/65"
                          : "bg-[#CFC3BA]"
                    )}
                  />
                  <span className="shrink-0 text-[10px] font-medium text-[#9A8E88]">
                    {node.role === "assistant" ? "AI" : "我"}
                  </span>
                  <span className="privacy-prose flex-1 truncate">{node.preview}</span>
                  {node.swipe_count > 1 && (
                    <span className="shrink-0 rounded-full bg-[#EFE7DF] px-1.5 py-0.2 text-[9.5px] text-[#786B65]">
                      ×{node.swipe_count}
                    </span>
                  )}
                  {isForkPoint && (
                    <GitBranch className="h-3 w-3 shrink-0 text-[var(--accent)]/75" />
                  )}
                </button>
              ))}
            </div>}
          </section>
        )}
      </div>
    </div>
  );

  return (
    <>
      <AnimatePresence initial={false}>
        {leftOpen && (
          <motion.aside
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 276, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="hidden h-full shrink-0 overflow-hidden lg:block"
          >
            <div className="h-full w-[276px]">{sidebarBody}</div>
          </motion.aside>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {leftOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setLeftOpen(false)}
              className="absolute inset-0 bg-[#1F1A17]/25 backdrop-blur-[2px]"
            />
            <motion.aside
              initial={{ x: -290 }}
              animate={{ x: 0 }}
              exit={{ x: -290 }}
              transition={{ type: "spring", damping: 28, stiffness: 280 }}
              className="relative h-full w-[284px] max-w-[84vw] shadow-xl"
            >
              {sidebarBody}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <CardImportModal open={showImportModal} onClose={() => setShowImportModal(false)} />
      <CharacterEditorModal
        character={editingCharacter}
        onClose={() => setEditingCharacter(null)}
      />
      <PersonaManagerModal open={showPersonaModal} onClose={() => setShowPersonaModal(false)} />

      {/* Quick Create Character Modal */}
      <AnimatePresence>
        {showNewCharModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1A17]/30 p-4 backdrop-blur-[2px]">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="warm-card w-full max-w-md rounded-[24px] p-6"
            >
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-serif text-base font-medium text-[#1F1A17]">
                  创建新角色
                </h2>
                <button
                  type="button"
                  onClick={() => setShowNewCharModal(false)}
                  className="rounded-full p-1 text-[#8A7D76] hover:bg-[#F4EFEA]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <form onSubmit={handleCreateCharacter} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs text-[#6B5E57]">角色名称</label>
                  <input
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="例如：林清晏"
                    className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-sm text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#6B5E57]">核心设定（将锁定在静态缓存区）</label>
                  <textarea
                    rows={3}
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="外貌、身份、性格与互动方式..."
                    className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-sm text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#6B5E57]">开场白（支持 *动作* 与 “台词”）</label>
                  <textarea
                    rows={3}
                    value={newFirstMes}
                    onChange={(e) => setNewFirstMes(e.target.value)}
                    placeholder="*她轻轻推开露台玻璃门...* “今晚风很柔呢，{{user}}。”"
                    className="w-full rounded-xl border border-[#E5DBD0] bg-[#FAF8F5] px-3 py-2 text-sm text-[#1F1A17] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowNewCharModal(false)}
                    className="rounded-full px-4 py-2 text-xs text-[#786B65] hover:bg-[#F4EFEA]"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={creating}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {creating ? "创建中..." : "创建并开篇"}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
