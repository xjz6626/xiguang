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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A1512]/80 p-4 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-[26px] border border-[#E5DBD0]/30 bg-[#FAF8F5] shadow-2xl md:flex-row"
          >
            {/* Left Media Canvas */}
            <div className="relative flex flex-1 items-center justify-center bg-[#1F1A17] p-2 min-h-[280px]">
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
            <div className="flex w-full flex-col justify-between border-t border-[#EAE0D6] bg-[#FAF8F5] p-5 md:w-[310px] md:border-l md:border-t-0">
              <div className="space-y-3.5 overflow-y-auto">
                <div className="flex items-center justify-between">
                  <span className="font-serif text-sm font-medium text-[#1F1A17]">
                    {lightboxAsset.media_type === "video" ? "Spicy 动态画幅" : "视觉画幅详情"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLightboxAsset(null)}
                    className="rounded-full p-1 text-[#8A7D76] hover:bg-[#EFE8E0] hover:text-[#1F1A17]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-1.5 text-xs text-[#6B5E57]">
                  <div className="rounded-xl bg-white px-3 py-2 border border-[#ECE3DA]">
                    <span className="text-[10.5px] text-[#9A8E88]">模型：</span>
                    <span className="font-mono text-[11px] text-[#1F1A17]">
                      {lightboxAsset.model_name ?? lightboxAsset.provider}
                    </span>
                  </div>
                  {lightboxAsset.width && lightboxAsset.height && (
                    <div className="rounded-xl bg-white px-3 py-2 border border-[#ECE3DA]">
                      <span className="text-[10.5px] text-[#9A8E88]">分辨率：</span>
                      <span className="tabular-nums text-[#1F1A17]">
                        {lightboxAsset.width} × {lightboxAsset.height}
                      </span>
                    </div>
                  )}
                  {lightboxAsset.prompt && (
                    <div className="rounded-xl bg-white px-3 py-2 border border-[#ECE3DA]">
                      <div className="mb-1 text-[10.5px] text-[#9A8E88]">生成提示词</div>
                      <p className="privacy-prose m-0 max-h-40 overflow-y-auto whitespace-pre-wrap text-[11.5px] leading-relaxed text-[#3F3530]">
                        {lightboxAsset.prompt}
                      </p>
                    </div>
                  )}
                  {Array.isArray(lightboxAsset.params?.loras) &&
                    lightboxAsset.params.loras.length > 0 && (
                      <div className="rounded-xl bg-white px-3 py-2 border border-[#ECE3DA]">
                        <div className="mb-1 text-[10.5px] text-[#9A8E88]">挂载 LoRA</div>
                        <div className="space-y-1">
                          {(lightboxAsset.params.loras as any[]).map((l, idx) => (
                            <div
                              key={idx}
                              className="flex justify-between font-mono text-[10.5px] text-[#5F524C]"
                            >
                              <span className="truncate">{l.name || l.air_id}</span>
                              <span className="ml-2 text-[var(--accent)]">{l.weight}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              </div>

              <div className="mt-4 space-y-2 border-t border-[#EFE7DE] pt-3.5 text-xs">
                {lightboxAsset.media_type === "image" && (
                  <button
                    type="button"
                    onClick={() => {
                      openVideoFromImage(lightboxAsset, null);
                      setLightboxAsset(null);
                      setRightOpen(true, "studio");
                    }}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 font-medium text-white hover:bg-[var(--accent-hover)]"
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
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-[#E5DBD0] bg-white px-4 py-1.5 text-[#5F524C] hover:border-[var(--accent)]/40 hover:text-[var(--accent)]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    复用画词到画室
                  </button>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <a
                    href={lightboxAsset.url}
                    download
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-full border border-[#E5DBD0] bg-white py-1.5 text-[#5F524C] hover:text-[#1F1A17]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载原件
                  </a>
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="inline-flex items-center justify-center gap-1 rounded-full border border-[#F0D1D8] bg-[#FDF2F4] px-3.5 py-1.5 text-[#B03C52] hover:bg-[#FCE5EA]"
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
