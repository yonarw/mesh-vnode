/** Small shared pieces: formatting, cards, pills, chips and sheets. */

import { useEffect, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { NodeName } from "./api";
import { Icon, type IconName } from "./icons";

export function relTime(unix: number | null | undefined): string {
  if (!unix) return "never";
  const s = Math.max(0, Math.floor(Date.now() / 1000 - unix));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function clockTime(unix: number): string {
  return new Date(unix * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function dayLabel(unix: number): string {
  const d = new Date(unix * 1000);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same ? "Today" : d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

/** When a chat was last active: the time today, else the date. */
export function shortTime(unix: number): string {
  const d = new Date(unix * 1000);
  return d.toDateString() === new Date().toDateString()
    ? clockTime(unix)
    : d.toLocaleDateString([], { day: "numeric", month: "short" });
}

export const nodeIdHex = (num: number) => `!${(num >>> 0).toString(16).padStart(8, "0")}`;

export function nodeLabel(n: {
  long_name: string | null;
  short_name: string | null;
  node_id?: string;
  node_num?: number;
}): string {
  return n.long_name || n.short_name || n.node_id || nodeIdHex(n.node_num ?? 0);
}

export const displayName = (n: NodeName) => n.short || n.long || n.id;
export const fullName = (n: NodeName) => (n.long && n.short ? `${n.long} (${n.short})` : n.long || n.short || n.id);

/** 101 is how the firmware reports external power. */
export const batteryLabel = (level: number) => (level > 100 ? "powered" : `${Math.round(level)}%`);

export const hopsLabel = (hops: number) => (hops === 0 ? "direct" : `${hops} hop${hops > 1 ? "s" : ""}`);

/** Half a grid cell in metres: how far a position shared with this many
 *  precision bits can be from the truth. 0 for exact or unknown. */
export function precisionMeters(bits: number | null): number {
  if (!bits || bits >= 32) return 0;
  return (2 ** (32 - bits) * 1e-7 * 111_320) / 2;
}

export const distanceLabel = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

export function Card({ title, right, children }: { title?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-ink-900 p-4">
      {(title || right) && (
        <header className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="text-sm font-semibold text-mist-100">{title}</h2>}
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-xs text-mist-400">{label}</div>
      <div className="mt-0.5 truncate text-lg font-semibold tabular-nums text-mist-100">{value}</div>
    </div>
  );
}

const BUTTONS = {
  primary: "bg-accent-400/15 text-accent-400 hover:bg-accent-400/25",
  quiet: "bg-ink-800 text-mist-200 hover:bg-ink-700",
  danger: "bg-alert-400/15 text-alert-400 hover:bg-alert-400/25",
} as const;

/** Something that acts. Square-ish, so it never looks like a filter chip. */
export function Button({
  tone = "quiet",
  className = "",
  ...props
}: { tone?: keyof typeof BUTTONS } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-40 ${BUTTONS[tone]} ${className}`}
    />
  );
}

export function IconButton({
  icon,
  label,
  filled,
  className = "text-mist-400 hover:text-mist-100",
  ...props
}: { icon: IconName; label: string; filled?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg disabled:opacity-40 ${className}`}
    >
      <Icon name={icon} filled={filled} />
    </button>
  );
}

/** A setting that is on or off, as a full-width row. */
export function Toggle({
  label,
  hint,
  on,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="flex w-full items-center justify-between gap-3 py-2 text-left disabled:opacity-40"
    >
      <span className="min-w-0">
        <span className="block text-sm text-mist-200">{label}</span>
        {hint && <span className="block text-xs text-mist-400">{hint}</span>}
      </span>
      <span className={`h-6 w-10 shrink-0 rounded-full p-0.5 transition ${on ? "bg-accent-400" : "bg-ink-600"}`}>
        <span className={`block h-5 w-5 rounded-full bg-white transition ${on ? "translate-x-4" : ""}`} />
      </span>
    </button>
  );
}

const AVATAR_SIZE = { sm: "h-8 w-8 text-[10px]", md: "h-11 w-11 text-xs" } as const;

/** A node's badge, in the colour the Meshtastic apps give it: the low three
 *  bytes of its number. */
export function NodeAvatar({ num, short, size = "md" }: { num: number; short: string | null; size?: "sm" | "md" }) {
  const rgb = [16, 8, 0].map((shift) => (num >>> shift) & 0xff);
  const bright = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] > 128;
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full font-bold ring-1 ring-white/15 ${AVATAR_SIZE[size]}`}
      style={{ background: `rgb(${rgb.join(",")})`, color: bright ? "#070b14" : "#ffffff" }}
    >
      {short ?? "?"}
    </span>
  );
}

/** Channels are square, people are round. A lock means only members can read it. */
export function ChannelAvatar({ isPublic, size = "md" }: { isPublic: boolean; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-xl ${AVATAR_SIZE[size]} ${
        isPublic ? "bg-ink-700 text-mist-400" : "bg-accent-400/15 text-accent-400"
      }`}
    >
      <Icon name={isPublic ? "hash" : "lock"} />
    </span>
  );
}

export function Pill({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "good" | "warn" | "bad" | "accent";
  children: ReactNode;
}) {
  const cls = {
    neutral: "border-ink-600 bg-ink-800 text-mist-400",
    good: "border-signal-600/50 bg-signal-600/15 text-signal-400",
    warn: "border-warn-400/40 bg-warn-400/10 text-warn-400",
    bad: "border-alert-400/40 bg-alert-400/10 text-alert-400",
    accent: "border-accent-400/40 bg-accent-400/10 text-accent-400",
  }[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${cls}`}>
      {children}
    </span>
  );
}

/** Coloured only when it needs attention. */
export function Battery({ level }: { level: number }) {
  const tone = level < 20 ? "text-alert-400" : level < 40 ? "text-warn-400" : "";
  return <span className={tone}>{batteryLabel(level)}</span>;
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ErrorNote({ children }: { children: ReactNode }) {
  return children ? <p className="mt-2 text-xs text-alert-400">{children}</p> : null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-8 text-center text-sm text-mist-400">{children}</p>;
}

/** A filter that is on or off. */
export function Chip({ on, onClick, title, children }: ChipProps) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      title={title}
      className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ${
        on ? "bg-accent-400/20 text-accent-400" : "bg-ink-800 text-mist-400 hover:text-mist-100"
      }`}
    >
      {children}
    </button>
  );
}

interface ChipProps {
  on: boolean;
  onClick: () => void;
  title?: string;
  children: ReactNode;
}

export function Select<T extends string | number>({
  label,
  options,
  value,
  onChange,
  className = "",
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(options[e.target.selectedIndex].value)}
      className={`min-w-0 rounded-lg bg-ink-800 px-2.5 py-2 text-xs text-mist-200 outline-none focus:ring-1 focus:ring-accent-400/60 ${className}`}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** One choice out of a few, as a joined row of buttons. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex shrink-0 rounded-lg bg-ink-800 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          disabled={disabled}
          aria-pressed={value === o.value}
          className={`flex-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium ${
            value === o.value ? "bg-ink-600 text-mist-100" : "text-mist-400 hover:text-mist-100"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A modal panel: a bottom sheet on a phone, a centred dialog elsewhere.
 *  Escape and a tap outside close it, unless `locked`. */
export function Sheet({
  label,
  onClose,
  locked,
  alert,
  className = "max-w-lg",
  children,
}: {
  label: string;
  onClose: () => void;
  locked?: boolean;
  alert?: boolean;
  className?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !locked && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [locked, onClose]);

  return (
    <div
      className={`fixed inset-0 z-50 flex items-end justify-center sm:items-center ${alert ? "bg-black/60" : "bg-black/50"}`}
      onClick={() => !locked && onClose()}
    >
      <div
        role={alert ? "alertdialog" : "dialog"}
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        className={`safe-bottom-pad max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-ink-900 p-4 sm:rounded-2xl ${
          alert ? "border-2 border-alert-400/70" : "border border-ink-700"
        } ${className}`}
      >
        {children}
      </div>
    </div>
  );
}

export function CloseButton({ onClick }: { onClick: () => void }) {
  return <IconButton icon="close" label="Close" onClick={onClick} className="-m-2 text-mist-400 hover:text-mist-100" />;
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    () => window.matchMedia(query).matches,
  );
}

export function usePageVisible(): boolean {
  return useSyncExternalStore(
    (changed) => {
      document.addEventListener("visibilitychange", changed);
      return () => document.removeEventListener("visibilitychange", changed);
    },
    () => document.visibilityState === "visible",
  );
}

/** State remembered in this browser. Falls back to `initial` when storage is
 *  blocked or holds something `valid` rejects. */
export function useStoredState<T>(key: string, initial: T, valid: (v: unknown) => v is T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      const parsed: unknown = raw === null ? null : JSON.parse(raw);
      return valid(parsed) ? parsed : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* private window or blocked storage */
    }
  }, [key, value]);
  return [value, setValue] as const;
}

export const oneOf =
  <T extends string>(options: readonly T[]) =>
  (v: unknown): v is T =>
    options.includes(v as T);
