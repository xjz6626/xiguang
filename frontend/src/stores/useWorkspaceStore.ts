import { create } from "zustand";

import { api, setUnauthorizedHandler, streamSessionMessage } from "@/lib/api";
import { useAudioStore } from "@/stores/useAudioStore";
import { useMediaStore } from "@/stores/useMediaStore";
import type {
  AccentTheme,
  Character,
  CharacterImportResult,
  LorebookDetail,
  LorebookSummary,
  Persona,
  PromptPreview,
  ResolvedTheme,
  SessionSummary,
  SessionTreeResponse,
  SystemStatus,
  ThemeMode,
} from "@/types";

export type RightDrawerTab = "context" | "lorebook" | "studio" | "voice" | "model";

interface StreamingState {
  active: boolean;
  assistantMessageId: string | null;
  swipeId: string | null;
  rawBuffer: string;
  reasoningBuffer: string;
  error: string | null;
}

interface WorkspaceState {
  // Visual & Privacy preferences
  accent: AccentTheme;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  privacyBlur: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
  rightTab: RightDrawerTab;
  galleryOpen: boolean;

  // Auth
  authChecked: boolean;
  pinEnabled: boolean;
  authenticated: boolean;

  // Domain Data
  loading: boolean;
  systemStatus: SystemStatus | null;
  characters: Character[];
  personas: Persona[];
  sessions: SessionSummary[];
  activeSessionId: string | null;
  sessionTree: SessionTreeResponse | null;
  promptPreview: PromptPreview | null;
  lorebooks: LorebookSummary[];
  activeLorebookDetail: LorebookDetail | null;
  streaming: StreamingState;

  // Actions
  setAccent: (accent: AccentTheme) => void;
  setThemeMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
  togglePrivacyBlur: (force?: boolean) => void;
  setLeftOpen: (open: boolean) => void;
  setRightOpen: (open: boolean, tab?: RightDrawerTab) => void;
  setRightTab: (tab: RightDrawerTab) => void;
  setGalleryOpen: (open: boolean) => void;

  bootstrap: () => Promise<void>;
  unlockWithPin: (pin: string) => Promise<void>;
  lockWorkbench: () => Promise<void>;

  refreshSystemStatus: () => Promise<void>;
  loadCharactersAndSessions: (preferredSessionId?: string | null) => Promise<void>;
  selectSession: (sessionId: string) => Promise<void>;
  createNewSession: (characterId: string, title?: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  createCharacterAndStart: (payload: {
    name: string;
    description: string;
    personality?: string;
    scenario?: string;
    first_mes: string;
    tags?: string[];
  }) => Promise<void>;
  importCharacterCard: (file: File) => Promise<CharacterImportResult>;
  updateCharacter: (id: string, payload: Record<string, unknown>) => Promise<void>;
  uploadCharacterAvatar: (id: string, file: File) => Promise<void>;
  deleteCharacter: (id: string) => Promise<void>;
  refreshPersonas: () => Promise<void>;
  createPersona: (payload: { name: string; description: string; is_default?: boolean }) => Promise<void>;
  updatePersona: (id: string, payload: { name?: string; description?: string; is_default?: boolean }) => Promise<void>;
  deletePersona: (id: string) => Promise<void>;

  loadLorebooks: (characterId?: string) => Promise<void>;
  selectLorebook: (lorebookId: string | null) => Promise<void>;
  createLorebook: (payload: {
    name: string;
    description?: string;
    is_global?: boolean;
    bind_character_id?: string | null;
  }) => Promise<LorebookDetail>;
  importLorebookFile: (file: File, characterId?: string | null, isGlobal?: boolean) => Promise<LorebookDetail>;
  toggleLorebookBind: (lorebookId: string, characterId: string, enabled: boolean, detach?: boolean) => Promise<void>;
  deleteLorebook: (lorebookId: string) => Promise<void>;
  createLorebookEntry: (lorebookId: string, payload: Record<string, unknown>) => Promise<void>;
  updateLorebookEntry: (lorebookId: string, entryId: string, payload: Record<string, unknown>) => Promise<void>;
  deleteLorebookEntry: (lorebookId: string, entryId: string) => Promise<void>;

  updateSessionConfig: (payload: Record<string, unknown>) => Promise<void>;
  refreshPromptPreview: (draftText?: string) => Promise<void>;

  sendMessage: (content: string, parentMessageId?: string | null) => Promise<void>;
  regenerateMessage: (assistantMessageId: string) => Promise<void>;
  stopGeneration: () => Promise<void>;
  switchSwipe: (messageId: string, swipeId: string) => Promise<void>;
  editSwipe: (swipeId: string, rawContent: string) => Promise<void>;
  deleteMessage: (messageId: string) => Promise<void>;
  forkBranch: (fromMessageId: string, branchName: string) => Promise<void>;
  switchLeaf: (leafMessageId: string) => Promise<void>;
}

const DEFAULT_TITLE = "栖光 · 私密叙事工作台";
const PRIVACY_TITLE = "阅读笔记 · Reading Notes";

let activeAbortController: AbortController | null = null;

function readInitialAccent(): AccentTheme {
  try {
    const saved = localStorage.getItem("doai_accent");
    if (saved === "terracotta" || saved === "rose") return saved;
  } catch {
    // ignore
  }
  return "rose";
}

function applyAccentToDom(accent: AccentTheme) {
  document.documentElement.dataset.accent = accent;
  try {
    localStorage.setItem("doai_accent", accent);
  } catch {
    // ignore
  }
}

// Keep in sync with the pre-paint script in index.html
const THEME_STORAGE_KEY = "doai_theme";
const THEME_BROWSER_COLORS: Record<ResolvedTheme, string> = {
  light: "#FAF8F5",
  dark: "#141110",
};
const darkSchemeQuery =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;
let themeSwitchTimer: number | undefined;

function readInitialThemeMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
  } catch {
    // ignore
  }
  return "system";
}

function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === "system") return darkSchemeQuery?.matches ? "dark" : "light";
  return mode;
}

function applyThemeToDom(theme: ResolvedTheme, animate: boolean) {
  const root = document.documentElement;
  if (animate) {
    // Cross-fade colors only while switching, so regular hovers stay instant
    root.classList.add("theme-switching");
    window.clearTimeout(themeSwitchTimer);
    themeSwitchTimer = window.setTimeout(() => root.classList.remove("theme-switching"), 320);
  }
  root.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", THEME_BROWSER_COLORS[theme]);
}

function persistThemeMode(mode: ThemeMode) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // ignore
  }
}

function applyPrivacyToDom(enabled: boolean) {
  document.documentElement.dataset.privacyBlur = enabled ? "true" : "false";
  document.title = enabled ? PRIVACY_TITLE : DEFAULT_TITLE;
  if (enabled) {
    // Immediately pause all active audio & video playback
    document.querySelectorAll("audio, video").forEach((el) => {
      try {
        (el as HTMLMediaElement).pause();
      } catch {
        // ignore
      }
    });
  }
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => {
  setUnauthorizedHandler(() => {
    set({ authenticated: false, pinEnabled: true, authChecked: true });
  });

  const initialAccent = readInitialAccent();
  const initialThemeMode = readInitialThemeMode();
  const initialResolvedTheme = resolveTheme(initialThemeMode);
  if (typeof document !== "undefined") {
    applyAccentToDom(initialAccent);
    applyThemeToDom(initialResolvedTheme, false);
  }

  // Follow the OS appearance live while the user is on "system"
  darkSchemeQuery?.addEventListener("change", () => {
    if (get().themeMode !== "system") return;
    const next = resolveTheme("system");
    applyThemeToDom(next, true);
    set({ resolvedTheme: next });
  });

  return {
    accent: initialAccent,
    themeMode: initialThemeMode,
    resolvedTheme: initialResolvedTheme,
    privacyBlur: false,
    leftOpen: typeof window !== "undefined" ? window.innerWidth >= 1024 : true,
    rightOpen: false,
    rightTab: "context",
    galleryOpen: false,

    authChecked: false,
    pinEnabled: false,
    authenticated: false,

    loading: false,
    systemStatus: null,
    characters: [],
    personas: [],
    sessions: [],
    activeSessionId: null,
    sessionTree: null,
    promptPreview: null,
    lorebooks: [],
    activeLorebookDetail: null,
    streaming: {
      active: false,
      assistantMessageId: null,
      swipeId: null,
      rawBuffer: "",
      reasoningBuffer: "",
      error: null,
    },

    setAccent: (accent) => {
      applyAccentToDom(accent);
      set({ accent });
    },

    setThemeMode: (mode) => {
      const resolved = resolveTheme(mode);
      persistThemeMode(mode);
      applyThemeToDom(resolved, resolved !== get().resolvedTheme);
      set({ themeMode: mode, resolvedTheme: resolved });
    },

    toggleTheme: () => {
      get().setThemeMode(get().resolvedTheme === "dark" ? "light" : "dark");
    },

    togglePrivacyBlur: (force) => {
      const next = typeof force === "boolean" ? force : !get().privacyBlur;
      applyPrivacyToDom(next);
      if (next) {
        useAudioStore.getState().stop();
      }
      set({ privacyBlur: next });
    },

    setLeftOpen: (open) => set({ leftOpen: open }),

    setRightOpen: (open, tab) =>
      set((s) => ({ rightOpen: open, rightTab: tab ?? s.rightTab })),

    setRightTab: (tab) => set({ rightTab: tab }),

    setGalleryOpen: (open) => set({ galleryOpen: open }),

    bootstrap: async () => {
      set({ loading: true });
      try {
        const auth = await api.getAuthStatus();
        set({
          authChecked: true,
          pinEnabled: auth.pin_enabled,
          authenticated: auth.authenticated,
        });
        if (auth.authenticated) {
          await Promise.all([
            get().refreshSystemStatus(),
            useMediaStore.getState().loadPresets(),
            get().loadCharactersAndSessions(),
          ]);
        }
      } finally {
        set({ loading: false });
      }
    },

    unlockWithPin: async (pin) => {
      const auth = await api.unlockPin(pin);
      set({
        authChecked: true,
        pinEnabled: auth.pin_enabled,
        authenticated: auth.authenticated,
      });
      if (auth.authenticated) {
        await Promise.all([
          get().refreshSystemStatus(),
          useMediaStore.getState().loadPresets(),
          get().loadCharactersAndSessions(),
        ]);
      }
    },

    lockWorkbench: async () => {
      const auth = await api.lockSession();
      set({
        pinEnabled: auth.pin_enabled,
        authenticated: auth.authenticated,
        sessionTree: null,
      });
    },

    refreshSystemStatus: async () => {
      try {
        const status = await api.getSystemStatus();
        set({ systemStatus: status });
      } catch {
        // ignore transient error
      }
    },

    loadCharactersAndSessions: async (preferredSessionId) => {
      const [characters, personas, sessions] = await Promise.all([
        api.listCharacters(),
        api.listPersonas(),
        api.listSessions(),
      ]);
      set({ characters, personas, sessions });

      const targetId =
        preferredSessionId ??
        get().activeSessionId ??
        sessions[0]?.id ??
        null;

      if (targetId && sessions.some((s) => s.id === targetId)) {
        await get().selectSession(targetId);
      } else if (characters[0]) {
        await get().createNewSession(characters[0].id);
      }
    },

    selectSession: async (sessionId) => {
      set({ activeSessionId: sessionId });
      const tree = await api.getSessionTree(sessionId);
      set({ sessionTree: tree });
      await Promise.all([
        get().refreshPromptPreview(),
        get().loadLorebooks(tree.character.id),
        useMediaStore.getState().loadSessionJobs(sessionId),
      ]);
    },

    createNewSession: async (characterId, title) => {
      const sess = await api.createSession({ character_id: characterId, title });
      const sessions = await api.listSessions();
      set({ sessions });
      await get().selectSession(sess.id);
    },

    deleteSession: async (sessionId) => {
      const targetCharId = get().sessions.find((s) => s.id === sessionId)?.character_id;
      await api.deleteSession(sessionId);
      const [characters, sessions] = await Promise.all([
        api.listCharacters(),
        api.listSessions(),
      ]);
      set({ characters, sessions });
      if (get().activeSessionId === sessionId) {
        const nextForChar = targetCharId
          ? sessions.find((s) => s.character_id === targetCharId)
          : undefined;
        const fallback = nextForChar ?? sessions[0];
        if (fallback) {
          await get().selectSession(fallback.id);
        } else {
          set({ activeSessionId: null, sessionTree: null, promptPreview: null });
        }
      }
    },

    createCharacterAndStart: async (payload) => {
      const char = await api.createCharacter(payload);
      const sess = await api.createSession({ character_id: char.id });
      const [characters, sessions] = await Promise.all([
        api.listCharacters(),
        api.listSessions(),
      ]);
      set({ characters, sessions });
      await get().selectSession(sess.id);
    },

    importCharacterCard: async (file) => {
      const result = await api.importCharacterCard(file);
      const sess = await api.createSession({ character_id: result.character.id });
      const [characters, sessions] = await Promise.all([
        api.listCharacters(),
        api.listSessions(),
      ]);
      set({ characters, sessions });
      await get().selectSession(sess.id);
      return result;
    },

    updateCharacter: async (id, payload) => {
      await api.updateCharacter(id, payload);
      const characters = await api.listCharacters();
      set({ characters });
      const sid = get().activeSessionId;
      if (sid && get().sessionTree?.character.id === id) {
        await get().selectSession(sid);
      }
    },

    uploadCharacterAvatar: async (id, file) => {
      await api.uploadCharacterAvatar(id, file);
      const characters = await api.listCharacters();
      set({ characters });
      const sid = get().activeSessionId;
      if (sid && get().sessionTree?.character.id === id) {
        await get().selectSession(sid);
      }
    },

    deleteCharacter: async (id) => {
      await api.deleteCharacter(id);
      const [characters, sessions] = await Promise.all([
        api.listCharacters(),
        api.listSessions(),
      ]);
      set({ characters, sessions });
      if (get().sessionTree?.character.id === id) {
        const nextSession = sessions[0];
        if (nextSession) {
          await get().selectSession(nextSession.id);
        } else {
          set({ activeSessionId: null, sessionTree: null, promptPreview: null });
        }
      }
    },

    refreshPersonas: async () => {
      const personas = await api.listPersonas();
      set({ personas });
    },

    createPersona: async (payload) => {
      await api.createPersona(payload);
      await get().refreshPersonas();
    },

    updatePersona: async (id, payload) => {
      await api.updatePersona(id, payload);
      await get().refreshPersonas();
      const sid = get().activeSessionId;
      if (sid && get().sessionTree?.session.persona_id === id) {
        await get().selectSession(sid);
      }
    },

    deletePersona: async (id) => {
      await api.deletePersona(id);
      await get().refreshPersonas();
    },

    loadLorebooks: async (characterId) => {
      const cid = characterId ?? get().sessionTree?.character.id;
      const lorebooks = await api.listLorebooks(cid);
      set({ lorebooks });
      const activeId = get().activeLorebookDetail?.id;
      if (activeId && lorebooks.some((b) => b.id === activeId)) {
        const detail = await api.getLorebookDetail(activeId, cid);
        set({ activeLorebookDetail: detail });
      }
    },

    selectLorebook: async (lorebookId) => {
      if (!lorebookId) {
        set({ activeLorebookDetail: null });
        return;
      }
      const cid = get().sessionTree?.character.id;
      const detail = await api.getLorebookDetail(lorebookId, cid);
      set({ activeLorebookDetail: detail });
    },

    createLorebook: async (payload) => {
      const detail = await api.createLorebook(payload);
      await get().loadLorebooks();
      set({ activeLorebookDetail: detail });
      await get().refreshPromptPreview();
      return detail;
    },

    importLorebookFile: async (file, characterId, isGlobal = false) => {
      const detail = await api.importLorebookJson(file, characterId, isGlobal);
      await get().loadLorebooks(characterId ?? undefined);
      set({ activeLorebookDetail: detail });
      await get().refreshPromptPreview();
      return detail;
    },

    toggleLorebookBind: async (lorebookId, characterId, enabled, detach = false) => {
      await api.bindLorebook(lorebookId, characterId, enabled, detach);
      await Promise.all([
        get().loadLorebooks(characterId),
        get().refreshPromptPreview(),
      ]);
    },

    deleteLorebook: async (lorebookId) => {
      await api.deleteLorebook(lorebookId);
      if (get().activeLorebookDetail?.id === lorebookId) {
        set({ activeLorebookDetail: null });
      }
      await Promise.all([
        get().loadLorebooks(),
        get().refreshPromptPreview(),
      ]);
    },

    createLorebookEntry: async (lorebookId, payload) => {
      await api.createLorebookEntry(lorebookId, payload);
      await Promise.all([
        get().selectLorebook(lorebookId),
        get().loadLorebooks(),
        get().refreshPromptPreview(),
      ]);
    },

    updateLorebookEntry: async (lorebookId, entryId, payload) => {
      await api.updateLorebookEntry(lorebookId, entryId, payload);
      await Promise.all([
        get().selectLorebook(lorebookId),
        get().loadLorebooks(),
        get().refreshPromptPreview(),
      ]);
    },

    deleteLorebookEntry: async (lorebookId, entryId) => {
      await api.deleteLorebookEntry(lorebookId, entryId);
      await Promise.all([
        get().selectLorebook(lorebookId),
        get().loadLorebooks(),
        get().refreshPromptPreview(),
      ]);
    },

    updateSessionConfig: async (payload) => {
      const sessionId = get().activeSessionId;
      if (!sessionId) return;
      await api.updateSession(sessionId, payload);
      const sessions = await api.listSessions();
      set({ sessions });
      await get().selectSession(sessionId);
    },

    refreshPromptPreview: async (draftText = "") => {
      const sessionId = get().activeSessionId;
      if (!sessionId) return;
      try {
        const preview = await api.getPromptPreview(sessionId, draftText);
        set({ promptPreview: preview });
      } catch {
        // ignore
      }
    },

    sendMessage: async (content, parentMessageId) => {
      const sessionId = get().activeSessionId;
      const tree = get().sessionTree;
      if (!sessionId || !tree || get().streaming.active) return;

      const trimmed = content.trim();
      if (!trimmed) return;

      const parentId =
        parentMessageId !== undefined
          ? parentMessageId
          : tree.session.active_leaf_message_id;

      activeAbortController = new AbortController();
      set({
        streaming: {
          active: true,
          assistantMessageId: null,
          swipeId: null,
          rawBuffer: "",
          reasoningBuffer: "",
          error: null,
        },
      });

      try {
        await streamSessionMessage(
          sessionId,
          { parent_message_id: parentId, content: trimmed },
          {
            onInit: async (init) => {
              set((s) => ({
                streaming: {
                  ...s.streaming,
                  assistantMessageId: init.assistant_message_id,
                  swipeId: init.swipe_id,
                },
              }));
              // Pull updated tree so the user bubble & empty assistant placeholder mount cleanly
              const updatedTree = await api.getSessionTree(sessionId);
              set({ sessionTree: updatedTree });
            },
            onReasoningDelta: (delta) => {
              set((s) => ({
                streaming: {
                  ...s.streaming,
                  reasoningBuffer: s.streaming.reasoningBuffer + delta,
                },
              }));
            },
            onContentDelta: (delta) => {
              set((s) => ({
                streaming: {
                  ...s.streaming,
                  rawBuffer: s.streaming.rawBuffer + delta,
                },
              }));
            },
            onDone: async () => {
              set({
                streaming: {
                  active: false,
                  assistantMessageId: null,
                  swipeId: null,
                  rawBuffer: "",
                  reasoningBuffer: "",
                  error: null,
                },
              });
              const [updatedTree, sessions] = await Promise.all([
                api.getSessionTree(sessionId),
                api.listSessions(),
              ]);
              set({ sessionTree: updatedTree, sessions });
              await get().refreshPromptPreview();
            },
            onError: async (err) => {
              set((s) => ({
                streaming: {
                  ...s.streaming,
                  active: false,
                  error: err.message,
                },
              }));
              const updatedTree = await api.getSessionTree(sessionId).catch(() => null);
              if (updatedTree) set({ sessionTree: updatedTree });
            },
          },
          activeAbortController.signal
        );
      } catch (e: any) {
        if (e?.name !== "AbortError") {
          set((s) => ({
            streaming: {
              ...s.streaming,
              active: false,
              error: e?.message ?? "流式连接意外断开",
            },
          }));
        }
      } finally {
        activeAbortController = null;
        if (get().streaming.active) {
          set((s) => ({ streaming: { ...s.streaming, active: false } }));
        }
      }
    },

    regenerateMessage: async (assistantMessageId) => {
      const sessionId = get().activeSessionId;
      if (!sessionId || get().streaming.active) return;

      activeAbortController = new AbortController();
      set({
        streaming: {
          active: true,
          assistantMessageId,
          swipeId: null,
          rawBuffer: "",
          reasoningBuffer: "",
          error: null,
        },
      });

      try {
        await streamSessionMessage(
          sessionId,
          { regenerate_of_message_id: assistantMessageId },
          {
            onInit: async (init) => {
              set((s) => ({
                streaming: {
                  ...s.streaming,
                  assistantMessageId: init.assistant_message_id,
                  swipeId: init.swipe_id,
                },
              }));
              const updatedTree = await api.getSessionTree(sessionId);
              set({ sessionTree: updatedTree });
            },
            onReasoningDelta: (delta) => {
              set((s) => ({
                streaming: {
                  ...s.streaming,
                  reasoningBuffer: s.streaming.reasoningBuffer + delta,
                },
              }));
            },
            onContentDelta: (delta) => {
              set((s) => ({
                streaming: {
                  ...s.streaming,
                  rawBuffer: s.streaming.rawBuffer + delta,
                },
              }));
            },
            onDone: async () => {
              set({
                streaming: {
                  active: false,
                  assistantMessageId: null,
                  swipeId: null,
                  rawBuffer: "",
                  reasoningBuffer: "",
                  error: null,
                },
              });
              const updatedTree = await api.getSessionTree(sessionId);
              set({ sessionTree: updatedTree });
              await get().refreshPromptPreview();
            },
            onError: async (err) => {
              set((s) => ({
                streaming: { ...s.streaming, active: false, error: err.message },
              }));
              const updatedTree = await api.getSessionTree(sessionId).catch(() => null);
              if (updatedTree) set({ sessionTree: updatedTree });
            },
          },
          activeAbortController.signal
        );
      } finally {
        activeAbortController = null;
        if (get().streaming.active) {
          set((s) => ({ streaming: { ...s.streaming, active: false } }));
        }
      }
    },

    stopGeneration: async () => {
      const { activeSessionId, streaming } = get();
      if (activeSessionId && streaming.swipeId) {
        await api.stopStream(activeSessionId, streaming.swipeId).catch(() => {});
      }
      activeAbortController?.abort();
      activeAbortController = null;
      set((s) => ({ streaming: { ...s.streaming, active: false } }));
      if (activeSessionId) {
        const updatedTree = await api.getSessionTree(activeSessionId).catch(() => null);
        if (updatedTree) set({ sessionTree: updatedTree });
      }
    },

    switchSwipe: async (messageId, swipeId) => {
      const sessionId = get().activeSessionId;
      if (!sessionId) return;
      await api.switchActiveSwipe(messageId, swipeId);
      await get().selectSession(sessionId);
    },

    editSwipe: async (swipeId, rawContent) => {
      const sessionId = get().activeSessionId;
      if (!sessionId) return;
      await api.editSwipe(swipeId, rawContent);
      await get().selectSession(sessionId);
    },

    deleteMessage: async (messageId) => {
      const sessionId = get().activeSessionId;
      if (!sessionId) return;
      await api.deleteMessage(messageId);
      await get().selectSession(sessionId);
    },

    forkBranch: async (fromMessageId, branchName) => {
      const sessionId = get().activeSessionId;
      if (!sessionId) return;
      await api.forkBranch(sessionId, fromMessageId, branchName);
      await get().selectSession(sessionId);
    },

    switchLeaf: async (leafMessageId) => {
      const sessionId = get().activeSessionId;
      if (!sessionId) return;
      await api.switchLeaf(sessionId, leafMessageId);
      await get().selectSession(sessionId);
    },
  };
});
