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

function buildFishContent(spec: FishSpec): { content: THREE.Group; tail?: THREE.Object3D; flapFins?: THREE.Object3D[] } {
  if (spec.features?.includes('seahorse')) {
    return buildSeahorseContent(spec);
  }
  const content = new THREE.Group();
  const hh = spec.hh;
  const hw = spec.hw;
  const form = spec.form ?? 'fish';
  const bodyMat = fishMaterial(spec.body, { roughness: 0.48, glow: spec.glow ? 0.12 : 0 });
  const bellyMat = fishMaterial(spec.belly, { roughness: 0.65, glow: spec.glow ? 0.15 : 0 });
  const finMat = fishMaterial(spec.fin, { roughness: 0.48, glow: spec.glow ? 0.38 : 0 });
  const accentMat = fishMaterial(spec.accent, { roughness: 0.42, glow: spec.glow ? 1.4 : 0.15 });
  const darkMat = fishMaterial('#111c28', { roughness: 0.3 });
  const whiteMat = fishMaterial('#ffffff', { roughness: 0.2, glow: 0.15 });

  // Tapered ellipsoid body: head at -Z, tail root at +Z.
  const taper = form === 'eel' ? 0.30 : form === 'whale' ? 0.18 : 0.30;
  const bodyGeometry = new THREE.SphereGeometry(1, 16, 10);
  const positions = bodyGeometry.getAttribute('position') as THREE.BufferAttribute;
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index);
    const y = positions.getY(index);
    const z = positions.getZ(index);
    const t = (z + 1) / 2;
    const narrow = 1 - taper * Math.pow(t, 1.7);
    const bellyLift = form === 'flat' ? 0 : 0;
    positions.setXYZ(index, x * hw * narrow, y * hh * narrow, z * 0.5);
    void bellyLift;
  }
  bodyGeometry.computeVertexNormals();
  const body = new THREE.Mesh(bodyGeometry, bodyMat);
  body.name = 'fish-body';
  content.add(body);

  // Two-tone belly shell, slightly proud of the body at the lower sides.
  const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), bellyMat);
  belly.scale.set(hw * 1.015, hh * 0.56, 0.34);
  belly.position.set(0, -hh * 0.44, 0.045);
  content.add(belly);

  // Forked tail.
  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, 0, 0.478);
  const spread = spec.tail;
  const tailMat = fishMaterial(spec.fin, { roughness: 0.62, opacity: 0.94, transparent: true });
  tailGroup.add(finPanel([
    [0, 0],
    [0.10, 0.13 * spread],
    [0.21, 0.24 * spread],
    [0.16, 0.055 * spread],
    [0.29, 0.02],
    [0.16, -0.055 * spread],
    [0.21, -0.24 * spread],
    [0.10, -0.13 * spread],
  ], tailMat, 0.014));
  content.add(tailGroup);

  // Dorsal fin (longer on flat fish and flowing-fin koi).
  const finHeight = spec.finHeight * (form === 'eel' ? 0.62 : 1);
  content.add(finPanel([
    [-0.28, hh * 0.80],
    [-0.10, hh + finHeight * 0.88],
    [0.08, hh + finHeight * 0.72],
    [0.31, hh * 0.64],
  ], finMat, 0.016));
  if (spec.features?.includes('flowingFin')) {
    content.add(finPanel([
      [-0.08, -hh * 0.82],
      [0.10, -hh * 0.76],
      [0.24, -hh - spec.finHeight * 0.9],
      [0.02, -hh - spec.finHeight * 0.45],
    ], finMat, 0.014));
  }

  // Small pair of pectoral fins; these also flutter while fighting.
  const flapFins: THREE.Object3D[] = [];
  const finScale = Math.max(0.45, Math.min(1.3, hh / 0.18));
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * hw * 0.88, -hh * 0.05, -0.12);
    pivot.rotation.y = side * 0.62;
    pivot.add(finPanel([
      [0, 0],
      [0.17 * finScale, -0.025 * finScale],
      [0.11 * finScale, -0.16 * finScale],
      [0.0, -0.055 * finScale],
    ], finMat, 0.01));
    content.add(pivot);
    flapFins.push(pivot);
  }

  // Eyes, placed just proud of both sides of the head.
  const eyeR = Math.max(0.018, hh * 0.125);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(eyeR, 8, 6), darkMat);
    eye.position.set(side * hw * 0.82, hh * 0.22, -0.30);
    content.add(eye);
    const shine = new THREE.Mesh(new THREE.SphereGeometry(eyeR * 0.34, 6, 4), whiteMat);
    shine.position.set(side * hw * 0.855, hh * 0.22 + eyeR * 0.35, -0.30 - eyeR * 0.75);
    content.add(shine);
  }

  // Pattern overlays.
  const patternMat = spec.pattern === 'stars' ? accentMat : fishMaterial(spec.accent, { roughness: 0.58 });
  const zSamples = spec.pattern === 'spots'
    ? [-0.30, -0.17, -0.025, 0.12, 0.25, 0.34]
    : [-0.27, -0.10, 0.07, 0.24, 0.34];
  zSamples.forEach((z, index) => {
    const t = (z / 0.5 + 1) / 2;
    const narrow = 1 - taper * Math.pow(t, 1.7);
    const side = index % 2 === 0 ? 1 : -1;
    if (spec.pattern === 'none') {
      return;
    }
    if (spec.pattern === 'stripes' || spec.pattern === 'bands') {
      for (const s of [-1, 1]) {
        const band = new THREE.Mesh(new THREE.SphereGeometry(1, 7, 5), patternMat);
        const bandScale = spec.pattern === 'bands' ? 0.075 : 0.038;
        band.scale.set(hw * 0.075, hh * (0.55 + (index % 2) * 0.12), bandScale);
        band.position.set(s * hw * narrow * 0.98, 0, z);
        content.add(band);
      }
      return;
    }
    if (spec.pattern === 'patches') {
      for (const s of [-1, 1]) {
        const patch = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), patternMat);
        patch.scale.set(hw * 0.11, hh * (0.24 + (index % 2) * 0.11), 0.085 + (index % 3) * 0.018);
        patch.position.set(s * hw * narrow * 0.96, hh * ((index % 3) - 1) * 0.24, z);
        content.add(patch);
      }
      return;
    }
    if (spec.pattern === 'stars') {
      const count = form === 'whale' ? 9 : 7;
      const starSide = index % 2 === 0 ? 1 : -1;
      for (let i = 0; i < 2; i += 1) {
        const star = new THREE.Mesh(new THREE.SphereGeometry(1, 6, 5), patternMat);
        const radius = hh * (0.055 + ((index * 7 + i * 3) % 5) * 0.018);
        star.scale.set(hw * 0.10, radius, radius * 0.62);
        const starZ = -0.32 + ((index * 2 + i) % count) / (count - 1) * 0.6;
        const starT = (starZ / 0.5 + 1) / 2;
        const starNarrow = 1 - taper * Math.pow(starT, 1.7);
        star.position.set(starSide * hw * starNarrow * 0.99, hh * ((index + i) % 3 - 1) * 0.3, starZ);
        content.add(star);
      }
      return;
    }
    if (spec.pattern === 'spots') {
      const size = spec.features?.includes('spotsBig') ? 1.45 : 1;
      for (const s of [-1, 1]) {
        const spot = new THREE.Mesh(new THREE.SphereGeometry(1, 7, 5), patternMat);
        spot.scale.set(hw * 0.085, hh * 0.13 * size, 0.065 * size);
        spot.position.set(s * hw * narrow * 0.985, hh * ((index % 3) - 1) * 0.43, z);
        content.add(spot);
      }
      return;
    }
    void side;
  });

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
