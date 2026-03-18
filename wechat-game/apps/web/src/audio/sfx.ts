export type SfxId =
  | "ui_click"
  | "join"
  | "bid_landlord"
  | "turn"
  | "settlement"
  | "mock_fallback"
  | "play"
  | "pass"
  | "straight"
  | "consecutive_pairs"
  | "triple_with_pair"
  | "triple_with_single"
  | "airplane"
  | "airplane_with_singles"
  | "airplane_with_pairs"
  | "four_with_two_singles"
  | "four_with_two_pairs"
  | "suited_510k"
  | "unsuited_510k"
  | "bomb"
  | "joker_bomb"
  | "score"
  | "error";

type Settings = {
  muted: boolean;
  volume: number; // 0..1
};

let settings: Settings = {
  muted: false,
  volume: 0.7,
};

let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;

function ensureAudio(): { ctx: AudioContext; masterGain: GainNode } {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: "interactive" });
    masterGain = ctx.createGain();
    masterGain.gain.value = settings.muted ? 0 : settings.volume;
    masterGain.connect(ctx.destination);
  }

  return { ctx, masterGain: masterGain! };
}

export function setSfxMuted(muted: boolean): void {
  settings.muted = muted;
  if (masterGain) {
    masterGain.gain.value = muted ? 0 : settings.volume;
  }
}

export function setSfxVolume(volume: number): void {
  settings.volume = clamp(0, 1, volume);
  if (masterGain && !settings.muted) {
    masterGain.gain.value = settings.volume;
  }
}

export async function unlockSfx(): Promise<void> {
  if (typeof window === "undefined") {
    return;
  }
  try {
    const { ctx } = ensureAudio();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
  } catch {
    // ignore
  }
}

export async function playSfx(id: SfxId): Promise<void> {
  if (typeof window === "undefined") {
    return;
  }
  if (settings.muted || settings.volume <= 0.001) {
    return;
  }

  let audio: { ctx: AudioContext; masterGain: GainNode };
  try {
    audio = ensureAudio();
  } catch {
    return;
  }

  const { ctx, masterGain } = audio;
  try {
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
  } catch {
    // ignore
  }

  const now = ctx.currentTime;
  switch (id) {
    case "ui_click":
      tone(ctx, masterGain, now, 520, 0.035, 0.22, "triangle");
      return;
    case "join":
      tone(ctx, masterGain, now, 660, 0.07, 0.18, "sine");
      tone(ctx, masterGain, now + 0.08, 880, 0.09, 0.2, "sine");
      return;
    case "bid_landlord":
      tone(ctx, masterGain, now, 520, 0.06, 0.2, "triangle");
      tone(ctx, masterGain, now + 0.08, 680, 0.08, 0.2, "triangle");
      tone(ctx, masterGain, now + 0.18, 920, 0.1, 0.22, "sine");
      return;
    case "turn":
      tone(ctx, masterGain, now, 720, 0.07, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.09, 940, 0.08, 0.16, "triangle");
      return;
    case "settlement":
      tone(ctx, masterGain, now, 520, 0.08, 0.16, "sine");
      tone(ctx, masterGain, now + 0.1, 760, 0.1, 0.18, "sine");
      tone(ctx, masterGain, now + 0.22, 1040, 0.14, 0.2, "sine");
      return;
    case "mock_fallback":
      tone(ctx, masterGain, now, 420, 0.08, 0.14, "triangle");
      tone(ctx, masterGain, now + 0.1, 320, 0.08, 0.13, "triangle");
      tone(ctx, masterGain, now + 0.2, 500, 0.11, 0.14, "triangle");
      return;
    case "play":
      tone(ctx, masterGain, now, 240, 0.06, 0.22, "triangle");
      tone(ctx, masterGain, now + 0.03, 180, 0.06, 0.16, "triangle");
      return;
    case "pass":
      tone(ctx, masterGain, now, 190, 0.12, 0.22, "sine");
      return;
    case "straight":
      tone(ctx, masterGain, now, 420, 0.06, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.08, 520, 0.07, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.16, 620, 0.08, 0.16, "triangle");
      return;
    case "consecutive_pairs":
      tone(ctx, masterGain, now, 280, 0.08, 0.16, "square");
      tone(ctx, masterGain, now + 0.06, 280, 0.08, 0.12, "square");
      tone(ctx, masterGain, now + 0.16, 360, 0.08, 0.16, "square");
      tone(ctx, masterGain, now + 0.22, 360, 0.08, 0.12, "square");
      return;
    case "triple_with_pair":
      tone(ctx, masterGain, now, 240, 0.08, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.08, 240, 0.08, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.16, 240, 0.08, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.28, 420, 0.12, 0.18, "sine");
      return;
    case "triple_with_single":
      tone(ctx, masterGain, now, 260, 0.08, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.08, 260, 0.08, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.16, 260, 0.08, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.3, 360, 0.09, 0.18, "square");
      return;
    case "airplane":
      tone(ctx, masterGain, now, 380, 0.06, 0.15, "sawtooth");
      tone(ctx, masterGain, now + 0.07, 460, 0.06, 0.15, "sawtooth");
      tone(ctx, masterGain, now + 0.14, 560, 0.08, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.22, 680, 0.1, 0.18, "triangle");
      return;
    case "airplane_with_singles":
      tone(ctx, masterGain, now, 360, 0.06, 0.15, "sawtooth");
      tone(ctx, masterGain, now + 0.07, 440, 0.06, 0.15, "sawtooth");
      tone(ctx, masterGain, now + 0.14, 540, 0.08, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.22, 760, 0.11, 0.2, "sine");
      return;
    case "airplane_with_pairs":
      tone(ctx, masterGain, now, 360, 0.06, 0.15, "sawtooth");
      tone(ctx, masterGain, now + 0.07, 440, 0.06, 0.15, "sawtooth");
      tone(ctx, masterGain, now + 0.14, 540, 0.08, 0.16, "triangle");
      tone(ctx, masterGain, now + 0.22, 620, 0.1, 0.2, "triangle");
      tone(ctx, masterGain, now + 0.34, 840, 0.12, 0.22, "sine");
      return;
    case "four_with_two_singles":
      sweep(ctx, masterGain, now, 220, 90, 0.26, 0.2, "sawtooth");
      tone(ctx, masterGain, now + 0.08, 320, 0.08, 0.16, "square");
      tone(ctx, masterGain, now + 0.18, 520, 0.1, 0.2, "triangle");
      return;
    case "four_with_two_pairs":
      sweep(ctx, masterGain, now, 240, 80, 0.28, 0.22, "sawtooth");
      tone(ctx, masterGain, now + 0.1, 340, 0.08, 0.16, "square");
      tone(ctx, masterGain, now + 0.2, 520, 0.1, 0.2, "triangle");
      tone(ctx, masterGain, now + 0.32, 760, 0.12, 0.22, "sine");
      return;
    case "suited_510k":
      tone(ctx, masterGain, now, 740, 0.08, 0.18, "sine");
      tone(ctx, masterGain, now + 0.09, 920, 0.09, 0.18, "sine");
      tone(ctx, masterGain, now + 0.2, 1120, 0.12, 0.2, "sine");
      return;
    case "unsuited_510k":
      tone(ctx, masterGain, now, 640, 0.08, 0.18, "sine");
      tone(ctx, masterGain, now + 0.1, 820, 0.09, 0.18, "sine");
      tone(ctx, masterGain, now + 0.22, 980, 0.12, 0.2, "sine");
      return;
    case "bomb":
      sweep(ctx, masterGain, now, 240, 70, 0.42, 0.26, "sawtooth");
      tone(ctx, masterGain, now, 120, 0.12, 0.16, "square");
      return;
    case "joker_bomb":
      sweep(ctx, masterGain, now, 320, 60, 0.52, 0.32, "sawtooth");
      tone(ctx, masterGain, now + 0.04, 980, 0.11, 0.22, "sine");
      tone(ctx, masterGain, now + 0.08, 1240, 0.12, 0.22, "sine");
      return;
    case "score":
      tone(ctx, masterGain, now, 880, 0.08, 0.22, "sine");
      tone(ctx, masterGain, now + 0.09, 1320, 0.11, 0.22, "sine");
      return;
    case "error":
      tone(ctx, masterGain, now, 150, 0.12, 0.25, "square");
      tone(ctx, masterGain, now + 0.14, 120, 0.14, 0.25, "square");
      return;
    default:
      return;
  }
}

function tone(
  ctx: AudioContext,
  destination: AudioNode,
  startTime: number,
  frequency: number,
  durationSec: number,
  gain: number,
  type: OscillatorType
): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, startTime);

  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), startTime + 0.01);
  env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

  osc.connect(env);
  env.connect(destination);
  osc.start(startTime);
  osc.stop(startTime + durationSec + 0.02);
}

function sweep(
  ctx: AudioContext,
  destination: AudioNode,
  startTime: number,
  fromHz: number,
  toHz: number,
  durationSec: number,
  gain: number,
  type: OscillatorType
): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(fromHz, startTime);
  osc.frequency.exponentialRampToValueAtTime(Math.max(1, toHz), startTime + durationSec);

  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), startTime + 0.02);
  env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

  osc.connect(env);
  env.connect(destination);
  osc.start(startTime);
  osc.stop(startTime + durationSec + 0.02);
}

function clamp(min: number, max: number, value: number): number {
  return Math.min(max, Math.max(min, value));
}
