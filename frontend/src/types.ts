export type Rarity = 'COMMON' | 'UNCOMMON' | 'RARE' | 'EPIC' | 'LEGENDARY';
export type Slot = 'ROD' | 'LINE' | 'BAIT';
export type Phase = 'IDLE' | 'CASTING' | 'BITE' | 'FIGHTING';
export type ServerPhase = 'idle' | 'casting' | 'bite' | 'fighting';
export type ModalKind = 'shop' | 'leaderboard' | 'catch' | null;
export type SidebarTab = 'activity' | 'chat';
export type ShopFilter = Slot;

export interface RarityInfo {
  id: Rarity;
  label: string;
  color: string;
  baseWeight: number;
  tideEnergy: number;
}

export interface FishDef {
  id: string;
  name: string;
  rarity: Rarity;
  minWeightG: number;
  maxWeightG: number;
  basePrice: number;
  difficulty: number;
}

export interface SpotDef {
  id: string;
  name: string;
  englishName: string;
  tagline: string;
  description: string;
  accentColor: string;
  minCatches: number;
  rareBonus: number;
  fish: FishDef[];
}

export interface ItemDef {
  id: string;
  name: string;
  slot: Slot;
  rarity: Rarity;
  price: number;
  power: number;
  luck: number;
  stability: number;
  strikeBonusMs: number;
  biteSpeed: number;
  starter: boolean;
  description: string;
}

export interface Catalog {
  spots: SpotDef[];
  items: ItemDef[];
  rarities: RarityInfo[];
  strikeWindowBaseMs: number;
}

export interface LoadoutStats {
  power: number;
  luck: number;
  stability: number;
  strikeBonusMs: number;
  biteSpeed: number;
}

export interface Equipment {
  rodId: string;
  lineId: string;
  baitId: string;
}

export interface Player {
  id: number;
  username: string;
  coins: number;
  playTimeSeconds: number;
  totalCatches: number;
  biggestWeightG: number;
  equipment: Equipment;
  inventory: string[];
  loadout: LoadoutStats;
}

export interface RoomSummary {
  id: string;
  occupancy: number;
  capacity: number;
  minCatches: number;
}

export interface LeaderboardEntry {
  rank: number;
  userId: number;
  username: string;
  totalCatches: number;
  biggestWeightG: number;
  playTimeSeconds: number;
}

export interface Leaderboard {
  catches: LeaderboardEntry[];
  biggest: LeaderboardEntry[];
  playTime: LeaderboardEntry[];
}

export interface ChatEntry {
  id: number;
  userId: number;
  username: string;
  text: string;
  sentAtMs: number;
}

export interface FeedEntry {
  id: number;
  userId: number;
  username: string;
  fishId: string;
  fishName: string;
  rarity: Rarity;
  weightGrams: number;
  valueCoins: number;
  caughtAtMs: number;
}

export interface RoomPlayer {
  userId: number;
  username: string;
  phase: ServerPhase;
}

export interface Tide {
  energy: number;
  threshold: number;
  active: boolean;
  endsAtMs: number;
  rareBonus: number;
  durationMs: number;
}

export interface RoomState {
  roomId: string;
  capacity: number;
  players: RoomPlayer[];
  messages: ChatEntry[];
  feed: FeedEntry[];
  tide: Tide;
}

export interface Fish {
  fishId: string;
  name: string;
  rarity: Rarity;
  weightGrams: number;
  valueCoins: number;
}

export interface FightState {
  fish: Fish;
  tension: number;
  progress: number;
  reeling: boolean;
}

export interface CaughtMessage {
  fish: Fish;
  valueCoins: number;
  coins: number;
  personalBest: boolean;
  player: Player;
  readyAtMs: number;
  tideTriggered: boolean;
}

export interface AuthResult {
  token: string;
  player: Player;
}

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastOptions {
  tone?: 'info' | 'success' | 'warn' | 'error';
  duration?: number;
  action?: ToastAction;
}

export interface ModalState {
  kind: ModalKind;
  shopFilter: ShopFilter;
  leaderboardTab: 'catches' | 'biggest' | 'playTime';
}

export const SLOT_LABELS: Record<Slot, string> = {
  ROD: '鱼竿',
  LINE: '鱼线',
  BAIT: '鱼饵',
};

export const SLOT_ENGLISH: Record<Slot, string> = {
  ROD: 'ROD',
  LINE: 'LINE',
  BAIT: 'BAIT',
};

export const SLOT_ICONS: Record<Slot, string> = {
  ROD: '🎣',
  LINE: '🧵',
  BAIT: '🪱',
};

