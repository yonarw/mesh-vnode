/** The basemap both map views draw on. */

import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { mapProvider } from "../../maps";
import { usePrefs } from "../../prefs";

// Without this maplibre looks for its worker beside our bundle, under a name
// the build does not produce.
maplibregl.setWorkerUrl(workerUrl);

export const LOCAL_COLOR = "#60a5fa";
export const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export const feature = (geometry: GeoJSON.Geometry, properties: GeoJSON.GeoJsonProperties): GeoJSON.Feature => ({
  type: "Feature",
  geometry,
  properties,
});
export const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({
  type: "FeatureCollection",
  features,
});

export const setData = (m: maplibregl.Map, source: string, data: GeoJSON.FeatureCollection) =>
  void (m.getSource(source) as maplibregl.GeoJSONSource | undefined)?.setData(data);

export const LABEL = {
  layout: {
    "text-field": ["get", "label"],
    "text-size": 11,
    "text-offset": [0, 1.1],
    "text-anchor": "top",
    "text-optional": true,
  },
  paint: { "text-color": "#c6d0e0", "text-halo-color": "#070b14", "text-halo-width": 1.5 },
} as Pick<maplibregl.SymbolLayerSpecification, "layout" | "paint">;

/** CARTO's style, tiles, sprites and glyphs all come from *.basemaps.cartocdn.com
 *  and all take the key as `?key=`. Any other host is left alone, so the key is
 *  never sent to another provider. */
function withKey(url: string, key: string): string {
  if (!key) return url;
  try {
    const u = new URL(url);
    if (!(u.hostname === "basemaps.cartocdn.com" || u.hostname.endsWith(".basemaps.cartocdn.com"))) return url;
    if (!u.searchParams.has("key")) u.searchParams.set("key", key);
    return u.toString();
  } catch {
    return url;
  }
}

/** Where the map was left, so changing the view or the tab does not lose it. */
let lastView: { center: maplibregl.LngLatLike; zoom: number } | null = null;

export const hasLastView = () => lastView !== null;

/** A map in `container` for as long as the component lives. `map` is null
 *  until it has loaded and `addLayers` has run; it is a new object after the
 *  basemap changed, so effects that depend on it draw again. */
export function useBaseMap(addLayers: (m: maplibregl.Map) => void) {
  const { prefs } = usePrefs();
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [error, setError] = useState<string | null>(null);
  const layers = useRef(addLayers);

  const provider = prefs?.map_provider;
  const style = prefs?.map_style ?? "dark";
  // Only CARTO takes a key; with any other provider it stays in the database.
  const key = provider === "carto" ? (prefs?.carto_api_key ?? "") : "";

  useEffect(() => {
    if (!container.current || !provider) return;
    setError(null);
    const m = new maplibregl.Map({
      container: container.current,
      style: withKey(mapProvider(provider).styleUrl(style), key),
      transformRequest: (url) => ({ url: withKey(url, key) }),
      ...(lastView ?? { center: [0, 30], zoom: 1.5 }),
      attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("moveend", () => {
      lastView = { center: m.getCenter(), zoom: m.getZoom() };
    });
    m.on("error", (e) => {
      const status = (e.error as { status?: number } | undefined)?.status;
      if (status === 401 || status === 403)
        setError(
          provider === "carto"
            ? "CARTO refused the map key for this address. Check it under More, Settings."
            : "The basemap provider refused the request. Try another one under More, Settings.",
        );
    });
    m.on("load", () => {
      layers.current(m);
      setMap(m);
    });
    return () => {
      setMap(null);
      m.remove();
    };
  }, [provider, style, key]);

  return { container, map, error };
}

export function MapFrame({
  container,
  error,
  controls,
  children,
}: {
  container: RefObject<HTMLDivElement | null>;
  error: string | null;
  /** Over the top left corner; the zoom buttons have the right one. */
  controls: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="relative h-full overflow-hidden">
      {/* Inline, not `absolute inset-0`: maplibre-gl.css sets
          `.maplibregl-map { position: relative }`, and as unlayered CSS it
          beats Tailwind's layered utilities, which left the map 0px tall. */}
      <div ref={container} style={{ position: "absolute", inset: 0 }} />
      <div className="absolute left-3 right-14 top-3 flex flex-wrap items-start gap-2">
        {controls}
        {error && <p className="rounded-lg bg-ink-900 px-3 py-2 text-xs text-alert-400">{error}</p>}
      </div>
      {children}
    </div>
  );
}
