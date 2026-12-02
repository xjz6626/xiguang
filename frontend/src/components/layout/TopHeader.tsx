import { AnimatePresence, motion } from "framer-motion";
import {
  Eye,
  EyeOff,
  Images,
  Lock,
  Moon,
  Palette,
  PanelLeft,
  SlidersHorizontal,
  Sparkles,
  Sun,
} from "lucide-react";

import { cn, formatPercent, formatUsd } from "@/lib/utils";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export function TopHeader() {
  const {
    accent,
    setAccent,
    resolvedTheme,
    toggleTheme,
    privacyBlur,
    togglePrivacyBlur,
    leftOpen,
    setLeftOpen,
    rightOpen,
    setRightOpen,
    setGalleryOpen,
    pinEnabled,
    lockWorkbench,
    sessionTree,
    promptPreview,
  } = useWorkspaceStore();

  const stats = sessionTree?.session.summary_stats;
  const charName = sessionTree?.character.name ?? "栖光工作台";
  const storyTitle = sessionTree?.session.title ?? "准备开始新篇章";

  return (
    <header className="glass-bar @container sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line-soft px-3 sm:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={() => setLeftOpen(!leftOpen)}
          className="rounded-xl p-2 text-ink-subtle transition hover:bg-tint hover:text-ink"
          title="切换左侧角色墙与分支树"
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="privacy-prose truncate font-serif text-[15px] font-medium text-ink">
              {charName}
            </span>
            <span className="hidden text-line-strong @2xl:inline">·</span>
            <span className="privacy-prose hidden truncate text-xs text-ink-faint @2xl:inline">
              {storyTitle}
            </span>
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {/* Live Cache & Billing Pill */}
        {sessionTree && (
          <button
            type="button"
            onClick={() => setRightOpen(true, "context")}
            className="hidden items-center gap-1.5 rounded-full border border-line bg-card/90 px-3 py-1 whitespace-nowrap text-[11px] text-ink-subtle transition hover:border-accent/40 hover:text-accent @4xl:inline-flex"
            title="点击查看护缓存三区分析与提示词预览"
          >
            <Sparkles className="h-3 w-3 text-accent" />
            <span>
              缓存 {formatPercent(stats?.avg_cache_hit_ratio ?? 0)}
            </span>
            <span className="text-line-strong">·</span>
            <span className="tabular-nums">{formatUsd(stats?.total_cost_usd)}</span>
            {promptPreview && (
              <>
                <span className="text-line-strong">·</span>
                <span className="tabular-nums text-ink-quiet">
                  ~{promptPreview.total_estimated_tokens} tok
                </span>
              </>
            )}
          </button>
        )}

        {/* Rose / Terracotta Accent Quick Toggle */}
        <button
          type="button"
          onClick={() => setAccent(accent === "rose" ? "terracotta" : "rose")}
          title={`切换强调色（当前：${accent === "rose" ? "微醺玫瑰红" : "暖陶土"}）`}
          aria-label="切换强调色"
          className="hidden h-8 w-8 items-center justify-center rounded-full border border-line bg-card/90 transition hover:border-line-strong @lg:inline-flex"
        >
          <span className="accent-gradient h-3 w-3 rounded-full ring-2 ring-accent-ring" />
        </button>

        {/* Light / Dark Theme Toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          title={resolvedTheme === "dark" ? "切换到浅色模式" : "切换到深色模式"}
          aria-label={resolvedTheme === "dark" ? "切换到浅色模式" : "切换到深色模式"}
          className="relative inline-flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-line bg-card/90 text-ink-subtle transition hover:border-accent/45 hover:text-accent"
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={resolvedTheme}
              initial={{ y: 10, rotate: -60, opacity: 0 }}
              animate={{ y: 0, rotate: 0, opacity: 1 }}
              exit={{ y: -10, rotate: 60, opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="inline-flex"
            >
              {resolvedTheme === "dark" ? (
                <Moon className="h-3.5 w-3.5" />
              ) : (
                <Sun className="h-3.5 w-3.5" />
              )}
            </motion.span>
          </AnimatePresence>
        </button>

        {/* Full-Site Media Gallery Trigger */}
        <button
          type="button"
          onClick={() => setGalleryOpen(true)}
          title="打开全站视觉画廊"
          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-card px-2.5 text-xs text-ink-muted transition hover:border-accent/45 hover:text-accent"
        >
          <Images className="h-3.5 w-3.5 text-accent" />
          <span className="hidden @2xl:inline">画廊</span>
        </button>

        {/* Quick Studio Trigger */}
        <button
          type="button"
          onClick={() => setRightOpen(true, "studio")}
          title="打开视觉画室（Runware 生图 / Spicy 转视频）"
          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-card px-2.5 text-xs text-ink-muted transition hover:border-accent/45 hover:text-accent"
        >
          <Palette className="h-3.5 w-3.5 text-accent" />
          <span className="hidden @2xl:inline">画室</span>
        </button>

        {/* Boss Key Privacy Blur Button */}
        <button
          type="button"
          onClick={() => togglePrivacyBlur()}
          title="一键隐私模糊 / 老板键（快捷键 Alt+P 或双击 Esc）"
          className={cn(
            "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition",
            privacyBlur
              ? "border-accent bg-accent text-on-accent shadow-xs"
              : "border-line bg-card text-ink-muted hover:border-accent/45 hover:text-accent"
          )}
        >
          {privacyBlur ? (
            <>
              <Eye className="h-3.5 w-3.5" />
              <span className="hidden @2xl:inline">恢复显示</span>
            </>
          ) : (
            <>
              <EyeOff className="h-3.5 w-3.5" />
              <span className="hidden @2xl:inline">隐私模糊</span>
            </>
          )}
        </button>

        {/* Optional Quick PIN Lock */}
        {pinEnabled && (
          <button
            type="button"
            onClick={() => lockWorkbench()}
            title="立即锁定工作台"
            className="rounded-xl p-2 text-ink-subtle transition hover:bg-tint hover:text-accent"
          >
            <Lock className="h-4 w-4" />
          </button>
        )}

        {/* Right Workbench Drawer Trigger */}
        <button
          type="button"
          onClick={() => setRightOpen(!rightOpen)}
          title="打开右侧护缓存、模型与工作台抽屉"
          className={cn(
            "rounded-xl p-2 transition",
            rightOpen
              ? "bg-accent-soft text-accent"
              : "text-ink-subtle hover:bg-tint hover:text-ink"
          )}
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
