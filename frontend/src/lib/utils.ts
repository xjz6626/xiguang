import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatUsd(amount?: number | null): string {
  const val = amount ?? 0;
  if (val === 0) return "$0.00";
  if (val < 0.001) return `$${val.toFixed(5)}`;
  if (val < 0.1) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(3)}`;
}

export function formatPercent(ratio?: number | null): string {
  const val = Math.max(0, Math.min(1, ratio ?? 0));
  return `${Math.round(val * 100)}%`;
}

export function formatTimeShort(iso?: string | null): string {
  if (!iso) return "";
  // SQLite stores UTC timestamps without timezone suffix; normalize to UTC before local formatting
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso);
  const d = new Date(hasTz ? iso : `${iso}Z`);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}
