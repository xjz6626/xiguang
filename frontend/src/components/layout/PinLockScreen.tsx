import { useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import { KeyRound, ShieldCheck } from "lucide-react";

import { useWorkspaceStore } from "@/stores/useWorkspaceStore";

export function PinLockScreen() {
  const { unlockWithPin } = useWorkspaceStore();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pin.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await unlockWithPin(pin.trim());
      setPin("");
    } catch (err: any) {
      setError(err?.message ?? "PIN 不正确，请重新输入");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="warm-card w-full max-w-sm rounded-[28px] p-8 text-center"
      >
        <div
          className="accent-gradient mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl text-on-accent shadow-sm"
        >
          <KeyRound className="h-6 w-6" />
        </div>

        <h1 className="font-serif text-xl font-medium text-ink">
          栖光 · 私密工作台
        </h1>
        <p className="mt-1.5 text-xs text-ink-faint">
          已启用单用户 PIN 保护，请输入口令解锁你的私人空间
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="输入私密 PIN 码"
            className="w-full rounded-2xl border border-line bg-field px-4 py-3 text-center text-base tracking-[0.35em] text-ink placeholder:tracking-normal placeholder:text-ink-ghost focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent-ring"
          />

          {error && (
            <p className="m-0 text-xs font-medium text-danger">{error}</p>
          )}

          <button
            type="submit"
            disabled={!pin.trim() || submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-accent px-4 py-3 text-sm font-medium text-on-accent transition hover:bg-accent-hover disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" />
            {submitting ? "正在解锁..." : "解锁进入"}
          </button>
        </form>
      </motion.div>
    </div>
  );
}
