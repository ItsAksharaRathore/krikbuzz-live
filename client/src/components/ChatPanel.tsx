import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MessageSquare, Send, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../api';
import type { ChatMessage, User } from '../types';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessage[];
  user: User | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadEarlier?: () => void;
  onRequireAuth: () => void;
  onMessageSent?: (message: ChatMessage) => void;
}

export function ChatPanel({
  matchId,
  messages,
  user,
  hasMore = false,
  loadingMore = false,
  onLoadEarlier,
  onRequireAuth,
  onMessageSent,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ kind: 'mod' | 'rate' | 'err'; text: string } | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;

    setSending(true);
    setError(null);
    try {
      const res = await api.sendChat(matchId, clean);
      setText('');
      setRemaining(res.rateLimit.remaining);
      onMessageSent?.(res.message);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError({ kind: 'mod', text: err.reason || err.message });
        } else if (err.status === 429) {
          setError({ kind: 'rate', text: err.message });
        } else {
          setError({ kind: 'err', text: err.message });
        }
      } else {
        setError({ kind: 'err', text: 'Failed to send message.' });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="glass-card flex h-[calc(100svh-310px)] min-h-[340px] max-h-[540px] flex-col rounded-2xl p-3.5 sm:p-4 lg:h-[430px] lg:max-h-none">
      <div className="flex items-center justify-between border-b border-pitch-700/70 pb-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-sky-400" />
          <h3 className="font-display text-sm font-bold text-white">Fan Chat</h3>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-turf-500/10 px-2 py-0.5 text-[10px] font-medium text-turf-400">
          <ShieldCheck className="h-3 w-3" />
          AI moderated · 5/10s
        </span>
      </div>

      {/* Messages */}
      <div className="mt-3 flex-1 space-y-2.5 overflow-y-auto pr-1" role="log" aria-label="Live fan chat">
        {hasMore && onLoadEarlier && (
          <div className="flex justify-center pb-1">
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadEarlier}
              className="rounded-full border border-pitch-700 bg-pitch-900/90 px-3 py-1 text-[10px] font-semibold text-slate-300 transition hover:border-sky-400/50 hover:text-white disabled:opacity-50"
            >
              {loadingMore ? 'Loading…' : 'Load earlier messages'}
            </button>
          </div>
        )}
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-500">
            No messages yet. Kick off the banter!
          </div>
        ) : (
          messages.map((m) => {
            const mine = user?.id === m.userId;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                  <span className={`font-semibold ${m.userRole === 'admin' ? 'text-amber-300' : 'text-slate-300'}`}>
                    {m.userName}
                  </span>
                  {m.userRole === 'admin' && (
                    <span className="rounded bg-amber-500/20 px-1 text-[9px] font-bold uppercase text-amber-300">
                      mod
                    </span>
                  )}
                  <span className="tabular-nums">
                    {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <div
                  className={`mt-1 max-w-[88%] rounded-2xl px-3 py-1.5 text-xs leading-relaxed ${
                    mine
                      ? 'rounded-tr-sm bg-turf-500/20 text-white border border-turf-500/35'
                      : 'rounded-tl-sm bg-pitch-900/90 text-slate-200 border border-pitch-700/70'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Moderation / rate limit banner */}
      {error && (
        <div
          role="alert"
          className={`mt-2 flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] ${
            error.kind === 'mod'
              ? 'border-red-500/40 bg-red-500/10 text-red-300'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
          }`}
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {error.kind === 'mod' && <strong>Blocked (422): </strong>}
            {error.kind === 'rate' && <strong>Slow down (429): </strong>}
            {error.text}
          </span>
        </div>
      )}

      {/* Composer */}
      <form onSubmit={handleSend} className="mt-3 flex items-center gap-2">
        <input
          type="text"
          value={text}
          maxLength={280}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'React to the match…' : 'Log in to join chat'}
          aria-label="Chat message"
          onFocus={() => {
            if (!user) onRequireAuth();
          }}
          className="min-w-0 flex-1 rounded-xl border border-pitch-700 bg-pitch-950 px-3 py-2.5 text-base text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/20 sm:py-2 sm:text-xs"
        />
        <button
          type="submit"
          disabled={sending || (Boolean(user) && !text.trim())}
          aria-label="Send message"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500 text-pitch-950 transition hover:bg-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:opacity-50 sm:h-9 sm:w-9"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
      {remaining !== null && remaining <= 2 && (
        <div className="mt-1 text-right text-[10px] text-amber-400">
          {remaining} message{remaining === 1 ? '' : 's'} left in 10s window
        </div>
      )}
    </div>
  );
}
