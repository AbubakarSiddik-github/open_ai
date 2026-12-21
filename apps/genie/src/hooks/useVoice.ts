import { useCallback, useEffect, useRef, useState } from 'react';

type SpeechRecognitionAlternativeLike = { transcript: string };
type SpeechRecognitionResultLike = {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
};
type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
};
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Strips markdown formatting, code blocks, and JSON blobs before TTS reads aloud. */
function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\{[\s\S]*?\}/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^[#>*\-•]+\s*/gm, '')
    .replace(/₹/g, 'rupees ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type VoiceLang = 'en-IN' | 'hi-IN';

export function useVoice(onFinalTranscript: (text: string) => void) {
  const recognitionSupported = Boolean(getSpeechRecognitionCtor());
  const synthesisSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceLang, setVoiceLang] = useState<VoiceLang>('en-IN');
  const [voiceError, setVoiceError] = useState('');
  const [speakReplies, setSpeakReplies] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const transcriptRef = useRef('');
  const onFinalRef = useRef(onFinalTranscript);
  onFinalRef.current = onFinalTranscript;

  const stopSpeaking = useCallback(() => {
    if (synthesisSupported) {
      window.speechSynthesis.cancel();
    }
  }, [synthesisSupported]);

  const speak = useCallback(
    (rawText: string) => {
      if (!speakReplies || !synthesisSupported) return;
      const cleaned = cleanTextForSpeech(rawText);
      if (!cleaned) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(cleaned);
      utterance.lang = voiceLang;
      utterance.rate = 1.02;
      window.speechSynthesis.speak(utterance);
    },
    [speakReplies, synthesisSupported, voiceLang]
  );

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore if already stopped
    }
  }, []);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    setVoiceError('');
    stopSpeaking();

    const recognition = new Ctor();
    recognition.lang = voiceLang;
    recognition.continuous = false;
    recognition.interimResults = true;
    transcriptRef.current = '';
    setInterimTranscript('');

    recognition.onresult = (event) => {
      let finalText = '';
      let interimText = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const chunk = event.results[i][0]?.transcript ?? '';
        if (event.results[i].isFinal) finalText += chunk;
        else interimText += chunk;
      }
      const combined = `${finalText} ${interimText}`.trim();
      transcriptRef.current = combined;
      setInterimTranscript(combined);
    };

    recognition.onerror = (e) => {
      if (e.error && e.error !== 'no-speech' && e.error !== 'aborted') {
        setVoiceError(`Mic error: ${e.error}`);
      }
    };

    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      const finalSpoken = transcriptRef.current.trim();
      transcriptRef.current = '';
      setInterimTranscript('');
      if (finalSpoken) {
        onFinalRef.current(finalSpoken);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      setVoiceError('Could not start microphone.');
      setListening(false);
    }
  }, [voiceLang, stopSpeaking]);

  const toggleListening = useCallback(() => {
    if (listening) stopListening();
    else startListening();
  }, [listening, startListening, stopListening]);

  const toggleSpeakReplies = useCallback(() => {
    setSpeakReplies((prev) => {
      const next = !prev;
      if (!next) stopSpeaking();
      return next;
    });
  }, [stopSpeaking]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (synthesisSupported) window.speechSynthesis.cancel();
    };
  }, [synthesisSupported]);

  return {
    recognitionSupported,
    synthesisSupported,
    listening,
    interimTranscript,
    voiceLang,
    setVoiceLang,
    voiceError,
    speakReplies,
    toggleListening,
    toggleSpeakReplies,
    speak,
    stopSpeaking,
  };
}
