import { useState } from "react";
import type { Node } from "../../api";
import { useDevices } from "../../prefs";
import { Button, CloseButton, ErrorNote, NodeAvatar, Sheet, errorMessage, nodeLabel, relTime } from "../../ui";

/** Enough to find a node by; more than this wants a search. */
const LISTED = 30;

/** Which nodes to follow, and the colour of each one's track. */
export default function DevicesSheet({ nodes, onClose }: { nodes: Node[]; onClose: () => void }) {
  const { devices, follow, unfollow, recolor } = useDevices();
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const attempt = (saving: Promise<void>) => {
    setError(null);
    saving.catch((e) => setError(errorMessage(e)));
  };

  const followed = Object.entries(devices).map(([num, color]) => ({
    num: Number(num),
    color,
    node: nodes.find((n) => n.node_num === Number(num)),
  }));
  const found = nodes
    .filter((n) => !(n.node_num in devices))
    .filter((n) => `${n.long_name} ${n.short_name} ${n.node_id}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => b.is_favorite - a.is_favorite || (b.last_heard ?? 0) - (a.last_heard ?? 0))
    .slice(0, LISTED);

  return (
    <Sheet label="Devices" onClose={onClose} className="max-w-md">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-mist-100">Followed devices</h2>
        <CloseButton onClick={onClose} />
      </div>
      <ErrorNote>{error}</ErrorNote>
      <ul className="space-y-1">
        {followed.map(({ num, color, node }) => (
          <li key={num} className="flex items-center gap-3">
            <input
              type="color"
              aria-label="Colour of the track"
              defaultValue={color}
              onBlur={(e) => e.target.value !== color && attempt(recolor(num, e.target.value))}
              className="h-8 w-8 shrink-0 cursor-pointer rounded-lg bg-transparent"
            />
            <span className="min-w-0 flex-1 truncate text-sm text-mist-100">{node ? nodeLabel(node) : num}</span>
            <Button onClick={() => attempt(unfollow(num))}>Remove</Button>
          </li>
        ))}
      </ul>
      {followed.length > 0 && (
        <p className="mt-2 text-xs text-mist-400">
          Removing one stops recording, unless it is a favourite. What is stored stays until it expires.
        </p>
      )}

      <h3 className="mb-2 mt-5 text-sm font-semibold text-mist-100">Add a node</h3>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Name or ID"
        aria-label="Search nodes"
        className="mb-2 h-10 w-full rounded-lg bg-ink-800 px-3 text-base text-mist-100 outline-none placeholder:text-mist-400 focus:ring-1 focus:ring-accent-400/60 md:text-sm"
      />
      <ul>
        {found.map((n) => (
          <li key={n.node_num}>
            <button
              onClick={() => attempt(follow(n.node_num))}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-ink-800"
            >
              <NodeAvatar num={n.node_num} short={n.short_name} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm text-mist-200">{nodeLabel(n)}</span>
              <span className="text-xs text-mist-400">{relTime(n.last_heard)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
