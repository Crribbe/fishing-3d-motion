import './styles.css';
import { HarborScene } from './scene';
import { ICON, icon, type IconName } from './icons';
import { audio } from './audio';
import { PkSocket } from './pkSocket';
import {
  ControllerBridge,
  controllerUrlFromQuery,
  defaultControllerUrl,
  type ControllerEventMessage,
  type ControllerStatusMessage,
} from './controllerBridge';
import {
  SLOT_ENGLISH,
  SLOT_ICONS,
  SLOT_LABELS,
  type AnglerDirectory,
  type AnglerSummary,
  type AuthResult,
  type Catalog,
  type CaughtMessage,
  type Fish,
  type ItemDef,
  type ModalState,
  type Player,
  type Rarity,
  type RarityInfo,
  type Slot,
} from './types';

// ---------------------------------------------------------------------------
// Constants, formatting and tiny DOM helpers
// ---------------------------------------------------------------------------

const TOKEN_KEY = 'tideharbor.token';
/** Reference swing amplitude (CSS pixels of accumulated pointer displacement) for 100%. */
const FULL_SWING_REFERENCE_PX = 320;
/** Once the outward swing reaches the far point it recoils automatically (no looping). */
const SWING_RECOIL_DURATION_MS = 1600;
/** Releasing in the green top part of the gauge earns the longest casts. */
const SWING_SWEET_MIN = 0.9;
/** The view still follows the mouse while swinging, at a calmer sensitivity. */
const SWING_LOOK_SENSITIVITY_RATIO = 0.55;

/** Coarse pointer = phone/tablet: skip Pointer Lock and use the touch control scheme. */
const IS_TOUCH = typeof window !== 'undefined'
  && ((window.matchMedia?.('(pointer: coarse)').matches ?? false) || 'ontouchstart' in window);
/** Let the 3D landing fish play before the catch summary covers the scene. */
const CATCH_PRESENTATION_MS = 1250;
const AVATAR_COLORS = [
  '#ffcf83', '#80dfcc', '#ffb099', '#c6b1f4', '#9fd2ff', '#ffb8d2',
  '#cbdc8e', '#ffd76f', '#8ed6a6', '#ffa77a', '#95c7ff', '#e6a6ff',
];
const RARITY_FALLBACK: Record<Rarity, { label: string; color: string }> = {
  COMMON: { label: '普通', color: '#a9c2cd' },
  UNCOMMON: { label: '精良', color: '#51d2ad' },
  RARE: { label: '稀有', color: '#58a8ff' },
  EPIC: { label: '史诗', color: '#c085ff' },
  LEGENDARY: { label: '传说', color: '#ffc659' },
};
const RARITY_EN: Record<Rarity, string> = {
  COMMON: 'COMMON', UNCOMMON: 'UNCOMMON', RARE: 'RARE', EPIC: 'EPIC', LEGENDARY: 'LEGENDARY',
};
const LEVEL_TITLES = ['初来乍到', '码头新星', '浅湾舵手', '远投好手', '深海猎手', '潮汐名家', '传说渔夫'];

type AuthMode = 'login' | 'register';
type SocketStatus = 'connecting' | 'open' | 'reconnecting';
type Tone = 'info' | 'success' | 'warn' | 'error';
type FishingPhase = 'IDLE' | 'CASTING' | 'BITE' | 'FIGHTING';

interface Incoming {
  type: string;
  [key: string]: any;
}

interface LocalFight {
  fish: Fish;
  tension: number;
  progress: number;
  reeling: boolean;
}

interface GestureState {
  active: boolean;
  phase: 'outbound' | 'recoil';
  sumX: number;
  sumY: number;
  peakPx: number;
  power: number;
  recoilStartedAtMs: number;
}

interface LastCast {
  powerPermille: number;
  distanceMeters: number;
  rarityBonus: number;
}

interface AppState {
  token: string | null;
  player: Player | null;
  catalog: Catalog | null;
  anglers: AnglerDirectory | null;
  anglersLoaded: boolean;
  spotId: string | null;
  phase: FishingPhase;
  castEndsAtMs: number;
  biteDeadlineAtMs: number;
  readyAtMs: number;
  fighting: LocalFight | null;
  holding: boolean;
  pendingAction: 'CAST' | 'STRIKE' | null;
  gesture: GestureState | null;
  lastGesturePower: number;
  lastCast: LastCast | null;
  modal: ModalState;
  catchResult: CaughtMessage | null;
  authMode: AuthMode;
  authBusy: boolean;
  playTimeRunning: boolean;
  playTimeSyncPerf: number;
  clockOffsetMs: number;
  pointerLocked: boolean;
  /** Fallback input when the browser denies Pointer Lock (iframe/webview etc.). */
  compatMode: boolean;
  spotEngaged: boolean;
  cinematic: boolean;
  pk: PkClientState;
}

interface PkMemberRow {
  name: string;
  team: 'A' | 'B';
  bot: boolean;
  host?: boolean;
  connected?: boolean;
  catches?: number;
  value?: number;
}

interface PkRoomStateMessage {
  code: string;
  mode: string;
  players: number;
  phase: string;
  hostName: string | null;
  members: PkMemberRow[];
  canStart: boolean;
}

interface PkMatchMessage {
  matchId: number;
  code: string;
  mode: string;
  phase: string;
  startsAtMs: number;
  endsAtMs: number;
  myTeam: 'A' | 'B';
  rows: PkMemberRow[];
}

interface PkResultMessage {
  matchId: number;
  mode: string;
  code: string;
  winner: 'A' | 'B' | null;
  scoreA: number;
  scoreB: number;
  durationMs: number;
  rows: Array<PkMemberRow & { catches: number; value: number; connected?: boolean }>;
}

interface PkClientState {
  mode: 'SOLO_1V1' | 'DUO_2V2';
  room: PkRoomStateMessage | null;
  match: PkMatchMessage | null;
  scores: { a: number; b: number };
  result: PkResultMessage | null;
  pendingResult: boolean;
  history: Array<Record<string, unknown>>;
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing required element #${id}`);
  }
  return element as T;
}

const ESC_MAP: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ESC_MAP[character] ?? character);
}

const intFormatter = new Intl.NumberFormat('zh-CN');

function formatInt(value: number): string {
  return intFormatter.format(Math.max(0, Math.round(value)));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatWeightGrams(grams: number): string {
  if (grams >= 1000) {
    return `${(grams / 1000).toFixed(2)} kg`;
  }
  return `${Math.max(0, Math.round(grams))} g`;
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

function formatDurationText(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours} 小时 ${minutes} 分`;
  }
  if (minutes > 0) {
    return `${minutes} 分 ${seconds} 秒`;
  }
  return `${seconds} 秒`;
}

function hexToRgba(hex: string, alpha: number): string {
  const normalized = hex.replace('#', '');
  const full = normalized.length === 3
    ? normalized.split('').map((part) => part + part).join('')
    : normalized;
  const value = Number.parseInt(full, 16);
  if (!Number.isFinite(value) || full.length !== 6) {
    return `rgba(255, 203, 115, ${alpha})`;
  }
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

function hashName(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function avatarColor(name: string): string {
  return AVATAR_COLORS[hashName(name) % AVATAR_COLORS.length];
}

function firstCharacter(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '渔';
}

function anglerTitle(level: number): string {
  return LEVEL_TITLES[Math.min(LEVEL_TITLES.length - 1, Math.max(0, level - 1))];
}

function setText(element: HTMLElement | null, text: string): void {
  if (element && element.textContent !== text) {
    element.textContent = text;
  }
}

function readStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function storeToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Private browsing can disable storage; the in-memory session still works.
  }
}

// ---------------------------------------------------------------------------
// Application state, scene and transport
// ---------------------------------------------------------------------------

const state: AppState = {
  token: null,
  player: null,
  catalog: null,
  anglers: null,
  anglersLoaded: false,
  spotId: null,
  phase: 'IDLE',
  castEndsAtMs: 0,
  biteDeadlineAtMs: 0,
  readyAtMs: 0,
  fighting: null,
  holding: false,
  pendingAction: null,
  gesture: null,
  lastGesturePower: 0,
  lastCast: null,
  modal: { kind: null, shopFilter: 'ROD' },
  catchResult: null,
  authMode: 'login',
  authBusy: false,
  playTimeRunning: false,
  playTimeSyncPerf: performance.now(),
  clockOffsetMs: 0,
  pointerLocked: false,
  compatMode: false,
  spotEngaged: false,
  cinematic: false,
  pk: {
    mode: 'SOLO_1V1',
    room: null,
    match: null,
    scores: { a: 0, b: 0 },
    result: null,
    pendingResult: false,
    history: [],
  },
};

let socket!: GameSocket;

/** PK arena runs on the dedicated Netty endpoint unless ?pk=legacy is set. */
const PK_LEGACY = new URLSearchParams(window.location.search).get('pk') === 'legacy';
/**
 * Netty PK endpoint. On plain http it is the dedicated 9001 port; behind HTTPS the
 * same-origin `/pk` reverse proxy keeps the page free of mixed-content blocking.
 * `?pkUrl=` overrides both for tunnels and custom deployments.
 */
const PK_URL = (() => {
  const override = new URLSearchParams(window.location.search).get('pkUrl');
  if (override) {
    return override;
  }
  const secure = window.location.protocol === 'https:';
  // Reverse-proxied deployments (default ports 80/443) mount Netty on /pk.
  const proxied = window.location.port === '' || window.location.port === '80' || window.location.port === '443';
  if (secure || proxied) {
    return `${secure ? 'wss' : 'ws'}://${window.location.host}/pk`;
  }
  const port = Number(new URLSearchParams(window.location.search).get('pkPort')) || 9001;
  return `ws://${window.location.hostname}:${port}/ws`;
})();
let pkSocket: PkSocket | null = null;

function connectPkSocket(token: string): void {
  if (PK_LEGACY) {
    return;
  }
  if (!pkSocket) {
    pkSocket = new PkSocket(PK_URL, (frame) => handleServerMessage(frame as Incoming));
  }
  pkSocket.connect(token);
}

function closePkSocket(): void {
  pkSocket?.close();
}
let lastTimePaint = 0;
let lastSpotsFingerprint = '';
let lastAsideFingerprint = '';
let anglersRequestGeneration = 0;
let swingFrameRequest: number | null = null;
let catchPresentationTimer: number | null = null;
let catchPresentationToken = 0;

const scene = new HarborScene(byId('scene-root'));

function serverNow(): number {
  return Date.now() + state.clockOffsetMs;
}

function currentPlayTimeSeconds(): number {
  if (!state.player) {
    return 0;
  }
  const live = state.playTimeRunning
    ? Math.floor(Math.max(0, performance.now() - state.playTimeSyncPerf) / 1000)
    : 0;
  return state.player.playTimeSeconds + live;
}

function minSwingPower(): number {
  const catalog = state.catalog;
  return catalog ? catalog.castMinPowerPermille / 1000 : 0.12;
}

function distanceForPower(power: number): number {
  const catalog = state.catalog;
  if (!catalog) {
    return 0;
  }
  return catalog.castMinDistanceMeters + clamp(power, 0, 1)
    * (catalog.castMaxDistanceMeters - catalog.castMinDistanceMeters);
}

function rarityBonusForPower(power: number): number {
  const catalog = state.catalog;
  return catalog ? clamp(power, 0, 1) * catalog.castRareBonusMax : 0;
}

interface SocketListeners {
  onMessage: (message: Incoming) => void;
  onStatus: (status: SocketStatus) => void;
  onKicked: (message?: string) => void;
}

class GameSocket {
  private ws: WebSocket | null = null;
  private timer: number | null = null;
  private reconnectAttempt = 0;
  private manual = false;
  private token = '';

  constructor(private readonly listeners: SocketListeners) {}

  connect(token: string): void {
    this.token = token;
    this.manual = false;
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  send(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  disconnect(): void {
    this.manual = true;
    this.clearTimer();
    this.reconnectAttempt = 0;
    const old = this.ws;
    this.ws = null;
    if (old) {
      try {
        old.close(1000, 'client logout');
      } catch {
        // Already closing.
      }
    }
  }

  private openSocket(): void {
    this.clearTimer();
    this.listeners.onStatus(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${scheme}://${window.location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) {
        return;
      }
      this.reconnectAttempt = 0;
      this.sendRaw(ws, { type: 'AUTH', token: this.token });
      this.listeners.onStatus('open');
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) {
        return;
      }
      try {
        const parsed = JSON.parse(String(event.data)) as Incoming;
        if (parsed && typeof parsed.type === 'string') {
          this.listeners.onMessage(parsed);
        }
      } catch (error) {
        console.warn('收到无法解析的服务器消息', error);
      }
    };
    ws.onclose = (event) => {
      if (this.ws !== ws) {
        return;
      }
      this.ws = null;
      if (this.manual) {
        return;
      }
      if (event.code === 4001) {
        this.manual = true;
        this.listeners.onKicked('你的账号在另一个窗口登录了，本窗口已断开。');
        return;
      }
      this.reconnectAttempt += 1;
      this.listeners.onStatus('reconnecting');
      const delay = Math.min(5000, 600 * this.reconnectAttempt);
      this.timer = window.setTimeout(() => {
        if (!this.manual) {
          this.openSocket();
        }
      }, delay);
    };
    ws.onerror = () => {
      // onclose carries the retry decision; browsers do not expose a useful error body here.
    };
  }

  private sendRaw(ws: WebSocket, payload: Record<string, unknown>): void {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // The onclose handler will schedule a reconnect if the handshake broke.
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Static data helpers and icons
// ---------------------------------------------------------------------------

function rarityInfo(rarity: Rarity): RarityInfo {
  const found = state.catalog?.rarities.find((entry) => entry.id === rarity);
  if (found) {
    return found;
  }
  const fallback = RARITY_FALLBACK[rarity] ?? RARITY_FALLBACK.COMMON;
  return { id: rarity, label: fallback.label, color: fallback.color, baseWeight: 0 };
}

function itemById(id: string): ItemDef | undefined {
  return state.catalog?.items.find((item) => item.id === id);
}

function spotById(id: string) {
  return state.catalog?.spots.find((spot) => spot.id === id);
}

function slotOfEquipped(player: Player, slot: Slot): string {
  if (slot === 'ROD') {
    return player.equipment.rodId;
  }
  if (slot === 'LINE') {
    return player.equipment.lineId;
  }
  return player.equipment.baitId;
}

function slotIcon(slot: Slot): string {
  return SLOT_ICONS[slot];
}

function hydrateStaticIcons(): void {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach((element) => {
    const name = element.dataset.icon as IconName | undefined;
    if (name && name in ICON) {
      element.innerHTML = ICON[name];
    }
  });
}

// ---------------------------------------------------------------------------
// Sound: one WebAudio manager, BGM in the lobby, waves in a spot, SFX elsewhere
// ---------------------------------------------------------------------------

let audioUnlockInstalled = false;

function startLobbyMusic(): void {
  if (!audio.isReady) {
    return;
  }
  void audio.startLoop('music', 'bgm.mp3', { group: 'music', volume: 0.9, fadeMs: 1600 });
}

function stopLobbyMusic(): void {
  audio.stopLoop('music', 700);
}

function startOceanAmbience(): void {
  if (!audio.isReady) {
    return;
  }
  void audio.startLoop('ocean', 'ocean.mp3', { group: 'ambient', volume: 0.75, fadeMs: 1200 });
}

function stopOceanAmbience(): void {
  audio.stopLoop('ocean', 700);
}

function updateSoundButton(): void {
  const button = document.getElementById('btn-sound');
  if (!button) {
    return;
  }
  const muted = audio.isMuted;
  button.setAttribute('aria-pressed', String(!muted));
  button.setAttribute('title', muted ? '声音已关闭，点击开启' : '声音开关');
  const iconElement = button.querySelector<HTMLElement>('.icon');
  if (iconElement) {
    iconElement.innerHTML = muted ? ICON.volumeOff : ICON.volumeOn;
  }
}

function installAudioUnlock(): void {
  if (audioUnlockInstalled) {
    return;
  }
  audioUnlockInstalled = true;
  const unlock = (): void => {
    void audio.unlock().then(() => {
      updateSoundButton();
      if (state.player && !state.spotId) {
        startLobbyMusic();
      }
    });
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  byId('btn-sound').addEventListener('click', () => {
    const muted = audio.toggleMuted();
    updateSoundButton();
    if (!muted) {
      void audio.unlock().then(() => {
        audio.ui('toggle-1.ogg');
        if (state.player && !state.spotId) {
          startLobbyMusic();
        }
      });
    }
  });
  updateSoundButton();
}

function anglerGearText(angler: AnglerSummary): string {
  return [itemById(angler.rodId)?.name, itemById(angler.lineId)?.name, itemById(angler.baitId)?.name]
    .filter(Boolean)
    .join(' · ') || '还没有整理过钓具';
}

function otherAnglers(): AnglerSummary[] {
  const me = state.player?.id;
  return (state.anglers?.anglers ?? []).filter((angler) => angler.userId !== me);
}

// ---------------------------------------------------------------------------
// Header, lobby and progress
// ---------------------------------------------------------------------------

function renderHeader(): void {
  const player = state.player;
  if (!player) {
    return;
  }
  setText(byId('stat-coins'), formatInt(player.coins));
  setText(byId('stat-catches'), formatInt(player.totalCatches));
  setText(byId('topbar-username'), player.username);
  updateTimeDisplay();
}

function updateTimeDisplay(now = performance.now()): void {
  if (!state.player) {
    return;
  }
  if (now - lastTimePaint < 200) {
    return;
  }
  lastTimePaint = now;
  setText(byId('stat-time'), formatClock(currentPlayTimeSeconds()));
}

function buildSpotCards(): string {
  const { player, catalog } = state;
  if (!player || !catalog) {
    return '';
  }
  return catalog.spots.map((spot, index) => {
    const locked = player.totalCatches < spot.minCatches;
    const emblem = spot.id === 'dawn_pier' ? '⚓' : spot.id === 'coral_bay' ? '🐠' : spot.id === 'abyss_bay' ? '🐋' : '✦';
    const badge = locked
      ? `<span class="spot-badge spot-badge-lock">${icon('lock')}累计 ${spot.minCatches} 条解锁</span>`
      : '<span class="spot-badge spot-badge-open">已解锁</span>';
    const actionButton = locked
      ? `<button class="btn spot-enter" type="button" disabled>${icon('lock')}<span>尚未解锁</span></button>`
      : `<button class="btn btn-primary spot-enter" type="button" data-action="enter-spot" data-spot-id="${esc(spot.id)}"><span>进入第一视角</span>${icon('arrowRight')}</button>`;
    return `<article class="spot-card spot-${esc(spot.id)}${locked ? ' is-locked' : ''}" data-spot="${esc(spot.id)}">
      <div class="spot-info">
        <div class="spot-topline">
          <span class="spot-index">0${index + 1} / ${esc(spot.englishName)}</span>
          ${badge}
        </div>
        <h3 class="spot-name">${esc(spot.name)}</h3>
        <p class="spot-tagline">${esc(spot.tagline)}</p>
        <p class="spot-desc">${esc(spot.description)}</p>
        <div class="spot-foot">
          <div class="spot-meta">
            <span><b>${spot.fish.length}</b> 种鱼</span>
            <span>场所稀有加成 <b>+${Math.round(spot.rareBonus * 100)}%</b></span>
            <span>第一人称 · 鼠标挥竿</span>
          </div>
          ${actionButton}
        </div>
      </div>
      <div class="spot-art" aria-hidden="true">
        <span class="spot-horizon"></span>
        <span class="spot-wave spot-wave-1"></span>
        <span class="spot-wave spot-wave-2"></span>
        <span class="spot-emblem">${emblem}</span>
        <span class="spot-art-label">${esc(spot.englishName)}</span>
        ${locked ? `<div class="spot-lock-cover">${icon('lock')}累计 ${spot.minCatches} 条解锁</div>` : ''}
      </div>
    </article>`;
  }).join('');
}

function buildFellowPreview(): string {
  const loaded = state.anglersLoaded;
  const total = state.anglers?.totalAnglers ?? 0;
  const others = otherAnglers().slice(0, 3);
  let content: string;
  if (!loaded) {
    content = '<div class="empty-state">正在翻阅渔夫名录…</div>';
  } else if (others.length === 0) {
    content = '<div class="empty-state">还没有其他渔夫留下垂钓档案。<br/>你可以先甩出今天的第一竿。</div>';
  } else {
    content = `<div class="fellow-list">${others.map((angler) => `<div class="fellow-row">
      <span class="top-avatar" style="--avatar-color:${avatarColor(angler.username)}" aria-hidden="true">${esc(firstCharacter(angler.username))}</span>
      <div class="fellow-main">
        <div class="fellow-name"><span>${esc(angler.username)}</span><span class="fellow-level">Lv.${angler.level} ${esc(anglerTitle(angler.level))}</span></div>
        <div class="fellow-meta">用时 ${formatClock(angler.playTimeSeconds)} · 图鉴 ${angler.discoveredFish}/17 · 解锁 ${angler.unlockedSpots}/3</div>
      </div>
      <span class="fellow-catches">${angler.totalCatches} 条</span>
    </div>`).join('')}</div>`;
  }
  return `<div class="panel-head"><div><span class="mini-label">FELLOW ANGLERS</span><h3 id="panel-fellow-title">同海渔友</h3></div><button class="panel-link" type="button" data-action="open-anglers">完整名录</button></div>
    ${content}
    <button class="btn btn-ghost btn-block fellow-all-button" type="button" data-action="open-anglers"><span>查看全部渔夫${total > 0 ? ` · ${total} 位` : ''}</span>${icon('arrowRight')}</button>`;
}

function buildLobbyAside(): string {
  const { player, catalog } = state;
  if (!player || !catalog) {
    return '';
  }
  const level = 1 + Math.floor(player.totalCatches / 5);
  const progressInLevel = player.totalCatches % 5;
  const levelPercent = Math.round((progressInLevel / 5) * 100);
  const nextNeed = 5 - progressInLevel;
  const self = state.anglers?.anglers.find((angler) => angler.userId === player.id);
  const discoveredFish = self?.discoveredFish;
  const unlockedSpots = self?.unlockedSpots ?? catalog.spots.filter((spot) => player.totalCatches >= spot.minCatches).length;
  const biggest = player.biggestWeightG > 0 ? formatWeightGrams(player.biggestWeightG) : '—';

  const rod = itemById(player.equipment.rodId);
  const line = itemById(player.equipment.lineId);
  const bait = itemById(player.equipment.baitId);
  const loadoutRows = [
    { slot: 'ROD' as const, item: rod, bonus: `收线 ×${(rod?.power ?? 1).toFixed(2)}` },
    { slot: 'LINE' as const, item: line, bonus: `稳定 +${Math.round((line?.stability ?? 0) * 100)}%` },
    { slot: 'BAIT' as const, item: bait, bonus: `诱鱼 ×${(bait?.biteSpeed ?? 1).toFixed(2)}` },
  ].map(({ slot, item, bonus }) => `<div class="loadout-row">
      <span class="loadout-glyph" aria-hidden="true">${slotIcon(slot)}</span>
      <div><small>${SLOT_ENGLISH[slot]} · ${SLOT_LABELS[slot]}</small><strong>${esc(item?.name ?? '未装备')}</strong></div>
      <span class="loadout-bonus">${bonus}</span>
    </div>`).join('');

  return `<section class="panel voyage-panel" aria-labelledby="panel-voyage-title">
      <div class="panel-head"><div><span class="mini-label">MY VOYAGE</span><h3 id="panel-voyage-title">我的航程</h3></div><span class="voyage-level-badge">Lv.${level}</span></div>
      <div class="voyage-headline">
        <strong class="voyage-level">${level}</strong>
        <div><span class="voyage-title">${esc(anglerTitle(level))}</span><p>再钓 <b>${nextNeed}</b> 条鱼升到 Lv.${level + 1}</p></div>
      </div>
      <div class="voyage-track" role="progressbar" aria-label="升级进度" aria-valuemin="0" aria-valuemax="5" aria-valuenow="${progressInLevel}"><div class="voyage-fill" style="width:${levelPercent}%"></div></div>
      <div class="voyage-stats">
        <div><small>累计渔获</small><strong>${formatInt(player.totalCatches)} 条</strong></div>
        <div><small>图鉴进度</small><strong>${discoveredFish === undefined ? '—' : `${discoveredFish}/17`}</strong></div>
        <div><small>已解锁海域</small><strong>${unlockedSpots}/3</strong></div>
        <div><small>最大鱼获</small><strong>${biggest}</strong></div>
      </div>
    </section>
    <section class="panel" aria-labelledby="panel-loadout-title">
      <div class="panel-head"><div><span class="mini-label">MY TACKLE</span><h3 id="panel-loadout-title">我的钓具</h3></div><button class="panel-link" type="button" data-action="open-shop">整理装备</button></div>
      <div class="loadout-rows">${loadoutRows}</div>
      <button class="btn btn-ghost btn-block" type="button" data-action="open-shop"><span>打开渔具工坊</span>${icon('arrowRight')}</button>
    </section>
    <section class="panel" aria-labelledby="panel-fellow-title">
      ${buildFellowPreview()}
    </section>`;
}

function renderLobby(force = false): void {
  const { player, catalog, anglers } = state;
  if (!player || !catalog) {
    return;
  }
  const next = player.totalCatches === 0
    ? '你的鱼篓还是空的，晨雾码头已经为你备好第一竿。'
    : `已经钓起过 <b>${player.totalCatches}</b> 条鱼，最大的一条有 <b>${formatWeightGrams(player.biggestWeightG)}</b>。`;
  byId('lobby-welcome').innerHTML = `欢迎回来，<b>${esc(player.username)}</b>。${next}`;

  const spotFingerprint = JSON.stringify({
    username: player.username,
    totalCatches: player.totalCatches,
    biggest: player.biggestWeightG,
  });
  if (force || spotFingerprint !== lastSpotsFingerprint) {
    byId('spot-cards').innerHTML = buildSpotCards();
    lastSpotsFingerprint = spotFingerprint;
  }

  const asideFingerprint = JSON.stringify({
    anglers,
    anglersLoaded: state.anglersLoaded,
    coins: player.coins,
    equipment: player.equipment,
    loadout: player.loadout,
    totalCatches: player.totalCatches,
    biggest: player.biggestWeightG,
  });
  if (force || asideFingerprint !== lastAsideFingerprint) {
    byId('lobby-aside').innerHTML = buildLobbyAside();
    lastAsideFingerprint = asideFingerprint;
  }
}

// ---------------------------------------------------------------------------
// Auth screen
// ---------------------------------------------------------------------------

function updateAuthCopy(): void {
  const registering = state.authMode === 'register';
  byId('tab-login').classList.toggle('is-active', !registering);
  byId('tab-register').classList.toggle('is-active', registering);
  byId('tab-login').setAttribute('aria-selected', String(!registering));
  byId('tab-register').setAttribute('aria-selected', String(registering));
  setText(byId('auth-title'), registering ? '成为新渔夫' : '回到渔港');
  setText(byId('auth-hint'), registering
    ? '渔夫名 3–16 位，密码至少 8 位。创建后会直接进入渔港。'
    : '还没有账号？切换到「创建账号」，几秒就能启程。');
  byId<HTMLInputElement>('auth-password').setAttribute('autocomplete', registering ? 'new-password' : 'current-password');
  byId<HTMLInputElement>('auth-username').setAttribute('placeholder', registering ? '给未来的自己取个渔夫名' : '输入你的渔夫名');
  if (!state.authBusy) {
    setText(byId('auth-submit-label'), registering ? '创建账号，去海边' : '登录，去海边');
  }
}

function setAuthMode(mode: AuthMode): void {
  if (state.authBusy || state.authMode === mode) {
    return;
  }
  state.authMode = mode;
  byId('auth-error').textContent = '';
  updateAuthCopy();
}

function setAuthBusy(busy: boolean): void {
  state.authBusy = busy;
  byId<HTMLButtonElement>('auth-submit').disabled = busy;
  byId<HTMLButtonElement>('tab-login').disabled = busy;
  byId<HTMLButtonElement>('tab-register').disabled = busy;
  setText(byId('auth-submit-label'), busy
    ? (state.authMode === 'register' ? '正在创建账号…' : '正在登录…')
    : (state.authMode === 'register' ? '创建账号，去海边' : '登录，去海边'));
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (state.token) {
    headers.set('Authorization', `Bearer ${state.token}`);
  }
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    throw new Error('连不上渔港服务，请确认服务已启动后再试。');
  }
  if (!response.ok) {
    let message = '请求没有成功，请稍后再试。';
    try {
      const body = await response.json() as { message?: string };
      if (typeof body.message === 'string' && body.message.length > 0) {
        message = body.message;
      }
    } catch {
      // Keep the generic message for non-JSON errors.
    }
    throw new Error(message);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return await response.json() as T;
}

async function handleAuthSubmit(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (state.authBusy) {
    return;
  }
  const username = byId<HTMLInputElement>('auth-username').value.trim();
  const password = byId<HTMLInputElement>('auth-password').value;
  const errorElement = byId('auth-error');
  errorElement.textContent = '';
  if (!username || !password) {
    errorElement.textContent = '请先填写渔夫名和密码。';
    return;
  }
  if (state.authMode === 'register') {
    const usernameLength = Array.from(username).length;
    if (usernameLength < 3 || usernameLength > 16) {
      errorElement.textContent = '渔夫名需要 3–16 个字符。';
      return;
    }
    if (password.length < 8 || new TextEncoder().encode(password).length > 72) {
      errorElement.textContent = '密码至少需要 8 位，且不要使用过长的密码。';
      return;
    }
  }
  setAuthBusy(true);
  try {
    const result = await api<AuthResult>(
      state.authMode === 'login' ? '/api/auth/login' : '/api/auth/register',
      { method: 'POST', body: JSON.stringify({ username, password }) },
    );
    state.token = result.token;
    storeToken(result.token);
    byId<HTMLInputElement>('auth-password').value = '';
    socket.connect(result.token);
    connectPkSocket(result.token);
  } catch (error) {
    errorElement.textContent = error instanceof Error ? error.message : '登录失败，请稍后再试。';
    setAuthBusy(false);
  }
}

function resetToAuth(message = ''): void {
  storeToken(null);
  state.token = null;
  state.player = null;
  state.catalog = null;
  state.anglers = null;
  state.anglersLoaded = false;
  state.spotId = null;
  state.phase = 'IDLE';
  state.castEndsAtMs = 0;
  state.biteDeadlineAtMs = 0;
  state.readyAtMs = 0;
  state.fighting = null;
  state.holding = false;
  state.pendingAction = null;
  state.gesture = null;
  state.lastGesturePower = 0;
  state.lastCast = null;
  state.modal.kind = null;
  state.catchResult = null;
  state.playTimeRunning = false;
  state.pointerLocked = false;
  state.compatMode = false;
  state.spotEngaged = false;
  state.authMode = 'login';
  scene.exitPointerLock();
  scene.showLobby();
  renderModal();
  hideConnectionOverlay();
  byId('game-shell').classList.add('is-hidden');
  byId('auth-screen').classList.remove('is-hidden');
  document.body.dataset.view = 'auth';
  byId('lobby-view').classList.add('is-hidden');
  byId('spot-view').classList.add('is-hidden');
  setAuthBusy(false);
  updateAuthCopy();
  byId('auth-error').textContent = message;
  byId<HTMLInputElement>('auth-password').value = '';
  byId('reticle').classList.add('is-hidden');
}

async function handleLogout(): Promise<void> {
  const token = state.token;
  stopOceanAmbience();
  stopLobbyMusic();
  scene.exitPointerLock();
  socket.disconnect();
  closePkSocket();
  state.playTimeRunning = false;
  resetToAuth('');
  showToast('已退出登录，海风会记得你。', 'info', 2600);
  if (token) {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // The local session is already cleared and the play session ended on socket close.
    }
  }
}

// ---------------------------------------------------------------------------
// Angler directory (asynchronous, pull-based, no live multiplayer)
// ---------------------------------------------------------------------------

async function refreshAnglers(showError = false): Promise<void> {
  if (!state.token || !state.player) {
    return;
  }
  const generation = ++anglersRequestGeneration;
  try {
    const directory = await api<AnglerDirectory>('/api/anglers', { cache: 'no-store' });
    if (generation !== anglersRequestGeneration || !state.token) {
      return;
    }
    state.anglers = directory;
    state.anglersLoaded = true;
    if (state.spotId !== null) {
      renderSpotAnglers();
    } else if (document.body.dataset.view === 'lobby') {
      renderLobby();
    }
    if (state.modal.kind === 'anglers') {
      renderModal();
    }
  } catch (error) {
    if (generation !== anglersRequestGeneration) {
      return;
    }
    state.anglersLoaded = true;
    if (showError) {
      showToast(error instanceof Error ? error.message : '暂时读不到渔夫名录。', 'warn', 3000);
    }
    if (state.spotId !== null) {
      renderSpotAnglers();
    } else if (document.body.dataset.view === 'lobby') {
      renderLobby();
    }
  }
}

function buildAnglersModalHtml(): string {
  const { anglers, anglersLoaded, player } = state;
  if (!anglers) {
    return `<div class="modal-backdrop" data-action="modal-backdrop">
      <section class="modal-panel anglers-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div class="modal-head">
          <div><span class="mini-label">FELLOW ANGLERS</span><h2 id="modal-title">同海渔友</h2><p>这里没有实时联机。每位渔夫的垂钓档案、游戏用时和进度都保存在自己的账号里。</p></div>
          <button class="icon-btn" type="button" data-action="close-modal" aria-label="关闭渔夫名录" data-autofocus>${icon('close')}</button>
        </div>
        <div class="empty-state">${anglersLoaded ? '还没有渔夫档案。' : '正在翻阅渔夫名录…'}</div>
      </section>
    </div>`;
  }
  const rows = anglers.anglers.map((angler, index) => {
    const isMe = angler.userId === player?.id;
    const inLevel = angler.totalCatches % 5;
    const percent = Math.round((inLevel / 5) * 100);
    const nextNeed = 5 - inLevel;
    const biggest = angler.biggestWeightG > 0 ? formatWeightGrams(angler.biggestWeightG) : '—';
    return `<article class="angler-row${isMe ? ' is-me' : ''}">
      <span class="angler-rank">${index + 1}</span>
      <span class="angler-avatar" style="--avatar-color:${avatarColor(angler.username)}" aria-hidden="true">${esc(firstCharacter(angler.username))}</span>
      <div class="angler-main">
        <div class="angler-name-line">
          <strong class="angler-name">${esc(angler.username)}${isMe ? ' · 你' : ''}</strong>
          <span class="angler-title">Lv.${angler.level} ${esc(anglerTitle(angler.level))}</span>
        </div>
        <div class="angler-progress-meta">
          <span>游戏用时 <b>${formatClock(angler.playTimeSeconds)}</b></span>
          <span>图鉴 <b>${angler.discoveredFish}/17</b></span>
          <span>解锁海域 <b>${angler.unlockedSpots}/3</b></span>
          <span>累计渔获 <b>${formatInt(angler.totalCatches)}</b> 条</span>
          <span>最大 <b>${biggest}</b></span>
        </div>
        <div class="angler-progress-bar" role="progressbar" aria-label="${esc(angler.username)} 的升级进度" aria-valuemin="0" aria-valuemax="5" aria-valuenow="${inLevel}"><div class="angler-progress-fill" style="width:${percent}%"></div></div>
        <div class="angler-gear">当前钓具：${esc(anglerGearText(angler))}</div>
      </div>
      <div class="angler-side"><span>距离下一级</span><strong>${nextNeed} 条</strong><small>用时 ${formatDurationText(angler.playTimeSeconds)}</small></div>
    </article>`;
  }).join('');
  const subtitle = `共 ${anglers.totalAnglers} 位渔夫${anglers.anglers.length < anglers.totalAnglers ? ` · 这里显示进度靠前的 ${anglers.anglers.length} 位` : ''}。这里没有实时房间：每位渔夫的档案都静静保存在账号里，离线后依然可见。`;
  return `<div class="modal-backdrop" data-action="modal-backdrop">
    <section class="modal-panel anglers-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div class="modal-head">
        <div><span class="mini-label">FELLOW ANGLERS</span><h2 id="modal-title">同海渔友</h2><p>${esc(subtitle)}</p></div>
        <button class="icon-btn" type="button" data-action="close-modal" aria-label="关闭渔夫名录" data-autofocus>${icon('close')}</button>
      </div>
      <div class="angler-list">${rows || '<div class="empty-state">还没有渔夫档案。</div>'}</div>
      <p class="modal-note">进度按累计渔获排序 · 每 5 条渔获升 1 级 · 用时只在游戏连接期间累计</p>
    </section>
  </div>`;
}

// ---------------------------------------------------------------------------
// Spot views, pointer capture, first-person HUD
// ---------------------------------------------------------------------------

function setFishingPhase(phase: FishingPhase): void {
  state.phase = phase;
  byId('fishing-hud').dataset.phase = phase.toLowerCase();
  const alive = phase !== 'IDLE';
  byId('reticle').classList.toggle('is-alert', phase === 'BITE');
  byId('reticle').classList.toggle('is-fight', phase === 'FIGHTING');
  byId('reticle').classList.toggle('is-charging', Boolean(state.gesture?.active));
  void alive;
}

function stopSwingFrame(): void {
  if (swingFrameRequest !== null) {
    window.cancelAnimationFrame(swingFrameRequest);
    swingFrameRequest = null;
  }
}

function startSwingFrame(): void {
  if (swingFrameRequest === null) {
    swingFrameRequest = window.requestAnimationFrame(stepSwingFrame);
  }
}

/**
 * After the outward swing reaches 100%, the gauge returns once (no looping).
 * The curve starts gently and accelerates, so the top "sweet window" lasts a
 * short but fair moment. Only the value at mouse-up becomes this cast's power.
 */
function stepSwingFrame(now: number): void {
  swingFrameRequest = null;
  const gesture = state.gesture;
  if (!gesture?.active || gesture.phase !== 'recoil') {
    return;
  }
  const progress = clamp((now - gesture.recoilStartedAtMs) / SWING_RECOIL_DURATION_MS, 0, 1);
  const power = Math.max(0, 1 - Math.pow(progress, 1.6));
  if (progress >= 1 || power < minSwingPower()) {
    state.gesture = null;
    state.lastGesturePower = 0;
    scene.cancelCharge();
    byId('reticle').classList.toggle('is-charging', false);
    updateGestureHud();
    updateLiveHints(serverNow());
    showToast('错过了最佳时机，本次挥竿作废。松开左键后再按住重来。', 'warn', 3400);
    return;
  }
  gesture.power = power;
  state.lastGesturePower = power;
  scene.setCastCharge(power, true);
  updateGestureHud();
  updateLiveHints(serverNow());
  swingFrameRequest = window.requestAnimationFrame(stepSwingFrame);
}

function cancelCatchPresentation(): void {
  catchPresentationToken += 1;
  if (catchPresentationTimer !== null) {
    window.clearTimeout(catchPresentationTimer);
    catchPresentationTimer = null;
  }
  state.cinematic = false;
}

function resetFishingLocal(): void {
  cancelCatchPresentation();
  stopSwingFrame();
  state.phase = 'IDLE';
  state.castEndsAtMs = 0;
  state.biteDeadlineAtMs = 0;
  state.readyAtMs = 0;
  state.fighting = null;
  state.holding = false;
  state.pendingAction = null;
  state.gesture = null;
  state.lastGesturePower = 0;
  state.lastCast = null;
  state.compatMode = false;
  state.cinematic = false;
  scene.cancelCharge();
  scene.setReeling(false);
  scene.setFishingPhase('idle');
  setFishingPhase('IDLE');
}

function updatePlayer(player: Player): void {
  const displayedBefore = state.player ? currentPlayTimeSeconds() : 0;
  state.player = player;
  if (state.playTimeRunning && displayedBefore > player.playTimeSeconds) {
    // PLAYER_UPDATE / CAUGHT carry the last checkpointed DB time; keep the live
    // clock monotonic until the next PLAY_TIME checkpoint catches up.
    state.player = { ...player, playTimeSeconds: displayedBefore };
  }
  state.playTimeSyncPerf = performance.now();
}

function showLobbyView(): void {
  resetMovement();
  scene.exitPointerLock();
  state.spotId = null;
  resetFishingLocal();
  state.modal.kind = null;
  state.catchResult = null;
  state.pointerLocked = false;
  state.spotEngaged = false;
  renderModal();
  byId('spot-view').classList.add('is-hidden');
  byId('lobby-view').classList.remove('is-hidden');
  document.body.dataset.view = 'lobby';
  scene.showLobby();
  lastSpotsFingerprint = '';
  lastAsideFingerprint = '';
  renderHeader();
  renderLobby(true);
  updatePointerOverlay();
  renderPkArena();
  void refreshPkHistory();
  stopOceanAmbience();
  startLobbyMusic();
}

function enterSpot(spotId: string): void {
  const { player, catalog } = state;
  const spot = spotById(spotId);
  if (!player || !catalog || !spot) {
    return;
  }
  if (player.totalCatches < spot.minCatches) {
    showToast(`累计钓到 ${spot.minCatches} 条鱼后解锁「${spot.name}」。`, 'warn');
    return;
  }
  scene.exitPointerLock();
  resetMovement();
  state.spotId = spotId;
  state.modal.kind = null;
  state.catchResult = null;
  state.pointerLocked = false;
  state.spotEngaged = false;
  resetFishingLocal();
  byId('lobby-view').classList.add('is-hidden');
  byId('spot-view').classList.remove('is-hidden');
  document.body.dataset.view = 'spot';
  stopLobbyMusic();
  startOceanAmbience();
  byId('spot-banner').style.setProperty('--spot-accent', spot.accentColor);
  setText(byId('spot-kicker'), spot.englishName);
  setText(byId('spot-title'), spot.name);
  byId('spot-meta').innerHTML = `<span class="meta-chip">${icon('compass')}第一人称</span><span class="meta-chip">${icon('sparkles')}场所稀有加成 +${Math.round(spot.rareBonus * 100)}%</span><span class="meta-chip">${icon('fish')}${spot.fish.length} 种鱼</span>`;
  scene.enterSpot(spotId);
  renderSpotAnglers();
  renderHudPhase();
  updatePointerOverlay();
  renderHeader();
  void refreshAnglers();
  // The lobby card click is a user gesture: enter first-person mode right away.
  // If the browser denies Pointer Lock, requestLookLock falls back to compat mode.
  void requestLookLock();
}

function updatePointerOverlay(): void {
  const inSpot = state.spotId !== null && document.body.dataset.view === 'spot';
  const lookActive = state.pointerLocked || state.compatMode;
  const show = inSpot && !lookActive && state.modal.kind === null && !state.cinematic;
  document.body.classList.toggle('compat-mode', state.compatMode);
  document.body.classList.toggle('is-cinematic', state.cinematic);
  byId('pointer-capture').classList.toggle('is-hidden', !show);
  byId('fishing-hud').classList.toggle('is-obscured', show);
  byId('reticle').classList.toggle('is-hidden', !(inSpot && lookActive && !state.cinematic));
  if (!inSpot) {
    return;
  }
  const engaged = state.spotEngaged;
  let title = engaged ? '鼠标已释放，点击画面继续垂钓' : '点击画面，进入第一视角';
  let desc = engaged
    ? '点击画面重新锁定鼠标；WASD 沿栈桥/沙滩走动选点，移动鼠标环顾，按住左键挥竿。'
    : 'WASD 走到你想下竿的位置；移动鼠标环顾四周；按住左键挥动鼠标甩竿，松开左键完成抛投。';
  if (engaged && state.phase !== 'IDLE') {
    title = '鼠标已释放，这一竿还在继续';
    desc = '点击画面重新锁定鼠标，别让到手的鱼跑了。';
  }
  setText(byId('capture-kicker'), engaged ? 'CURSOR RELEASED' : 'FIRST-PERSON ANGLING');
  setText(byId('capture-title'), title);
  setText(byId('capture-desc'), desc);
  setText(byId('btn-lock-pointer'), engaged ? '继续垂钓' : '进入第一视角');
  const controllerLabel = controllerInputLabel();
  setText(byId('hud-input-state'), state.cinematic
    ? '正在收鱼…'
    : controllerLabel ?? (state.pointerLocked ? '鼠标已锁定' : state.compatMode ? '兼容模式' : '鼠标已释放'));
}

async function requestLookLock(): Promise<void> {
  if (!state.spotId || state.pointerLocked || state.compatMode || state.modal.kind !== null || state.cinematic) {
    return;
  }
  if (IS_TOUCH) {
    enableCompatMode();
    return;
  }
  try {
    await scene.requestPointerLock();
  } catch {
    enableCompatMode();
  }
}

/**
 * Called right after a catch summary closes: the player is still standing in the spot,
 * so slip straight back into the locked first-person view instead of showing the
 * "click to resume" overlay for every single fish. A rejected request (for example
 * right after the player pressed Esc) simply leaves the overlay as the manual fallback.
 */
async function resumeLookAfterCatch(): Promise<void> {
  if (!state.spotId || state.pointerLocked || state.compatMode
    || state.modal.kind !== null || state.cinematic) {
    return;
  }
  try {
    await scene.requestPointerLock();
  } catch {
    // The overlay stays visible; the player can click it when they are ready.
  }
}

/**
 * Compatibility mode keeps the game fully playable when Pointer Lock is denied
 * (for example inside an iframe/webview). The cursor stays visible: move the mouse
 * over the water to look around, and hold the left button while dragging to swing.
 */
function enableCompatMode(): void {
  if (!state.spotId || state.modal.kind !== null || state.compatMode || state.cinematic) {
    return;
  }
  state.pointerLocked = false;
  state.compatMode = true;
  state.spotEngaged = true;
  resetMovement();
  stopSwingFrame();
  state.gesture = null;
  state.holding = false;
  scene.cancelCharge();
  byId('reticle').classList.toggle('is-charging', false);
  updateGestureHud();
  updatePointerOverlay();
  updateLiveHints(serverNow());
  showToast(IS_TOUCH
    ? '触屏模式：单指拖动水面甩竿 / 收线，双指拖动环顾。'
    : '浏览器未允许锁定鼠标，已启用兼容模式：在水面移动鼠标环顾，按住左键拖动甩竿。', 'warn', 5000);
}

function handlePointerLockChange(): void {
  const locked = scene.isPointerLocked();
  if (locked) {
    state.pointerLocked = true;
    state.compatMode = false;
    state.spotEngaged = true;
    updatePointerOverlay();
    updateLiveHints(serverNow());
    return;
  }
  state.pointerLocked = false;
  // Releasing the cursor must never leave a hidden swing or reel input active.
  resetMovement();
  stopSwingFrame();
  state.gesture = null;
  scene.cancelCharge();
  if (state.holding) {
    state.holding = false;
    if (state.phase === 'FIGHTING') {
      socket.send({ type: 'REEL_STOP' });
    }
    scene.setReeling(false);
  }
  updateGestureHud();
  updatePointerOverlay();
  updateLiveHints(serverNow());
}

function renderSpotAnglers(): void {
  const panel = byId('spot-anglers');
  const loaded = state.anglersLoaded;
  const others = otherAnglers().slice(0, 3);
  const total = state.anglers?.totalAnglers ?? 0;
  let rows: string;
  if (!loaded) {
    rows = '<div class="empty-state">正在翻阅渔夫名录…</div>';
  } else if (others.length === 0) {
    rows = '<div class="empty-state">还没有其他渔夫。<br/>这份名录会记住每位来过的人。</div>';
  } else {
    rows = others.map((angler) => `<div class="spot-angler-row">
      <span class="top-avatar" style="--avatar-color:${avatarColor(angler.username)}" aria-hidden="true">${esc(firstCharacter(angler.username))}</span>
      <div class="spot-angler-main">
        <strong>${esc(angler.username)}</strong>
        <span>Lv.${angler.level} · 用时 ${formatClock(angler.playTimeSeconds)}</span>
        <small>图鉴 ${angler.discoveredFish}/17 · ${angler.totalCatches} 条渔获</small>
      </div>
    </div>`).join('');
  }
  panel.innerHTML = `<div class="spot-anglers-head"><div><span class="mini-label">FELLOW ANGLERS</span><h3>同海渔友</h3></div><span class="spot-anglers-count">${total > 0 ? `${total} 位` : ''}</span></div>
    <div class="spot-angler-list">${rows}</div>
    <button class="panel-link spot-anglers-link" type="button" data-action="open-anglers">查看全部渔夫${total > 0 ? ` · ${total} 位` : ''}${icon('arrowRight')}</button>`;
}

/** Mouse wording becomes touch wording on phones/tablets. */
function touchHint(text: string): string {
  if (!IS_TOUCH) {
    return text;
  }
  return text
    .replaceAll('鼠标左键', '屏幕')
    .replaceAll('左键', '屏幕')
    .replaceAll('移动鼠标', '拖动屏幕')
    .replaceAll('鼠标', '手指');
}

const HUD_COPY = {
  IDLE: {
    eyebrow: 'FIRST-PERSON ANGLING',
    title: '准备好，甩出今天的第一竿',
    desc: touchHint('按住鼠标左键并挥动鼠标甩竿。幅度越大，甩得越远，越容易遇到稀有鱼。松开左键完成抛投。'),
  },
  CASTING: {
    eyebrow: 'LINE IN THE WATER',
    title: '鱼线划出一道弧线，落进海里',
    desc: '浮漂已经入水，留意浮标和竿尖的动静。',
  },
  BITE: {
    eyebrow: 'BITE!',
    title: '有鱼咬钩了！',
    desc: touchHint('立刻点击鼠标左键提竿，别让它吐钩溜走。'),
  },
  FIGHTING: {
    eyebrow: 'FIGHTING THE CURRENT',
    title: '有鱼上钩了',
    desc: touchHint('按住鼠标左键收线，松开泄力，让进度先到 100%，同时别让张力冲顶。'),
  },
} as const;

function renderHudPhase(): void {
  const phase = state.phase;
  const copy = HUD_COPY[phase];
  const title = phase === 'FIGHTING' && state.fighting ? `${state.fighting.fish.name} 上钩了` : copy.title;
  setText(byId('hud-eyebrow'), copy.eyebrow);
  setText(byId('hud-title'), title);
  setText(byId('hud-desc'), copy.desc);
  byId('gesture-panel').classList.toggle('is-hidden', phase === 'FIGHTING');
  byId('fight-panel').classList.toggle('is-hidden', phase !== 'FIGHTING');
  setFishingPhase(phase);
  updateFightUi();
  updateGestureHud();
  updateLiveHints(serverNow());
}

function selectedGesturePower(): number {
  if (state.gesture?.active) {
    return state.gesture.power;
  }
  if (state.lastCast) {
    return state.lastCast.powerPermille / 1000;
  }
  return state.lastGesturePower;
}

function updateGestureHud(): void {
  const power = clamp(selectedGesturePower(), 0, 1);
  const percent = Math.round(power * 100);
  const gestureActive = Boolean(state.gesture?.active);
  const gesturePhase = state.gesture?.phase;
  const usingLastCast = !gestureActive && state.lastCast !== null;
  const fill = byId('gesture-fill');
  fill.style.width = `${percent}%`;
  setText(byId('gesture-power-value'), `${percent}%`);
  const track = fill.parentElement;
  if (track) {
    track.setAttribute('aria-valuenow', String(percent));
  }
  const panel = byId('gesture-panel');
  panel.classList.toggle('is-valid', power >= minSwingPower());
  panel.classList.toggle('is-charging', gestureActive);
  panel.classList.toggle('is-recoil', gestureActive && gesturePhase === 'recoil');
  const inSweetWindow = gestureActive && power >= SWING_SWEET_MIN;
  panel.classList.toggle('is-sweet', inSweetWindow);
  byId('reticle').classList.toggle('is-sweet', inSweetWindow);
  setText(byId('gesture-phase-label'), gestureActive
    ? (gesturePhase === 'recoil' ? '回收中' : '甩出中')
    : (usingLastCast ? '上次落点' : '按住蓄力'));
  const distance = usingLastCast && state.lastCast
    ? state.lastCast.distanceMeters
    : distanceForPower(power);
  const bonus = usingLastCast && state.lastCast
    ? state.lastCast.rarityBonus
    : rarityBonusForPower(power);
  setText(byId('gesture-distance'), `${usingLastCast ? '本次落点' : '预计落点'} ${distance.toFixed(1)} m`);
  setText(byId('gesture-rarity'), `远投稀有加成 +${Math.round(bonus * 100)}%`);
}

function setMeter(fillId: string, valueId: string, value: number): void {
  const clamped = clamp(value, 0, 100);
  const fill = byId(fillId);
  fill.style.width = `${clamped.toFixed(1)}%`;
  byId(valueId).textContent = `${Math.round(clamped)}%`;
  const track = fill.parentElement;
  if (track) {
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(Math.round(clamped)));
  }
}

function updateFightUi(): void {
  const panel = byId('fight-panel');
  const fight = state.fighting;
  if (state.phase !== 'FIGHTING' || !fight) {
    panel.classList.add('is-hidden');
    return;
  }
  panel.classList.remove('is-hidden');
  const info = rarityInfo(fight.fish.rarity);
  setText(byId('fight-fish-name'), `${info.label} · ${fight.fish.name}`);
  setText(byId('fight-fish-meta'), `${formatWeightGrams(fight.fish.weightGrams)} · ${state.holding ? '收线中' : '泄力中'}`);
  setMeter('progress-fill', 'progress-value', fight.progress);
  setMeter('tension-fill', 'tension-value', fight.tension);
  byId('tension-fill').closest('.meter-row')?.classList.toggle('is-danger', fight.tension >= 72);
}

function updateLiveHints(now: number): void {
  if (!state.spotId) {
    return;
  }
  const hint = byId('hud-hint');
  const input = byId('hud-input-state');
  const controllerLabel = controllerInputLabel();
  let inputText: string;
  if (state.cinematic) {
    inputText = '正在收鱼…';
  } else if (controllerLabel) {
    inputText = controllerLabel;
  } else if (!state.pointerLocked && !state.compatMode) {
    inputText = '鼠标已释放';
  } else if (state.gesture?.active) {
    inputText = state.gesture.phase === 'recoil' ? '回收时机' : '挥竿甩出中';
  } else if (state.holding) {
    inputText = '收线中';
  } else if (state.compatMode) {
    inputText = '兼容模式';
  } else {
    inputText = '鼠标已锁定';
  }
  setText(input, inputText);
  // 体感手柄连上后，提示文案切换成手机动作（鼠标操作依然可用）
  const motion = controllerState.linkUp;
  if (state.phase === 'IDLE') {
    if (state.pendingAction === 'CAST') {
      setText(hint, '正在甩竿…');
    } else {
      const remain = Math.max(0, state.readyAtMs - now);
      if (remain > 0) {
        setText(hint, `整理鱼线… ${(remain / 1000).toFixed(1)} 秒后就绪`);
      } else if (state.gesture?.active) {
        if (state.gesture.phase === 'recoil') {
          setText(hint, state.gesture.power >= SWING_SWEET_MIN
            ? '回收中 · 就是现在，松开左键！'
            : '正在回收 · 在绿色窗口松手才能更远');
        } else {
          setText(hint, state.gesture.power >= minSwingPower()
            ? '继续甩出，到最远点后会自动回收 · 在绿色窗口松手'
            : '继续挥动鼠标，幅度再大一些');
        }
      } else if (motion) {
        setText(hint, '挥动手机甩竿 · 甩得越猛落点越远');
      } else {
        setText(hint, state.compatMode
          ? touchHint('兼容模式：WASD 走动 · 按住左键拖动甩出，到顶回收后在绿区松手')
          : touchHint('WASD 走动选点（Shift 跑）· 按住左键甩出，回摆时在绿色窗口松手'));
      }
    }
  } else if (state.phase === 'CASTING') {
    setText(hint, motion ? '静候鱼讯 · 浮漂沉下去时甩手机提竿' : '静候鱼讯 · 浮漂沉下去时点击左键提竿');
  } else if (state.phase === 'BITE') {
    const remain = Math.max(0, state.biteDeadlineAtMs - now);
    const action = motion ? '甩手机提竿' : '点击左键提竿';
    setText(hint, remain > 0 ? `${action} · 剩余 ${(remain / 1000).toFixed(2)} 秒` : '慢了一步…');
  } else {
    setText(hint, motion
      ? (state.holding ? '收线中 · 停手泄力' : '转动手腕收线 · 停手泄力')
      : (state.holding ? '收线中 · 松开左键泄力' : '按住左键收线 · 松开左键泄力'));
  }
}

function startHold(fromController = false): void {
  if ((!fromController && !state.pointerLocked && !state.compatMode) || state.spotId === null || state.phase !== 'FIGHTING' || state.holding) {
    return;
  }
  state.holding = true;
  void audio.play('click-2.ogg', { group: 'game', volume: 0.5 });
  socket.send({ type: 'REEL_START' });
  scene.setReeling(true);
  updateFightUi();
  updateLiveHints(serverNow());
}

function stopHold(): void {
  if (!state.holding) {
    return;
  }
  state.holding = false;
  if (state.phase === 'FIGHTING') {
    socket.send({ type: 'REEL_STOP' });
  }
  scene.setReeling(false);
  updateFightUi();
  updateLiveHints(serverNow());
}

function cancelGestureIfAny(): void {
  if (!state.gesture?.active) {
    return;
  }
  stopSwingFrame();
  state.gesture = null;
  scene.cancelCharge();
  updateGestureHud();
  updateLiveHints(serverNow());
}

function finishSwingGesture(): void {
  const gesture = state.gesture;
  if (!gesture?.active) {
    return;
  }
  stopSwingFrame();
  state.gesture = null;
  state.lastGesturePower = gesture.power;
  const catalog = state.catalog;
  if (!catalog || !state.spotId) {
    scene.cancelCharge();
    updateGestureHud();
    return;
  }
  const minPower = catalog.castMinPowerPermille / 1000;
  if (gesture.power < minPower) {
    scene.cancelCharge();
    updateGestureHud();
    showToast('挥竿幅度太小，鱼线没能甩出去。按住左键再挥动得更大一些。', 'warn', 2600);
    return;
  }
  const powerPermille = clamp(Math.round(gesture.power * 1000), catalog.castMinPowerPermille, 1000);
  const actualPower = powerPermille / 1000;
  const lastCast: LastCast = {
    powerPermille,
    distanceMeters: distanceForPower(actualPower),
    rarityBonus: rarityBonusForPower(actualPower),
  };
  scene.releaseCast(actualPower);
  state.lastCast = lastCast;
  state.pendingAction = 'CAST';
  updateGestureHud();
  void audio.play('cast-whoosh.mp3', { group: 'game', volume: 0.85 });
  if (!socket.send({ type: 'CAST', spotId: state.spotId, powerPermille })) {
    state.pendingAction = null;
    state.lastCast = null;
    scene.cancelCharge();
    scene.setFishingPhase('idle');
    updateGestureHud();
    updateLiveHints(serverNow());
    showToast('连接暂时断开，鱼线没能甩出去。', 'warn', 2600);
    return;
  }
  updateLiveHints(serverNow());
}

// ---------------------------------------------------------------------------
// Modals: catch, tackle workshop, angler directory
// ---------------------------------------------------------------------------

function openModal(kind: 'shop' | 'anglers' | 'pk'): void {
  if (!state.player) {
    return;
  }
  if (state.cinematic) {
    showToast('正在把鱼拉出水面，稍等一下。', 'info', 1800);
    return;
  }
  if (state.phase !== 'IDLE' || state.pendingAction !== null) {
    showToast('请先完成这一竿，再打开面板。', 'warn');
    return;
  }
  resetMovement();
  scene.exitPointerLock();
  state.modal.kind = kind;
  renderModal();
  if (kind === 'anglers') {
    void refreshAnglers(true);
  }
  if (kind === 'shop') {
    void loadRechargePacks();
  }
}

function closeModal(): void {
  if (state.modal.kind === null) {
    return;
  }
  const wasCatch = state.modal.kind === 'catch';
  const wasPk = state.modal.kind === 'pk';
  state.modal.kind = null;
  state.catchResult = null;
  renderModal();
  // The landed fish disappears with the summary; the rod is ready for the next swing.
  if (wasCatch) {
    state.lastCast = null;
    state.lastGesturePower = 0;
    scene.setFishingPhase('idle');
    updateGestureHud();
    void resumeLookAfterCatch();
  }
  if (wasPk) {
    state.pk.result = null;
    showLobbyView();
    void refreshPkHistory();
  }
  applyMoveInput();
  maybeShowPkResult();
}

function renderModal(): void {
  const root = byId('modal-root');
  const kind = state.modal.kind;
  let html = '';
  if (kind === 'catch' && state.catchResult) {
    html = catchModalHtml(state.catchResult);
  } else if (kind === 'shop') {
    html = shopModalHtml();
  } else if (kind === 'anglers') {
    html = buildAnglersModalHtml();
  } else if (kind === 'pk') {
    html = pkResultModalHtml();
  }
  root.innerHTML = html;
  updatePointerOverlay();
  if (html) {
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && root.contains(active)) {
        return;
      }
      const target = root.querySelector<HTMLElement>('[data-autofocus]')
        ?? root.querySelector<HTMLElement>('.modal-panel button:not([disabled])');
      target?.focus({ preventScroll: true });
    });
  }
}

function fishArtSvg(color: string, name: string): string {
  return `<svg class="catch-svg" viewBox="0 0 340 190" role="img" aria-label="${esc(name)}">
    <defs>
      <linearGradient id="catchFishBody" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#fff1cf"/>
        <stop offset=".42" stop-color="${esc(color)}"/>
        <stop offset="1" stop-color="#123e51"/>
      </linearGradient>
    </defs>
    <circle cx="38" cy="66" r="7" fill="${esc(color)}" opacity=".4"/>
    <circle cx="62" cy="35" r="3.5" fill="#fff5df" opacity=".55"/>
    <circle cx="287" cy="57" r="4.5" fill="${esc(color)}" opacity=".45"/>
    <path d="M74 95 C116 30 228 34 277 85 C226 146 116 151 76 99 L30 136 L47 88 L25 48 Z" fill="url(#catchFishBody)" stroke="${esc(color)}" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M133 55 C155 21 198 20 215 53 C185 64 158 67 133 55Z" fill="#ffffff" opacity=".26"/>
    <path d="M145 119 C167 147 195 149 213 119 C191 112 166 112 145 119Z" fill="#052c3b" opacity=".38"/>
    <path d="M168 79 C181 69 197 69 208 79 C195 87 180 88 168 79Z" fill="none" stroke="#ffffff" stroke-width="2.5" opacity=".52"/>
    <circle cx="231" cy="85" r="9" fill="#fff7e4"/>
    <circle cx="233" cy="86" r="4.5" fill="#092632"/>
    <path d="M245 108 C255 104 264 103 275 104" fill="none" stroke="#fff4dd" stroke-width="2.2" stroke-linecap="round" opacity=".62"/>
    <path d="M100 99 C113 73 134 63 153 68 M102 107 C115 127 136 131 151 125" fill="none" stroke="#fff3dc" stroke-width="2.2" stroke-linecap="round" opacity=".38"/>
    <path d="M46 134c10-5 17-5 26 0s16 5 25 0M264 32c8-4 14-4 21 0s12 4 19 0" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" opacity=".3"/>
  </svg>`;
}

/** Fish species that have a painted reference illustration under public/assets/images/fish. */
const FISH_PHOTOS = new Set([
  'crucian', 'green_bass', 'orange_carp', 'amber_koi', 'star_koi', 'silver_king',
  'bluefin_tuna', 'ghost_cod', 'moon_eel', 'emerald_parrot', 'blue_grouper', 'coral_giant',
]);

function fishPhotoHtml(fishId: string, name: string, color: string): string {
  if (!FISH_PHOTOS.has(fishId)) {
    return fishArtSvg(color, name);
  }
  const base = import.meta.env.BASE_URL || '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `<img class="catch-photo" src="${prefix}assets/images/fish/${fishId}.webp" alt="${esc(name)} 的参考插画" loading="lazy" decoding="async" />`;
}

function catchModalHtml(result: CaughtMessage): string {
  const info = rarityInfo(result.fish.rarity);
  const glow = hexToRgba(info.color, 0.22);
  const subtitle = result.personalBest
    ? '刷新了你的最大渔获纪录。这条鱼，会记得今天。'
    : '稳稳收入鱼篓。下一竿，也许可以再甩远一点。';
  const art = fishPhotoHtml(result.fish.fishId, result.fish.name, info.color);
  return `<div class="modal-backdrop" data-action="modal-backdrop">
    <section class="modal-panel catch-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" style="--rarity-color:${esc(info.color)};--rarity-glow:${glow}">
      <div class="catch-topline">
        <span class="eyebrow">${result.personalBest ? 'NEW RECORD · 新纪录' : 'CATCH OF THE DAY · 今日渔获'}</span>
        <button class="icon-btn" type="button" data-action="close-modal" aria-label="关闭渔获弹窗">${icon('close')}</button>
      </div>
      <div class="catch-art${FISH_PHOTOS.has(result.fish.fishId) ? ' has-photo' : ''}">${art}</div>
      <span class="catch-rarity">${esc(info.label)} · ${esc(RARITY_EN[result.fish.rarity] ?? result.fish.rarity)}</span>
      <div class="catch-cast">${icon('sparkles')}远投 ${result.castDistanceMeters.toFixed(1)} 米 · 远投稀有加成 +${Math.round(result.castRarityBonus * 100)}%</div>
      <h2 id="modal-title" class="catch-name">${esc(result.fish.name)}</h2>
      <p class="catch-sub">${subtitle}</p>
      <div class="catch-stats">
        <div class="catch-stat"><small>重量</small><strong>${formatWeightGrams(result.fish.weightGrams)}</strong></div>
        <div class="catch-stat catch-stat-gold"><small>售价</small><strong>+${formatInt(result.valueCoins)} 金币</strong></div>
        <div class="catch-stat"><small>累计渔获</small><strong>${formatInt(result.player.totalCatches)} 条</strong></div>
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" type="button" data-action="close-modal" data-autofocus>继续垂钓</button>
        <button class="btn btn-primary" type="button" data-action="open-shop-from-catch">去渔具工坊${icon('arrowRight')}</button>
      </div>
    </section>
  </div>`;
}

function itemStats(item: ItemDef): string[] {
  if (item.slot === 'ROD') {
    return [`收线力 ×${item.power.toFixed(2)}`, `幸运 +${Math.round(item.luck * 100)}%`];
  }
  if (item.slot === 'LINE') {
    return [`稳定性 +${Math.round(item.stability * 100)}%`, `提竿窗口 +${item.strikeBonusMs} ms`];
  }
  return [`幸运 +${Math.round(item.luck * 100)}%`, `诱鱼速度 ×${item.biteSpeed.toFixed(2)}`];
}

function shopModalHtml(): string {
  const { player, catalog } = state;
  if (!player || !catalog) {
    return '';
  }
  const filter = state.modal.shopFilter;
  const slotItems = catalog.items.filter((item) => item.slot === filter).sort((a, b) => a.price - b.price);
  const equippedId = slotOfEquipped(player, filter);
  const equippedStrip = (['ROD', 'LINE', 'BAIT'] as Slot[]).map((slot) => {
    const item = itemById(slotOfEquipped(player, slot));
    return `<span class="equipped-chip"><span aria-hidden="true">${slotIcon(slot)}</span><span>${SLOT_LABELS[slot]} <b>${esc(item?.name ?? '—')}</b></span></span>`;
  }).join('');
  const slotTabs = (['ROD', 'LINE', 'BAIT'] as Slot[]).map((slot) =>
    `<button class="slot-tab${filter === slot ? ' is-active' : ''}" type="button" role="tab" aria-selected="${filter === slot}" data-action="shop-filter" data-slot="${slot}"><span aria-hidden="true">${slotIcon(slot)}</span>${SLOT_LABELS[slot]}<span style="opacity:.6">${catalog.items.filter((item) => item.slot === slot).length}</span></button>`).join('');

  const cards = slotItems.map((item, index) => {
    const info = rarityInfo(item.rarity);
    const owned = player.inventory.includes(item.id);
    const equipped = item.id === equippedId;
    const tier = ['初始', '进阶', '大师'][index] ?? '装备';
    const stats = itemStats(item).map((stat) => `<li>${esc(stat)}</li>`).join('');
    let buttonHtml: string;
    if (equipped) {
      buttonHtml = `<button class="btn btn-equipped" type="button" disabled>${icon('check')}装备中</button>`;
    } else if (owned) {
      buttonHtml = `<button class="btn btn-equip" type="button" data-action="equip" data-item-id="${esc(item.id)}">装备</button>`;
    } else if (player.coins < item.price) {
      buttonHtml = `<button class="btn" type="button" disabled>金币不足 · 还差 ${formatInt(item.price - player.coins)}</button>`;
    } else {
      buttonHtml = `<button class="btn btn-buy" type="button" data-action="buy" data-item-id="${esc(item.id)}">购买 · ${formatInt(item.price)} 金币</button>`;
    }
    return `<article class="item-card${equipped ? ' is-equipped' : ''}${owned ? ' is-owned' : ''}" style="--rarity-color:${esc(info.color)};--item-glow:${hexToRgba(info.color, 0.17)}">
      <div class="item-top"><span class="item-glyph" aria-hidden="true">${slotIcon(item.slot)}</span><span class="item-tier">${tier}</span></div>
      <h3 class="item-name">${esc(item.name)}</h3>
      <div class="item-rarity">${esc(info.label)} · ${esc(RARITY_EN[item.rarity] ?? item.rarity)}</div>
      <p class="item-desc">${esc(item.description)}</p>
      <ul class="item-stats">${stats}</ul>
      ${buttonHtml}
    </article>`;
  }).join('');

  return `<div class="modal-backdrop" data-action="modal-backdrop">
    <section class="modal-panel wide shop-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div class="modal-head">
        <div><span class="mini-label">TACKLE WORKSHOP</span><h2 id="modal-title">渔具工坊</h2><p>三件装备，各司其职。选一件顺手的，然后把下一竿甩得更远。</p></div>
        <button class="icon-btn" type="button" data-action="close-modal" aria-label="关闭渔具工坊" data-autofocus>${icon('close')}</button>
      </div>
      <div class="shop-summary">
        <span class="shop-wallet">${icon('coin')}${formatInt(player.coins)}<small>金币</small></span>
        <div class="equipped-strip">${equippedStrip}</div>
      </div>
      <div class="slot-tabs" role="tablist" aria-label="装备部位">${slotTabs}</div>
      <div class="shop-grid">${cards}</div>
      <div class="shop-recharge">
        <div class="mini-label">COIN PACKS · 沙箱支付</div>
        <div class="recharge-grid" id="recharge-grid"><span class="recharge-hint">正在读取商品…</span></div>
      </div>
      <div class="shop-foot">
        <span>${icon('shield')}装备永久使用，不消耗、不损坏。购买后可在「我的钓具」中随时更换。</span>
        <span>垂钓中不能购买或更换装备</span>
      </div>
    </section>
  </div>`;
}

// ---------------------------------------------------------------------------
// Sandbox coin packs (orders API)
// ---------------------------------------------------------------------------

interface ShopSku {
  id: string;
  title: string;
  priceCents: number;
  grantCoins: number;
}

async function loadRechargePacks(): Promise<void> {
  const grid = document.getElementById('recharge-grid');
  if (!grid || !state.player) {
    return;
  }
  try {
    const skus = await api<ShopSku[]>('/api/shop/skus');
    grid.innerHTML = skus.map((sku) => `
      <button class="recharge-card" type="button" data-sku="${esc(sku.id)}">
        <span class="recharge-title">${esc(sku.title)}</span>
        <span class="recharge-price">¥${(sku.priceCents / 100).toFixed(2)}</span>
        <span class="recharge-grant">+${formatInt(sku.grantCoins)} 金币</span>
      </button>`).join('');
    grid.querySelectorAll<HTMLButtonElement>('[data-sku]').forEach((button) => {
      button.addEventListener('click', () => { void purchasePack(button.dataset.sku ?? '', button); });
    });
  } catch (error) {
    grid.innerHTML = `<span class="recharge-hint">商品加载失败：${esc(error instanceof Error ? error.message : '未知错误')}</span>`;
  }
}

async function purchasePack(skuId: string, button: HTMLButtonElement): Promise<void> {
  if (!skuId || !state.player) {
    return;
  }
  button.disabled = true;
  try {
    const key = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`).slice(0, 64);
    const order = await api<{ id: number }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ skuId, idempotencyKey: key }),
    });
    const paid = await api<{ order: { status: string; title: string } }>(`/api/orders/${order.id}/pay`, { method: 'POST' });
    const skus = await api<ShopSku[]>('/api/shop/skus');
    const sku = skus.find((candidate) => candidate.id === skuId);
    if (sku) {
      state.player.coins += sku.grantCoins;
    }
    showToast(`沙箱支付成功：${paid.order.title} 已到账`, 'success', 3600);
    renderModal();
    void loadRechargePacks();
  } catch (error) {
    showToast(error instanceof Error ? error.message : '支付失败，请稍后再试。', 'warn');
    button.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Toasts, overlays and incoming events
// ---------------------------------------------------------------------------

function showToast(message: string, tone: Tone = 'info', duration = 3200): void {
  const root = byId('toast-root');
  const toast = document.createElement('div');
  toast.className = `toast toast-${tone}`;
  const mark = document.createElement('span');
  mark.className = 'toast-mark';
  mark.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.textContent = message;
  toast.append(mark, text);
  root.appendChild(toast);
  while (root.childElementCount > 3) {
    root.firstElementChild?.remove();
  }
  window.setTimeout(() => {
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 220);
  }, Math.max(900, duration));
}

function showConnectionOverlay(message: string): void {
  setText(byId('connection-text'), message);
  byId('connection-overlay').classList.remove('is-hidden');
}

function hideConnectionOverlay(): void {
  byId('connection-overlay').classList.add('is-hidden');
}

function handleSocketStatus(status: SocketStatus): void {
  if (!state.token) {
    return;
  }
  if (status === 'connecting') {
    showConnectionOverlay('正在连接渔港…');
  } else if (status === 'open') {
    showConnectionOverlay('已连上渔港，正在核对你的渔夫档案…');
  } else if (status === 'reconnecting') {
    cancelCatchPresentation();
    stopSwingFrame();
    state.playTimeRunning = false;
    state.holding = false;
    state.compatMode = false;
    state.pendingAction = null;
    state.fighting = null;
    state.phase = 'IDLE';
    state.castEndsAtMs = 0;
    state.biteDeadlineAtMs = 0;
    state.gesture = null;
    state.lastCast = null;
    scene.setReeling(false);
    scene.setFishingPhase('idle');
    scene.cancelCharge();
    scene.exitPointerLock();
    if (state.modal.kind !== null) {
      state.modal.kind = null;
      state.catchResult = null;
      renderModal();
    }
    if (state.spotId) {
      renderHudPhase();
    }
    updatePointerOverlay();
    showConnectionOverlay('海风有点大，正在重新连接…');
  }
}

function handleAuthOk(message: Incoming): void {
  if (!state.token) {
    return;
  }
  updatePlayer(message.player as Player);
  state.catalog = message.catalog as Catalog;
  state.anglers = null;
  state.anglersLoaded = false;
  state.spotId = null;
  state.playTimeRunning = true;
  state.playTimeSyncPerf = performance.now();
  state.modal.kind = null;
  state.catchResult = null;
  state.gesture = null;
  state.lastCast = null;
  state.pendingAction = null;
  state.fighting = null;
  state.holding = false;
  state.phase = 'IDLE';
  state.pointerLocked = false;
  state.compatMode = false;
  state.spotEngaged = false;
  const catalog = state.catalog;
  scene.configureCast(catalog.castMinPowerPermille, catalog.castMinDistanceMeters, catalog.castMaxDistanceMeters);
  setAuthBusy(false);
  byId('auth-error').textContent = '';
  byId('auth-screen').classList.add('is-hidden');
  byId('game-shell').classList.remove('is-hidden');
  hideConnectionOverlay();
  renderModal();
  showLobbyView();
  renderHeader();
  void refreshAnglers();
}

function handlePrivateState(message: Incoming): void {
  if (message.phase === 'CASTING') {
    state.phase = 'CASTING';
    state.castEndsAtMs = Number(message.castEndsAtMs ?? 0);
    state.biteDeadlineAtMs = 0;
    state.pendingAction = null;
    state.fighting = null;
    state.holding = false;
    state.gesture = null;
    const prev = state.lastCast;
    state.lastCast = {
      powerPermille: Number(message.powerPermille ?? prev?.powerPermille ?? 0),
      distanceMeters: Number(message.castDistanceMeters ?? prev?.distanceMeters ?? distanceForPower(0)),
      rarityBonus: Number(message.castRarityBonus ?? prev?.rarityBonus ?? 0),
    };
    state.lastGesturePower = state.lastCast.powerPermille / 1000;
    scene.setReeling(false);
    scene.setFishingPhase('casting');
    renderHudPhase();
  } else if (message.phase === 'BITE') {
    state.phase = 'BITE';
    state.biteDeadlineAtMs = Number(message.biteDeadlineAtMs ?? 0);
    state.castEndsAtMs = 0;
    state.pendingAction = null;
    state.holding = false;
    void audio.play('bubbles.ogg', { group: 'game', volume: 0.75, offset: 0.2, duration: 1.1 });
    scene.setFishingPhase('bite');
    renderHudPhase();
  }
}

function handleFightStart(message: Incoming): void {
  state.phase = 'FIGHTING';
  state.fighting = {
    fish: message.fish as Fish,
    tension: Number(message.tension ?? 0),
    progress: Number(message.progress ?? 0),
    reeling: false,
  };
  state.holding = false;
  state.pendingAction = null;
  state.biteDeadlineAtMs = 0;
  state.gesture = null;
  scene.setFishingPhase('fighting');
  scene.setReeling(false);
  scene.setHookedFish(message.fish as Fish);
  scene.setFightProgress(0);
  renderHudPhase();
}

function handleFightTick(message: Incoming): void {
  if (!state.fighting || state.phase !== 'FIGHTING') {
    return;
  }
  state.fighting.tension = Number(message.tension ?? state.fighting.tension);
  state.fighting.progress = Number(message.progress ?? state.fighting.progress);
  state.fighting.reeling = Boolean(message.reeling);
  scene.setFightProgress(state.fighting.progress);
  updateFightUi();
  updateLiveHints(serverNow());
}

function handleCaught(message: Incoming): void {
  const result = message as unknown as CaughtMessage;
  void audio.play('success.mp3', { group: 'game', volume: 0.9 });
  state.pendingAction = null;
  state.holding = false;
  state.fighting = null;
  state.gesture = null;
  state.phase = 'IDLE';
  state.castEndsAtMs = 0;
  state.biteDeadlineAtMs = 0;
  state.readyAtMs = Number(result.readyAtMs ?? serverNow());
  state.lastCast = {
    powerPermille: result.castPowerPermille,
    distanceMeters: result.castDistanceMeters,
    rarityBonus: result.castRarityBonus,
  };
  state.lastGesturePower = result.castPowerPermille / 1000;
  updatePlayer(result.player);
  state.catchResult = result;
  scene.setReeling(false);
  scene.beginCatchShow(result.fish);
  scene.exitPointerLock();
  resetMovement();
  state.cinematic = true;
  state.modal.kind = null;
  renderHeader();
  renderHudPhase();
  updatePointerOverlay();
  const token = ++catchPresentationToken;
  if (catchPresentationTimer !== null) {
    window.clearTimeout(catchPresentationTimer);
  }
  catchPresentationTimer = window.setTimeout(() => {
    catchPresentationTimer = null;
    if (token !== catchPresentationToken) {
      return;
    }
    state.cinematic = false;
    state.modal.kind = 'catch';
    renderModal();
    updatePointerOverlay();
  }, CATCH_PRESENTATION_MS);
  void refreshAnglers();
}

function handleEscaped(message: Incoming): void {
  void audio.play('toggle-2.ogg', { group: 'game', volume: 0.7 });
  state.pendingAction = null;
  state.holding = false;
  state.fighting = null;
  state.gesture = null;
  state.phase = 'IDLE';
  state.castEndsAtMs = 0;
  state.biteDeadlineAtMs = 0;
  state.readyAtMs = Number(message.readyAtMs ?? serverNow());
  state.lastCast = null;
  state.lastGesturePower = 0;
  scene.setReeling(false);
  scene.playEscape();
  renderHudPhase();
  updatePointerOverlay();
  showToast(String(message.message ?? '鱼儿溜走了，再甩一竿吧。'), 'warn', 3600);
}

function handlePlayerUpdate(message: Incoming): void {
  if (message.player) {
    updatePlayer(message.player as Player);
    renderHeader();
  }
  if (typeof message.notice === 'string' && message.notice.length > 0) {
    showToast(message.notice, 'success', 3000);
  }
  if (state.modal.kind === 'shop') {
    renderModal();
  }
  if (state.spotId === null && document.body.dataset.view === 'lobby') {
    renderLobby(true);
  }
  void refreshAnglers();
}

function handlePlayTime(message: Incoming): void {
  if (!state.player) {
    return;
  }
  state.player.playTimeSeconds = Number(message.playTimeSeconds ?? state.player.playTimeSeconds);
  state.playTimeSyncPerf = performance.now();
  lastTimePaint = 0;
  updateTimeDisplay(performance.now());
}

function handleError(message: Incoming): void {
  const code = String(message.code ?? 'ERROR');
  const text = String(message.message ?? '操作没有成功，请稍后再试。');
  if (code === 'AUTH_FAILED' || code === 'AUTH_REQUIRED') {
    socket.disconnect();
    resetToAuth(text);
    return;
  }
  const hadPendingCast = state.pendingAction === 'CAST';
  state.pendingAction = null;
  if (hadPendingCast) {
    state.lastCast = null;
    state.lastGesturePower = 0;
    state.gesture = null;
    scene.cancelCharge();
    scene.setFishingPhase('idle');
    updateGestureHud();
  }
  const warningCodes = ['COOLDOWN', 'TOO_EARLY', 'NOT_READY', 'SPOT_LOCKED', 'CAST_TOO_SOFT', 'INVALID_CAST_POWER', 'SPOT_NOT_FOUND'];
  showToast(text, warningCodes.includes(code) ? 'warn' : 'error', 3400);
  if (state.spotId === null && document.body.dataset.view === 'lobby') {
    renderLobby(true);
  }
  if (state.spotId !== null) {
    renderHudPhase();
    updatePointerOverlay();
  }
}

function handleKicked(message?: string): void {
  socket.disconnect();
  resetToAuth(message || '你的账号在另一个窗口登录了，本窗口已断开。');
}

function handleServerMessage(message: Incoming): void {
  if (typeof message.serverTimeMs === 'number' && Number.isFinite(message.serverTimeMs)) {
    state.clockOffsetMs = message.serverTimeMs - Date.now();
  }
  switch (message.type) {
    case 'AUTH_OK':
      handleAuthOk(message);
      break;
    case 'STATE':
      handlePrivateState(message);
      break;
    case 'FIGHT_START':
      handleFightStart(message);
      break;
    case 'FIGHT_TICK':
      handleFightTick(message);
      break;
    case 'CAUGHT':
      handleCaught(message);
      break;
    case 'ESCAPED':
      handleEscaped(message);
      break;
    case 'PLAYER_UPDATE':
      handlePlayerUpdate(message);
      break;
    case 'PLAY_TIME':
      handlePlayTime(message);
      break;
    case 'ERROR':
      handleError(message);
      break;
    case 'KICKED':
      handleKicked(message.message);
      break;
    case 'PK_ROOM_STATE':
      handlePkRoomState(message);
      break;
    case 'PK_ROOM_CLOSED':
      handlePkRoomClosed(message);
      break;
    case 'PK_MATCH_START':
      handlePkMatchStart(message);
      break;
    case 'PK_TICK':
      handlePkTick(message);
      break;
    case 'PK_RESULT':
      handlePkResult(message);
      break;
    default:
      break;
  }
  maybeShowPkResult();
}

// ---------------------------------------------------------------------------
// Motion controller bridge (phone -> PC receiver ws?role=game -> game commands)
// ---------------------------------------------------------------------------
// 控制器 PC 服务（controller/pc-receiver-demo/server.py）识别出 cast / lift / reel 后
// 通过 ws?role=game 推给本页面。这里把动作事件翻译成与鼠标输入相同的游戏指令：
//   cast → CAST{spotId, powerPermille}（力度取 detail.power_permille）
//   lift → STRIKE（只在 BITE 窗口内）
//   reel phase=start/stop → REEL_START / REEL_STOP（FIGHTING 时按住 / 松开）
// 对接说明见 docs/hardware/game-integration.md。

const controllerState = {
  linkUp: false,          // 游戏页面 ↔ 控制器服务 的 WebSocket 是否已连上
  phoneConnected: false,  // 手机是否已连到控制器服务
  device: null as string | null,
  lastEvent: null as { name: string; phase: string | null; at: number } | null,
};
let controllerBridge: ControllerBridge | null = null;

/** HUD 输入状态栏上的体感状态；未连接时返回 null（沿用原来的鼠标文案） */
function controllerInputLabel(): string | null {
  if (!controllerState.linkUp) {
    return null;
  }
  return controllerState.phoneConnected ? '体感手柄在线' : '体感手柄 · 等待手机';
}

function updateControllerButton(): void {
  const button = byId('btn-controller');
  button.classList.toggle('is-connected', controllerState.linkUp);
  button.setAttribute('aria-pressed', String(controllerState.linkUp));
  setText(button.querySelector<HTMLElement>('.btn-label'), controllerState.linkUp ? '体感已连接' : '体感手柄');
  if (controllerBridge) {
    button.title = controllerState.linkUp
      ? `体感手柄已连接${controllerState.device ? `（${controllerState.device}）` : ''} · 点击断开`
      : `点击连接体感手柄（${controllerBridge.endpoint}）`;
  }
}

function connectController(url?: string): void {
  if (!controllerBridge) {
    controllerBridge = new ControllerBridge({
      onLinkChange: handleControllerLinkChange,
      onStatus: handleControllerStatus,
      onEvent: handleControllerEvent,
    }, url ?? defaultControllerUrl());
  }
  controllerBridge.connect(url);
  updateControllerButton();
  updatePointerOverlay();
  updateLiveHints(serverNow());
}

function disconnectController(): void {
  controllerBridge?.disconnect();
  updateControllerButton();
  updatePointerOverlay();
  updateLiveHints(serverNow());
}

function toggleController(): void {
  if (controllerBridge?.active) {
    disconnectController();
    showToast('已断开体感手柄。', 'info', 2000);
  } else {
    connectController();
    showToast(`正在连接体感手柄…（${controllerBridge?.endpoint ?? defaultControllerUrl()}）`, 'info', 2400);
  }
}

function handleControllerLinkChange(up: boolean): void {
  controllerState.linkUp = up;
  if (!up) {
    controllerState.phoneConnected = false;
    controllerState.device = null;
    // 联机中断时松开收线，避免游戏一直停在 REEL_START
    if (state.holding) {
      stopHold();
    }
  } else if (controllerBridge) {
    showToast(`体感手柄已连接（${controllerBridge.endpoint}）`, 'success', 2400);
  }
  updateControllerButton();
  updatePointerOverlay();
  updateLiveHints(serverNow());
}

function handleControllerStatus(status: ControllerStatusMessage): void {
  controllerState.phoneConnected = status.phoneConnected;
  controllerState.device = status.device;
  updateControllerButton();
  updateLiveHints(serverNow());
}

function controllerPowerPermille(event: ControllerEventMessage): number {
  const minPermille = state.catalog?.castMinPowerPermille ?? 120;
  const raw = Number(event.detail.power_permille);
  if (Number.isFinite(raw) && raw > 0) {
    return clamp(Math.round(raw), minPermille, 1000);
  }
  return Math.max(minPermille, 600); // 没有 power_permille 的事件（旧版控制器 / ML 事件）用中等力度兜底
}

function handleControllerCast(event: ControllerEventMessage): void {
  if (!state.spotId || state.cinematic) {
    return;
  }
  // 渔获结算弹窗打开时，挥一下手机 = 点「继续垂钓」
  if (state.modal.kind === 'catch') {
    closeModal();
    return;
  }
  if (state.modal.kind !== null) {
    return;
  }
  if (state.phase !== 'IDLE' || state.pendingAction !== null || state.gesture?.active) {
    return;
  }
  if (serverNow() < state.readyAtMs) {
    return;
  }
  // 复用鼠标甩竿的收尾路径（校验、落点预览、动画、发送 CAST 都在 finishSwingGesture）
  const powerPermille = controllerPowerPermille(event);
  const power = powerPermille / 1000;
  stopSwingFrame();
  state.gesture = {
    active: true,
    phase: 'outbound',
    sumX: 0,
    sumY: 0,
    peakPx: 0,
    power,
    recoilStartedAtMs: 0,
  };
  state.lastGesturePower = power;
  state.lastCast = null;
  scene.setCastCharge(power, true);
  updateGestureHud();
  finishSwingGesture();
}

function handleControllerLift(): void {
  if (!state.spotId || state.modal.kind !== null || state.cinematic) {
    return;
  }
  if (state.pendingAction !== null || state.phase !== 'BITE') {
    return;
  }
  const now = serverNow();
  if (now > state.biteDeadlineAtMs) {
    return;
  }
  if (socket.send({ type: 'STRIKE' })) {
    state.pendingAction = 'STRIKE';
    updateLiveHints(now);
  }
}

function handleControllerReel(phase: string | null): void {
  if (!state.spotId || state.modal.kind !== null || state.cinematic || state.phase !== 'FIGHTING') {
    return;
  }
  if (phase === 'start') {
    startHold(true);
  } else if (phase === 'stop') {
    stopHold();
  }
}

function handleControllerEvent(event: ControllerEventMessage): void {
  controllerState.lastEvent = { name: event.name, phase: event.phase, at: Date.now() };
  if (event.name === 'cast') {
    handleControllerCast(event);
  } else if (event.name === 'lift') {
    handleControllerLift();
  } else if (event.name === 'reel') {
    handleControllerReel(event.phase);
  }
}

// ---------------------------------------------------------------------------
// Pointer-lock mouse input
// ---------------------------------------------------------------------------

function isUiInteractionTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(
    'button, a, input, select, textarea, [data-action], .topbar, .room-banner, .spot-anglers, .pointer-capture, .modal-backdrop',
  ));
}

function handleMouseMove(event: MouseEvent): void {
  if ((!state.pointerLocked && !state.compatMode) || state.modal.kind !== null || state.cinematic || !state.spotId) {
    return;
  }
  const dx = event.movementX || 0;
  const dy = event.movementY || 0;
  if (dx === 0 && dy === 0) {
    return;
  }
  if (state.gesture?.active) {
    const gesture = state.gesture;
    // While swinging, the view still follows the mouse but at a calmer ratio.
    if (state.pointerLocked) {
      scene.look(dx * SWING_LOOK_SENSITIVITY_RATIO, dy * SWING_LOOK_SENSITIVITY_RATIO);
    }
    if (gesture.phase === 'recoil') {
      updateLiveHints(serverNow());
      return;
    }
    gesture.sumX += dx;
    gesture.sumY += dy;
    const extent = Math.hypot(gesture.sumX, gesture.sumY);
    if (extent > gesture.peakPx) {
      gesture.peakPx = extent;
      gesture.power = clamp(extent / FULL_SWING_REFERENCE_PX, 0, 1);
    }
    state.lastGesturePower = gesture.power;
    scene.setCastCharge(gesture.power, true);
    byId('reticle').classList.toggle('is-charging', gesture.power >= minSwingPower());
    updateGestureHud();
    updateLiveHints(serverNow());
    if (gesture.power >= 1) {
      gesture.phase = 'recoil';
      gesture.recoilStartedAtMs = performance.now();
      startSwingFrame();
    }
  } else if (state.pointerLocked || !isUiInteractionTarget(event.target)) {
    scene.look(dx, dy);
  }
}

/**
 * Touch input: single finger drags to swing/reel, two fingers drag to look around.
 * Mouse input still flows through the PointerEvent wrappers unchanged.
 */
const activePointers = new Map<number, { x: number; y: number }>();
let touchLooking = false;

function handlePointerDown(event: PointerEvent): void {
  if (event.pointerType === 'touch') {
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (activePointers.size >= 2) {
      // Second finger cancels a pending swing and switches to camera look.
      touchLooking = true;
      state.gesture = null;
      scene.cancelCharge();
      updateLiveHints(serverNow());
      event.preventDefault();
      return;
    }
    event.preventDefault();
    handleMouseDown(event as unknown as MouseEvent);
    return;
  }
  handleMouseDown(event as unknown as MouseEvent);
}

function handlePointerMove(event: PointerEvent): void {
  if (event.pointerType === 'touch') {
    const previous = activePointers.get(event.pointerId);
    if (!previous) {
      return;
    }
    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    previous.x = event.clientX;
    previous.y = event.clientY;
    if (touchLooking || activePointers.size >= 2) {
      if (dx !== 0 || dy !== 0) {
        scene.look(dx, dy);
      }
      return;
    }
    event.preventDefault();
    if (dx !== 0 || dy !== 0) {
      handleMouseMove({ movementX: dx, movementY: dy, target: document.body } as unknown as MouseEvent);
    }
    return;
  }
  handleMouseMove(event as unknown as MouseEvent);
}

function handlePointerUp(event: PointerEvent): void {
  if (event.pointerType === 'touch') {
    activePointers.delete(event.pointerId);
    if (activePointers.size < 2) {
      touchLooking = false;
    }
  }
  handleMouseUp(event as unknown as MouseEvent);
}

function handleMouseDown(event: MouseEvent): void {
  if (event.button !== 0 || state.modal.kind !== null || state.cinematic || !state.spotId) {
    return;
  }
  if (!state.pointerLocked && (!state.compatMode || isUiInteractionTarget(event.target))) {
    return;
  }
  if (state.pendingAction !== null) {
    return;
  }
  const now = serverNow();
  if (state.phase === 'IDLE') {
    if (now < state.readyAtMs) {
      return;
    }
    event.preventDefault();
    state.gesture = {
      active: true,
      phase: 'outbound',
      sumX: 0,
      sumY: 0,
      peakPx: 0,
      power: 0,
      recoilStartedAtMs: 0,
    };
    state.lastGesturePower = 0;
    state.lastCast = null;
    scene.setCastCharge(0, true);
    updateGestureHud();
    updateLiveHints(now);
  } else if (state.phase === 'BITE') {
    if (now > state.biteDeadlineAtMs) {
      return;
    }
    event.preventDefault();
    if (socket.send({ type: 'STRIKE' })) {
      state.pendingAction = 'STRIKE';
      updateLiveHints(now);
    }
  } else if (state.phase === 'FIGHTING') {
    event.preventDefault();
    startHold();
  }
}

function handleMouseUp(event: MouseEvent): void {
  if (event.button !== 0) {
    return;
  }
  if (state.gesture?.active) {
    finishSwingGesture();
    return;
  }
  if (state.holding) {
    stopHold();
  }
}

// ---------------------------------------------------------------------------
// Event wiring and startup
// ---------------------------------------------------------------------------

function handleDocumentClick(event: MouseEvent): void {
  const rawTarget = event.target as Element | null;
  if (!rawTarget) {
    return;
  }
  const authModeTarget = rawTarget.closest<HTMLElement>('[data-auth-mode]');
  if (authModeTarget) {
    const nextMode = authModeTarget.dataset.authMode;
    if (nextMode === 'login' || nextMode === 'register') {
      setAuthMode(nextMode);
    }
    return;
  }
  const element = rawTarget.closest<HTMLElement>('[data-action]');
  if (!element) {
    return;
  }
  const action = element.dataset.action;
  if (action !== 'modal-backdrop') {
    audio.ui('click-1.ogg');
  }
  if (action === 'modal-backdrop') {
    if (event.target === element) {
      closeModal();
    }
    return;
  }
  switch (action) {
    case 'pk-mode': {
      const mode = element.dataset.mode === 'DUO_2V2' ? 'DUO_2V2' : 'SOLO_1V1';
      state.pk.mode = mode;
      renderPkArena();
      break;
    }
    case 'pk-create': {
      sendPk('PK_ROOM_CREATE', { mode: state.pk.mode });
      break;
    }
    case 'pk-start': {
      sendPk('PK_ROOM_START');
      break;
    }
    case 'pk-leave': {
      sendPk('PK_ROOM_LEAVE');
      state.pk.room = null;
      renderPkArena();
      break;
    }
    case 'enter-spot': {
      const spotId = element.dataset.spotId ?? '';
      enterSpot(spotId);
      break;
    }
    case 'lock-pointer':
      void requestLookLock();
      break;
    case 'leave-spot':
      if (state.phase !== 'IDLE' || state.pendingAction !== null) {
        showToast('这一竿还没结束，先把它收好再回大厅吧。', 'warn');
      } else {
        showLobbyView();
      }
      break;
    case 'open-shop':
      openModal('shop');
      break;
    case 'open-anglers':
      openModal('anglers');
      break;
    case 'close-modal':
      closeModal();
      break;
    case 'open-shop-from-catch':
      state.modal.kind = null;
      state.catchResult = null;
      state.lastCast = null;
      state.lastGesturePower = 0;
      scene.setFishingPhase('idle');
      updateGestureHud();
      state.modal.shopFilter = 'ROD';
      openModal('shop');
      break;
    case 'shop-filter': {
      const slot = element.dataset.slot;
      if (slot === 'ROD' || slot === 'LINE' || slot === 'BAIT') {
        state.modal.shopFilter = slot;
        renderModal();
      }
      break;
    }
    case 'buy':
    case 'equip': {
      const itemId = element.dataset.itemId;
      if (itemId && !socket.send({ type: action === 'buy' ? 'BUY' : 'EQUIP', itemId })) {
        showToast('连接暂时断开，操作没有发送出去。', 'warn');
      }
      break;
    }
    default:
      break;
  }
}

function trapModalFocus(event: KeyboardEvent): boolean {
  const panel = document.querySelector<HTMLElement>('.modal-panel');
  if (!panel) {
    return false;
  }
  const focusable = Array.from(panel.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )).filter((node) => node.offsetParent !== null);
  if (focusable.length === 0) {
    return false;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !panel.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
    event.preventDefault();
    first.focus();
  }
  return true;
}

// ---------------------------------------------------------------------------
// V0.4: walking along the shore (WASD / arrows, Shift to run)
// ---------------------------------------------------------------------------

const MOVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'ShiftLeft', 'ShiftRight',
]);
const heldKeys = new Set<string>();

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

function movementEnabled(): boolean {
  return Boolean(state.spotId)
    && state.modal.kind === null
    && !state.cinematic
    && (state.pointerLocked || state.compatMode);
}

function applyMoveInput(): void {
  if (!movementEnabled()) {
    scene.setMoveInput(0, 0, false);
    return;
  }
  const held = (...codes: string[]): boolean => codes.some((code) => heldKeys.has(code));
  const forward = (held('KeyW', 'ArrowUp') ? 1 : 0) - (held('KeyS', 'ArrowDown') ? 1 : 0);
  const strafe = (held('KeyD', 'ArrowRight') ? 1 : 0) - (held('KeyA', 'ArrowLeft') ? 1 : 0);
  const running = held('ShiftLeft', 'ShiftRight');
  scene.setMoveInput(forward, strafe, running);
}

function resetMovement(): void {
  heldKeys.clear();
  scene.setMoveInput(0, 0, false);
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && state.modal.kind !== null) {
    event.preventDefault();
    closeModal();
    return;
  }
  if (event.key === 'Tab' && state.modal.kind !== null) {
    trapModalFocus(event);
    return;
  }
  if (!isTypingTarget(event.target) && MOVE_KEYS.has(event.code)) {
    if (movementEnabled()) {
      heldKeys.add(event.code);
      if (event.code.startsWith('Arrow')) {
        event.preventDefault();
      }
      applyMoveInput();
    }
    return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && event.target === byId('pointer-capture')) {
    event.preventDefault();
    void requestLookLock();
  }
}

function handleKeyup(event: KeyboardEvent): void {
  if (!MOVE_KEYS.has(event.code)) {
    return;
  }
  heldKeys.delete(event.code);
  applyMoveInput();
}

function bindEvents(): void {
  installAudioUnlock();
  document.addEventListener('mouseover', (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest('.btn, .spot-card, .pk-mode')) {
      audio.ui('hover-1.ogg');
    }
  });
  byId<HTMLFormElement>('auth-form').addEventListener('submit', (event) => {
    void handleAuthSubmit(event);
  });
  byId<HTMLFormElement>('pk-join-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const code = byId<HTMLInputElement>('pk-code-input').value.trim().toUpperCase();
    if (!code) {
      showToast('先输入房间码。', 'warn');
      return;
    }
    sendPk('PK_ROOM_JOIN', { code });
  });
  byId('btn-logout').addEventListener('click', () => {
    void handleLogout();
  });
  byId('btn-controller').addEventListener('click', () => {
    toggleController();
  });
  byId('pointer-capture').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      void requestLookLock();
    }
  });
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('pointerdown', handlePointerDown, { passive: false });
  document.addEventListener('pointermove', handlePointerMove, { passive: false });
  document.addEventListener('pointerup', handlePointerUp);
  document.addEventListener('pointercancel', handlePointerUp);
  document.addEventListener('pointerlockchange', handlePointerLockChange);
  document.addEventListener('pointerlockerror', () => {
    enableCompatMode();
  });
  document.addEventListener('keydown', handleKeydown);
  document.addEventListener('keyup', handleKeyup);
  document.addEventListener('contextmenu', (event) => {
    if (state.pointerLocked) {
      event.preventDefault();
    }
  });
  window.addEventListener('blur', () => {
    resetMovement();
    cancelGestureIfAny();
    stopHold();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      resetMovement();
      cancelGestureIfAny();
      stopHold();
    }
  });
}

function tickUi(): void {
  updateTimeDisplay();
  if (state.spotId) {
    updateLiveHints(serverNow());
  }
  updatePkHud();
}

// ---------------------------------------------------------------------------
// V0.4 PK arena: rooms (code based), 30 second match, local score banner
// ---------------------------------------------------------------------------

function sendPk(type: string, payload: Record<string, unknown> = {}): void {
  const message = { type, ...payload };
  const sent = PK_LEGACY ? socket.send(message) : (pkSocket?.send(message) ?? false);
  if (!sent) {
    // The Netty channel may still be handshaking; fall back to the game socket so the
    // demo keeps working instead of dropping the click.
    if (!PK_LEGACY && socket.send(message)) {
      return;
    }
    showToast('PK 通道还没连上，稍等一下再试。', 'warn');
  }
}

function renderPkArena(): void {
  const pk = state.pk;
  const status = byId('pk-status');
  status.classList.toggle('is-live', Boolean(pk.match));
  if (pk.match) {
    status.textContent = pk.match.phase === 'COUNTDOWN' ? '准备中' : '比赛中';
  } else if (pk.room) {
    status.textContent = '房间等待中';
  } else {
    status.textContent = '未开始';
  }

  const inMatch = Boolean(pk.match);
  byId('pk-lobby-actions').classList.toggle('is-hidden', Boolean(pk.room) || inMatch);
  byId('pk-room-panel').classList.toggle('is-hidden', !pk.room || inMatch);

  document.querySelectorAll<HTMLElement>('[data-action="pk-mode"]').forEach((button) => {
    const active = button.dataset.mode === pk.mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });

  if (pk.room) {
    byId('pk-room-code').textContent = pk.room.code;
    byId('pk-room-mode').textContent = pk.room.mode === 'DUO_2V2' ? '2v2' : '1v1';
    const rows = pk.room.members.map((member) => {
      const team = member.team === 'B' ? 'B 队' : 'A 队';
      const flags = [
        member.host ? '房主' : '',
        member.bot ? '机器人' : '',
        member.connected === false ? '离线' : '',
      ].filter(Boolean).join(' · ');
      return `<div class="pk-member">
        <span class="pk-member-team${member.team === 'B' ? ' is-b' : ''}">${team}</span>
        <span>${esc(member.name)}</span>
        <span class="pk-member-flag">${esc(flags)}</span>
      </div>`;
    });
    byId('pk-room-members').innerHTML = rows.join('');
    const isHost = state.player?.username === pk.room.hostName;
    const startButton = document.querySelector<HTMLElement>('[data-action="pk-start"]');
    startButton?.classList.toggle('is-hidden', !isHost);
    byId('pk-room-hint').textContent = isHost
      ? '把房间码发给对手；空位会用机器人补齐，准备好就点「开始比赛」。'
      : '等房主点「开始比赛」，比赛开始后 30 秒内钓到的鱼都算分。';
  }
  renderPkHistory();
}

function renderPkHistory(): void {
  const target = byId('pk-history');
  const matches = state.pk.history;
  if (!Array.isArray(matches) || matches.length === 0) {
    target.innerHTML = '';
    return;
  }
  const rows = matches.slice(0, 3).map((match) => {
    const winner = match.winner as string | null;
    const mode = match.mode === 'DUO_2V2' ? '2v2' : '1v1';
    const label = winner === null ? '平局' : `${winner} 队胜`;
    return `<div class="pk-history-row">
      <span>${mode} · ${label}</span>
      <strong>${Number(match.scoreA ?? 0)} : ${Number(match.scoreB ?? 0)}</strong>
    </div>`;
  });
  target.innerHTML = `<span class="pk-history-title">最近对局</span>${rows.join('')}`;
}

async function refreshPkHistory(): Promise<void> {
  if (!state.token) {
    return;
  }
  try {
    const response = await fetch('/api/pk/history?limit=5', {
      headers: { Authorization: `Bearer ${state.token}` },
    });
    if (!response.ok) {
      return;
    }
    const body = await response.json() as { matches?: Array<Record<string, unknown>> };
    state.pk.history = Array.isArray(body.matches) ? body.matches : [];
    renderPkHistory();
  } catch {
    // The board is decorative; a failed refresh must not disturb the game.
  }
}

function handlePkRoomState(message: Incoming): void {
  state.pk.room = {
    code: String(message.code ?? ''),
    mode: String(message.mode ?? 'SOLO_1V1'),
    players: Number(message.players ?? 2),
    phase: String(message.phase ?? 'WAITING'),
    hostName: (message.hostName as string | null) ?? null,
    members: Array.isArray(message.members) ? message.members as PkMemberRow[] : [],
    canStart: Boolean(message.canStart),
  };
  renderPkArena();
}

function handlePkRoomClosed(message: Incoming): void {
  state.pk.room = null;
  state.pk.match = null;
  state.pk.pendingResult = false;
  renderPkArena();
  updatePkHud();
  const text = typeof message.message === 'string' ? message.message : '房间已关闭。';
  showToast(text, 'warn');
}

function bestPkSpot(): string | null {
  const catalog = state.catalog;
  if (!catalog) {
    return null;
  }
  const unlocked = catalog.spots.filter((spot) => (state.player?.totalCatches ?? 0) >= spot.minCatches);
  const pool = unlocked.length > 0 ? unlocked : catalog.spots.slice(0, 1);
  return [...pool].sort((a, b) => b.rareBonus - a.rareBonus)[0]?.id ?? null;
}

function handlePkMatchStart(message: Incoming): void {
  state.pk.match = {
    matchId: Number(message.matchId ?? 0),
    code: String(message.code ?? ''),
    mode: String(message.mode ?? 'SOLO_1V1'),
    phase: String(message.phase ?? 'COUNTDOWN'),
    startsAtMs: Number(message.startsAtMs ?? 0),
    endsAtMs: Number(message.endsAtMs ?? 0),
    myTeam: message.myTeam === 'B' ? 'B' : 'A',
    rows: Array.isArray(message.rows) ? message.rows as PkMemberRow[] : [],
  };
  state.pk.scores = { a: 0, b: 0 };
  state.pk.result = null;
  renderPkArena();
  updatePkHud();
  if (!state.spotId) {
    const spotId = bestPkSpot();
    if (spotId) {
      enterSpot(spotId);
    }
  }
  showToast('PK 开赛！30 秒内钓到的鱼都计入队伍总分。', 'success');
}

function handlePkTick(message: Incoming): void {
  state.pk.scores = {
    a: Number(message.scoreA ?? 0),
    b: Number(message.scoreB ?? 0),
  };
  updatePkHud();
}

function handlePkResult(message: Incoming): void {
  state.pk.result = {
    matchId: Number(message.matchId ?? 0),
    mode: String(message.mode ?? 'SOLO_1V1'),
    code: String(message.code ?? ''),
    winner: message.winner === 'A' || message.winner === 'B' ? message.winner : null,
    scoreA: Number(message.scoreA ?? 0),
    scoreB: Number(message.scoreB ?? 0),
    durationMs: Number(message.durationMs ?? 0),
    rows: Array.isArray(message.rows) ? message.rows as PkResultMessage['rows'] : [],
  };
  state.pk.match = null;
  state.pk.room = null;
  state.pk.scores = { a: state.pk.result.scoreA, b: state.pk.result.scoreB };
  renderPkArena();
  updatePkHud();
  void refreshPkHistory();
  if (state.phase === 'IDLE' && state.modal.kind === null && !state.cinematic) {
    openModal('pk');
  } else {
    state.pk.pendingResult = true;
  }
}

function maybeShowPkResult(): void {
  if (!state.pk.pendingResult || !state.pk.result) {
    return;
  }
  if (state.phase !== 'IDLE' || state.modal.kind !== null || state.cinematic) {
    return;
  }
  state.pk.pendingResult = false;
  openModal('pk');
}

function updatePkHud(): void {
  const hud = byId('pk-hud');
  const match = state.pk.match;
  if (!match) {
    hud.classList.add('is-hidden');
    return;
  }
  hud.classList.remove('is-hidden');
  hud.classList.toggle('is-live', match.phase !== 'COUNTDOWN');
  const now = serverNow();
  const countdown = Math.max(0, match.startsAtMs - now);
  const remaining = Math.max(0, match.endsAtMs - now);
  byId('pk-hud-timer').textContent = (countdown > 0 ? countdown : remaining) / 1000 < 10
    ? ((countdown > 0 ? countdown : remaining) / 1000).toFixed(1)
    : String(Math.ceil((countdown > 0 ? countdown : remaining) / 1000));
  byId('pk-hud-state').textContent = countdown > 0
    ? '准备'
    : match.phase === 'RUNNING' ? '剩余时间' : '结算中';
  byId('pk-hud-score-a').textContent = String(state.pk.scores.a);
  byId('pk-hud-score-b').textContent = String(state.pk.scores.b);
}

function pkResultModalHtml(): string {
  const result = state.pk.result;
  if (!result) {
    return '';
  }
  const winnerText = result.winner === null
    ? '平局'
    : `${result.winner} 队获胜`;
  const rows = result.rows.map((row) => {
    const winner = result.winner !== null && row.team === result.winner;
    return `<div class="pk-result-row${winner ? ' is-winner' : ''}">
      <span class="pk-member-team${row.team === 'B' ? ' is-b' : ''}">${row.team} 队</span>
      <span>${esc(row.name)}${row.bot ? '（机器人）' : ''} · ${row.catches} 条</span>
      <span class="pk-result-score">${row.value} 金币</span>
    </div>`;
  });
  return `<div class="modal-backdrop" data-action="modal-backdrop">
    <section class="modal-panel glass-dark" role="dialog" aria-modal="true" aria-labelledby="pk-result-title">
      <div class="modal-body">
        <span class="mini-label">PK RESULT · ${result.mode === 'DUO_2V2' ? '2V2' : '1V1'}</span>
        <h3 id="pk-result-title">${esc(winnerText)}</h3>
        <p class="modal-sub">${result.scoreA} : ${result.scoreB} · 房间 ${esc(result.code)}</p>
        <div class="pk-result-rows">${rows.join('')}</div>
        <div class="modal-actions">
          <button type="button" class="btn btn-primary" data-action="close-modal" data-autofocus>回到大厅</button>
        </div>
      </div>
    </section>
  </div>`;
}

/**
 * PWA: register the shell service worker in production builds only. The game still
 * needs the backend; the cache just makes repeat visits fast and installable.
 */
function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    return;
  }
  if (new URLSearchParams(window.location.search).has('nosw')) {
    return;
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => {
      console.info('离线缓存未启用', error);
    });
  });
}

function exposeTestApi(): void {
  const debugApi = {
    getViewAngles: () => scene.getViewAngles(),
    getSceneState: () => scene.getDebugState(),
    getSoundState: () => ({ ready: audio.isReady, muted: audio.isMuted }),
    getFishingState: () => ({
      spotId: state.spotId,
      phase: state.phase,
      holding: state.holding,
      pendingAction: state.pendingAction,
      pointerLocked: state.pointerLocked,
      compatMode: state.compatMode,
      gesture: state.gesture ? { ...state.gesture } : null,
      gesturePhase: state.gesture?.phase ?? null,
      sweetWindow: Boolean(state.gesture?.active && state.gesture.power >= SWING_SWEET_MIN),
      swingSensitivityRatio: SWING_LOOK_SENSITIVITY_RATIO,
      cinematic: state.cinematic,
      modalKind: state.modal.kind,
      lastGesturePower: state.lastGesturePower,
      lastCast: state.lastCast ? { ...state.lastCast } : null,
      ready: state.phase === 'IDLE' && state.pendingAction === null && serverNow() >= state.readyAtMs,
      anglersLoaded: state.anglersLoaded,
      anglerCount: state.anglers?.totalAnglers ?? 0,
    }),
    getStruggleProfiles: () => scene.getStruggleProfiles(),
    getControllerState: () => ({
      active: controllerBridge?.active ?? false,
      linkUp: controllerState.linkUp,
      phoneConnected: controllerState.phoneConnected,
      device: controllerState.device,
      endpoint: controllerBridge?.endpoint ?? null,
      lastEvent: controllerState.lastEvent ? { ...controllerState.lastEvent } : null,
    }),
  };
  (window as unknown as { __tideHarbor?: typeof debugApi }).__tideHarbor = debugApi;
}

function boot(): void {
  hydrateStaticIcons();
  const webglReady = scene.init();
  if (!webglReady) {
    document.body.classList.add('no-webgl');
  }
  exposeTestApi();
  registerServiceWorker();
  socket = new GameSocket({
    onMessage: handleServerMessage,
    onStatus: handleSocketStatus,
    onKicked: (message) => handleKicked(message),
  });
  setAuthMode('login');
  bindEvents();
  // ?controller=1 或 ?controller=wss://host:8443/ws 时自动连接体感手柄；默认不连（点顶栏按钮手动连）
  const controllerUrl = controllerUrlFromQuery(window.location.search);
  if (controllerUrl) {
    connectController(controllerUrl);
  }
  document.body.dataset.view = 'auth';
  const savedToken = readStoredToken();
  if (savedToken) {
    state.token = savedToken;
    showConnectionOverlay('正在回到渔港…');
    socket.connect(savedToken);
    connectPkSocket(savedToken);
  }
  window.setInterval(tickUi, 100);
  // Let the first frame paint, then fade the loading art away.
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      document.getElementById('boot-screen')?.classList.add('is-hidden');
    });
  });
}

boot();
