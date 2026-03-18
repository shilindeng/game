import { playVoicePackLine, stopVoicePack } from "./voicePack";

type Settings = {
  muted: boolean;
  volume: number; // 0..1
};

let settings: Settings = {
  muted: false,
  volume: 0.9,
};

let lastSpokenText = "";
let lastSpokenAt = 0;
let cachedZhVoice: SpeechSynthesisVoice | null | undefined;

export function setTtsMuted(muted: boolean): void {
  settings.muted = muted;
  if (muted) {
    stopTts();
  }
}

export function setTtsVolume(volume: number): void {
  settings.volume = clamp(0, 1, volume);
}

export function stopTts(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    stopVoicePack();
    window.speechSynthesis?.cancel();
  } catch {
    // ignore
  }
}

export async function speakZh(text: string, { interrupt = false }: { interrupt?: boolean } = {}): Promise<void> {
  if (typeof window === "undefined") {
    return;
  }
  if (settings.muted || settings.volume <= 0.001) {
    return;
  }
  const content = normalizeSpeechText(text);
  if (!content) {
    return;
  }
  if (!("speechSynthesis" in window)) {
    return;
  }
  const now = Date.now();
  if (!interrupt && content === lastSpokenText && now - lastSpokenAt < 360) {
    return;
  }
  lastSpokenText = content;
  lastSpokenAt = now;

  const voicePackResult = await playVoicePackLine(content, settings.volume, { interrupt });
  if (voicePackResult === "played" || voicePackResult === "queued") {
    if (interrupt) {
      window.speechSynthesis.cancel();
    }
    return;
  }

  // 语音包命中失败时，才回退到浏览器 TTS。
  if (voicePackResult !== "unavailable" && voicePackResult !== "failed") {
    return;
  }

  const utterance = new SpeechSynthesisUtterance(content);
  utterance.lang = "zh-CN";
  utterance.volume = settings.volume;
  utterance.rate = 1;
  utterance.pitch = 1;

  const zhVoice = resolveZhVoice();
  if (zhVoice) {
    utterance.voice = zhVoice;
  }

  try {
    if (interrupt) {
      window.speechSynthesis.cancel();
    }
    window.speechSynthesis.speak(utterance);
  } catch {
    // ignore
  }
}


function resolveZhVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null;
  }
  if (cachedZhVoice !== undefined) {
    return cachedZhVoice;
  }
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) {
    return null;
  }
  cachedZhVoice =
    voices.find((voice) => voice.lang?.toLowerCase().startsWith("zh")) ??
    voices.find((voice) => voice.name?.toLowerCase().includes("chinese")) ??
    null;
  return cachedZhVoice;
}

function normalizeSpeechText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function clamp(min: number, max: number, value: number): number {
  return Math.min(max, Math.max(min, value));
}
