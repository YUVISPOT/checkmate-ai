import { useCallback, useEffect, useState } from 'react';
import type { CoachPersona } from '../chess/types';

export type CoachVoiceMood =
  | 'neutral'
  | 'praise'
  | 'brilliant'
  | 'warning'
  | 'blunder'
  | 'thinking';

export type CoachVoiceStatus = 'idle' | 'loading' | 'speaking' | 'error';

export interface CoachVoiceState {
  status: CoachVoiceStatus;
  activeKey: string | null;
  speechLevel: number;
  error: string | null;
  autoSpeak: boolean;
}

const PIECE_NAMES: Record<string, string> = {
  K: 'King',
  Q: 'Queen',
  R: 'Rook',
  B: 'Bishop',
  N: 'Knight',
};

const AUTO_SPEAK_STORAGE_KEY = 'checkmate_ai_coach_autospeak';
const MAX_CACHE_ENTRIES = 40;

function readInitialAutoSpeak(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(AUTO_SPEAK_STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

/**
 * Expands chess SAN tokens into natural spoken chess phrasing
 * while leaving regular English text intact.
 * e.g., "Nc3 maintains a healthy position." -> "Knight c3 maintains a healthy position."
 */
export function formatChessTextForSpeech(raw: string): string {
  let text = raw.trim();
  if (!text) return '';

  // Remove move-number ellipsis noise like "12... Qxe4" -> "Qxe4"
  text = text.replace(/\b\d+\.{3}\s*/g, '');
  text = text.replace(/\b(\d+)\.\s+(?=[KQRBNOa-h])/g, '');

  // Castling
  text = text.replace(/\b(?:O-O-O|0-0-0)([+#])?/g, (_m, check) => {
    const suffix = check === '#' ? ', checkmate' : check === '+' ? ', check' : '';
    return `castles queenside${suffix}`;
  });
  text = text.replace(/\b(?:O-O|0-0)([+#])?/g, (_m, check) => {
    const suffix = check === '#' ? ', checkmate' : check === '+' ? ', check' : '';
    return `castles kingside${suffix}`;
  });

  // Piece moves: e.g. Nc3, Nxf7+, Nbd2, R1e8, Qh4#
  text = text.replace(
    /\b([KQRBN])([a-h]?[1-8]?)(x?)([a-h][1-8])(=([QRBN]))?([+#])?(?=$|[\s.,!?;:)\]"'])/g,
    (_m, piece: string, disambig: string, capture: string, target: string, _promoFull: string, promoPiece: string, check: string) => {
      const pieceName = PIECE_NAMES[piece] || piece;
      const fromHint = disambig ? ` ${disambig}` : '';
      const action = capture ? ' takes ' : ' ';
      const promo = promoPiece ? ` promotes to ${PIECE_NAMES[promoPiece] || promoPiece}` : '';
      const suffix = check === '#' ? ', checkmate' : check === '+' ? ', check' : '';
      return `${pieceName}${fromHint}${action}${target}${promo}${suffix}`;
    }
  );

  // Pawn captures: e.g. exd5, cxd4+, axb8=Q#
  text = text.replace(
    /\b([a-h])x([a-h][1-8])(=([QRBN]))?([+#])?(?=$|[\s.,!?;:)\]"'])/g,
    (_m, fromFile: string, target: string, _promoFull: string, promoPiece: string, check: string) => {
      const promo = promoPiece ? ` promotes to ${PIECE_NAMES[promoPiece] || promoPiece}` : '';
      const suffix = check === '#' ? ', checkmate' : check === '+' ? ', check' : '';
      return `${fromFile} takes ${target}${promo}${suffix}`;
    }
  );

  // Pawn promotion without capture: e.g. e8=Q+
  text = text.replace(
    /\b([a-h][18])=([QRBN])([+#])?(?=$|[\s.,!?;:)\]"'])/g,
    (_m, target: string, promoPiece: string, check: string) => {
      const suffix = check === '#' ? ', checkmate' : check === '+' ? ', check' : '';
      return `${target} promotes to ${PIECE_NAMES[promoPiece] || promoPiece}${suffix}`;
    }
  );

  // Pawn move with check or checkmate: e.g. e4+, g7#
  text = text.replace(
    /\b([a-h][1-8])([+#])(?=$|[\s.,!?;:)\]"'])/g,
    (_m, target: string, check: string) => {
      return `${target}${check === '#' ? ', checkmate' : ', check'}`;
    }
  );

  // Centipawns shorthand like "-45cp" or "120cp"
  text = text.replace(/(-?\d+)\s*cp\b/gi, (_m, val: string) => `${val} centipawns`);

  // Clean double spaces
  return text.replace(/\s{2,}/g, ' ').trim();
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = window.atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

class CoachVoiceManager {
  private state: CoachVoiceState = {
    status: 'idle',
    activeKey: null,
    speechLevel: 0,
    error: null,
    autoSpeak: readInitialAutoSpeak(),
  };

  private listeners = new Set<(state: CoachVoiceState) => void>();
  private audioCache = new Map<string, ArrayBuffer>();
  private audioCtx: AudioContext | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private activeObjectUrl: string | null = null;
  private fetchAbort: AbortController | null = null;
  private rafId: number | null = null;
  private playNonce = 0;

  getState(): CoachVoiceState {
    return this.state;
  }

  subscribe(listener: (state: CoachVoiceState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<CoachVoiceState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  setAutoSpeak(enabled: boolean) {
    try {
      window.localStorage.setItem(AUTO_SPEAK_STORAGE_KEY, String(enabled));
    } catch {
      // Ignore storage failures
    }
    if (!enabled) {
      this.stop();
    }
    this.emit({ autoSpeak: enabled });
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        this.audioCtx = new Ctor();
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => undefined);
    }
    return this.audioCtx;
  }

  unlockAudio() {
    this.ensureAudioContext();
  }

  private stopPlaybackOnly() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // Already stopped
      }
      this.activeSource = null;
    }
    if (this.activeHtmlAudio) {
      try {
        this.activeHtmlAudio.pause();
        this.activeHtmlAudio.src = '';
      } catch {
        // Ignore
      }
      this.activeHtmlAudio = null;
    }
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
  }

  stop() {
    this.playNonce++;
    this.fetchAbort?.abort();
    this.fetchAbort = null;
    this.stopPlaybackOnly();
    if (this.state.status !== 'idle' || this.state.speechLevel !== 0 || this.state.activeKey !== null) {
      this.emit({
        status: 'idle',
        activeKey: null,
        speechLevel: 0,
      });
    }
  }

  private putCache(key: string, buffer: ArrayBuffer) {
    if (this.audioCache.has(key)) {
      this.audioCache.delete(key);
    } else if (this.audioCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.audioCache.keys().next().value;
      if (oldestKey) this.audioCache.delete(oldestKey);
    }
    this.audioCache.set(key, buffer);
  }

  async speak(params: {
    text: string;
    mood?: CoachVoiceMood;
    coachId?: CoachPersona['id'] | 'default';
    key?: string;
  }): Promise<void> {
    const cleanRaw = params.text.trim();
    if (!cleanRaw) return;

    const spokenText = formatChessTextForSpeech(cleanRaw);
    const mood = params.mood ?? 'neutral';
    const coachId = params.coachId ?? 'default';
    const clipKey = params.key || `${coachId}:${mood}:${spokenText}`;
    const cacheKey = `${coachId}:${mood}:${spokenText}`;

    // Cancel any previous speech or fetch
    const nonce = ++this.playNonce;
    this.fetchAbort?.abort();
    this.stopPlaybackOnly();

    const controller = new AbortController();
    this.fetchAbort = controller;
    this.emit({
      status: 'loading',
      activeKey: clipKey,
      speechLevel: 0,
      error: null,
    });

    try {
      let wavBuffer = this.audioCache.get(cacheKey);
      if (!wavBuffer) {
        const res = await fetch('/api/coach/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: spokenText,
            mood,
            coachId,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          throw new Error(`Voice narration server status ${res.status}`);
        }

        const data = (await res.json()) as { audioBase64?: string };
        if (!data.audioBase64) {
          throw new Error('Empty audio response');
        }
        wavBuffer = base64ToArrayBuffer(data.audioBase64);
        this.putCache(cacheKey, wavBuffer);
      }

      if (nonce !== this.playNonce || controller.signal.aborted) return;

      await this.playWavBuffer(wavBuffer, clipKey, nonce);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (nonce !== this.playNonce) return;

      // Fallback to browser SpeechSynthesis API so voice narration works 100% free with zero quota limits
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(spokenText);
          utterance.rate = 1.0;
          utterance.pitch = 1.0;
          this.emit({ status: 'speaking', activeKey: clipKey, speechLevel: 0.3, error: null });

          let pulsePhase = 0;
          const speechPulseTimer = setInterval(() => {
            if (nonce !== this.playNonce || window.speechSynthesis.speaking !== true) {
              clearInterval(speechPulseTimer);
              return;
            }
            pulsePhase += 0.25;
            const level = 0.2 + 0.4 * Math.abs(Math.sin(pulsePhase));
            this.emit({ speechLevel: level });
          }, 120);

          utterance.onend = () => {
            clearInterval(speechPulseTimer);
            if (nonce !== this.playNonce) return;
            this.stopPlaybackOnly();
            this.emit({ status: 'idle', activeKey: null, speechLevel: 0 });
          };
          utterance.onerror = () => {
            clearInterval(speechPulseTimer);
            if (nonce !== this.playNonce) return;
            this.stopPlaybackOnly();
            this.emit({ status: 'idle', activeKey: null, speechLevel: 0 });
          };

          window.speechSynthesis.speak(utterance);
          return;
        } catch {
          // Fall through to idle
        }
      }

      if (nonce !== this.playNonce) return;
      this.emit({
        status: 'idle',
        activeKey: null,
        speechLevel: 0,
      });
    }
  }

  private async playWavBuffer(wavBuffer: ArrayBuffer, clipKey: string, nonce: number): Promise<void> {
    const ctx = this.ensureAudioContext();

    if (ctx) {
      try {
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        // Clone buffer because decodeAudioData detaches the passed ArrayBuffer
        const audioBuffer = await ctx.decodeAudioData(wavBuffer.slice(0));
        if (nonce !== this.playNonce) return;

        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;

        source.connect(analyser);
        analyser.connect(ctx.destination);

        this.activeSource = source;
        this.emit({ status: 'speaking', activeKey: clipKey, speechLevel: 0.18, error: null });

        const timeData = new Uint8Array(analyser.fftSize);
        const tick = () => {
          if (nonce !== this.playNonce || !this.activeSource) return;
          analyser.getByteTimeDomainData(timeData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i++) {
            const centered = (timeData[i] - 128) / 128;
            sumSq += centered * centered;
          }
          const rms = Math.sqrt(sumSq / timeData.length);
          // Normalize speech RMS (typically 0.02..0.28) into crisp 0..1 lip-sync level
          const normalized = Math.min(1, Math.max(0, (rms - 0.012) * 5.2));
          this.emit({ speechLevel: normalized });
          this.rafId = requestAnimationFrame(tick);
        };
        this.rafId = requestAnimationFrame(tick);

        source.onended = () => {
          if (nonce !== this.playNonce) return;
          this.stopPlaybackOnly();
          this.emit({ status: 'idle', activeKey: null, speechLevel: 0 });
        };

        source.start(0);
        return;
      } catch {
        // Fall through to HTMLAudioElement fallback if decode/resume fails
      }
    }

    // Fallback via Blob + HTMLAudioElement
    if (nonce !== this.playNonce) return;
    const blob = new Blob([wavBuffer], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    this.activeObjectUrl = url;
    this.activeHtmlAudio = audio;

    this.emit({ status: 'speaking', activeKey: clipKey, speechLevel: 0.4, error: null });

    let phase = 0;
    const pulseTick = () => {
      if (nonce !== this.playNonce || !this.activeHtmlAudio) return;
      phase += 0.22;
      const synthetic = 0.25 + 0.45 * Math.abs(Math.sin(phase) * Math.cos(phase * 0.55));
      this.emit({ speechLevel: synthetic });
      this.rafId = requestAnimationFrame(pulseTick);
    };
    this.rafId = requestAnimationFrame(pulseTick);

    audio.onended = () => {
      if (nonce !== this.playNonce) return;
      this.stopPlaybackOnly();
      this.emit({ status: 'idle', activeKey: null, speechLevel: 0 });
    };
    audio.onerror = () => {
      if (nonce !== this.playNonce) return;
      this.stopPlaybackOnly();
      this.emit({
        status: 'error',
        activeKey: null,
        speechLevel: 0,
        error: 'Browser audio playback failed.',
      });
    };

    await audio.play();
  }
}

export const coachVoiceManager = new CoachVoiceManager();

export function useCoachVoice() {
  const [state, setState] = useState<CoachVoiceState>(() => coachVoiceManager.getState());

  useEffect(() => {
    return coachVoiceManager.subscribe(setState);
  }, []);

  const speak = useCallback(
    (params: {
      text: string;
      mood?: CoachVoiceMood;
      coachId?: CoachPersona['id'] | 'default';
      key?: string;
    }) => coachVoiceManager.speak(params),
    []
  );

  const stop = useCallback(() => {
    coachVoiceManager.stop();
  }, []);

  const setAutoSpeak = useCallback((enabled: boolean) => {
    coachVoiceManager.setAutoSpeak(enabled);
  }, []);

  const unlockAudio = useCallback(() => {
    coachVoiceManager.unlockAudio();
  }, []);

  return {
    ...state,
    isSpeaking: state.status === 'speaking',
    isLoading: state.status === 'loading',
    speak,
    stop,
    setAutoSpeak,
    unlockAudio,
  };
}
