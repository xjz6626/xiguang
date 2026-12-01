import {
  Eye,
  EyeOff,
  Images,
  Lock,
  Palette,
  PanelLeft,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";

import { cn, formatPercent, formatUsd } from "@/lib/utils";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export function TopHeader() {
  const {
    accent,
    setAccent,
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
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between border-b border-[#EFE7DE] bg-[#FAF8F5]/90 px-3 backdrop-blur-md sm:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={() => setLeftOpen(!leftOpen)}
          className="rounded-xl p-2 text-[#6B5E57] transition hover:bg-[#F1EAE2] hover:text-[#1F1A17]"
          title="切换左侧角色墙与分支树"
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="privacy-prose truncate font-serif text-[15px] font-medium text-[#1F1A17]">
              {charName}
            </span>
            <span className="hidden text-[#CFC3BA] sm:inline">·</span>
            <span className="privacy-prose hidden truncate text-xs text-[#8A7D76] sm:inline">
              {storyTitle}
            </span>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2">
        {/* Live Cache & Billing Pill */}
        {sessionTree && (
          <button
            type="button"
            onClick={() => setRightOpen(true, "context")}
            className="hidden items-center gap-1.5 rounded-full border border-[#EAE0D7] bg-white/90 px-3 py-1 text-[11px] text-[#6B5E57] transition hover:border-[var(--accent)]/40 hover:text-[var(--accent)] md:inline-flex"
            title="点击查看护缓存三区分析与提示词预览"
          >
            <Sparkles className="h-3 w-3 text-[var(--accent)]" />
            <span>
              缓存 {formatPercent(stats?.avg_cache_hit_ratio ?? 0)}
            </span>
            <span className="text-[#CFC3BA]">·</span>
            <span className="tabular-nums">{formatUsd(stats?.total_cost_usd)}</span>
            {promptPreview && (
              <>
                <span className="text-[#CFC3BA]">·</span>
                <span className="tabular-nums text-[#9A8E88]">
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
          className="hidden items-center gap-1.5 rounded-full border border-[#EAE0D7] bg-white/90 px-2.5 py-1 text-[11px] text-[#6B5E57] transition hover:border-[#D6C9BE] sm:inline-flex"
        >
          <span
            className="h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: "var(--accent)" }}
          />
          <span>{accent === "rose" ? "玫瑰红" : "暖陶土"}</span>
        </button>

        {/* Full-Site Media Gallery Trigger */}
        <button
          type="button"
          onClick={() => setGalleryOpen(true)}
          title="打开全站视觉画廊"
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E8DDD3] bg-white px-2.5 py-1.5 text-xs text-[#5F524C] transition hover:border-[var(--accent)]/45 hover:text-[var(--accent)]"
        >
          <Images className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span className="hidden md:inline">画廊</span>
        </button>

        {/* Quick Studio Trigger */}
        <button
          type="button"
          onClick={() => setRightOpen(true, "studio")}
          title="打开视觉画室（Runware 生图 / Spicy 转视频）"
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E8DDD3] bg-white px-2.5 py-1.5 text-xs text-[#5F524C] transition hover:border-[var(--accent)]/45 hover:text-[var(--accent)]"
        >
          <Palette className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span className="hidden sm:inline">画室</span>
        </button>

        {/* Boss Key Privacy Blur Button */}
        <button
          type="button"
          onClick={() => togglePrivacyBlur()}
          title="一键隐私模糊 / 老板键（快捷键 Alt+P 或双击 Esc）"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition",
            privacyBlur
              ? "border-[var(--accent)] bg-[var(--accent)] text-white shadow-xs"
              : "border-[#E8DDD3] bg-white text-[#5F524C] hover:border-[var(--accent)]/45 hover:text-[var(--accent)]"
          )}
        >
          {privacyBlur ? (
            <>
              <Eye className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">恢复显示</span>
            </>
          ) : (
            <>
              <EyeOff className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">隐私模糊</span>
            </>
          )}
        </button>

        {/* Optional Quick PIN Lock */}
        {pinEnabled && (
          <button
            type="button"
            onClick={() => lockWorkbench()}
            title="立即锁定工作台"
            className="rounded-xl p-2 text-[#6B5E57] transition hover:bg-[#F1EAE2] hover:text-[var(--accent)]"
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
              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
              : "text-[#6B5E57] hover:bg-[#F1EAE2] hover:text-[#1F1A17]"
          )}
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
