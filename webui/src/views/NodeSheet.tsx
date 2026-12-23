/** One node, everywhere: opened from the node list, the map and a name in a
 *  conversation. It is also where a node is asked for something - a
 *  traceroute, its position, its telemetry or its node info - because those
 *  belong to the node rather than to any one view. */

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { api, useResource, type Channel, type Exchange, type Node, type NodeName } from "../api";
import { Icon } from "../icons";
import { useTick } from "../live";
import { useDevices } from "../prefs";
import {
  Battery,
  Button,
  CloseButton,
  Empty,
  ErrorNote,
  IconButton,
  NodeAvatar,
  Sheet,
  Toggle,
  batteryLabel,
  clockTime,
  displayName,
  distanceLabel,
  errorMessage,
  fullName,
  hopsLabel,
  nodeLabel,
  precisionMeters,
  relTime,
} from "../ui";

const KINDS: { kind: Exchange["kind"]; label: string; hint: string }[] = [
  { kind: "traceroute", label: "Traceroute", hint: "Which nodes repeat a message on its way there and back" },
  { kind: "position", label: "Position", hint: "Send this node our position and ask for its own" },
  { kind: "telemetry", label: "Telemetry", hint: "Ask for battery, voltage and channel use" },
  { kind: "nodeinfo", label: "Node info", hint: "Ask for the name, hardware and role" },
];

export default function NodeSheet({
  nodeNum,
  fallback,
  onClose,
}: {
  nodeNum: number;
  /** The name a message carried, for a node the database does not have yet. */
  fallback: NodeName;
  onClose: () => void;
}) {
  const nodesTick = useTick("nodes");
  const exchangesTick = useTick("exchanges");
  const nodes = useResource<Node[]>(() => api.nodes(), [nodesTick]);
  const channels = useResource<Channel[]>(() => api.channels(), []);
  const exchanges = useResource<Exchange[]>(() => api.exchanges(nodeNum, 20), [nodeNum, exchangesTick]);
  const [channel, setChannel] = useState(0);
  const [busy, setBusy] = useState<Exchange["kind"] | null>(null);
  const [starring, setStarring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());

  // Only while something is cooling down: the buttons come back by themselves.
  useEffect(() => {
    if (!Object.keys(asked).length) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [asked]);

  const { devices, follow, unfollow } = useDevices();
  const n = nodes.data?.find((x) => x.node_num === nodeNum) ?? null;
  const mine = n?.is_local ?? false;
  const hasPosition = n !== null && n.latitude !== null && n.longitude !== null;

  const leaveTo = (hash: string) => {
    onClose();
    location.hash = hash;
  };

  const star = async () => {
    setStarring(true);
    setError(null);
    try {
      await api.setFavorite(nodeNum, !n!.is_favorite);
      await nodes.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStarring(false);
    }
  };

  const ask = async (kind: Exchange["kind"]) => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    try {
      const { cooldown_s } = await api.exchange({ kind, node: nodeNum, channel });
      setAsked((a) => ({ ...a, [kind]: Date.now() + cooldown_s * 1000 }));
      void exchanges.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const cooling = (kind: Exchange["kind"]) => {
    const until = asked[kind];
    return until === undefined ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
  };

  return (
    <Sheet label="Node" onClose={onClose} className="max-w-md">
      <div className="mb-4 flex items-center gap-3">
        <NodeAvatar num={nodeNum} short={n?.short_name ?? fallback.short} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold text-mist-100">{n ? nodeLabel(n) : fullName(fallback)}</h2>
          <p className="text-xs text-mist-400">{mine ? "This node" : n ? `Heard ${relTime(n.last_heard)}` : ""}</p>
        </div>
        {n && !mine && (
          <IconButton
            icon="star"
            filled={!!n.is_favorite}
            label={n.is_favorite ? "Remove from the node's favourites" : "Add to the node's favourites"}
            disabled={starring}
            onClick={() => void star()}
            className={n.is_favorite ? "text-warn-400" : "text-mist-400 hover:text-mist-100"}
          />
        )}
        <CloseButton onClick={onClose} />
      </div>

      {/* These go through the hash, so they work from every view that shows a
          node without any of them having to know about the others. */}
      <div className="mb-4 flex gap-2">
        {!mine && (
          <Button tone="primary" className="flex-1" onClick={() => leaveTo(`messages/dm:${nodeNum}`)}>
            <Icon name="chat" className="h-4 w-4" /> Message
          </Button>
        )}
        {hasPosition && (
          <Button className="flex-1" onClick={() => leaveTo(`map/${nodeNum}`)}>
            <Icon name="map" className="h-4 w-4" /> On map
          </Button>
        )}
        {n?.tracked && (
          <Button className="flex-1" onClick={() => leaveTo(`tracks/${nodeNum}`)}>
            <Icon name="route" className="h-4 w-4" /> Track
          </Button>
        )}
      </div>

      {n && (
        <div className="mb-3 border-b border-ink-700 pb-2">
          <Toggle
            label="Follow on the map"
            hint="Keeps its track and telemetry"
            on={String(nodeNum) in devices}
            onChange={(on) => void (on ? follow(nodeNum) : unfollow(nodeNum)).catch((e) => setError(errorMessage(e)))}
          />
        </div>
      )}
      {n ? <NodeFactsTable node={n} /> : <Empty>{nodes.loading ? "Loading…" : "Not in the node list yet."}</Empty>}

      {!mine && (
        <section className="mt-4 border-t border-ink-700 pt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-mist-100">Ask this node</h3>
            <label className="flex items-center gap-1.5 text-xs text-mist-400">
              on
              <select
                value={channel}
                onChange={(e) => setChannel(Number(e.target.value))}
                className="rounded-lg bg-ink-800 px-2 py-1 text-xs text-mist-200"
              >
                {(channels.data ?? [{ index: 0, name: "primary" } as Channel]).map((c) => (
                  <option key={c.index} value={c.index}>
                    {c.index}: {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {KINDS.map(({ kind, label, hint }) => {
              const left = cooling(kind);
              return (
                <Button key={kind} onClick={() => void ask(kind)} disabled={busy !== null || left > 0} title={hint}>
                  {busy === kind ? "…" : left > 0 ? `${label} (${left}s)` : label}
                </Button>
              );
            })}
          </div>
          <ErrorNote>{error}</ErrorNote>
          <p className="mt-2 text-[11px] text-mist-400">
            The answer comes back over the mesh and can take minutes. A node without the channel picked here cannot read
            the question.
          </p>
        </section>
      )}

      {(exchanges.data?.length ?? 0) > 0 && (
        <section className="mt-4 border-t border-ink-700 pt-4">
          <h3 className="mb-2 text-sm font-semibold text-mist-100">Requests</h3>
          <ul className="space-y-2">
            {exchanges.data?.map((e) => (
              <li key={e.id} className="text-xs">
                <div className="text-mist-200">{exchangeLine(e)}</div>
                <div className="text-[11px] text-mist-400">
                  {clockTime(e.ts)} · channel {e.channel}
                  {e.origin && e.origin !== "webui" && e.direction === "out" && " · from an app"}
                </div>
                {e.kind === "traceroute" && e.status === "answered" && <RouteLines exchange={e} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Sheet>
  );
}

function NodeFactsTable({ node: n }: { node: Node }) {
  const blur = precisionMeters(n.precision_bits);
  const facts: [string, ReactNode][] = [
    [
      "Battery",
      n.battery_level !== null && (
        <>
          <Battery level={n.battery_level} />
          {n.voltage !== null && ` · ${n.voltage.toFixed(2)} V`}
        </>
      ),
    ],
    ["Distance", n.via_mqtt ? "via MQTT" : n.hops_away !== null && hopsLabel(n.hops_away)],
    ["Signal", n.snr !== null && `SNR ${n.snr.toFixed(1)} dB`],
    [
      "Position",
      n.latitude !== null && n.longitude !== null && (
        <>
          {n.latitude.toFixed(5)}, {n.longitude.toFixed(5)}
          {n.altitude !== null && ` · ${n.altitude} m`}
          <span className="block text-mist-400">
            {[blur > 0 && `within ±${distanceLabel(blur)}`, n.position_time && relTime(n.position_time)]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </>
      ),
    ],
    ["Hardware", [n.hw_model, n.role].filter(Boolean).join(" · ")],
    ["ID", <span className="font-mono">{n.node_id}</span>],
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
      {facts.map(
        ([label, value]) =>
          value && (
            <Fragment key={label}>
              <dt className="text-mist-400">{label}</dt>
              <dd className="min-w-0 text-mist-200">{value}</dd>
            </Fragment>
          ),
      )}
    </dl>
  );
}

const ASKED: Record<Exchange["kind"], string> = {
  traceroute: "traced the route",
  position: "asked for a position",
  telemetry: "asked for telemetry",
  nodeinfo: "asked for node info",
};

// What the same request reads like when it came the other way. The node
// answered it by itself, so these lines never have an outcome.
const WAS_ASKED: Record<Exchange["kind"], string> = {
  traceroute: "traced a route to this node",
  position: "asked this node for its position",
  telemetry: "asked this node for telemetry",
  nodeinfo: "asked this node for its node info",
};

/** One line for an exchange, as the card and the conversation both show it. */
export function exchangeLine(e: Exchange): string {
  if (e.direction === "in") return `${displayName(e.node)} ${WAS_ASKED[e.kind]}`;
  const who = e.origin && e.origin !== "webui" ? "Your app" : "You";
  return `${who} ${ASKED[e.kind]}${outcome(e)}`;
}

function outcome(e: Exchange): string {
  switch (e.status) {
    case "sent":
      return " · waiting for an answer";
    case "failed":
      return ` · failed${e.error ? ` (${e.error})` : ""}`;
    case "expired":
      return " · no answer";
    case "heard":
      return "";
    case "answered":
      break;
  }
  const r = e.result;
  if (!r) return " · answered";
  if (e.kind === "traceroute") {
    const hops = r.route?.length ?? 0;
    return hops === 0 ? " · direct, no relay" : ` · ${hops} relay${hops > 1 ? "s" : ""}`;
  }
  if (e.kind === "telemetry" && r.battery_level !== undefined) {
    return ` · ${batteryLabel(r.battery_level)}${r.voltage !== undefined ? `, ${r.voltage.toFixed(2)} V` : ""}`;
  }
  if (e.kind === "position" && r.latitude !== undefined) {
    return ` · ${r.latitude.toFixed(4)}, ${r.longitude?.toFixed(4)}`;
  }
  return " · answered";
}

/** The path out and the path home, each hop with the signal it was heard at.
 *  They are listed separately because they need not be the same route: the
 *  answer can come back a different way from the way the question went. */
function RouteLines({ exchange: e }: { exchange: Exchange }) {
  const r = e.result;
  if (!r) return null;
  const peer = displayName(e.node);
  const leg = (start: string, names: NodeName[] | undefined, snr: (number | null)[] | undefined, end: string) => {
    const hops = names ?? [];
    if (!hops.length && !snr?.length) return null;
    return [
      start,
      ...hops.map((name, i) => `${displayName(name)}${fmtSnr(snr?.[i])}`),
      `${end}${fmtSnr(snr?.[hops.length])}`,
    ].join(" → ");
  };
  const there = leg("this node", r.route_names, r.snr_towards, peer);
  const back = leg(peer, r.route_back_names, r.snr_back, "this node");
  return (
    <div className="mt-0.5 space-y-0.5 text-[11px] text-mist-400">
      {there && <div>→ {there}</div>}
      {back && <div>← {back}</div>}
    </div>
  );
}

function fmtSnr(snr: number | null | undefined): string {
  return snr === null || snr === undefined ? "" : ` (${snr.toFixed(1)} dB)`;
}
