import { useState } from "react";
import type { Channel } from "../api";
import { convKey, usePrefs, type Target } from "../prefs";
import { Button, CloseButton, ErrorNote, Sheet, Toggle, distanceLabel, errorMessage } from "../ui";

const LISTS = [
  { list: "pinned", label: "Pin to top" },
  { list: "muted", label: "Mute notifications" },
  { list: "hidden", label: "Hide from the chat list" },
] as const;

/** What can be set for one chat, and what its channel carries. */
export default function ChatSheet({
  target,
  channel,
  onShowNode,
  onClose,
}: {
  target: Target;
  channel?: Channel;
  onShowNode: () => void;
  onClose: () => void;
}) {
  const { prefs, save } = usePrefs();
  const [error, setError] = useState<string | null>(null);
  const key = convKey(target);

  const set = async (list: (typeof LISTS)[number]["list"], on: boolean) => {
    const others = prefs![list].filter((k) => k !== key);
    setError(null);
    try {
      await save({ [list]: on ? [...others, key] : others });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Sheet label="Chat" onClose={onClose} className="max-w-md">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="truncate text-sm font-semibold text-mist-100">{target.name}</h2>
        <CloseButton onClick={onClose} />
      </div>
      {LISTS.map(({ list, label }) => (
        <Toggle
          key={list}
          label={label}
          on={prefs?.[list].includes(key) ?? false}
          disabled={!prefs}
          onChange={(on) => void set(list, on)}
        />
      ))}
      <ErrorNote>{error}</ErrorNote>
      {channel ? (
        <ChannelInfo channel={channel} />
      ) : (
        <Button className="mt-3 w-full" onClick={onShowNode}>
          Show node
        </Button>
      )}
    </Sheet>
  );
}

const KEY_TEXT: Record<string, string> = {
  none: "No encryption: readable by anyone in range",
  default: "The well-known default key: readable by anyone with a Meshtastic device",
  aes128: "Private key (AES-128): only members can read it",
  aes256: "Private key (AES-256): only members can read it",
};

/** What this channel carries and who can read it, from the node's own channel
 *  settings. Changing them is done in the Meshtastic app. */
function ChannelInfo({ channel: c }: { channel: Channel }) {
  const m = c.position_meters;
  const position =
    c.position_precision === 0
      ? "Not shared on this channel"
      : c.position_precision >= 32
        ? "Exact position"
        : `Blurred to ±${distanceLabel(m ?? 0)} (${c.position_precision} bits)`;
  return (
    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t border-ink-700 pt-3 text-xs">
      <dt className="text-mist-400">Encryption</dt>
      <dd className={c.public ? "text-warn-400" : "text-mist-200"}>{KEY_TEXT[c.key] ?? c.key}</dd>
      <dt className="text-mist-400">Your position</dt>
      <dd className="text-mist-200">
        {position}
        {c.carries_position && (
          <span className="block text-[11px] text-mist-400">Your node broadcasts its position on this channel.</span>
        )}
        {c.public && c.position_precision === 15 && (
          <span className="block text-[11px] text-mist-400">
            The firmware caps position on a public channel at this.
          </span>
        )}
      </dd>
      <dt className="text-mist-400">MQTT</dt>
      <dd className="text-mist-200">
        {c.uplink || c.downlink
          ? [c.uplink && "sends to MQTT", c.downlink && "receives from MQTT"].filter(Boolean).join(", ")
          : "not bridged"}
      </dd>
      {c.muted_on_node && (
        <>
          <dt className="text-mist-400">Node</dt>
          <dd className="text-mist-200">Muted on the node</dd>
        </>
      )}
      <dd className="col-span-2 mt-1 text-[11px] text-mist-400">
        Device telemetry and node info go out on the primary channel. Change channel settings in the Meshtastic app.
      </dd>
    </dl>
  );
}
