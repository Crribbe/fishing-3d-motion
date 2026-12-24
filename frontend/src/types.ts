export type Rarity = 'COMMON' | 'UNCOMMON' | 'RARE' | 'EPIC' | 'LEGENDARY';
export type Slot = 'ROD' | 'LINE' | 'BAIT';
export type Phase = 'IDLE' | 'CASTING' | 'BITE' | 'FIGHTING';
export type ModalKind = 'shop' | 'anglers' | 'catch' | 'pk' | null;
export type ShopFilter = Slot;

export interface RarityInfo {
  id: Rarity;
  label: string;
  color: string;
  baseWeight: number;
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
  castMinPowerPermille: number;
  castRareBonusMax: number;
  castMinDistanceMeters: number;
  castMaxDistanceMeters: number;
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

export interface AnglerSummary {
  userId: number;
  username: string;
  level: number;
  playTimeSeconds: number;
  totalCatches: number;
  biggestWeightG: number;
  discoveredFish: number;
  unlockedSpots: number;
  rodId: string;
  lineId: string;
  baitId: string;
}

export interface AnglerDirectory {
  totalAnglers: number;
  anglers: AnglerSummary[];
}

export interface Fish {
  fishId: string;
  name: string;
  rarity: Rarity;
  weightGrams: number;
  valueCoins: number;
}

export interface CaughtMessage {
  fish: Fish;
  valueCoins: number;
  coins: number;
  personalBest: boolean;
  player: Player;
  readyAtMs: number;
  spotId: string;
  castPowerPermille: number;
  castDistanceMeters: number;
  castRarityBonus: number;
}

export interface AuthResult {
  token: string;
  player: Player;
}

export interface ModalState {
  kind: ModalKind;
  shopFilter: ShopFilter;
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
