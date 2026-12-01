import { AnimatePresence, motion } from "framer-motion";
import { Download, Film, Sparkles, Trash2, X } from "lucide-react";

import { api } from "@/lib/api";
import { useMediaStore } from "@/stores/useMediaStore";
import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export function MediaLightbox() {
  const { lightboxAsset, setLightboxAsset, openVideoFromImage, setDraftPrompts } =
    useMediaStore();
  const { setRightOpen, activeSessionId, selectSession } = useWorkspaceStore();

  const handleDelete = async () => {
    if (!lightboxAsset) return;
    if (!window.confirm("确定永久删除此媒体资产及其本地文件吗？")) return;
    await api.deleteMediaAsset(lightboxAsset.id);
    setLightboxAsset(null);
    if (activeSessionId) {
      await selectSession(activeSessionId);
    }
  };

  return (
    <AnimatePresence>
      {lightboxAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#120E0C]/80 p-4 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-[26px] border border-white/10 bg-card shadow-pop md:flex-row"
          >
            {/* Left Media Canvas */}
            <div className="relative flex flex-1 items-center justify-center bg-[#17120F] p-2 min-h-[280px]">
              {lightboxAsset.media_type === "video" ? (
                <video
                  src={lightboxAsset.url}
                  poster={lightboxAsset.thumbnail_url ?? undefined}
                  controls
                  autoPlay
                  loop
                  playsInline
                  className="privacy-media max-h-[82vh] max-w-full rounded-2xl object-contain"
                />
              ) : (
                <img
                  src={lightboxAsset.url}
                  alt={lightboxAsset.prompt ?? "全屏画幅"}
                  className="privacy-media max-h-[82vh] max-w-full rounded-2xl object-contain"
                />
              )}
            </div>

            {/* Right Editorial Metadata Panel */}
            <div className="flex w-full flex-col justify-between border-t border-line bg-card p-5 md:w-[310px] md:border-l md:border-t-0">
              <div className="space-y-3.5 overflow-y-auto">
                <div className="flex items-center justify-between">
                  <span className="font-serif text-sm font-medium text-ink">
                    {lightboxAsset.media_type === "video" ? "Spicy 动态画幅" : "视觉画幅详情"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLightboxAsset(null)}
                    className="rounded-full p-1 text-ink-faint hover:bg-tint hover:text-ink"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-1.5 text-xs text-ink-subtle">
                  <div className="rounded-xl border border-line-soft bg-sunken px-3 py-2">
                    <span className="text-[10.5px] text-ink-quiet">模型：</span>
                    <span className="font-mono text-[11px] text-ink">
                      {lightboxAsset.model_name ?? lightboxAsset.provider}
                    </span>
                  </div>
                  {lightboxAsset.width && lightboxAsset.height && (
                    <div className="rounded-xl border border-line-soft bg-sunken px-3 py-2">
                      <span className="text-[10.5px] text-ink-quiet">分辨率：</span>
                      <span className="tabular-nums text-ink">
                        {lightboxAsset.width} × {lightboxAsset.height}
                      </span>
                    </div>
                  )}
                  {lightboxAsset.prompt && (
                    <div className="rounded-xl border border-line-soft bg-sunken px-3 py-2">
                      <div className="mb-1 text-[10.5px] text-ink-quiet">生成提示词</div>
                      <p className="privacy-prose m-0 max-h-40 overflow-y-auto whitespace-pre-wrap text-[11.5px] leading-relaxed text-ink-soft">
                        {lightboxAsset.prompt}
                      </p>
                    </div>
                  )}
                  {Array.isArray(lightboxAsset.params?.loras) &&
                    lightboxAsset.params.loras.length > 0 && (
                      <div className="rounded-xl border border-line-soft bg-sunken px-3 py-2">
                        <div className="mb-1 text-[10.5px] text-ink-quiet">挂载 LoRA</div>
                        <div className="space-y-1">
                          {(lightboxAsset.params.loras as any[]).map((l, idx) => (
                            <div
                              key={idx}
                              className="flex justify-between font-mono text-[10.5px] text-ink-muted"
                            >
                              <span className="truncate">{l.name || l.air_id}</span>
                              <span className="ml-2 text-accent">{l.weight}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              </div>

              <div className="mt-4 space-y-2 border-t border-line-soft pt-3.5 text-xs">
                {lightboxAsset.media_type === "image" && (
                  <button
                    type="button"
                    onClick={() => {
                      openVideoFromImage(lightboxAsset, null);
                      setLightboxAsset(null);
                      setRightOpen(true, "studio");
                    }}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-accent px-4 py-2 font-medium text-on-accent hover:bg-accent-hover"
                  >
                    <Film className="h-3.5 w-3.5" />
                    以此图生成 Spicy 视频
                  </button>
                )}

                {lightboxAsset.prompt && lightboxAsset.media_type === "image" && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftPrompts(lightboxAsset.prompt ?? "");
                      setLightboxAsset(null);
                      setRightOpen(true, "studio");
                    }}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-line bg-card px-4 py-1.5 text-ink-muted hover:border-accent/40 hover:text-accent"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    复用画词到画室
                  </button>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <a
                    href={lightboxAsset.url}
                    download
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-full border border-line bg-card py-1.5 text-ink-muted hover:text-ink"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载原件
                  </a>
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="inline-flex items-center justify-center gap-1 rounded-full border border-danger-line bg-danger-soft px-3.5 py-1.5 text-danger hover:bg-danger/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    删除
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
