import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MAX_TEXT_BYTES, api, useResource, type Exchange, type Message, type NodeName } from "../api";
import { Icon } from "../icons";
import { useTick } from "../live";
import type { Target } from "../prefs";
import {
  Empty,
  ErrorNote,
  IconButton,
  NodeAvatar,
  clockTime,
  dayLabel,
  displayName,
  errorMessage,
  fullName,
  usePageVisible,
} from "../ui";
import ChatSheet from "./ChatSheet";
import MessageSheet, { DeliveryMark, Tapbacks } from "./MessageSheet";
import { ChatAvatar, type Chat } from "./Messages";
import NodeSheet, { exchangeLine } from "./NodeSheet";

type OpenNode = (num: number, name: NodeName) => void;

/** One chat. Mounted anew for each, so nothing of the last one lingers. */
export default function Conversation({
  chat,
  myNodeNum,
  wide,
}: {
  chat: Chat;
  myNodeNum: number | null;
  wide: boolean;
}) {
  const { target } = chat;
  const tick = useTick("messages");
  const exchangeTick = useTick("exchanges");
  const visible = usePageVisible();
  const [details, setDetails] = useState<number | null>(null);
  const [info, setInfo] = useState(false);
  const [nodeCard, setNodeCard] = useState<{ num: number; name: NodeName } | null>(null);
  const openNode = useCallback<OpenNode>((num, name) => setNodeCard({ num, name }), []);

  const messages = useResource<Message[]>(
    () => api.messages(target.kind === "channel" ? { channel: target.index } : { node: target.node }),
    [tick],
  );
  // Traceroutes and the like are not messages, but they happened between the
  // two of us and belong on the same timeline. Only in a direct conversation:
  // a request is always addressed to one node.
  const exchanges = useResource<Exchange[]>(
    () => (target.kind === "dm" ? api.exchanges(target.node, 50) : Promise.resolve([])),
    [exchangeTick],
  );

  const newest = useMemo(() => Math.max(0, ...(messages.data ?? []).map((m) => m.seq)), [messages.data]);
  useEffect(() => {
    if (visible && newest && chat.unread) void api.markRead(chat.key, newest).catch(() => {});
  }, [visible, newest, chat.unread, chat.key]);

  // A reaction is a normal send: the emoji is the payload and reply_id names
  // the message. Refresh rather than patch locally - the reaction comes back
  // through the same store as everyone else's.
  const react = async (packetId: number, emoji: string) => {
    await api.send({ text: emoji, emoji: true, reply_id: packetId, ...address(target) });
    void messages.refresh();
  };

  return (
    <section aria-label={target.name} className="flex h-full min-w-0 flex-1 flex-col md:rounded-2xl md:bg-ink-900/60">
      <header className="flex items-center gap-1 border-b border-ink-800 py-1.5 md:px-2">
        {!wide && (
          <IconButton
            icon="back"
            label="All chats"
            className="-ml-2 text-mist-200"
            onClick={() => (location.hash = "messages")}
          />
        )}
        <button
          onClick={() => setInfo(true)}
          title="Chat settings"
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1 text-left hover:bg-ink-800"
        >
          <ChatAvatar chat={chat} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-mist-100">{target.name}</span>
            <span className="block truncate text-xs text-mist-400">{chatKind(chat)}</span>
          </span>
          <Icon name="more" className="h-5 w-5 text-mist-400" />
        </button>
      </header>

      <Thread
        messages={messages.data}
        exchanges={exchanges.data ?? []}
        error={messages.error}
        myNodeNum={myNodeNum}
        showNames={target.kind === "channel"}
        onDetails={setDetails}
        onReact={react}
        onOpenNode={openNode}
      />
      <Composer target={target} onSent={() => void messages.refresh()} />

      {details !== null && (
        <MessageSheet seq={details} myNodeNum={myNodeNum} onReact={react} onClose={() => setDetails(null)} />
      )}
      {info && (
        <ChatSheet
          target={target}
          channel={chat.channel}
          onClose={() => setInfo(false)}
          onShowNode={() => {
            setInfo(false);
            if (target.kind === "dm") openNode(target.node, { short: chat.short, long: target.name, id: target.name });
          }}
        />
      )}
      {nodeCard && <NodeSheet nodeNum={nodeCard.num} fallback={nodeCard.name} onClose={() => setNodeCard(null)} />}
    </section>
  );
}

const address = (t: Target) => (t.kind === "channel" ? { channel: t.index } : { to: t.node });

function chatKind({ target, channel }: Chat): string {
  if (target.kind === "dm") return "Direct message";
  if (!channel) return "Channel";
  return channel.public ? "Public channel, readable by anyone" : "Private channel";
}

/** A conversation holds messages and the requests made of the same node, in
 *  the order they happened. */
type ThreadItem = { at: number; message?: Message; exchange?: Exchange };

/** Messages this close together from one sender read as one block. */
const BLOCK_S = 5 * 60;

function Thread({
  messages,
  exchanges,
  error,
  myNodeNum,
  showNames,
  onDetails,
  onReact,
  onOpenNode,
}: {
  messages: Message[] | null;
  exchanges: Exchange[];
  error: string | null;
  myNodeNum: number | null;
  showNames: boolean;
  onDetails: (seq: number) => void;
  onReact: (packetId: number, emoji: string) => Promise<void>;
  onOpenNode: OpenNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Follow new messages only while the reader is at the end anyway.
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const toEnd = () => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  };

  // Sending something always goes back to the end.
  const lastSent = Math.max(0, ...(messages ?? []).filter((m) => m.from_num === myNodeNum).map((m) => m.seq));
  useLayoutEffect(() => {
    following.current = true;
    toEnd();
  }, [lastSent]);
  useLayoutEffect(() => {
    if (following.current) toEnd();
  }, [messages, exchanges]);
  // The on-screen keyboard and the growing composer shrink the thread.
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(() => following.current && toEnd());
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  const days = useMemo(() => {
    const items: ThreadItem[] = [
      ...(messages ?? []).map((m) => ({ at: m.rx_time, message: m })),
      ...exchanges.map((e) => ({ at: e.ts, exchange: e })),
    ].sort((a, b) => a.at - b.at);
    const out: { day: string; items: ThreadItem[] }[] = [];
    for (const item of items) {
      const day = dayLabel(item.at);
      if (!out.length || out[out.length - 1].day !== day) out.push({ day, items: [] });
      out[out.length - 1].items.push(item);
    }
    return out;
  }, [messages, exchanges]);

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          setAway(!following.current);
        }}
        className="h-full overflow-y-auto py-3 md:px-4"
      >
        {!days.length && <Empty>{messages ? "No messages yet." : (error ?? "Loading…")}</Empty>}
        {days.map(({ day, items }) => (
          <div key={day}>
            <div className="my-4 text-center text-xs text-mist-400">{day}</div>
            {items.map((item, i) => {
              if (item.exchange)
                return <ExchangeLine key={`x${item.exchange.id}`} exchange={item.exchange} onOpenNode={onOpenNode} />;
              const m = item.message!;
              const before = items[i - 1]?.message;
              return (
                <Bubble
                  key={m.seq}
                  message={m}
                  mine={myNodeNum !== null && m.from_num === myNodeNum}
                  first={
                    !before ||
                    before.is_reaction ||
                    before.from_num !== m.from_num ||
                    m.rx_time - before.rx_time > BLOCK_S
                  }
                  showName={showNames}
                  onDetails={() => onDetails(m.seq)}
                  onReact={(emoji) => onReact(m.packet_id, emoji)}
                  onOpenNode={onOpenNode}
                />
              );
            })}
          </div>
        ))}
      </div>
      {away && (
        <IconButton
          icon="down"
          label="Newest messages"
          onClick={toEnd}
          className="absolute bottom-3 right-3 bg-ink-700 text-mist-100 shadow-lg hover:bg-ink-600"
        />
      )}
    </div>
  );
}

function Bubble({
  message: m,
  mine,
  first,
  showName,
  onDetails,
  onReact,
  onOpenNode,
}: {
  message: Message;
  mine: boolean;
  /** Starts a block of messages from this sender. */
  first: boolean;
  showName: boolean;
  onDetails: () => void;
  onReact: (emoji: string) => Promise<void>;
  onOpenNode: OpenNode;
}) {
  const [picking, setPicking] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openSender = () => onOpenNode(m.from_num, m.sender);
  const react = async (emoji: string) => {
    setSending(true);
    setError(null);
    try {
      await onReact(emoji);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSending(false);
      setPicking(false);
    }
  };

  if (m.is_reaction) {
    // Its target is older than this page, so it cannot sit under it.
    return (
      <div className="my-2 text-center text-xs text-mist-400">
        <button onClick={openSender} className="hover:text-mist-100">
          {displayName(m.sender)} reacted {m.text} to an earlier message
        </button>
      </div>
    );
  }

  const named = showName && !mine;
  return (
    <div className={`group flex gap-2 ${first ? "mt-3" : "mt-1"} ${mine ? "flex-row-reverse" : ""}`}>
      {named && (
        <div className="w-8 shrink-0">
          {first && (
            <button onClick={openSender} title={`${fullName(m.sender)} - show node`}>
              <NodeAvatar num={m.from_num} short={m.sender.short} size="sm" />
            </button>
          )}
        </div>
      )}
      <div className={`flex min-w-0 max-w-[80%] flex-col ${mine ? "items-end" : "items-start"}`}>
        {named && first && (
          <button onClick={openSender} className="mb-1 max-w-full truncate text-xs text-mist-400 hover:text-mist-100">
            {m.sender.long ?? displayName(m.sender)}
          </button>
        )}
        <div className={`flex max-w-full items-center gap-1 ${mine ? "flex-row-reverse" : ""}`}>
          {/* The whole bubble opens the details; the time inside it is the
              same thing for the keyboard. */}
          <div
            onClick={() => !window.getSelection()?.toString() && onDetails()}
            className={`min-w-0 cursor-pointer rounded-2xl px-3 py-2 text-sm text-mist-100 ${
              mine ? "bg-accent-600" : "bg-ink-800"
            }`}
          >
            <span className="whitespace-pre-wrap break-words">{m.text}</span>
            <button
              title="Details"
              className={`float-right ml-3 mt-1.5 inline-flex items-center gap-1 text-[11px] leading-none ${
                mine ? "text-mist-200" : "text-mist-400"
              }`}
            >
              {clockTime(m.rx_time)}
              {mine && <DeliveryMark message={m} />}
            </button>
          </div>
          <IconButton
            icon="smile"
            label="Add reaction"
            aria-expanded={picking}
            onClick={() => setPicking((v) => !v)}
            className={`text-mist-400 hover:text-mist-100 focus-visible:opacity-100 pointer-coarse:hidden ${
              picking ? "" : "opacity-0 group-hover:opacity-100"
            }`}
          />
        </div>
        {picking && (
          <div className="my-1">
            <Tapbacks disabled={sending} onPick={(e) => void react(e)} />
          </div>
        )}
        <ErrorNote>{error}</ErrorNote>
        {m.reactions.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {m.reactions.map((r, i) => (
              // Not a "react too" button: tapping a reaction opens whoever left
              // it, so a mis-tap cannot put an emoji on the mesh.
              <button
                key={i}
                onClick={() => onOpenNode(r.from_num, r.sender)}
                title={`${fullName(r.sender)} - show node`}
                className="rounded-full bg-ink-800 px-2 py-0.5 text-xs hover:bg-ink-700"
              >
                {r.emoji} <span className="text-mist-400">{displayName(r.sender)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** What happened between the two of us besides talking: a traceroute, a
 *  position exchange. Tapping it opens the node, where the detail lives. */
function ExchangeLine({ exchange: e, onOpenNode }: { exchange: Exchange; onOpenNode: OpenNode }) {
  return (
    <div className="my-2 text-center text-xs text-mist-400">
      <button onClick={() => onOpenNode(e.node_num, e.node)} className="hover:text-mist-100">
        {exchangeLine(e)} · {clockTime(e.ts)}
      </button>
    </div>
  );
}

function Composer({ target, onSent }: { target: Target; onSent: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const left = MAX_TEXT_BYTES - new TextEncoder().encode(text.trim()).length;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy || left < 0) return;
    setBusy(true);
    setError(null);
    try {
      await api.send({ text: text.trim(), ...address(target) });
      setText("");
      onSent();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="safe-bottom-pad shrink-0 pt-1 md:px-3">
      <div className="flex items-center gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={`Message ${target.name}`}
          aria-label={`Message ${target.name}`}
          // 16px: anything smaller makes a phone zoom in on focus.
          className="h-11 min-w-0 flex-1 rounded-xl bg-ink-800 px-4 text-base text-mist-100 outline-none placeholder:text-mist-400 focus:ring-1 focus:ring-accent-400/60 md:text-sm"
        />
        <IconButton
          type="submit"
          icon="send"
          label="Send"
          disabled={busy || !text.trim() || left < 0}
          className="h-11 w-11 bg-accent-400 text-ink-950 hover:bg-accent-400/80 disabled:bg-ink-800 disabled:text-mist-400"
        />
      </div>
      {left < 30 && (
        <p className={`mt-1 px-4 text-xs ${left < 0 ? "text-alert-400" : "text-mist-400"}`}>
          {left < 0 ? `${-left} bytes too long for one message` : `${left} bytes left`}
        </p>
      )}
      <ErrorNote>{error}</ErrorNote>
    </form>
  );
}
