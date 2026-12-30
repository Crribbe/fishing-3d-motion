import * as THREE from 'three';
import type { Rarity } from './types';

/**
 * V0.3 fish presentation.
 *
 * Every fish is built at runtime from a compact species description (silhouette,
 * palette, fins, patterns). The builders below intentionally stay independent of
 * gameplay/network code: a GLB loaded from assets/models/manifest.json can replace
 * any fish (or all fish via id "*") without touching the fishing state machine.
 *
 * Local-space contract after finalizeFishVisual(): the longest dimension is 1,
 * the visual is centered near its bounding-box center and the head points toward -Z.
 */

type FishForm = 'fish' | 'eel' | 'flat' | 'whale';
type FishPattern = 'none' | 'spots' | 'stripes' | 'bands' | 'stars' | 'patches';

interface FishSpec {
  length: number;
  nominalWeightG: number;
  hh: number;
  hw: number;
  body: string;
  belly: string;
  fin: string;
  accent: string;
  tail: number;
  finHeight: number;
  pattern: FishPattern;
  glow?: number;
  form?: FishForm;
  features?: string[];
}

export interface BuiltFishVisual {
  group: THREE.Group;
  tail?: THREE.Object3D;
  flapFins?: THREE.Object3D[];
  mouthLocalZ: number;
}

const SPECIES: Record<string, FishSpec> = {
  crucian: {
    length: 1.45, nominalWeightG: 540, hh: 0.205, hw: 0.085,
    body: '#a8c8d1', belly: '#f0f5e9', fin: '#eeb36e', accent: '#5d8293',
    tail: 1.0, finHeight: 0.16, pattern: 'stripes',
  },
  green_bass: {
    length: 1.7, nominalWeightG: 1125, hh: 0.17, hw: 0.08,
    body: '#578b59', belly: '#dce8c5', fin: '#3f7350', accent: '#203b2d',
    tail: 1.04, finHeight: 0.22, pattern: 'stripes',
  },
  orange_carp: {
    length: 1.95, nominalWeightG: 2050, hh: 0.22, hw: 0.092,
    body: '#f48b3b', belly: '#ffe1aa', fin: '#ffc75e', accent: '#fff0c7',
    tail: 1.06, finHeight: 0.19, pattern: 'spots', features: ['whiskers'],
  },
  moon_eel: {
    length: 2.6, nominalWeightG: 3400, hh: 0.105, hw: 0.062,
    body: '#2e4786', belly: '#a8bceb', fin: '#6bbcff', accent: '#c4f1ff',
    tail: 0.62, finHeight: 0.11, pattern: 'stars', glow: 0.65, form: 'eel',
  },
  amber_koi: {
    length: 2.25, nominalWeightG: 7000, hh: 0.225, hw: 0.096,
    body: '#f19a2d', belly: '#ffe3ab', fin: '#ffcd66', accent: '#fff1d7',
    tail: 1.35, finHeight: 0.25, pattern: 'patches', features: ['whiskers', 'flowingFin'],
  },
  star_koi: {
    length: 2.55, nominalWeightG: 11300, hh: 0.22, hw: 0.095,
    body: '#1c2655', belly: '#606ea7', fin: '#ffd56f', accent: '#ffe696',
    tail: 1.5, finHeight: 0.28, pattern: 'stars', glow: 1.0, features: ['whiskers', 'flowingFin'],
  },
  clown_damsel: {
    length: 1.15, nominalWeightG: 400, hh: 0.22, hw: 0.10,
    body: '#ff7b2f', belly: '#ffd7a5', fin: '#ffb04a', accent: '#fff6df',
    tail: 0.95, finHeight: 0.16, pattern: 'bands',
  },
  blue_grouper: {
    length: 2.0, nominalWeightG: 2050, hh: 0.225, hw: 0.11,
    body: '#326c84', belly: '#a5cbc7', fin: '#3a6881', accent: '#a3d8dc',
    tail: 1.03, finHeight: 0.19, pattern: 'spots',
  },
  emerald_parrot: {
    length: 1.9, nominalWeightG: 2700, hh: 0.20, hw: 0.09,
    body: '#1fa888', belly: '#a5f0c4', fin: '#3bd0a3', accent: '#ffd66d',
    tail: 1.14, finHeight: 0.19, pattern: 'stripes', features: ['beak'],
  },
  sunset_angel: {
    length: 2.0, nominalWeightG: 3600, hh: 0.32, hw: 0.06,
    body: '#ff996b', belly: '#ffe6a7', fin: '#ffd17e', accent: '#d6668c',
    tail: 1.25, finHeight: 0.34, pattern: 'bands', form: 'flat', features: ['flowingFin'],
  },
  coral_giant: {
    length: 2.8, nominalWeightG: 20000, hh: 0.25, hw: 0.13,
    body: '#b6574b', belly: '#f6c1a7', fin: '#d37d56', accent: '#ffd9b3',
    tail: 1.04, finHeight: 0.22, pattern: 'spots', features: ['spotsBig'],
  },
  glass_seahorse: {
    length: 1.75, nominalWeightG: 6000, hh: 0.22, hw: 0.08,
    body: '#76e5e3', belly: '#d9ffff', fin: '#ffd08a', accent: '#ffffff',
    tail: 1.0, finHeight: 0.20, pattern: 'stars', glow: 0.95, features: ['seahorse'],
  },
  lanternfish: {
    length: 1.45, nominalWeightG: 600, hh: 0.17, hw: 0.085,
    body: '#1d355f', belly: '#4e85a3', fin: '#32577f', accent: '#ffe68c',
    tail: 1.0, finHeight: 0.16, pattern: 'stars', glow: 1.0, features: ['lure'],
  },
  silver_king: {
    length: 2.8, nominalWeightG: 3600, hh: 0.10, hw: 0.054,
    body: '#cfdae7', belly: '#f6fbff', fin: '#ff7967', accent: '#a6b8ce',
    tail: 0.62, finHeight: 0.21, pattern: 'stripes', form: 'eel', features: ['crest'],
  },
  ghost_cod: {
    length: 2.2, nominalWeightG: 9200, hh: 0.195, hw: 0.09,
    body: '#93aabb', belly: '#dce8eb', fin: '#8cb0c5', accent: '#d8f4ff',
    tail: 1.04, finHeight: 0.19, pattern: 'spots', glow: 0.35, features: ['whiskers'],
  },
  bluefin_tuna: {
    length: 2.7, nominalWeightG: 43000, hh: 0.21, hw: 0.115,
    body: '#235a96', belly: '#cfdeec', fin: '#f7cb49', accent: '#7fc8e9',
    tail: 1.35, finHeight: 0.14, pattern: 'stripes', features: ['finlets'],
  },
  star_whale: {
    length: 3.5, nominalWeightG: 125000, hh: 0.20, hw: 0.16,
    body: '#19294f', belly: '#7b93bd', fin: '#6b87ba', accent: '#ffe99c',
    tail: 1.5, finHeight: 0.16, pattern: 'stars', glow: 1.0, form: 'whale', features: ['whale'],
  },
};

const FALLBACK: FishSpec = {
  length: 1.6, nominalWeightG: 1500, hh: 0.18, hw: 0.08,
  body: '#6f9fb1', belly: '#dce8e8', fin: '#e7bf78', accent: '#ffe6a6',
  tail: 1.0, finHeight: 0.18, pattern: 'spots',
};

const RARITY_ACCENT: Record<Rarity, string> = {
  COMMON: '#d9e6e3', UNCOMMON: '#7de7c2', RARE: '#7ac7ff', EPIC: '#d7a2ff', LEGENDARY: '#ffe082',
};

function specFor(fishId: string, rarity: Rarity): FishSpec {
  return SPECIES[fishId] ?? { ...FALLBACK, accent: RARITY_ACCENT[rarity] };
}

/** Returns a stylized, visibly readable world length (meters) for a hooked fish. */
export function resolveFishLength(fishId: string, rarity: Rarity, weightGrams: number): number {
  const spec = specFor(fishId, rarity);
  const ratio = Math.cbrt(Math.max(0.45, Math.min(1.7, weightGrams / spec.nominalWeightG)));
  return Math.max(spec.length * 0.8, Math.min(spec.length * 1.2, spec.length * ratio));
}

function fishMaterial(
  color: string,
  options: { glow?: number; roughness?: number; metalness?: number; opacity?: number; transparent?: boolean } = {},
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: options.roughness ?? 0.58,
    metalness: options.metalness ?? 0.05,
    flatShading: true,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
  });
  if (options.glow) {
    material.emissive.set(color);
    material.emissiveIntensity = options.glow;
  }
  return material;
}

/** A thin, double-sided fin panel in the fish's YZ plane (shape x => local z). */
function finPanel(points: [number, number][], material: THREE.Material, thickness = 0.016): THREE.Group {
  const group = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let index = 1; index < points.length; index += 1) {
    shape.lineTo(points[index][0], points[index][1]);
  }
  shape.closePath();
  const geometry = new THREE.ShapeGeometry(shape);
  const front = new THREE.Mesh(geometry, material);
  front.rotation.y = -Math.PI / 2;
  front.position.x = thickness / 2;
  const back = new THREE.Mesh(geometry, material);
  back.rotation.y = -Math.PI / 2;
  back.position.x = -thickness / 2;
  group.add(front, back);
  return group;
}

function buildSeahorseContent(spec: FishSpec): { content: THREE.Group; tail?: THREE.Object3D; flapFins?: THREE.Object3D[] } {
  const content = new THREE.Group();
  const bodyMat = fishMaterial(spec.body, { roughness: 0.38, glow: spec.glow ? 0.22 : 0 });
  const finMat = fishMaterial(spec.fin, { roughness: 0.45, glow: spec.glow ? 0.3 : 0 });
  const spine: Array<[number, number, number, number]> = [
    [0, -0.43, 0.23, 0.035],
    [0, -0.39, 0.11, 0.052],
    [0, -0.31, 0.02, 0.072],
    [0, -0.17, 0.015, 0.102],
    [0, -0.01, 0.025, 0.125],
    [0, 0.15, 0.0, 0.112],
    [0, 0.27, -0.055, 0.086],
  ];
  for (const [x, y, z, radius] of spine) {
    const bead = new THREE.Mesh(new THREE.SphereGeometry(radius, 9, 7), bodyMat);
    bead.position.set(x, y, z);
    content.add(bead);
  }
  // Pale belly ridge.
  const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 9, 7), fishMaterial(spec.belly, { roughness: 0.6 }));
  belly.scale.set(0.075, 0.2, 0.055);
  belly.position.set(0, 0.03, -0.035);
  content.add(belly);
  // Curled tail tip.
  const tail = new THREE.Group();
  tail.position.set(0, -0.4, 0.2);
  const curlMat = finMat;
  const curl = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.025, 6, 16, Math.PI * 1.5), curlMat);
  curl.rotation.set(0.15, 0.2, 0.1);
  curl.position.set(0, -0.03, 0.04);
  tail.add(curl);
  content.add(tail);
  // Snout pointing forward (-Z), slightly down.
  const snout = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.26, 7), bodyMat);
  snout.rotation.x = -Math.PI / 2 - 0.10;
  snout.position.set(0, 0.255, -0.21);
  content.add(snout);
  // Crown / dorsal fan.
  const fin = finPanel([[0.02, 0.10], [0.14, 0.24], [0.19, 0.04], [0.13, -0.09], [0.03, -0.10]], finMat, 0.018);
  content.add(fin);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 6), fishMaterial('#101c2a', { roughness: 0.25 }));
    eye.position.set(side * 0.055, 0.29, -0.075);
    content.add(eye);
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.011, 6, 4), fishMaterial('#ffffff', { glow: 0.25, roughness: 0.2 }));
    shine.position.set(side * 0.066, 0.303, -0.098);
    content.add(shine);
  }
  const crownMat = finMat;
  for (const [x, height, tilt] of [[-0.055, 0.09, -0.35], [0, 0.12, 0], [0.055, 0.09, 0.35]] as Array<[number, number, number]>) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.022, height, 5), crownMat);
    spike.position.set(x, 0.365 + height / 2, -0.035);
    spike.rotation.z = tilt;
    content.add(spike);
  }
  // Glassy glowing spots.
  const glowMat = fishMaterial(spec.accent, { glow: 1.6, roughness: 0.25 });
  for (const [y, z, radius] of [[-0.29, 0.05, 0.024], [-0.14, 0.09, 0.03], [0.04, 0.11, 0.034], [0.19, 0.075, 0.027], [0.3, -0.055, 0.018]] as Array<[number, number, number]>) {
    for (const side of [-1, 1]) {
      const spot = new THREE.Mesh(new THREE.SphereGeometry(radius, 6, 5), glowMat);
      spot.position.set(side * 0.072, y, z);
      content.add(spot);
    }
  }
  return { content, tail };
}


// ---------------------------------------------------------------------------
// Realism helpers: sculpted body loft, painted skin and a procedural scale bump
// ---------------------------------------------------------------------------

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Normalised body radius at t=0 (snout) … t=1 (caudal peduncle). */
function bodyProfile(form: FishForm, t: number): number {
  const head = smoothstep(0, 0.3, t);
  const rear = 1 - (form === 'eel' ? 0.7 : 0.85) * smoothstep(0.6, 1, t);
  const snout = 0.14 + 0.86 * head;
  return Math.max(0.06, snout * rear);
}

/** Lofts an elliptical cross-section along the body axis; v=0 is the dorsal ridge. */
function buildBodyGeometry(spec: FishSpec, form: FishForm): THREE.BufferGeometry {
  const rings = 46;
  const radial = 30;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const hh = spec.hh;
  const hw = spec.hw * (form === 'flat' ? 1.25 : 1);
  for (let i = 0; i <= rings; i += 1) {
    const t = i / rings;
    const z = -0.5 + t;
    const r = bodyProfile(form, t);
    for (let j = 0; j <= radial; j += 1) {
      const theta = (j / radial) * Math.PI * 2 + Math.PI / 2;
      const sin = Math.sin(theta);
      const cos = Math.cos(theta);
      const belly = sin < 0 ? 0.9 : 1;
      const keel = sin > 0.86 ? 1.06 : 1;
      const slim = form === 'fish' ? 0.92 : 1;
      positions.push(cos * hw * r, sin * hh * r * belly * keel * slim, z);
      uvs.push(t, j / radial);
    }
  }
  for (let i = 0; i < rings; i += 1) {
    for (let j = 0; j < radial; j += 1) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const skinCache = new Map<string, THREE.CanvasTexture>();
const patternSeeds: Record<string, number> = {};

function patternRandom(key: string): () => number {
  let seed = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    seed ^= key.charCodeAt(index);
    seed = Math.imul(seed, 16777619);
  }
  patternSeeds[key] = seed >>> 0;
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Paints the species skin into a 512x256 canvas: dorsal → flank → belly gradient,
 * a faint iridescent sheen and the species pattern (bars, bands, spots, stars, patches).
 */
function skinTexture(spec: FishSpec, form: FishForm): THREE.CanvasTexture {
  const key = [spec.body, spec.belly, spec.accent, spec.pattern, form, spec.features?.join(',') ?? ''].join('|');
  const cached = skinCache.get(key);
  if (cached) {
    return cached;
  }
  const width = 512;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas is unavailable for the fish skin');
  }
  const body = new THREE.Color(spec.body);
  const belly = new THREE.Color(spec.belly);
  const dark = body.clone().multiplyScalar(0.6);
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, `#${dark.getHexString()}`);
  gradient.addColorStop(0.22, `#${body.getHexString()}`);
  gradient.addColorStop(0.5, `#${belly.getHexString()}`);
  gradient.addColorStop(0.78, `#${body.getHexString()}`);
  gradient.addColorStop(1, `#${dark.getHexString()}`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  // Iridescent flank sheen.
  const sheen = ctx.createLinearGradient(0, height * 0.3, 0, height * 0.7);
  sheen.addColorStop(0, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0.10)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, width, height);

  const random = patternRandom(key);
  ctx.fillStyle = spec.accent;
  ctx.strokeStyle = spec.accent;
  if (spec.pattern === 'stripes') {
    for (let x = 36; x < width; x += 46) {
      const bar = ctx.createLinearGradient(0, height * 0.08, 0, height * 0.92);
      bar.addColorStop(0, 'rgba(0,0,0,0)');
      bar.addColorStop(0.5, spec.accent);
      bar.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.42;
      ctx.fillStyle = bar;
      ctx.fillRect(x, height * 0.06, 15, height * 0.88);
    }
  } else if (spec.pattern === 'bands') {
    for (let x = 60; x < width; x += 96) {
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = spec.accent;
      ctx.fillRect(x, 0, 32, height);
    }
  } else if (spec.pattern === 'spots' || spec.pattern === 'stars') {
    const count = spec.pattern === 'stars' ? 26 : 20;
    for (let index = 0; index < count; index += 1) {
      const x = random() * width;
      const y = height * (0.16 + random() * 0.68);
      const radius = (spec.pattern === 'stars' ? 2.2 : 6.5) * (0.6 + random() * 0.9);
      ctx.globalAlpha = spec.pattern === 'stars' ? 0.75 : 0.55;
      ctx.beginPath();
      ctx.ellipse(x, y, radius, radius * 0.78, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (spec.pattern === 'patches') {
    for (let index = 0; index < 9; index += 1) {
      const x = random() * width;
      const y = height * (0.1 + random() * 0.7);
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      ctx.ellipse(x, y, 20 + random() * 26, 10 + random() * 14, random() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  skinCache.set(key, texture);
  return texture;
}

let scaleBump: THREE.CanvasTexture | null = null;

/** A staggered scale relief used as a subtle bump map on every fish body. */
function scaleBumpTexture(): THREE.CanvasTexture {
  if (scaleBump) {
    return scaleBump;
  }
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas is unavailable for the scale map');
  }
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  const step = 16;
  for (let row = 0; row < size / step + 1; row += 1) {
    for (let col = 0; col < size / step + 1; col += 1) {
      const cx = col * step + (row % 2 === 0 ? 0 : step / 2);
      const cy = row * step;
      const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, step * 0.62);
      grad.addColorStop(0, 'rgba(255,255,255,0.55)');
      grad.addColorStop(0.65, 'rgba(150,150,150,0.25)');
      grad.addColorStop(1, 'rgba(0,0,0,0.35)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, step * 0.62, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(12, 5);
  scaleBump = texture;
  return texture;
}

function buildFishContent(spec: FishSpec): { content: THREE.Group; tail?: THREE.Object3D; flapFins?: THREE.Object3D[] } {
  if (spec.features?.includes('seahorse')) {
    return buildSeahorseContent(spec);
  }
  const content = new THREE.Group();
  const hh = spec.hh;
  const hw = spec.hw;
  const form = spec.form ?? 'fish';
  const skin = skinTexture(spec, form);
  const scaleMap = scaleBumpTexture();
  const bodyMat = new THREE.MeshPhysicalMaterial({
    map: skin,
    bumpMap: scaleMap,
    bumpScale: 0.006,
    roughness: 0.4,
    metalness: 0.05,
    clearcoat: 0.55,
    clearcoatRoughness: 0.28,
    sheen: 0.4,
    sheenColor: new THREE.Color(spec.belly),
    envMapIntensity: 0.8,
  });
  const finTint = new THREE.Color(spec.fin).multiplyScalar(0.86).getStyle();
  const finMat = fishMaterial(finTint, { roughness: 0.55, glow: spec.glow ? 0.38 : 0, opacity: 0.9, transparent: true });
  const accentMat = fishMaterial(spec.accent, { roughness: 0.42, glow: spec.glow ? 1.4 : 0.15 });
  const darkMat = fishMaterial('#0d151d', { roughness: 0.24 });
  const whiteMat = fishMaterial('#ffffff', { roughness: 0.18, glow: 0.15 });

  // Sculpted body: a parametric loft with a fish profile (snout → deep flank → caudal peduncle).
  const body = new THREE.Mesh(buildBodyGeometry(spec, form), bodyMat);
  body.name = 'fish-body';
  content.add(body);

  // Eyes sunk into shallow sockets, with an amber iris ring and a specular catchlight.
  const eyeR = Math.max(0.016, Math.min(hh * 0.15, hw * 0.5));
  const eyeZ = -0.365;
  for (const side of [-1, 1]) {
    const socket = new THREE.Mesh(new THREE.TorusGeometry(eyeR * 1.05, eyeR * 0.22, 8, 18), darkMat);
    socket.position.set(side * hw * 0.66, hh * 0.2, eyeZ);
    socket.rotation.y = side * Math.PI / 2;
    content.add(socket);
    const eyeball = new THREE.Mesh(new THREE.SphereGeometry(eyeR, 12, 10), darkMat);
    eyeball.position.set(side * hw * 0.68, hh * 0.2, eyeZ);
    content.add(eyeball);
    const iris = new THREE.Mesh(new THREE.TorusGeometry(eyeR * 0.62, eyeR * 0.16, 6, 14), fishMaterial(spec.accent, { roughness: 0.35, glow: 0.12 }));
    iris.position.set(side * (hw * 0.68 + eyeR * 0.72), hh * 0.2, eyeZ);
    iris.rotation.y = side * Math.PI / 2;
    content.add(iris);
    const shine = new THREE.Mesh(new THREE.SphereGeometry(eyeR * 0.26, 6, 5), whiteMat);
    shine.position.set(side * (hw * 0.7 + eyeR * 0.62), hh * 0.2 + eyeR * 0.42, eyeZ - eyeR * 0.3);
    content.add(shine);
  }

  // Gill slit: a thin arc lying flat against each side of the head.
  for (const side of [-1, 1]) {
    const gill = new THREE.Mesh(
      new THREE.TorusGeometry(Math.max(hh * 0.5, 0.04), 0.0026, 4, 14, Math.PI * 0.55),
      fishMaterial(spec.accent, { roughness: 0.6, opacity: 0.5, transparent: true }),
    );
    gill.position.set(side * hw * 0.93, -hh * 0.08, -0.19);
    gill.rotation.set(0, side * Math.PI / 2, side * -1.15);
    content.add(gill);
  }

  // Lateral line: a faint darker streak along each flank.
  for (const side of [-1, 1]) {
    const line = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0028, 0.0028, 0.62, 5),
      fishMaterial(spec.accent, { roughness: 0.6, opacity: 0.32, transparent: true }),
    );
    line.rotation.x = Math.PI / 2;
    line.position.set(side * hw * 0.97, hh * 0.06, 0.02);
    content.add(line);
  }

  // Mouth slit at the snout tip: a flat dark line, not a shaded blob.
  const mouth = new THREE.Mesh(
    new THREE.SphereGeometry(1, 8, 5),
    new THREE.MeshBasicMaterial({ color: '#20120f', transparent: true, opacity: 0.75 }),
  );
  mouth.scale.set(hw * 0.2, hh * 0.05, 0.006);
  mouth.position.set(0, -hh * 0.14, -0.497);
  content.add(mouth);

  // Caudal fin: lunate for fast open-water fish, fan-shaped for flat fish, soft for eels.
  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, 0, 0.47);
  tailGroup.name = 'fish-tail';
  const spread = spec.tail * 1.15;
  const tailMat = fishMaterial(spec.fin, { roughness: 0.55, opacity: 0.92, transparent: true });
  const tailShape: [number, number][] = form === 'eel'
    ? [[0, 0], [0.1, 0.12 * spread], [0.24, 0.16 * spread], [0.24, -0.16 * spread], [0.1, -0.12 * spread]]
    : form === 'flat'
      ? [[0, 0], [0.08, 0.2 * spread], [0.2, 0.3 * spread], [0.26, 0], [0.2, -0.3 * spread], [0.08, -0.2 * spread]]
      : [[0, 0], [0.1, 0.12 * spread], [0.22, 0.26 * spread], [0.16, 0.06 * spread], [0.3, 0.02],
        [0.16, -0.06 * spread], [0.22, -0.26 * spread], [0.1, -0.12 * spread]];
  tailGroup.add(finPanel(tailShape, tailMat, 0.012));
  content.add(tailGroup);

  // Dorsal fin: spiny front + soft rear on perch/bass, a single soft sail elsewhere.
  const finHeight = spec.finHeight * (form === 'eel' ? 0.55 : 1.35);
  const spiny = spec.features?.includes('spiny') || spec.form === 'flat';
  content.add(finPanel([
    [-0.3, hh * 0.78],
    [-0.16, hh + finHeight * (spiny ? 1.15 : 0.9)],
    [0.02, hh + finHeight * (spiny ? 0.95 : 0.72)],
    [0.2, hh * 0.86],
    [0.3, hh * 0.62],
  ], finMat, 0.013));
  if (spiny) {
    content.add(finPanel([[0.02, hh + finHeight * 0.8], [0.16, hh + finHeight * 0.95], [0.28, hh * 0.66]], finMat, 0.011));
  }
  if (spec.features?.includes('flowingFin')) {
    content.add(finPanel([
      [-0.08, -hh * 0.82],
      [0.10, -hh * 0.76],
      [0.24, -hh - spec.finHeight * 0.9],
      [0.02, -hh - spec.finHeight * 0.45],
    ], finMat, 0.012));
  }

  // Pelvic pair under the belly.
  for (const side of [-1, 1]) {
    const pelvic = finPanel([[0, 0], [0.06, -0.02], [0.13, -0.11], [0.04, -0.09]], finMat, 0.008);
    pelvic.position.set(side * hw * 0.34, -hh * 0.78, -0.02);
    pelvic.rotation.z = side * 0.35;
    content.add(pelvic);
  }

  // Pectoral fins flutter while fighting.
  const flapFins: THREE.Object3D[] = [];
  const finScale = Math.max(0.45, Math.min(1.3, hh / 0.18));
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * hw * 0.86, -hh * 0.02, -0.1);
    pivot.rotation.y = side * 0.6;
    pivot.add(finPanel([
      [0, 0],
      [0.2 * finScale, -0.03 * finScale],
      [0.12 * finScale, -0.17 * finScale],
      [0.0, -0.06 * finScale],
    ], finMat, 0.008));
    content.add(pivot);
    flapFins.push(pivot);
  }

  // Optional features.
  if (spec.features?.includes('whiskers')) {
    const whiskerMat = fishMaterial(spec.accent, { roughness: 0.5 });
    for (const side of [-1, 1]) {
      for (const bend of [0.20, 0.40]) {
        const whisker = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.006, 0.22, 5), whiskerMat);
        whisker.position.set(side * hw * 0.32, -hh * 0.36 - bend * 0.08, -0.42);
        whisker.rotation.x = 1.0 + bend;
        whisker.rotation.z = side * (0.15 + bend * 0.4);
        content.add(whisker);
      }
    }
  }
  if (spec.features?.includes('lure')) {
    const stalkMat = finMat;
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.26, 6), stalkMat);
    stalk.position.set(0, hh + 0.13, -0.32);
    stalk.rotation.x = -0.55;
    content.add(stalk);
    const lure = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), fishMaterial(spec.accent, { glow: 2.0, roughness: 0.25 }));
    lure.position.set(0, hh + 0.205, -0.455);
    content.add(lure);
  }
  if (spec.features?.includes('beak')) {
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.17, 7), finMat);
    beak.rotation.x = -Math.PI / 2;
    beak.position.set(0, -hh * 0.24, -0.47);
    content.add(beak);
  }
  if (spec.features?.includes('finlets')) {
    for (const z of [0.16, 0.25, 0.34]) {
      for (const y of [hh * 0.72, -hh * 0.72]) {
        content.add(finPanel([[z - 0.025, y], [z + 0.025, y], [z + 0.075, y * 1.54]], accentMat, 0.012));
      }
    }
  }
  if (spec.features?.includes('crest')) {
    content.add(finPanel([[-0.26, hh + 0.01], [-0.08, hh + 0.16], [0.06, hh + 0.12], [0.28, hh + 0.01]], accentMat, 0.01));
  }
  if (form === 'whale') {
    // A broad forehead knob and two pale flippers make the whale silhouette readable.
    const brow = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), bodyMat);
    brow.scale.set(hw * 0.92, hh * 0.68, 0.17);
    brow.position.set(0, hh * 0.15, -0.33);
    content.add(brow);
  }
  return { content, tail: tailGroup, flapFins };
}

/**
 * Normalizes a hand-built or imported fish group to the local-space model contract.
 * Exported so GLB replacements can go through exactly the same contract.
 */
export function finalizeFishVisual(
  content: THREE.Group,
  tail?: THREE.Object3D,
  flapFins?: THREE.Object3D[],
): BuiltFishVisual {
  content.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(content);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  bounds.getSize(size);
  bounds.getCenter(center);
  const maxDimension = Math.max(size.x, size.y, size.z, 0.0001);
  const scale = 1 / maxDimension;
  content.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
  content.scale.multiplyScalar(scale);
  const wrapper = new THREE.Group();
  wrapper.add(content);
  const mouthLocalZ = (bounds.min.z - center.z) * scale;
  return { group: wrapper, tail, flapFins, mouthLocalZ };
}

export function buildProceduralFish(fishId: string, rarity: Rarity, weightGrams?: number): BuiltFishVisual & { worldLength: number } {
  const spec = specFor(fishId, rarity);
  const built = buildFishContent(spec);
  const visual = finalizeFishVisual(built.content, built.tail, built.flapFins);
  const worldLength = weightGrams === undefined ? spec.length : resolveFishLength(fishId, rarity, weightGrams);
  return { ...visual, worldLength };
}

/** A dark, semi-transparent generic fish shadow used during the BITE nibble. */
export function buildBiteShadowFish(): BuiltFishVisual {
  const shadowMaterial = new THREE.MeshBasicMaterial({
    color: '#062f3b',
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const spec: FishSpec = {
    length: 1.2, nominalWeightG: 500, hh: 0.19, hw: 0.075,
    body: '#062f3b', belly: '#0c3d46', fin: '#062f3b', accent: '#062f3b',
    tail: 1.2, finHeight: 0.22, pattern: 'none',
  };
  const built = buildFishContent(spec);
  built.content.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.material = shadowMaterial;
      object.castShadow = false;
      object.receiveShadow = false;
    }
  });
  return finalizeFishVisual(built.content, built.tail, built.flapFins);
}

export function fishModelIds(): string[] {
  return Object.keys(SPECIES);
}
