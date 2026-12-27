import { useRef, useState, type FormEvent } from 'react';
import { Mic, MicOff, ShieldCheck, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { api, ApiError } from '../api';
import type { AskResponse } from '../types';

interface AskPanelProps {
  matchId: string;
}

interface QaItem {
  id: string;
  question: string;
  response: AskResponse;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Best bowler so far?',
  'Target & required rate?',
  'How many extras?',
  'Who hit the most sixes?',
  'What is the weather?',
];

export function AskPanel({ matchId }: AskPanelProps) {
  const [question, setQuestion] = useState('');
  const [items, setItems] = useState<QaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const recRef = useRef<SpeechRecognitionInstance | null>(null);

  const speechSupported =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  const speak = (text: string) => {
    if (!ttsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  };

  const runAsk = async (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const response = await api.askMatch(matchId, clean);
      setItems((prev) => [{ id: `${Date.now()}`, question: clean, response }, ...prev.slice(0, 7)]);
      setQuestion('');
      speak(response.answer);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to ask the match right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runAsk(question);
  };

  const toggleVoice = () => {
    if (!speechSupported) {
      setError('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setQuestion(transcript);
        void runAsk(transcript);
      }
    };
    rec.onerror = () => {
      setListening(false);
    };
    rec.onend = () => {
      setListening(false);
    };
    recRef.current = rec;
    setError(null);
    setListening(true);
    rec.start();
  };

  return (
    <div className="glass-card rounded-2xl p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-violet-400" />
          <h3 className="font-display text-sm font-bold text-white">Ask the Match</h3>
        </div>
        <button
          type="button"
          onClick={() => setTtsEnabled((v) => !v)}
          title={ttsEnabled ? 'Mute voice replies' : 'Read AI answers aloud'}
          aria-label={ttsEnabled ? 'Mute voice replies' : 'Read AI answers aloud'}
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
            ttsEnabled
              ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
              : 'border-pitch-700 bg-pitch-900 text-slate-400 hover:text-white'
          }`}
        >
          {ttsEnabled ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
          <span>{ttsEnabled ? 'Voice on' : 'Voice off'}</span>
        </button>
      </div>
      <p className="mt-1 text-[11px] text-slate-400">
        Grounded strictly in stored ball data — refuses anything it can&apos;t prove.
      </p>

      {/* Suggestion chips (horizontal swipe on mobile, wrap on desktop) */}
      <div className="no-scrollbar mt-3 flex flex-nowrap gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={loading}
            onClick={() => void runAsk(s)}
            className="shrink-0 rounded-full border border-pitch-700 bg-pitch-900/80 px-3 py-1.5 text-[11px] text-slate-300 transition hover:border-violet-400/50 hover:text-white disabled:opacity-50 sm:px-2.5 sm:py-1"
          >
            {s}
          </button>
        ))}
      </div>

      {/* Form with voice mic button (16px text on mobile prevents iOS Safari auto-zoom) */}
      <form onSubmit={handleSubmit} className="mt-3 flex items-center gap-2">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={listening ? 'Listening… speak your question' : 'Ask stats, batters, bowlers…'}
          aria-label="Ask a question about the match"
          className="min-w-0 flex-1 rounded-xl border border-pitch-700 bg-pitch-950 px-3 py-2.5 text-base text-white placeholder-slate-500 focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-400/20 sm:py-2 sm:text-xs"
        />
        <button
          type="button"
          onClick={toggleVoice}
          aria-label={listening ? 'Stop voice input' : 'Ask using voice'}
          title={speechSupported ? 'Voice Ask the Match' : 'Voice not supported in this browser'}
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition focus:outline-none focus:ring-2 focus:ring-violet-400 sm:h-9 sm:w-9 ${
            listening
              ? 'animate-pulse border-red-400 bg-red-500 text-white'
              : 'border-pitch-700 bg-pitch-900 text-violet-300 hover:border-violet-400/60 hover:text-white'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="btn-violet h-10 shrink-0 rounded-xl px-3.5 text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-violet-400 disabled:opacity-50 sm:h-9"
        >
          {loading ? '…' : 'Ask'}
        </button>
      </form>

      {error && (
        <div role="alert" className="mt-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* Answer History */}
      {items.length > 0 && (
        <div className="mt-3 max-h-60 space-y-2.5 overflow-y-auto pr-1">
          {items.map((item) => (
            <div
              key={item.id}
              className="rounded-xl border border-pitch-700/80 bg-pitch-900/80 p-3 text-xs"
            >
              <div className="font-semibold text-slate-300">Q: {item.question}</div>
              <p className="mt-1.5 leading-relaxed text-white">{item.response.answer}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                    item.response.refused
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-turf-500/15 text-turf-300'
                  }`}
                >
                  <ShieldCheck className="h-3 w-3" />
                  {item.response.refused ? 'Refused (outside stored data)' : 'Grounded in DB'}
                </span>
                <span className="font-mono text-slate-500">seq #{item.response.matchSeq}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
