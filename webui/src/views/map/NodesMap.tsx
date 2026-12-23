/** Where every node is.
 *
 * A node that shares its position blurred (precision_bits < 32) sends the
 * centre of a grid cell; the circle around it is that cell, so the dot is not
 * read as more exact than it is. */

import * as maplibregl from "maplibre-gl";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, useResource, type Node } from "../../api";
import { useTick } from "../../live";
import {
  Button,
  CloseButton,
  IconButton,
  NodeAvatar,
  Select,
  distanceLabel,
  hopsLabel,
  nodeLabel,
  oneOf,
  precisionMeters,
  relTime,
  useStoredState,
} from "../../ui";
import NodeSheet from "../NodeSheet";
import { EMPTY, LABEL, LOCAL_COLOR, MapFrame, collection, feature, hasLastView, setData, useBaseMap } from "./base";

const HEARD = [
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "any", label: "Any time" },
] as const;
type Heard = (typeof HEARD)[number]["value"];
const HEARD_SECONDS: Record<Heard, number | null> = { "24h": 86400, "7d": 604800, any: null };

function circle(lon: number, lat: number, meters: number, steps = 48): [number, number][] {
  const out: [number, number][] = [];
  const dLat = meters / 111_320;
  const dLon = meters / (111_320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    out.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return out;
}

/** Heard within this long counts as online, as ONLINE_WINDOW_S in the backend. */
const ONLINE_S = 2 * 3600;

const FAVORITE_COLOR = "#fbbf24";
const UNKNOWN_HOPS_COLOR = "#94a3b8";
const NAMELESS_COLOR = "#475569";
/** By hops away: direct, 1, 2, 3, 4, and 5 or more. */
const HOP_COLORS = ["#4ade80", "#2dd4bf", "#a78bfa", "#e879f9", "#fb7185", "#f4511e"];

const nameless = (n: Node) => !n.short_name && !n.long_name;
const online = (n: Node, now: number) => n.last_heard !== null && now - n.last_heard <= ONLINE_S;

/** A node heard only by its position, never its node info, has no name to
 *  show: it stays small, muted and unlabelled rather than showing its id. */
function nodeProps(n: Node, now: number) {
  return {
    num: n.node_num,
    label: n.short_name || n.long_name || "",
    color: n.is_local
      ? LOCAL_COLOR
      : n.is_favorite
        ? FAVORITE_COLOR
        : nameless(n)
          ? NAMELESS_COLOR
          : n.hops_away === null
            ? UNKNOWN_HOPS_COLOR
            : HOP_COLORS[Math.min(n.hops_away, HOP_COLORS.length - 1)],
    radius: n.is_local ? 7 : n.is_favorite ? 6 : nameless(n) ? 4 : 5,
    opacity: n.is_local || online(n, now) ? 1 : 0.45,
  };
}

/** Which node of a stack speaks for it: ours, favourites, then online and
 *  near before stale and far, nameless last. */
function rank(n: Node, now: number): number {
  if (n.is_local) return 0;
  if (n.is_favorite) return 1;
  return 2 + (nameless(n) ? 20 : 0) + (online(n, now) ? 0 : 10) + (n.hops_away ?? 8) / 10;
}

/** Nodes at the very same coordinates. Blurred positions are snapped to the
 *  centre of their grid cell, so on a busy mesh many nodes share one. */
type Stack = { key: string; lon: number; lat: number; nodes: Node[] };

const stackKey = (n: Node) => `${n.longitude},${n.latitude}`;

function stackNodes(nodes: Node[]): Stack[] {
  const now = Date.now() / 1000;
  const stacks = new Map<string, Stack>();
  for (const n of nodes) {
    const key = stackKey(n);
    const s = stacks.get(key);
    if (s) s.nodes.push(n);
    else stacks.set(key, { key, lon: n.longitude as number, lat: n.latitude as number, nodes: [n] });
  }
  for (const s of stacks.values()) s.nodes.sort((a, b) => rank(a, now) - rank(b, now));
  return [...stacks.values()];
}

/** Single nodes, and a counted dot for each stack except the fanned-out one.
 *  Precision circles are drawn once per stack, not once per node in it. */
function toGeoJSON(stacks: Stack[], fanned: string | null) {
  const now = Date.now() / 1000;
  const points: GeoJSON.Feature[] = [];
  const areas: GeoJSON.Feature[] = [];
  for (const s of stacks) {
    const top = nodeProps(s.nodes[0], now);
    const at: GeoJSON.Point = { type: "Point", coordinates: [s.lon, s.lat] };
    if (s.nodes.length === 1) points.push(feature(at, top));
    else if (s.key !== fanned)
      points.push(feature(at, { key: s.key, count: s.nodes.length, color: top.color, opacity: top.opacity }));
    for (const r of new Set(s.nodes.map((n) => precisionMeters(n.precision_bits))))
      if (r > 0) areas.push(feature({ type: "Polygon", coordinates: [circle(s.lon, s.lat, r)] }, { color: top.color }));
  }
  return { points: collection(points), areas: collection(areas) };
}

/** Spacing of a fanned-out stack, in screen pixels. */
const FAN_MIN_RADIUS_PX = 30;
const FAN_GAP_PX = 26;

/** A label on the far side of its dot from the stack centre, so it does not
 *  cover the neighbouring dots on the ring. */
function outward(a: number) {
  const [x, y] = [Math.cos(a), Math.sin(a)];
  const v = y > 0.4 ? "top" : y < -0.4 ? "bottom" : "";
  const h = x > 0.4 ? "left" : x < -0.4 ? "right" : "";
  return { anchor: [v, h].filter(Boolean).join("-") || "center", offset: [x * 0.7, y * 0.7] };
}

/** A stack's nodes on a ring around the position they share, each with a leg
 *  back to it. Laid out in pixels, so it is redrawn as the map moves. */
function fanGeoJSON(m: maplibregl.Map, s: Stack): GeoJSON.FeatureCollection {
  const now = Date.now() / 1000;
  const c = m.project([s.lon, s.lat]);
  const r = Math.max(FAN_MIN_RADIUS_PX, (s.nodes.length * FAN_GAP_PX) / (2 * Math.PI));
  return collection(
    s.nodes.flatMap((n, i) => {
      const a = -Math.PI / 2 + (i / s.nodes.length) * 2 * Math.PI;
      const at = m.unproject([c.x + r * Math.cos(a), c.y + r * Math.sin(a)]).toArray();
      const props = nodeProps(n, now);
      return [
        feature({ type: "LineString", coordinates: [[s.lon, s.lat], at] }, { color: props.color }),
        feature({ type: "Point", coordinates: at }, { ...props, ...outward(a) }),
      ];
    }),
  );
}

/** Bounds of a circle around a point: the opening view is this node and
 *  what is within reach of it, not every node ever heard (one with a bogus
 *  position on another continent would zoom the map out to the world). */
function aroundBounds(lon: number, lat: number, meters: number): maplibregl.LngLatBounds {
  const dLat = meters / 111_320;
  const dLon = meters / (111_320 * Math.cos((lat * Math.PI) / 180));
  return new maplibregl.LngLatBounds([lon - dLon, lat - dLat], [lon + dLon, lat + dLat]);
}

const OPENING_RADIUS_M = 10_000;

/** Shared by single nodes and the nodes of a fanned-out stack. */
const DOT_PAINT = {
  "circle-radius": ["get", "radius"],
  "circle-color": ["get", "color"],
  "circle-opacity": ["get", "opacity"],
  "circle-stroke-color": "#070b14",
  "circle-stroke-width": 1.5,
  "circle-stroke-opacity": ["get", "opacity"],
} as maplibregl.CircleLayerSpecification["paint"];

const isStack = ["has", "count"] as maplibregl.ExpressionSpecification;
const isPoint = ["==", ["geometry-type"], "Point"] as maplibregl.ExpressionSpecification;

const LEGEND: [string, string][] = [
  [LOCAL_COLOR, "this node"],
  [FAVORITE_COLOR, "favourite"],
  [HOP_COLORS[0], "direct"],
  ...HOP_COLORS.slice(1).map((c, i): [string, string] => [
    c,
    i + 2 === HOP_COLORS.length ? `${i + 1}+ hops` : hopsLabel(i + 1),
  ]),
  [UNKNOWN_HOPS_COLOR, "hops unknown"],
  [NAMELESS_COLOR, "name not heard"],
];

function addLayers(m: maplibregl.Map) {
  m.addSource("areas", { type: "geojson", data: EMPTY });
  m.addSource("nodes", { type: "geojson", data: EMPTY });
  m.addSource("fan", { type: "geojson", data: EMPTY });
  m.addLayer({
    id: "areas-fill",
    type: "fill",
    source: "areas",
    paint: { "fill-color": ["get", "color"], "fill-opacity": 0.05 },
  });
  m.addLayer({
    id: "areas-line",
    type: "line",
    source: "areas",
    paint: { "line-color": ["get", "color"], "line-opacity": 0.5, "line-width": 1 },
  });
  m.addLayer({ id: "nodes-dot", type: "circle", source: "nodes", filter: ["!", isStack], paint: DOT_PAINT });
  m.addLayer({
    id: "stacks-dot",
    type: "circle",
    source: "nodes",
    filter: isStack,
    paint: { ...DOT_PAINT, "circle-radius": 9 },
  });
  m.addLayer({
    id: "stacks-count",
    type: "symbol",
    source: "nodes",
    filter: isStack,
    layout: { "text-field": ["to-string", ["get", "count"]], "text-size": 10, "text-allow-overlap": true },
    paint: { "text-color": "#070b14", "text-opacity": ["get", "opacity"] },
  });
  m.addLayer({ id: "nodes-label", type: "symbol", source: "nodes", filter: ["!", isStack], ...LABEL });
  m.addLayer({
    id: "fan-legs",
    type: "line",
    source: "fan",
    filter: ["==", ["geometry-type"], "LineString"],
    paint: { "line-color": ["get", "color"], "line-opacity": 0.8, "line-width": 1.5 },
  });
  m.addLayer({ id: "fan-dot", type: "circle", source: "fan", filter: isPoint, paint: DOT_PAINT });
  m.addLayer({
    id: "fan-label",
    type: "symbol",
    source: "fan",
    filter: isPoint,
    layout: { ...LABEL.layout, "text-anchor": ["get", "anchor"], "text-offset": ["get", "offset"] },
    paint: LABEL.paint,
  });
}

const CLICKABLE = ["nodes-dot", "fan-dot", "stacks-dot"];

export default function NodesMap({
  modes,
  focus,
}: {
  modes: ReactNode;
  /** A node to centre on, e.g. from "Show on map" in a node's card. */
  focus: number | null;
}) {
  const tick = useTick("nodes");
  const nodes = useResource<Node[]>(() => api.nodes(), [tick]);
  const [heard, setHeard] = useStoredState<Heard>("vnode.mapHeard", "7d", oneOf(HEARD.map((h) => h.value)));
  const [selected, setSelected] = useState<number | null>(focus);
  // The stack clicked open. Without one, the selected node's stack is fanned
  // out, so the selected node is always visible on its own.
  const [expanded, setExpanded] = useState<string | null>(null);
  const [details, setDetails] = useState<Node | null>(null);
  const [legend, setLegend] = useState(false);
  const { container, map, error } = useBaseMap(addLayers);
  const fitted = useRef(hasLastView() && focus === null);

  const placed = useMemo(() => {
    const now = Date.now() / 1000;
    const window = HEARD_SECONDS[heard];
    return (nodes.data ?? []).filter(
      (n) =>
        n.latitude !== null &&
        n.longitude !== null &&
        !(n.latitude === 0 && n.longitude === 0) &&
        (n.is_local ||
          n.is_favorite ||
          n.node_num === focus ||
          window === null ||
          (n.last_heard !== null && now - n.last_heard <= window)),
    );
  }, [nodes.data, heard, focus]);

  const stacks = useMemo(() => stackNodes(placed), [placed]);
  const selectedNode = placed.find((n) => n.node_num === selected) ?? null;
  const fanKey = expanded ?? (selectedNode ? stackKey(selectedNode) : null);
  const fan = useMemo(() => stacks.find((s) => s.key === fanKey && s.nodes.length > 1) ?? null, [stacks, fanKey]);

  useEffect(() => {
    if (!map) return;
    for (const layer of CLICKABLE) {
      map.on("click", layer, (e) => {
        const props = e.features?.[0]?.properties;
        if (typeof props?.key === "string") setExpanded(props.key);
        else if (typeof props?.num === "number") {
          setSelected(props.num);
          if (layer === "nodes-dot") setExpanded(null);
        }
      });
      map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
    }
    // A click on open map folds an opened stack back up.
    map.on("click", (e) => {
      if (!map.queryRenderedFeatures(e.point, { layers: CLICKABLE }).length) setExpanded(null);
    });
  }, [map]);

  useEffect(() => {
    if (!map) return;
    const { points, areas } = toGeoJSON(stacks, fan?.key ?? null);
    setData(map, "nodes", points);
    setData(map, "areas", areas);
  }, [stacks, fan, map]);

  useEffect(() => {
    if (!map) return;
    if (!fan) {
      setData(map, "fan", EMPTY);
      return;
    }
    const draw = () => setData(map, "fan", fanGeoJSON(map, fan));
    draw();
    map.on("move", draw);
    return () => {
      map.off("move", draw);
    };
  }, [fan, map]);

  // Opening view: the focused node, else this node and 10 km around it, else
  // (no own position) everything placed.
  useEffect(() => {
    if (!map || fitted.current || !placed.length) return;
    fitted.current = true;
    const target = placed.find((n) => n.node_num === focus) ?? placed.find((n) => n.is_local);
    if (target) {
      const radius = focus === null ? OPENING_RADIUS_M : 2_000;
      map.fitBounds(aroundBounds(target.longitude as number, target.latitude as number, radius), {
        padding: 20,
        duration: 0,
      });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const n of placed) bounds.extend([n.longitude as number, n.latitude as number]);
    map.fitBounds(bounds, { padding: 40, maxZoom: 13, duration: 0 });
  }, [placed, map, focus]);

  return (
    <MapFrame
      container={container}
      error={error}
      controls={
        <>
          {modes}
          <Select label="Heard" className="shadow-lg" options={HEARD} value={heard} onChange={setHeard} />
          <IconButton
            icon="info"
            label="What the map shows"
            aria-expanded={legend}
            onClick={() => setLegend((l) => !l)}
            className="-mt-1 text-mist-200 hover:text-mist-100"
          />
          {legend && <Legend />}
        </>
      }
    >
      {selectedNode && !legend && (
        <NodeCard node={selectedNode} onClose={() => setSelected(null)} onDetails={() => setDetails(selectedNode)} />
      )}
      {details && (
        <NodeSheet
          nodeNum={details.node_num}
          fallback={{ short: details.short_name, long: details.long_name, id: details.node_id }}
          onClose={() => setDetails(null)}
        />
      )}
    </MapFrame>
  );
}

function Legend() {
  return (
    <div className="w-full max-w-xs space-y-2 rounded-xl bg-ink-900/95 p-3 text-xs text-mist-400 shadow-lg">
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-mist-200">
        {LEGEND.map(([color, label]) => (
          <li key={label} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
            {label}
          </li>
        ))}
      </ul>
      <p>Faded: not heard in the past 2 hours. Favourites stay on the map however old they are.</p>
      <p>A number is several nodes at one position; tap it to fan them out.</p>
      <p>A circle shows how far a blurred position can be off.</p>
    </div>
  );
}

function NodeCard({ node: n, onClose, onDetails }: { node: Node; onClose: () => void; onDetails: () => void }) {
  const blur = precisionMeters(n.precision_bits);
  return (
    <div className="absolute inset-x-3 bottom-10 rounded-xl bg-ink-900/95 p-3 text-xs shadow-xl sm:bottom-3 sm:right-auto sm:w-80">
      <div className="flex items-center gap-3">
        <NodeAvatar num={n.node_num} short={n.short_name} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-mist-100">{nodeLabel(n)}</div>
          <div className="text-mist-400">
            {[
              `Heard ${relTime(n.last_heard)}`,
              n.hops_away !== null && !n.is_local && hopsLabel(n.hops_away),
              blur > 0 && `within ±${distanceLabel(blur)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="mt-3 flex gap-2">
        {!n.is_local && (
          <Button tone="primary" className="flex-1" onClick={() => (location.hash = `messages/dm:${n.node_num}`)}>
            Message
          </Button>
        )}
        {n.tracked && (
          <Button className="flex-1" onClick={() => (location.hash = `tracks/${n.node_num}`)}>
            Track
          </Button>
        )}
        <Button className="flex-1" onClick={onDetails}>
          Details
        </Button>
      </div>
    </div>
  );
}
