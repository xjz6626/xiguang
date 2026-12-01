import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Film, Heart, Image as ImageIcon, Loader2, Sparkles, X } from "lucide-react";

import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useMediaStore } from "@/stores/useMediaStore";
import type { MediaAsset } from "@/types";

export function GalleryModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { setLightboxAsset } = useMediaStore();
  const [filter, setFilter] = useState<"all" | "image" | "video" | "favorite">("all");
  const [items, setItems] = useState<MediaAsset[]>([]);
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);

  const loadItems = async () => {
    setLoading(true);
    try {
      const mediaType =
        filter === "image" ? "image" : filter === "video" ? "video" : undefined;
      const list = await api.listGallery(mediaType);
      setItems(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      loadItems();
    }
  }, [open, filter]);

  const handleToggleFav = async (assetId: string) => {
    const res = await api.toggleAssetFavorite(assetId);
    setFavorites((prev) => ({ ...prev, [assetId]: res.is_favorite }));
  };

  const displayed =
    filter === "favorite"
      ? items.filter((it) => favorites[it.id] === true)
      : items;

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1A17]/35 p-3 backdrop-blur-xs sm:p-6">
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            className="warm-card flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-[26px]"
          >
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE7DE] px-5 py-4">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="font-serif text-base font-medium text-[#1F1A17]">
                  私密视觉画廊
                </h2>
                <span className="rounded-full bg-[#F4EFEA] px-2.5 py-0.5 text-[11px] text-[#786B65]">
                  {displayed.length} 件资产
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-full bg-[#EFE8E0] p-1 text-xs">
                  {(
                    [
                      { id: "all", label: "全部" },
                      { id: "image", label: "图片" },
                      { id: "video", label: "Spicy 视频" },
                      { id: "favorite", label: "收藏" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setFilter(t.id)}
                      className={cn(
                        "rounded-full px-3 py-1 text-[11.5px] transition",
                        filter === t.id
                          ? "bg-white font-medium text-[var(--accent)] shadow-2xs"
                          : "text-[#786B65] hover:text-[#1F1A17]"
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-full p-1.5 text-[#8A7D76] hover:bg-[#F4EFEA] hover:text-[#1F1A17]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Grid */}
            <div className="flex-1 overflow-y-auto p-5">
              {loading ? (
                <div className="flex h-full items-center justify-center text-xs text-[#8A7D76]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
                  正在加载画廊...
                </div>
              ) : displayed.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center text-xs text-[#9A8E88]">
                  <ImageIcon className="mb-2.5 h-8 w-8 opacity-40" />
                  <p className="m-0">暂无媒体资产，在对话中点击「绘此场景」或「转视频」即可收藏于此。</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4">
                  {displayed.map((asset) => (
                    <div
                      key={asset.id}
                      onClick={() => {
                        setLightboxAsset(asset);
                        onClose();
                      }}
                      className="group relative aspect-[3/4] cursor-pointer overflow-hidden rounded-[18px] border border-[#EAE0D6] bg-[#EFE8E0]"
                    >
                      {asset.media_type === "video" ? (
                        <video
                          src={asset.url}
                          poster={asset.thumbnail_url ?? undefined}
                          muted
                          loop
                          playsInline
                          onMouseEnter={(e) => e.currentTarget.play().catch(() => {})}
                          onMouseLeave={(e) => e.currentTarget.pause()}
                          className="privacy-media h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <img
                          src={asset.thumbnail_url ?? asset.url}
                          alt={asset.prompt ?? ""}
                          loading="lazy"
                          className="privacy-media h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        />
                      )}

                      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between p-2.5">
                        <span className="inline-flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[10px] text-white backdrop-blur-sm">
                          {asset.media_type === "video" ? (
                            <>
                              <Film className="h-2.5 w-2.5" /> 视频
                            </>
                          ) : (
                            "图片"
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleFav(asset.id);
                          }}
                          className="pointer-events-auto rounded-full bg-white/85 p-1.5 text-[#786B65] backdrop-blur-sm transition hover:bg-white hover:text-[var(--accent)]"
                        >
                          <Heart
                            className={cn(
                              "h-3.5 w-3.5",
                              favorites[asset.id] && "fill-[var(--accent)] text-[var(--accent)]"
                            )}
                          />
                        </button>
                      </div>

                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/55 via-transparent to-transparent p-2.5 text-[10.5px] text-white/95 opacity-0 transition group-hover:opacity-100">
                        <div className="truncate">{asset.model_name ?? asset.provider}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
