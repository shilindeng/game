const VOICE_MAP: Record<string, string> = {
  收分: "/audio/voice/collect.wav",
  不出: "/audio/voice/pass.wav",
  王炸: "/audio/voice/joker_bomb.wav",
  炸弹: "/audio/voice/bomb.wav",
  同花五一零K: "/audio/voice/suited_510k.wav",
  同花510K: "/audio/voice/suited_510k.wav",
  副五一零K: "/audio/voice/unsuited_510k.wav",
  杂花510K: "/audio/voice/unsuited_510k.wav",
  三带对: "/audio/voice/triple_with_pair.wav",
  三带一: "/audio/voice/triple_with_single.wav",
  飞机: "/audio/voice/airplane.wav",
  飞机带单: "/audio/voice/airplane_with_singles.wav",
  飞机带对: "/audio/voice/airplane_with_pairs.wav",
  四带二: "/audio/voice/four_with_two_singles.wav",
  四带两对: "/audio/voice/four_with_two_pairs.wav",
  轮到你出牌: "/audio/voice/turn_self.wav",
  轮到对手出牌: "/audio/voice/turn_opponent.wav",
  本局结算: "/audio/voice/round_settlement.wav",
  你赢了: "/audio/voice/you_win.wav",
  你输了: "/audio/voice/you_lose.wav",
  本地演示已重新开局: "/audio/voice/mock_restart.wav",
  快点: "/audio/voice/quick_hurry.wav",
  出快点: "/audio/voice/quick_hurry.wav",
  谢谢: "/audio/voice/quick_thanks.wav",
  承让了: "/audio/voice/quick_thanks.wav",
  别急: "/audio/voice/quick_easy.wav",
  稳着打: "/audio/voice/quick_easy.wav",
  哈哈: "/audio/voice/quick_haha.wav",
  这把稳: "/audio/voice/quick_haha.wav",
  漂亮: "/audio/voice/quick_nice.wav",
  这一手漂亮: "/audio/voice/quick_nice.wav",
  不行: "/audio/voice/quick_no.wav",
  别想压我: "/audio/voice/quick_no.wav",
  不叫: "/audio/voice/bid_0.wav",
  叫一分: "/audio/voice/bid_1.wav",
  叫二分: "/audio/voice/bid_2.wav",
  叫三分: "/audio/voice/bid_3.wav",
  对: "/audio/voice/pair_prefix.wav",
  三个: "/audio/voice/triple_prefix.wav",
  顺子: "/audio/voice/straight_prefix.wav",
  顺子到: "/audio/voice/straight_to.wav",
  连对到: "/audio/voice/consecutive_pairs_to.wav",
  三: "/audio/voice/rank_3.wav",
  四: "/audio/voice/rank_4.wav",
  五: "/audio/voice/rank_5.wav",
  六: "/audio/voice/rank_6.wav",
  七: "/audio/voice/rank_7.wav",
  八: "/audio/voice/rank_8.wav",
  九: "/audio/voice/rank_9.wav",
  十: "/audio/voice/rank_10.wav",
  钩: "/audio/voice/rank_j.wav",
  圈: "/audio/voice/rank_q.wav",
  老K: "/audio/voice/rank_k.wav",
  尖: "/audio/voice/rank_a.wav",
  二: "/audio/voice/rank_2.wav",
  小王: "/audio/voice/rank_sj.wav",
  大王: "/audio/voice/rank_bj.wav",
};

const RANK_TOKENS = ["大王", "小王", "老K", "尖", "十", "九", "八", "七", "六", "五", "四", "三", "二", "圈", "钩"];
const ENQUEUE_DEDUPE_MS = 380;
const MAX_QUEUE_SIZE = 10;

type VoiceTask = {
  id: number;
  text: string;
  clips: string[];
  volume: number;
};

export type VoicePackPlayResult = "played" | "queued" | "unavailable" | "failed";

let activeAudio: HTMLAudioElement | null = null;
let activeTask: VoiceTask | null = null;
let pendingQueue: VoiceTask[] = [];
let playbackToken = 0;
let taskIdSeed = 0;
let lastQueuedText = "";
let lastQueuedAt = 0;

export function stopVoicePack(): void {
  cancelCurrentPlayback({ clearQueue: true });
}

export async function playVoicePackLine(
  text: string,
  volume: number,
  options: { interrupt?: boolean } | boolean = {}
): Promise<VoicePackPlayResult> {
  if (typeof window === "undefined") {
    return "unavailable";
  }

  const interrupt = typeof options === "boolean" ? options : Boolean(options.interrupt);
  const clips = resolveVoiceClips(text);
  if (!clips) {
    return "unavailable";
  }

  if (!interrupt && shouldDedupeEnqueue(text)) {
    return "queued";
  }

  if (interrupt) {
    cancelCurrentPlayback({ clearQueue: true });
  }

  const task: VoiceTask = {
    id: ++taskIdSeed,
    text,
    clips,
    volume: clamp01(volume),
  };
  markEnqueued(text);

  if (activeTask || pendingQueue.length > 0) {
    enqueueTask(task);
    return "queued";
  }

  const runToken = playbackToken;
  const headResult = await runTask(task, runToken);
  await drainQueue(runToken);
  return headResult ? "played" : "failed";
}

function cancelCurrentPlayback({ clearQueue }: { clearQueue: boolean }): void {
  playbackToken += 1;
  if (clearQueue) {
    pendingQueue = [];
  }
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio = null;
  }
  activeTask = null;
}

function enqueueTask(task: VoiceTask): void {
  if (pendingQueue.some((item) => item.text === task.text)) {
    return;
  }
  if (pendingQueue.length >= MAX_QUEUE_SIZE) {
    pendingQueue.shift();
  }
  pendingQueue.push(task);
}

function shouldDedupeEnqueue(text: string): boolean {
  return text === lastQueuedText && Date.now() - lastQueuedAt < ENQUEUE_DEDUPE_MS;
}

function markEnqueued(text: string): void {
  lastQueuedText = text;
  lastQueuedAt = Date.now();
}

async function drainQueue(token: number): Promise<void> {
  while (pendingQueue.length > 0) {
    if (token !== playbackToken) {
      return;
    }
    const nextTask = pendingQueue.shift();
    if (!nextTask) {
      return;
    }
    await runTask(nextTask, token);
  }
}

async function runTask(task: VoiceTask, token: number): Promise<boolean> {
  if (token !== playbackToken) {
    return false;
  }

  activeTask = task;
  try {
    for (const src of task.clips) {
      if (token !== playbackToken) {
        return false;
      }
      await playSingleClip(src, task.volume, token);
    }
    return true;
  } catch {
    return false;
  } finally {
    if (activeTask?.id === task.id) {
      activeTask = null;
    }
  }
}

async function playSingleClip(src: string, volume: number, token: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    if (token !== playbackToken) {
      reject(new Error("voice playback interrupted"));
      return;
    }

    const audio = new Audio(src);
    activeAudio = audio;
    audio.preload = "auto";
    audio.volume = volume;

    const cleanup = () => {
      audio.onended = null;
      audio.onerror = null;
      if (activeAudio === audio) {
        activeAudio = null;
      }
    };

    audio.onended = () => {
      cleanup();
      resolve();
    };
    audio.onerror = () => {
      cleanup();
      reject(new Error(`voice clip failed: ${src}`));
    };

    void audio.play().catch((error) => {
      cleanup();
      reject(error);
    });
  });
}

function resolveVoiceClips(text: string): string[] | null {
  const directSrc = VOICE_MAP[text];
  if (directSrc) {
    return [directSrc];
  }
  return resolveVoiceSequence(text);
}

function resolveVoiceSequence(text: string): string[] | null {
  if (text.startsWith("对")) {
    return toSources(["对", text.slice(1)]);
  }
  if (text.startsWith("三个")) {
    return toSources(["三个", text.slice(2)]);
  }
  if (text.startsWith("三带对，三个")) {
    return toSources(["三带对", text.slice(5)]);
  }
  if (text.startsWith("三带一，三个")) {
    return toSources(["三带一", text.slice(5)]);
  }
  if (text.endsWith("炸弹")) {
    return toSources([text.slice(0, -2), "炸弹"]);
  }
  if (text.startsWith("连对到")) {
    return toSources(["连对到", text.slice(3)]);
  }
  if (text.startsWith("顺子到")) {
    return toSources(["顺子到", text.slice(3)]);
  }
  if (text.startsWith("顺子")) {
    const ranks = splitRankSpeech(text.slice(2));
    return ranks ? toSources(["顺子", ...ranks]) : null;
  }
  return null;
}

function splitRankSpeech(text: string): string[] | null {
  const result: string[] = [];
  let rest = text;
  while (rest.length > 0) {
    const token = RANK_TOKENS.find((item) => rest.startsWith(item));
    if (!token) {
      return null;
    }
    result.push(token);
    rest = rest.slice(token.length);
  }
  return result;
}

function toSources(tokens: string[]): string[] | null {
  const sources: string[] = [];
  for (const token of tokens) {
    const src = VOICE_MAP[token];
    if (!src) {
      return null;
    }
    sources.push(src);
  }
  return sources;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
