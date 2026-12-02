import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Eye } from "lucide-react";

import { ChatStage } from "@/components/chat/ChatStage";
import { RightWorkbenchDrawer } from "@/components/drawer/RightWorkbenchDrawer";
import { PinLockScreen } from "@/components/layout/PinLockScreen";
import { TopHeader } from "@/components/layout/TopHeader";
import { GalleryModal } from "@/components/media/GalleryModal";
import { MediaLightbox } from "@/components/media/MediaLightbox";
import { LeftSidebar } from "@/components/sidebar/LeftSidebar";
import { useMediaStore } from "@/stores/useMediaStore";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export default function App() {
  const {
    authChecked,
    authenticated,
    privacyBlur,
    togglePrivacyBlur,
    galleryOpen,
    setGalleryOpen,
    setLeftOpen,
    setRightOpen,
    bootstrap,
  } = useWorkspaceStore();

  const lastEscTimeRef = useRef<number>(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // Global Real-Time Event SSE Stream (media jobs progress, completion, GPU VRAM updates)
  useEffect(() => {
    if (!authenticated) return;
    const es = new EventSource("/api/v1/events/stream", { withCredentials: true });

    const onJobUpdate = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        useMediaStore.getState().upsertJobFromSSE(data);
      } catch {
        // ignore malformed event
      }
    };

    const onJobCompleted = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        useMediaStore.getState().upsertJobFromSSE({
          ...data,
          status: "completed",
          progress_pct: 100,
          result_media_asset: data.media_asset,
        });
        const ws = useWorkspaceStore.getState();
        if (ws.activeSessionId && (!data.session_id || data.session_id === ws.activeSessionId)) {
          ws.selectSession(ws.activeSessionId);
        }
      } catch {
        // ignore
      }
    };

    const onGpuStatus = () => {
      useWorkspaceStore.getState().refreshSystemStatus();
    };

    es.addEventListener("media_job_update", onJobUpdate);
    es.addEventListener("media_job_completed", onJobCompleted);
    es.addEventListener("gpu_status", onGpuStatus);

    return () => {
      es.close();
    };
  }, [authenticated]);

  // Mobile Left-Edge Touch Swipe Gesture -> Open/Close Left Drawer smoothly
  useEffect(() => {
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      touchStartRef.current = { x: t.clientX, y: t.clientY };
    };
    const onTouchEnd = (e: TouchEvent) => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      if (!start || e.changedTouches.length !== 1 || window.innerWidth >= 1024) return;
      const end = e.changedTouches[0];
      const dx = end.clientX - start.x;
      const dy = Math.abs(end.clientY - start.y);
      if (dy > 55) return;
      if (start.x <= 32 && dx >= 58) {
        setLeftOpen(true);
      } else if (dx <= -70 && useWorkspaceStore.getState().leftOpen) {
        setLeftOpen(false);
      } else if (start.x >= window.innerWidth - 32 && dx <= -58) {
        setRightOpen(true);
      }
    };
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [setLeftOpen, setRightOpen]);

  // Global Boss Key listener: Alt+P or rapid double-Esc (< 380ms)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "p" || e.key === "P")) {
        e.preventDefault();
        togglePrivacyBlur();
        return;
      }
      if (e.key === "Escape") {
        const target = e.target as HTMLElement | null;
        if (target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "")) return;
        if (useMediaStore.getState().lightboxAsset) {
          useMediaStore.getState().setLightboxAsset(null);
          return;
        }
        if (useWorkspaceStore.getState().galleryOpen) {
          useWorkspaceStore.getState().setGalleryOpen(false);
          return;
        }
        if (useWorkspaceStore.getState().rightOpen) {
          useWorkspaceStore.getState().setRightOpen(false);
          return;
        }
        if (useWorkspaceStore.getState().leftOpen) {
          useWorkspaceStore.getState().setLeftOpen(false);
          return;
        }
        const now = Date.now();
        if (now - lastEscTimeRef.current < 380) {
          e.preventDefault();
          togglePrivacyBlur();
          lastEscTimeRef.current = 0;
        } else {
          lastEscTimeRef.current = now;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePrivacyBlur]);

  if (!authChecked) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#FAF8F5]">
        <div className="flex items-center gap-2.5 text-sm text-[#8A7D76]">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
          <span className="font-serif">正在唤醒栖光工作台...</span>
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return <PinLockScreen />;
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#FAF8F5] text-[#1F1A17]">
      <LeftSidebar />

      <main className="flex min-w-0 flex-1 flex-col">
        <TopHeader />
        <ChatStage />
      </main>

      <RightWorkbenchDrawer />
      <MediaLightbox />
      <GalleryModal open={galleryOpen} onClose={() => setGalleryOpen(false)} />

      <AnimatePresence>
        {privacyBlur && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            onClick={() => togglePrivacyBlur(false)}
            className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 rounded-full border border-[#E6DCD2] bg-white/95 px-4 py-2 text-xs font-medium text-[#4F433D] shadow-lg backdrop-blur-md transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <Eye className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>隐私模糊已开启 · 点击或按 Alt+P 恢复</span>
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
