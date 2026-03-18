import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { CardFanSlot } from "../app/CardSlots";
import { PlayFlyIn } from "../components/animations/PlayFlyIn";
import { ScoreHighlight } from "../components/animations/ScoreHighlight";
import { CardFace, type GameCard } from "../components/cards";
import type {
  CounterRank,
  MatchTableViewState,
  Seat,
  TableSeatAction,
  TablePlayer,
} from "../state/mockMatchState";
import { useMatchStore } from "../state/useMatchStore";

type TableFx = NonNullable<MatchTableViewState["fx"]>;

const CARD_COUNTER_ORDER: CounterRank[] = [
  "BJ",
  "SJ",
  "2",
  "A",
  "K",
  "Q",
  "J",
  "10",
  "9",
  "8",
  "7",
  "6",
  "5",
  "4",
  "3",
];

const HOTKEY_HINTS = [
  { key: "R", text: "理牌" },
  { key: "H", text: "提示" },
  { key: "M", text: "静音" },
  { key: "V", text: "语音" },
  { key: "Space", text: "出牌" },
  { key: "Shift", text: "不出" },
];

const QUICK_VOICES: Array<{ key: string; text: string }> = [
  { key: "hurry", text: "出快点" },
  { key: "thanks", text: "承让了" },
  { key: "easy", text: "稳着打" },
  { key: "haha", text: "这把稳" },
  { key: "nice", text: "这一手漂亮" },
  { key: "no", text: "别想压我" },
];

export function MatchTablePage() {
  const store = useMatchStore();
  const selfPlayer = store.view.players.find((player) => player.seat === "self");
  const leftPlayer = store.view.players.find((player) => player.seat === "left");
  const rightPlayer = store.view.players.find((player) => player.seat === "right");

  const leftPile = store.view.scorePiles.left;
  const rightPile = store.view.scorePiles.right;
  const selfPile = store.view.scorePiles.self;

  const fx = store.view.fx;
  const [shakeActive, setShakeActive] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [roomLinkCopied, setRoomLinkCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [dealFxKey, setDealFxKey] = useState<string | null>(null);
  const [bidFxKey, setBidFxKey] = useState<string | null>(null);
  const [landlordReveal, setLandlordReveal] = useState<{ key: string; seat: Seat } | null>(null);
  const landlordRevealRef = useRef("");
  const selfCollectScore = fx?.kind === "collect" && fx.seat === "self" ? (fx.scoreDelta ?? 0) : 0;

  useEffect(() => {
    if (!fx || fx.kind !== "play") {
      return;
    }
    if (fx.comboType !== "bomb" && fx.comboType !== "joker_bomb") {
      return;
    }
    setShakeActive(true);
    const timer = window.setTimeout(() => setShakeActive(false), 420);
    return () => window.clearTimeout(timer);
  }, [fx?.key]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (roomLinkCopied === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setRoomLinkCopied("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [roomLinkCopied]);

  useEffect(() => {
    if ((store.view.phase === "bidding" || store.view.phase === "playing") && store.view.match?.currentRound) {
      setDealFxKey(`deal-${store.view.match.currentRound}-${store.view.phase}`);
    }
  }, [store.view.match?.currentRound, store.view.phase]);

  useEffect(() => {
    const history = store.view.bidding?.history;
    const latestBid = history && history.length > 0 ? history[history.length - 1] : undefined;
    if (!latestBid) {
      return;
    }
    setBidFxKey(`bid-${latestBid.seat}-${latestBid.actedAt}`);
  }, [store.view.bidding?.history.length]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase();
      const isTypingTarget =
        tagName === "input" ||
        tagName === "textarea" ||
        tagName === "select" ||
        target?.isContentEditable;
      if (isTypingTarget) {
        return;
      }

      if (event.code === "Escape" && voiceOpen) {
        event.preventDefault();
        setVoiceOpen(false);
        return;
      }

      if (event.code === "KeyR") {
        event.preventDefault();
        store.onArrange();
        return;
      }
      if (event.code === "KeyH") {
        event.preventDefault();
        void store.onHint();
        return;
      }
      if (event.code === "KeyM") {
        event.preventDefault();
        store.toggleMuted();
        return;
      }
      if (event.code === "KeyV") {
        event.preventDefault();
        setVoiceOpen((value) => !value);
        return;
      }
      if (event.code === "ShiftLeft" || event.code === "ShiftRight") {
        if (store.canPass) {
          event.preventDefault();
          void store.onPass();
        }
        return;
      }
      if (event.code === "Space") {
        if (store.canPlay) {
          event.preventDefault();
          void store.onPlay();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    voiceOpen,
    store.canPass,
    store.canPlay,
    store.onArrange,
    store.onHint,
    store.onPass,
    store.onPlay,
    store.toggleMuted,
  ]);

  const burstFx = fx?.kind === "play" && isBurstCombo(fx.comboType);
  const announcerText = useMemo(() => {
    if (!fx) {
      return null;
    }
    if (fx.kind === "collect") {
      return "收分";
    }
    if (fx.kind !== "play") {
      return null;
    }
    return isBurstCombo(fx.comboType) ? comboAnnounceText(fx.comboType) : null;
  }, [fx]);

  const counterEntries = useMemo(
    () => CARD_COUNTER_ORDER.map((rank) => ({ rank, count: store.view.cardCounter[rank] ?? 0 })),
    [store.view.cardCounter]
  );
  const remainCards = useMemo(() => counterEntries.reduce((sum, item) => sum + item.count, 0), [counterEntries]);
  const selectedCount = store.selectedIds.size;

  const leadingPlayer = useMemo(() => {
    const [top] = [...store.view.players].sort((a, b) => b.roundScore - a.roundScore);
    return top;
  }, [store.view.players]);
  const turnName = resolvePlayerName(store.view.turnPlayerId, store.view.players);
  const leadName = resolvePlayerName(store.view.leadPlayerId, store.view.players);
  const activeHint = store.view.hintGroups[0]?.label ?? "当前没有可出的推荐牌型";
  const hintProgress =
    store.view.hintGroups.length > 0 ? `共 ${store.view.hintGroups.length} 条轮播提示` : "等待请求新的提示";
  const bidView = store.view.phase === "bidding" ? store.view.bidding : undefined;
  const deadlineAt = bidView?.deadlineAt ?? store.view.actionDeadlineAt;
  const timerActive = Boolean(deadlineAt);
  const countdownSeconds = deadlineAt ? Math.max(0, Math.ceil((deadlineAt - clockNow) / 1000)) : 0;
  const bidTurnName = bidView?.currentBidSeat ? resolveSeatPlayerName(bidView.currentBidSeat, store.view.players) : "待定";
  const highestBidName = bidView?.highestBidSeat ? resolveSeatPlayerName(bidView.highestBidSeat, store.view.players) : "暂无";
  const latestBid = bidView && bidView.history.length > 0 ? bidView.history[bidView.history.length - 1] : undefined;
  const latestBidText = latestBid
    ? `${resolveSeatPlayerName(latestBid.seat, store.view.players)}${latestBid.bid === 0 ? "不叫" : `叫 ${latestBid.bid} 分`}`
    : "准备叫分";

  const activeLandlordSeat = useMemo(
    () => store.view.players.find((player) => player.frameTone === "gold")?.seat,
    [store.view.players]
  );
  const bidTurnSeat = bidView?.currentBidSeat;
  const landlordSeat = bidView && bidView.highestBid > 0 ? bidView.highestBidSeat : activeLandlordSeat;
  const maxBidValue = bidView?.availableBids[bidView.availableBids.length - 1] ?? 0;
  const stageFocusSeat = bidView ? bidTurnSeat : landlordReveal?.seat;
  const waitingPlayersNeeded = Math.max(0, 3 - store.view.players.length);
  const rootClassName = [
    "wg-table-root",
    bidView ? "is-bidding-focus" : "",
    stageFocusSeat ? `is-focus-${stageFocusSeat}` : "",
    landlordReveal ? "is-landlord-reveal" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const handleCopyRoomLink = async () => {
    if (typeof window === "undefined") {
      return;
    }
    const roomId = store.view.roomId?.trim();
    if (!roomId) {
      setRoomLinkCopied("failed");
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("roomId", roomId);
    try {
      await window.navigator.clipboard.writeText(url.toString());
      setRoomLinkCopied("copied");
    } catch {
      setRoomLinkCopied("failed");
    }
  };

  useEffect(() => {
    if (store.view.phase !== "playing" || !activeLandlordSeat) {
      setLandlordReveal(null);
      return;
    }

    const revealId = `${store.view.match?.currentRound ?? 0}-${activeLandlordSeat}`;
    if (landlordRevealRef.current === revealId) {
      return;
    }

    landlordRevealRef.current = revealId;
    const key = `landlord-reveal-${revealId}-${Date.now()}`;
    setLandlordReveal({ key, seat: activeLandlordSeat });

    const timer = window.setTimeout(() => {
      setLandlordReveal((current) => (current?.key === key ? null : current));
    }, 2200);

    return () => window.clearTimeout(timer);
  }, [activeLandlordSeat, store.view.match?.currentRound, store.view.phase]);

  return (
    <main className={rootClassName}>
      <section className={`wg-table-surface${shakeActive ? " is-shaking" : ""}`}>
        <header className="wg-top-hud" aria-label="对局信息">
          <div className="wg-hud-main">
            <div className="wg-room-chip">
              <span className="wg-room-kicker">510K 普通场</span>
              <div className="wg-room-line">
                <strong className="wg-room-id">{store.view.roomId}</strong>
                <button type="button" className={`wg-room-copy${roomLinkCopied !== "idle" ? ` is-${roomLinkCopied}` : ""}`} onClick={() => void handleCopyRoomLink()}>
                  {roomLinkCopied === "copied" ? "已复制" : roomLinkCopied === "failed" ? "复制失败" : "邀请链接"}
                </button>
              </div>
              <small className="wg-room-meta">
                第 {store.view.trickNo} 墩 · {phaseLabel(store.view.phase)}
              </small>
            </div>

            <section className="wg-counter-strip" aria-label="记牌器">
              <div className="wg-counter-head">
                <strong>记牌条</strong>
                <span>剩余 {remainCards} 张</span>
              </div>
              <div className="wg-counter-list">
                {counterEntries.map((item) => (
                  <div
                    className={`wg-counter-cell ${counterCellFlavor(item.rank)}${item.count === 0 ? " is-empty" : ""}`}
                    key={item.rank}
                    title={`${item.rank} 还剩 ${item.count} 张`}
                  >
                    <span className="wg-counter-markline" aria-hidden="true">
                      <span className="wg-counter-rank">{item.rank}</span>
                      <span className="wg-counter-mark">{counterGlyph(item.rank)}</span>
                    </span>
                    <span className="wg-counter-count">{item.count}</span>
                  </div>
                ))}
              </div>
            </section>

            <div className="wg-hud-controls" aria-label="声音与语音控制">
              <button
                type="button"
                onClick={store.toggleMuted}
                className={`wg-ctrl-btn${store.audio.muted ? "" : " is-active"}`}
                aria-label={store.audio.muted ? "已静音" : "声音已开启"}
              >
                {store.audio.muted ? "静音 M" : "声音 M"}
              </button>
              <button
                type="button"
                onClick={() => setVoiceOpen((value) => !value)}
                className={`wg-ctrl-btn${voiceOpen ? " is-active" : ""}`}
                aria-label="快捷语音"
              >
                语音 V
              </button>
            </div>
          </div>

          <div className="wg-story-strip" aria-label="牌桌播报">
            <div className="wg-story-main">
              <span className="wg-story-kicker">{phaseLabel(store.view.phase)}</span>
              <strong>{store.view.statusText}</strong>
              <p>{store.dangerSummary}</p>
            </div>

            <div className="wg-battle-brief">
              <div className="wg-brief-card">
                <span className="wg-brief-label">轮到</span>
                <strong>{turnName}</strong>
              </div>
              <div className="wg-brief-card">
                <span className="wg-brief-label">领牌位</span>
                <strong>{leadName}</strong>
              </div>
              <div className="wg-brief-card">
                <span className="wg-brief-label">领先分</span>
                <strong>{leadingPlayer ? `${leadingPlayer.name} · ${leadingPlayer.roundScore}` : "--"}</strong>
              </div>
            </div>
          </div>

          <div className="wg-match-strip" aria-label="多局信息">
            <div className="wg-match-meta">
              <span className="wg-match-tag">
                第 {store.view.match?.currentRound ?? 1}/{store.view.match?.maxRounds ?? 3} 局
              </span>
              <strong>
                {store.view.match?.isMatchPoint ? "赛点局" : "多局积分中"}
              </strong>
            </div>
            <div className="wg-match-players">
              {(store.view.match?.players ?? []).map((player) => (
                <div className="wg-match-player" key={player.seat}>
                  <span>{player.name}</span>
                  <strong>{player.roundWins} 胜</strong>
                  <small>{player.totalScore} 分</small>
                </div>
              ))}
            </div>
            <div className={`wg-runtime-badge is-${store.mode}`}>
              <span className="wg-runtime-dot" />
              <strong>{store.mode === "live" ? "实时对局" : store.mode === "mock" ? "本地演示" : "连接中"}</strong>
              {store.mode === "mock" ? (
                <button type="button" className="wg-runtime-retry" onClick={store.onExit}>
                  刷新重连
                </button>
              ) : null}
            </div>
            <div className={`wg-round-timer${countdownSeconds <= 5 ? " is-hot" : ""}`}>
              <span>倒计时</span>
              <strong>{countdownSeconds}s</strong>
            </div>
          </div>
        </header>

        {voiceOpen ? (
          <section className="wg-voice-panel" role="dialog" aria-label="快捷语音面板">
            <div className="wg-voice-header">
              <strong>快捷语音</strong>
              <button type="button" onClick={() => setVoiceOpen(false)} className="wg-voice-close">
                关闭
              </button>
            </div>

            <div className="wg-voice-tags">
              {QUICK_VOICES.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => void store.sendQuickVoice(item.key, item.text)}
                  className="wg-voice-tag"
                >
                  {item.text}
                </button>
              ))}
            </div>

            <label className="wg-volume-line">
              <span>音量</span>
              <span>{Math.round(store.audio.volume * 100)}</span>
            </label>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(store.audio.volume * 100)}
              onChange={(event) => store.setVolume(Number(event.target.value) / 100)}
              className="wg-volume-slider"
              aria-label="音量"
            />
          </section>
        ) : null}

        <div
          className={`wg-table-stage${bidView ? " is-bid-focus" : ""}${stageFocusSeat ? ` is-focus-${stageFocusSeat}` : ""}${landlordReveal ? " is-landlord-confirm" : ""}`}
          aria-label="桌面区域"
        >
          <div className="wg-stage-cinematic" aria-hidden="true" />
          <div className="wg-stage-overlay-rail">
            <div className="wg-stage-room-mark">510K 普通场</div>
            <div className="wg-stage-tip">{store.view.scoreTip}</div>
            {bidView ? (
              <BidStageBanner
                key={bidFxKey ?? "bid-idle"}
                text={latestBidText}
                highestBid={bidView.highestBid}
                highestBidName={highestBidName}
                currentBidName={bidTurnName}
                isMatchPoint={Boolean(store.view.match?.isMatchPoint)}
              />
            ) : null}
            {fx?.kind === "collect" && (fx.scoreDelta ?? 0) > 0 ? (
              <ScoreHighlight
                key={`collect-banner-${fx.key}`}
                active
                value={fx.scoreDelta ?? 0}
                label={fx.seat === "self" ? "本家收分" : `${resolveSeatPlayerName(fx.seat, store.view.players)} 收分`}
                className="is-stage-banner"
              />
            ) : null}
            {landlordReveal ? (
              <LandlordRevealBanner
                key={landlordReveal.key}
                seat={landlordReveal.seat}
                playerName={resolveSeatPlayerName(landlordReveal.seat, store.view.players)}
              />
            ) : null}
          </div>
          {dealFxKey ? <DealBurst key={dealFxKey} /> : null}
          {store.view.phase === "waiting" ? (
            <WaitingStageBanner playersNeeded={waitingPlayersNeeded} roomId={store.view.roomId} players={store.view.players} />
          ) : null}

          <SeatPanel
            seat="left"
            player={leftPlayer}
            pile={leftPile}
            isTurn={store.view.turnPlayerId === leftPlayer?.id}
            fx={fx}
            voiceBubble={store.voiceBubbles.left}
            isBidPhase={Boolean(bidView)}
            isBidTurn={bidTurnSeat === "left"}
            isLandlord={landlordSeat === "left"}
            landlordRevealActive={landlordReveal?.seat === "left"}
            timerActive={timerActive}
            countdownSeconds={countdownSeconds}
          />
          <SeatPanel
            seat="right"
            player={rightPlayer}
            pile={rightPile}
            isTurn={store.view.turnPlayerId === rightPlayer?.id}
            fx={fx}
            voiceBubble={store.voiceBubbles.right}
            isBidPhase={Boolean(bidView)}
            isBidTurn={bidTurnSeat === "right"}
            isLandlord={landlordSeat === "right"}
            landlordRevealActive={landlordReveal?.seat === "right"}
            timerActive={timerActive}
            countdownSeconds={countdownSeconds}
          />

          <PlaySlot seat="left" action={store.view.tablePlays.left} fx={fx} />
          <PlaySlot seat="right" action={store.view.tablePlays.right} fx={fx} />
          <PlaySlot seat="self" action={store.view.tablePlays.self} fx={fx} />

          {announcerText ? (
            <ComboAnnouncer key={fx?.key} text={announcerText} variant={fx?.comboType ?? "normal"} />
          ) : null}
          {burstFx ? <ScreenFlash key={`flash-${fx.key}`} variant={fx.comboType} /> : null}
          {burstFx ? <ComboParticles key={`particles-${fx.key}`} variant={fx.comboType} /> : null}
        </div>
      </section>

      <footer className="wg-hand-tray">
        <div className="wg-self-bar">
          <div className="wg-self-profile">
            <div
              className={`wg-self-avatar${bidView ? " is-bid-phase" : ""}${bidTurnSeat === "self" ? " is-bid-turn" : ""}${landlordSeat === "self" ? " is-landlord" : ""}${landlordReveal?.seat === "self" ? " is-landlord-reveal" : ""}`}
            >
              <Avatar avatarKey={selfPlayer?.avatarKey} fallback={selfPlayer?.name?.slice(0, 1) ?? "你"} />
              {bidView ? <span className="wg-seat-bid-glow" aria-hidden="true" /> : null}
            </div>
            <div className="wg-self-meta">
              <span className="wg-self-name">{selfPlayer?.name ?? "你"}</span>
              <span className="wg-self-title">{resolveAvatarTagline(selfPlayer?.avatarKey, "self")}</span>
              <span className="wg-self-score">分 {selfPlayer?.roundScore ?? 0}</span>
              <span className="wg-self-count">剩 {selfPlayer?.handCount ?? store.view.handCards.length} 张</span>
              {selfPlayer?.isTrustee ? <span className="wg-self-trustee">托管中</span> : null}
            </div>
          </div>

          {landlordSeat === "self" ? (
            <span className={`wg-landlord-badge wg-landlord-badge-self${landlordReveal?.seat === "self" ? " is-landlord-reveal" : ""}`}>
              地主上桌
            </span>
          ) : null}

          <div className="wg-self-right">
            <div className="wg-self-scorepile" aria-label="我的得分牌">
              <ScorePileMini cards={selfPile?.scoreCards ?? []} recentCards={selfPile?.recentScoreCards ?? []} />
            </div>
            {selfCollectScore > 0 ? <MoneyBanner className="wg-self-money-banner" label="本家收分" value={selfCollectScore} /> : null}
            {selfCollectScore > 0 ? <div className="wg-self-score-pop">+{selfCollectScore}</div> : null}
            <div className="wg-self-actions">
              <button className="wg-mini-btn" type="button" onClick={store.onArrange}>
                理牌 <span>R</span>
              </button>
              <button className="wg-mini-btn is-ghost" type="button" onClick={() => void store.onHint()}>
                提示 <span>H</span>
              </button>
            </div>
          </div>
        </div>

        {store.voiceBubbles.self ? (
          <div className="wg-self-voice-bubble" key={store.voiceBubbles.self.key} aria-label="语音气泡">
            <strong>你：</strong>
            <span>{store.voiceBubbles.self.text}</span>
          </div>
        ) : null}

        <div className="wg-hand-cards">
          <CardFanSlot
            cards={store.view.handCards}
            selectedIds={new Set(store.selectionInsight.resolvedCardIds ?? [...store.selectedIds])}
            onToggle={store.toggleCard}
          />
        </div>

        <div className="wg-operation-zone">
          <section className="wg-quick-panel" aria-label="快捷提示">
            <h3>快捷提示</h3>
            <p>{activeHint}</p>
            <div className="wg-quick-subline">{hintProgress}</div>
            <div className="wg-touch-tip">触屏：按住手牌左右滑动，可连续选牌或取消选牌。</div>
            <div className="wg-hotkey-list">
              {HOTKEY_HINTS.map((item) => (
                <span className="wg-hotkey-chip" key={item.key}>
                  <kbd>{item.key}</kbd>
                  {item.text}
                </span>
              ))}
            </div>
          </section>

          <section className="wg-action-deck" aria-label="操作区">
            <div className="wg-action-head">
              <strong>本轮操作</strong>
              <span>
                {bidView
                  ? `轮到 ${bidTurnName} 叫分`
                  : `已选 ${selectedCount} 张${
                      store.selectionInsight.resolvedCardIds &&
                      store.selectionInsight.resolvedCardIds.length > 0 &&
                      store.selectionInsight.resolvedCardIds.length !== selectedCount
                        ? ` · 智能收束 ${store.selectionInsight.resolvedCardIds.length} 张`
                        : ""
                    } · ${store.canPlay ? "可出牌" : "等待出牌条件"}`}
              </span>
            </div>
            {bidView ? (
              <div className="wg-bid-panel">
                <div className="wg-bid-summary">
                  <strong>当前最高：{bidView.highestBid > 0 ? `${highestBidName} · ${bidView.highestBid} 分` : "暂无叫分"}</strong>
                  <p>按分值叫分，最高分玩家成为地主并先手。</p>
                </div>
                {landlordSeat ? (
                  <div className="wg-bid-landlord-line">
                    <span className="wg-landlord-badge">地主上桌</span>
                    <strong>{highestBidName}</strong>
                  </div>
                ) : null}
                <div className="wg-bid-history">
                  {bidView.history.length > 0 ? (
                    bidView.history.map((item) => (
                      <span className="wg-bid-chip" key={`${item.seat}-${item.actedAt}`}>
                        {resolveSeatPlayerName(item.seat, store.view.players)}：{item.bid === 0 ? "不叫" : `${item.bid} 分`}
                      </span>
                    ))
                  ) : (
                    <span className="wg-bid-chip is-waiting">等待首位玩家叫分</span>
                  )}
                </div>
                <div className="wg-bid-actions">
                  {bidView.availableBids.map((bid) => {
                    const isHighestBid = bid > 0 && bid === bidView.highestBid;
                    const isTopBid = bid > 0 && bid === maxBidValue;
                    return (
                      <button
                        key={bid}
                        className={`wg-action-btn ${bid === 0 ? "wg-action-pass" : "wg-action-play"}${bid > 0 ? " is-ready is-bid-chip" : ""}${isHighestBid ? " is-highest" : ""}${isTopBid ? " is-top" : ""}`}
                        type="button"
                        onClick={() => void store.onBid(bid)}
                        disabled={bidView.currentBidSeat !== "self"}
                        aria-pressed={isHighestBid}
                      >
                        {isTopBid ? (
                          <i className="wg-bid-btn-crest" aria-hidden="true">
                            庄
                          </i>
                        ) : null}
                        <span>{bid === 0 ? "不叫" : `${bid} 分`}</span>
                        <small>{bidView.currentBidSeat === "self" ? "轮到你" : "等待中"}</small>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <>
                <div className={`wg-selection-panel${store.selectionInsight.error ? " is-invalid" : store.canPlay ? " is-ready" : ""}`}>
                  <div className="wg-selection-head">
                    <strong>{store.selectionInsight.comboLabel}</strong>
                    <span>{store.selectionInsight.comboType ? `牌型：${comboAnnounceText(store.selectionInsight.comboType) ?? store.selectionInsight.comboType}` : "待识别"}</span>
                  </div>
                  <p>{store.selectionInsight.detail}</p>
                </div>
                <div className="wg-action-row">
                  <button className="wg-action-btn wg-action-pass" type="button" onClick={() => void store.onPass()} disabled={!store.canPass}>
                    <span>不出</span>
                    <small>Shift</small>
                  </button>
                  <button
                    className={`wg-action-btn wg-action-play${store.canPlay ? " is-ready" : ""}`}
                    type="button"
                    onClick={() => void store.onPlay()}
                    disabled={!store.canPlay}
                  >
                    <span>出牌</span>
                    <small>Space</small>
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </footer>

      {(store.view.phase === "round_settlement" || store.view.phase === "match_settlement") && store.view.settlement ? (
        <SettlementOverlay
          phase={store.view.phase}
          settlement={store.view.settlement}
          isMatchPoint={Boolean(store.view.match?.isMatchPoint)}
          onReplay={store.onReplay}
          onExit={store.onExit}
        />
      ) : null}
    </main>
  );
}

function SeatPanel({
  seat,
  player,
  pile,
  isTurn,
  fx,
  voiceBubble,
  isBidPhase,
  isBidTurn,
  isLandlord,
  landlordRevealActive = false,
  timerActive = false,
  countdownSeconds = 0,
}: {
  seat: Exclude<Seat, "self">;
  player?: TablePlayer;
  pile?: { score: number; scoreCards: GameCard[]; recentScoreCards: GameCard[] };
  isTurn: boolean;
  fx?: TableFx;
  voiceBubble?: { key: string; text: string };
  isBidPhase?: boolean;
  isBidTurn?: boolean;
  isLandlord?: boolean;
  landlordRevealActive?: boolean;
  timerActive?: boolean;
  countdownSeconds?: number;
}) {
  if (!player) {
    return <div className={`wg-seat wg-seat-${seat} is-empty`} aria-hidden="true" />;
  }

  const showTurnTimer = timerActive && (isBidPhase ? isBidTurn : isTurn);
  const showCollect = fx?.kind === "collect" && fx.seat === seat;
  const recent = showCollect ? pile?.recentScoreCards ?? [] : [];
  const scoreDelta = showCollect ? fx?.scoreDelta ?? 0 : 0;

  return (
    <aside
      className={`wg-seat wg-seat-${seat} is-${player.frameTone}${isTurn ? " is-turn" : ""}${isBidPhase ? " is-bid-phase" : ""}${isBidTurn ? " is-bid-turn" : ""}${isLandlord ? " is-landlord" : ""}${landlordRevealActive ? " is-landlord-reveal" : ""}`}
    >
      {showTurnTimer ? <SeatTimer seconds={countdownSeconds} hot={countdownSeconds <= 5} /> : null}
      <div className="wg-seat-avatar">
        <Avatar avatarKey={player.avatarKey} fallback={player.name.slice(0, 1) || "?"} />
        {isBidPhase ? <span className="wg-seat-bid-glow" aria-hidden="true" /> : null}
      </div>
      <div className="wg-seat-info">
        <div className="wg-seat-name">
          <span>{player.name}</span>
          <i className={`wg-seat-status is-${player.status}`} />
          {isLandlord ? <span className={`wg-landlord-badge${landlordRevealActive ? " is-landlord-reveal" : ""}`}>地主上桌</span> : null}
          {player.isTrustee ? <i className="wg-trustee">托管</i> : null}
        </div>
        <div className="wg-seat-sub">
          <span className="wg-seat-score">分 {player.roundScore}</span>
          <span className="wg-seat-count">剩 {player.handCount} 张</span>
          <span className="wg-seat-role">{resolveAvatarTagline(player.avatarKey, seat)}</span>
        </div>
      </div>
      <div className="wg-seat-scorepile" aria-label="得分牌堆">
        <ScorePileMini cards={pile?.scoreCards ?? []} recentCards={recent} />
      </div>
      {scoreDelta > 0 ? <MoneyBanner className={`wg-seat-money-banner is-${seat}`} label="收分" value={scoreDelta} /> : null}
      {scoreDelta > 0 ? <div className="wg-score-pop">+{scoreDelta}</div> : null}
      {voiceBubble ? (
        <div className="wg-seat-voice-bubble" key={voiceBubble.key} aria-label="语音气泡">
          {voiceBubble.text}
        </div>
      ) : null}
    </aside>
  );
}

function PlaySlot({ seat, action, fx }: { seat: Seat; action?: TableSeatAction; fx?: TableFx }) {
  const active = Boolean(action && fx && fx.key === action.id);
  const isPass = action?.kind === "pass";

  if (!action) {
    return <div className={`wg-play-slot wg-play-${seat}`} aria-hidden="true" />;
  }

  if (isPass) {
    return (
      <div className={`wg-play-slot wg-play-${seat}`}>
        <PassTag key={action.id} />
      </div>
    );
  }

  const burst = isBurstCombo(action.comboType);

  return (
    <div className={`wg-play-slot wg-play-${seat} ${burst ? `is-${action.comboType}` : ""}`.trim()}>
      <div className="wg-play-cards" aria-label="已出牌">
        {action.cards.map((card, index) => (
          <PlayFlyIn
            key={card.id}
            active={active}
            delayMs={index * 45}
            from={seat === "left" ? "left" : seat === "right" ? "right" : "bottom"}
            className={burst && active ? "is-burst" : ""}
          >
            <CardFace card={card} size="sm" emphasis={burst ? "winner" : "none"} />
          </PlayFlyIn>
        ))}
      </div>
    </div>
  );
}

function PassTag() {
  return <div className="wg-pass-tag">不出</div>;
}

function ScorePileMini({ cards, recentCards }: { cards: GameCard[]; recentCards: GameCard[] }) {
  const shown = cards.slice(-3);
  return (
    <div className="wg-score-pile">
      <div className="wg-score-stack">
        {shown.map((card, idx) => (
          <div className="wg-score-card" style={{ ["--i" as never]: idx }} key={card.id}>
            <CardFace card={card} size="sm" emphasis="score" />
          </div>
        ))}
      </div>
      {recentCards.length > 0 ? (
        <div className="wg-score-fly" key={recentCards.map((card) => card.id).join("|")} aria-hidden="true">
          {recentCards.slice(0, 3).map((card, idx) => (
            <div className="wg-score-fly-card" style={{ ["--i" as never]: idx }} key={card.id}>
              <CardFace card={card} size="sm" emphasis="score" />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SettlementOverlay({
  phase,
  settlement,
  isMatchPoint,
  onReplay,
  onExit,
}: {
  phase: MatchTableViewState["phase"];
  settlement: NonNullable<ReturnType<typeof useMatchStore>["view"]["settlement"]>;
  isMatchPoint: boolean;
  onReplay: () => void;
  onExit: () => void;
}) {
  const maxScore = settlement.players.reduce((top, player) => Math.max(top, player.score), Number.NEGATIVE_INFINITY);
  const minScore = settlement.players.reduce((bottom, player) => Math.min(bottom, player.score), Number.POSITIVE_INFINITY);
  const scoreRange = Math.max(1, maxScore - minScore);
  const winnerIsSelf = settlement.winnerSeat === "self";
  const winnerName =
    settlement.players.find((player) => player.seat === settlement.winnerSeat)?.name ?? (winnerIsSelf ? "你" : "对手");
  const heroTitle =
    phase === "match_settlement"
      ? winnerIsSelf
        ? "整场拿下"
        : `${winnerName} 收下全场`
      : winnerIsSelf
        ? "本局胜出"
        : `${winnerName} 本局领先`;
  const heroSubtitle =
    phase === "match_settlement"
      ? winnerIsSelf
        ? "多局积分已结算，你拿下了整场牌桌。"
        : "整场积分已经收束，下一把还能继续追。"
      : winnerIsSelf
        ? "这一局的分数和牌权都打出来了。"
        : "这局分差已经定住，看看下一局怎么翻。";

  return (
    <section className="wg-settlement" role="dialog" aria-label="本局结算">
      <div className={`wg-settlement-card${isMatchPoint ? " is-match-point" : ""}`}>
        <header className="wg-settlement-header">
          <span className="wg-settlement-kicker">{phase === "match_settlement" ? "终局播报" : "牌桌播报"}</span>
          {isMatchPoint ? <span className="wg-matchpoint-badge">赛点局</span> : null}
          <h2>{phase === "match_settlement" ? "整场结算" : "本局结算"}</h2>
          <p>{phase === "match_settlement" ? "多局积分已收束，查看本场最终战绩。" : "按得分牌结算，分高者胜。"}</p>
          <div className={`wg-settlement-hero${winnerIsSelf ? " is-self-win" : " is-rival-win"}`}>
            <strong>{heroTitle}</strong>
            <span>{heroSubtitle}</span>
          </div>
        </header>

        <div className="wg-settlement-rows">
          {settlement.players.map((player, index) => {
            const isWinner = settlement.winnerSeat && player.seat === settlement.winnerSeat;
            const scoreRatio = (player.score - minScore) / scoreRange;
            return (
              <div
                className={`wg-settlement-row${isWinner ? " is-winner" : ""}`}
                key={player.seat}
                style={
                  {
                    ["--settlement-ratio" as never]: scoreRatio.toFixed(3),
                    ["--settlement-index" as never]: index,
                  } as CSSProperties
                }
              >
                <div className="wg-settlement-name">
                  <strong>{player.name}</strong>
                  {isWinner ? <span className="wg-win-badge">胜</span> : null}
                </div>
                {isWinner ? <SettlementCoinBurst /> : null}
                <div className="wg-settlement-scoreline">
                  <span className="wg-settlement-score-chip">{player.score} 分</span>
                  <span className="wg-settlement-score-detail">剩 {player.handCount} 张</span>
                </div>
                <div className="wg-settlement-winbar" aria-hidden="true">
                  <span className="wg-settlement-winbar-track" />
                  <span className="wg-settlement-winbar-fill" />
                </div>
                <div className="wg-settlement-meta">
                  <span>分 {player.score}</span>
                  <span>剩 {player.handCount} 张</span>
                </div>
                <div className="wg-settlement-cards" aria-label="得分牌">
                  {player.capturedScoreCards.slice(-6).map((card) => (
                    <div className="wg-settlement-card-mini" key={card.id}>
                      <CardFace card={card} size="sm" emphasis="score" />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <footer className="wg-settlement-actions">
          <button className="wg-action-btn wg-action-play" type="button" onClick={onReplay} disabled={!settlement.canReplay}>
            再来一局
          </button>
          <button className="wg-action-btn wg-action-pass" type="button" onClick={onExit}>
            退出
          </button>
        </footer>
      </div>
    </section>
  );
}

function Avatar({ avatarKey, fallback }: { avatarKey?: string; fallback: string }) {
  const src = resolveAvatarSrc(avatarKey);
  return (
    <span className={`wg-avatar-shell${avatarKey ? ` is-${avatarKey}` : " is-fallback"}`}>
      {src ? <img className="wg-avatar-img" src={src} alt="" /> : <span className="wg-avatar-fallback">{fallback}</span>}
      <span className="wg-avatar-sigil" aria-hidden="true">
        {resolveAvatarSigil(avatarKey)}
      </span>
      <span className="wg-avatar-flare" aria-hidden="true" />
    </span>
  );
}

function resolveAvatarSrc(avatarKey?: string): string | null {
  if (!avatarKey) {
    return null;
  }
  if (avatarKey === "panda") {
    return new URL("../assets/avatars/panda-ace.svg", import.meta.url).toString();
  }
  if (avatarKey === "tiger") {
    return new URL("../assets/avatars/tiger-blaze.svg", import.meta.url).toString();
  }
  if (avatarKey === "hero") {
    return new URL("../assets/avatars/hero-lark.svg", import.meta.url).toString();
  }
  return null;
}

function resolveAvatarSigil(avatarKey?: string): string {
  if (avatarKey === "panda") return "♣";
  if (avatarKey === "tiger") return "♠";
  if (avatarKey === "hero") return "★";
  return "•";
}

function resolveAvatarTagline(avatarKey?: string, seat?: Seat): string {
  if (avatarKey === "panda") return "绒团军师";
  if (avatarKey === "tiger") return "烈纹突击";
  if (avatarKey === "hero") return seat === "self" ? "本家指挥" : "鹰羽主将";
  return seat === "self" ? "本家" : "来客";
}

function comboAnnounceText(comboType: string): string | null {
  if (comboType === "suited_510k") return "同花 510K";
  if (comboType === "unsuited_510k") return "杂 510K";
  if (comboType === "bomb") return "炸弹";
  if (comboType === "joker_bomb") return "王炸";
  return null;
}

function isBurstCombo(comboType: string): boolean {
  return comboType === "suited_510k" || comboType === "unsuited_510k" || comboType === "bomb" || comboType === "joker_bomb";
}

function ComboAnnouncer({ text, variant }: { text: string; variant: string }) {
  return (
    <div className={`wg-announcer ${variant ? `is-${variant}` : ""}`.trim()} aria-hidden="true">
      <span>{text}</span>
    </div>
  );
}

function ScreenFlash({ variant }: { variant: string }) {
  return <div className={`wg-screen-flash ${variant ? `is-${variant}` : ""}`.trim()} aria-hidden="true" />;
}

function ComboParticles({ variant }: { variant: string }) {
  const particles = useMemo(() => makeParticles(18), []);
  return (
    <div className={`wg-particles ${variant ? `is-${variant}` : ""}`.trim()} aria-hidden="true">
      {particles.map((particle) => (
        <span
          key={particle.id}
          className="wg-particle"
          style={
            {
              ["--dx" as never]: `${particle.dx}px`,
              ["--dy" as never]: `${particle.dy}px`,
              ["--r" as never]: `${particle.r}deg`,
              ["--d" as never]: `${particle.delay}ms`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

function SettlementCoinBurst() {
  const coins = useMemo(
    () =>
      Array.from({ length: 14 }, (_, index) => ({
        id: `coin-${index}`,
        dx: -66 + (index % 5) * 34,
        dy: -10 - Math.floor(index / 5) * 20,
        delay: index * 34,
      })),
    []
  );
  return (
    <div className="wg-settlement-coinburst" aria-hidden="true">
      {coins.map((coin) => (
        <span
          key={coin.id}
          className="wg-settlement-coin"
          style={
            {
              ["--coin-x" as never]: `${coin.dx}px`,
              ["--coin-y" as never]: `${coin.dy}px`,
              ["--coin-delay" as never]: `${coin.delay}ms`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

function DealBurst() {
  const cards = Array.from({ length: 12 }, (_, index) => ({
    id: `deal-${index}`,
    lane: index % 3,
    delay: Math.floor(index / 3) * 70 + (index % 3) * 20,
  }));

  return (
    <div className="wg-deal-burst" aria-hidden="true">
      {cards.map((card) => (
        <span
          key={card.id}
          className={`wg-deal-card is-lane-${card.lane}`}
          style={{ ["--delay" as never]: `${card.delay}ms` } as CSSProperties}
        />
      ))}
    </div>
  );
}

function BidStageBanner({
  text,
  highestBid,
  highestBidName,
  currentBidName,
  isMatchPoint,
}: {
  text: string;
  highestBid: number;
  highestBidName: string;
  currentBidName: string;
  isMatchPoint: boolean;
}) {
  return (
    <div className="wg-bid-stage" aria-hidden="true">
      <em className="wg-bid-stage-kicker">{isMatchPoint ? "赛点抢庄" : "开局叫分"}</em>
      <strong>{text}</strong>
      <small className="wg-bid-stage-turn is-live">轮到：{currentBidName}</small>
      <span>{highestBid > 0 ? `当前最高：${highestBidName} · ${highestBid} 分` : "当前还没人叫分"}</span>
      {highestBid > 0 ? <i className="wg-bid-stage-landlord">暂定地主：{highestBidName}</i> : null}
    </div>
  );
}

function LandlordRevealBanner({
  seat,
  playerName,
}: {
  seat: Seat;
  playerName: string;
}) {
  const actionText = seat === "self" ? "你率先出牌" : `${playerName} 率先出牌`;
  return (
    <div className={`wg-landlord-callout is-${seat}`} aria-hidden="true">
      <em>地主确认</em>
      <strong>{seat === "self" ? "你成为地主" : `${playerName} 地主上桌`}</strong>
      <span>{actionText}</span>
    </div>
  );
}

function MoneyBanner({
  label,
  value,
  className = "",
}: {
  label: string;
  value: number;
  className?: string;
}) {
  return (
    <div className={`wg-money-banner ${className}`.trim()} aria-hidden="true">
      <span className="wg-money-banner-coin">豆</span>
      <strong>+{value}</strong>
      <small>{label}</small>
    </div>
  );
}

function WaitingStageBanner({
  playersNeeded,
  roomId,
  players,
}: {
  playersNeeded: number;
  roomId: string;
  players: TablePlayer[];
}) {
  const waitingSlots = Math.max(0, 3 - players.length);
  return (
    <div className="wg-waiting-stage" aria-hidden="true">
      <em className="wg-waiting-stage-kicker">组局中</em>
      <strong>{playersNeeded > 0 ? `等待 ${playersNeeded} 位玩家加入` : "房间已满，准备开始"}</strong>
      <span>房间号：{roomId}</span>
      <div className="wg-waiting-stage-slots">
        {players.map((player) => (
          <span className="wg-waiting-stage-slot is-joined" key={player.id}>
            {player.name}
          </span>
        ))}
        {Array.from({ length: waitingSlots }, (_, index) => (
          <span className="wg-waiting-stage-slot" key={`waiting-${index}`}>
            等待加入
          </span>
        ))}
      </div>
    </div>
  );
}

function SeatTimer({ seconds, hot }: { seconds: number; hot: boolean }) {
  const maxSeconds = 15;
  const clamped = Math.min(maxSeconds, Math.max(0, seconds));
  const ratio = maxSeconds > 0 ? clamped / maxSeconds : 0;
  const deg = `${Math.round(ratio * 360)}deg`;

  return (
    <div
      className={`wg-seat-timer${hot ? " is-hot" : ""}`}
      style={{ ["--wg-timer-deg" as never]: deg } as CSSProperties}
      aria-hidden="true"
    >
      <span className="wg-seat-timer-value">{seconds}</span>
    </div>
  );
}

function makeParticles(count: number) {
  const result: Array<{ id: string; dx: number; dy: number; r: number; delay: number }> = [];
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2;
    const radius = 40 + Math.random() * 80;
    const dx = Math.cos(angle) * radius;
    const dy = Math.sin(angle) * radius * 0.7;
    result.push({
      id: `p-${index}`,
      dx,
      dy,
      r: -12 + Math.random() * 24,
      delay: Math.floor(Math.random() * 80),
    });
  }
  return result;
}

function phaseLabel(phase: MatchTableViewState["phase"]): string {
  if (phase === "waiting") return "等待中";
  if (phase === "dealing") return "发牌中";
  if (phase === "bidding") return "叫分中";
  if (phase === "playing") return "对局中";
  if (phase === "round_settlement") return "本局结算";
  return "整场结算";
}

function resolvePlayerName(playerId: string, players: TablePlayer[]): string {
  if (!playerId) return "未知";
  const found = players.find((player) => player.id === playerId);
  if (!found) {
    return playerId === "self" ? "你" : "对手";
  }
  return found.id === "self" ? "你" : found.name;
}

function resolveSeatPlayerName(seat: Seat, players: TablePlayer[]): string {
  const found = players.find((player) => player.seat === seat);
  if (!found) {
    return seat === "self" ? "你" : "对手";
  }
  return found.seat === "self" ? "你" : found.name;
}

function counterCellFlavor(rank: CounterRank): string {
  if (rank === "BJ" || rank === "SJ") {
    return "is-joker";
  }
  if (rank === "5" || rank === "10" || rank === "K") {
    return "is-score";
  }
  if (rank === "2" || rank === "A") {
    return "is-power";
  }
  return "is-plain";
}

function counterGlyph(rank: CounterRank): string {
  if (rank === "BJ") return "★";
  if (rank === "SJ") return "☆";
  if (rank === "5" || rank === "10" || rank === "K") return "♛";
  if (rank === "2" || rank === "A") return "♠";
  return "♣";
}
