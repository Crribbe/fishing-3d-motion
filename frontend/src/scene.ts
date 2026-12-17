import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { RoomPlayer, ServerPhase } from './types';

/**
 * The placeholder harbor is deliberately self-contained: no textures, fonts or model
 * files are required. Every visible object is built from simple Three.js primitives.
 * A MiniMax GLB can later replace a whole spot or the avatar body through the manifest
 * in public/assets/models/manifest.json (see docs/ASSET_GUIDE.md).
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

interface SeatLayout {
  y: number;
  z: number;
  bobberZ: number;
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

interface Avatar {
  userId: number;
  username: string;
  isOwn: boolean;
  phase: ServerPhase;
  outfitColor: string;
  group: THREE.Group;
  modelRoot: THREE.Group;
  placeholderRoot: THREE.Group;
  rodPivot: THREE.Group;
  rodTip: THREE.Object3D;
  line: THREE.Line;
  bobber: THREE.Mesh;
  label: THREE.Sprite;
  ring: THREE.Mesh;
  baseX: number;
  baseY: number;
  baseZ: number;
  bobberX: number;
  bobberZ: number;
  customAvatarAttached: boolean;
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
  slot: 'spot' | 'avatar';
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

const SPOT_IDS = ['dawn_pier', 'coral_bay', 'abyss_bay'] as const;

const SEAT_LAYOUTS: Record<string, SeatLayout> = {
  dawn_pier: { y: 0.55, z: 0.52, bobberZ: -4.5 },
  coral_bay: { y: 0.33, z: 0.62, bobberZ: -4.35 },
  abyss_bay: { y: 0.61, z: 0.5, bobberZ: -4.5 },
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

function asServerPhase(phase: string): ServerPhase {
  if (phase === 'casting' || phase === 'bite' || phase === 'fighting') {
    return phase;
  }
  return 'idle';
}

function hashName(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

const AVATAR_COLORS = [
  '#ffcf83', '#80dfcc', '#ffb099', '#c6b1f4', '#9fd2ff', '#ffb8d2',
  '#cbdc8e', '#ffd76f', '#8ed6a6', '#ffa77a', '#95c7ff', '#e6a6ff',
];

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
  private water!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private waterBase!: Float32Array;
  private environments = new Map<string, SpotEnvironment>();
  private avatars = new Map<number, Avatar>();
  private avatarOrder: number[] = [];
  private jumpers: FishJumper[] = [];
  private lookCurrent!: LookState;
  private lookTarget!: LookState;
  private currentSpotId = 'dawn_pier';
  private ownUserId: number | null = null;
  private ownPhase: ServerPhase = 'idle';
  private avatarTemplate: THREE.Group | null = null;
  private avatarScale = 0.9;
  private avatarOffset = new THREE.Vector3();
  private avatarRotationY = 0;
  private running = false;
  private elapsed = 0;
  private lastFrame = 0;
  private readonly tmpA = new THREE.Vector3();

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

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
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
    this.scene.fog = new THREE.Fog(0xe9b88f, 30, 98);
    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 220);
    this.camera.position.set(0, 4.05, 11.8);
    this.camera.lookAt(0, 1.55, -2.8);

    this.buildSkyAndSun();
    this.buildLights();
    this.buildWater();
    this.lookCurrent = cloneLook(LOOKS.dawn_pier);
    this.lookTarget = cloneLook(LOOKS.dawn_pier);
    for (const spotId of SPOT_IDS) {
      this.environments.set(spotId, this.buildEnvironment(spotId));
    }
    this.applyLookToScene();

    this.handleResize();
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', () => {
      this.lastFrame = performance.now();
    });
    void this.loadCustomAssets();

    this.setSpot('dawn_pier');
    this.running = true;
    this.lastFrame = performance.now();
    requestAnimationFrame(this.frame);
    return true;
  }

  setSpot(spotId: string): void {
    if (!LOOKS[spotId]) {
      return;
    }
    this.currentSpotId = spotId;
    this.lookTarget = cloneLook(LOOKS[spotId]);
    for (const [id, environment] of this.environments) {
      environment.root.visible = id === spotId;
    }
    this.avatarOrder.forEach((userId, index) => {
      const avatar = this.avatars.get(userId);
      if (avatar) {
        this.placeAvatar(avatar, index, this.avatarOrder.length);
      }
    });
  }

  /**
   * Reconciles the avatars with a ROOM_STATE snapshot. Existing three.js objects are
   * re-used so small broadcasts (chat, tide, feed) never rebuild the scene.
   */
  setPlayers(players: RoomPlayer[], ownUserId: number | null): void {
    this.ownUserId = ownUserId;
    const nextIds = new Set(players.map((player) => player.userId));
    for (const [userId, avatar] of [...this.avatars.entries()]) {
      if (!nextIds.has(userId)) {
        this.removeAvatar(avatar);
        this.avatars.delete(userId);
      }
    }
    this.avatarOrder = players.map((player) => player.userId);
    const total = players.length;
    this.updateCamera();
    players.forEach((player, index) => {
      let avatar = this.avatars.get(player.userId);
      if (!avatar) {
        avatar = this.createAvatar(player, index);
        this.avatars.set(player.userId, avatar);
        this.scene.add(avatar.group, avatar.line, avatar.bobber);
        if (this.avatarTemplate) {
          this.attachCustomAvatar(avatar);
        }
      }
      const isOwn = player.userId === ownUserId;
      this.placeAvatar(avatar, index, total);
      avatar.phase = isOwn ? this.ownPhase : asServerPhase(player.phase);
      this.setOwnRing(avatar, isOwn);
    });
  }

  setOwnPhase(phase: ServerPhase): void {
    this.ownPhase = phase;
    if (this.ownUserId !== null) {
      const avatar = this.avatars.get(this.ownUserId);
      if (avatar) {
        avatar.phase = phase;
      }
    }
  }

  showLobby(): void {
    this.ownPhase = 'idle';
    this.setSpot('dawn_pier');
    this.setPlayers([], null);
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
    const geometry = new THREE.PlaneGeometry(150, 105, 64, 38);
    geometry.rotateX(-Math.PI / 2);
    this.waterBase = Float32Array.from(geometry.attributes.position.array as ArrayLike<number>);
    const material = new THREE.MeshStandardMaterial({
      color: '#2a8195',
      roughness: 0.34,
      metalness: 0.12,
      flatShading: true,
      transparent: true,
      opacity: 0.97,
    });
    this.water = new THREE.Mesh(geometry, material);
    this.water.position.set(0, 0, -35);
    this.scene.add(this.water);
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
    this.water.material.color.copy(look.water);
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
    const positions = this.water.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < positions.count; i += 1) {
      const x = this.waterBase[i * 3];
      const z = this.waterBase[i * 3 + 2];
      const height =
        Math.sin(x * 0.32 + time * 0.85) * 0.085 +
        Math.cos(z * 0.42 + time * 0.65) * 0.08 +
        Math.sin((x + z) * 0.24 + time * 0.45) * 0.055;
      positions.setY(i, height);
    }
    positions.needsUpdate = true;
    this.water.geometry.computeVertexNormals();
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
  // Avatars, rods, lines and bobbers
  // -------------------------------------------------------------------

  private createAvatar(player: RoomPlayer, index: number): Avatar {
    const group = new THREE.Group();
    const modelRoot = new THREE.Group();
    modelRoot.name = 'avatar:model';
    const placeholderRoot = new THREE.Group();
    placeholderRoot.name = 'avatar:placeholder';
    group.add(modelRoot, placeholderRoot);
    modelRoot.add(placeholderRoot);

    const usedColors = new Set(Array.from(this.avatars.values()).map((existing) => existing.outfitColor));
    let color = AVATAR_COLORS[hashName(player.username) % AVATAR_COLORS.length];
    for (let offset = 0; offset < AVATAR_COLORS.length; offset += 1) {
      const candidate = AVATAR_COLORS[(hashName(player.username) + offset) % AVATAR_COLORS.length];
      if (!usedColors.has(candidate)) {
        color = candidate;
        break;
      }
    }
    const skin = '#f2c7a5';
    const dark = '#243548';
    // Boots, trousers, torso, arms, head and a straw hat: intentionally a small,
    // friendly low-poly silhouette that reads well against all three palettes.
    for (const side of [-1, 1]) {
      this.box(placeholderRoot, 0.2, 0.3, 0.28, dark, side * 0.16, 0.17, 0);
      this.box(placeholderRoot, 0.23, 0.46, 0.3, '#35506a', side * 0.16, 0.51, 0);
    }
    this.cylinder(placeholderRoot, 0.28, 0.36, 0.74, color, 0, 1.04, 0, 6);
    this.box(placeholderRoot, 0.66, 0.14, 0.42, '#f1e6cb', 0, 0.66, 0);
    const leftArm = this.mesh(placeholderRoot, new THREE.CylinderGeometry(0.1, 0.12, 0.65, 6), '#f2c7a5',
      -0.44, 1.04, 0, { rz: -0.5 });
    leftArm.rotation.x = -0.2;
    this.mesh(placeholderRoot, new THREE.CylinderGeometry(0.1, 0.12, 0.64, 6), '#f2c7a5',
      0.43, 1.12, -0.12, { rz: 0.75, rx: -0.75 });
    this.sphere(placeholderRoot, 0.26, skin, 0, 1.57, 0, { sy: 1.05 });
    this.cylinder(placeholderRoot, 0.39, 0.42, 0.065, '#e6c382', 0, 1.77, 0, 12);
    this.cylinder(placeholderRoot, 0.21, 0.27, 0.25, '#dcb16f', 0, 1.9, 0, 10);
    this.cylinder(placeholderRoot, 0.2, 0.22, 0.045, '#c96f57', 0, 1.8, 0, 12);
    this.cylinder(placeholderRoot, 0.3, 0.37, 0.3, '#7a5c44', -0.0, 1.08, 0.27, 6);
    this.box(placeholderRoot, 0.14, 0.38, 0.1, '#5c4433', 0, 1.16, 0.42, { rx: -0.08 });

    const rodPivot = new THREE.Group();
    rodPivot.position.set(0.42, 1.32, -0.18);
    rodPivot.rotation.set(-0.9, 0, -0.12);
    placeholderRoot.add(rodPivot);
    this.cylinder(rodPivot, 0.018, 0.045, 2.6, '#c9904f', 0, 1.3, 0, 6);
    this.cylinder(rodPivot, 0.055, 0.055, 0.2, '#49382e', 0, 0.15, 0, 7);
    const rodTip = new THREE.Object3D();
    rodTip.position.set(0, 2.6, 0);
    rodPivot.add(rodTip);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.035, 6, 24),
      new THREE.MeshBasicMaterial({ color: '#ffe08a', transparent: true, opacity: 0.88 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.025;
    group.add(ring);

    const label = this.makeLabel(player.username, color, player.userId === this.ownUserId);
    label.position.set(0, 2.76, 0);
    group.add(label);

    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const line = new THREE.Line(lineGeometry, new THREE.LineBasicMaterial({
      color: '#effcff',
      transparent: true,
      opacity: 0.58,
    }));
    line.frustumCulled = false;
    line.visible = false;

    const bobber = new THREE.Mesh(
      new THREE.SphereGeometry(0.105, 8, 6),
      new THREE.MeshStandardMaterial({ color: '#ff6b5e', emissive: '#b03026', emissiveIntensity: 0.45, roughness: 0.45 }),
    );
    const bobberStem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.2, 5),
      new THREE.MeshBasicMaterial({ color: '#fff4da' }),
    );
    bobberStem.position.y = 0.12;
    bobber.add(bobberStem);
    bobber.visible = false;

    const avatar: Avatar = {
      userId: player.userId,
      username: player.username,
      isOwn: player.userId === this.ownUserId,
      phase: 'idle',
      outfitColor: color,
      group,
      modelRoot,
      placeholderRoot,
      rodPivot,
      rodTip,
      line,
      bobber,
      label,
      ring,
      baseX: 0,
      baseY: 0,
      baseZ: 0,
      bobberX: 0,
      bobberZ: 0,
      customAvatarAttached: false,
    };
    this.placeAvatar(avatar, index, 1);
    return avatar;
  }

  private makeLabel(username: string, accent: string, isOwn: boolean): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const context = canvas.getContext('2d');
    if (context) {
      const text = isOwn ? `${username} · 你` : username;
      context.font = '600 42px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      const width = Math.min(480, context.measureText(text).width + 58);
      context.fillStyle = 'rgba(6, 28, 40, 0.78)';
      this.roundedRect(context, 256 - width / 2, 27, width, 74, 24);
      context.fill();
      context.strokeStyle = isOwn ? '#ffe08a' : `${accent}dd`;
      context.lineWidth = 3;
      this.roundedRect(context, 256 - width / 2, 27, width, 74, 24);
      context.stroke();
      context.fillStyle = '#fff8e9';
      context.fillText(text, 256, 66);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(2.1, 0.525, 1);
    sprite.renderOrder = 5;
    return sprite;
  }

  private roundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
    context.beginPath();
    context.moveTo(x + radius, y);
    context.lineTo(x + width - radius, y);
    context.quadraticCurveTo(x + width, y, x + width, y + radius);
    context.lineTo(x + width, y + height - radius);
    context.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    context.lineTo(x + radius, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - radius);
    context.lineTo(x, y + radius);
    context.quadraticCurveTo(x, y, x + radius, y);
    context.closePath();
  }

  private placeAvatar(avatar: Avatar, index: number, count: number): void {
    const layout = SEAT_LAYOUTS[this.currentSpotId] ?? SEAT_LAYOUTS.dawn_pier;
    // Centre small groups instead of anchoring them to the left-most plank; as more
    // players enter, the group tightens naturally and still supports all 12 seats.
    const safeCount = Math.max(1, count);
    const spacing = safeCount <= 4 ? 1.75 : safeCount <= 8 ? 1.45 : 1.18;
    const x = (index - (safeCount - 1) / 2) * spacing;
    avatar.baseX = x;
    avatar.baseY = layout.y;
    avatar.baseZ = layout.z;
    avatar.group.position.set(x, layout.y, layout.z);
    avatar.bobberX = x * 0.66;
    avatar.bobberZ = layout.bobberZ - (index % 3) * 0.58;
    avatar.group.userData.seatIndex = index;
  }

  private setOwnRing(avatar: Avatar, own: boolean): void {
    avatar.isOwn = own;
    (avatar.ring.material as THREE.MeshBasicMaterial).color.set(own ? '#ffe08a' : '#b4e9ed');
    (avatar.ring.material as THREE.MeshBasicMaterial).opacity = own ? 0.92 : 0.36;
    avatar.ring.scale.setScalar(own ? 1.1 : 0.88);
  }

  private removeAvatar(avatar: Avatar): void {
    this.scene.remove(avatar.group, avatar.line, avatar.bobber);
    avatar.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) {
        mesh.geometry.dispose();
      }
    });
    avatar.line.geometry.dispose();
    avatar.bobber.geometry.dispose();
    if (avatar.label.material.map) {
      avatar.label.material.map.dispose();
    }
  }

  private animateAvatar(avatar: Avatar, time: number, delta: number): void {
    const phase = avatar.phase;
    const seed = (avatar.userId % 97) * 0.31;
    let targetRotation = -0.88 + Math.sin(time * 0.9 + seed) * 0.022;
    if (phase === 'casting') {
      targetRotation = -1.07 + Math.sin(time * 1.9 + seed) * 0.03;
    } else if (phase === 'bite') {
      targetRotation = -1.14 + Math.sin(time * 17 + seed) * 0.028;
    } else if (phase === 'fighting') {
      targetRotation = -1.23 + Math.sin(time * 9 + seed) * 0.06;
    }
    avatar.rodPivot.rotation.x += (targetRotation - avatar.rodPivot.rotation.x) * Math.min(1, delta * 10);
    avatar.rodPivot.rotation.z = -0.11 + Math.sin(time * 1.6 + seed) * 0.018;
    avatar.group.position.y = avatar.baseY + (phase === 'idle' ? Math.sin(time * 1.6 + seed) * 0.012 : 0);
    avatar.group.rotation.z = phase === 'fighting' ? Math.sin(time * 6 + seed) * 0.025 : 0;

    const visible = phase !== 'idle';
    avatar.line.visible = visible;
    avatar.bobber.visible = visible;
    if (!visible) {
      return;
    }
    let bobberX = avatar.bobberX;
    let bobberY = 0.11;
    let bobberZ = avatar.bobberZ;
    if (phase === 'casting') {
      bobberY += Math.sin(time * 2.2 + seed) * 0.026;
    } else if (phase === 'bite') {
      bobberY = -0.035 + Math.abs(Math.sin(time * 10.5 + seed)) * 0.1;
      bobberX += Math.sin(time * 22 + seed) * 0.05;
    } else if (phase === 'fighting') {
      bobberX += Math.sin(time * 5.2 + seed) * 0.36;
      bobberZ += Math.cos(time * 3.5 + seed) * 0.18;
      bobberY = 0.075 + Math.sin(time * 8.5 + seed) * 0.04;
    }
    avatar.bobber.position.set(bobberX, bobberY, bobberZ);
    avatar.bobber.rotation.z = Math.sin(time * 4 + seed) * 0.3;
    avatar.rodTip.getWorldPosition(this.tmpA);
    const positions = avatar.line.geometry.attributes.position as THREE.BufferAttribute;
    positions.setXYZ(0, this.tmpA.x, this.tmpA.y, this.tmpA.z);
    positions.setXYZ(1, bobberX, bobberY, bobberZ);
    positions.needsUpdate = true;
    avatar.line.geometry.computeBoundingSphere();
  }

  // -------------------------------------------------------------------
  // Optional MiniMax GLB replacement via manifest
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
        if (!entry.file || (entry.slot !== 'spot' && entry.slot !== 'avatar')) {
          continue;
        }
        const url = new URL(entry.file, manifestUrl).toString();
        loader.load(
          url,
          (gltf) => this.applyCustomModel(entry, gltf.scene),
          undefined,
          (error) => console.warn(`自定义模型加载失败，将保留占位体：${entry.file}`, error),
        );
      }
    } catch (error) {
      // A missing manifest is the normal placeholder-mode path; nothing should break.
      console.info('自定义 3D 素材清单不可用，继续使用占位场景。', error);
    }
  }

  private applyCustomModel(entry: ManifestModel, model: THREE.Group): void {
    if (entry.slot === 'spot') {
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
      return;
    }

    this.avatarTemplate = model;
    this.avatarScale = entry.scale ?? 0.9;
    this.avatarOffset.set(...(entry.position ?? [0, 0, 0]));
    this.avatarRotationY = entry.rotationY ?? 0;
    for (const avatar of this.avatars.values()) {
      this.attachCustomAvatar(avatar);
    }
  }

  private attachCustomAvatar(avatar: Avatar): void {
    if (!this.avatarTemplate || avatar.customAvatarAttached) {
      return;
    }
    avatar.modelRoot.clear();
    const clone = this.avatarTemplate.clone(true);
    clone.scale.setScalar(this.avatarScale);
    clone.position.copy(this.avatarOffset);
    clone.rotation.y = this.avatarRotationY;
    avatar.modelRoot.add(clone);
    avatar.placeholderRoot.visible = false;
    avatar.rodPivot.visible = false;
    avatar.customAvatarAttached = true;
  }

  // -------------------------------------------------------------------
  // Resize and render loop
  // -------------------------------------------------------------------

  private updateCamera(): void {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    const aspect = width / Math.max(1, height);
    const fov = aspect < 0.9 ? 50 : 42;
    this.camera.aspect = aspect;
    this.camera.fov = fov;

    // Keep a small group large on portrait screens while still fitting a full room of
    // twelve when necessary. Without this, a fixed wide camera makes solo play tiny.
    const count = Math.max(1, this.avatarOrder.length);
    const spacing = count <= 4 ? 1.75 : count <= 8 ? 1.45 : 1.18;
    const groupWidth = count <= 1 ? 4.6 : (count - 1) * spacing + 3.4;
    const halfWidth = Math.max(2.25, groupWidth / 2 + 0.5);
    const fitDistance = halfWidth / (Math.tan(THREE.MathUtils.degToRad(fov / 2)) * aspect);
    const targetY = 1.55;
    const targetZ = -2.8;
    const baseZ = 11.8;
    const baseY = 4.05;
    const z = Math.max(baseZ, fitDistance + targetZ);
    const ratio = z / baseZ;
    this.camera.position.set(0, targetY + (baseY - targetY) * Math.pow(ratio, 0.85), z);
    this.camera.lookAt(0, targetY, targetZ);
    this.camera.updateProjectionMatrix();
  }

  private readonly handleResize = (): void => {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.updateCamera();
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
    for (const avatar of this.avatars.values()) {
      this.animateAvatar(avatar, this.elapsed, delta);
    }
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this.frame);
  };
}
