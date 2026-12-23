/** Where the followed devices went: one day or more, all of them at once, as
 *  a line per device or by how well they were heard from here. */

import * as maplibregl from "maplibre-gl";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, useResource, type Node, type TrackIndex, type TrackPoint } from "../../api";
import { Icon } from "../../icons";
import { useTick } from "../../live";
import { useDevices } from "../../prefs";
import {
  Button,
  IconButton,
  Segmented,
  Select,
  clockTime,
  dayLabel,
  displayName,
  distanceLabel,
  nodeLabel,
  oneOf,
  precisionMeters,
  useStoredState,
} from "../../ui";
import DevicesSheet from "./DevicesSheet";
import { LABEL, LOCAL_COLOR, MapFrame, collection, feature, hasLastView, setData, useBaseMap } from "./base";
import {
  GAP_S,
  NO_SIGNAL_COLOR,
  RELAYED_COLOR,
  SIGNAL_STEPS,
  dayBounds,
  dayKey,
  indexAt,
  playbackClock,
  signalColor,
  signalLabel,
  speedAt,
  summarize,
  toGpx,
  type Track,
} from "./tracks";

/** A favourite with a track that is not one of the followed devices. */
const OTHER_COLOR = "#cbd5e1";

const COLOR_BY = [
  { value: "device", label: "Device" },
  { value: "signal", label: "Signal" },
] as const;
type ColorBy = (typeof COLOR_BY)[number]["value"];

/** However long the day was, it plays in about this many seconds. */
const PLAY_S = 25;

function addLayers(m: maplibregl.Map) {
  const line = ["==", ["geometry-type"], "LineString"] as maplibregl.ExpressionSpecification;
  const round = { "line-join": "round", "line-cap": "round" } as const;
  m.addSource("tracks", { type: "geojson", data: collection([]) });
  m.addSource("played", { type: "geojson", data: collection([]) });
  m.addSource("heads", { type: "geojson", data: collection([]) });
  for (const source of ["tracks", "played"]) {
    m.addLayer({
      id: `${source}-line`,
      type: "line",
      source,
      filter: ["all", line, ["!", ["get", "gap"]]],
      paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": ["get", "opacity"] },
      layout: round,
    });
    m.addLayer({
      id: `${source}-gap`,
      type: "line",
      source,
      filter: ["all", line, ["get", "gap"]],
      paint: { "line-color": ["get", "color"], "line-width": 1.5, "line-opacity": 0.5, "line-dasharray": [2, 3] },
    });
    m.addLayer({
      id: `${source}-point`,
      type: "circle",
      source,
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-color": ["get", "color"],
        "circle-radius": ["get", "radius"],
        "circle-opacity": ["get", "opacity"],
      },
    });
  }
  m.addLayer({
    id: "heads-dot",
    type: "circle",
    source: "heads",
    paint: {
      "circle-color": ["get", "color"],
      "circle-radius": 7,
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 2,
    },
  });
  m.addLayer({ id: "heads-label", type: "symbol", source: "heads", ...LABEL });
}

/** `ghost` draws what playback has not reached yet. */
function toGeoJSON(tracks: Track[], by: ColorBy, ghost: boolean) {
  const out: GeoJSON.Feature[] = [];
  const at = (p: TrackPoint) => [p.longitude, p.latitude];
  for (const t of tracks) {
    // Runs of points without a gap are one line each, the gaps are dashed.
    let run: TrackPoint[] = [];
    const lineOf = (points: TrackPoint[], gap: boolean) =>
      points.length > 1 &&
      out.push(
        feature(
          { type: "LineString", coordinates: points.map(at) },
          {
            color: by === "signal" ? NO_SIGNAL_COLOR : t.color,
            gap,
            opacity: ghost ? 0.25 : by === "signal" ? 0.4 : 0.9,
          },
        ),
      );
    for (const p of t.points) {
      const last = run[run.length - 1];
      if (last && p.time - last.time > GAP_S) {
        lineOf(run, false);
        lineOf([last, p], true);
        run = [];
      }
      run.push(p);
    }
    lineOf(run, false);
    for (const p of t.points)
      out.push(
        feature(
          { type: "Point", coordinates: at(p) },
          {
            color: by === "signal" ? signalColor(p) : t.color,
            radius: by === "signal" ? 5 : 3,
            opacity: ghost ? 0.25 : 0.95,
            time: p.time,
          },
        ),
      );
  }
  return collection(out);
}

export default function TracksMap({ modes, focus }: { modes: ReactNode; focus: number | null }) {
  const tick = useTick("nodes");
  const { devices } = useDevices();
  const index = useResource<TrackIndex[]>(() => api.tracks(), [tick]);
  const nodes = useResource<Node[]>(() => api.nodes(), [tick]);
  const { container, map, error } = useBaseMap(addLayers);
  const [by, setBy] = useStoredState<ColorBy>("vnode.trackColor", "device", oneOf(COLOR_BY.map((c) => c.value)));
  // Shown are the followed devices, unless switched here.
  const [switched, setSwitched] = useState<Record<number, boolean>>(focus === null ? {} : { [focus]: true });
  const [picked, setPicked] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);

  const followed = Object.keys(devices).map(Number);
  const isShown = (num: number) => switched[num] ?? (focus === null && num in devices);
  const recorded = index.data ?? [];
  const rows = [...new Set([...followed, ...recorded.map((r) => r.node_num)])].map((num) => {
    const node = nodes.data?.find((n) => n.node_num === num);
    const entry = recorded.find((r) => r.node_num === num);
    return {
      num,
      name: node ? nodeLabel(node) : entry ? displayName(entry.node) : "…",
      color: devices[num] ?? OTHER_COLOR,
      followed: num in devices,
      shown: isShown(num),
    };
  });
  const shown = rows.filter((r) => r.shown);
  const shownKey = shown.map((r) => r.num).join();

  // Days with anything on them, newest first. Opens on the newest.
  const days = useMemo(() => {
    const nums = new Set(shownKey.split(",").map(Number));
    return [...new Set(recorded.filter((r) => nums.has(r.node_num)).flatMap((r) => r.times.map(dayKey)))]
      .sort()
      .reverse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index.data, shownKey]);
  const today = dayKey(Date.now() / 1000);
  const range = picked ?? days[0] ?? today;
  const [since, until] = rangeBounds(range);

  const loaded = useResource<{ range: string; points: Record<number, TrackPoint[]> }>(async () => {
    const found = await Promise.all(shown.map((r) => api.track(r.num, since, until)));
    return { range, points: Object.fromEntries(shown.map((r, i) => [r.num, found[i]])) };
  }, [range, shownKey, range === today ? tick : 0]);
  const look = shown.map((r) => `${r.num}${r.name}${r.color}`).join();
  const tracks = useMemo<Track[]>(
    () => shown.map((r) => ({ num: r.num, name: r.name, color: r.color, points: loaded.data?.points[r.num] ?? [] })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loaded.data, look],
  );

  const playback = usePlayback(tracks, `${range}/${shownKey}`);
  const { time } = playback;

  useEffect(() => {
    if (map) setData(map, "tracks", toGeoJSON(tracks, by, time !== null));
  }, [map, tracks, by, time !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!map) return;
    const cut =
      time === null ? [] : tracks.map((t) => ({ ...t, points: t.points.slice(0, indexAt(t.points, time) + 1) }));
    setData(map, "played", toGeoJSON(cut, by, false));
  }, [map, tracks, by, time]);

  const home = nodes.data?.find((n) => n.is_local && n.latitude !== null && n.longitude !== null);
  useEffect(() => {
    if (!map) return;
    const heads = tracks.flatMap((t) => {
      const p = t.points[time === null ? t.points.length - 1 : indexAt(t.points, time)];
      return p
        ? [feature({ type: "Point", coordinates: [p.longitude, p.latitude] }, { color: t.color, label: t.name })]
        : [];
    });
    if (home && !tracks.some((t) => t.num === home.node_num))
      heads.push(
        feature(
          { type: "Point", coordinates: [home.longitude!, home.latitude!] },
          { color: LOCAL_COLOR, label: nodeLabel(home) },
        ),
      );
    setData(map, "heads", collection(heads));
  }, [map, tracks, time, home]);

  // Frame the tracks when the choice changed, not when a point arrives.
  const framed = useRef("");
  useEffect(() => {
    const points = tracks.flatMap((t) => t.points);
    const choice = `${range}/${shownKey}`;
    if (map && home && !points.length && !hasLastView())
      map.jumpTo({ center: [home.longitude!, home.latitude!], zoom: 12 });
    if (!map || !points.length || loaded.data?.range !== range || framed.current === choice) return;
    framed.current = choice;
    const bounds = new maplibregl.LngLatBounds();
    for (const p of points) bounds.extend([p.longitude, p.latitude]);
    const phone = map.getContainer().clientWidth < 640;
    map.fitBounds(bounds, {
      padding: phone ? { top: 70, bottom: 260, left: 30, right: 30 } : { top: 60, bottom: 60, left: 390, right: 60 },
      maxZoom: 15,
      duration: 0,
    });
  }, [map, tracks, range, shownKey, loaded.data, home]);

  // A tap on a point moves playback to it, which spells out what is known.
  const { seekTime } = playback;
  const seek = useRef(seekTime);
  seek.current = seekTime;
  useEffect(() => {
    if (!map) return;
    for (const layer of ["tracks-point", "played-point"]) {
      map.on("click", layer, (e) => seek.current(Number(e.features?.[0]?.properties?.time)));
      map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
    }
  }, [map]);

  const hasPoints = tracks.some((t) => t.points.length > 0);
  const step = (by: number) => {
    const next = days[days.indexOf(range) + by];
    if (next) setPicked(next);
  };
  const options = [
    ...(days.includes(range) || !range.includes("-") ? days : [range, ...days]).map((d) => ({
      value: d,
      label: dayLabel(dayBounds(d)[0]),
    })),
    { value: "7d", label: "Last 7 days" },
    { value: "all", label: "Everything stored" },
  ];

  return (
    <MapFrame container={container} error={error} controls={modes}>
      <div className="absolute inset-x-2 bottom-9 max-h-[50%] overflow-y-auto rounded-2xl bg-ink-900/95 p-3 shadow-xl sm:bottom-auto sm:left-3 sm:right-auto sm:top-16 sm:max-h-[calc(100%-5rem)] sm:w-88">
        {followed.length === 0 && (
          <>
            <p className="text-sm font-semibold text-mist-100">Follow the nodes you carry</p>
            <p className="mb-3 mt-1 text-xs text-mist-400">
              Their positions are kept from the moment you add them, as far as they share them with your node.
            </p>
            <Button tone="primary" className="mb-2 w-full" onClick={() => setManaging(true)}>
              <Icon name="plus" className="h-4 w-4" /> Add a device
            </Button>
          </>
        )}
        {rows.length > 0 && (
          <>
            <div className="flex items-center gap-1">
              <IconButton
                icon="back"
                label="Day before"
                disabled={!days[days.indexOf(range) + 1] || !range.includes("-")}
                onClick={() => step(1)}
              />
              <Select label="Day" className="flex-1" options={options} value={range} onChange={setPicked} />
              <IconButton
                icon="forward"
                label="Day after"
                disabled={days.indexOf(range) < 1}
                onClick={() => step(-1)}
              />
            </div>

            <ul className="my-2">
              {rows.map((r) => (
                <DeviceRow
                  key={r.num}
                  {...r}
                  points={loaded.data?.points[r.num] ?? []}
                  time={time}
                  onToggle={() => setSwitched((s) => ({ ...s, [r.num]: !r.shown }))}
                />
              ))}
            </ul>

            {hasPoints && (
              <div className="flex items-center gap-2">
                <IconButton
                  icon={playback.playing ? "pause" : "play"}
                  label={playback.playing ? "Pause" : "Play"}
                  onClick={playback.toggle}
                  className="bg-ink-800 text-mist-100 hover:bg-ink-700"
                />
                <input
                  type="range"
                  aria-label="Time"
                  min={0}
                  max={playback.length}
                  step="any"
                  value={playback.position ?? playback.length}
                  onChange={(e) => playback.seek(Number(e.target.value))}
                  className="min-w-0 flex-1 accent-accent-400"
                />
                <button
                  onClick={playback.reset}
                  disabled={time === null}
                  title="Show the whole track"
                  className="w-14 text-right text-xs tabular-nums text-mist-200"
                >
                  {time === null ? "All" : clockTime(time)}
                </button>
              </div>
            )}

            <div className="mt-3 flex items-center gap-2">
              <Segmented options={COLOR_BY} value={by} onChange={setBy} />
              <span className="flex-1" />
              <IconButton
                icon="download"
                label="Export as GPX"
                disabled={!hasPoints}
                onClick={() => download(`tracks-${range}.gpx`, toGpx(tracks))}
              />
              <IconButton icon="plus" label="Add or remove devices" onClick={() => setManaging(true)} />
            </div>
            {by === "signal" && <SignalLegend />}
          </>
        )}
      </div>
      {managing && <DevicesSheet nodes={nodes.data ?? []} onClose={() => setManaging(false)} />}
    </MapFrame>
  );
}

function rangeBounds(range: string): [number, number] {
  if (range.includes("-")) return dayBounds(range);
  // Whole days, so the range stays the same between two renders.
  const [start, end] = dayBounds(dayKey(Date.now() / 1000));
  return [range === "7d" ? start - 6 * 86400 : 0, end];
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/gpx+xml" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** A position in the playback of `tracks`. `time` is null while it is not in
 *  use, when the whole track shows. */
function usePlayback(tracks: Track[], subject: string) {
  const clock = useMemo(() => playbackClock(tracks), [tracks]);
  const [position, setPosition] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const { length } = clock;

  useEffect(() => {
    setPosition(null);
    setPlaying(false);
  }, [subject]);

  useEffect(() => {
    if (!playing) return;
    // Ten steps a second: each one redraws the track.
    const id = window.setInterval(() => setPosition((p) => Math.min(length, (p ?? 0) + length / PLAY_S / 10)), 100);
    return () => window.clearInterval(id);
  }, [playing, length]);
  useEffect(() => {
    if (playing && position !== null && position >= length) setPlaying(false);
  }, [playing, position, length]);

  return {
    playing,
    position,
    length,
    time: position === null ? null : clock.time(position),
    toggle: () => {
      if (!playing && (position === null || position >= length)) setPosition(0);
      setPlaying(!playing);
    },
    seek: (p: number) => {
      setPlaying(false);
      setPosition(p);
    },
    seekTime: (time: number) => {
      setPlaying(false);
      setPosition(clock.position(time));
    },
    reset: () => {
      setPlaying(false);
      setPosition(null);
    },
  };
}

function DeviceRow({
  name,
  color,
  shown,
  points,
  time,
  onToggle,
}: {
  name: string;
  color: string;
  shown: boolean;
  points: TrackPoint[];
  time: number | null;
  onToggle: () => void;
}) {
  return (
    <li>
      <button
        role="checkbox"
        aria-checked={shown}
        onClick={onToggle}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-ink-800"
      >
        <span
          className="h-3.5 w-3.5 shrink-0 rounded-full border-2"
          style={{ borderColor: color, background: shown ? color : "transparent" }}
        />
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm ${shown ? "text-mist-100" : "text-mist-400"}`}>{name}</span>
          {shown && <span className="block truncate text-xs text-mist-400">{describe(points, time)}</span>}
        </span>
      </button>
    </li>
  );
}

function describe(points: TrackPoint[], time: number | null): string {
  if (!points.length) return "No positions in this time";
  if (time !== null) {
    const i = indexAt(points, time);
    if (i < 0) return "Not heard yet";
    const speed = speedAt(points, i);
    return [
      clockTime(points[i].time),
      speed !== null && `${Math.round(speed)} km/h`,
      points[i].altitude !== null && `${points[i].altitude} m high`,
      signalLabel(points[i]),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const { meters, topSpeed } = summarize(points);
  const blur = precisionMeters(points[points.length - 1].precision_bits);
  return [
    meters > 0 ? distanceLabel(meters) : "Did not move",
    topSpeed >= 1 && `up to ${Math.round(topSpeed)} km/h`,
    blur > 50 ? `blurred to ±${distanceLabel(blur)}` : `last ${clockTime(points[points.length - 1].time)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function SignalLegend() {
  const items = [
    ...SIGNAL_STEPS.map((s) => [s.color, s.label]),
    [RELAYED_COLOR, "over a relay"],
    [NO_SIGNAL_COLOR, "unknown"],
  ];
  return (
    <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-mist-400" title="How well your node heard it">
      {items.map(([color, label]) => (
        <li key={label} className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
          {label}
        </li>
      ))}
    </ul>
  );
}
