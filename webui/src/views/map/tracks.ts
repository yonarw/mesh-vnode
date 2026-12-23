/** What can be worked out from a list of track points. No map in here. */

import type { TrackPoint } from "../../api";

export interface Track {
  num: number;
  name: string;
  color: string;
  points: TrackPoint[];
}

/** Longer than this between two points and nobody knows what happened. */
export const GAP_S = 30 * 60;
/** Less than this is GPS noise, not movement. */
const NOISE_M = 20;

export function distance(a: TrackPoint, b: TrackPoint): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/** Distance covered and the highest speed (km/h), ignoring the wobble of a
 *  device that lies still. */
export function summarize(points: TrackPoint[]): { meters: number; topSpeed: number } {
  let meters = 0;
  let topSpeed = 0;
  let from = points[0];
  for (const p of points.slice(1)) {
    const d = distance(from, p);
    if (d < NOISE_M) continue;
    const dt = p.time - from.time;
    meters += d;
    if (dt >= 5 && dt <= GAP_S) topSpeed = Math.max(topSpeed, (d / dt) * 3.6);
    from = p;
  }
  return { meters, topSpeed };
}

/** Speed on the way to point `i`, km/h. Null at the start and after a gap. */
export function speedAt(points: TrackPoint[], i: number): number | null {
  if (i < 1) return null;
  const dt = points[i].time - points[i - 1].time;
  return dt > 0 && dt <= GAP_S ? (distance(points[i - 1], points[i]) / dt) * 3.6 : null;
}

/** Index of the last point at or before `time`, or -1. */
export function indexAt(points: TrackPoint[], time: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Playback runs over these times with every pause cut short, so a ride in
 *  the morning and one in the evening do not have hours of nothing between. */
export function playbackClock(tracks: Track[]) {
  const times = [...new Set(tracks.flatMap((t) => t.points.map((p) => p.time)))].sort((a, b) => a - b);
  const MAX_PAUSE_S = 120;
  const at = [0];
  for (let i = 1; i < times.length; i++) at.push(at[i - 1] + Math.min(times[i] - times[i - 1], MAX_PAUSE_S));
  return {
    length: at[at.length - 1],
    /** The real time at a playback position. */
    time: (position: number): number => {
      let i = at.length - 1;
      while (i > 0 && at[i] > position) i--;
      return times[i] ?? 0;
    },
    /** And back, for a time one of the points has. */
    position: (time: number): number => at[Math.max(0, times.indexOf(time))],
  };
}

// ---------------------------------------------------------------------- days

const two = (n: number) => String(n).padStart(2, "0");

/** A calendar day here, as YYYY-MM-DD. */
export function dayKey(unix: number): string {
  const d = new Date(unix * 1000);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** The first and one past the last second of a day, which has not always 24 hours. */
export function dayBounds(key: string): [number, number] {
  const [y, m, d] = key.split("-").map(Number);
  return [new Date(y, m - 1, d).getTime() / 1000, new Date(y, m - 1, d + 1).getTime() / 1000];
}

// -------------------------------------------------------------------- signal

/** Signal steps for a node heard directly, by SNR. LoRa decodes well below
 *  the noise, so the scale is mostly negative. */
export const SIGNAL_STEPS: { min: number; color: string; label: string }[] = [
  { min: 0, color: "#22c55e", label: "0 dB and up" },
  { min: -7, color: "#a3e635", label: "-7 to 0 dB" },
  { min: -13, color: "#facc15", label: "-13 to -7 dB" },
  { min: -Infinity, color: "#f97316", label: "below -13 dB" },
];
export const RELAYED_COLOR = "#60a5fa";
export const NO_SIGNAL_COLOR = "#64748b";

export function signalColor(p: TrackPoint): string {
  if (p.hops !== null && p.hops > 0) return RELAYED_COLOR;
  if (p.hops === null || p.rx_snr === null) return NO_SIGNAL_COLOR;
  return SIGNAL_STEPS.find((s) => p.rx_snr! >= s.min)!.color;
}

export function signalLabel(p: TrackPoint): string {
  if (p.hops !== null && p.hops > 0) return `over ${p.hops} ${p.hops === 1 ? "relay" : "relays"}`;
  return p.hops === null || p.rx_snr === null ? "signal unknown" : `${p.rx_snr.toFixed(1)} dB`;
}

// ----------------------------------------------------------------------- gpx

const escapeXml = (s: string) =>
  s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);

export function toGpx(tracks: Track[]): string {
  const segments = (points: TrackPoint[]) =>
    points.reduce<TrackPoint[][]>((all, p, i) => {
      if (i === 0 || p.time - points[i - 1].time > GAP_S) all.push([]);
      all[all.length - 1].push(p);
      return all;
    }, []);
  const point = (p: TrackPoint) =>
    `<trkpt lat="${p.latitude.toFixed(7)}" lon="${p.longitude.toFixed(7)}">` +
    (p.altitude === null ? "" : `<ele>${p.altitude}</ele>`) +
    `<time>${new Date(p.time * 1000).toISOString()}</time></trkpt>`;
  const body = tracks
    .filter((t) => t.points.length)
    .map(
      (t) =>
        `<trk><name>${escapeXml(t.name)}</name>\n` +
        segments(t.points)
          .map((s) => `<trkseg>\n${s.map(point).join("\n")}\n</trkseg>`)
          .join("\n") +
        "\n</trk>",
    );
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<gpx version="1.1" creator="mesh-vnode" xmlns="http://www.topografix.com/GPX/1/1">\n${body.join("\n")}\n</gpx>\n`
  );
}
