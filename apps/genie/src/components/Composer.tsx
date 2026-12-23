import {
  ArrowUp,
  Globe,
  Mic,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { VoiceLang } from '../hooks/useVoice';

interface VoiceControls {
  recognitionSupported: boolean;
  synthesisSupported: boolean;
  listening: boolean;
  interimTranscript: string;
  voiceLang: VoiceLang;
  setVoiceLang: (lang: VoiceLang) => void;
  voiceError: string;
  speakReplies: boolean;
  toggleListening: () => void;
  toggleSpeakReplies: () => void;
}

interface ComposerProps {
  value: string;
  onChange: (next: string) => void;
  onSend: () => void;
  disabled?: boolean;
  voice: VoiceControls;
}

const PLACEHOLDERS = [
  'Ask Genie...',
  'Spicy veg under ₹300',
  'Halka jain lunch',
  'English or Hinglish...',
];

const WAVE_BARS = [10, 18, 12, 22, 14, 20, 11, 17];

export function Composer({ value, onChange, onSend, disabled = false, voice }: ComposerProps) {
  const [placeholderIdx, setPlaceholderIdx] = useState(0);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const popoverWrapRef = useRef<HTMLDivElement>(null);

  const canSend = !disabled && Boolean(value.trim());
  const hasVoiceOptions = voice.recognitionSupported || voice.synthesisSupported;

  // Rotate placeholder gently while empty
  useEffect(() => {
    if (value) return;
    const id = window.setInterval(() => {
      setPlaceholderIdx((i) => (i + 1) % PLACEHOLDERS.length);
    }, 4500);
    return () => window.clearInterval(id);
  }, [value]);

  // Auto-grow textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const next = Math.min(el.scrollHeight, 160);
    el.style.height = `${Math.max(next, 24)}px`;
  }, [value]);

  // Close voice popover on outside click / Esc
  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-voice-toggle]')) return;
      if (!popoverWrapRef.current?.contains(target as Node)) setPopoverOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown as unknown as EventListener);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown as unknown as EventListener);
    };
  }, [popoverOpen]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSend) return;
    onSend();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) onSend();
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="shrink-0 bg-canvas/95 backdrop-blur border-t border-border px-3 pt-2.5 sm:px-4 sm:pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="max-w-chat mx-auto space-y-2">
        {/* Listening Waveform Strip */}
        {voice.listening && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-card bg-brand-50 border border-brand-200 px-3.5 py-2.5 flex items-center gap-3"
          >
            <div className="flex items-center gap-0.5 h-6 shrink-0" aria-hidden="true">
              {WAVE_BARS.map((h, i) => (
                <span
                  key={i}
                  className="w-1 rounded-pill bg-brand-700 animate-pulse"
                  style={{ height: `${h}px`, animationDelay: `${i * 90}ms` }}
                />
              ))}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-brand-800 leading-none">
                Listening ({voice.voiceLang === 'en-IN' ? 'English' : 'Hindi'})
              </p>
              <p className="text-sm text-ink truncate mt-1">
                {voice.interimTranscript || 'Speak now...'}
              </p>
            </div>
            <button
              type="button"
              onClick={voice.toggleListening}
              aria-label="Stop listening and send"
              className="min-h-[44px] px-3.5 rounded-input bg-danger hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-1"
            >
              <Square className="h-3 w-3 fill-white" aria-hidden="true" />
              <span>STOP</span>
            </button>
          </div>
        )}

        {voice.voiceError && (
          <p role="alert" className="text-xs font-medium text-danger-text px-1">
            {voice.voiceError}
          </p>
        )}

        {/* Single rounded composer container */}
        <div className="relative flex items-end gap-1.5 rounded-[20px] bg-surface border border-[#D8CFC5] shadow-sm px-2.5 py-1.5 transition focus-within:border-brand-700 focus-within:ring-2 focus-within:ring-brand-700/15">
          {hasVoiceOptions && (
            <div ref={popoverWrapRef} className="relative shrink-0 self-end">
              <button
                type="button"
                onClick={() => setPopoverOpen((v) => !v)}
                aria-label="Voice settings"
                aria-haspopup="dialog"
                aria-expanded={popoverOpen}
                className={`min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] inline-flex items-center justify-center rounded-input transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 ${
                  popoverOpen || voice.speakReplies
                    ? 'bg-brand-50 text-brand-800'
                    : 'text-muted hover:text-ink hover:bg-canvas'
                }`}
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              </button>

              {popoverOpen && (
                <div
                  role="dialog"
                  aria-label="Voice settings"
                  className="absolute bottom-[calc(100%+10px)] left-0 z-30 w-60 rounded-card bg-surface border border-border shadow-md p-3 space-y-3"
                >
                  {voice.recognitionSupported && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-muted flex items-center gap-1.5">
                        <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Voice language</span>
                      </p>
                      <div className="grid grid-cols-2 gap-1 bg-canvas border border-border p-1 rounded-input">
                        {(['en-IN', 'hi-IN'] as const).map((lang) => {
                          const active = voice.voiceLang === lang;
                          return (
                            <button
                              key={lang}
                              type="button"
                              aria-pressed={active}
                              onClick={() => voice.setVoiceLang(lang)}
                              className={`min-h-[44px] sm:min-h-[34px] rounded-[8px] text-xs font-semibold transition ${
                                active
                                  ? 'bg-brand-700 text-white'
                                  : 'text-muted hover:text-ink'
                              }`}
                            >
                              {lang === 'en-IN' ? 'English' : 'Hindi'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {voice.synthesisSupported && (
                    <button
                      type="button"
                      aria-pressed={voice.speakReplies}
                      onClick={voice.toggleSpeakReplies}
                      className={`w-full min-h-[44px] sm:min-h-[38px] px-3 rounded-input border text-xs font-semibold flex items-center justify-between gap-2 transition ${
                        voice.speakReplies
                          ? 'bg-brand-50 border-brand-200 text-brand-800'
                          : 'bg-canvas border-border text-ink hover:bg-brand-50/40'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        {voice.speakReplies ? (
                          <Volume2 className="h-4 w-4 text-brand-700" aria-hidden="true" />
                        ) : (
                          <VolumeX className="h-4 w-4 text-muted" aria-hidden="true" />
                        )}
                        <span>Read replies aloud</span>
                      </span>
                      <span>{voice.speakReplies ? 'On' : 'Off'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            placeholder={PLACEHOLDERS[placeholderIdx]}
            aria-label="Message Twiggy Genie"
            className="flex-1 min-w-0 min-h-[44px] sm:min-h-[38px] resize-none bg-transparent py-2.5 sm:py-2 px-1 text-[16px] sm:text-[15px] leading-snug text-ink placeholder:text-placeholder focus:outline-none disabled:opacity-60 max-h-[160px]"
          />

          <div className="flex items-center gap-1 shrink-0 self-end">
            {voice.recognitionSupported && !voice.listening && (
              <button
                type="button"
                disabled={disabled}
                onClick={voice.toggleListening}
                aria-label="Start voice input"
                aria-pressed={false}
                className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] inline-flex items-center justify-center rounded-input text-muted hover:text-ink hover:bg-canvas transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 disabled:opacity-50"
              >
                <Mic className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            <button
              type="submit"
              disabled={!canSend}
              aria-label="Send message"
              className={`min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] inline-flex items-center justify-center rounded-input font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-1 ${
                canSend
                  ? 'bg-brand-700 text-white hover:bg-brand-800 shadow-sm'
                  : 'bg-border text-muted cursor-not-allowed'
              }`}
            >
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-1 text-xs text-muted">
          <span className="hidden sm:inline [@media(pointer:coarse)]:hidden">
            Enter to send · Shift+Enter for newline
          </span>
          {!voice.recognitionSupported ? (
            <span className="truncate text-muted">
              Voice works in Chrome, Edge, or Safari — typing always works.
            </span>
          ) : (
            <button
              type="button"
              data-voice-toggle="true"
              onClick={() => setPopoverOpen((v) => !v)}
              aria-label="Open voice language and speech settings"
              className="sm:ml-auto min-h-[44px] sm:min-h-[28px] inline-flex items-center gap-1.5 rounded-pill border border-border bg-surface hover:bg-brand-50 hover:border-brand-200 px-3 py-1 text-xs font-semibold text-ink transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
            >
              <Globe className="h-3.5 w-3.5 text-brand-700 shrink-0" aria-hidden="true" />
              <span>
                Voice: {voice.voiceLang === 'en-IN' ? 'EN' : 'HI'}
                {voice.speakReplies ? ' · Audio on' : ''}
              </span>
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
