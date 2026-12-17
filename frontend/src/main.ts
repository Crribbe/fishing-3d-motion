import './styles.css';
import { HarborScene } from './scene';
import { ICON, icon, type IconName } from './icons';
import {
  SLOT_ENGLISH,
  SLOT_ICONS,
  SLOT_LABELS,
  type AuthResult,
  type Catalog,
  type CaughtMessage,
  type ChatEntry,
  type FeedEntry,
  type Fish,
  type ItemDef,
  type ModalState,
  type Player,
  type Rarity,
  type RarityInfo,
  type RoomPlayer,
  type RoomState,
  type RoomSummary,
  type SidebarTab,
  type Slot,
  type ToastOptions,
} from './types';

// ---------------------------------------------------------------------------
// Constants and small utilities
// ---------------------------------------------------------------------------

const TOKEN_KEY = 'tideharbor.token';
const QUICK_PHRASES = ['大家好，一起把鱼潮拉满！', '这竿有大家伙！', '手滑了，鱼跑了…', '今天运气不错！'];
const AVATAR_COLORS = [
  '#ffcf83', '#80dfcc', '#ffb099', '#c6b1f4', '#9fd2ff', '#ffb8d2',
  '#cbdc8e', '#ffd76f', '#8ed6a6', '#ffa77a', '#95c7ff', '#e6a6ff',
];
const PHASE_LABELS: Record<string, string> = {
  idle: '空闲',
  casting: '等咬钩',
  bite: '咬钩啦',
  fighting: '收线中',
};
const RARITY_FALLBACK: Record<Rarity, { label: string; color: string }> = {
  COMMON: { label: '普通', color: '#a9c2cd' },
  UNCOMMON: { label: '精良', color: '#51d2ad' },
  RARE: { label: '稀有', color: '#58a8ff' },
  EPIC: { label: '史诗', color: '#c085ff' },
  LEGENDARY: { label: '传说', color: '#ffc659' },
};
const RARITY_EN: Record<Rarity, string> = {
  COMMON: 'COMMON',
  UNCOMMON: 'UNCOMMON',
  RARE: 'RARE',
  EPIC: 'EPIC',
  LEGENDARY: 'LEGENDARY',
};

type AuthMode = 'login' | 'register';
type SocketStatus = 'connecting' | 'open' | 'reconnecting';
type Tone = NonNullable<ToastOptions['tone']>;

interface Incoming {
  type: string;
  [key: string]: any;
}

interface LobbyInfo {
  onlineCount: number;
  rooms: RoomSummary[];
  leaderboard: {
    catches: LeaderboardRow[];
    biggest: LeaderboardRow[];
    playTime: LeaderboardRow[];
  };
}

interface LeaderboardRow {
  rank: number;
  userId: number;
  username: string;
  totalCatches: number;
  biggestWeightG: number;
  playTimeSeconds: number;
}

interface LocalFight {
  fish: Fish;
  tension: number;
  progress: number;
  reeling: boolean;
}

interface AppState {
  token: string | null;
  player: Player | null;
  catalog: Catalog | null;
  lobby: LobbyInfo | null;
  room: RoomState | null;
  phase: 'IDLE' | 'CASTING' | 'BITE' | 'FIGHTING';
  castEndsAtMs: number;
  biteDeadlineAtMs: number;
  readyAtMs: number;
  fighting: LocalFight | null;
  holding: boolean;
  pendingAction: 'CAST' | 'STRIKE' | null;
  modal: ModalState;
  catchResult: CaughtMessage | null;
  sidebarOpen: boolean;
  sidebarTab: SidebarTab;
  chatUnread: number;
  authMode: AuthMode;
  authBusy: boolean;
  playTimeRunning: boolean;
  playTimeSyncPerf: number;
  clockOffsetMs: number;
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing required element #${id}`);
  }
  return element as T;
}

const ESC_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ESC_MAP[character] ?? character);
}

const intFormatter = new Intl.NumberFormat('zh-CN');

function formatInt(value: number): string {
  return intFormatter.format(Math.max(0, Math.round(value)));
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

function formatMessageTime(timestampMs: number): string {
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatDurationShort(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)} 秒`;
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
  lobby: null,
  room: null,
  phase: 'IDLE',
  castEndsAtMs: 0,
  biteDeadlineAtMs: 0,
  readyAtMs: 0,
  fighting: null,
  holding: false,
  pendingAction: null,
  modal: { kind: null, shopFilter: 'ROD', leaderboardTab: 'catches' },
  catchResult: null,
  sidebarOpen: false,
  sidebarTab: 'activity',
  chatUnread: 0,
  authMode: 'login',
  authBusy: false,
  playTimeRunning: false,
  playTimeSyncPerf: performance.now(),
  clockOffsetMs: 0,
};

let socket!: GameSocket;
let suppressClickUntil = 0;
let lastSpotsFingerprint = '';
let lastAsideFingerprint = '';
let lastTimePaint = 0;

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
// Shared data helpers and templates
// ---------------------------------------------------------------------------

function rarityInfo(rarity: Rarity): RarityInfo {
  const found = state.catalog?.rarities.find((entry) => entry.id === rarity);
  if (found) {
    return found;
  }
  const fallback = RARITY_FALLBACK[rarity] ?? RARITY_FALLBACK.COMMON;
  return { id: rarity, label: fallback.label, color: fallback.color, baseWeight: 0, tideEnergy: 0 };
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

function raritySpan(rarity: Rarity, prefix = ''): string {
  const info = rarityInfo(rarity);
  return `<span class="rarity-inline" style="--rarity-color:${esc(info.color)}">${esc(prefix)}${esc(info.label)}</span>`;
}

function buildSpotCards(): string {
  const { player, lobby, catalog } = state;
  if (!player || !lobby || !catalog) {
    return '';
  }
  return catalog.spots.map((spot, index) => {
    const summary = lobby.rooms.find((room) => room.id === spot.id);
    const occupancy = summary?.occupancy ?? 0;
    const capacity = summary?.capacity ?? 12;
    const locked = player.totalCatches < spot.minCatches;
    const full = !locked && occupancy >= capacity;
    const emblem = spot.id === 'dawn_pier' ? '⚓' : spot.id === 'coral_bay' ? '🐠' : spot.id === 'abyss_bay' ? '🐋' : '✦';
    const badge = locked
      ? `<span class="spot-badge spot-badge-lock">${icon('lock')}累计 ${spot.minCatches} 条解锁</span>`
      : '<span class="spot-badge spot-badge-open">已解锁</span>';
    let actionButton = '';
    if (locked) {
      actionButton = `<button class="btn spot-enter" type="button" disabled>${icon('lock')}<span>尚未解锁</span></button>`;
    } else if (full) {
      actionButton = `<button class="btn spot-enter" type="button" disabled>${icon('users')}<span>已满员</span></button>`;
    } else {
      actionButton = `<button class="btn btn-primary spot-enter" type="button" data-action="enter-room" data-room-id="${esc(spot.id)}"><span>进入钓场</span>${icon('arrowRight')}</button>`;
    }
    const fishCount = spot.fish.length;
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
            <span><b>${fishCount}</b> 种鱼</span>
            <span>稀有加成 <b>+${Math.round(spot.rareBonus * 100)}%</b></span>
            <span>当前 <b>${occupancy}/${capacity}</b> 人</span>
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

function buildLobbyAside(): string {
  const { player, lobby, catalog } = state;
  if (!player || !lobby || !catalog) {
    return '';
  }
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

  const pulseRooms = lobby.rooms.map((summary) => {
    const spot = spotById(summary.id);
    const pct = Math.min(100, Math.round((summary.occupancy / Math.max(1, summary.capacity)) * 100));
    return `<div class="pulse-room-row"><span>${esc(spot?.name ?? summary.id)}</span><div class="pulse-room-track"><div class="pulse-room-fill" style="width:${pct}%"></div></div><b>${summary.occupancy}/${summary.capacity}</b></div>`;
  }).join('');

  const topThree = lobby.leaderboard.catches.slice(0, 3);
  const topThreeHtml = topThree.length
    ? topThree.map((entry) => `<div class="top-row">
        <span class="top-rank">${entry.rank}</span>
        <span class="top-avatar" style="--avatar-color:${avatarColor(entry.username)}" aria-hidden="true">${esc(firstCharacter(entry.username))}</span>
        <span class="top-name">${esc(entry.username)}</span>
        <span class="top-metric">${entry.totalCatches} 条</span>
      </div>`).join('')
    : '<div class="empty-state">榜单还在等第一位钓手。<br/>你的第一竿，或许就是故事的开头。</div>';

  const copy = lobby.onlineCount > 1
    ? `此刻有 <b>${lobby.onlineCount}</b> 位渔夫在港内或海上。找一片热闹的水域，一起把鱼潮拉满。`
    : '渔港此刻很安静。挑一片喜欢的水域下竿，或许下一位渔夫就会循着水花而来。';

  return `<section class="panel" aria-labelledby="panel-pulse-title">
      <div class="panel-head"><div><span class="mini-label">HARBOR PULSE</span><h3 id="panel-pulse-title">此刻的渔港</h3></div></div>
      <div class="pulse-number-row"><strong class="pulse-number">${lobby.onlineCount}</strong><span class="pulse-unit">位渔夫在线</span></div>
      <p class="pulse-copy">${copy}</p>
      <div class="pulse-rooms">${pulseRooms}</div>
    </section>
    <section class="panel" aria-labelledby="panel-loadout-title">
      <div class="panel-head"><div><span class="mini-label">MY TACKLE</span><h3 id="panel-loadout-title">我的钓具</h3></div><button class="panel-link" type="button" data-action="open-shop">整理装备</button></div>
      <div class="loadout-rows">${loadoutRows}</div>
      <button class="btn btn-ghost btn-block" type="button" data-action="open-shop"><span>打开渔具工坊</span>${icon('arrowRight')}</button>
    </section>
    <section class="panel" aria-labelledby="panel-top-title">
      <div class="panel-head"><div><span class="mini-label">TOP ANGLERS</span><h3 id="panel-top-title">渔获风云榜</h3></div><button class="panel-link" type="button" data-action="open-leaderboard">完整榜单</button></div>
      <div class="top-three">${topThreeHtml}</div>
    </section>`;
}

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

function renderLobby(force = false): void {
  const { player, catalog, lobby } = state;
  if (!player || !catalog || !lobby) {
    return;
  }
  const next = player.totalCatches === 0
    ? '你的鱼篓还是空的，晨雾码头已经为你备好第一竿。'
    : `已经钓起过 <b>${player.totalCatches}</b> 条鱼，最大的一条有 <b>${formatWeightGrams(player.biggestWeightG)}</b>。`;
  byId('lobby-welcome').innerHTML = `欢迎回来，<b>${esc(player.username)}</b>。${next}`;

  const spotFingerprint = JSON.stringify({
    rooms: lobby.rooms,
    username: player.username,
    totalCatches: player.totalCatches,
    biggest: player.biggestWeightG,
  });
  if (force || spotFingerprint !== lastSpotsFingerprint) {
    byId('spot-cards').innerHTML = buildSpotCards();
    lastSpotsFingerprint = spotFingerprint;
  }

  const asideFingerprint = JSON.stringify({
    online: lobby.onlineCount,
    rooms: lobby.rooms,
    leaderboard: lobby.leaderboard,
    coins: player.coins,
    equipment: player.equipment,
    loadout: player.loadout,
  });
  if (force || asideFingerprint !== lastAsideFingerprint) {
    byId('lobby-aside').innerHTML = buildLobbyAside();
    lastAsideFingerprint = asideFingerprint;
  }
}

function showLobbyView(): void {
  state.room = null;
  resetFishingLocal();
  state.modal.kind = null;
  state.catchResult = null;
  state.sidebarOpen = false;
  state.chatUnread = 0;
  state.readyAtMs = 0;
  renderModal();
  byId('lobby-view').classList.remove('is-hidden');
  byId('room-view').classList.add('is-hidden');
  document.body.dataset.view = 'lobby';
  scene.showLobby();
  lastSpotsFingerprint = '';
  lastAsideFingerprint = '';
  renderHeader();
  renderLobby();
}

function resetFishingLocal(): void {
  state.phase = 'IDLE';
  state.castEndsAtMs = 0;
  state.biteDeadlineAtMs = 0;
  state.readyAtMs = 0;
  state.fighting = null;
  state.holding = false;
  state.pendingAction = null;
  scene.setOwnPhase('idle');
}

function updatePlayer(player: Player): void {
  state.player = player;
  state.playTimeSyncPerf = performance.now();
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
  state.lobby = null;
  state.room = null;
  state.playTimeRunning = false;
  state.modal.kind = null;
  state.catchResult = null;
  state.sidebarOpen = false;
  state.chatUnread = 0;
  state.authMode = 'login';
  resetFishingLocal();
  renderModal();
  hideConnectionOverlay();
  byId('game-shell').classList.add('is-hidden');
  byId('auth-screen').classList.remove('is-hidden');
  document.body.dataset.view = 'auth';
  scene.showLobby();
  setAuthBusy(false);
  updateAuthCopy();
  byId('auth-error').textContent = message;
  byId<HTMLInputElement>('auth-password').value = '';
}

async function handleLogout(): Promise<void> {
  const token = state.token;
  socket.disconnect();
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
// Room screen, tide, HUD and sidebar
// ---------------------------------------------------------------------------

function renderRoomChrome(): void {
  const room = state.room;
  if (!room) {
    return;
  }
  const spot = spotById(room.roomId);
  byId('room-banner').style.setProperty('--spot-accent', spot?.accentColor ?? '#ffcb73');
  setText(byId('room-kicker'), spot?.englishName ?? room.roomId.toUpperCase());
  setText(byId('room-title'), spot?.name ?? room.roomId);
  byId('room-meta').innerHTML = `<span class="meta-chip">${icon('users')}${room.players.length}/${room.capacity} 位渔友</span><span class="meta-chip">${icon('sparkles')}稀有加成 +${Math.round((spot?.rareBonus ?? 0) * 100)}%</span>`;
}

function renderTide(): void {
  const room = state.room;
  const widget = byId('tide-widget');
  if (!room) {
    widget.classList.add('is-hidden');
    widget.innerHTML = '';
    return;
  }
  widget.classList.remove('is-hidden');
  const tide = room.tide;
  if (tide.active) {
    widget.classList.add('is-active');
    widget.innerHTML = `<div class="tide-topline"><span class="tide-title">${icon('sparkles')}黄金鱼潮 · 全房稀有加成</span><span id="tide-countdown" class="tide-value"></span></div><div class="tide-track"><div class="tide-fill" style="width:100%"></div></div><p class="tide-caption">潮汐能量已满，全房稀有加成 +${Math.round(tide.rareBonus * 100)}%，抓紧下竿！</p>`;
    updateTideCountdown();
  } else {
    widget.classList.remove('is-active');
    const percent = Math.max(0, Math.min(100, Math.round((tide.energy / Math.max(1, tide.threshold)) * 100)));
    widget.innerHTML = `<div class="tide-topline"><span class="tide-title">${icon('waves')}共享潮汐能量</span><span class="tide-value">${tide.energy} / ${tide.threshold}</span></div><div class="tide-track"><div class="tide-fill" style="width:${percent}%"></div></div><p class="tide-caption">和同场渔友一起收线，能量满格后触发黄金鱼潮</p>`;
  }
}

function updateTideCountdown(): void {
  const room = state.room;
  if (!room || !room.tide.active) {
    return;
  }
  const element = document.getElementById('tide-countdown');
  if (element) {
    setText(element, `${Math.max(0, Math.ceil((room.tide.endsAtMs - serverNow()) / 1000))}s`);
  }
}

function updateSidebarTabs(): void {
  const activity = byId('sidebar-tab-activity');
  const chat = byId('sidebar-tab-chat');
  activity.classList.toggle('is-active', state.sidebarTab === 'activity');
  chat.classList.toggle('is-active', state.sidebarTab === 'chat');
  activity.setAttribute('aria-selected', String(state.sidebarTab === 'activity'));
  chat.setAttribute('aria-selected', String(state.sidebarTab === 'chat'));
}

function updateSidebarVisibility(): void {
  byId('room-sidebar').classList.toggle('is-open', state.sidebarOpen);
  byId('chat-unread-dot').classList.toggle('is-hidden', state.chatUnread <= 0);
  byId('sidebar-unread-dot').classList.toggle('is-hidden', state.chatUnread <= 0);
  updateSidebarTabs();
}

function renderSidebar(): void {
  const room = state.room;
  const body = byId('sidebar-body');
  if (!room || !state.player) {
    body.innerHTML = '';
    return;
  }
  const previousInput = document.getElementById('chat-input') as HTMLInputElement | null;
  const draft = previousInput?.value ?? '';
  const hadFocus = previousInput !== null && document.activeElement === previousInput;
  const caret = previousInput?.selectionStart ?? draft.length;

  if (state.sidebarTab === 'activity') {
    const players = room.players.map((player: RoomPlayer) => {
      const mine = player.userId === state.player?.id;
      const phase = mine ? state.phase.toLowerCase() : player.phase;
      const label = PHASE_LABELS[phase] ?? '空闲';
      return `<div class="room-player-row">
        <span class="player-avatar" style="--avatar-color:${avatarColor(player.username)}" aria-hidden="true">${esc(firstCharacter(player.username))}</span>
        <span class="room-player-name">${esc(player.username)}${mine ? '<span class="room-player-self">你</span>' : ''}</span>
        <span class="phase-chip phase-${phase}">${label}</span>
      </div>`;
    }).join('');
    const feed = room.feed.slice().reverse().map(feedEntryHtml).join('');
    body.innerHTML = `
      <div class="sidebar-section-title"><span>同场渔友</span><span>${room.players.length} / ${room.capacity}</span></div>
      <div class="sidebar-player-list">${players}</div>
      <div class="sidebar-section-title"><span>房间动态</span><span>${room.feed.length} 条</span></div>
      ${feed ? `<div class="feed-list">${feed}</div>` : '<div class="empty-state">还没有人传来渔获捷报。<br/>第一尾鱼，会是谁的呢？</div>'}`;
    return;
  }

  const messages = room.messages.map(chatEntryHtml).join('');
  const quickChips = QUICK_PHRASES.map((phrase, index) =>
    `<button class="quick-chip" type="button" data-action="quick-chat" data-phrase-index="${index}">${esc(phrase)}</button>`).join('');
  body.innerHTML = `
    ${messages ? `<div class="chat-thread">${messages}</div>` : '<div class="empty-state chat-empty">海风正好，和同场渔友打个招呼吧。</div>'}
    <div class="chat-quick" aria-label="快捷短语">${quickChips}</div>
    <form id="chat-form" class="chat-form" autocomplete="off">
      <input id="chat-input" class="chat-input" type="text" maxlength="120" placeholder="和同场渔友说点什么…" aria-label="聊天内容" />
      <button class="btn btn-primary chat-send" type="submit" aria-label="发送聊天">${icon('send')}</button>
    </form>`;
  const nextInput = document.getElementById('chat-input') as HTMLInputElement | null;
  if (nextInput) {
    nextInput.value = draft;
    if (hadFocus) {
      nextInput.focus({ preventScroll: true });
      try {
        nextInput.setSelectionRange(caret, caret);
      } catch {
        // Some input types/selections are not mutable, but this is a plain text input.
      }
    }
  }
  window.requestAnimationFrame(() => {
    body.scrollTop = body.scrollHeight;
  });
}

function feedEntryHtml(entry: FeedEntry): string {
  const info = rarityInfo(entry.rarity);
  return `<article class="feed-item">
    <span class="feed-symbol" style="color:${esc(info.color)}">${icon('fish')}</span>
    <div class="feed-content">
      <p class="feed-title"><b>${esc(entry.username)}</b> 钓起了 ${raritySpan(entry.rarity, '')} · ${esc(entry.fishName)}</p>
      <p class="feed-sub">${formatWeightGrams(entry.weightGrams)} · +${formatInt(entry.valueCoins)} 金币 · ${esc(formatMessageTime(entry.caughtAtMs))}</p>
    </div>
  </article>`;
}

function chatEntryHtml(entry: ChatEntry): string {
  const own = entry.userId === state.player?.id;
  return `<div class="chat-item${own ? ' is-own' : ''}">
    <div class="chat-meta"><b>${esc(entry.username)}</b><span>${esc(formatMessageTime(entry.sentAtMs))}</span></div>
    <div class="chat-text">${esc(entry.text)}</div>
  </div>`;
}

const HUD_COPY = {
  IDLE: {
    eyebrow: 'READY TO CAST',
    title: '海面很安静，抛一竿吧',
    desc: '按空格或点击按钮抛竿。留意浮漂，咬钩后要立刻提竿。',
    button: '抛竿',
    key: 'SPACE',
  },
  CASTING: {
    eyebrow: 'LINE IN THE WATER',
    title: '浮漂已经入水',
    desc: '别眨眼——浮漂沉下去的瞬间，就该提竿了。',
    button: '静候鱼讯…',
    key: 'WAIT',
  },
  BITE: {
    eyebrow: 'BITE!',
    title: '有鱼咬钩了！',
    desc: '在倒计时结束前点击「提竿」，别让它跑了！',
    button: '提竿！',
    key: 'SPACE',
  },
  FIGHTING: {
    eyebrow: 'FIGHTING THE CURRENT',
    title: '有大家伙上钩了',
    desc: '按住收线增加进度，但张力会上升；松开泄力，别让张力冲到顶。',
    button: '按住收线',
    key: 'HOLD',
  },
} as const;

function renderHudPhase(): void {
  const phase = state.phase;
  const copy = HUD_COPY[phase];
  const title = phase === 'FIGHTING' && state.fighting ? `${state.fighting.fish.name} 上钩了` : copy.title;
  const button = byId<HTMLButtonElement>('action-button');
  setText(byId('hud-eyebrow'), copy.eyebrow);
  setText(byId('hud-title'), title);
  setText(byId('hud-desc'), copy.desc);
  button.innerHTML = `<span id="action-label">${copy.button}</span><span class="action-key">${copy.key}</span>`;
  button.dataset.state = phase === 'IDLE' ? 'cast' : phase === 'CASTING' ? 'waiting' : phase === 'BITE' ? 'bite' : 'reel';
  button.classList.toggle('is-holding', phase === 'FIGHTING' && state.holding);
  button.setAttribute('aria-label', phase === 'FIGHTING' ? '按住收线，松开泄力' : phase === 'BITE' ? '提竿' : phase === 'IDLE' ? '抛竿' : '静候鱼讯');
  byId('fishing-hud').dataset.phase = phase.toLowerCase();
  updateFightUi();
  updateActionAvailability(serverNow());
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
  setText(byId('fight-fish-meta'), `${formatWeightGrams(fight.fish.weightGrams)} · ${fight.reeling ? '收线中' : '泄力中'}`);
  setMeter('progress-fill', 'progress-value', fight.progress);
  setMeter('tension-fill', 'tension-value', fight.tension);
  byId('tension-fill').closest('.meter-row')?.classList.toggle('is-danger', fight.tension >= 72);
}

function setMeter(fillId: string, valueId: string, value: number): void {
  const clamped = Math.max(0, Math.min(100, value));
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

function updateActionAvailability(now = serverNow()): void {
  if (!state.room) {
    return;
  }
  const button = byId<HTMLButtonElement>('action-button');
  const label = document.getElementById('action-label');
  const hint = byId('hud-hint');
  if (!label) {
    return;
  }
  const pending = state.pendingAction !== null;
  if (state.phase === 'IDLE') {
    const remain = Math.max(0, state.readyAtMs - now);
    if (remain > 0) {
      button.disabled = true;
      button.dataset.state = 'waiting';
      button.classList.remove('is-holding');
      button.setAttribute('aria-label', '整理鱼线');
      setText(label, '整理鱼线…');
      setText(hint, `${formatDurationShort(remain)}后就绪`);
    } else if (pending) {
      button.disabled = true;
      button.dataset.state = 'cast';
      setText(label, '准备抛竿…');
      setText(hint, '正在把鱼线甩出去');
    } else {
      button.disabled = false;
      button.dataset.state = 'cast';
      button.classList.remove('is-holding');
      button.setAttribute('aria-label', '抛竿');
      setText(label, '抛竿');
      setText(hint, '空格 / 点击');
    }
  } else if (state.phase === 'CASTING') {
    button.disabled = true;
    button.dataset.state = 'waiting';
    button.classList.remove('is-holding');
    button.setAttribute('aria-label', '静候鱼讯');
    setText(label, '静候鱼讯…');
    setText(hint, '留意浮漂的动静');
  } else if (state.phase === 'BITE') {
    const remain = Math.max(0, state.biteDeadlineAtMs - now);
    button.disabled = remain <= 0 || pending;
    button.dataset.state = 'bite';
    button.classList.remove('is-holding');
    button.setAttribute('aria-label', '提竿');
    setText(label, '提竿！');
    setText(hint, remain > 0 ? `剩余 ${(remain / 1000).toFixed(2)} 秒` : '慢了一步…');
  } else {
    button.disabled = false;
    button.dataset.state = 'reel';
    button.classList.toggle('is-holding', state.holding);
    button.setAttribute('aria-label', state.holding ? '收线中，松开泄力' : '按住收线');
    setText(label, state.holding ? '收线中 · 松手泄力' : '按住收线');
    setText(hint, state.holding ? '松开泄力，别让张力爆表' : '按住按钮或空格收线');
  }
}

// ---------------------------------------------------------------------------
// Modals: catch, tackle workshop, leaderboard
// ---------------------------------------------------------------------------

function openModal(kind: 'shop' | 'leaderboard'): void {
  if (!state.player) {
    return;
  }
  if (state.phase !== 'IDLE' || state.pendingAction !== null) {
    showToast('请先完成这一竿，再打开面板。', 'warn');
    return;
  }
  state.modal.kind = kind;
  renderModal();
}

function closeModal(): void {
  if (state.modal.kind === null) {
    return;
  }
  state.modal.kind = null;
  state.catchResult = null;
  renderModal();
}

function renderModal(): void {
  const root = byId('modal-root');
  const kind = state.modal.kind;
  let html = '';
  if (kind === 'catch' && state.catchResult) {
    html = catchModalHtml(state.catchResult);
  } else if (kind === 'shop') {
    html = shopModalHtml();
  } else if (kind === 'leaderboard') {
    html = leaderboardModalHtml();
  }
  root.innerHTML = html;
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

function catchModalHtml(result: CaughtMessage): string {
  const info = rarityInfo(result.fish.rarity);
  const glow = hexToRgba(info.color, 0.22);
  const banner = result.tideTriggered
    ? `<div class="catch-banner">${icon('sparkles')}潮汐能量满格！全房进入黄金鱼潮，稀有鱼正在靠近。</div>`
    : '';
  const subtitle = result.personalBest
    ? '刷新了你的最大渔获纪录。这条鱼，会记得今天。'
    : '稳稳收入鱼篓。下一竿，也许会遇到更大的家伙。';
  return `<div class="modal-backdrop" data-action="modal-backdrop">
    <section class="modal-panel catch-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" style="--rarity-color:${esc(info.color)};--rarity-glow:${glow}">
      <div class="catch-topline">
        <span class="eyebrow">${result.personalBest ? 'NEW RECORD · 新纪录' : 'CATCH OF THE DAY · 今日渔获'}</span>
        <button class="icon-btn" type="button" data-action="close-modal" aria-label="关闭渔获弹窗">${icon('close')}</button>
      </div>
      <div class="catch-art">${fishArtSvg(info.color, result.fish.name)}</div>
      <span class="catch-rarity">${esc(info.label)} · ${esc(RARITY_EN[result.fish.rarity] ?? result.fish.rarity)}</span>
      <h2 id="modal-title" class="catch-name">${esc(result.fish.name)}</h2>
      <p class="catch-sub">${subtitle}</p>
      <div class="catch-stats">
        <div class="catch-stat"><small>重量</small><strong>${formatWeightGrams(result.fish.weightGrams)}</strong></div>
        <div class="catch-stat catch-stat-gold"><small>售价</small><strong>+${formatInt(result.valueCoins)} 金币</strong></div>
        <div class="catch-stat"><small>累计渔获</small><strong>${formatInt(result.player.totalCatches)} 条</strong></div>
      </div>
      ${banner}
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
  const equippedItems = (['ROD', 'LINE', 'BAIT'] as Slot[]).map((slot) => ({
    slot,
    item: itemById(slotOfEquipped(player, slot)),
  }));
  const equippedStrip = equippedItems.map(({ slot, item }) =>
    `<span class="equipped-chip"><span aria-hidden="true">${slotIcon(slot)}</span><span>${SLOT_LABELS[slot]} <b>${esc(item?.name ?? '—')}</b></span></span>`).join('');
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
        <div><span class="mini-label">TACKLE WORKSHOP</span><h2 id="modal-title">渔具工坊</h2><p>三件装备，各司其职。选一件顺手的，然后把下一竿抛得更远。</p></div>
        <button class="icon-btn" type="button" data-action="close-modal" aria-label="关闭渔具工坊" data-autofocus>${icon('close')}</button>
      </div>
      <div class="shop-summary">
        <span class="shop-wallet">${icon('coin')}${formatInt(player.coins)}<small>金币</small></span>
        <div class="equipped-strip">${equippedStrip}</div>
      </div>
      <div class="slot-tabs" role="tablist" aria-label="装备部位">${slotTabs}</div>
      <div class="shop-grid">${cards}</div>
      <div class="shop-foot">
        <span>${icon('shield')}装备永久使用，不消耗、不损坏。购买后可在「我的钓具」中随时更换。</span>
        <span>垂钓中不能购买或更换装备</span>
      </div>
    </section>
  </div>`;
}

function leaderboardModalHtml(): string {
  const { lobby, player } = state;
  if (!lobby || !player) {
    return '';
  }
  const activeTab = state.modal.leaderboardTab;
  const tabs: Array<{ id: ModalState['leaderboardTab']; label: string; icon: IconName }> = [
    { id: 'catches', label: '累计渔获', icon: 'fish' },
    { id: 'biggest', label: '最大鱼王', icon: 'crown' },
    { id: 'playTime', label: '垂钓时长', icon: 'clock' },
  ];
  const rows = lobby.leaderboard[activeTab] ?? [];
  const tabsHtml = tabs.map((tab) =>
    `<button class="lb-tab${activeTab === tab.id ? ' is-active' : ''}" type="button" role="tab" aria-selected="${activeTab === tab.id}" data-action="leaderboard-tab" data-tab="${tab.id}">${icon(tab.icon)}${tab.label}</button>`).join('');

  const listHtml = rows.length
    ? rows.map((entry) => {
      let metric = '';
      let detail = '';
      if (activeTab === 'catches') {
        metric = `${formatInt(entry.totalCatches)} 条`;
        detail = `最大 ${formatWeightGrams(entry.biggestWeightG)} · ${formatDurationText(entry.playTimeSeconds)}`;
      } else if (activeTab === 'biggest') {
        metric = formatWeightGrams(entry.biggestWeightG);
        detail = `${formatInt(entry.totalCatches)} 条渔获 · ${formatDurationText(entry.playTimeSeconds)}`;
      } else {
        metric = formatDurationText(entry.playTimeSeconds);
        detail = `${formatInt(entry.totalCatches)} 条渔获 · 最大 ${formatWeightGrams(entry.biggestWeightG)}`;
      }
      return `<div class="lb-row${entry.userId === player.id ? ' is-me' : ''}">
        <span class="lb-rank">${entry.rank}</span>
        <span class="lb-user">${esc(entry.username)}${entry.userId === player.id ? ' · 你' : ''}<small>${esc(detail)}</small></span>
        <span class="lb-metric">${esc(metric)}</span>
      </div>`;
    }).join('')
    : '<div class="empty-state">榜单还是空的。<br/>完成第一竿，让你的名字出现在这片海上。</div>';

  return `<div class="modal-backdrop" data-action="modal-backdrop">
    <section class="modal-panel leaderboard-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div class="modal-head">
        <div><span class="mini-label">HARBOR HALL OF FAME</span><h2 id="modal-title">渔港风云榜</h2><p>每一竿都算数。榜单保留每位渔夫最好的成绩，离线后仍然有效。</p></div>
        <button class="icon-btn" type="button" data-action="close-modal" aria-label="关闭风云榜" data-autofocus>${icon('close')}</button>
      </div>
      <div class="leaderboard-tabs" role="tablist" aria-label="榜单类型">${tabsHtml}</div>
      <div class="lb-list">${listHtml}</div>
      <p class="modal-note">显示各榜前 10 名 · 渔获与时长在每次收线和退出时更新</p>
    </section>
  </div>`;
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
    state.playTimeRunning = false;
    state.holding = false;
    state.pendingAction = null;
    state.fighting = null;
    state.phase = 'IDLE';
    state.castEndsAtMs = 0;
    state.biteDeadlineAtMs = 0;
    if (state.modal.kind !== null) {
      state.modal.kind = null;
      state.catchResult = null;
      renderModal();
    }
    scene.setOwnPhase('idle');
    showConnectionOverlay('海风有点大，正在重新连接…');
  }
}

function handleAuthOk(message: Incoming): void {
  if (!state.token) {
    return;
  }
  updatePlayer(message.player as Player);
  state.catalog = message.catalog as Catalog;
  state.lobby = {
    onlineCount: Number(message.onlineCount ?? 0),
    rooms: message.rooms as RoomSummary[],
    leaderboard: message.leaderboard as LobbyInfo['leaderboard'],
  };
  state.room = null;
  state.playTimeRunning = true;
  state.playTimeSyncPerf = performance.now();
  state.modal.kind = null;
  state.catchResult = null;
  state.sidebarOpen = false;
  state.sidebarTab = 'activity';
  state.chatUnread = 0;
  resetFishingLocal();
  setAuthBusy(false);
  byId('auth-error').textContent = '';
  byId('auth-screen').classList.add('is-hidden');
  byId('game-shell').classList.remove('is-hidden');
  hideConnectionOverlay();
  renderModal();
  renderHeader();
  showLobbyView();
  renderHeader();
}

function handleLobby(message: Incoming): void {
  state.lobby = {
    onlineCount: Number(message.onlineCount ?? 0),
    rooms: message.rooms as RoomSummary[],
    leaderboard: message.leaderboard as LobbyInfo['leaderboard'],
  };
  if (state.room === null && document.body.dataset.view === 'lobby') {
    renderLobby();
  }
}

function handleRoomState(message: Incoming): void {
  const nextRoom = message as unknown as RoomState;
  const previousRoomId = state.room?.roomId ?? null;
  const entering = previousRoomId !== nextRoom.roomId || document.body.dataset.view !== 'room';
  state.room = nextRoom;

  if (entering) {
    resetFishingLocal();
    state.readyAtMs = 0;
    state.modal.kind = null;
    state.catchResult = null;
    state.sidebarOpen = false;
    state.sidebarTab = 'activity';
    state.chatUnread = 0;
    renderModal();
    byId('lobby-view').classList.add('is-hidden');
    byId('room-view').classList.remove('is-hidden');
    document.body.dataset.view = 'room';
    scene.setSpot(nextRoom.roomId);
    renderRoomChrome();
    renderHudPhase();
    updateSidebarVisibility();
  }
  scene.setPlayers(nextRoom.players, state.player?.id ?? null);
  renderTide();
  renderSidebar();
}

function handleRoomLeft(): void {
  if (state.room === null) {
    return;
  }
  showLobbyView();
  showToast('已回到渔港大厅。', 'info', 2000);
}

function handlePrivateState(message: Incoming): void {
  if (message.phase === 'CASTING') {
    state.phase = 'CASTING';
    state.castEndsAtMs = Number(message.castEndsAtMs ?? 0);
    state.biteDeadlineAtMs = 0;
    state.readyAtMs = 0;
    state.fighting = null;
    state.holding = false;
    state.pendingAction = null;
    scene.setOwnPhase('casting');
  } else if (message.phase === 'BITE') {
    state.phase = 'BITE';
    state.biteDeadlineAtMs = Number(message.biteDeadlineAtMs ?? 0);
    state.castEndsAtMs = 0;
    state.holding = false;
    state.pendingAction = null;
    scene.setOwnPhase('bite');
  }
  renderHudPhase();
  renderSidebar();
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
  scene.setOwnPhase('fighting');
  renderHudPhase();
  renderSidebar();
}

function handleFightTick(message: Incoming): void {
  if (!state.fighting || state.phase !== 'FIGHTING') {
    return;
  }
  state.fighting.tension = Number(message.tension ?? state.fighting.tension);
  state.fighting.progress = Number(message.progress ?? state.fighting.progress);
  state.fighting.reeling = Boolean(message.reeling);
  updateFightUi();
}

function handleCaught(message: Incoming): void {
  const result = message as unknown as CaughtMessage;
  state.pendingAction = null;
  state.holding = false;
  state.fighting = null;
  state.phase = 'IDLE';
  state.readyAtMs = Number(result.readyAtMs ?? serverNow());
  updatePlayer(result.player);
  state.catchResult = result;
  state.modal.kind = 'catch';
  scene.setOwnPhase('idle');
  renderHeader();
  renderHudPhase();
  renderSidebar();
  renderModal();
}

function handleEscaped(message: Incoming): void {
  state.pendingAction = null;
  state.holding = false;
  state.fighting = null;
  state.phase = 'IDLE';
  state.biteDeadlineAtMs = 0;
  state.castEndsAtMs = 0;
  state.readyAtMs = Number(message.readyAtMs ?? serverNow());
  scene.setOwnPhase('idle');
  renderHudPhase();
  renderSidebar();
  showToast(String(message.message ?? '鱼儿溜走了，再抛一竿吧。'), 'warn', 3600);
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
  if (state.room === null && document.body.dataset.view === 'lobby') {
    renderLobby();
  }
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

function handleChat(message: Incoming): void {
  if (!state.room) {
    return;
  }
  const entry: ChatEntry = {
    id: Number(message.id),
    userId: Number(message.userId),
    username: String(message.username),
    text: String(message.text),
    sentAtMs: Number(message.sentAtMs),
  };
  if (!state.room.messages.some((existing) => existing.id === entry.id)) {
    state.room.messages.push(entry);
    if (state.room.messages.length > 50) {
      state.room.messages.splice(0, state.room.messages.length - 50);
    }
  }
  const own = entry.userId === state.player?.id;
  const desktop = window.innerWidth > 1100;
  const visible = state.sidebarTab === 'chat' && (desktop || state.sidebarOpen);
  if (!own && !visible) {
    state.chatUnread += 1;
  }
  updateSidebarVisibility();
  if (state.sidebarTab === 'chat') {
    renderSidebar();
  }
}

function handleError(message: Incoming): void {
  const code = String(message.code ?? 'ERROR');
  const text = String(message.message ?? '操作没有成功，请稍后再试。');
  if (code === 'AUTH_FAILED' || code === 'AUTH_REQUIRED') {
    socket.disconnect();
    resetToAuth(text);
    return;
  }
  state.pendingAction = null;
  const warningCodes = ['COOLDOWN', 'TOO_EARLY', 'NOT_READY', 'CHAT_TOO_FAST', 'CHAT_EMPTY', 'ROOM_FULL'];
  showToast(text, warningCodes.includes(code) ? 'warn' : 'error', 3400);
  if (state.room === null && document.body.dataset.view === 'lobby') {
    renderLobby(true);
  }
  updateActionAvailability();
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
    case 'LOBBY':
      handleLobby(message);
      break;
    case 'ROOM_STATE':
      handleRoomState(message);
      break;
    case 'ROOM_LEFT':
      handleRoomLeft();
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
    case 'CHAT':
      handleChat(message);
      break;
    case 'ERROR':
      handleError(message);
      break;
    case 'KICKED':
      handleKicked(message.message);
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Gameplay input
// ---------------------------------------------------------------------------

function primaryAction(): void {
  if (!state.room || state.modal.kind !== null || state.pendingAction !== null) {
    return;
  }
  if (state.phase === 'IDLE') {
    if (serverNow() < state.readyAtMs) {
      return;
    }
    if (socket.send({ type: 'CAST' })) {
      state.pendingAction = 'CAST';
      updateActionAvailability();
    } else {
      showToast('连接暂时断开，操作没有发送出去。', 'warn');
    }
  } else if (state.phase === 'BITE') {
    if (serverNow() > state.biteDeadlineAtMs) {
      return;
    }
    if (socket.send({ type: 'STRIKE' })) {
      state.pendingAction = 'STRIKE';
      updateActionAvailability();
    } else {
      showToast('连接暂时断开，操作没有发送出去。', 'warn');
    }
  }
}

function startHold(): void {
  if (!state.room || state.modal.kind !== null || state.phase !== 'FIGHTING' || state.holding) {
    return;
  }
  state.holding = true;
  socket.send({ type: 'REEL_START' });
  updateActionAvailability();
}

function stopHold(): void {
  if (!state.holding) {
    return;
  }
  state.holding = false;
  if (state.phase === 'FIGHTING') {
    socket.send({ type: 'REEL_STOP' });
  }
  updateActionAvailability();
}

function sendChat(raw: string): boolean {
  const text = raw.trim();
  if (!text) {
    return false;
  }
  if (!state.room) {
    showToast('进入钓场后才能和同场渔友聊天。', 'warn');
    return false;
  }
  if (Array.from(text).length > 120) {
    showToast('说短一点，最多 120 个字。', 'warn');
    return false;
  }
  if (!socket.send({ type: 'CHAT', text })) {
    showToast('连接暂时断开，消息没有发出去。', 'warn');
    return false;
  }
  return true;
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
  if (action === 'modal-backdrop') {
    if (event.target === element) {
      closeModal();
    }
    return;
  }
  switch (action) {
    case 'open-shop':
      openModal('shop');
      break;
    case 'open-leaderboard':
      openModal('leaderboard');
      break;
    case 'close-modal':
      closeModal();
      break;
    case 'open-shop-from-catch':
      state.modal.kind = null;
      state.catchResult = null;
      state.modal.shopFilter = 'ROD';
      openModal('shop');
      break;
    case 'enter-room': {
      const roomId = element.dataset.roomId ?? '';
      const spot = spotById(roomId);
      if (!spot || !state.player) {
        return;
      }
      if (state.player.totalCatches < spot.minCatches) {
        showToast(`累计钓到 ${spot.minCatches} 条鱼后解锁「${spot.name}」。`, 'warn');
        return;
      }
      element.setAttribute('disabled', 'disabled');
      if (!socket.send({ type: 'JOIN_ROOM', roomId })) {
        element.removeAttribute('disabled');
        showToast('连接暂时断开，请稍后再试。', 'warn');
      }
      break;
    }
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
    case 'leaderboard-tab': {
      const tab = element.dataset.tab;
      if (tab === 'catches' || tab === 'biggest' || tab === 'playTime') {
        state.modal.leaderboardTab = tab;
        renderModal();
      }
      break;
    }
    case 'leave-room':
      if (state.phase !== 'IDLE' || state.pendingAction !== null) {
        showToast('这一竿还没结束，先把它收好再回大厅吧。', 'warn');
      } else {
        socket.send({ type: 'LEAVE_ROOM' });
      }
      break;
    case 'sidebar-toggle':
      if (!state.room) {
        return;
      }
      state.sidebarOpen = !state.sidebarOpen;
      if (state.sidebarOpen && state.sidebarTab === 'chat') {
        state.chatUnread = 0;
      }
      updateSidebarVisibility();
      renderSidebar();
      break;
    case 'sidebar-close':
      state.sidebarOpen = false;
      updateSidebarVisibility();
      break;
    case 'sidebar-tab': {
      const tab = element.dataset.tab;
      if (tab === 'activity' || tab === 'chat') {
        state.sidebarTab = tab;
        if (tab === 'chat') {
          state.chatUnread = 0;
        }
        updateSidebarVisibility();
        renderSidebar();
      }
      break;
    }
    case 'quick-chat': {
      const phrase = QUICK_PHRASES[Number(element.dataset.phraseIndex)];
      if (phrase) {
        sendChat(phrase);
      }
      break;
    }
    default:
      break;
  }
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && state.modal.kind !== null) {
    event.preventDefault();
    closeModal();
    return;
  }
  if (event.key === 'Tab' && state.modal.kind !== null) {
    const panel = document.querySelector<HTMLElement>('.modal-panel');
    if (!panel) {
      return;
    }
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((node) => node.offsetParent !== null);
    if (focusable.length === 0) {
      return;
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
    return;
  }
  if (event.code !== 'Space') {
    return;
  }
  const target = event.target as HTMLElement | null;
  if (target) {
    const interactive = target.closest('input, textarea, select, [contenteditable="true"], button, a');
    if (interactive && interactive.id !== 'action-button') {
      return;
    }
  }
  if (!state.room || state.modal.kind !== null) {
    return;
  }
  if (event.repeat) {
    event.preventDefault();
    return;
  }
  if (state.phase === 'IDLE' || state.phase === 'BITE') {
    event.preventDefault();
    primaryAction();
  } else if (state.phase === 'FIGHTING') {
    event.preventDefault();
    startHold();
  }
}

function handleKeyup(event: KeyboardEvent): void {
  if (event.code === 'Space' && state.holding) {
    event.preventDefault();
    stopHold();
  }
}

function bindEvents(): void {
  byId<HTMLFormElement>('auth-form').addEventListener('submit', (event) => {
    void handleAuthSubmit(event);
  });
  byId('btn-logout').addEventListener('click', () => {
    void handleLogout();
  });
  const actionButton = byId<HTMLButtonElement>('action-button');
  actionButton.addEventListener('click', (event) => {
    if (performance.now() < suppressClickUntil) {
      event.preventDefault();
      return;
    }
    if (state.modal.kind !== null) {
      return;
    }
    if (state.phase === 'IDLE' || state.phase === 'BITE') {
      primaryAction();
    }
  });
  actionButton.addEventListener('pointerdown', (event) => {
    if (state.modal.kind !== null || state.phase !== 'FIGHTING') {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    event.preventDefault();
    pointerHoldActive = true;
    suppressClickUntil = performance.now() + 350;
    startHold();
    try {
      actionButton.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nice-to-have; window-level release handling still applies.
    }
  });
  let pointerHoldActive = false;
  const releasePointer = (): void => {
    if (!pointerHoldActive) {
      return;
    }
    pointerHoldActive = false;
    suppressClickUntil = performance.now() + 350;
    stopHold();
  };
  actionButton.addEventListener('pointerup', releasePointer);
  actionButton.addEventListener('pointercancel', releasePointer);
  actionButton.addEventListener('lostpointercapture', releasePointer);
  actionButton.addEventListener('contextmenu', (event) => event.preventDefault());

  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('submit', (event) => {
    const form = event.target as HTMLFormElement | null;
    if (!form || form.id !== 'chat-form') {
      return;
    }
    event.preventDefault();
    const input = form.querySelector<HTMLInputElement>('#chat-input');
    if (!input) {
      return;
    }
    if (sendChat(input.value)) {
      input.value = '';
      input.focus({ preventScroll: true });
    }
  });
  document.addEventListener('keydown', handleKeydown);
  document.addEventListener('keyup', handleKeyup);
  window.addEventListener('blur', () => {
    if (pointerHoldActive || state.holding) {
      suppressClickUntil = performance.now() + 350;
    }
    pointerHoldActive = false;
    stopHold();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopHold();
    }
  });
}

function tickUi(): void {
  updateTimeDisplay();
  updateActionAvailability(serverNow());
  updateTideCountdown();
}

function boot(): void {
  hydrateStaticIcons();
  const webglReady = scene.init();
  if (!webglReady) {
    document.body.classList.add('no-webgl');
  }
  socket = new GameSocket({
    onMessage: handleServerMessage,
    onStatus: handleSocketStatus,
    onKicked: (message) => handleKicked(message),
  });
  setAuthMode('login');
  bindEvents();
  document.body.dataset.view = 'auth';
  const savedToken = readStoredToken();
  if (savedToken) {
    state.token = savedToken;
    showConnectionOverlay('正在回到渔港…');
    socket.connect(savedToken);
  }
  window.setInterval(tickUi, 100);
}

boot();
