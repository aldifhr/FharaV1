/**
 * Composer voice input: one SpeechRecognition instance driven by the four
 * device prefs set in Settings → Voice. The composer owns the draft; this
 * hook owns the microphone lifecycle and what happens when dictation ends.
 */
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/Toasts";
import { useUiPref } from "@/lib/uiPrefs";

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
};

function speechCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  return ((w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => SpeechRecognitionLike) | undefined) ?? null;
}

export default function useVoiceInput({
  draft,
  onDraftChange,
  onSend,
}: {
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: () => void;
}) {
  const [enabled] = useUiPref("voiceEnabled");
  const [language] = useUiPref("voiceLanguage");
  const [continuous] = useUiPref("voiceContinuous");
  const [autoSend] = useUiPref("voiceAutoSend");
  const toast = useToast();
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const gotText = useRef(false);
  const stopped = useRef(false);
  const draftRef = useRef(draft);
  const sendRef = useRef(onSend);
  draftRef.current = draft;
  // Recognition callbacks outlive the render that created them: always send
  // through the current handler, not the one captured when the mic started.
  sendRef.current = onSend;

  useEffect(() => setSupported(speechCtor() !== null), []);
  useEffect(() => () => recognition.current?.stop(), []);
  useEffect(() => {
    if (enabled || !recognition.current) return;
    // Turning voice off in Settings ends an active dictation without sending.
    stopped.current = false;
    gotText.current = false;
    recognition.current.stop();
    recognition.current = null;
  }, [enabled, listening]);

  const toggle = () => {
    if (listening) {
      stopped.current = true;
      recognition.current?.stop();
      return;
    }
    const Ctor = speechCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = language.trim() || navigator.language || "en-US";
    rec.interimResults = true;
    rec.continuous = continuous;
    const base = draftRef.current ? `${draftRef.current.replace(/\s+$/, "")} ` : "";
    gotText.current = false;
    stopped.current = false;
    rec.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) transcript += event.results[i][0].transcript;
      if (transcript.trim()) gotText.current = true;
      onDraftChange(base + transcript);
    };
    rec.onerror = (event) => {
      if (event.error !== "aborted" && event.error !== "no-speech") toast("error", "Voice input stopped", event.error);
    };
    rec.onend = () => {
      setListening(false);
      // Continuous recognition also ends between phrases; only finish a
      // dictation on an explicit stop (or the natural end of one phrase).
      const finished = !continuous || stopped.current;
      stopped.current = false;
      if (autoSend && finished && gotText.current) {
        gotText.current = false;
        sendRef.current();
      }
    };
    recognition.current = rec;
    setListening(true);
    rec.start();
  };

  return { supported: supported && enabled, listening, toggle };
}
