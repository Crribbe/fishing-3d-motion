import * as THREE from 'three';

/** Coarse pointer devices get a lighter renderer and a coarser water mesh. */
const IS_TOUCH_DEVICE = typeof window !== 'undefined'
  && ((window.matchMedia?.('(pointer: coarse)').matches ?? false) || 'ontouchstart' in window);
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  buildBiteShadowFish,
  buildProceduralFish,
  finalizeFishVisual,
  resolveFishLength,
  type BuiltFishVisual,
} from './fishModels';
import type { Fish, Rarity } from './types';

/**
 * V0.2 first-person harbor scene. The placeholder environments are still built from
 * Three.js primitives and can be replaced through the GLB asset manifest; the camera,
 * mouse-look, first-person rod, swing gesture and bobber are owned by this class.
 */

interface Look {
  skyTop: string;
  skyHorizon: string;
  skyBottom: string;
  fog: string;
  water: string;
  hemiSky: string;
  hemiGround: string;
  sunColor: string;
  hemiIntensity: number;
  sunIntensity: number;
  exposure: number;
  sunPosition: [number, number, number];
}

interface LookState {
  skyTop: THREE.Color;
  skyHorizon: THREE.Color;
  skyBottom: THREE.Color;
  fog: THREE.Color;
  water: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  sunColor: THREE.Color;
  hemiIntensity: number;
  sunIntensity: number;
  exposure: number;
  sunPosition: THREE.Vector3;
}

interface FirstPersonLayout {
  eyeY: number;
  eyeZ: number;
  pitch: number;
}

interface SpotEnvironment {
  root: THREE.Group;
  placeholder: THREE.Group;
  custom: THREE.Group;
}

interface FishJumper {
  group: THREE.Group;
  baseX: number;
  baseZ: number;
  phase: number;
  speed: number;
}

interface MeshOptions {
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  emissive?: string;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  transparent?: boolean;
}

interface ManifestModel {
  slot: 'spot' | 'fish';
  id?: string;
  file: string;
  scale?: number;
  position?: [number, number, number];
  rotationY?: number;
  replacePlaceholder?: boolean;
}

interface AssetManifest {
  models?: ManifestModel[];
}

type BobberMode = 'idle' | 'flying' | 'waiting' | 'bite' | 'fighting';
type SpotPhase = 'idle' | 'casting' | 'bite' | 'fighting';

interface LoadedFishAsset {
  template: THREE.Group;
  clips: THREE.AnimationClip[];
  mouthLocalZ: number;
  scaleMultiplier: number;
}

interface FishActor {
  root: THREE.Group;
  fish: Fish;
  phase: 'hooked' | 'caught' | 'escaped';
  phaseStartedAt: number;
  targetX: number;
  targetZ: number;
  worldLength: number;
  heroLength: number;
  mouthLocalZ: number;
  tail?: THREE.Object3D;
  flapFins: THREE.Object3D[];
  mixer: THREE.AnimationMixer | null;
  leapStartedAt: number;
  leapDuration: number;
  leapHeight: number;
  leapDirection: number;
  leapIndex: number;
  nextLeapAt: number;
  catchStart: THREE.Vector3;
  catchStartQuat: THREE.Quaternion;
  catchStartScale: number;
  escapeStart: THREE.Vector3;
  usingCustom: boolean;
}

interface SplashActor {
  points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  positions: Float32Array;
  velocities: Float32Array;
  ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  bornAt: number;
  duration: number;
}

interface StruggleProfile {
  amplitude: number;
  leapMin: number;
  leapMax: number;
  speed: number;
  leapBoost: number;
  leapHeight: number;
}

const SPOT_IDS = ['dawn_pier', 'coral_bay', 'abyss_bay'] as const;
const LOOK_SENSITIVITY = 0.0022;
/** The horizon is free: yaw wraps through a full turn instead of stopping at ±60°. */
const PITCH_MIN = -1.25;
const PITCH_MAX = 1.25;
const ROD_BASE_Y = -0.29;
const ROD_BASE_X = -1.16;
const CATCH_ANIMATION_SECONDS = 1.05;
const RARITY_ORDER: Rarity[] = ['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY'];
const STRUGGLE_PROFILES: Record<Rarity, StruggleProfile> = {
  COMMON: { amplitude: 0.0065, leapMin: 2.2, leapMax: 3.2, speed: 1.0, leapBoost: 0.65, leapHeight: 0.88 },
  UNCOMMON: { amplitude: 0.0095, leapMin: 1.8, leapMax: 2.7, speed: 1.12, leapBoost: 0.85, leapHeight: 0.96 },
  RARE: { amplitude: 0.0135, leapMin: 1.45, leapMax: 2.2, speed: 1.26, leapBoost: 1.02, leapHeight: 1.05 },
  EPIC: { amplitude: 0.019, leapMin: 1.1, leapMax: 1.75, speed: 1.44, leapBoost: 1.2, leapHeight: 1.14 },
  LEGENDARY: { amplitude: 0.027, leapMin: 0.8, leapMax: 1.35, speed: 1.66, leapBoost: 1.4, leapHeight: 1.24 },
};

const FIRST_PERSON_LAYOUTS: Record<string, FirstPersonLayout> = {
  dawn_pier: { eyeY: 2.25, eyeZ: -1.72, pitch: -0.22 },
  coral_bay: { eyeY: 2.0, eyeZ: -1.12, pitch: -0.22 },
  abyss_bay: { eyeY: 2.28, eyeZ: -1.32, pitch: -0.22 },
};

/** Eye height above the walkable ground; the fixed layouts used the same offset. */
const EYE_HEIGHT = 1.7;
const PLAYER_RADIUS = 0.35;
const WALK_SPEED = 2.7;
const RUN_SPEED = 4.5;

interface WalkBlocker {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface WalkArea {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  groundY: number;
  blockers: WalkBlocker[];
}

/**
 * Where the angler may stand. The areas follow the procedural geometry: the pier
 * deck (18.2 x 6.7 at y=0.55), the coral beach strip and the deep-bay rock shelf.
 * Water is simply "outside the rectangle", so the player stops at the edge.
 */
const WALK_AREAS: Record<string, WalkArea> = {
  dawn_pier: {
    minX: -8.5, maxX: 8.5, minZ: -2.45, maxZ: 3.75, groundY: 0.55,
    blockers: [
      { minX: -9.2, maxX: -7.8, minZ: -2.7, maxZ: -1.1 },
      { minX: 6.6, maxX: 7.6, minZ: 1.7, maxZ: 2.7 },
      { minX: 9.2, maxX: 12.2, minZ: -4.9, maxZ: -1.9 },
    ],
  },
  coral_bay: {
    minX: -9.0, maxX: 9.0, minZ: -1.55, maxZ: 3.45, groundY: 0.30,
    blockers: [
      { minX: -10.3, maxX: -8.6, minZ: 1.7, maxZ: 3.2 },
      { minX: 8.1, maxX: 9.7, minZ: 1.3, maxZ: 2.9 },
    ],
  },
  abyss_bay: {
    minX: -5.2, maxX: 5.2, minZ: -1.5, maxZ: 3.6, groundY: 0.58,
    blockers: [
      { minX: -5.6, maxX: -4.2, minZ: 3.0, maxZ: 4.4 },
      { minX: 4.0, maxX: 5.6, minZ: 3.0, maxZ: 4.4 },
    ],
  },
};

const LOOKS: Record<string, Look> = {
  dawn_pier: {
    skyTop: '#2b74b4',
    skyHorizon: '#addce9',
    skyBottom: '#f2c89c',
    fog: '#e7c19d',
    water: '#2b8fa3',
    hemiSky: '#fff0dc',
    hemiGround: '#2e5966',
    sunColor: '#ffd18d',
    hemiIntensity: 1.35,
    sunIntensity: 2.5,
    exposure: 1.06,
    sunPosition: [-23, 10.5, -55],
  },
  coral_bay: {
    skyTop: '#228fd5',
    skyHorizon: '#c4f4ed',
    skyBottom: '#9adbd7',
    fog: '#a9dee0',
    water: '#20aab0',
    hemiSky: '#e3fbff',
    hemiGround: '#2d8e91',
    sunColor: '#fff1cf',
    hemiIntensity: 1.5,
    sunIntensity: 2.75,
    exposure: 1.08,
    sunPosition: [16, 15.5, -52],
  },
  abyss_bay: {
    skyTop: '#03091c',
    skyHorizon: '#263d68',
    skyBottom: '#09182e',
    fog: '#0b1e39',
    water: '#0e3f60',
    hemiSky: '#719aff',
    hemiGround: '#09152e',
    sunColor: '#c3dcff',
    hemiIntensity: 1.05,
    sunIntensity: 1.7,
    exposure: 1.02,
    sunPosition: [15, 15.5, -50],
  },
};

function cloneLook(look: Look): LookState {
  return {
    skyTop: new THREE.Color(look.skyTop),
    skyHorizon: new THREE.Color(look.skyHorizon),
    skyBottom: new THREE.Color(look.skyBottom),
    fog: new THREE.Color(look.fog),
    water: new THREE.Color(look.water),
    hemiSky: new THREE.Color(look.hemiSky),
    hemiGround: new THREE.Color(look.hemiGround),
    sunColor: new THREE.Color(look.sunColor),
    hemiIntensity: look.hemiIntensity,
    sunIntensity: look.sunIntensity,
    exposure: look.exposure,
    sunPosition: new THREE.Vector3(...look.sunPosition),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Soft round sprite so splash droplets read as water, not as squares. */
function createDropletTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (!context) {
    return null;
  }
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.45, 'rgba(233,253,255,0.92)');
  gradient.addColorStop(1, 'rgba(233,253,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class HarborScene {
  private readonly container: HTMLElement;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private sky!: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private sunMesh!: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private sunGlow!: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private hemiLight!: THREE.HemisphereLight;
  private sunLight!: THREE.DirectionalLight;
  private water!: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private envTexture: THREE.Texture | null = null;
  private environments = new Map<string, SpotEnvironment>();
  private jumpers: FishJumper[] = [];
  private lookCurrent!: LookState;
  private lookTarget!: LookState;
  private mode: 'lobby' | 'spot' = 'lobby';
  private running = false;
  private elapsed = 0;
  private lastFrame = 0;
  private yaw = 0;
  private pitch = 0;

  // --- V0.4 shore movement -------------------------------------------------
  private playerX = 0;
  private playerZ = 0;
  private walkArea: WalkArea | null = null;
  private moveForward = 0;
  private moveStrafe = 0;
  private runHeld = false;
  private playerMoving = false;

  private rodRig!: THREE.Group;
  private rodTip!: THREE.Object3D;
  private bobber!: THREE.Group;
  private fishLine!: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private chargeMarker!: THREE.Group;
  private chargeMarkerMaterial!: THREE.MeshBasicMaterial;
  private readonly markerLow = new THREE.Color('#72e6f2');
  private readonly markerHigh = new THREE.Color('#ffd166');
  private charging = false;
  private chargePower = 0;
  private bobberMode: BobberMode = 'idle';
  private bobberStart = new THREE.Vector3();
  private bobberTarget = new THREE.Vector3();
  private flightStartedAt = 0;
  private flightDurationSec = 0.6;
  private castReleaseAt = -10;
  private reeling = false;
  private castMinDistanceMeters = 5.0;
  private castMaxDistanceMeters = 18.0;
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpC = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private fishAssets = new Map<string, LoadedFishAsset>();
  private hookedFish: FishActor | null = null;
  private biteShadow: BuiltFishVisual | null = null;
  private biteShadowStartedAt = -10;
  private splashes: SplashActor[] = [];
  private shakeYaw = 0;
  private shakePitch = 0;
  private shakeRoll = 0;
  private shakeAmplitude = 0;
  private strugglePulse = 0;
  private reducedMotion = false;
  private escapingUntil = 0;
  /** 0 at hook time, 1 when the fight is about to land: pulls the fish toward the rod. */
  private fightPull = 0;
  private splashTexture: THREE.Texture | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  init(): boolean {
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch (error) {
      console.warn('WebGL is unavailable; the CSS ocean fallback will be used.', error);
      return false;
    }

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, IS_TOUCH_DEVICE ? 1.25 : 1.8));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.domElement.className = 'scene-canvas';
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    this.container.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.container.classList.add('scene-lost');
    });

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xe7c19d, 30, 98);
    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.05, 220);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);
    this.reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.buildSkyAndSun();
    this.buildLights();
    this.buildWater();
    this.lookCurrent = cloneLook(LOOKS.dawn_pier);
    this.buildEnvironmentMap();
    this.lookTarget = cloneLook(LOOKS.dawn_pier);
    for (const spotId of SPOT_IDS) {
      this.environments.set(spotId, this.buildEnvironment(spotId));
    }
    this.buildFirstPersonRig();
    this.applyLookToScene();

    this.handleResize();
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', () => {
      this.lastFrame = performance.now();
    });
    void this.loadCustomAssets();

    this.showLobby();
    this.running = true;
    this.lastFrame = performance.now();
    requestAnimationFrame(this.frame);
    return true;
  }

  /** Called once after AUTH_OK so the 3D landing marker matches the server preview. */
  configureCast(_minPowerPermille: number, minDistanceMeters: number, maxDistanceMeters: number): void {
    this.castMinDistanceMeters = Math.max(0.5, minDistanceMeters);
    this.castMaxDistanceMeters = Math.max(this.castMinDistanceMeters, maxDistanceMeters);
  }

  showLobby(): void {
    this.mode = 'lobby';
    this.applySpotVisibility('dawn_pier');
    this.lookTarget = cloneLook(LOOKS.dawn_pier);
    this.resetCastVisuals();
    this.chargeMarker.visible = false;
    this.rodRig.visible = false;
    this.camera.fov = 42;
    this.camera.position.set(0, 4.05, 11.8);
    this.camera.lookAt(0, 1.55, -2.8);
    this.camera.updateProjectionMatrix();
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  enterSpot(spotId: string): void {
    const layout = FIRST_PERSON_LAYOUTS[spotId];
    if (!layout || !LOOKS[spotId]) {
      return;
    }
    this.mode = 'spot';
    this.applySpotVisibility(spotId);
    this.lookTarget = cloneLook(LOOKS[spotId]);
    this.resetCastVisuals();
    this.chargeMarker.visible = false;
    this.rodRig.visible = true;
    this.yaw = 0;
    this.pitch = layout.pitch;
    this.camera.fov = 55;
    this.walkArea = WALK_AREAS[spotId] ?? null;
    this.playerX = 0;
    this.playerZ = layout.eyeZ;
    this.moveForward = 0;
    this.moveStrafe = 0;
    this.runHeld = false;
    this.playerMoving = false;
    this.applyPlayerCamera();
    this.applyCameraRotation();
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  /** Mouse movement while pointer-locked: rotate the first-person view, clamped politely. */
  look(dx: number, dy: number): void {
    if (this.mode !== 'spot') {
      return;
    }
    // Wrap instead of clamping so the player can keep turning a full 360°.
    const nextYaw = this.yaw - dx * LOOK_SENSITIVITY;
    this.yaw = Math.atan2(Math.sin(nextYaw), Math.cos(nextYaw));
    this.pitch = clamp(this.pitch - dy * LOOK_SENSITIVITY, PITCH_MIN, PITCH_MAX);
    this.applyCameraRotation();
    if (this.charging) {
      this.updateChargeMarker(this.chargePower);
    }
  }

  // -------------------------------------------------------------------
  // V0.4: the angler walks along the shore and picks a casting spot
  // -------------------------------------------------------------------

  /** WASD/方向键 input, normalised in updatePlayer(); ignored while charging. */
  setMoveInput(forward: number, strafe: number, running: boolean): void {
    this.moveForward = clamp(forward, -1, 1);
    this.moveStrafe = clamp(strafe, -1, 1);
    this.runHeld = running;
  }

  getPlayerState(): { x: number; z: number; groundY: number; moving: boolean; walkable: boolean } {
    const groundY = this.walkArea?.groundY ?? 0;
    return {
      x: this.playerX,
      z: this.playerZ,
      groundY,
      moving: this.playerMoving,
      walkable: Boolean(this.walkArea),
    };
  }

  private applyPlayerCamera(): void {
    const groundY = this.walkArea?.groundY ?? 0;
    this.camera.position.set(this.playerX, groundY + EYE_HEIGHT, this.playerZ);
  }

  private updatePlayer(delta: number): void {
    if (this.mode !== 'spot' || !this.walkArea) {
      this.playerMoving = false;
      return;
    }
    // Charging the rod plants the feet: the swing is a stance, not a walk.
    const forward = this.charging ? 0 : this.moveForward;
    const strafe = this.charging ? 0 : this.moveStrafe;
    const length = Math.hypot(forward, strafe);
    if (length < 0.01) {
      this.playerMoving = false;
      this.applyPlayerCamera();
      return;
    }
    const speed = (this.runHeld ? RUN_SPEED : WALK_SPEED) * Math.min(1, length);
    const normForward = forward / Math.max(length, 1);
    const normStrafe = strafe / Math.max(length, 1);
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const step = speed * delta;
    const dx = (-sin * normForward + cos * normStrafe) * step;
    const dz = (-cos * normForward - sin * normStrafe) * step;

    const area = this.walkArea;
    const radius = PLAYER_RADIUS;
    let nextX = clamp(this.playerX + dx, area.minX + radius, area.maxX - radius);
    let nextZ = clamp(this.playerZ + dz, area.minZ + radius, area.maxZ - radius);

    // Slide around crates, palms and lamp posts instead of stopping dead.
    for (const blocker of area.blockers) {
      if (nextX > blocker.minX - radius && nextX < blocker.maxX + radius
        && nextZ > blocker.minZ - radius && nextZ < blocker.maxZ + radius) {
        const pushLeft = nextX - (blocker.minX - radius);
        const pushRight = (blocker.maxX + radius) - nextX;
        const pushBack = nextZ - (blocker.minZ - radius);
        const pushFront = (blocker.maxZ + radius) - nextZ;
        const smallest = Math.min(pushLeft, pushRight, pushBack, pushFront);
        if (smallest === pushLeft) {
          nextX = blocker.minX - radius;
        } else if (smallest === pushRight) {
          nextX = blocker.maxX + radius;
        } else if (smallest === pushBack) {
          nextZ = blocker.minZ - radius;
        } else {
          nextZ = blocker.maxZ + radius;
        }
      }
    }

    this.playerMoving = Math.abs(nextX - this.playerX) + Math.abs(nextZ - this.playerZ) > 0.0001;
    this.playerX = nextX;
    this.playerZ = nextZ;
    this.applyPlayerCamera();
  }

  getViewAngles(): { yaw: number; pitch: number } {
    return { yaw: this.yaw, pitch: this.pitch };
  }

  getDebugState() {
    const fish = this.hookedFish;
    return {
      mode: this.mode,
      bobberMode: this.bobberMode,
      charging: this.charging,
      chargePower: this.chargePower,
      reeling: this.reeling,
      player: {
        x: this.playerX,
        z: this.playerZ,
        groundY: this.walkArea?.groundY ?? 0,
        moving: this.playerMoving,
        walkable: Boolean(this.walkArea),
      },
      fish: fish ? {
        fishId: fish.fish.fishId,
        rarity: fish.fish.rarity,
        phase: fish.phase,
        usingCustom: fish.usingCustom,
        worldLength: fish.worldLength,
        position: fish.root.position.toArray(),
      } : null,
      biteShadowVisible: Boolean(this.biteShadow?.group.visible),
      shake: {
        yaw: this.shakeYaw,
        pitch: this.shakePitch,
        roll: this.shakeRoll,
        amplitude: this.shakeAmplitude,
        pulse: this.strugglePulse,
        rarity: fish?.fish.rarity ?? null,
        active: this.mode === 'spot' && this.bobberMode === 'fighting' && fish?.phase === 'hooked',
      },
    };
  }

  getStruggleProfiles(): Record<Rarity, StruggleProfile> {
    return {
      COMMON: { ...STRUGGLE_PROFILES.COMMON },
      UNCOMMON: { ...STRUGGLE_PROFILES.UNCOMMON },
      RARE: { ...STRUGGLE_PROFILES.RARE },
      EPIC: { ...STRUGGLE_PROFILES.EPIC },
      LEGENDARY: { ...STRUGGLE_PROFILES.LEGENDARY },
    };
  }

  /** Called on every mouse move during the left-button swing gesture. */
  setCastCharge(power: number, active: boolean): void {
    if (this.mode !== 'spot') {
      return;
    }
    this.chargePower = clamp(power, 0, 1);
    this.charging = active && this.bobberMode === 'idle';
    this.chargeMarker.visible = this.charging;
    if (this.charging) {
      this.updateChargeMarker(this.chargePower);
    }
  }

  cancelCharge(): void {
    this.charging = false;
    this.chargePower = 0;
    this.chargeMarker.visible = false;
  }

  /**
   * Releases the swing: the bobber is thrown from the first-person rod tip to a water
   * point in the current look direction. The landing distance grows linearly with the
   * gesture amplitude (0..1); the returned target can be ignored by the caller.
   */
  releaseCast(power: number): THREE.Vector3 {
    const normalized = clamp(power, 0, 1);
    this.clearHookedFish();
    this.escapingUntil = 0;
    if (this.biteShadow) {
      this.biteShadow.group.visible = false;
    }
    this.chargePower = normalized;
    this.charging = false;
    this.chargeMarker.visible = false;
    const landing = this.computeCastTarget(normalized);
    this.bobberStart.copy(this.rodTip.getWorldPosition(this.tmpA));
    this.bobberTarget.copy(landing);
    this.flightStartedAt = this.elapsed;
    this.flightDurationSec = 0.42 + normalized * 0.28;
    this.castReleaseAt = this.elapsed;
    this.bobberMode = 'flying';
    this.bobber.position.copy(this.bobberStart);
    this.bobber.visible = true;
    this.fishLine.visible = true;
    return landing;
  }

  setReeling(reeling: boolean): void {
    this.reeling = reeling;
  }

  /** Called on every FIGHT_TICK so the fish visibly comes closer while reeling. */
  setFightProgress(progressPercent: number): void {
    const target = clamp(progressPercent / 100, 0, 1);
    // Ease toward the target so tick updates do not snap the fish around.
    this.fightPull += (target - this.fightPull) * 0.22;
  }

  setFishingPhase(phase: SpotPhase): void {
    if (this.mode !== 'spot') {
      return;
    }
    const previous = this.bobberMode;
    if (phase === 'idle') {
      // Let a just-triggered escape animation finish before clearing the water.
      if (this.elapsed < this.escapingUntil) {
        this.charging = false;
        this.chargePower = 0;
        this.bobberMode = 'idle';
        this.bobber.visible = false;
        this.fishLine.visible = false;
        this.chargeMarker.visible = false;
        if (this.biteShadow) {
          this.biteShadow.group.visible = false;
        }
        return;
      }
      this.resetCastVisuals();
      this.chargeMarker.visible = false;
    } else if (phase === 'bite') {
      this.bobberMode = 'bite';
      this.bobber.visible = true;
      this.fishLine.visible = true;
      this.biteShadowStartedAt = this.elapsed;
      if (previous !== 'bite') {
        this.triggerSplash(this.bobberTarget, 0.55);
      }
    } else if (phase === 'fighting') {
      this.bobberMode = 'fighting';
      this.bobber.visible = true;
      this.fishLine.visible = true;
      if (this.biteShadow) {
        this.biteShadow.group.visible = false;
      }
    }
  }

  /** Called on FIGHT_START: reveals the species-correct fish and starts the hook jump. */
  setHookedFish(fish: Fish): void {
    if (this.mode !== 'spot') {
      return;
    }
    this.clearHookedFish();
    if (this.biteShadow) {
      this.biteShadow.group.visible = false;
    }
    this.fightPull = 0;
    const rarity = fish.rarity;
    const rarityIndex = Math.max(0, RARITY_ORDER.indexOf(rarity));
    const customAsset = this.fishAssets.get(fish.fishId) ?? this.fishAssets.get('*');
    const worldLength = resolveFishLength(fish.fishId, rarity, fish.weightGrams);
    let visualGroup: THREE.Group;
    let mouthLocalZ: number;
    let tail: THREE.Object3D | undefined;
    let flapFins: THREE.Object3D[] = [];
    if (customAsset) {
      visualGroup = cloneSkeleton(customAsset.template) as THREE.Group;
      mouthLocalZ = customAsset.mouthLocalZ;
    } else {
      const built = buildProceduralFish(fish.fishId, rarity, fish.weightGrams);
      visualGroup = built.group;
      mouthLocalZ = built.mouthLocalZ;
      tail = built.tail;
      flapFins = built.flapFins ?? [];
    }
    const scaleMultiplier = customAsset?.scaleMultiplier ?? 1;
    const root = new THREE.Group();
    root.name = 'hooked-fish';
    root.add(visualGroup);
    root.scale.setScalar(worldLength);
    root.position.set(this.bobberTarget.x, 0.12, this.bobberTarget.z);
    this.scene.add(root);

    let mixer: THREE.AnimationMixer | null = null;
    if (customAsset && customAsset.clips.length > 0) {
      mixer = new THREE.AnimationMixer(visualGroup);
      const clip = customAsset.clips.find((candidate) => /swim|idle|turn/i.test(candidate.name)) ?? customAsset.clips[0];
      try {
        mixer.clipAction(clip).play();
      } catch {
        mixer = null;
      }
    }
    this.hookedFish = {
      root,
      fish,
      phase: 'hooked',
      phaseStartedAt: this.elapsed,
      targetX: this.bobberTarget.x,
      targetZ: this.bobberTarget.z,
      worldLength,
      heroLength: clamp(worldLength * 0.55, 0.95, 1.7),
      mouthLocalZ: mouthLocalZ * scaleMultiplier,
      tail,
      flapFins,
      mixer,
      leapStartedAt: -100,
      leapDuration: 0.8,
      leapHeight: 1,
      leapDirection: 1,
      leapIndex: 0,
      nextLeapAt: this.elapsed + 1,
      catchStart: root.position.clone(),
      catchStartQuat: root.quaternion.clone(),
      catchStartScale: root.scale.x,
      escapeStart: root.position.clone(),
      usingCustom: Boolean(customAsset),
    };
    this.strugglePulse = 0;
    this.beginFishLeap(rarity, 1.06, 0.92);
    this.triggerSplash(root.position, 1.15 + rarityIndex * 0.13);
  }

  /** Called on CAUGHT: lifts the fish toward the camera before the result dialog opens. */
  beginCatchShow(fish: Fish): void {
    if (this.mode !== 'spot') {
      return;
    }
    if (!this.hookedFish) {
      this.setHookedFish(fish);
    }
    const actor = this.hookedFish;
    if (!actor) {
      return;
    }
    actor.phase = 'caught';
    actor.phaseStartedAt = this.elapsed;
    actor.catchStart.copy(actor.root.position);
    actor.catchStartQuat.copy(actor.root.quaternion);
    actor.catchStartScale = actor.root.scale.x;
    actor.heroLength = clamp(actor.heroLength, 0.95, 1.7);
    actor.nextLeapAt = Number.POSITIVE_INFINITY;
    this.bobber.visible = false;
    this.fishLine.visible = false;
    this.charging = false;
    this.chargeMarker.visible = false;
    this.strugglePulse = 0;
    this.triggerSplash(actor.catchStart, 1.25);
  }

  /** Called on ESCAPED: the fish thrashes free and dives before disappearing. */
  playEscape(): void {
    if (this.mode !== 'spot') {
      return;
    }
    const actor = this.hookedFish;
    if (actor && actor.phase === 'hooked') {
      actor.phase = 'escaped';
      actor.phaseStartedAt = this.elapsed;
      this.escapingUntil = this.elapsed + 0.62;
      actor.escapeStart.copy(actor.root.position);
      actor.nextLeapAt = Number.POSITIVE_INFINITY;
      this.bobber.visible = false;
      this.fishLine.visible = false;
      this.strugglePulse = 0;
      this.triggerSplash(actor.root.position, 1.0);
      return;
    }
    this.setFishingPhase('idle');
  }

  requestPointerLock(): Promise<void> {
    try {
      return Promise.resolve(this.renderer.domElement.requestPointerLock() as unknown as Promise<void> | void);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock();
    }
  }

  isPointerLocked(): boolean {
    return document.pointerLockElement === this.renderer.domElement;
  }

  private resetCastVisuals(): void {
    this.charging = false;
    this.chargePower = 0;
    this.bobberMode = 'idle';
    this.reeling = false;
    this.castReleaseAt = -10;
    this.flightDurationSec = 0;
    if (this.bobber) {
      this.bobber.visible = false;
      this.fishLine.visible = false;
    }
    this.clearSplashes();
    this.clearHookedFish();
    if (this.biteShadow) {
      this.biteShadow.group.visible = false;
    }
    this.shakeYaw = 0;
    this.shakePitch = 0;
    this.shakeRoll = 0;
    this.shakeAmplitude = 0;
    this.strugglePulse = 0;
  }

  private applySpotVisibility(spotId: string): void {
    for (const [id, environment] of this.environments) {
      environment.root.visible = id === spotId;
    }
  }

  private computeCastTarget(power: number): THREE.Vector3 {
    const normalized = clamp(power, 0, 1);
    const distance = this.castMinDistanceMeters
      + normalized * (this.castMaxDistanceMeters - this.castMinDistanceMeters);
    const dirX = -Math.sin(this.yaw);
    const dirZ = -Math.cos(this.yaw);
    return new THREE.Vector3(
      this.camera.position.x + dirX * distance,
      0.085,
      this.camera.position.z + dirZ * distance,
    );
  }

  private updateChargeMarker(power: number): void {
    if (!this.chargeMarker) {
      return;
    }
    const target = this.computeCastTarget(power);
    this.chargeMarker.position.set(target.x, 0.045, target.z);
    this.chargeMarkerMaterial.color.lerpColors(this.markerLow, this.markerHigh, power);
    this.chargeMarkerMaterial.opacity = 0.62 + power * 0.3;
  }

  // -------------------------------------------------------------------
  // Base scene
  // -------------------------------------------------------------------
  private buildSkyAndSun(): void {
    const skyGeometry = new THREE.SphereGeometry(100, 32, 20);
    const skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColor: { value: new THREE.Color('#3f77ad') },
        horizonColor: { value: new THREE.Color('#ffd0a0') },
        bottomColor: { value: new THREE.Color('#eaa97c') },
      },
      vertexShader: `
        varying vec3 vWorldPosition;
        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPosition.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPosition;
        void main() {
          float h = normalize(vWorldPosition + vec3(0.0, 12.0, 0.0)).y;
          vec3 color = h >= 0.0
            ? mix(horizonColor, topColor, pow(max(h, 0.0), 0.48))
            : mix(horizonColor, bottomColor, min(1.0, abs(h) * 5.0));
          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });
    this.sky = new THREE.Mesh(skyGeometry, skyMaterial);
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);

    this.sunMesh = new THREE.Mesh(
      new THREE.SphereGeometry(2.8, 24, 18),
      new THREE.MeshBasicMaterial({ color: '#ffd092', fog: false, toneMapped: false }),
    );
    this.sunGlow = new THREE.Mesh(
      new THREE.SphereGeometry(4.6, 24, 18),
      new THREE.MeshBasicMaterial({
        color: '#ffd092',
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    );
    this.scene.add(this.sunGlow, this.sunMesh);
  }

  private buildLights(): void {
    this.hemiLight = new THREE.HemisphereLight('#ffe6c4', '#2e5966', 1.35);
    this.scene.add(this.hemiLight);
    this.sunLight = new THREE.DirectionalLight('#ffd092', 2.5);
    this.sunLight.position.set(-9, 15, 8);
    this.scene.add(this.sunLight);
  }

  private buildWater(): void {
    const geometry = new THREE.PlaneGeometry(150, 105, IS_TOUCH_DEVICE ? 48 : 96, IS_TOUCH_DEVICE ? 32 : 64);
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color('#124a5c') },
        uShallow: { value: new THREE.Color('#2f9fb3') },
        uSkyTop: { value: new THREE.Color('#2b74b4') },
        uSkyHorizon: { value: new THREE.Color('#addce9') },
        uSunColor: { value: new THREE.Color('#ffd092') },
        uSunDir: { value: new THREE.Vector3(-0.4, 0.75, 0.35) },
        uFogColor: { value: new THREE.Color('#e7c19d') },
        uFogNear: { value: 26 },
        uFogFar: { value: 96 },
        uOpacity: { value: 0.97 },
      },
      vertexShader: `
        uniform float uTime;
        varying vec3 vWorld;
        varying vec3 vNormalW;
        varying float vCrest;
        void main() {
          vec3 p = position;
          float w1 = sin(p.x * 0.42 + uTime * 0.9);
          float w2 = sin(p.z * 0.55 - uTime * 0.7);
          float w3 = sin((p.x + p.z) * 0.23 + uTime * 0.5);
          float w4 = sin((p.x - p.z) * 0.9 + uTime * 1.6);
          float w5 = sin((p.x * 1.7 + p.z * 1.3) + uTime * 2.3);
          float h = w1 * 0.05 + w2 * 0.04 + w3 * 0.03 + w4 * 0.014 + w5 * 0.007;
          p.y += h;
          float dx = cos(p.x * 0.42 + uTime * 0.9) * 0.42 * 0.05
                   + cos((p.x + p.z) * 0.23 + uTime * 0.5) * 0.23 * 0.03
                   + cos((p.x - p.z) * 0.9 + uTime * 1.6) * 0.9 * 0.012;
          float dz = -cos(p.z * 0.55 - uTime * 0.7) * 0.55 * 0.04
                   + cos((p.x + p.z) * 0.23 + uTime * 0.5) * 0.23 * 0.03
                   - cos((p.x - p.z) * 0.9 + uTime * 1.6) * 0.9 * 0.014;
          float dx2 = cos((p.x * 1.7 + p.z * 1.3) + uTime * 2.3) * 1.7 * 0.007;
          float dz2 = cos((p.x * 1.7 + p.z * 1.3) + uTime * 2.3) * 1.3 * 0.007;
          vNormalW = normalize(vec3(-(dx + dx2) * 2.1, 1.0, -(dz + dz2) * 2.1));
          vec4 world = modelMatrix * vec4(p, 1.0);
          vWorld = world.xyz;
          vCrest = h;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uSkyTop;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;
        uniform float uOpacity;
        varying vec3 vWorld;
        varying vec3 vNormalW;
        varying float vCrest;
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorld);
          float ndv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = pow(1.0 - ndv, 3.2);
          fresnel = mix(0.04, 0.62, fresnel);

          vec3 R = reflect(-V, N);
          float skyT = clamp(R.y * 1.35 + 0.08, 0.0, 1.0);
          vec3 sky = mix(uSkyHorizon, uSkyTop, skyT);

          // Water body colour: shallow near the viewer, deep toward the horizon.
          float depth = clamp((2.5 + vWorld.z) / 90.0, 0.0, 1.0);
          vec3 body = mix(uShallow, uDeep, depth);
          body += vec3(0.02, 0.05, 0.04) * vCrest * 6.0;

          vec3 color = mix(body, sky, fresnel);

          // Sun glints: a tight highlight plus a wider sheen.
          vec3 L = normalize(uSunDir);
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 320.0);
          float sheen = pow(max(dot(N, H), 0.0), 26.0);
          color += uSunColor * spec * 2.4;
          color += uSunColor * sheen * 0.16;

          float dist = length(cameraPosition - vWorld);
          float fog = smoothstep(uFogNear, uFogFar, dist);
          color = mix(color, uFogColor, fog);

          gl_FragColor = vec4(color, uOpacity);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.water = new THREE.Mesh(geometry, material);
    this.water.position.set(0, 0, -35);
    this.water.renderOrder = 1;
    this.scene.add(this.water);
  }

  /**
   * Small equirectangular sky baked into a PMREM environment so PBR materials
   * (fish clearcoat, wet wood, water) pick up believable sky reflections.
   */
  private buildEnvironmentMap(): void {
    if (!this.renderer) {
      return;
    }
    const look = this.lookCurrent;
    const width = 256;
    const height = 128;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, `#${look.skyTop.getHexString()}`);
    sky.addColorStop(0.48, `#${look.skyHorizon.getHexString()}`);
    sky.addColorStop(0.52, `#${look.skyBottom.getHexString()}`);
    sky.addColorStop(0.62, `#${look.skyHorizon.clone().multiplyScalar(0.7).getHexString()}`);
    sky.addColorStop(1, `#${look.skyTop.clone().multiplyScalar(0.28).getHexString()}`);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    // Sun disc on the horizon, matching the directional light colour.
    const sunX = width * 0.5;
    const sunY = height * 0.47;
    const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, width * 0.22);
    glow.addColorStop(0, `#${look.sunColor.getHexString()}`);
    glow.addColorStop(0.25, `rgba(255,214,160,0.55)`);
    glow.addColorStop(1, 'rgba(255,214,160,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    const texture = new THREE.CanvasTexture(canvas);
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture?.dispose();
    this.envTexture = pmrem.fromEquirectangular(texture).texture;
    this.scene.environment = this.envTexture;
    texture.dispose();
    pmrem.dispose();
  }

  private buildEnvironment(spotId: string): SpotEnvironment {
    const root = new THREE.Group();
    root.name = `environment:${spotId}`;
    root.visible = false;
    const placeholder = new THREE.Group();
    placeholder.name = `placeholder:${spotId}`;
    const custom = new THREE.Group();
    custom.name = `custom:${spotId}`;
    root.add(placeholder, custom);
    this.scene.add(root);
    const environment = { root, placeholder, custom };

    if (spotId === 'dawn_pier') {
      this.buildDawnPier(placeholder);
    } else if (spotId === 'coral_bay') {
      this.buildCoralBay(placeholder);
    } else {
      this.buildAbyssBay(placeholder);
    }
    return environment;
  }

  private applyLookToScene(): void {
    const look = this.lookCurrent;
    this.sky.material.uniforms.topColor.value.copy(look.skyTop);
    this.sky.material.uniforms.horizonColor.value.copy(look.skyHorizon);
    this.sky.material.uniforms.bottomColor.value.copy(look.skyBottom);
    (this.scene.fog as THREE.Fog).color.copy(look.fog);
    const waterUniforms = this.water.material.uniforms;
    waterUniforms.uDeep.value.copy(look.water).multiplyScalar(0.34);
    waterUniforms.uShallow.value.copy(look.water).multiplyScalar(1.05);
    waterUniforms.uSkyTop.value.copy(look.skyTop);
    waterUniforms.uSkyHorizon.value.copy(look.skyHorizon);
    waterUniforms.uSunColor.value.copy(look.sunColor);
    waterUniforms.uSunDir.value.copy(look.sunPosition).normalize();
    waterUniforms.uFogColor.value.copy(look.fog);
    this.hemiLight.color.copy(look.hemiSky);
    this.hemiLight.groundColor.copy(look.hemiGround);
    this.hemiLight.intensity = look.hemiIntensity;
    this.sunLight.color.copy(look.sunColor);
    this.sunLight.intensity = look.sunIntensity;
    this.sunMesh.material.color.copy(look.sunColor);
    this.sunGlow.material.color.copy(look.sunColor);
    this.sunMesh.position.copy(look.sunPosition);
    this.sunGlow.position.copy(look.sunPosition);
    this.renderer.toneMappingExposure = look.exposure;
  }

  private updateLook(delta: number): void {
    const alpha = 1 - Math.exp(-delta * 1.8);
    const current = this.lookCurrent;
    const target = this.lookTarget;
    for (const key of ['skyTop', 'skyHorizon', 'skyBottom', 'fog', 'water', 'hemiSky', 'hemiGround', 'sunColor'] as const) {
      current[key].lerp(target[key], alpha);
    }
    current.hemiIntensity += (target.hemiIntensity - current.hemiIntensity) * alpha;
    current.sunIntensity += (target.sunIntensity - current.sunIntensity) * alpha;
    current.exposure += (target.exposure - current.exposure) * alpha;
    current.sunPosition.lerp(target.sunPosition, alpha);
    this.applyLookToScene();
  }

  private updateWater(time: number): void {
    this.water.material.uniforms.uTime.value = time;
  }

  // -------------------------------------------------------------------
  // Environment helpers and the three placeholder spots
  // -------------------------------------------------------------------

  private mesh(
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    color: string,
    x = 0,
    y = 0,
    z = 0,
    options: MeshOptions = {},
  ): THREE.Mesh {
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: options.roughness ?? 0.82,
      metalness: options.metalness ?? 0.02,
      flatShading: true,
      emissive: options.emissive ?? '#000000',
      emissiveIntensity: options.emissiveIntensity ?? 0,
      transparent: options.transparent ?? false,
      opacity: options.opacity ?? 1,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.set(options.rx ?? 0, options.ry ?? 0, options.rz ?? 0);
    mesh.scale.set(options.sx ?? 1, options.sy ?? 1, options.sz ?? 1);
    parent.add(mesh);
    return mesh;
  }

  private box(parent: THREE.Object3D, w: number, h: number, d: number, color: string, x: number, y: number, z: number, options: MeshOptions = {}): THREE.Mesh {
    return this.mesh(parent, new THREE.BoxGeometry(w, h, d), color, x, y, z, options);
  }

  private cylinder(parent: THREE.Object3D, radiusTop: number, radiusBottom: number, height: number, color: string, x: number, y: number, z: number, segments = 8, options: MeshOptions = {}): THREE.Mesh {
    return this.mesh(parent, new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments), color, x, y, z, options);
  }

  private sphere(parent: THREE.Object3D, radius: number, color: string, x: number, y: number, z: number, options: MeshOptions = {}): THREE.Mesh {
    return this.mesh(parent, new THREE.SphereGeometry(radius, 10, 7), color, x, y, z, options);
  }

  private rock(parent: THREE.Object3D, radius: number, color: string, x: number, y: number, z: number, options: MeshOptions = {}): THREE.Mesh {
    return this.mesh(parent, new THREE.DodecahedronGeometry(radius, 0), color, x, y, z, options);
  }

  private cloud(parent: THREE.Object3D, x: number, y: number, z: number, scale: number, color = '#fff2df'): void {
    const group = new THREE.Group();
    const material = new THREE.MeshBasicMaterial({ color, fog: false, transparent: true, opacity: 0.9, toneMapped: false });
    const puffs: Array<[number, number, number, number]> = [
      [0, 0, 0, 1.25],
      [1.2, 0.12, 0.1, 0.95],
      [-1.25, -0.1, 0.05, 0.82],
      [0.45, 0.48, 0, 0.78],
      [-0.55, 0.3, 0.1, 0.7],
    ];
    for (const [px, py, pz, size] of puffs) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 6), material);
      puff.position.set(px, py, pz);
      puff.scale.z = 0.55;
      group.add(puff);
    }
    group.position.set(x, y, z);
    group.scale.setScalar(scale);
    parent.add(group);
  }

  private lantern(parent: THREE.Object3D, x: number, z: number, baseY: number, color: string): void {
    this.cylinder(parent, 0.1, 0.14, 1.75, '#3a3437', x, baseY + 0.88, z, 6);
    this.sphere(parent, 0.23, color, x, baseY + 1.86, z, { emissive: color, emissiveIntensity: 2.6, roughness: 0.3 });
  }

  private addJumper(parent: THREE.Object3D, color: string, x: number, z: number, phase: number, speed: number, glowing = false): void {
    const group = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.4,
      metalness: 0.15,
      flatShading: true,
      emissive: glowing ? '#38c5db' : '#000000',
      emissiveIntensity: glowing ? 0.9 : 0,
    });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 5), material);
    body.scale.set(1.7, 0.58, 0.42);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.48, 4), material);
    tail.position.x = -0.64;
    tail.rotation.z = Math.PI / 2;
    group.add(body, tail);
    group.visible = false;
    parent.add(group);
    this.jumpers.push({ group, baseX: x, baseZ: z, phase, speed });
  }

  private buildDawnPier(group: THREE.Group): void {
    const wood = '#b47b51';
    const woodDark = '#5b3b2d';
    this.box(group, 18.2, 0.34, 6.7, wood, 0, 0.38, 0.7);
    for (let z = -2.5; z <= 3.8; z += 0.55) {
      this.box(group, 18.15, 0.018, 0.055, '#8a5a3d', 0, 0.556, z);
    }
    for (const x of [-8.7, -4.4, 0, 4.4, 8.7]) {
      this.box(group, 0.32, 0.22, 6.8, woodDark, x, 0.14, 0.7);
    }
    for (const x of [-8.6, 8.6]) {
      for (const z of [-2.35, 3.55]) {
        this.cylinder(group, 0.15, 0.19, 1.5, woodDark, x, 0.7, z, 7);
        this.cylinder(group, 0.2, 0.2, 0.08, '#d5a36d', x, 1.47, z, 7);
      }
    }
    this.lantern(group, -8.15, -2.15, 0.55, '#ffc26d');
    this.lantern(group, 8.15, -2.15, 0.55, '#ffc26d');

    // A tiny boathouse at the right edge gives the pier a recognizable silhouette.
    const hut = new THREE.Group();
    hut.position.set(10.7, 0.55, -3.4);
    this.box(hut, 3.1, 2.3, 2.8, '#f0e2c9', 0, 1.15, 0);
    this.mesh(hut, new THREE.ConeGeometry(2.55, 1.25, 4), '#c96f57', 0, 2.9, 0, { ry: Math.PI / 4 });
    this.box(hut, 0.8, 0.75, 0.08, '#ffd582', -0.6, 1.45, 1.42, { emissive: '#ffc76a', emissiveIntensity: 0.55 });
    this.box(hut, 0.55, 1.35, 0.08, '#6b4335', 0.65, 0.93, 1.42);
    this.box(hut, 3.4, 0.25, 3.1, woodDark, 0, 0.06, 0);
    group.add(hut);

    this.rock(group, 1.1, '#6e7f91', -10.5, 0.25, -6.1, { sx: 1.3, sy: 0.65, sz: 0.9, ry: 0.5 });
    this.rock(group, 0.65, '#7e8c9b', -8.9, 0.12, -6.8, { sx: 1.2, sy: 0.7, sz: 1, ry: 1.3 });
    this.rock(group, 0.8, '#6b7b8d', 11.3, 0.15, -7.1, { sx: 1.2, sy: 0.75, sz: 1, ry: 0.2 });
    this.cloud(group, -17, 12.5, -42, 1.4, '#ffe8d4');
    this.cloud(group, 15, 14.5, -48, 1.1, '#ffe5d1');
    this.cloud(group, 1, 16.5, -58, 0.8, '#fff0de');
    this.addJumper(group, '#f2b35e', -4.7, -11, 0.05, 0.115);
    this.addJumper(group, '#dceaf0', 3.8, -13, 0.48, 0.09);
  }

  private buildCoralBay(group: THREE.Group): void {
    const sand = '#f0d49f';
    this.sphere(group, 1, sand, 0, 0.03, 1.1, { sx: 11.6, sy: 0.36, sz: 2.9, roughness: 1 });
    this.sphere(group, 1, '#e8c98f', -7.5, 0.02, 1.8, { sx: 5.4, sy: 0.3, sz: 2.4, roughness: 1 });
    this.sphere(group, 1, '#f2d9a8', 7.8, 0.02, 1.7, { sx: 5.2, sy: 0.28, sz: 2.2, roughness: 1 });

    const coralColors = ['#ff8e82', '#ffb36d', '#c291e8', '#ef78a4', '#59cdbb'];
    const clusters: Array<[number, number, number]> = [
      [-10.6, -7.1, 1.0],
      [-6.6, -8.5, 1.3],
      [10.3, -7.6, 1.15],
      [6.5, -8.7, 0.9],
      [-1.1, -10.5, 1.25],
    ];
    clusters.forEach(([cx, cz, size], index) => {
      const base = coralColors[index % coralColors.length];
      this.cylinder(group, 0.16 * size, 0.25 * size, 1.0 * size, base, cx, 0.38 * size, cz, 6);
      this.cylinder(group, 0.1 * size, 0.16 * size, 0.85 * size, base, cx - 0.38 * size, 0.55 * size, cz + 0.1, 5, { rz: -0.5 });
      this.cylinder(group, 0.08 * size, 0.14 * size, 0.8 * size, base, cx + 0.34 * size, 0.64 * size, cz - 0.05, 5, { rz: 0.45 });
      this.sphere(group, 0.26 * size, '#ffe0aa', cx + 0.05 * size, 0.92 * size, cz, { sy: 0.8 });
      this.rock(group, 0.42 * size, '#6e9ba9', cx + 0.65 * size, 0.1, cz + 0.3, { sy: 0.55, ry: index });
    });

    this.palm(group, -9.5, 2.45, 0.3, 0.12, '#4d9c70', '#78b66e');
    this.palm(group, 8.9, 2.1, 0.28, -0.1, '#408d70', '#75b271');

    // A small fishing boat resting on the far water.
    const boat = new THREE.Group();
    boat.position.set(9.4, 0.22, -7.3);
    boat.rotation.y = -0.28;
    this.box(boat, 2.8, 0.34, 0.92, '#e49a66', 0, 0.15, 0);
    this.box(boat, 2.2, 0.12, 0.68, '#6a4a38', 0, 0.34, 0);
    this.box(boat, 1.0, 0.12, 0.12, '#f2d8a3', 0.3, 0.44, 0);
    group.add(boat);

    this.cloud(group, -15, 13.5, -46, 1.25, '#f5fffb');
    this.cloud(group, 14, 15, -50, 1.0, '#f4fffc');
    this.cloud(group, 3, 17, -58, 0.75, '#f4fffc');
    this.addJumper(group, '#ffcf73', -5.4, -10, 0.2, 0.135);
    this.addJumper(group, '#ff9182', 4.2, -12, 0.66, 0.1);
  }

  private palm(parent: THREE.Object3D, x: number, z: number, baseY: number, lean: number, dark: string, light: string): void {
    const group = new THREE.Group();
    group.position.set(x, baseY, z);
    group.rotation.z = lean;
    this.cylinder(group, 0.16, 0.27, 3.4, '#a8764c', 0, 1.65, 0, 7);
    const crown = new THREE.Group();
    crown.position.y = 3.36;
    for (let i = 0; i < 7; i += 1) {
      const angle = (i / 7) * Math.PI * 2;
      const leaf = this.mesh(crown, new THREE.SphereGeometry(1, 5, 3), i % 2 === 0 ? dark : light,
        Math.cos(angle) * 0.95, -0.06, Math.sin(angle) * 0.95,
        { sx: 1.25, sy: 0.08, sz: 0.34, ry: -angle });
      leaf.rotation.z = -0.18;
    }
    this.sphere(crown, 0.18, '#805936', 0, 0.02, 0);
    group.add(crown);
    parent.add(group);
  }

  private buildAbyssBay(group: THREE.Group): void {
    this.mesh(group, new THREE.DodecahedronGeometry(1, 1), '#2c3855', 0, 0.33, 0.65, { sx: 10.2, sy: 0.3, sz: 2.45, ry: 0.05 });
    this.rock(group, 1.3, '#35425f', -9.5, 0.24, -0.1, { sx: 1.3, sy: 1.0, sz: 1.4, ry: 0.6 });
    this.rock(group, 0.8, '#2c3852', 9.9, 0.24, 0.0, { sx: 1.2, sy: 1.2, sz: 1.3, ry: 1.1 });
    this.rock(group, 0.9, '#27344f', 10.4, 0.1, -6.8, { sx: 1.3, sy: 0.7, sz: 1.1 });
    this.rock(group, 0.7, '#26334e', -10.3, 0.16, -7.4, { sx: 1.1, sy: 0.9, sz: 1.0, ry: 0.8 });
    this.lantern(group, -8.8, 1.1, 0.54, '#ffb45f');
    this.lantern(group, 8.8, 1.1, 0.54, '#6ed8ff');
    this.lantern(group, -9.5, -0.2, 0.54, '#6ed8ff');
    this.lantern(group, 9.5, -0.2, 0.54, '#ffb45f');

    // Stylised whale tail rising out of the dark water.
    const tail = new THREE.Group();
    tail.position.set(5.6, 0.22, -23);
    const whaleMaterial = '#173655';
    this.sphere(tail, 1, whaleMaterial, 0, 0.05, 0, { sx: 3.6, sy: 0.36, sz: 1.0, emissive: '#123d63', emissiveIntensity: 0.45 });
    this.mesh(tail, new THREE.ConeGeometry(0.8, 4.6, 5), whaleMaterial, -0.62, 2.25, 0, { rz: 0.38, emissive: '#18517c', emissiveIntensity: 0.4 });
    this.mesh(tail, new THREE.ConeGeometry(0.8, 4.6, 5), whaleMaterial, 0.62, 2.25, 0, { rz: -0.38, emissive: '#18517c', emissiveIntensity: 0.4 });
    this.mesh(tail, new THREE.ConeGeometry(0.42, 1.4, 5), whaleMaterial, 0, 1.25, 0, {});
    group.add(tail);

    // Stars and slow drifting plankton lights.
    const starPositions: number[] = [];
    let starSeed = 481516;
    const random = (): number => {
      starSeed = (starSeed * 1664525 + 1013904223) >>> 0;
      return starSeed / 4294967296;
    };
    for (let i = 0; i < 210; i += 1) {
      starPositions.push((random() - 0.5) * 110, 5 + random() * 44, -18 - random() * 68);
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
    const stars = new THREE.Points(starGeometry, new THREE.PointsMaterial({
      color: '#d8e7ff',
      size: 0.3,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      fog: false,
      sizeAttenuation: true,
    }));
    group.add(stars);

    const glowPositions: number[] = [];
    for (let i = 0; i < 46; i += 1) {
      glowPositions.push((random() - 0.5) * 24, 0.25 + random() * 3.4, -10 + random() * 8);
    }
    const glowGeometry = new THREE.BufferGeometry();
    glowGeometry.setAttribute('position', new THREE.Float32BufferAttribute(glowPositions, 3));
    const glow = new THREE.Points(glowGeometry, new THREE.PointsMaterial({
      color: '#66e3ff',
      size: 0.12,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    group.add(glow);
    this.addJumper(group, '#42b9da', -5.2, -11.5, 0.14, 0.12, true);
    this.addJumper(group, '#7a8eff', 3.6, -14, 0.55, 0.095, true);
  }

  private updateJumpers(time: number): void {
    for (const jumper of this.jumpers) {
      const cycle = ((time * jumper.speed + jumper.phase) % 1 + 1) % 1;
      if (cycle < 0.125) {
        const progress = cycle / 0.125;
        jumper.group.visible = true;
        jumper.group.position.set(
          jumper.baseX - 0.95 + progress * 1.9,
          0.02 + Math.sin(progress * Math.PI) * 1.05,
          jumper.baseZ,
        );
        jumper.group.rotation.z = -Math.cos(progress * Math.PI) * 0.9;
      } else {
        jumper.group.visible = false;
      }
    }
  }

  // -------------------------------------------------------------------
  // First-person rig, bobber, charge marker
  // -------------------------------------------------------------------

  private buildFirstPersonRig(): void {
    this.rodRig = new THREE.Group();
    this.rodRig.name = 'first-person-rod';
    this.rodRig.position.set(0.30, ROD_BASE_Y, -0.46);
    this.rodRig.rotation.set(ROD_BASE_X, 0, 0.11);
    this.camera.add(this.rodRig);

    // Rod shaft, cork grip, reel and gold bands. Everything is sized for the near
    // camera; the tip moves up/back during a charge and flicks forward on release.
    this.cylinder(this.rodRig, 0.0065, 0.021, 2.62, '#243b45', 0, 1.35, 0, 6,
      { metalness: 0.35, roughness: 0.42 });
    this.cylinder(this.rodRig, 0.028, 0.032, 0.36, '#c98e5a', 0, 0.2, 0, 8, { roughness: 0.9 });
    this.cylinder(this.rodRig, 0.036, 0.036, 0.055, '#e4b55f', 0, 0.02, 0, 8,
      { metalness: 0.5, roughness: 0.35 });
    for (const bandY of [0.78, 1.46, 2.14]) {
      this.cylinder(this.rodRig, 0.0195, 0.021, 0.055, '#e4b55f', 0, bandY, 0, 8,
        { metalness: 0.45, roughness: 0.34, emissive: '#8e6326', emissiveIntensity: 0.22 });
    }
    this.cylinder(this.rodRig, 0.07, 0.07, 0.042, '#d8b063', -0.055, 0.36, 0.018, 12,
      { rz: Math.PI / 2, metalness: 0.55, roughness: 0.35 });
    this.cylinder(this.rodRig, 0.028, 0.035, 0.052, '#2c3d44', -0.082, 0.36, 0.018, 10,
      { rz: Math.PI / 2, metalness: 0.4, roughness: 0.45 });
    this.box(this.rodRig, 0.085, 0.016, 0.02, '#e4b55f', -0.10, 0.35, 0.07, { rz: 0.45 });

    // A low-poly hand and rolled sleeve anchor the rod in the bottom-right of the view.
    this.sphere(this.rodRig, 0.108, '#eec09b', -0.035, -0.005, 0.035,
      { sx: 1.0, sy: 1.2, sz: 0.88, roughness: 0.85 });
    this.sphere(this.rodRig, 0.046, '#e4b08e', 0.055, 0.055, 0.025,
      { sx: 0.8, sy: 1.25, sz: 0.8, roughness: 0.85, rz: -0.4 });
    this.cylinder(this.rodRig, 0.105, 0.125, 0.19, '#f47e6d', -0.15, -0.2, 0.04, 8,
      { rz: 0.68, roughness: 0.85 });
    this.cylinder(this.rodRig, 0.112, 0.116, 0.055, '#ffe2a4', -0.09, -0.115, 0.04, 8,
      { rz: 0.68, roughness: 0.8 });

    this.sphere(this.rodRig, 0.022, '#ffe19e', 0, 2.64, 0,
      { emissive: '#ffd166', emissiveIntensity: 1.4, roughness: 0.25 });
    this.rodTip = new THREE.Object3D();
    this.rodTip.position.set(0, 2.65, 0);
    this.rodRig.add(this.rodTip);

    this.bobber = new THREE.Group();
    this.bobber.name = 'first-person-bobber';
    this.sphere(this.bobber, 0.095, '#ff6b5e', 0, 0, 0,
      { emissive: '#9e2e27', emissiveIntensity: 0.4, roughness: 0.45 });
    this.sphere(this.bobber, 0.061, '#fff3da', 0, 0.055, 0,
      { sy: 0.82, roughness: 0.6 });
    this.cylinder(this.bobber, 0.013, 0.018, 0.23, '#fff3da', 0, 0.19, 0, 6, { roughness: 0.55 });
    this.bobber.visible = false;
    this.scene.add(this.bobber);

    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.fishLine = new THREE.Line(
      lineGeometry,
      new THREE.LineBasicMaterial({ color: '#effcff', transparent: true, opacity: 0.72 }),
    );
    this.fishLine.frustumCulled = false;
    this.fishLine.visible = false;
    this.scene.add(this.fishLine);

    this.chargeMarker = new THREE.Group();
    this.chargeMarker.name = 'cast-landing-marker';
    this.chargeMarkerMaterial = new THREE.MeshBasicMaterial({
      color: '#72e6f2',
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.43, 40), this.chargeMarkerMaterial);
    ring.rotation.x = -Math.PI / 2;
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.06, 12), this.chargeMarkerMaterial);
    dot.rotation.x = -Math.PI / 2;
    this.chargeMarker.add(ring, dot);
    this.chargeMarker.visible = false;
    this.scene.add(this.chargeMarker);

    this.biteShadow = buildBiteShadowFish();
    this.biteShadow.group.name = 'bite-shadow-fish';
    this.biteShadow.group.scale.setScalar(1.35);
    this.biteShadow.group.visible = false;
    this.scene.add(this.biteShadow.group);
    this.splashTexture = createDropletTexture();
  }

  private updateRodPose(delta: number): void {
    const time = this.elapsed;
    let targetX = ROD_BASE_X + Math.sin(time * 1.05) * 0.018;
    let targetZ = 0.11 + Math.sin(time * 0.8) * 0.01;
    let targetY = ROD_BASE_Y;

    if (this.charging) {
      const eased = Math.pow(this.chargePower, 0.8);
      targetX = THREE.MathUtils.lerp(ROD_BASE_X, -0.54, eased) + Math.sin(time * 10) * 0.012 * this.chargePower;
      targetZ = 0.11 + eased * 0.22;
    } else if (this.bobberMode === 'bite') {
      targetX = -1.07 + Math.sin(time * 18) * 0.035;
      targetZ = 0.11 + Math.sin(time * 15) * 0.03;
      targetY -= 0.01;
    } else if (this.bobberMode === 'fighting') {
      const shake = Math.sin(time * (this.reeling ? 15 : 8)) * (this.reeling ? 0.04 : 0.025);
      targetX = -1.04 + shake;
      targetZ = 0.11 + Math.sin(time * 6.3) * 0.06 + (this.reeling ? 0.08 : 0);
    } else if (this.bobberMode === 'flying' || (this.elapsed - this.castReleaseAt) < 0.36) {
      targetX = -1.52 + Math.sin(time * 12) * 0.012;
      targetZ = -0.02;
    }

    const alpha = 1 - Math.exp(-delta * (this.charging ? 11 : 9));
    this.rodRig.rotation.x += (targetX - this.rodRig.rotation.x) * alpha;
    this.rodRig.rotation.z += (targetZ - this.rodRig.rotation.z) * alpha;
    this.rodRig.position.y += (targetY - this.rodRig.position.y) * alpha;
  }

  private updateBobberAndLine(): void {
    if (this.bobberMode === 'idle') {
      this.bobber.visible = false;
      this.fishLine.visible = false;
      return;
    }
    if (this.bobberMode === 'fighting' && this.hookedFish) {
      if (this.hookedFish.phase === 'hooked') {
        const tip = this.rodTip.getWorldPosition(this.tmpA);
        const mouth = this.hookedFish.root.localToWorld(this.tmpB.set(0, 0, this.hookedFish.mouthLocalZ));
        const positions = this.fishLine.geometry.getAttribute('position') as THREE.BufferAttribute;
        positions.setXYZ(0, tip.x, tip.y, tip.z);
        positions.setXYZ(1, mouth.x, mouth.y, mouth.z);
        positions.needsUpdate = true;
        this.fishLine.visible = true;
        this.bobber.visible = false;
        this.fishLine.geometry.computeBoundingSphere();
      } else {
        this.bobber.visible = false;
        this.fishLine.visible = false;
      }
      return;
    }
    const time = this.elapsed;
    let bx = this.bobberTarget.x;
    let by = 0.085;
    let bz = this.bobberTarget.z;

    if (this.bobberMode === 'flying') {
      const fraction = clamp((this.elapsed - this.flightStartedAt) / Math.max(0.01, this.flightDurationSec), 0, 1);
      const eased = fraction * fraction * (3 - 2 * fraction);
      this.tmpB.lerpVectors(this.bobberStart, this.bobberTarget, eased);
      this.tmpB.y += Math.sin(fraction * Math.PI) * (0.9 + this.chargePower * 1.8);
      this.bobber.position.copy(this.tmpB);
      this.bobber.rotation.z = Math.sin(fraction * Math.PI) * 1.4;
      if (fraction >= 1) {
        this.bobberMode = 'waiting';
      }
    } else if (this.bobberMode === 'waiting') {
      bx += Math.sin(time * 1.3 + this.castReleaseAt) * 0.018;
      by = 0.085 + Math.sin(time * 2.2) * 0.022;
      this.bobber.position.set(bx, by, bz);
      this.bobber.rotation.z = Math.sin(time * 1.8) * 0.06;
    } else if (this.bobberMode === 'bite') {
      bx += Math.sin(time * 23) * 0.045;
      bz += Math.cos(time * 17) * 0.025;
      by = -0.02 + Math.abs(Math.sin(time * 11)) * 0.1;
      this.bobber.position.set(bx, by, bz);
      this.bobber.rotation.z = Math.sin(time * 12) * 0.18;
    } else if (this.bobberMode === 'fighting') {
      const amplitude = 0.15 + this.chargePower * 0.17;
      bx += Math.sin(time * 6.1) * amplitude;
      bz += Math.cos(time * 4.4) * amplitude * 0.65;
      by = 0.075 + Math.sin(time * 10) * 0.032;
      this.bobber.position.set(bx, by, bz);
      this.bobber.rotation.z = Math.sin(time * 7) * 0.35;
    }

    this.bobber.visible = true;
    this.fishLine.visible = true;
    const tip = this.rodTip.getWorldPosition(this.tmpA);
    const positions = this.fishLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    positions.setXYZ(0, tip.x, tip.y, tip.z);
    positions.setXYZ(1, this.bobber.position.x, this.bobber.position.y, this.bobber.position.z);
    positions.needsUpdate = true;
    this.fishLine.geometry.computeBoundingSphere();
  }

  // -------------------------------------------------------------------
  // V0.3 hooked fish, splashes, struggle camera shake
  // -------------------------------------------------------------------

  private applyCameraRotation(): void {
    if (this.mode !== 'spot') {
      return;
    }
    this.camera.rotation.set(
      this.pitch + this.shakePitch,
      this.yaw + this.shakeYaw,
      this.shakeRoll,
      'YXZ',
    );
  }

  private clearHookedFish(): void {
    const actor = this.hookedFish;
    if (!actor) {
      return;
    }
    actor.mixer?.stopAllAction();
    this.scene.remove(actor.root);
    if (!actor.usingCustom) {
      // Procedural fish own their geometry; imported templates are shared and must stay.
      actor.root.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            material.dispose();
          }
        }
      });
    }
    this.hookedFish = null;
  }

  private beginFishLeap(rarity: Rarity, heightScale = 1, durationScale = 1): void {
    const actor = this.hookedFish;
    if (!actor || actor.phase !== 'hooked') {
      return;
    }
    const profile = STRUGGLE_PROFILES[rarity];
    const rarityIndex = Math.max(0, RARITY_ORDER.indexOf(rarity));
    const horizontal = Math.hypot(
      this.camera.position.x - actor.root.position.x,
      this.camera.position.z - actor.root.position.z,
    );
    const baseHeight = clamp(horizontal * 0.125, 0.85, 2.25);
    actor.leapStartedAt = this.elapsed;
    actor.leapDuration = (0.72 + rarityIndex * 0.035) / durationScale;
    actor.leapHeight = clamp(baseHeight * profile.leapHeight * heightScale, 0.6, 2.95);
    actor.leapDirection = actor.leapIndex % 2 === 0 ? 1 : -1;
    actor.leapIndex += 1;
    const jitter = ((actor.leapIndex * 37) % 100) / 100;
    actor.nextLeapAt = this.elapsed
      + profile.leapMin
      + (profile.leapMax - profile.leapMin) * jitter;
    this.strugglePulse = Math.min(2.3, this.strugglePulse + profile.leapBoost);
    this.triggerSplash(actor.root.position, 0.8 + rarityIndex * 0.14);
  }

  private updateHookedFish(delta: number): void {
    const actor = this.hookedFish;
    if (!actor) {
      return;
    }
    actor.mixer?.update(delta);
    const time = this.elapsed;
    const rarity = actor.fish.rarity;
    const profile = STRUGGLE_PROFILES[rarity];
    const rarityIndex = Math.max(0, RARITY_ORDER.indexOf(rarity));

    if (actor.phase === 'hooked') {
      const sinceStart = time - actor.phaseStartedAt;
      const kx = 2.25 * profile.speed;
      const kz = 1.9 * profile.speed;
      // Reeling shortens the line: the whole struggle slowly moves toward the angler.
      const pull = this.fightPull;
      const baseX = actor.targetX + (this.camera.position.x - actor.targetX) * pull * 0.70;
      const baseZ = actor.targetZ + (this.camera.position.z - actor.targetZ) * pull * 0.70;
      const ampX = (0.5 + rarityIndex * 0.06) * (1 - pull * 0.42);
      const ampZ = (0.34 + rarityIndex * 0.04) * (1 - pull * 0.42);
      let x = baseX + Math.sin(sinceStart * kx) * ampX;
      let z = baseZ + Math.cos(sinceStart * kz) * ampZ;
      let y = 0.14 + Math.sin(sinceStart * 3.1) * 0.035;
      const dxdt = Math.cos(sinceStart * kx) * ampX * kx;
      const dzdt = -Math.sin(sinceStart * kz) * ampZ * kz;
      const sinceLeap = time - actor.leapStartedAt;
      let pitch = 0;
      if (sinceLeap >= 0 && sinceLeap < actor.leapDuration) {
        const fraction = sinceLeap / actor.leapDuration;
        y += Math.sin(fraction * Math.PI) * actor.leapHeight;
        x += actor.leapDirection * (fraction - 0.5) * 1.05;
        z += Math.sin(fraction * Math.PI) * 0.24;
        pitch = Math.sin(fraction * Math.PI) * 0.52;
      }
      actor.root.position.set(x, y, z);
      actor.root.rotation.set(
        pitch,
        Math.atan2(-dxdt, -dzdt),
        Math.sin(sinceStart * 2.3) * 0.1,
        'YXZ',
      );
      if (actor.tail) {
        const beat = 9 + rarityIndex * 1.5 + (this.reeling ? 4.5 : 0);
        actor.tail.rotation.y = Math.sin(time * beat + 1)
          * (0.42 + rarityIndex * 0.06 + (this.reeling ? 0.12 : 0));
      }
      actor.flapFins.forEach((fin, index) => {
        fin.rotation.x = Math.sin(time * (11 + rarityIndex) + index * 2) * 0.25;
      });
      if (time >= actor.nextLeapAt && sinceLeap >= actor.leapDuration) {
        this.beginFishLeap(rarity);
      }
      return;
    }

    if (actor.phase === 'caught') {
      const progress = clamp((time - actor.phaseStartedAt) / CATCH_ANIMATION_SECONDS, 0, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      // Hold the catch just left of the screen center, at a comfortable portrait distance.
      const heroLocal = this.tmpC.set(-0.22, 0.02, -2.95);
      const heroWorld = heroLocal.clone().applyMatrix4(this.camera.matrixWorld);
      this.tmpA.copy(actor.catchStart).lerp(heroWorld, eased);
      this.tmpA.y += Math.sin(Math.PI * progress) * 0.38;
      actor.root.position.copy(this.tmpA);
      actor.root.scale.setScalar(
        THREE.MathUtils.lerp(actor.catchStartScale, clamp(actor.heroLength, 0.95, 1.7), eased),
      );
      if (progress >= 1) {
        actor.root.position.y += Math.sin(time * 3.2) * 0.025;
        actor.root.position.x += Math.sin(time * 1.9) * 0.018;
      }
      this.tmpQuat.setFromEuler(new THREE.Euler(
        0.04 * Math.sin(time * 2.2),
        Math.PI / 2 + 0.07 * Math.sin(time * 1.7),
        0.06 * Math.sin(time * 3.1),
        'YXZ',
      )).premultiply(this.camera.quaternion);
      actor.root.quaternion.slerpQuaternions(actor.catchStartQuat, this.tmpQuat, eased);
      if (actor.tail) {
        actor.tail.rotation.y = Math.sin(time * (progress >= 1 ? 14 : 10)) * (progress >= 1 ? 0.48 : 0.25);
      }
      actor.flapFins.forEach((fin, index) => {
        fin.rotation.x = Math.sin(time * 12 + index * 2) * 0.32;
      });
      return;
    }

    // Escaped: a short thrash-and-dive before the line returns to the rod.
    const progress = clamp((time - actor.phaseStartedAt) / 0.55, 0, 1);
    actor.root.position.set(
      actor.escapeStart.x + Math.sin(progress * Math.PI) * 0.25,
      actor.escapeStart.y - progress * 0.85,
      actor.escapeStart.z - progress * 0.55,
    );
    actor.root.rotation.x += delta * 3.8;
    actor.root.rotation.z += delta * 2.5;
    if (progress >= 1) {
      this.clearHookedFish();
      this.bobberMode = 'idle';
      this.bobber.visible = false;
      this.fishLine.visible = false;
    }
  }

  private updateBiteShadow(): void {
    const shadow = this.biteShadow;
    if (!shadow) {
      return;
    }
    if (this.mode !== 'spot' || this.bobberMode !== 'bite') {
      shadow.group.visible = false;
      return;
    }
    const time = this.elapsed;
    const sinX = Math.sin(time * 2.4);
    const cosZ = Math.cos(time * 1.9);
    shadow.group.visible = true;
    shadow.group.position.set(
      this.bobberTarget.x + sinX * 0.32,
      0.085 + Math.abs(Math.sin(time * 4.6)) * 0.055,
      this.bobberTarget.z + cosZ * 0.25,
    );
    shadow.group.rotation.set(
      0.08 * Math.sin(time * 5.2),
      Math.atan2(-Math.cos(time * 2.4) * 2.4 * 0.32, Math.sin(time * 1.9) * 1.9 * 0.25),
      Math.sin(time * 4.1) * 0.12,
      'YXZ',
    );
    shadow.group.scale.setScalar(1.35 + 0.06 * Math.sin(time * 3.1));
    if (shadow.tail) {
      shadow.tail.rotation.y = Math.sin(time * 8) * 0.6;
    }
    (shadow.flapFins ?? []).forEach((fin, index) => {
      fin.rotation.x = Math.sin(time * 9 + index * 2) * 0.25;
    });
    void this.biteShadowStartedAt;
  }

  private updateCameraShake(delta: number): void {
    const actor = this.hookedFish;
    const active = this.mode === 'spot'
      && this.bobberMode === 'fighting'
      && actor?.phase === 'hooked';
    this.strugglePulse = Math.max(0, this.strugglePulse - delta * 1.75);
    if (!active || !actor) {
      const decay = Math.exp(-delta * 16);
      this.shakeYaw *= decay;
      this.shakePitch *= decay;
      this.shakeRoll *= decay;
      this.shakeAmplitude = 0;
      return;
    }
    const profile = STRUGGLE_PROFILES[actor.fish.rarity];
    const time = this.elapsed;
    const envelope = (0.34 + Math.min(2.3, this.strugglePulse) * 0.86) * (this.reeling ? 1.18 : 1);
    const strength = profile.amplitude * envelope * (this.reducedMotion ? 0.32 : 1);
    this.shakeAmplitude = strength;
    this.shakeYaw = strength * (
      Math.sin(time * 23.7 + 0.4) * 0.55
      + Math.sin(time * 37.1 + 1.2) * 0.28
      + Math.sin(time * 53.3) * 0.16
    ) * 0.62;
    this.shakePitch = strength * (
      Math.sin(time * 27.1 + 1.5) * 0.50
      + Math.sin(time * 31.7 + 0.3) * 0.33
      + Math.sin(time * 47.9 + 2.2) * 0.16
    ) * 0.78;
    this.shakeRoll = strength * (
      Math.sin(time * 13.9 + 2.0) * 0.48
      + Math.sin(time * 29.3 + 0.7) * 0.22
    ) * 0.34;
  }

  private triggerSplash(position: THREE.Vector3, strength = 1): void {
    if (this.mode !== 'spot' || !this.scene) {
      return;
    }
    const count = 20;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.random() * 0.22;
      positions[index * 3] = position.x + Math.cos(angle) * radius;
      positions[index * 3 + 1] = 0.09;
      positions[index * 3 + 2] = position.z + Math.sin(angle) * radius;
      const outward = (0.45 + Math.random() * 0.9) * strength;
      velocities[index * 3] = Math.cos(angle) * outward * 0.8;
      velocities[index * 3 + 1] = (1.2 + Math.random() * 1.7) * Math.sqrt(strength);
      velocities[index * 3 + 2] = Math.sin(angle) * outward * 0.8;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({
      color: '#e7fdff',
      size: 0.07 + Math.min(0.05, strength * 0.025),
      map: this.splashTexture ?? null,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      toneMapped: false,
    }));
    points.frustumCulled = false;
    this.scene.add(points);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.25, 28),
      new THREE.MeshBasicMaterial({
        color: '#d3fbff',
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(position.x, 0.04, position.z);
    this.scene.add(ring);
    this.splashes.push({
      points,
      positions,
      velocities,
      ring,
      bornAt: this.elapsed,
      duration: 0.85,
    });
    if (this.splashes.length > 10) {
      const oldest = this.splashes.shift();
      if (oldest) {
        this.disposeSplash(oldest);
      }
    }
  }

  private disposeSplash(splash: SplashActor): void {
    splash.points.removeFromParent();
    splash.points.geometry.dispose();
    splash.points.material.dispose();
    splash.ring.removeFromParent();
    splash.ring.geometry.dispose();
    splash.ring.material.dispose();
  }

  private clearSplashes(): void {
    for (const splash of this.splashes) {
      this.disposeSplash(splash);
    }
    this.splashes = [];
  }

  private updateSplashes(delta: number): void {
    if (this.splashes.length === 0) {
      return;
    }
    const gravity = 5.2;
    for (let index = this.splashes.length - 1; index >= 0; index -= 1) {
      const splash = this.splashes[index];
      const progress = (this.elapsed - splash.bornAt) / splash.duration;
      if (progress >= 1) {
        this.disposeSplash(splash);
        this.splashes.splice(index, 1);
        continue;
      }
      const attribute = splash.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let particle = 0; particle < splash.positions.length / 3; particle += 1) {
        const base = particle * 3;
        splash.velocities[base + 1] -= gravity * delta;
        splash.positions[base] += splash.velocities[base] * delta;
        splash.positions[base + 1] += splash.velocities[base + 1] * delta;
        splash.positions[base + 2] += splash.velocities[base + 2] * delta;
        if (splash.positions[base + 1] < 0.035 && splash.velocities[base + 1] < 0) {
          splash.positions[base + 1] = 0.035;
          splash.velocities[base] *= 0.25;
          splash.velocities[base + 1] *= -0.25;
          splash.velocities[base + 2] *= 0.25;
        }
        attribute.setXYZ(particle, splash.positions[base], splash.positions[base + 1], splash.positions[base + 2]);
      }
      attribute.needsUpdate = true;
      splash.points.material.opacity = 0.95 * (1 - progress);
      splash.ring.scale.setScalar(1 + progress * 3.2);
      splash.ring.material.opacity = 0.62 * (1 - progress);
    }
  }

  // -------------------------------------------------------------------
  // Optional MiniMax GLB replacement via manifest (whole spot environments)
  // -------------------------------------------------------------------

  private async loadCustomAssets(): Promise<void> {
    try {
      const manifestUrl = new URL(`${import.meta.env.BASE_URL}assets/models/manifest.json`, window.location.href);
      const response = await fetch(manifestUrl, { cache: 'no-store' });
      if (!response.ok) {
        return;
      }
      const manifest = await response.json() as AssetManifest;
      const models = Array.isArray(manifest.models) ? manifest.models : [];
      if (models.length === 0) {
        return;
      }
      const loader = new GLTFLoader();
      for (const entry of models) {
        if (!entry.file) {
          continue;
        }
        const url = new URL(entry.file, manifestUrl).toString();
        if (entry.slot === 'spot') {
          loader.load(
            url,
            (gltf) => this.applyCustomModel(entry, gltf.scene),
            undefined,
            (error) => console.warn(`自定义模型加载失败，将保留占位体：${entry.file}`, error),
          );
        } else if (entry.slot === 'fish') {
          this.loadFishAsset(entry, url, loader);
        }
      }
    } catch (error) {
      // A missing manifest is the normal placeholder-mode path; nothing should break.
      console.info('自定义 3D 素材清单不可用，继续使用占位场景。', error);
    }
  }

  private applyCustomModel(entry: ManifestModel, model: THREE.Group): void {
    const environment = entry.id ? this.environments.get(entry.id) : undefined;
    if (!environment) {
      console.warn(`自定义钓场模型引用了未知的 spot id：${entry.id}`);
      return;
    }
    model.scale.setScalar(entry.scale ?? 1);
    model.position.set(...(entry.position ?? [0, 0, 0]));
    model.rotation.y = entry.rotationY ?? 0;
    environment.custom.add(model);
    environment.placeholder.visible = entry.replacePlaceholder === false;
  }

  /**
   * A fish replacement is normalized to the same unit-length contract as the
   * procedural fish; it can be static or carry Swim / Jump / Hook clips.
   * A manifest entry with id "*" is used as the fallback for any fish without
   * a species-specific model.
   */
  private loadFishAsset(entry: ManifestModel, url: string, loader: GLTFLoader): void {
    if (!entry.id) {
      console.warn(`自定义鱼模型缺少 id：${entry.file}`);
      return;
    }
    loader.load(
      url,
      (gltf) => {
        const finalized = finalizeFishVisual(gltf.scene);
        const template = new THREE.Group();
        template.name = `fish-template:${entry.id}`;
        template.add(finalized.group);
        template.scale.setScalar(entry.scale ?? 1);
        template.rotation.y = entry.rotationY ?? 0;
        template.position.set(...(entry.position ?? [0, 0, 0]));
        this.fishAssets.set(entry.id as string, {
          template,
          clips: gltf.animations ?? [],
          mouthLocalZ: finalized.mouthLocalZ,
          scaleMultiplier: entry.scale ?? 1,
        });
      },
      undefined,
      (error) => console.warn(`自定义鱼模型加载失败，将回退到程序化鱼：${entry.file}`, error),
    );
  }

  // -------------------------------------------------------------------
  // Resize and render loop
  // -------------------------------------------------------------------

  private readonly handleResize = (): void => {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    const aspect = width / Math.max(1, height);
    this.camera.aspect = aspect;
    this.camera.fov = aspect < 0.9 ? (this.mode === 'spot' ? 64 : 48) : (this.mode === 'spot' ? 55 : 42);
    if (this.mode === 'lobby') {
      this.camera.position.set(0, 4.05, 11.8);
      this.camera.lookAt(0, 1.55, -2.8);
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
    this.renderer.setSize(width, height, false);
  };

  private readonly frame = (now: number): void => {
    if (!this.running) {
      return;
    }
    const delta = Math.min(0.05, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.elapsed += delta;
    this.updateLook(delta);
    this.updateWater(this.elapsed);
    this.updateJumpers(this.elapsed);

    if (this.mode === 'spot') {
      this.updatePlayer(delta);
      this.updateCameraShake(delta);
      this.applyCameraRotation();
      this.camera.updateMatrixWorld();
      this.updateHookedFish(delta);
      this.updateBiteShadow();
      this.updateRodPose(delta);
      this.updateBobberAndLine();
      this.updateSplashes(delta);
      if (this.charging) {
        const scale = 1 + this.chargePower * 0.28 + Math.sin(this.elapsed * 5) * 0.035;
        this.chargeMarker.scale.setScalar(scale);
      }
    }

    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this.frame);
  };
}
