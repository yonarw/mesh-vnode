import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { api, useLiveEvents, useResource, type Channel, type Conversations, type Status as StatusT } from "./api";
import { Icon, type IconName } from "./icons";
import { TicksContext, useTicks } from "./live";
import { maybeNotify, onNotificationOpen } from "./notify";
import { PrefsProvider, convKey, parseConvKey, usePrefs, type Target } from "./prefs";
import { Empty, Segmented, oneOf, useMediaQuery, useStoredState } from "./ui";
import type { MapMode } from "./views/Map";
import Messages, { UnreadBadge } from "./views/Messages";
import Nodes from "./views/Nodes";
import Settings from "./views/Settings";
import Status from "./views/Status";

// Recharts and MapLibre are most of the bundle; the phone only pays for them
// on their own tabs.
const Telemetry = lazy(() => import("./views/Telemetry"));
const MapView = lazy(() => import("./views/Map"));

const MORE = [
  { value: "telemetry", label: "Telemetry" },
  { value: "status", label: "Status" },
  { value: "settings", label: "Settings" },
] as const;
type MorePage = (typeof MORE)[number]["value"];
type Page = "messages" | "map" | "nodes" | MorePage;

const isMore = (p: string): p is MorePage => MORE.some((m) => m.value === p);

const TABS: { page: Page; label: string; icon: IconName }[] = [
  { page: "messages", label: "Chats", icon: "chat" },
  { page: "map", label: "Map", icon: "map" },
  { page: "nodes", label: "Nodes", icon: "nodes" },
  { page: "telemetry", label: "More", icon: "more" },
];

interface Route {
  page: Page;
  conv: Target | null;
  mapMode: MapMode;
  mapNode: number | null;
}

/** Where we are lives in the hash, so the phone's back button works and a
 *  reload lands where you were: `#<page>`, `#messages/<conversation>` (ch:1,
 *  dm:123456), `#map/<node number>` or `#tracks/<node number>`. */
function parseHash(): Route {
  const [id, rest = ""] = location.hash.replace("#", "").split("/");
  const page: Page = id === "tracks" ? "map" : id === "map" || id === "nodes" || isMore(id) ? id : "messages";
  return {
    page,
    conv: page === "messages" ? parseConvKey(rest) : null,
    mapMode: id === "tracks" ? "tracks" : "map",
    mapNode: page === "map" && /^\d+$/.test(rest) ? Number(rest) : null,
  };
}

function useRoute(): Route {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const sync = () => setRoute(parseHash());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  return route;
}

export default function App() {
  return (
    <PrefsProvider>
      <Shell />
    </PrefsProvider>
  );
}

function Shell() {
  const { page, conv, mapMode, mapNode } = useRoute();
  const [lastMapMode, setLastMapMode] = useStoredState<MapMode>("vnode.mapMode", "map", oneOf(["map", "tracks"]));
  useEffect(() => {
    if (page === "map") setLastMapMode(mapMode);
  }, [page, mapMode, setLastMapMode]);
  const wide = useMediaQuery("(min-width: 768px)");
  useEffect(
    () =>
      onNotificationOpen((hash) => {
        location.hash = hash;
      }),
    [],
  );

  const { ticks, bump } = useTicks();
  const status = useResource<StatusT>(() => api.status(), [ticks.status]);
  const { prefs } = usePrefs();
  const configAt = status.data?.upstream.config_captured_at;
  const convos = useResource<Conversations>(() => api.conversations(), [ticks.conversations, configAt]);
  const up = status.data?.upstream;

  // The live handler reads these through a ref: it is registered once.
  const live = useRef({ myNum: null as number | null, muted: [] as string[], channels: [] as Channel[], viewing: "" });
  live.current = {
    myNum: up?.my_node_num ?? null,
    muted: prefs?.muted ?? [],
    channels: convos.data?.channels ?? [],
    // The conversation on screen, so a message there does not also ping.
    viewing: conv ? convKey(conv) : "",
  };
  const online = useLiveEvents(
    useCallback(
      (ev) => {
        bump(ev.event);
        if (ev.event === "packet" && typeof ev.payload.seq === "number") {
          const c = live.current;
          void maybeNotify(ev.payload.seq, {
            myNum: c.myNum,
            muted: c.muted,
            viewing: c.viewing,
            channelName: (i) => c.channels.find((ch) => ch.index === i)?.name ?? `channel ${i}`,
          });
        }
      },
      [bump],
    ),
  );

  // Fallback poll, in case the socket is up but silent.
  useEffect(() => {
    const id = window.setInterval(() => bump(), 30000);
    return () => window.clearInterval(id);
  }, [bump]);

  const me = up?.my_short_name || up?.my_long_name || up?.my_node_id;
  const unread = [...(convos.data?.channels ?? []).map((c) => ({ key: `ch:${c.index}`, n: c.unread }))]
    .concat((convos.data?.direct ?? []).map((d) => ({ key: `dm:${d.node_num}`, n: d.unread })))
    .filter((c) => !prefs?.muted.includes(c.key) && !prefs?.hidden.includes(c.key))
    .reduce((sum, c) => sum + c.n, 0);

  useEffect(() => {
    document.title = `${unread ? `(${unread}) ` : ""}${me ? `${me} · ` : ""}mesh-vnode`;
  }, [me, unread]);

  const problem = status.error
    ? `The service does not answer: ${status.error}`
    : up && !up.connected
      ? "Your node is not reachable. New messages arrive once it is back."
      : null;
  // An open chat gets the whole phone screen; its back button leads out.
  const chatOnly = !wide && conv !== null;
  const tabs = TABS.map((t) => (
    <Tab
      key={t.page}
      {...t}
      href={`#${t.page === "map" ? lastMapMode : t.page}`}
      active={t.page === page || (t.label === "More" && isMore(page))}
      badge={t.page === "messages" ? unread : 0}
    />
  ));

  return (
    <TicksContext.Provider value={ticks}>
      <div className="flex h-full flex-col">
        {!chatOnly && (
          <header className="safe-top shrink-0 px-4">
            <div className="flex h-12 items-center gap-6 md:h-14">
              <NodeName status={status.data} live={online} />
              {wide && <nav className="flex gap-1">{tabs}</nav>}
            </div>
          </header>
        )}
        {problem && (
          <p role="alert" className="mx-4 mb-2 shrink-0 rounded-lg bg-alert-400/15 px-3 py-2 text-xs text-alert-400">
            {problem}
          </p>
        )}

        <main className={`min-h-0 flex-1 ${chatOnly ? "safe-top px-3" : page === "map" ? "" : "px-3 md:px-4 md:pb-4"}`}>
          {page === "messages" && (
            <Messages convos={convos.data} myNodeNum={up?.my_node_num ?? null} open={conv} wide={wide} />
          )}
          {page === "map" && (
            <Suspense fallback={<Empty>Loading map…</Empty>}>
              <MapView mode={mapMode} focus={mapNode} />
            </Suspense>
          )}
          {page === "nodes" && <Nodes />}
          {isMore(page) && (
            <div className="mx-auto flex h-full max-w-3xl flex-col gap-3">
              <Segmented options={MORE} value={page} onChange={(p) => (location.hash = p)} />
              <div className="min-h-0 flex-1 overflow-y-auto pb-4">
                {page === "telemetry" && (
                  <Suspense fallback={<Empty>Loading charts…</Empty>}>
                    <Telemetry />
                  </Suspense>
                )}
                {page === "status" && <Status status={status.data} />}
                {page === "settings" && <Settings status={status.data} />}
              </div>
            </div>
          )}
        </main>

        {!wide && !chatOnly && (
          <nav className="safe-bottom shrink-0 border-t border-ink-800 bg-ink-900">
            <div className="flex">{tabs}</div>
          </nav>
        )}
      </div>
    </TicksContext.Provider>
  );
}

function Tab({
  href,
  label,
  icon,
  active,
  badge,
}: {
  href: string;
  label: string;
  icon: IconName;
  active: boolean;
  badge: number;
}) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={`relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium md:flex-row md:gap-2 md:rounded-lg md:px-3 md:text-sm ${
        active ? "text-accent-400 md:bg-ink-800" : "text-mist-400 hover:text-mist-100"
      }`}
    >
      <Icon name={icon} />
      {label}
      <UnreadBadge count={badge} className="absolute left-1/2 top-0.5 ml-1.5 md:static md:ml-0" />
    </a>
  );
}

function NodeName({ status, live }: { status: StatusT | null; live: boolean }) {
  const up = status?.upstream;
  const [tone, state] = !up?.connected
    ? ["bg-alert-400", "node not connected"]
    : live
      ? ["bg-signal-400", "connected"]
      : ["bg-warn-400", "no live updates, refreshing every 30 s"];
  return (
    <h1 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-mist-100" title={state}>
      <span className={`h-2 w-2 shrink-0 rounded-full ${tone}`} role="img" aria-label={state} />
      <span className="truncate">{up?.my_long_name || up?.my_short_name || up?.my_node_id || "mesh-vnode"}</span>
    </h1>
  );
}
