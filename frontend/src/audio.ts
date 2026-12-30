/**
 * Small WebAudio manager for the harbour: one AudioContext, four volume groups
 * (music / ambience / interface / gameplay), preloaded buffers and a persisted
 * mute switch. Browsers only allow audio after a user gesture, so nothing is
 * created until {@link unlock} runs from the first click or key press.
 */

export type AudioGroup = 'music' | 'ambient' | 'ui' | 'game';

interface PlayOptions {
  group?: AudioGroup;
  volume?: number;
  rate?: number;
  loop?: boolean;
  fadeMs?: number;
  /** Start offset inside the buffer, in seconds. */
  offset?: number;
  /** Play only this many seconds (useful for slicing long ambience files). */
  duration?: number;
}

interface LoopHandle {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

const GROUP_VOLUME: Record<AudioGroup, number> = {
  music: 0.32,
  ambient: 0.24,
  ui: 0.5,
  game: 0.8,
};

const STORAGE_KEY = 'tide-harbor-muted';

/** Every sound shipped with the build, preloaded on unlock. */
const SOUNDS = [
  'bgm.mp3',
  'ocean.mp3',
  'cast-whoosh.mp3',
  'bubbles.ogg',
  'success.mp3',
  'click-1.ogg',
  'click-2.ogg',
  'hover-1.ogg',
  'hover-2.ogg',
  'toggle-1.ogg',
  'toggle-2.ogg',
] as const;

function assetUrl(name: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}assets/audio/${name}`;
}

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private groups = new Map<AudioGroup, GainNode>();
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<AudioBuffer | null>>();
  private loops = new Map<string, LoopHandle>();
  private muted = readMuted();
  private unlocked = false;
  private lastUiAt = 0;

  get isMuted(): boolean {
    return this.muted;
  }

  get isReady(): boolean {
    return this.unlocked && this.ctx !== null;
  }

  /** Creates the context from a user gesture; safe to call repeatedly. */
  async unlock(): Promise<void> {
    if (this.unlocked) {
      await this.resume();
      return;
    }
    try {
      const Ctor = window.AudioContext
        // Older Safari exposes the prefixed constructor.
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        return;
      }
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 1;
      master.connect(ctx.destination);
      for (const [group, volume] of Object.entries(GROUP_VOLUME) as Array<[AudioGroup, number]>) {
        const gain = ctx.createGain();
        gain.gain.value = volume;
        gain.connect(master);
        this.groups.set(group, gain);
      }
      this.ctx = ctx;
      this.master = master;
      this.unlocked = true;
      await this.resume();
      void this.preload(SOUNDS);
    } catch {
      // Audio is a bonus: a blocked context must never break the game.
      this.unlocked = false;
    }
  }

  private async resume(): Promise<void> {
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Ignore: the next gesture will try again.
      }
    }
  }

  private load(name: string): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(name);
    if (cached) {
      return Promise.resolve(cached);
    }
    const inFlight = this.loading.get(name);
    if (inFlight) {
      return inFlight;
    }
    const ctx = this.ctx;
    if (!ctx) {
      return Promise.resolve(null);
    }
    const task = fetch(assetUrl(name))
      .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
      .then((data) => ctx.decodeAudioData(data))
      .then((buffer) => {
        this.buffers.set(name, buffer);
        return buffer;
      })
      .catch(() => null)
      .finally(() => {
        this.loading.delete(name);
      });
    this.loading.set(name, task);
    return task;
  }

  async preload(names: readonly string[]): Promise<void> {
    if (!this.ctx) {
      return;
    }
    await Promise.all(names.map((name) => this.load(name)));
  }

  /** Fire-and-forget one-shot sound. Missing buffers and errors are ignored. */
  async play(name: string, options: PlayOptions = {}): Promise<void> {
    if (!this.ctx || !this.master || this.muted) {
      return;
    }
    await this.resume();
    const buffer = this.buffers.get(name) ?? await this.load(name);
    if (!buffer || !this.ctx) {
      return;
    }
    const group = this.groups.get(options.group ?? 'game');
    if (!group) {
      return;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = options.loop ?? false;
    source.playbackRate.value = options.rate ?? 1;
    const gain = this.ctx.createGain();
    const volume = (options.volume ?? 1) * (!this.muted ? 1 : 0);
    const now = this.ctx.currentTime;
    const fade = Math.max(0, options.fadeMs ?? 0) / 1000;
    gain.gain.setValueAtTime(fade > 0 ? 0 : volume, now);
    if (fade > 0) {
      gain.gain.linearRampToValueAtTime(volume, now + fade);
    }
    source.connect(gain);
    gain.connect(group);
    source.start(now, Math.max(0, options.offset ?? 0), options.duration);
  }

  /** Starts (or replaces) a named loop, e.g. the ocean behind a fishing spot. */
  async startLoop(id: string, name: string, options: PlayOptions = {}): Promise<void> {
    if (!this.ctx || !this.master || this.muted) {
      return;
    }
    this.stopLoop(id);
    const buffer = this.buffers.get(name) ?? await this.load(name);
    if (!buffer || !this.ctx) {
      return;
    }
    const group = this.groups.get(options.group ?? 'ambient');
    if (!group) {
      return;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = this.ctx.createGain();
    const volume = options.volume ?? 1;
    const fade = Math.max(0, options.fadeMs ?? 400) / 1000;
    const now = this.ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(volume, now + fade);
    source.connect(gain);
    gain.connect(group);
    source.start();
    this.loops.set(id, { source, gain });
  }

  stopLoop(id: string, fadeMs = 400): void {
    const handle = this.loops.get(id);
    if (!handle || !this.ctx) {
      return;
    }
    this.loops.delete(id);
    const now = this.ctx.currentTime;
    const fade = Math.max(0, fadeMs) / 1000;
    handle.gain.gain.cancelScheduledValues(now);
    handle.gain.gain.setValueAtTime(handle.gain.gain.value, now);
    handle.gain.gain.linearRampToValueAtTime(0, now + fade);
    try {
      handle.source.stop(now + fade + 0.05);
    } catch {
      // Already stopped.
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      window.localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
    } catch {
      // Private mode: the toggle still works for this session.
    }
    if (this.master && this.ctx) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setValueAtTime(this.master.gain.value, now);
      this.master.gain.linearRampToValueAtTime(muted ? 0 : 1, now + 0.12);
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Interface click with a small debounce so a fast click sequence is not loud. */
  ui(name = 'click-1.ogg'): void {
    const now = performance.now();
    if (now - this.lastUiAt < 40) {
      return;
    }
    this.lastUiAt = now;
    void this.play(name, { group: 'ui', volume: 0.9 });
  }
}

export const audio = new AudioManager();
