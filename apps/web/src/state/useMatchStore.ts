import { startTransition, useEffect, useMemo, useRef, useState } from "react";
import {
  arrangeHandForDisplay,
  canBeatLeadCombo,
  detectCombo,
  getRankValue,
  sortCardsByRank,
  THREE_PLAYER_LANDLORD_510K,
  type Card as CoreCard,
  type Combo as CoreCombo,
} from "@wechat-game/game-core";
import type { GameCard } from "../components/cards";
import {
  playSfx,
  setSfxMuted,
  setSfxVolume,
  setTtsMuted,
  setTtsVolume,
  speakZh,
  unlockSfx,
  type SfxId,
} from "../audio";
import {
  createRoomClient,
  type ActionAck,
  type ActionRejectedEvent,
  type HintCandidate,
  type JoinRoomAck,
  type NetworkCard,
  type QuickVoiceEvent,
  type ReconnectRestoreAck,
  type ReplayAck,
  type RoomSnapshot,
  type RoomSnapshotEvent,
} from "../network";
import {
  initialMockState,
  type CardCounterView,
  type CounterRank,
  type MatchTableViewState,
  type Seat,
  type TableSeatAction,
  type TablePlayer,
} from "./mockMatchState";

type Mode = "connecting" | "live" | "mock";

type IngestReason = RoomSnapshotEvent["reason"] | "play_cards_ack" | "pass_turn_ack" | "request_replay_ack";

const SESSION_STORAGE_KEY = "wechat-game.room.session";
const AUDIO_SETTINGS_KEY = "wechat-game.audio.settings";
const PROFILE_NICKNAME_STORAGE_KEY = "wechat-game.profile.nickname";

type AudioSettings = {
  muted: boolean;
  volume: number; // 0..1
};

type VoiceBubble = {
  key: string;
  text: string;
};

type GuestSessionResponse = {
  ok: boolean;
  sessionToken?: string;
  nickname?: string;
  issuedAt?: number;
};

type SelectionInsight = {
  playable: boolean;
  comboType: string | null;
  comboLabel: string;
  detail: string;
  error: string | null;
  resolvedCardIds?: string[];
};

const COUNTER_RANKS: CounterRank[] = ["BJ", "SJ", "2", "A", "K", "Q", "J", "10", "9", "8", "7", "6", "5", "4", "3"];
const BASE_CARD_COUNTER: CardCounterView = {
  BJ: 1,
  SJ: 1,
  "2": 4,
  A: 4,
  K: 4,
  Q: 4,
  J: 4,
  "10": 4,
  "9": 4,
  "8": 4,
  "7": 4,
  "6": 4,
  "5": 4,
  "4": 4,
  "3": 4,
};

export function useMatchStore() {
  const [view, setView] = useState<MatchTableViewState>(initialMockState);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [hintIndex, setHintIndex] = useState(0);
  const [mode, setMode] = useState<Mode>("connecting");
  const [audio, setAudio] = useState<AudioSettings>(() => loadAudioSettings());
  const [voiceBubbles, setVoiceBubbles] = useState<Partial<Record<Seat, VoiceBubble>>>({});

  const clientRef = useRef<ReturnType<typeof createRoomClient> | null>(null);
  const selfPlayerIdRef = useRef<string | null>(null);
  const lastActionIdRef = useRef<string>("");
  const lastCollectedTrickIndexRef = useRef<number>(0);
  const lastTurnPlayerIdRef = useRef<string>(initialMockState.turnPlayerId);
  const lastPhaseRef = useRef<MatchTableViewState["phase"]>(initialMockState.phase);
  const viewRef = useRef<MatchTableViewState>(view);
  const bubbleTimersRef = useRef<Partial<Record<Seat, number>>>({});
  const mockFlowTimersRef = useRef<number[]>([]);
  const modeRef = useRef<Mode>(mode);
  const joiningRef = useRef(false);
  const recoveringRef = useRef(false);
  const recoveryRequestedRef = useRef(false);
  const requestedRoomIdRef = useRef(resolveRequestedRoomId());
  const preferredNicknameRef = useRef(loadOrCreatePreferredNickname());
  const pendingLiveActionRef = useRef({
    hint: false,
    play: false,
    pass: false,
    replay: false,
    bid: false,
    quickVoice: false,
  });

  const showVoiceBubble = (seat: Seat, text: string, key: string) => {
    setVoiceBubbles((prev) => ({ ...prev, [seat]: { key, text } }));

    const timers = bubbleTimersRef.current;
    const existing = timers[seat];
    if (existing) {
      window.clearTimeout(existing);
    }
    timers[seat] = window.setTimeout(() => {
      setVoiceBubbles((prev) => {
        const next = { ...prev };
        delete next[seat];
        return next;
      });
    }, 1700);
  };

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    return () => {
      for (const timer of mockFlowTimersRef.current) {
        window.clearTimeout(timer);
      }
      mockFlowTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    setSfxMuted(audio.muted);
    setSfxVolume(audio.volume);
    setTtsMuted(audio.muted);
    setTtsVolume(audio.volume);
    saveAudioSettings(audio);
  }, [audio]);

  useEffect(() => {
    // Unlock audio on first user interaction (Chrome/iOS restrictions).
    const onFirst = () => void unlockSfx();
    document.addEventListener("pointerdown", onFirst, { once: true, passive: true });
    return () => document.removeEventListener("pointerdown", onFirst);
  }, []);

  useEffect(() => {
    const fx = view.fx;
    if (fx) {
      if (fx.kind === "collect") {
        if ((fx.scoreDelta ?? 0) > 0) {
          void playSfx("score");
          speakZh("收分", { interrupt: false });
        }
      } else if (fx.kind === "pass") {
        void playSfx("pass");
        speakZh("不出", { interrupt: false });
      } else if (fx.kind === "play") {
        const action = view.tablePlays[fx.seat];
        if (!action || action.kind !== "play") {
          void playSfx("play");
        } else {
          const sfxId = resolvePlaySfxId(action);
          const speechText = resolvePlaySpeechText(action);
          void playSfx(sfxId);
          if (speechText) {
            speakZh(speechText, { interrupt: false });
          }
        }
      }
    }

    const assistFx = view.assistFx;
    if (!assistFx) {
      return;
    }
    if (assistFx.kind === "turn") {
      void playSfx("turn");
      if (assistFx.text) {
        speakZh(assistFx.text, { interrupt: false });
      }
      return;
    }
    if (assistFx.kind === "settlement") {
      void playSfx("settlement");
      if (assistFx.text) {
        speakZh(assistFx.text, { interrupt: true });
      } else {
        speakZh("本局结算", { interrupt: true });
      }
      return;
    }
    if (assistFx.kind === "mock_fallback") {
      void playSfx("mock_fallback");
      if (assistFx.text) {
        speakZh(assistFx.text, { interrupt: true });
        return;
      }
      speakZh("已切换本地演示模式", { interrupt: true });
    }
  }, [view.fx?.key, view.assistFx?.key]);

  useEffect(() => {
    let closed = false;
    const client = createRoomClient();
    clientRef.current = client;

    const joinLive = async (
      context: "initial" | "reconnect",
      allowMockFallback: boolean,
      forceFreshSession = false
    ): Promise<boolean> => {
      if (closed) {
        return false;
      }

      joiningRef.current = true;
      if (forceFreshSession) {
        client.clearSession();
        selfPlayerIdRef.current = null;
      }

      setConnectingState(
        context === "initial"
          ? "正在连接实时房间..."
          : forceFreshSession
            ? "本地会话已失效，正在重新入房..."
            : "正在恢复实时连接..."
      );

      try {
        let guestSessionToken = await ensureGuestSessionToken(client, preferredNicknameRef.current, forceFreshSession);
        let joinAck: JoinRoomAck = await client.connectAndJoin({
          roomId: requestedRoomIdRef.current,
          nickname: preferredNicknameRef.current,
          sessionToken: guestSessionToken,
          autoFillBots: !requestedRoomIdRef.current,
        });

        if ((!joinAck.ok || !joinAck.snapshot) && shouldResetAuthSession(joinAck.code)) {
          client.clearAuthSession();
          guestSessionToken = await ensureGuestSessionToken(client, preferredNicknameRef.current, true);
          joinAck = await client.connectAndJoin({
            roomId: requestedRoomIdRef.current,
            nickname: preferredNicknameRef.current,
            sessionToken: guestSessionToken,
            autoFillBots: !requestedRoomIdRef.current,
          });
        }

        if ((!joinAck.ok || !joinAck.snapshot) && !forceFreshSession && shouldResetSession(joinAck.code)) {
          client.clearSession();
          selfPlayerIdRef.current = null;
          joinAck = await client.connectAndJoin({
            roomId: requestedRoomIdRef.current,
            nickname: preferredNicknameRef.current,
            sessionToken: guestSessionToken,
            autoFillBots: !requestedRoomIdRef.current,
          });
        }

        if (!joinAck.ok || !joinAck.snapshot) {
          throw new Error(joinAck.message ?? joinAck.code ?? "join_room 失败。");
        }

        selfPlayerIdRef.current = joinAck.playerId ?? client.getSession().playerId ?? null;
        if (!selfPlayerIdRef.current) {
          throw new Error("join_room 未返回有效 playerId。");
        }

        recoveryRequestedRef.current = false;
        setMode("live");
        if (context === "initial") {
          void playSfx("join");
        }
        applySnapshot(joinAck.snapshot, context === "initial" ? "server_push" : "reconnect_restore");
        return true;
      } catch (error) {
        const message = formatNetworkErrorMessage(error, context === "initial" ? "连接实时房间失败。" : "恢复实时连接失败。");
        if (allowMockFallback) {
          recoveryRequestedRef.current = false;
          setMode("mock");
          setView((prev) => ({
            ...prev,
            phase: "playing",
            statusText: "实时服务不可用，已切回本地演示模式。",
            scoreTip: "演示模式已启用，继续练手熟悉牌型节奏。",
            assistFx: {
              key: `mock-fallback-${Date.now()}`,
              kind: "mock_fallback",
              comboType: "mock_fallback",
              text: "实时服务不可用，切换到本地演示",
            },
          }));
        } else {
          setConnectingState(`实时连接恢复失败，继续重试中：${message}`);
        }
        return false;
      } finally {
        joiningRef.current = false;
      }
    };

    const restoreLiveSession = async (): Promise<void> => {
      if (closed || recoveringRef.current || joiningRef.current) {
        return;
      }

      recoveringRef.current = true;
      setConnectingState("连接中断，正在恢复对局...");

      try {
        let ack: ReconnectRestoreAck = await client.reconnectRestore();
        if ((!ack.ok || !ack.snapshot) && shouldResetAuthSession(ack.code)) {
          client.clearAuthSession();
          await joinLive("reconnect", false, true);
          return;
        }
        if ((!ack.ok || !ack.snapshot) && shouldResetSession(ack.code)) {
          await joinLive("reconnect", false, true);
          return;
        }

        if (!ack.ok || !ack.snapshot) {
          throw new Error(ack.message ?? ack.code ?? "恢复对局失败。");
        }

        selfPlayerIdRef.current = client.getSession().playerId ?? selfPlayerIdRef.current;
        recoveryRequestedRef.current = false;
        setMode("live");
        applySnapshot(ack.snapshot, "reconnect_restore");
      } catch (error) {
        setConnectingState(`恢复对局失败，继续重试中：${formatNetworkErrorMessage(error, "恢复对局失败。")}`);
      } finally {
        recoveringRef.current = false;
      }
    };

    const offSnapshot = client.on("room_snapshot", (event) => {
      if (!closed) {
        applySnapshot(event.snapshot, event.reason);
      }
    });

    const offReconnect = client.on("reconnect_restore", (event) => {
      if (!closed) {
        recoveryRequestedRef.current = false;
        applySnapshot(event.snapshot, "reconnect_restore");
      }
    });

    const offHint = client.on("hint_response", (event) => {
      if (closed) {
        return;
      }

      const groups = toHintGroups(event.candidates);
      setView((prev) => ({
        ...prev,
        hintGroups: groups,
        scoreTip: groups.length > 0 ? `提示已更新：${groups[0].label}` : "当前没有可出的提示牌组。",
      }));

      if (groups.length > 0) {
        setSelectedIds(new Set(groups[0].cardIds));
        setHintIndex(0);
      }
    });

    const offRejected = client.on("action_rejected", (event) => {
      if (!closed) {
        applyActionRejected(event);
      }
    });

    const offQuickVoice = client.on("quick_voice", (event) => {
      if (!closed) {
        applyQuickVoice(event);
      }
    });

    const offConnected = client.on("connected", () => {
      if (closed || !recoveryRequestedRef.current) {
        return;
      }
      void restoreLiveSession();
    });

    const offDisconnected = client.on("disconnected", (reason) => {
      if (closed || modeRef.current !== "live") {
        return;
      }
      recoveryRequestedRef.current = true;
      setConnectingState(`连接已断开，正在重连：${describeDisconnectReason(reason)}`);
    });

    const offConnectError = client.on("connect_error", (message) => {
      if (closed) {
        return;
      }
      if (modeRef.current === "mock" && !recoveryRequestedRef.current && !joiningRef.current) {
        return;
      }
      setConnectingState(`连接服务端失败，正在重试：${message}`);
    });

    void (async () => {
      await joinLive("initial", true);
    })();

    return () => {
      closed = true;
      offSnapshot();
      offReconnect();
      offHint();
      offRejected();
      offQuickVoice();
      offConnected();
      offDisconnected();
      offConnectError();
      client.dispose();
      clientRef.current = null;
    };

    function applyActionRejected(event: ActionRejectedEvent): void {
      void playSfx("error");
      setView((prev) => ({
        ...prev,
        statusText: `操作失败：${event.message}`,
        scoreTip: "这手先稳住节奏，调整后再出。",
      }));
    }

    function applyQuickVoice(event: QuickVoiceEvent): void {
      const selfPlayerId = selfPlayerIdRef.current;
      if (!selfPlayerId) {
        return;
      }
      // Skip echo to self (we play instantly on click).
      if (event.playerId === selfPlayerId) {
        return;
      }

      const actorId = normalizeTurnPlayerId(event.playerId, selfPlayerId);
      const seat =
        viewRef.current.players.find((player) => player.id === actorId)?.seat ?? ("self" as Seat);

      showVoiceBubble(seat, event.text, `${event.playerId}-${event.playedAt}`);
      speakZh(event.text);
    }
  }, []);

  const selectedCards = useMemo(
    () => view.handCards.filter((card) => selectedIds.has(card.id)),
    [view.handCards, selectedIds]
  );

  const selectionInsight = useMemo(
    () => evaluateSelectionInsight(view, selectedCards),
    [view, selectedCards]
  );

  const dangerSummary = useMemo(() => {
    const dangerousPlayers = view.players
      .filter((player) => player.seat !== "self" && player.handCount <= 2)
      .sort((a, b) => a.handCount - b.handCount);

    if (dangerousPlayers.length === 0) {
      return "场上暂时没有报单报双风险。";
    }

    return dangerousPlayers
      .map((player) => `${player.name}${player.handCount === 1 ? "报单" : "报双"}`)
      .join(" · ");
  }, [view.players]);

  const applySnapshot = (snapshot: RoomSnapshot, reason: IngestReason): void => {
    const selfPlayerId = selfPlayerIdRef.current;
    if (!selfPlayerId) {
      return;
    }

    setMode("live");
    setView((prev) => {
      const mapped = mapSnapshotToView(
        snapshot,
        selfPlayerId,
        prev,
        reason,
        lastActionIdRef.current,
        lastCollectedTrickIndexRef.current,
        lastTurnPlayerIdRef.current,
        lastPhaseRef.current
      );
      lastActionIdRef.current = mapped.lastActionId;
      lastCollectedTrickIndexRef.current = mapped.collectedTrickIndex;
      lastTurnPlayerIdRef.current = mapped.turnPlayerId;
      lastPhaseRef.current = mapped.phase;
      return mapped.view;
    });

    setSelectedIds((prev) => {
      const inHandIds = new Set(snapshot.myHand?.map((card) => card.id) ?? []);
      if (inHandIds.size === 0) {
        return prev;
      }

      const next = new Set<string>();
      for (const id of prev) {
        if (inHandIds.has(id)) {
          next.add(id);
        }
      }
      return next;
    });
  };

  const setConnectingState = (statusText: string) => {
    setMode("connecting");
    setView((prev) => ({
      ...prev,
      statusText,
      scoreTip: prev.phase === "playing" ? "牌桌同步中，请稍候。" : "正在准备牌桌状态。",
    }));
  };

  const setLiveRequestError = (statusText: string, scoreTip: string) => {
    setView((prev) => ({
      ...prev,
      statusText: `${statusText} ${scoreTip}`.trim(),
      scoreTip: prev.scoreTip || "先观察牌势，再继续操作。",
    }));
  };

  const canPass =
    view.phase === "playing" &&
    view.turnPlayerId === "self" &&
    view.leadPlayerId !== "self" &&
    view.leadPlayerId !== "";
  const canPlay =
    view.phase === "playing" &&
    view.turnPlayerId === "self" &&
    selectedIds.size > 0 &&
    selectionInsight.playable;

  const toggleCard = (cardId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(cardId)) {
        next.delete(cardId);
      } else {
        next.add(cardId);
      }
      return next;
    });
  };

  const onArrange = () => {
    void playSfx("ui_click");
    startTransition(() => {
      setView((prev) => ({
        ...prev,
        handCards: arrangeUiHand(prev.handCards),
        scoreTip: "已理牌。",
      }));
    });
  };

  const onHint = async () => {
    void playSfx("ui_click");
    if (view.hintGroups.length > 0) {
      const nextIndex = (hintIndex + 1) % view.hintGroups.length;
      const nextGroup = view.hintGroups[nextIndex];
      startTransition(() => {
        setSelectedIds(new Set(nextGroup.cardIds));
        setHintIndex(nextIndex);
        setView((prev) => ({
          ...prev,
          scoreTip: `提示 ${nextIndex + 1}/${view.hintGroups.length}：${nextGroup.label}`,
        }));
      });
      return;
    }

    if (mode === "live" && clientRef.current) {
      if (pendingLiveActionRef.current.hint) {
        return;
      }
      pendingLiveActionRef.current.hint = true;
      try {
        const ack = await clientRef.current.requestHint(4);
        if (!ack.ok) {
          setView((prev) => ({
            ...prev,
            statusText: `提示失败：${ack.message ?? ack.code ?? "未知错误"}`,
            scoreTip: "当前暂无可用提示，建议先拆小牌试探。",
          }));
        }
      } catch (error) {
        setLiveRequestError("实时提示请求失败。", `提示失败：${formatNetworkErrorMessage(error, "请求提示超时。")}`);
      } finally {
        pendingLiveActionRef.current.hint = false;
      }
      return;
    }

    setView((prev) => ({
      ...prev,
      scoreTip: "当前没有更多提示，试试换一手牌。",
    }));
  };

  const onPlay = async () => {
    if (!canPlay) {
      if (selectionInsight.error) {
        setView((prev) => ({
          ...prev,
          scoreTip: selectionInsight.error ?? "当前选牌还不能出。",
        }));
      }
      return;
    }

    void playSfx("ui_click");
    const resolvedCardIds = new Set(selectionInsight.resolvedCardIds ?? [...selectedIds]);
    const selected = view.handCards.filter((card) => resolvedCardIds.has(card.id));
    if (selected.length === 0) {
      return;
    }

    if (mode === "live" && clientRef.current) {
      if (pendingLiveActionRef.current.play) {
        return;
      }
      pendingLiveActionRef.current.play = true;
      try {
        const ack: ActionAck = await clientRef.current.playCards(selected.map(toNetworkCard));
        if (!ack.ok) {
          setView((prev) => ({
            ...prev,
            statusText: `出牌失败：${ack.message ?? ack.code ?? "未知错误"}`,
            scoreTip: "这手暂时压不过，先换牌型。",
          }));
        } else if (ack.snapshot && selfPlayerIdRef.current) {
          applySnapshot(ack.snapshot, "play_cards_ack");
        }
      } catch (error) {
        setLiveRequestError("实时出牌失败。", `出牌失败：${formatNetworkErrorMessage(error, "出牌请求超时。")}`);
      } finally {
        pendingLiveActionRef.current.play = false;
      }
      setSelectedIds(new Set());
      return;
    }

    // mock fallback: 只做最基本的本地演示
    setView((prev) => {
      const played = prev.handCards.filter((card) => resolvedCardIds.has(card.id));
      const remaining = prev.handCards.filter((card) => !resolvedCardIds.has(card.id));
      const playId = `mock-self-${prev.trickNo + 1}`;
      const comboType = inferComboType(played);
      const next: MatchTableViewState = {
        ...prev,
        handCards: remaining,
        tablePlays: {
          ...prev.tablePlays,
          self: {
            id: playId,
            kind: "play",
            comboType,
            cards: played,
          },
        },
        turnPlayerId: "right",
        leadPlayerId: "self",
        trickNo: prev.trickNo + 1,
        statusText: "本地演示：等待对手出牌。",
        scoreTip: "本地演示：已出牌。",
        fx: {
          key: playId,
          kind: "play",
          seat: "self",
          comboType,
        },
        assistFx: {
          key: `mock-turn-${prev.trickNo + 1}`,
          kind: "turn",
          comboType: "turn",
          seat: "right",
          text: "轮到对手出牌",
        },
      };
      return {
        ...next,
        cardCounter: computeCardCounterFromView(next),
      };
    });
    setSelectedIds(new Set());
  };

  const onPass = async () => {
    if (!canPass) {
      return;
    }

    void playSfx("ui_click");
    if (mode === "live" && clientRef.current) {
      if (pendingLiveActionRef.current.pass) {
        return;
      }
      pendingLiveActionRef.current.pass = true;
      try {
        const ack: ActionAck = await clientRef.current.passTurn();
        if (!ack.ok) {
          setView((prev) => ({
            ...prev,
            statusText: `不出失败：${ack.message ?? ack.code ?? "未知错误"}`,
            scoreTip: "不出操作未生效，请再试一次。",
          }));
        } else if (ack.snapshot && selfPlayerIdRef.current) {
          applySnapshot(ack.snapshot, "pass_turn_ack");
        }
      } catch (error) {
        setLiveRequestError("实时不出失败。", `不出失败：${formatNetworkErrorMessage(error, "不出请求超时。")}`);
      } finally {
        pendingLiveActionRef.current.pass = false;
      }
      setSelectedIds(new Set());
      return;
    }

    setView((prev) => {
      const passId = `mock-pass-${prev.trickNo}`;
      const next: MatchTableViewState = {
        ...prev,
        tablePlays: {
          ...prev.tablePlays,
          self: {
            id: passId,
            kind: "pass",
            comboType: "pass",
            cards: [],
          },
        },
        turnPlayerId: "right",
        statusText: "本地演示：等待对手出牌。",
        scoreTip: "本地演示：选择了不出。",
        fx: {
          key: passId,
          kind: "pass",
          seat: "self",
          comboType: "pass",
        },
        assistFx: {
          key: `mock-turn-${prev.trickNo}`,
          kind: "turn",
          comboType: "turn",
          seat: "right",
          text: "轮到对手出牌",
        },
      };
      return {
        ...next,
        cardCounter: computeCardCounterFromView(next),
      };
    });
    setSelectedIds(new Set());
  };

  const onReplay = async () => {
    void playSfx("ui_click");
    if (mode !== "live" || !clientRef.current) {
      const next: MatchTableViewState = {
        ...initialMockState,
        assistFx: {
          key: `mock-replay-${Date.now()}`,
          kind: "mock_fallback",
          comboType: "mock_fallback",
          text: "本地演示已重新开局",
        },
      };
      lastTurnPlayerIdRef.current = next.turnPlayerId;
      lastPhaseRef.current = next.phase;
      setView({
        ...next,
        cardCounter: computeCardCounterFromView(next),
      });
      return;
    }

    try {
      if (pendingLiveActionRef.current.replay) {
        return;
      }
      pendingLiveActionRef.current.replay = true;
      const ack: ReplayAck = await clientRef.current.requestReplay();
      if (!ack.ok) {
        setView((prev) => ({
          ...prev,
          statusText: `再来一局失败：${ack.message ?? ack.code ?? "未知错误"}`,
          scoreTip: "本局尚未满足再开条件。",
        }));
        return;
      }

      if (ack.snapshot && selfPlayerIdRef.current) {
        applySnapshot(ack.snapshot, "request_replay_ack");
        setSelectedIds(new Set());
      }
    } catch (error) {
      setLiveRequestError("实时再来一局失败。", `再来一局失败：${formatNetworkErrorMessage(error, "再来一局请求超时。")}`);
    } finally {
      pendingLiveActionRef.current.replay = false;
    }
  };

  const onBid = async (bid: number) => {
    void playSfx("ui_click");
    if (mode === "live" && clientRef.current) {
      if (pendingLiveActionRef.current.bid) {
        return;
      }
      pendingLiveActionRef.current.bid = true;
      try {
        const ack: ActionAck = await clientRef.current.bidLandlord(bid);
        if (!ack.ok) {
          setView((prev) => ({
            ...prev,
            statusText: `叫分失败：${ack.message ?? ack.code ?? "未知错误"}`,
            scoreTip: "叫分未生效，请确认当前轮次。",
          }));
        } else if (ack.snapshot && selfPlayerIdRef.current) {
          applySnapshot(ack.snapshot, "play_cards_ack");
          void playSfx("bid_landlord");
          void speakZh(bidSpeechText(bid), { interrupt: false });
        }
      } catch (error) {
        setLiveRequestError("实时叫分失败。", `叫分失败：${formatNetworkErrorMessage(error, "叫分请求超时。")}`);
      } finally {
        pendingLiveActionRef.current.bid = false;
      }
      return;
    }

    clearMockFlowTimers(mockFlowTimersRef.current);
    void playSfx("bid_landlord");
    void speakZh(bidSpeechText(bid), { interrupt: false });
    setView((prev) => {
      const openingHistory = [
        ...(prev.bidding?.history ?? []),
        {
          seat: "self" as Seat,
          bid,
          actedAt: Date.now(),
        },
      ];
      const immediateLandlordSeat = bid === 3 ? "self" : undefined;
      const next: MatchTableViewState = {
        ...prev,
        phase: immediateLandlordSeat ? "playing" : "bidding",
        leadPlayerId: immediateLandlordSeat ?? prev.leadPlayerId,
        turnPlayerId: immediateLandlordSeat ? "self" : "left",
        bidding: immediateLandlordSeat
          ? undefined
          : {
              currentBidSeat: "left",
              highestBid: bid,
              highestBidSeat: bid > 0 ? "self" : undefined,
              availableBids: [0, 1, 2, 3].filter((value) => value === 0 || value > bid),
              history: openingHistory,
              deadlineAt: Date.now() + 15000,
            },
        actionDeadlineAt: Date.now() + 15000,
        scoreTip: immediateLandlordSeat ? `你叫了 ${bid} 分，直接成为本局地主。` : `你${bid === 0 ? "选择不叫" : `叫了 ${bid} 分`}，等待其余玩家表态。`,
        statusText: immediateLandlordSeat ? "抢庄完成，轮到你率先出牌。" : "叫分继续，等待下一位玩家。",
      };
      return {
        ...next,
        cardCounter: computeCardCounterFromView(next),
      };
    });

    if (bid === 3) {
      return;
    }

    const scriptedResponses =
      bid === 0
        ? [
            { seat: "left" as Seat, bid: 1 },
            { seat: "right" as Seat, bid: 0 },
          ]
        : bid === 1
          ? [
              { seat: "left" as Seat, bid: 0 },
              { seat: "right" as Seat, bid: 2 },
            ]
          : [
              { seat: "left" as Seat, bid: 0 },
              { seat: "right" as Seat, bid: 0 },
            ];

    scriptedResponses.forEach((item, index) => {
      queueMockFlowTimer(mockFlowTimersRef.current, () => {
        setView((prev) => {
          const history = [
            ...(prev.bidding?.history ?? []),
            {
              seat: item.seat,
              bid: item.bid,
              actedAt: Date.now(),
            },
          ];
          const highest = history.reduce(
            (current, row) => (row.bid > current.bid ? { bid: row.bid, seat: row.seat } : current),
            { bid, seat: bid > 0 ? ("self" as Seat) : (undefined as Seat | undefined) }
          );
          const isLast = index === scriptedResponses.length - 1;
          const landlordSeat = highest.bid > 0 ? highest.seat : "left";
          const next: MatchTableViewState = {
            ...prev,
            phase: isLast ? "playing" : "bidding",
            turnPlayerId: isLast ? landlordSeat ?? "left" : index === 0 ? "right" : "self",
            leadPlayerId: isLast ? landlordSeat ?? "left" : prev.leadPlayerId,
            bidding: isLast
              ? undefined
              : {
                  currentBidSeat: index === 0 ? "right" : "self",
                  highestBid: highest.bid,
                  highestBidSeat: highest.seat,
                  availableBids: [0, 1, 2, 3].filter((value) => value === 0 || value > highest.bid),
                  history,
                  deadlineAt: Date.now() + 15000,
                },
            actionDeadlineAt: Date.now() + 15000,
            scoreTip: isLast
              ? `${resolveSeatLabel(landlordSeat ?? "left")}拿下地主，准备出牌。`
              : `${resolveSeatLabel(item.seat)}${item.bid === 0 ? "选择不叫" : `叫了 ${item.bid} 分`}。`,
            statusText: isLast
              ? `${resolveSeatLabel(landlordSeat ?? "left")}成为地主，准备开始出牌。`
              : `等待${index === 0 ? "下一家" : "地主确认"}叫分。`,
            assistFx: isLast
              ? {
                  key: `mock-bid-turn-${Date.now()}`,
                  kind: "turn",
                  comboType: "turn",
                  seat: landlordSeat,
                  text: landlordSeat === "self" ? "轮到你出牌" : "轮到对手出牌",
                }
              : prev.assistFx,
          };
          return {
            ...next,
            cardCounter: computeCardCounterFromView(next),
          };
        });
      }, (index + 1) * 850);
    });
  };

  const onExit = () => {
    void playSfx("ui_click");
    if (typeof window === "undefined") {
      return;
    }
    try {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
    clientRef.current?.dispose();
    window.location.reload();
  };

  const toggleMuted = () => setAudio((prev) => ({ ...prev, muted: !prev.muted }));
  const setVolume = (volume: number) => setAudio((prev) => ({ ...prev, volume }));

  const sendQuickVoice = async (voiceKey: string, text: string) => {
    void playSfx("ui_click");
    speakZh(text);
    showVoiceBubble("self", text, `self-${Date.now()}`);

    if (mode === "live" && clientRef.current) {
      if (pendingLiveActionRef.current.quickVoice) {
        return;
      }
      pendingLiveActionRef.current.quickVoice = true;
      try {
        const ack = await clientRef.current.sendQuickVoice(voiceKey, text);
        if (!ack.ok) {
          setView((prev) => ({
            ...prev,
            statusText:
              ack.code === "VOICE_RATE_LIMITED"
                ? "快捷语音发送过快，先等一会再喊话。"
                : `快捷语音失败：${ack.message ?? ack.code ?? "未知错误"}`,
            scoreTip:
              ack.code === "VOICE_RATE_LIMITED"
                ? "牌桌喊话需要留节奏，稍后再发。"
                : "这句没有成功发出，先继续看牌势。",
          }));
        }
      } catch {
        // ignore
      } finally {
        pendingLiveActionRef.current.quickVoice = false;
      }
    }
  };

  return {
    view,
    mode,
    selectedIds,
    selectedCards,
    canPlay,
    canPass,
    selectionInsight,
    dangerSummary,
    onBid,
    toggleCard,
    onArrange,
    onHint,
    onPlay,
    onPass,
    onReplay,
    onExit,
    audio,
    toggleMuted,
    setVolume,
    voiceBubbles,
    sendQuickVoice,
  };
}

function loadAudioSettings(): AudioSettings {
  if (typeof window === "undefined") {
    return { muted: false, volume: 0.7 };
  }
  try {
    const raw = window.localStorage.getItem(AUDIO_SETTINGS_KEY);
    if (!raw) {
      return { muted: false, volume: 0.7 };
    }
    const parsed = JSON.parse(raw) as Partial<AudioSettings>;
    return {
      muted: Boolean(parsed.muted),
      volume: typeof parsed.volume === "number" ? clamp(0, 1, parsed.volume) : 0.7,
    };
  } catch {
    return { muted: false, volume: 0.7 };
  }
}

function saveAudioSettings(settings: AudioSettings): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

function clamp(min: number, max: number, value: number): number {
  return Math.min(max, Math.max(min, value));
}

async function ensureGuestSessionToken(
  client: ReturnType<typeof createRoomClient>,
  nickname: string,
  forceRefresh = false
): Promise<string> {
  const existing = client.getSession().sessionToken;
  if (existing && !forceRefresh) {
    return existing;
  }

  const response = await fetch(resolveServerHttpUrl("/api/guest"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ nickname }),
  });

  if (!response.ok) {
    throw new Error(`获取访客会话失败：HTTP ${response.status}`);
  }

  const payload = (await response.json()) as GuestSessionResponse;
  if (!payload.ok || !payload.sessionToken) {
    throw new Error("获取访客会话失败：sessionToken 缺失。");
  }

  client.setAuthSessionToken(payload.sessionToken);
  return payload.sessionToken;
}

function resolveServerHttpUrl(pathname: string): string {
  const base = (import.meta.env.VITE_SERVER_URL as string | undefined) ?? "http://localhost:3000";
  return new URL(pathname, base).toString();
}

function resolveRequestedRoomId(): string | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }
  const roomId = new URLSearchParams(window.location.search).get("roomId")?.trim() ?? "";
  return /^\d{6}$/.test(roomId) ? roomId : undefined;
}

function loadOrCreatePreferredNickname(): string {
  if (typeof window === "undefined") {
    return buildGuestNickname();
  }

  const params = new URLSearchParams(window.location.search);
  const requested = params.get("nickname")?.trim() ?? "";
  if (requested) {
    try {
      window.localStorage.setItem(PROFILE_NICKNAME_STORAGE_KEY, requested);
    } catch {
      // ignore
    }
    return requested;
  }

  try {
    const stored = window.localStorage.getItem(PROFILE_NICKNAME_STORAGE_KEY)?.trim() ?? "";
    if (stored) {
      return stored;
    }
  } catch {
    // ignore
  }

  const generated = buildGuestNickname();
  try {
    window.localStorage.setItem(PROFILE_NICKNAME_STORAGE_KEY, generated);
  } catch {
    // ignore
  }
  return generated;
}

function buildGuestNickname(): string {
  return `玩家${Math.floor(1000 + Math.random() * 9000)}`;
}

function shouldResetSession(code?: string): boolean {
  return (
    code === "RECONNECT_TOKEN_INVALID" ||
    code === "SESSION_MISSING" ||
    code === "ROOM_NOT_FOUND" ||
    code === "PLAYER_NOT_FOUND"
  );
}

function shouldResetAuthSession(code?: string): boolean {
  return code === "AUTH_REQUIRED" || code === "SESSION_INVALID";
}

function describeDisconnectReason(reason: string): string {
  if (reason === "transport close") {
    return "网络连接关闭";
  }
  if (reason === "transport error") {
    return "网络传输异常";
  }
  if (reason === "ping timeout") {
    return "心跳超时";
  }
  if (reason === "io server disconnect") {
    return "服务端主动断开";
  }
  if (reason === "io client disconnect") {
    return "客户端主动断开";
  }
  return reason || "未知原因";
}

function formatNetworkErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  return fallback;
}

function mapSnapshotToView(
  snapshot: RoomSnapshot,
  selfPlayerId: string,
  prev: MatchTableViewState,
  reason: IngestReason,
  previousLastActionId: string,
  previousCollectedTrickIndex: number,
  previousTurnPlayerId: string,
  previousPhase: MatchTableViewState["phase"]
): {
  view: MatchTableViewState;
  lastActionId: string;
  collectedTrickIndex: number;
  turnPlayerId: string;
  phase: MatchTableViewState["phase"];
} {
  const seatMap = buildSeatMap(snapshot, selfPlayerId);
  const mappedPlayers = mapPlayers(snapshot, seatMap, selfPlayerId);

  const turnId = snapshot.table.currentTurnPlayerId ?? snapshot.trick.currentTurnPlayerId ?? "";
  const leaderId = snapshot.table.trickLeaderPlayerId ?? snapshot.trick.trickLeaderPlayerId ?? turnId;
  const turnPlayerId = normalizeTurnPlayerId(turnId, selfPlayerId);
  const leadPlayerId = normalizeTurnPlayerId(leaderId, selfPlayerId);

  const handCards = snapshot.myHand ? arrangeUiHand(snapshot.myHand.map(toUiCard)) : prev.handCards;

  const tablePlays = mapTablePlays(snapshot, seatMap);
  const scorePiles = mapScorePiles(snapshot, seatMap);
  const bidding = mapBidding(snapshot, seatMap);
  const match = mapMatch(snapshot, seatMap, mappedPlayers);

  const { settlement } = mapSettlement(snapshot, seatMap, mappedPlayers);

  const lastEntry =
    snapshot.table.recentPlays.length > 0
      ? snapshot.table.recentPlays[snapshot.table.recentPlays.length - 1]
      : undefined;
  const lastActionId = lastEntry?.id ?? "";
  const isNewAction = Boolean(lastActionId) && lastActionId !== previousLastActionId;

  const collectedTrickIndex = snapshot.table.lastCollectedByPlayerId ? snapshot.table.trickIndex - 1 : 0;
  const isNewCollect = collectedTrickIndex > previousCollectedTrickIndex;

  const fx = isNewCollect
    ? {
        key: `collect-${collectedTrickIndex}`,
        kind: "collect" as const,
        seat: (seatMap.get(snapshot.table.lastCollectedByPlayerId!) ?? "self") as Seat,
        comboType: "collect",
        scoreDelta: snapshot.table.lastCollectedScore ?? 0,
      }
    : isNewAction
      ? {
          key: lastActionId,
          kind: ((lastEntry?.comboType ?? "") === "pass" ? "pass" : "play") as "play" | "pass",
          seat: (lastEntry ? (seatMap.get(lastEntry.playerId) ?? "self") : "self") as Seat,
          comboType: lastEntry?.comboType ?? "normal",
        }
      : undefined;

  const turnSeat = mappedPlayers.find((player) => player.id === turnPlayerId)?.seat;
  const isTurnChanged =
    snapshot.phase === "playing" &&
    Boolean(turnPlayerId) &&
    turnPlayerId !== previousTurnPlayerId;
  const isSettlementEntered = isSettlementPhase(snapshot.phase) && !isSettlementPhase(previousPhase);
  const assistFx = isSettlementEntered
    ? {
        key: `settlement-${snapshot.updatedAt}`,
        kind: "settlement" as const,
        comboType: "settlement" as const,
        seat: snapshot.settlement?.winnerPlayerId ? seatMap.get(snapshot.settlement.winnerPlayerId) : undefined,
        text: resolveSettlementSpeech(snapshot, seatMap, mappedPlayers),
      }
    : isTurnChanged
      ? {
          key: `turn-${snapshot.updatedAt}-${turnPlayerId}`,
          kind: "turn" as const,
          comboType: "turn" as const,
          seat: turnSeat,
          text: turnPlayerId === "self" ? "轮到你出牌" : "轮到对手出牌",
        }
      : undefined;

  const statusText = deriveStatusText(snapshot, selfPlayerId, seatMap, mappedPlayers);
  const scoreTip = describeReason(reason, snapshot);
  const shouldResetHints =
    prev.trickNo !== snapshot.table.trickIndex ||
    prev.turnPlayerId !== turnPlayerId ||
    prev.phase !== snapshot.phase ||
    !sameCardSequence(prev.handCards, handCards);

  return {
    view: {
      ...prev,
      roomId: snapshot.roomId,
      phase: snapshot.phase,
      trickNo: snapshot.table.trickIndex,
      turnPlayerId,
      leadPlayerId,
      players: mappedPlayers,
      handCards,
      tablePlays,
      scorePiles,
      cardCounter: computeCardCounter(snapshot, handCards),
      bidding,
      match,
      actionDeadlineAt: snapshot.actionDeadlineAt,
      hintGroups: shouldResetHints ? [] : prev.hintGroups,
      statusText,
      scoreTip: scoreTip ?? defaultStageTip(snapshot),
      settlement,
      fx,
      assistFx,
    },
    lastActionId,
    collectedTrickIndex,
    turnPlayerId,
    phase: snapshot.phase,
  };
}

function computeCardCounter(snapshot: RoomSnapshot, selfHand: GameCard[]): CardCounterView {
  const counter = createBaseCardCounter();
  const visited = new Set<string>();
  const consume = (card: NetworkCard | GameCard): void => {
    if (!card.id || visited.has(card.id)) {
      return;
    }
    visited.add(card.id);
    const rank = toCounterRank(card.rank);
    if (!rank) {
      return;
    }
    counter[rank] = Math.max(0, counter[rank] - 1);
  };

  for (const card of selfHand) {
    consume(card);
  }
  for (const card of snapshot.bottomCards ?? []) {
    consume(card);
  }
  for (const card of snapshot.table.currentCards ?? []) {
    consume(card);
  }
  for (const card of snapshot.table.lastCollectedCards ?? []) {
    consume(card);
  }
  for (const play of snapshot.table.recentPlays) {
    for (const card of play.cards) {
      consume(card);
    }
  }
  for (const pile of snapshot.scorePiles ?? []) {
    for (const card of pile.scoreCards) {
      consume(card);
    }
    for (const card of pile.recentScoreCards) {
      consume(card);
    }
  }
  for (const player of snapshot.settlement?.players ?? []) {
    for (const card of player.capturedScoreCards) {
      consume(card);
    }
  }

  return counter;
}

function computeCardCounterFromView(view: MatchTableViewState): CardCounterView {
  const counter = createBaseCardCounter();
  const visited = new Set<string>();
  const consume = (card: GameCard): void => {
    if (!card.id || visited.has(card.id)) {
      return;
    }
    visited.add(card.id);
    const rank = toCounterRank(card.rank);
    if (!rank) {
      return;
    }
    counter[rank] = Math.max(0, counter[rank] - 1);
  };

  for (const card of view.handCards) {
    consume(card);
  }
  for (const action of Object.values(view.tablePlays)) {
    if (!action) {
      continue;
    }
    for (const card of action.cards) {
      consume(card);
    }
  }
  for (const pile of Object.values(view.scorePiles)) {
    if (!pile) {
      continue;
    }
    for (const card of pile.scoreCards) {
      consume(card);
    }
    for (const card of pile.recentScoreCards) {
      consume(card);
    }
  }
  for (const player of view.settlement?.players ?? []) {
    for (const card of player.capturedScoreCards) {
      consume(card);
    }
  }

  return counter;
}

function createBaseCardCounter(): CardCounterView {
  const counter = {} as CardCounterView;
  for (const rank of COUNTER_RANKS) {
    counter[rank] = BASE_CARD_COUNTER[rank];
  }
  return counter;
}

function toCounterRank(rank: NetworkCard["rank"] | GameCard["rank"]): CounterRank | null {
  if (rank === "RJ") {
    return "SJ";
  }
  return COUNTER_RANKS.includes(rank as CounterRank) ? (rank as CounterRank) : null;
}

function buildSeatMap(snapshot: RoomSnapshot, selfPlayerId: string): Map<string, Seat> {
  const map = new Map<string, Seat>();
  const self = snapshot.players.find((player) => player.playerId === selfPlayerId);
  if (!self) {
    return map;
  }

  map.set(selfPlayerId, "self");
  for (const player of snapshot.players) {
    if (player.playerId === selfPlayerId) {
      continue;
    }

    const delta = (player.seat - self.seat + 3) % 3;
    map.set(player.playerId, delta === 1 ? "right" : "left");
  }
  return map;
}

function mapPlayers(snapshot: RoomSnapshot, seatMap: Map<string, Seat>, selfPlayerId: string): TablePlayer[] {
  const result: TablePlayer[] = snapshot.players.map((player, index) => {
    const seat = seatMap.get(player.playerId) ?? "left";
    const frameTone =
      player.playerId === snapshot.landlordPlayerId ? "gold" : index % 2 === 0 ? "jade" : "violet";
    const name = resolveDisplayName(player.nickname, player.playerId === selfPlayerId);
    const status: TablePlayer["status"] =
      snapshot.table.currentTurnPlayerId === player.playerId ? "playing" : player.isOnline ? "thinking" : "idle";

    return {
      id: normalizeTurnPlayerId(player.playerId, selfPlayerId),
      seat,
      name,
      avatarKey: player.avatarKey ?? (player.playerId === selfPlayerId ? "hero" : undefined),
      frameTone,
      totalScore: player.score,
      roundScore: player.score,
      handCount: player.handCount,
      status,
      isTrustee: player.isTrustee,
    };
  });

  const priority: Record<Seat, number> = { left: 0, right: 1, self: 2 };
  result.sort((a, b) => priority[a.seat] - priority[b.seat]);
  return result;
}

function mapTablePlays(snapshot: RoomSnapshot, seatMap: Map<string, Seat>): MatchTableViewState["tablePlays"] {
  const plays: MatchTableViewState["tablePlays"] = {};
  for (const entry of snapshot.table.recentPlays) {
    if (entry.trickIndex !== snapshot.table.trickIndex) {
      continue;
    }
    const seat = seatMap.get(entry.playerId) ?? "self";
    plays[seat] = {
      id: entry.id,
      kind: entry.comboType === "pass" ? "pass" : "play",
      comboType: entry.comboType,
      cards: arrangePlayedCards(entry.cards.map(toUiCard), entry.comboType),
    };
  }
  return plays;
}

function mapScorePiles(snapshot: RoomSnapshot, seatMap: Map<string, Seat>): MatchTableViewState["scorePiles"] {
  const piles: MatchTableViewState["scorePiles"] = {};
  for (const entry of snapshot.scorePiles ?? []) {
    const seat = seatMap.get(entry.playerId) ?? "self";
    piles[seat] = {
      score: entry.score,
      scoreCards: entry.scoreCards.map(toUiCard),
      recentScoreCards: entry.recentScoreCards.map(toUiCard),
    };
  }
  return piles;
}

function mapBidding(snapshot: RoomSnapshot, seatMap: Map<string, Seat>): MatchTableViewState["bidding"] {
  if (!snapshot.bidding) {
    return undefined;
  }

  return {
    currentBidSeat: snapshot.bidding.currentBidPlayerId ? (seatMap.get(snapshot.bidding.currentBidPlayerId) ?? "self") : undefined,
    highestBid: snapshot.bidding.highestBid,
    highestBidSeat: snapshot.bidding.highestBidPlayerId
      ? (seatMap.get(snapshot.bidding.highestBidPlayerId) ?? "self")
      : undefined,
    availableBids: snapshot.bidding.availableBids,
    history: snapshot.bidding.history.map((item) => ({
      seat: seatMap.get(item.playerId) ?? "self",
      bid: item.bid,
      actedAt: item.actedAt,
    })),
    deadlineAt: snapshot.bidding.deadlineAt,
  };
}

function mapMatch(
  snapshot: RoomSnapshot,
  seatMap: Map<string, Seat>,
  players: TablePlayer[]
): MatchTableViewState["match"] {
  if (!snapshot.match) {
    return undefined;
  }

  const playerById = new Map(players.map((player) => [player.id, player]));
  return {
    currentRound: snapshot.match.currentRound,
    maxRounds: snapshot.match.maxRounds,
    targetRoundWins: snapshot.match.targetRoundWins,
    isMatchPoint: snapshot.match.isMatchPoint,
    players: snapshot.match.players
      .map((player) => {
        const seat = seatMap.get(player.playerId);
        if (!seat) {
          return null;
        }
        return {
          seat,
          name: playerById.get(normalizeTurnPlayerId(player.playerId, selfIdFromSeatMap(seatMap)))?.name ?? player.nickname,
          totalScore: player.totalScore,
          roundWins: player.roundWins,
          landlordWins: player.landlordWins,
        };
      })
      .filter(Boolean) as NonNullable<MatchTableViewState["match"]>["players"],
  };
}

function mapSettlement(
  snapshot: RoomSnapshot,
  seatMap: Map<string, Seat>,
  players: TablePlayer[]
): { settlement: MatchTableViewState["settlement"] } {
  if (!snapshot.settlement) {
    return { settlement: undefined };
  }

  const playerById = new Map<string, TablePlayer>();
  for (const player of players) {
    playerById.set(player.id, player);
  }

  const winnerSeat = snapshot.settlement.winnerPlayerId ? seatMap.get(snapshot.settlement.winnerPlayerId) : undefined;
  const mappedPlayers = snapshot.settlement.players
    .map((p) => {
      const seat = seatMap.get(p.playerId);
      if (!seat) {
        return null;
      }
      const viewPlayer = playerById.get(normalizeTurnPlayerId(p.playerId, selfIdFromSeatMap(seatMap)));
      return {
        seat,
        name: viewPlayer?.name ?? p.nickname,
        score: p.score,
        handCount: p.handCount,
        capturedScoreCards: p.capturedScoreCards.map(toUiCard),
      };
    })
    .filter(Boolean) as NonNullable<MatchTableViewState["settlement"]>["players"];

  const priority: Record<Seat, number> = { left: 0, right: 1, self: 2 };
  mappedPlayers.sort((a, b) => priority[a.seat] - priority[b.seat]);

  return {
    settlement: {
      winnerSeat,
      players: mappedPlayers,
      canReplay: snapshot.settlement.canReplay,
    },
  };
}

function selfIdFromSeatMap(seatMap: Map<string, Seat>): string {
  for (const [id, seat] of seatMap.entries()) {
    if (seat === "self") {
      return id;
    }
  }
  return "";
}

function isSettlementPhase(phase: MatchTableViewState["phase"]): boolean {
  return phase === "round_settlement" || phase === "match_settlement";
}

function resolveSettlementSpeech(
  snapshot: RoomSnapshot,
  seatMap: Map<string, Seat>,
  _players: TablePlayer[]
): string {
  const isMatchSettlement = snapshot.phase === "match_settlement";
  const winnerId = snapshot.settlement?.winnerPlayerId;
  if (!winnerId) {
    return isMatchSettlement ? "本局结算" : "本局结算";
  }
  const winnerSeat = seatMap.get(winnerId);
  if (winnerSeat === "self") {
    return "你赢了";
  }
  return "你输了";
}

function deriveStatusText(
  snapshot: RoomSnapshot,
  selfPlayerId: string,
  seatMap: Map<string, Seat>,
  players: TablePlayer[]
): string {
  if (snapshot.phase === "waiting") {
    return "等待其他玩家入座...";
  }
  if (snapshot.phase === "dealing") {
    return "正在发牌，准备开局。";
  }
  if (snapshot.phase === "bidding") {
    const bidderId = snapshot.bidding?.currentBidPlayerId;
    if (!bidderId) {
      return "叫分阶段准备中。";
    }
    if (bidderId === selfPlayerId) {
      return "轮到你叫分/抢庄。";
    }
    const seat = seatMap.get(bidderId);
    const mapped = players.find((player) => player.seat === seat);
    return `等待 ${mapped?.name ?? "对手"} 叫分。`;
  }
  if (snapshot.phase === "round_settlement") {
    return "本局结束。";
  }
  if (snapshot.phase === "match_settlement") {
    return "整场结算。";
  }

  const turn = snapshot.table.currentTurnPlayerId;
  if (!turn) {
    return "等待下一次出牌。";
  }
  if (turn === selfPlayerId) {
    return "轮到你出牌。";
  }

  const seat = seatMap.get(turn);
  const mapped = players.find((p) => p.seat === seat);
  return `等待 ${mapped?.name ?? "对手"} 出牌。`;
}

function describeReason(reason: IngestReason, snapshot: RoomSnapshot): string | null {
  if (reason === "bid_landlord") {
    const highestBid = snapshot.bidding?.highestBid ?? 0;
    return highestBid > 0 ? `本轮最高叫分：${highestBid} 分。` : "叫分轮有人选择不叫。";
  }
  if (reason === "play_cards") {
    return "有人出牌。";
  }
  if (reason === "pass_turn") {
    return "有人选择不出。";
  }
  if (reason === "request_replay") {
    return "新一局已开始发牌。";
  }
  if (reason === "reconnect_restore") {
    return null;
  }
  if (reason === "server_push") {
    return null;
  }
  if (reason === "play_cards_ack" || reason === "pass_turn_ack") {
    return null;
  }
  if (reason === "request_replay_ack") {
    return "再来一局：等待首轮叫分。";
  }
  return null;
}

function defaultStageTip(snapshot: RoomSnapshot): string {
  if (snapshot.phase === "waiting") {
    return "等待玩家入座，牌桌就绪后自动开局。";
  }
  if (snapshot.phase === "dealing") {
    return "发牌中，准备进入叫分阶段。";
  }
  if (snapshot.phase === "bidding") {
    return "叫分阶段：先看分值，再定本局节奏。";
  }
  if (snapshot.phase === "playing") {
    return "观察场上牌势，抓住牌权节奏。";
  }
  if (snapshot.phase === "round_settlement") {
    return "本局已结算，准备下一局。";
  }
  return "整场结算已完成。";
}

function toHintGroups(candidates: HintCandidate[]) {
  return candidates.map((candidate, index) => ({
    label: candidate.reason ?? `候选方案 ${index + 1}`,
    cardIds: candidate.cards.map((card) => card.id),
  }));
}

function toUiCard(card: NetworkCard): GameCard {
  return {
    id: card.id,
    suit: card.suit,
    rank: card.rank === "RJ" ? "SJ" : card.rank,
  };
}

function toNetworkCard(card: GameCard): NetworkCard {
  return {
    id: card.id,
    suit: card.suit,
    rank: card.rank === "SJ" ? "RJ" : card.rank,
  };
}

function normalizeTurnPlayerId(playerId: string, selfPlayerId: string): string {
  return playerId === selfPlayerId ? "self" : playerId;
}

function arrangeUiHand(hand: GameCard[]): GameCard[] {
  const coreHand: CoreCard[] = hand.map((card) => ({
    id: card.id,
    suit: card.suit,
    rank: (card.rank === "SJ" ? "RJ" : card.rank) as CoreCard["rank"],
  }));

  const arranged: CoreCard[] = arrangeHandForDisplay(coreHand, THREE_PLAYER_LANDLORD_510K);
  return arranged.map((card) => ({
    id: card.id,
    suit: card.suit,
    rank: (card.rank === "RJ" ? "SJ" : card.rank) as GameCard["rank"],
  }));
}

function arrangePlayedCards(cards: GameCard[], comboType: string): GameCard[] {
  if (comboType === "suited_510k" || comboType === "unsuited_510k") {
    return [...cards].sort((a, b) => rankValue(b.rank) - rankValue(a.rank));
  }
  if (comboType === "joker_bomb") {
    return [...cards].sort((a, b) => rankValue(b.rank) - rankValue(a.rank));
  }
  if (comboType === "pass") {
    return [];
  }
  return [...cards].sort((a, b) => rankValue(b.rank) - rankValue(a.rank));
}

function resolvePlaySfxId(action: MatchTableViewState["tablePlays"][Seat]): SfxId {
  if (!action || action.kind !== "play") {
    return "play";
  }

  switch (action.comboType) {
    case "joker_bomb":
      return "joker_bomb";
    case "bomb":
      return "bomb";
    case "suited_510k":
      return "suited_510k";
    case "unsuited_510k":
      return "unsuited_510k";
    case "straight":
      return "straight";
    case "consecutive_pairs":
      return "consecutive_pairs";
    case "triple_with_pair":
      return "triple_with_pair";
    case "triple_with_single":
      return "triple_with_single";
    case "airplane":
      return "airplane";
    case "airplane_with_singles":
      return "airplane_with_singles";
    case "airplane_with_pairs":
      return "airplane_with_pairs";
    case "four_with_two_singles":
      return "four_with_two_singles";
    case "four_with_two_pairs":
      return "four_with_two_pairs";
    default:
      return "play";
  }
}

function resolvePlaySpeechText(action: MatchTableViewState["tablePlays"][Seat]): string {
  if (!action || action.kind !== "play") {
    return "";
  }

  const cards = [...action.cards];
  switch (action.comboType) {
    case "joker_bomb":
      return "王炸";
    case "bomb": {
      const rank = cards[0]?.rank;
      return rank ? `${spokenRank(rank)}炸弹` : "炸弹";
    }
    case "suited_510k":
      return "同花510K";
    case "unsuited_510k":
      return "杂花510K";
    case "single": {
      const rank = cards[0]?.rank;
      return rank ? spokenRank(rank) : "";
    }
    case "pair": {
      const rank = cards[0]?.rank;
      return rank ? `对${spokenRank(rank)}` : "";
    }
    case "triple": {
      const rank = cards[0]?.rank;
      return rank ? `三个${spokenRank(rank)}` : "";
    }
    case "triple_with_pair": {
      const tripleRank = resolveCountRank(cards, 3);
      return tripleRank ? `三带对，三个${spokenRank(tripleRank)}` : "三带对";
    }
    case "triple_with_single": {
      const tripleRank = resolveCountRank(cards, 3);
      return tripleRank ? `三带一，三个${spokenRank(tripleRank)}` : "三带一";
    }
    case "consecutive_pairs": {
      const highest = resolveHighestRank(cards);
      return highest ? `连对到${spokenRank(highest)}` : "连对";
    }
    case "airplane":
      return "飞机";
    case "airplane_with_singles":
      return "飞机带单";
    case "airplane_with_pairs":
      return "飞机带对";
    case "four_with_two_singles":
      return "四带二";
    case "four_with_two_pairs":
      return "四带两对";
    case "straight": {
      const ascending = [...cards].sort((a, b) => rankValue(a.rank) - rankValue(b.rank));
      if (ascending.length <= 5) {
        return `顺子${ascending.map((card) => spokenRank(card.rank)).join("")}`;
      }
      const highest = ascending[ascending.length - 1]?.rank;
      return highest ? `顺子到${spokenRank(highest)}` : "顺子";
    }
    default:
      return "";
  }
}

function evaluateSelectionInsight(view: MatchTableViewState, selectedCards: GameCard[]): SelectionInsight {
  if (selectedCards.length === 0) {
    return {
      playable: false,
      comboType: null,
      comboLabel: "未选牌",
      detail: "点选手牌后，可在这里看到牌型与压制结果。",
      error: null,
    };
  }

  const leadAction = resolveLeadAction(view);
  const leadCombo = leadAction?.kind === "play" ? detectUiCombo(leadAction.cards) : null;
  const selectedCombo = detectUiCombo(selectedCards);
  const smartCombo = findSmartSelectionCombo(selectedCards, leadCombo);
  const effectiveCombo = resolveEffectiveSelectionCombo(selectedCombo, smartCombo, leadCombo);

  if (!effectiveCombo) {
    return {
      playable: false,
      comboType: null,
      comboLabel: "无效组合",
      detail: "当前选择还不是 510K 规则内的有效牌型。",
      error: "当前选择不是可出的有效牌型。",
    };
  }

  const effectiveCards = mapComboCardsToUiCards(selectedCards, effectiveCombo);
  const comboLabel = describeCombo(effectiveCombo, effectiveCards);
  const autoResolved =
    !selectedCombo ||
    selectedCombo.type !== effectiveCombo.type ||
    effectiveCards.length !== selectedCards.length;
  const resolvedDetail = autoResolved ? `已从当前所选牌中识别为 ${comboLabel}。` : `当前识别为 ${comboLabel}。`;

  if (view.phase !== "playing") {
    return {
      playable: false,
      comboType: effectiveCombo.type,
      comboLabel,
      detail: `${resolvedDetail} 当前不在出牌阶段，请等待下一局或结算完成。`,
      error: "当前不在出牌阶段。",
      resolvedCardIds: effectiveCards.map((card) => card.id),
    };
  }

  if (view.turnPlayerId !== "self") {
    return {
      playable: false,
      comboType: effectiveCombo.type,
      comboLabel,
      detail: `${resolvedDetail} 但还没轮到你出牌。`,
      error: "还没轮到你出牌。",
      resolvedCardIds: effectiveCards.map((card) => card.id),
    };
  }

  if (!leadCombo || !leadAction || view.leadPlayerId === "self" || view.leadPlayerId === "") {
    return {
      playable: true,
      comboType: effectiveCombo.type,
      comboLabel,
      detail: autoResolved ? `${resolvedDetail} 出牌时会自动收束为这手牌。` : "你是当前领牌位，可以直接打出这手牌。",
      error: null,
      resolvedCardIds: effectiveCards.map((card) => card.id),
    };
  }

  const canBeat = canBeatLeadCombo(effectiveCombo, leadCombo, THREE_PLAYER_LANDLORD_510K);
  if (!canBeat) {
    return {
      playable: false,
      comboType: effectiveCombo.type,
      comboLabel,
      detail: `${resolvedDetail} 但场上领牌是${describeCombo(leadCombo, leadAction.cards)}，当前压不过。`,
      error: `这手牌压不过 ${describeCombo(leadCombo, leadAction.cards)}。`,
      resolvedCardIds: effectiveCards.map((card) => card.id),
    };
  }

  return {
    playable: true,
    comboType: effectiveCombo.type,
    comboLabel,
    detail: autoResolved
      ? `${resolvedDetail} 将自动收束后压过场上的${describeCombo(leadCombo, leadAction.cards)}。`
      : `可压过场上的${describeCombo(leadCombo, leadAction.cards)}。`,
    error: null,
    resolvedCardIds: effectiveCards.map((card) => card.id),
  };
}

function resolveLeadAction(view: MatchTableViewState): TableSeatAction | undefined {
  const leadSeat = view.players.find((player) => player.id === view.leadPlayerId)?.seat;
  if (!leadSeat) {
    return undefined;
  }
  const action = view.tablePlays[leadSeat];
  if (!action || action.kind !== "play") {
    return undefined;
  }
  return action;
}

function detectUiCombo(cards: GameCard[]): CoreCombo | null {
  if (cards.length === 0) {
    return null;
  }
  return detectCombo(cards.map(toCoreCard), THREE_PLAYER_LANDLORD_510K);
}

function resolveEffectiveSelectionCombo(
  directCombo: CoreCombo | null,
  smartCombo: CoreCombo | null,
  leadCombo: CoreCombo | null
): CoreCombo | null {
  if (directCombo && (!leadCombo || canBeatLeadCombo(directCombo, leadCombo, THREE_PLAYER_LANDLORD_510K))) {
    return directCombo;
  }
  return smartCombo;
}

function mapComboCardsToUiCards(selectedCards: GameCard[], combo: CoreCombo): GameCard[] {
  const byId = new Map(selectedCards.map((card) => [card.id, card]));
  return combo.cards
    .map((card) => byId.get(card.id))
    .filter(Boolean)
    .sort((a, b) => rankValue(b!.rank) - rankValue(a!.rank)) as GameCard[];
}

function findSmartSelectionCombo(selectedCards: GameCard[], leadCombo: CoreCombo | null): CoreCombo | null {
  const coreCards = selectedCards.map(toCoreCard);
  const candidates = enumerateSelectionCandidates(coreCards)
    .filter((combo) => combo.cards.length < selectedCards.length)
    .filter((combo) => !leadCombo || canBeatLeadCombo(combo, leadCombo, THREE_PLAYER_LANDLORD_510K));

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => compareSmartComboCandidates(a, b, leadCombo));

  return candidates[0] ?? null;
}

function enumerateSelectionCandidates(cards: CoreCard[]): CoreCombo[] {
  const sorted = sortCardsByRank(cards);
  const byRank = groupCoreCardsByRank(sorted);
  const rawCandidates: CoreCard[][] = [];
  const seen = new Set<string>();
  const combos: CoreCombo[] = [];

  rawCandidates.push(...build510KSelectionCandidates(sorted, true));
  rawCandidates.push(...build510KSelectionCandidates(sorted, false));
  rawCandidates.push(...buildTripleWithPairSelectionCandidates(byRank));
  rawCandidates.push(...buildTripleWithSingleSelectionCandidates(byRank));
  rawCandidates.push(...buildConsecutivePairsSelectionCandidates(byRank));
  rawCandidates.push(...buildStraightSelectionCandidates(sorted));
  rawCandidates.push(...buildAirplaneSelectionCandidates(byRank));
  rawCandidates.push(...buildAirplaneWithSinglesSelectionCandidates(byRank));
  rawCandidates.push(...buildAirplaneWithPairsSelectionCandidates(byRank));
  rawCandidates.push(...buildFourWithTwoSinglesSelectionCandidates(byRank));
  rawCandidates.push(...buildFourWithTwoPairsSelectionCandidates(byRank));

  for (const card of sorted) {
    rawCandidates.push([card]);
  }

  for (const group of byRank.values()) {
    if (group.length >= 2) {
      rawCandidates.push(group.slice(0, 2));
    }
    if (group.length >= 3) {
      rawCandidates.push(group.slice(0, 3));
    }
    if (group.length >= 4) {
      rawCandidates.push(group.slice(0, 4));
    }
  }

  for (const raw of rawCandidates) {
    const combo = detectCombo(raw, THREE_PLAYER_LANDLORD_510K);
    if (!combo) {
      continue;
    }
    const key = combo.cards.map((card) => card.id).sort().join("|");
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    combos.push(combo);
  }

  return combos;
}

function toCoreCard(card: GameCard): CoreCard {
  return {
    id: card.id,
    suit: card.suit,
    rank: (card.rank === "SJ" ? "RJ" : card.rank) as CoreCard["rank"],
  };
}

function describeCombo(combo: Pick<CoreCombo, "type">, cards: GameCard[]): string {
  switch (combo.type) {
    case "single":
      return spokenRank(cards[0]?.rank ?? "3");
    case "pair":
      return `对子 ${spokenRank(cards[0]?.rank ?? "3")}`;
    case "triple":
      return `三张 ${spokenRank(cards[0]?.rank ?? "3")}`;
    case "triple_with_single":
      return "三带一";
    case "triple_with_pair":
      return "三带对";
    case "airplane":
      return "飞机";
    case "airplane_with_singles":
      return "飞机带单";
    case "airplane_with_pairs":
      return "飞机带对";
    case "four_with_two_singles":
      return "四带二";
    case "four_with_two_pairs":
      return "四带两对";
    case "straight":
      return `顺子 ${cards.map((card) => spokenRank(card.rank)).join("")}`;
    case "consecutive_pairs":
      return `连对 ${spokenRank(cards[cards.length - 1]?.rank ?? "3")}结尾`;
    case "bomb":
      return `${spokenRank(cards[0]?.rank ?? "3")}炸弹`;
    case "joker_bomb":
      return "王炸";
    case "suited_510k":
      return "同花 510K";
    case "unsuited_510k":
      return "杂 510K";
    default:
      return combo.type;
  }
}

function sameCardSequence(a: GameCard[], b: GameCard[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let index = 0; index < a.length; index += 1) {
    if (a[index].id !== b[index].id) {
      return false;
    }
  }
  return true;
}

function queueMockFlowTimer(bucket: number[], task: () => void, delayMs: number): void {
  const timer = window.setTimeout(task, delayMs);
  bucket.push(timer);
}

function clearMockFlowTimers(bucket: number[]): void {
  for (const timer of bucket) {
    window.clearTimeout(timer);
  }
  bucket.length = 0;
}

function resolveSeatLabel(seat: Seat): string {
  if (seat === "self") {
    return "你";
  }
  return seat === "left" ? "左家" : "右家";
}

function bidSpeechText(bid: number): string {
  if (bid <= 0) {
    return "不叫";
  }
  if (bid === 1) {
    return "叫一分";
  }
  if (bid === 2) {
    return "叫二分";
  }
  return "叫三分";
}

function spokenRank(rank: GameCard["rank"]): string {
  switch (rank) {
    case "3":
      return "三";
    case "4":
      return "四";
    case "5":
      return "五";
    case "6":
      return "六";
    case "7":
      return "七";
    case "8":
      return "八";
    case "9":
      return "九";
    case "10":
      return "十";
    case "J":
      return "钩";
    case "Q":
      return "圈";
    case "K":
      return "老K";
    case "A":
      return "尖";
    case "2":
      return "二";
    case "SJ":
      return "小王";
    case "BJ":
      return "大王";
    default:
      return rank;
  }
}

function resolveHighestRank(cards: GameCard[]): GameCard["rank"] | null {
  if (cards.length === 0) {
    return null;
  }

  let top = cards[0];
  for (let index = 1; index < cards.length; index += 1) {
    if (rankValue(cards[index].rank) > rankValue(top.rank)) {
      top = cards[index];
    }
  }
  return top.rank;
}

function resolveCountRank(cards: GameCard[], count: number): GameCard["rank"] | null {
  const counts = new Map<GameCard["rank"], number>();
  for (const card of cards) {
    counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
  }

  for (const [rank, rankCount] of counts.entries()) {
    if (rankCount === count) {
      return rank;
    }
  }
  return null;
}

function rankValue(rank: GameCard["rank"]): number {
  if (rank === "SJ") {
    return 16;
  }
  if (rank === "BJ") {
    return 17;
  }
  if (rank === "2") {
    return 15;
  }
  if (rank === "A") {
    return 14;
  }
  if (rank === "K") {
    return 13;
  }
  if (rank === "Q") {
    return 12;
  }
  if (rank === "J") {
    return 11;
  }
  if (rank === "10") {
    return 10;
  }
  return Number(rank);
}

function resolveDisplayName(nickname: string, isSelf: boolean): string {
  if (isSelf) {
    return "你";
  }
  if (nickname === "PandaBot") {
    return "熊猫女孩";
  }
  if (nickname === "TigerBot") {
    return "老虎人";
  }
  if (nickname === "DragonBot") {
    return "龙男子";
  }
  return nickname;
}

function smartComboPriority(type: CoreCombo["type"]): number {
  switch (type) {
    case "joker_bomb":
      return 120;
    case "bomb":
      return 110;
    case "suited_510k":
      return 100;
    case "unsuited_510k":
      return 92;
    case "airplane_with_pairs":
      return 84;
    case "airplane_with_singles":
      return 82;
    case "airplane":
      return 80;
    case "four_with_two_pairs":
      return 76;
    case "four_with_two_singles":
      return 74;
    case "straight":
      return 66;
    case "consecutive_pairs":
      return 64;
    case "triple_with_pair":
      return 56;
    case "triple_with_single":
      return 54;
    case "triple":
      return 48;
    case "pair":
      return 32;
    case "single":
      return 16;
    default:
      return 0;
  }
}

function compareSmartComboCandidates(a: CoreCombo, b: CoreCombo, leadCombo: CoreCombo | null): number {
  if (leadCombo) {
    const laneDelta = smartLeadLane(a, leadCombo) - smartLeadLane(b, leadCombo);
    if (laneDelta !== 0) {
      return laneDelta;
    }

    const economyDelta = compareEconomyStrength(a, b);
    if (economyDelta !== 0) {
      return economyDelta;
    }

    const wasteDelta = resourceWastePenalty(a) - resourceWastePenalty(b);
    if (wasteDelta !== 0) {
      return wasteDelta;
    }

    if (a.cards.length !== b.cards.length) {
      return a.cards.length - b.cards.length;
    }

    if (a.mainRankValue !== b.mainRankValue) {
      return a.mainRankValue - b.mainRankValue;
    }
  } else {
    if (a.cards.length !== b.cards.length) {
      return b.cards.length - a.cards.length;
    }
    const priorityDelta = smartComboPriority(b.type) - smartComboPriority(a.type);
    if (priorityDelta !== 0) {
      return priorityDelta;
    }
    if (a.mainRankValue !== b.mainRankValue) {
      return b.mainRankValue - a.mainRankValue;
    }
  }

  return a.cards.map((card) => card.id).join("|").localeCompare(b.cards.map((card) => card.id).join("|"));
}

function smartLeadLane(combo: CoreCombo, leadCombo: CoreCombo): number {
  if (combo.type === leadCombo.type) {
    return 0;
  }
  if (!isResourceCombo(combo.type)) {
    return 1;
  }
  return 2;
}

function compareEconomyStrength(a: CoreCombo, b: CoreCombo): number {
  const compare = compareComboStrength(a, b);
  if (compare !== null && compare !== 0) {
    return compare;
  }
  return 0;
}

function compareComboStrength(a: CoreCombo, b: CoreCombo): number | null {
  if (a.type === b.type) {
    if (a.length !== b.length && (a.type === "straight" || a.type === "consecutive_pairs" || a.type === "airplane" || a.type === "airplane_with_singles" || a.type === "airplane_with_pairs")) {
      return a.length - b.length;
    }
    if (a.mainRankValue !== b.mainRankValue) {
      return a.mainRankValue - b.mainRankValue;
    }
    return 0;
  }

  const strength = resourceTier(a.type) - resourceTier(b.type);
  if (strength !== 0) {
    return strength;
  }
  return null;
}

function resourceTier(type: CoreCombo["type"]): number {
  if (type === "unsuited_510k") return 1;
  if (type === "suited_510k") return 2;
  if (type === "bomb") return 3;
  if (type === "joker_bomb") return 4;
  return 0;
}

function resourceWastePenalty(combo: CoreCombo): number {
  if (combo.type === "joker_bomb") return 40;
  if (combo.type === "bomb") return 28;
  if (combo.type === "suited_510k") return 20;
  if (combo.type === "unsuited_510k") return 16;
  return 0;
}

function isResourceCombo(type: CoreCombo["type"]): boolean {
  return type === "joker_bomb" || type === "bomb" || type === "suited_510k" || type === "unsuited_510k";
}

function groupCoreCardsByRank(cards: CoreCard[]): Map<CoreCard["rank"], CoreCard[]> {
  const map = new Map<CoreCard["rank"], CoreCard[]>();
  for (const card of cards) {
    const group = map.get(card.rank) ?? [];
    group.push(card);
    map.set(card.rank, group);
  }
  return map;
}

function buildTripleWithPairSelectionCandidates(byRank: Map<CoreCard["rank"], CoreCard[]>): CoreCard[][] {
  const triples = [...byRank.entries()].filter(([, cards]) => cards.length >= 3).map(([rank]) => rank);
  const pairs = [...byRank.entries()].filter(([, cards]) => cards.length >= 2).map(([rank]) => rank);
  const results: CoreCard[][] = [];

  for (const tripleRank of triples) {
    const tripleCards = (byRank.get(tripleRank) ?? []).slice(0, 3);
    for (const pairRank of pairs) {
      if (pairRank === tripleRank) {
        continue;
      }
      const pairCards = (byRank.get(pairRank) ?? []).slice(0, 2);
      if (tripleCards.length === 3 && pairCards.length === 2) {
        results.push(sortCardsByRank([...tripleCards, ...pairCards]));
      }
    }
  }

  return results;
}

function buildTripleWithSingleSelectionCandidates(byRank: Map<CoreCard["rank"], CoreCard[]>): CoreCard[][] {
  const triples = [...byRank.entries()].filter(([, cards]) => cards.length >= 3).map(([rank]) => rank);
  const singles = [...byRank.values()].flatMap((cards) => cards);
  const results: CoreCard[][] = [];

  for (const tripleRank of triples) {
    const tripleCards = (byRank.get(tripleRank) ?? []).slice(0, 3);
    for (const single of singles) {
      if (single.rank === tripleRank || tripleCards.length < 3) {
        continue;
      }
      results.push(sortCardsByRank([...tripleCards, single]));
    }
  }

  return results;
}

function buildConsecutivePairsSelectionCandidates(byRank: Map<CoreCard["rank"], CoreCard[]>): CoreCard[][] {
  const pairRanks = [...byRank.entries()]
    .filter(([rank, cards]) => cards.length >= 2 && rank !== "2" && rank !== "BJ" && rank !== "RJ")
    .map(([rank]) => rank)
    .sort((a, b) => getRankValue(a) - getRankValue(b));

  const results: CoreCard[][] = [];
  if (pairRanks.length < 3) {
    return results;
  }

  let start = 0;
  while (start < pairRanks.length) {
    let end = start + 1;
    while (end < pairRanks.length && getRankValue(pairRanks[end]) === getRankValue(pairRanks[end - 1]) + 1) {
      end += 1;
    }

    const run = pairRanks.slice(start, end);
    if (run.length >= 3) {
      for (let offset = 0; offset < run.length; offset += 1) {
        for (let len = 3; len <= run.length - offset; len += 1) {
          const cards: CoreCard[] = [];
          for (const rank of run.slice(offset, offset + len)) {
            cards.push(...(byRank.get(rank) ?? []).slice(0, 2));
          }
          if (cards.length === len * 2) {
            results.push(sortCardsByRank(cards));
          }
        }
      }
    }

    start = end;
  }

  return results;
}

function buildStraightSelectionCandidates(cards: CoreCard[]): CoreCard[][] {
  const valid = cards.filter((card) => card.rank !== "2" && card.rank !== "BJ" && card.rank !== "RJ");
  const bestByRank = new Map<CoreCard["rank"], CoreCard>();
  for (const card of valid) {
    if (!bestByRank.has(card.rank)) {
      bestByRank.set(card.rank, card);
    }
  }
  const unique = [...bestByRank.values()].sort((a, b) => getRankValue(a.rank) - getRankValue(b.rank));
  const results: CoreCard[][] = [];

  for (let start = 0; start < unique.length; start += 1) {
    const sequence: CoreCard[] = [unique[start]];
    for (let index = start + 1; index < unique.length; index += 1) {
      const previous = unique[index - 1];
      const current = unique[index];
      if (getRankValue(current.rank) === getRankValue(previous.rank) + 1) {
        sequence.push(current);
        if (sequence.length >= 5) {
          results.push([...sequence]);
        }
      } else if (getRankValue(current.rank) > getRankValue(previous.rank) + 1) {
        break;
      }
    }
  }

  return results;
}

function buildAirplaneSelectionCandidates(byRank: Map<CoreCard["rank"], CoreCard[]>): CoreCard[][] {
  const tripleRanks = [...byRank.entries()]
    .filter(([rank, cards]) => cards.length >= 3 && rank !== "2" && rank !== "BJ" && rank !== "RJ")
    .map(([rank]) => rank)
    .sort((a, b) => getRankValue(a) - getRankValue(b));

  const results: CoreCard[][] = [];
  for (let start = 0; start < tripleRanks.length; start += 1) {
    let end = start + 1;
    while (end < tripleRanks.length && getRankValue(tripleRanks[end]) === getRankValue(tripleRanks[end - 1]) + 1) {
      end += 1;
    }

    const run = tripleRanks.slice(start, end);
    if (run.length >= 2) {
      for (let offset = 0; offset < run.length; offset += 1) {
        for (let len = 2; len <= run.length - offset; len += 1) {
          const comboCards: CoreCard[] = [];
          for (const rank of run.slice(offset, offset + len)) {
            comboCards.push(...(byRank.get(rank) ?? []).slice(0, 3));
          }
          if (comboCards.length === len * 3) {
            results.push(sortCardsByRank(comboCards));
          }
        }
      }
    }

    start = end - 1;
  }

  return results;
}

function buildAirplaneWithSinglesSelectionCandidates(byRank: Map<CoreCard["rank"], CoreCard[]>): CoreCard[][] {
  const airplanes = buildAirplaneSelectionCandidates(byRank);
  const allCards = [...byRank.values()].flatMap((cards) => cards);
  const results: CoreCard[][] = [];

  for (const airplane of airplanes) {
    const usedIds = new Set(airplane.map((card) => card.id));
    const sequenceLength = airplane.length / 3;
    const remaining = allCards.filter((card) => !usedIds.has(card.id));
    if (remaining.length < sequenceLength) {
      continue;
    }
    for (const attachment of combineCoreCards(remaining, sequenceLength)) {
      results.push(sortCardsByRank([...airplane, ...attachment]));
    }
  }

  return results;
}

function buildAirplaneWithPairsSelectionCandidates(byRank: Map<CoreCard["rank"], CoreCard[]>): CoreCard[][] {
  const airplanes = buildAirplaneSelectionCandidates(byRank);
  const results: CoreCard[][] = [];

  for (const airplane of airplanes) {
    const usedRanks = new Set(airplane.map((card) => card.rank));
    const sequenceLength = airplane.length / 3;
    const pairGroups = [...byRank.entries()]
      .filter(([rank, cards]) => !usedRanks.has(rank) && cards.length >= 2)
      .sort(([rankA], [rankB]) => getRankValue(rankA) - getRankValue(rankB))
      .map(([, cards]) => cards.slice(0, 2));

    if (pairGroups.length < sequenceLength) {
      continue;
    }

    for (const attachment of combineCoreSelections(pairGroups, sequenceLength)) {
      results.push(sortCardsByRank([...airplane, ...attachment.flatMap((group) => group)]));
    }
  }

  return results;
}

function buildFourWithTwoSinglesSelectionCandidates(byRank: Map<CoreCard["rank"], CoreCard[]>): CoreCard[][] {
  const fourRanks = [...byRank.entries()].filter(([, cards]) => cards.length >= 4).map(([rank]) => rank);
  const allCards = [...byRank.values()].flatMap((cards) => cards);
  const results: CoreCard[][] = [];

  for (const fourRank of fourRanks) {
    const fourCards = (byRank.get(fourRank) ?? []).slice(0, 4);
    const remaining = allCards.filter((card) => card.rank !== fourRank);
    if (remaining.length < 2) {
      continue;
    }
    for (const attachment of combineCoreCards(remaining, 2)) {
      results.push(sortCardsByRank([...fourCards, ...attachment]));
    }
  }

  return results;
}

function buildFourWithTwoPairsSelectionCandidates(byRank: Map<CoreCard["rank"], CoreCard[]>): CoreCard[][] {
  const fourRanks = [...byRank.entries()].filter(([, cards]) => cards.length >= 4).map(([rank]) => rank);
  const results: CoreCard[][] = [];

  for (const fourRank of fourRanks) {
    const fourCards = (byRank.get(fourRank) ?? []).slice(0, 4);
    const pairGroups = [...byRank.entries()]
      .filter(([rank, cards]) => rank !== fourRank && cards.length >= 2)
      .sort(([rankA], [rankB]) => getRankValue(rankA) - getRankValue(rankB))
      .map(([, cards]) => cards.slice(0, 2));

    if (pairGroups.length < 2) {
      continue;
    }

    for (const attachment of combineCoreSelections(pairGroups, 2)) {
      results.push(sortCardsByRank([...fourCards, ...attachment.flatMap((group) => group)]));
    }
  }

  return results;
}

function combineCoreSelections<T>(items: T[], count: number): T[][] {
  const results: T[][] = [];
  const current: T[] = [];

  const dfs = (start: number) => {
    if (current.length === count) {
      results.push([...current]);
      return;
    }
    for (let index = start; index < items.length; index += 1) {
      current.push(items[index]);
      dfs(index + 1);
      current.pop();
    }
  };

  dfs(0);
  return results;
}

function combineCoreCards(cards: CoreCard[], count: number): CoreCard[][] {
  return combineCoreSelections(cards, count);
}

function build510KSelectionCandidates(cards: CoreCard[], sameSuitOnly: boolean): CoreCard[][] {
  const fives = cards.filter((card) => card.rank === "5" && card.suit !== "joker");
  const tens = cards.filter((card) => card.rank === "10" && card.suit !== "joker");
  const kings = cards.filter((card) => card.rank === "K" && card.suit !== "joker");
  const results: CoreCard[][] = [];

  for (const five of fives) {
    for (const ten of tens) {
      for (const king of kings) {
        const sameSuit = five.suit === ten.suit && ten.suit === king.suit;
        if (sameSuitOnly && !sameSuit) {
          continue;
        }
        if (!sameSuitOnly && sameSuit) {
          continue;
        }
        results.push(sortCardsByRank([five, ten, king]));
      }
    }
  }

  return results;
}

function inferComboType(cards: GameCard[]): string {
  return detectUiCombo(cards)?.type ?? "normal";
}
