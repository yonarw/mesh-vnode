import { useEffect, useState } from "react";
import {
  api,
  useResource,
  type Channel,
  type ConversationSummary,
  type Conversations,
  type Node,
  type Prefs,
} from "../api";
import { Icon } from "../icons";
import { convKey, parseConvKey, usePrefs, type Target } from "../prefs";
import { ChannelAvatar, Empty, NodeAvatar, displayName, nodeIdHex, shortTime, useStoredState } from "../ui";
import Conversation from "./Conversation";

export interface Chat extends ConversationSummary {
  key: string;
  target: Target;
  channel?: Channel;
  /** The four-letter name on a person's badge. */
  short: string | null;
}

const isConvKey = (v: unknown): v is string => typeof v === "string" && parseConvKey(v) !== null;

export default function Messages({
  convos,
  myNodeNum,
  open,
  wide,
}: {
  convos: Conversations | null;
  myNodeNum: number | null;
  /** The conversation in the address, if any. */
  open: Target | null;
  /** Room for the list beside the conversation. */
  wide: boolean;
}) {
  const { prefs } = usePrefs();
  const [lastKey, setLastKey] = useStoredState<string>("vnode.lastConversation", "", isConvKey);

  const chats = toChats(convos, prefs);
  const key = open && convKey(open);
  const known = chats.find((c) => c.key === key);
  const stranger = useUnlistedPeer(convos && !known && open?.kind === "dm" ? open.node : null);
  const chat = known ?? (open && convos ? emptyChat(open, stranger) : null);

  useEffect(() => {
    if (open) setLastKey(convKey(open));
  }, [open, setLastKey]);

  // Beside the list there is always a conversation: the last one, else the first.
  const fallback = wide && !open ? (chats.find((c) => c.key === lastKey) ?? chats[0])?.key : undefined;
  useEffect(() => {
    if (fallback) location.replace(`#messages/${fallback}`);
  }, [fallback]);

  if (!convos || !prefs) return <Empty>Loading…</Empty>;

  return (
    <div className="mx-auto flex h-full max-w-6xl gap-4">
      {(wide || !chat) && (
        <ChatList chats={known || !chat ? chats : [chat, ...chats]} prefs={prefs} active={key} myNodeNum={myNodeNum} />
      )}
      {chat && <Conversation key={chat.key} chat={chat} myNodeNum={myNodeNum} wide={wide} />}
    </div>
  );
}

function toChats(convos: Conversations | null, prefs: Prefs | null): Chat[] {
  if (!convos) return [];
  const chats: Chat[] = [
    ...convos.channels.map((c) => {
      const target: Target = { kind: "channel", index: c.index, name: c.name };
      return { ...c, key: convKey(target), target, channel: c, short: null };
    }),
    ...convos.direct.map((d) => {
      const target: Target = { kind: "dm", node: d.node_num, name: d.long_name || d.short_name || d.node_id };
      return { ...d, key: convKey(target), target, short: d.short_name };
    }),
  ];
  const rank = (c: Chat) => (prefs?.pinned.includes(c.key) ? 0 : 1);
  return chats.sort((a, b) => rank(a) - rank(b) || (b.last_time ?? 0) - (a.last_time ?? 0));
}

const emptyChat = (target: Target, peer: Node | null): Chat => ({
  key: convKey(target),
  target: {
    ...target,
    name: target.kind === "channel" ? `Channel ${target.index}` : peer?.long_name || nodeIdHex(target.node),
  },
  short: peer?.short_name ?? null,
  count: 0,
  unread: 0,
  last_time: null,
  last_text: null,
  last_from: null,
  last_sender: null,
});

/** Someone we have no messages with yet, opened from the node list. */
function useUnlistedPeer(num: number | null): Node | null {
  const { data } = useResource<Node | null>(
    async () => (num === null ? null : ((await api.nodes()).find((n) => n.node_num === num) ?? null)),
    [num],
  );
  return data;
}

function ChatList({
  chats,
  prefs,
  active,
  myNodeNum,
}: {
  chats: Chat[];
  prefs: Prefs;
  active: string | null;
  myNodeNum: number | null;
}) {
  const [showHidden, setShowHidden] = useState(false);
  const isHidden = (c: Chat) => prefs.hidden.includes(c.key) && c.key !== active;
  const hidden = chats.filter(isHidden);
  const row = (c: Chat) => (
    <ChatRow
      key={c.key}
      chat={c}
      active={c.key === active}
      pinned={prefs.pinned.includes(c.key)}
      muted={prefs.muted.includes(c.key)}
      myNodeNum={myNodeNum}
    />
  );
  return (
    <nav aria-label="Chats" className="h-full w-full overflow-y-auto md:w-80 md:shrink-0">
      <ul className="space-y-0.5">{chats.filter((c) => !isHidden(c)).map(row)}</ul>
      {hidden.length > 0 && (
        <>
          <button
            onClick={() => setShowHidden((s) => !s)}
            aria-expanded={showHidden}
            className="mt-2 w-full px-3 py-2 text-left text-xs text-mist-400 hover:text-mist-200"
          >
            {showHidden ? "Hide" : "Show"} {hidden.length} hidden {hidden.length === 1 ? "chat" : "chats"}
          </button>
          {showHidden && <ul className="space-y-0.5 opacity-70">{hidden.map(row)}</ul>}
        </>
      )}
    </nav>
  );
}

function ChatRow({
  chat: c,
  active,
  pinned,
  muted,
  myNodeNum,
}: {
  chat: Chat;
  active: boolean;
  pinned: boolean;
  muted: boolean;
  myNodeNum: number | null;
}) {
  const author =
    c.last_from === null
      ? ""
      : c.last_from === myNodeNum
        ? "You: "
        : c.channel && c.last_sender
          ? `${displayName(c.last_sender)}: `
          : "";
  return (
    <li>
      <a
        href={`#messages/${c.key}`}
        aria-current={active || undefined}
        className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${active ? "bg-ink-800" : "hover:bg-ink-900"}`}
      >
        <ChatAvatar chat={c} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-mist-100">{c.target.name}</span>
            {pinned && <Icon name="pin" className="h-3.5 w-3.5 text-mist-400" />}
            {muted && <Icon name="mute" className="h-3.5 w-3.5 text-mist-400" />}
            {c.last_time !== null && (
              <span className="ml-auto shrink-0 pl-2 text-xs text-mist-400">{shortTime(c.last_time)}</span>
            )}
          </span>
          <span className="mt-0.5 flex items-center gap-2">
            <span className={`truncate text-[13px] ${c.unread ? "text-mist-200" : "text-mist-400"}`}>
              {c.last_text === null ? "No messages yet" : author + c.last_text}
            </span>
            <UnreadBadge count={c.unread} muted={muted} className="ml-auto" />
          </span>
        </span>
      </a>
    </li>
  );
}

export function ChatAvatar({ chat: c, size }: { chat: Chat; size?: "sm" | "md" }) {
  return c.target.kind === "channel" ? (
    <ChannelAvatar isPublic={c.channel?.public ?? true} size={size} />
  ) : (
    <NodeAvatar num={c.target.node} short={c.short} size={size} />
  );
}

export function UnreadBadge({ count, muted, className = "" }: { count: number; muted?: boolean; className?: string }) {
  if (!count) return null;
  return (
    <span
      aria-label={`${count} unread`}
      className={`min-w-5 shrink-0 rounded-full px-1.5 text-center text-[11px] font-bold leading-5 ${
        muted ? "bg-ink-600 text-mist-200" : "bg-accent-400 text-ink-950"
      } ${className}`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
