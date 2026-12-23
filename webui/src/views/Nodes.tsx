import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, useResource, type Node } from "../api";
import { useTick } from "../live";
import { Icon } from "../icons";
import {
  Battery,
  Button,
  Chip,
  Empty,
  NodeAvatar,
  Select,
  hopsLabel,
  nodeLabel,
  oneOf,
  relTime,
  useStoredState,
} from "../ui";
import NodeSheet from "./NodeSheet";

const HEARD = ["1h", "24h", "7d", "any"] as const;
const SORTS = ["heard", "name", "snr", "hops"] as const;
type Heard = (typeof HEARD)[number];
type Sort = (typeof SORTS)[number];

interface Filters {
  favoritesOnly: boolean;
  heard: Heard;
  directOnly: boolean;
  hideMqtt: boolean;
  sort: Sort;
}

const DEFAULTS: Filters = { favoritesOnly: false, heard: "24h", directOnly: false, hideMqtt: false, sort: "heard" };

const isFilters = (v: unknown): v is Filters =>
  typeof v === "object" && v !== null && oneOf(HEARD)((v as Filters).heard) && oneOf(SORTS)((v as Filters).sort);

const HEARD_SECONDS: Record<Heard, number | null> = { "1h": 3600, "24h": 86400, "7d": 604800, any: null };
const PAGE = 60;

const HEARD_OPTIONS = [
  { value: "1h", label: "Last hour" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "any", label: "Any time" },
] as const;

const SORT_OPTIONS = [
  { value: "heard", label: "Last heard first" },
  { value: "name", label: "By name" },
  { value: "snr", label: "Best signal first" },
  { value: "hops", label: "Nearest first" },
] as const;

export default function Nodes() {
  const tick = useTick("nodes");
  const { data, loading } = useResource<Node[]>(() => api.nodes(), [tick]);
  const [opened, setOpened] = useState<Node | null>(null);
  const [filters, setFilters] = useStoredState<Filters>("vnode.nodeFilters", DEFAULTS, isFilters);
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);

  useEffect(() => setShown(PAGE), [filters, q]);

  const update = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const { pinned, rest } = useMemo(() => applyFilters(data ?? [], filters, q), [data, filters, q]);

  if (loading && !data) return <Empty>Loading…</Empty>;
  if (!data?.length) return <Empty>No nodes yet. They arrive when the node sends its database.</Empty>;

  const row = (n: Node) => <NodeRow key={n.node_num} node={n} onOpen={() => setOpened(n)} />;

  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col gap-3">
      <div className="space-y-2">
        <div className="flex gap-2">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg bg-ink-800 px-3 text-mist-400 focus-within:ring-1 focus-within:ring-accent-400/60">
            <Icon name="search" className="h-4 w-4" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Name or ID"
              aria-label="Search nodes"
              className="min-w-0 flex-1 bg-transparent text-base text-mist-100 outline-none placeholder:text-mist-400 md:text-sm"
            />
          </label>
          <Select label="Sort" options={SORT_OPTIONS} value={filters.sort} onChange={(sort) => update({ sort })} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip on={filters.favoritesOnly} onClick={() => update({ favoritesOnly: !filters.favoritesOnly })}>
            Favourites
          </Chip>
          <Chip
            on={filters.directOnly}
            onClick={() => update({ directOnly: !filters.directOnly })}
            title="Heard without a relay in between"
          >
            Direct
          </Chip>
          <Chip on={filters.hideMqtt} onClick={() => update({ hideMqtt: !filters.hideMqtt })}>
            No MQTT
          </Chip>
          <Select
            label="Heard"
            className="ml-auto"
            options={HEARD_OPTIONS}
            value={filters.heard}
            onChange={(heard) => update({ heard })}
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        {pinned.length + rest.length === 0 && <Empty>No node matches these filters.</Empty>}
        {pinned.length > 0 && <Section title="This node and favourites">{pinned.map(row)}</Section>}
        {rest.length > 0 && (
          <Section title={`${rest.length} ${rest.length === 1 ? "node" : "nodes"}`}>
            {rest.slice(0, shown).map(row)}
          </Section>
        )}
        {rest.length > shown && (
          <Button className="mt-2 w-full" onClick={() => setShown((s) => s + PAGE)}>
            Show more
          </Button>
        )}
      </div>

      {opened && (
        <NodeSheet
          nodeNum={opened.node_num}
          fallback={{ short: opened.short_name, long: opened.long_name, id: opened.node_id }}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}

function applyFilters(nodes: Node[], f: Filters, search: string) {
  const now = Date.now() / 1000;
  const window = HEARD_SECONDS[f.heard];
  const q = search.trim().toLowerCase();

  const matches = (n: Node) => {
    if (q) {
      const hay = `${n.long_name ?? ""} ${n.short_name ?? ""} ${n.node_id}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (f.favoritesOnly && !n.is_favorite && !n.is_local) return false;
    if (f.directOnly && n.hops_away !== 0) return false;
    if (f.hideMqtt && n.via_mqtt) return false;
    return true;
  };

  const sorters: Record<Sort, (a: Node, b: Node) => number> = {
    heard: (a, b) => (b.last_heard ?? 0) - (a.last_heard ?? 0),
    name: (a, b) => nodeLabel(a).localeCompare(nodeLabel(b)),
    snr: (a, b) => (b.snr ?? -999) - (a.snr ?? -999),
    hops: (a, b) => (a.hops_away ?? 99) - (b.hops_away ?? 99),
  };

  const matched = nodes.filter(matches);
  // Favourites and this node are pinned regardless of how recently they were
  // heard: a starred node that went quiet is exactly the one you look for.
  const pinned = matched
    .filter((n) => n.is_local || n.is_favorite)
    .sort((a, b) => Number(b.is_local) - Number(a.is_local) || sorters[f.sort](a, b));
  const rest = matched
    .filter((n) => !n.is_local && !n.is_favorite)
    .filter((n) => window === null || (n.last_heard !== null && now - n.last_heard <= window))
    .sort(sorters[f.sort]);

  return { pinned, rest };
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-4">
      <h2 className="mb-1 px-3 text-xs text-mist-400">{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

function NodeRow({ node: n, onOpen }: { node: Node; onOpen: () => void }) {
  const facts = [
    n.is_local ? "This node" : n.via_mqtt ? "via MQTT" : n.hops_away !== null && hopsLabel(n.hops_away),
    n.battery_level !== null && <Battery level={n.battery_level} />,
    n.is_ignored ? "ignored" : null,
  ].filter(Boolean);
  return (
    <li>
      <button
        onClick={onOpen}
        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-ink-900 ${n.is_ignored ? "opacity-50" : ""}`}
      >
        <NodeAvatar num={n.node_num} short={n.short_name} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-mist-100">{nodeLabel(n)}</span>
            {!!n.is_favorite && <Icon name="star" filled className="h-3.5 w-3.5 text-warn-400" />}
          </span>
          <span className="block truncate text-[13px] text-mist-400">
            {facts.map((f, i) => (
              <Fragment key={i}>
                {i > 0 && " · "}
                {f}
              </Fragment>
            ))}
          </span>
        </span>
        <span className="shrink-0 text-xs text-mist-400">{relTime(n.last_heard)}</span>
      </button>
    </li>
  );
}
