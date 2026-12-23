import { useState } from "react";
import { api, useResource, type DeliveryEvent, type DeliveryStatus, type Message, type MessageDetails } from "../api";
import { useTick } from "../live";
import { CloseButton, Empty, ErrorNote, Sheet, displayName, errorMessage, fullName } from "../ui";

// The tapbacks the Meshtastic phone apps offer, in their order. Staying with
// this set means a reaction sent here renders as a tapback there rather than
// as a stray one-character message.
const TAPBACKS = ["\u{1F44D}", "\u{1F44E}", "\u{1F602}", "\u2757", "\u2753", "\u{1F622}", "\u{1F4A9}"];

export function Tapbacks({ onPick, disabled }: { onPick: (emoji: string) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1">
      {TAPBACKS.map((e) => (
        <button
          key={e}
          disabled={disabled}
          onClick={() => onPick(e)}
          aria-label={`React with ${e}`}
          className="h-10 w-10 rounded-lg bg-ink-800 text-lg leading-none hover:bg-ink-700 disabled:opacity-40"
        >
          {e}
        </button>
      ))}
    </div>
  );
}

/** One distinct shape per state, so none depends on colour alone:
 *  clock = waiting for the node, arrow = in the node's queue, waves = heard
 *  repeated on the mesh, check = the recipient confirmed (direct messages only). */
function DeliveryIcon({ status }: { status: DeliveryStatus }) {
  const common = {
    width: 14,
    height: 14,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  } as const;
  switch (status) {
    case "pending":
      return (
        <svg {...common} aria-hidden>
          <circle cx="8" cy="8" r="6" />
          <path d="M8 4.5V8l2.5 1.5" />
        </svg>
      );
    case "sent":
      return (
        <svg {...common} aria-hidden>
          <path d="M8 13V3M4 7l4-4 4 4" />
        </svg>
      );
    case "relayed":
      return (
        <svg {...common} aria-hidden>
          <circle cx="8" cy="8" r="1.2" fill="currentColor" />
          <path d="M5.2 5.2a4 4 0 0 0 0 5.6M10.8 5.2a4 4 0 0 1 0 5.6M3 3a7 7 0 0 0 0 10M13 3a7 7 0 0 1 0 10" />
        </svg>
      );
    case "delivered":
      return (
        <svg {...common} strokeWidth={2.2} aria-hidden>
          <path d="M3 8.5l3.2 3.2L13 4.5" />
        </svg>
      );
    case "failed":
      return (
        <svg {...common} aria-hidden>
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      );
  }
}

const STATUS_VIEW: Record<DeliveryStatus, { cls: string; dm: string; channel: string }> = {
  pending: { cls: "text-mist-400", dm: "Waiting for the node to take it", channel: "Waiting for the node to take it" },
  sent: { cls: "text-mist-200", dm: "In the node's transmit queue", channel: "In the node's transmit queue" },
  relayed: {
    cls: "text-accent-400",
    dm: "On the mesh: another node repeated it. Not yet confirmed by the recipient",
    channel: "On the mesh: another node repeated it",
  },
  delivered: { cls: "text-signal-400", dm: "Confirmed by the recipient", channel: "Acknowledged" },
  failed: { cls: "text-alert-400", dm: "Not delivered", channel: "Not sent" },
};

export function DeliveryMark({ message }: { message: Message }) {
  // No status at all means it was sent before tracking existed: unknown, so
  // say nothing rather than show a clock forever.
  if (message.status === null) return null;
  const v = STATUS_VIEW[message.status];
  const title = message.is_dm ? v.dm : v.channel;
  return (
    <span className={`inline-flex items-center gap-1 font-semibold ${v.cls}`} title={title} aria-label={title}>
      <DeliveryIcon status={message.status} />
      {message.status === "failed" && <span>{message.status_detail ?? "failed"}</span>}
    </span>
  );
}

// ------------------------------------------------------------ details sheet

// What the routing errors mean, in words. Names from mesh.proto Routing.Error.
const ERRORS: Record<string, string> = {
  MAX_RETRANSMIT: "no acknowledgement after all retries",
  NO_RESPONSE: "the recipient did not answer",
  TIMEOUT: "timed out",
  NO_ROUTE: "no route to the recipient",
  GOT_NAK: "a node on the way refused it",
  NO_INTERFACE: "the node has no radio to send it on",
  NO_CHANNEL: "the recipient has no matching channel",
  TOO_LARGE: "too large to send",
  DUTY_CYCLE_LIMIT: "held back by the duty-cycle limit",
  PKI_FAILED: "the recipient could not decrypt it",
  PKI_UNKNOWN_PUBKEY: "the node does not know the recipient's public key yet",
  PKI_SEND_FAIL_PUBLIC_KEY: "the node does not know the recipient's public key yet",
  NOT_AUTHORIZED: "not authorised",
  RATE_LIMIT_EXCEEDED: "rate limited by the node",
};

const fullTime = (unix: number) =>
  new Date(unix * 1000).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const hex = (n: number) => `0x${n.toString(16).padStart(8, "0")}`;

/** Everything about one message, and where it is reacted to on a phone. */
export default function MessageSheet({
  seq,
  myNodeNum,
  onReact,
  onClose,
}: {
  seq: number;
  myNodeNum: number | null;
  onReact: (packetId: number, emoji: string) => Promise<void>;
  onClose: () => void;
}) {
  const tick = useTick("messages");
  const d = useResource<MessageDetails>(() => api.messageDetails(seq), [seq, tick]);
  const [error, setError] = useState<string | null>(null);
  const m = d.data;
  const mine = m !== null && myNodeNum !== null && m.from_num === myNodeNum;

  const react = async (emoji: string) => {
    try {
      await onReact(m!.packet_id, emoji);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Sheet label="Message" onClose={onClose}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-mist-100">Message</h2>
        <CloseButton onClick={onClose} />
      </div>
      {!m ? (
        <Empty>{d.error ?? "Loading…"}</Empty>
      ) : (
        <>
          <p className="whitespace-pre-wrap break-words rounded-xl bg-ink-800 px-3 py-2 text-sm text-mist-100">
            {m.text}
          </p>
          <div className="my-3">
            <Tapbacks onPick={(emoji) => void react(emoji)} />
            <ErrorNote>{error}</ErrorNote>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            <Row label="From">{fullName(m.sender)}</Row>
            <Row label="To">{m.recipient ? fullName(m.recipient) : `everyone on channel ${m.channel}`}</Row>
            <Row label={mine ? "Sent" : "Received"}>{fullTime(m.rx_time)}</Row>
            {!mine && m.hop_start > 0 && (
              <Row label="Path">
                {m.hop_start - m.hop_limit === 0
                  ? "heard directly"
                  : `${m.hop_start - m.hop_limit} of ${m.hop_start} hops`}
              </Row>
            )}
            {!mine && (m.rx_snr !== null || m.rx_rssi !== null) && (
              <Row label="Signal">
                {[m.rx_snr !== null && `SNR ${m.rx_snr.toFixed(1)} dB`, m.rx_rssi !== null && `RSSI ${m.rx_rssi} dBm`]
                  .filter(Boolean)
                  .join(" · ")}
                {m.hop_start - m.hop_limit > 0 && <span className="text-mist-400"> (from the last relay)</span>}
              </Row>
            )}
            {m.is_dm && <Row label="Encryption">{m.pki ? "sealed to the recipient's key" : "channel key"}</Row>}
            <Row label="Packet">
              <span className="font-mono">{hex(m.packet_id)}</span>
              {m.origin && <span className="text-mist-400"> · sent from {m.origin}</span>}
            </Row>
          </dl>

          {mine && <DeliveryTimeline m={m} />}
        </>
      )}
    </Sheet>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-mist-400">{label}</dt>
      <dd className="min-w-0 break-words text-mist-200">{children}</dd>
    </>
  );
}

function DeliveryTimeline({ m }: { m: MessageDetails }) {
  const status = m.status;
  return (
    <section className="mt-4">
      <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold text-mist-100">
        Delivery
        {status && (
          <span className={`inline-flex items-center gap-1 font-normal ${STATUS_VIEW[status].cls}`}>
            <DeliveryIcon status={status} />
            {m.is_dm ? STATUS_VIEW[status].dm : STATUS_VIEW[status].channel}
          </span>
        )}
      </h3>
      {m.delivery.length === 0 ? (
        <p className="text-xs text-mist-400">
          {status === null
            ? "Sent before delivery tracking existed."
            : "Nothing reported by the node yet, or sent before the delivery log existed."}
        </p>
      ) : (
        <ol className="space-y-2 border-l border-ink-700 pl-3">
          {m.delivery.map((e) => (
            <li key={e.id} className="text-xs">
              <div className="text-mist-200">{describe(e, m)}</div>
              <div className="text-[11px] text-mist-400">
                {fullTime(e.ts)}
                {e.hops !== null && e.event === "ack" && ` · came back over ${e.hops} hop${e.hops === 1 ? "" : "s"}`}
                {e.rx_snr !== null && ` · SNR ${e.rx_snr.toFixed(1)} dB`}
                {e.rx_rssi !== null && ` · RSSI ${e.rx_rssi} dBm`}
              </div>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-3 text-[11px] text-mist-400">
        {m.is_dm
          ? "A direct message is confirmed when the recipient's node acknowledges it. Before that, the most the node can report is that a neighbour repeated it."
          : "Channel messages are not acknowledged by the nodes that receive them, and nobody knows who is on a channel. So the most the node can report is that a neighbour repeated it onto the mesh. Only the first repeat is reported."}
      </p>
    </section>
  );
}

function describe(e: DeliveryEvent, m: MessageDetails): React.ReactNode {
  switch (e.event) {
    case "queued":
      return "The node took it into its transmit queue";
    case "refused":
      return `The node refused it: ${e.error ?? "queue full"}`;
    case "implicit_ack": {
      const c = e.relay_candidates ?? [];
      if (!e.relay_node) return "Heard another node repeat it";
      const byte = `…${e.relay_node.toString(16).padStart(2, "0")}`;
      if (c.length === 0) return `Heard it repeated by an unknown node (id ending ${byte})`;
      if (c.length === 1) return `Heard ${fullName(c[0])} repeat it`;
      return (
        <>
          Heard it repeated by a node whose id ends in {byte}: probably {fullName(c[0])}
          <span className="text-mist-400"> (also possible: {c.slice(1).map(displayName).join(", ")})</span>
        </>
      );
    }
    case "ack":
      return `Acknowledged by ${e.ack_from_name ? fullName(e.ack_from_name) : "the recipient"}`;
    case "nak": {
      const reason = e.error ? (ERRORS[e.error] ?? e.error) : "unknown reason";
      const from =
        e.ack_from !== null && e.ack_from !== m.from_num && e.ack_from_name
          ? ` (reported by ${displayName(e.ack_from_name)})`
          : "";
      return `Failed: ${reason}${from}`;
    }
  }
}
