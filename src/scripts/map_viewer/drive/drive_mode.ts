/**
 * Drive mode, the movement simulator on the map viewer: loads the map's
 * collision export (`Maps/<Map>.collision.bin`, what the game's movement
 * capsule blocks on) into the exact collision world, then each frame steps
 * the movement session (src/scripts/movement/) with keyboard and mouse
 * input and draws its output: a capsule wireframe, the torso's camera rig and a
 * debug overlay, the HUD (speed, fuel, spawn), and the chassis model (with
 * its hitboxes behind a toggle) posed as the game poses the visible mesh.
 * This is the only place the viewer and the simulation meet; the simulation
 * knows nothing of three.js or the page.
 *
 * Collision is the parts a match of the shown mode loads: `base`, the
 * mode's sublevels and one lighting variant (`lighting=`, default the
 * heaviest weight). On CrashSite it builds in about 0.1 s.
 *
 * The URL options the data decides (chassis, level, lighting, spawn) are
 * checked here and fail visibly (the overlay shows the error).
 *
 * Frames: drive mode asks for the next frame only while it is needed:
 * while the mouse is captured, a script drives, or the robot has not come
 * to rest; otherwise the viewer stops drawing until something wakes it.
 */
import * as THREE from 'three';
import { fetchJson } from '../../data/fetch';
import {
  MovementSession,
  type FrameStats,
  type SessionOptions,
} from '../../movement/session';
import { parseCollisionFile } from '../../movement/data/collision_file';
import { collidersFromFile } from '../../movement/collision/export_loader';
import { ExactCollisionWorld } from '../../movement/collision/exact/world';
import {
  formatKnownGaps,
  knownGaps,
  type KnownGapGroup,
} from '../../movement/known_gaps';
import { resolveChassis } from '../../movement/data/chassis_list';
import { checkLevel } from '../../movement/data/chassis_level';
import {
  chassisAnimSettings,
  type ChassisAnimTables,
} from '../../movement/data/chassis_anim';
import { pelvisPivot } from '../../movement/data/model_pivot';
import type { MeshPoseSetup } from '../../movement/rules/robot_character';
import type { ModuleModel } from '../../../types/model';
import { startPoint } from '../../movement/start_point';
import {
  parseCharacterMovement,
  parseFuelResource,
  parseSpawnDuration,
} from '../../movement/data/character';
import { parseCameraSpring } from '../../movement/data/camera_spring';
import { parseLandedCameraShake } from '../../movement/data/camera_shake';
import { parseMapPhysics } from '../../movement/data/map_physics';
import { worldSetup } from '../../movement/world_setup';
import { vec, size, size2D, sub, type Vec3 } from '../../movement/math/vec';
import type { InputState } from '../../movement/input/input_state';
import type { ValueProvenance } from '../../movement/placeholders';
import { BoundaryMesh } from './boundary_mesh';
import { CapsuleMesh } from './capsule_mesh';
import { AimMarker, placeRigCamera } from './rig_camera';
import { resolveTorso } from '../../movement/data/torso_camera';
import { KeyboardMouseInput } from './keyboard_mouse';
import { ShoulderSwitchTrigger } from '../../movement/camera/shoulder';
import {
  DEFAULT_CHASSIS,
  DEGREES_PER_COUNT_PER_PERCENT,
  optionValues,
  type DriveOptions,
} from './options';
import { DriveHud } from './hud';
import { DriveOverlay } from './overlay';
import { RobotModel } from './robot_model';
import {
  chassisRig,
  type ChassisRigRef,
} from '../../movement/data/chassis_rig';
import { parseRigProgram } from '../../movement/data/rig_program';
import type { RigProgram } from '../../movement/data/rig_program';
import type { ModelBone } from '../../movement/rules/mesh_pose/rig/leg_rig';
import { RobotLegs } from '../../movement/rules/mesh_pose/legs/robot_legs';
import { RollingStats, summarize, type Summary } from './stats';
import { downloadRecording, RunRecorder } from './run_recorder';
import type {
  DriveRecording,
  RecordedSetup,
} from '../../movement/sim/drive_recording';

export interface DriveContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  /** The viewer's container (the overlay goes in it). */
  container: HTMLElement;
  /** Ask the viewer for a frame (drive mode stops asking when idle). */
  requestFrame(): void;
  /** Draw the world-space floor grid on the map (render/world_grid.ts). */
  setGrid(on: boolean): void;
}

type Point = readonly [number, number, number];

/** A spawn pin (UE cm, yaw degrees). */
export interface SpawnPin {
  position: Point;
  yaw: number;
  team?: number;
  /** Its spawn-screen name (the firing range's), English shown. */
  label?: { en?: string };
}

/** Frames without change before drive mode stops asking for frames. */
const IDLE_FRAMES = 30;
/** What counts as no change between frames: cm, cm/s, fuel, quaternion. */
const STILL = 1e-3;

export interface DriveStart {
  /** `Maps/<Map>.collision.bin`, relative to `dataRoot` (Map.json
   * `files.collision`). */
  collisionFile: string;
  /** The map's `Map.json` key and its `physics` entry. */
  mapId: string;
  physics: unknown;
  /** The game mode shown (a key of the file's `modes`); null: none. */
  mode: string | null;
  /** The mode's spawn pins, the first team's first (pins.ts spawnPins);
   * empty when it has none. */
  spawns: readonly SpawnPin[];
  /** The pins' playable box, for a start when there is no spawn. */
  playableBox: readonly [Point, Point] | null;
  /** `/WRFrontiersDB-Data/current`. */
  dataRoot: string;
  options: DriveOptions;
}

export interface BuildInfo {
  colliders: number;
  /** Mesh triangles plus heightfield cell triangles. */
  triangles: number;
  seconds: number;
  /** Typed-array bytes the collision world holds. */
  bytes: number;
  /** What was loaded (the details list shows it). */
  parts: string;
}

/** What the measurement script reads (window.__wrfDrive). */
export interface DriveReport {
  build: BuildInfo | null;
  frames: number;
  summary: ReturnType<RollingStats['summary']>;
  mode: string;
  speed: number;
  /** The chassis driven (null while loading). */
  chassis: string | null;
  /** The capsule's centre (null while loading). */
  location: { x: number; y: number; z: number } | null;
  /** Respawns below KillZ since the start. */
  fellOutOfWorld: number;
  /** The load error, if it failed. */
  error: string | null;
  /** The last frame's leg stepping and rig, ms (0 without `legs=1`). */
  legsMs: number;
  /** The legs' mode, null without them. */
  legs: string | null;
}

/** Measurement hooks (scripts/movement/bench.ts drives headless, where
 * there is no pointer lock). */
export interface DriveHooks {
  report(): DriveReport;
  resetStats(): void;
  /** Drive with this input instead of the keyboard and mouse (null: stop). */
  script(input: InputState | null): void;
  /** Run `steps` movement updates of `seconds` each right now, without
   * drawing, turning the view `yawPerStep` degrees each step; returns the
   * time per update. Measures collision cost independent of rendering. */
  benchSteps(
    steps: number,
    seconds: number,
    yawPerStep: number
  ): StepBench | null;
  /** Start (a new attempt at the spawn pin in use) or stop the run
   * recorder; stopping returns the run and, with `download`, saves it. */
  record(on: boolean, download?: boolean): DriveRecording | null;
  /** The run being recorded, else the last one recorded (null: none). */
  recording(): DriveRecording | null;
}

export interface StepBench {
  steps: number;
  /** Per update, ms: collision queries, and the whole update. */
  collisionMs: Summary;
  updateMs: Summary;
  /** Mean whole-update time from one timer around every update, ms (the
   * browser's timer is coarse, so per-update values are rounded). */
  updateMeanMs: number;
  queriesPerStep: number;
  /** Updates whose input or result was falling. */
  fallingSteps: number;
}

declare global {
  interface Window {
    __wrfDrive?: DriveHooks;
  }
}

/** Fetch a binary file (the collision export). */
async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

export class DriveMode {
  private session: MovementSession | null = null;
  private readonly overlay: DriveOverlay;
  private readonly hud: DriveHud;
  private readonly capsuleMesh: CapsuleMesh;
  private readonly aimMarker = new AimMarker();
  /** The viewer's own field of view, restored on dispose. */
  private readonly viewerFov: number;
  private boundaryMesh: BoundaryMesh | null = null;
  /** The chassis model on the capsule (null until loaded, or without a
   * model). */
  private robotModel: RobotModel | null = null;
  /** The stepped legs, with `legs=1`. */
  private legs: RobotLegs | null = null;
  /** What makes them anew for a new session (a recording's attempt). */
  private legsFor: ((session: MovementSession) => RobotLegs) | null = null;
  /** The last frame's leg stepping and rig, ms. */
  private legsMs = 0;
  private readonly input: KeyboardMouseInput;
  private readonly stats = new RollingStats();
  private build: BuildInfo | null = null;
  private lastFrame: number | null = null;
  private lastOverlay = 0;
  private lastFrameStats: FrameStats | null = null;
  private disposed = false;
  private scripted: InputState | null = null;
  /** Z's hold trigger (IA_SwitchViewShoulder), run once a frame. */
  private readonly shoulderTrigger = new ShoulderSwitchTrigger();
  /** Collision and start values for the details list. */
  private collisionValues: ValueProvenance[] = [];
  private gaps: KnownGapGroup[] = [];
  private world: ExactCollisionWorld | null = null;
  /** The spawn pin in use (index into `start.spawns`). */
  private spawnIndex = 0;
  private fellOutOfWorld = 0;
  private error: string | null = null;
  /** Consecutive frames without change (see IDLE_FRAMES). */
  private stillFrames = 0;
  private lastState: number[] = [];
  /** The options the session was built with, to build a new one for a
   * recording (null while loading). */
  private sessionOptions: SessionOptions | null = null;
  /** The run recorder while it records (null: off, nothing per frame). */
  private recorder: RunRecorder | null = null;
  private lastRecording: DriveRecording | null = null;
  /** For the recording's setup: the lighting part loaded, the data's
   * version.txt, the torso as resolved. */
  private lighting: string | null = null;
  private dataVersion: string | null = null;
  private torsoId: string | null = null;
  /** The floor grid is drawn (`grid=`, key G). */
  private grid: boolean;

  private constructor(
    private readonly ctx: DriveContext,
    private readonly start: DriveStart
  ) {
    this.overlay = new DriveOverlay(ctx.container);
    this.hud = new DriveHud(ctx.container);
    this.capsuleMesh = new CapsuleMesh(start.options.capsule);
    this.capsuleMesh.group.visible = false;
    ctx.scene.add(this.capsuleMesh.group);
    ctx.scene.add(this.aimMarker.group);
    this.viewerFov = ctx.camera.fov;
    this.grid = start.options.grid;
    ctx.setGrid(this.grid);
    this.input = new KeyboardMouseInput(
      ctx.canvas,
      {
        onTier: (index) => {
          this.session?.setTierOverride(index);
          this.recorder?.event({ kind: 'tier', index });
        },
        onRespawn: () => this.respawn(this.spawnIndex),
        onNextSpawn: () =>
          this.respawn(
            (this.spawnIndex + 1) % Math.max(1, start.spawns.length)
          ),
        onLockChange: () => this.wake(),
        onToggleDetails: () => {
          this.overlay.toggleDetails();
          this.wake();
        },
        onToggleCameraRig: () => this.toggleCameraRig(),
        onToggleHitboxes: () =>
          this.robotModel?.setHitboxes(!this.robotModel.hitboxesShown),
        onToggleRecording: () => this.record(this.recorder === null),
        onToggleGrid: () => {
          this.grid = !this.grid;
          ctx.setGrid(this.grid);
        },
      },
      DEGREES_PER_COUNT_PER_PERCENT * start.options.sensitivity
    );
    window.__wrfDrive = {
      report: () => this.report(),
      resetStats: () => this.stats.reset(),
      script: (input) => {
        this.scripted = input;
        this.wake();
      },
      benchSteps: (steps, seconds, yawPerStep) =>
        this.benchSteps(steps, seconds, yawPerStep),
      record: (on, download = true) => this.record(on, download),
      recording: () => this.recorder?.finish() ?? this.lastRecording,
    };
  }

  /** Create drive mode and build its collision in the background. */
  static create(ctx: DriveContext, start: DriveStart): DriveMode {
    const drive = new DriveMode(ctx, start);
    drive.load().catch((err: unknown) => {
      console.error('drive mode failed:', err);
      drive.error = err instanceof Error ? err.message : String(err);
      drive.overlay.showError(drive.error);
    });
    return drive;
  }

  get ready(): boolean {
    return this.session !== null;
  }

  private async load(): Promise<void> {
    const { dataRoot, options, collisionFile, mode, mapId, physics } =
      this.start;
    this.overlay.showStatus('Loading movement data and collision...');
    const table = (name: string): Promise<Record<string, unknown>> =>
      fetchJson<Record<string, unknown>>(`${dataRoot}/Objects/${name}.json`);
    const [characterModules, chassisAnimations] = await Promise.all([
      table('CharacterModule'),
      table('ChassisAnimation'),
    ]);
    // The chassis whose movement, model and hitboxes are shown.
    const chassisId = resolveChassis(
      characterModules,
      options.chassis ?? DEFAULT_CHASSIS
    );
    const torsoId =
      options.torso === null
        ? null
        : resolveTorso(characterModules, options.torso);
    const spawns = this.start.spawns;
    if (options.spawn !== null) {
      if (spawns.length === 0)
        throw new Error(
          `spawn=${options.spawn}: ${mapId}${mode ? ` ${mode}` : ''} has no spawn pins`
        );
      if (options.spawn > spawns.length)
        throw new Error(
          `spawn=${options.spawn}: ${mapId} ${mode ?? ''} has ${spawns.length} spawn pins`
        );
      this.spawnIndex = options.spawn - 1;
    }
    const [
      movementTypes,
      modules,
      characters,
      abilities,
      moduleStats,
      collisionBytes,
      model,
      dataVersion,
    ] = await Promise.all([
      table('MovementType'),
      table('Module'),
      table('Character'),
      table('Ability'),
      table('ModuleStat'),
      fetchBytes(`${dataRoot}/${collisionFile}`),
      fetchJson<ModuleModel>(`${dataRoot}/Models/${chassisId}.json`).catch(
        (err: unknown) => {
          console.warn(`[movement] ${chassisId} model:`, err);
          return null;
        }
      ),
      fetch(`${dataRoot}/version.txt`)
        .then((res) => (res.ok ? res.text() : null))
        .then((text) => text?.trim() ?? null)
        .catch(() => null),
    ]);
    if (this.disposed) return;
    this.dataVersion = dataVersion;
    this.torsoId = torsoId;
    if (options.level !== null) checkLevel(modules, chassisId, options.level);
    const engine = worldSetup(
      parseCharacterMovement(characters),
      parseMapPhysics(physics, mapId),
      mapId
    );

    this.overlay.showStatus('Building collision...');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const began = performance.now();
    const file = parseCollisionFile(collisionBytes);
    const loaded = collidersFromFile(file, {
      mode,
      lighting: options.lighting,
    });
    const world = new ExactCollisionWorld(loaded.set);
    this.world = world;
    const built = world.buildStats();
    const { selection } = loaded;
    this.lighting = selection.lighting ?? null;
    const parts =
      `base` +
      (selection.mode ? ` + mode ${selection.mode}` : '') +
      (selection.lighting ? ` + lighting ${selection.lighting}` : '');
    this.build = {
      colliders:
        built.boxes +
        built.spheres +
        built.capsules +
        built.hulls +
        built.meshTriangles +
        built.heightfields,
      triangles: built.meshTriangles + 2 * built.heightfieldCells,
      seconds: (performance.now() - began) / 1000,
      bytes: built.bytes,
      parts,
    };
    const flagged = Object.entries(loaded.flagged)
      .filter(([, n]) => n > 0)
      .map(([name, n]) => `${name} ${n}`)
      .join(', ');
    this.collisionValues = [
      {
        name: 'Collision',
        value: `${collisionFile}: ${parts}`,
        source: 'data',
        note: `the game's collision export; ${built.boxes} boxes, ${built.spheres} spheres, ${built.hulls} hulls, ${built.meshTriangles} mesh triangles, ${built.heightfields} heightfields; flags: ${flagged || 'none'}`,
      },
    ];
    if (selection.lighting && options.lighting === null)
      this.collisionValues.push({
        name: 'Lighting variant',
        value: selection.lighting,
        source: 'assumed',
        note: 'the game picks one per match (a launch option); default the heaviest weight, lighting= picks another',
      });

    if (options.boundary) {
      this.boundaryMesh = new BoundaryMesh(loaded.set, file.flags.boundary);
      this.ctx.scene.add(this.boundaryMesh.group);
    }
    this.collisionValues.push(...this.spawnValues());
    const spawn = this.startPoint(world, this.spawnIndex);
    this.sessionOptions = {
      collision: world,
      movementTypes,
      characterModules,
      modules,
      abilities,
      fuel: parseFuelResource(characters),
      cameraSpring: parseCameraSpring(characters),
      landedCameraShake: parseLandedCameraShake(characters),
      chassisId,
      level: options.level,
      // Always fitted, at its highest level (Ethan, 2026-12-07: no gear
      // selection yet).
      repulsor: { moduleStats, level: null },
      tierOverride: options.tierOverride,
      capsule: options.capsule,
      stepSeconds: options.hz === null ? null : 1 / options.hz,
      spawn,
      spawnYaw: this.spawnYaw(this.spawnIndex),
      spawnDuration: parseSpawnDuration(characters),
      params: engine.params,
      killZ: engine.killZ,
      values: [
        ...optionValues(options),
        ...engine.values,
        ...this.collisionValues,
        {
          name: 'HUD speed',
          value:
            '3D speed, km/h (whole number), with cm/s; refreshed every frame',
          source: 'finding',
          note: "the game's chassis readout: km/h, a whole number, the 3D speed (a standing jump reads 0 to 53 km/h), (firing range K2, findings/firing-range-2026-11-29.md). The game's readout holds a sample for 0.1 s (findings/techs-linux-2026-12-04.md section 6); this HUD does not, and cm/s is the simulator's extra",
        },
      ],
      meshPose: this.meshPoseSetup(chassisId, model, {
        characterModules,
        chassisAnimations,
      }),
      torsoId,
      cameraRig: options.camera,
    };
    this.session = new MovementSession(this.sessionOptions);
    this.input.lookAt(this.spawnYaw(this.spawnIndex));
    const drawsModel = model !== null && this.session.robot.meshPose !== null;
    this.gaps = knownGaps(
      this.session.values(),
      this.session.unapplied(),
      drawsModel
    );
    console.warn('[movement] known gaps:\n' + formatKnownGaps(this.gaps));
    if (model && this.session.robot.meshPose) {
      this.robotModel = new RobotModel(model, options.hitboxes);
      this.ctx.scene.add(this.robotModel.group);
      if (options.legs)
        await this.loadLegs(
          this.robotModel,
          model,
          chassisRig(chassisId, characterModules, chassisAnimations)
        );
      if (this.disposed) return;
    }
    this.capsuleMesh.group.visible = true;
    this.lastFrame = null;
    if (options.record) this.record(true);
    this.wake();
  }

  /**
   * Start the run recorder (a new attempt: a new session at the spawn pin
   * in use, with the tier and camera rig in use, the view turned to the
   * pin's yaw) or stop it and keep the run (and save it, with `download`).
   */
  private record(on: boolean, download = true): DriveRecording | null {
    const old = this.session;
    const base = this.sessionOptions;
    const world = this.world;
    if (!old || !base || !world) return null;
    if (!on) {
      const recorder = this.recorder;
      if (!recorder) return null;
      this.recorder = null;
      const run = recorder.finish();
      this.lastRecording = run;
      if (download) downloadRecording(run);
      this.wake();
      return run;
    }
    if (this.recorder) return null;
    const index = this.spawnIndex;
    const yaw = this.spawnYaw(index);
    const session = new MovementSession({
      ...base,
      spawn: this.startPoint(world, index),
      spawnYaw: yaw,
      tierOverride: old.tier,
      cameraRig: old.cameraRigKind,
    });
    this.session = session;
    if (this.legsFor) this.legs = this.legsFor(session);
    this.input.lookAt(yaw);
    // The new attempt starts with a zero-length frame, as a new session
    // does: not the time since the last draw, which can be seconds when the
    // robot never came to rest (a stalled first draw in software GL).
    this.lastFrame = null;
    this.recorder = new RunRecorder(this.recordedSetup(session, index));
    this.wake();
    return null;
  }

  private recordedSetup(
    session: MovementSession,
    index: number
  ): RecordedSetup {
    const { options, mapId, mode, collisionFile, dataRoot } = this.start;
    const pin = this.start.spawns[index];
    return {
      mapId,
      mode,
      lighting: this.lighting,
      collisionParts: `${collisionFile}: ${this.build?.parts ?? ''}`,
      chassisId: session.chassisId,
      level: options.level,
      chassisLevel: session.chassisLevel.level,
      torsoId: this.torsoId,
      torsoUsed: session.torsoCamera.id,
      cameraRig: session.cameraRigKind,
      tierOverride: session.tier,
      fullFuel: options.fullFuel,
      hz: options.hz,
      capsule: { ...options.capsule },
      sensitivity: options.sensitivity,
      degreesPerCount: DEGREES_PER_COUNT_PER_PERCENT * options.sensitivity,
      meshPose: session.robot.meshPose !== null,
      spawn: {
        index: pin ? index + 1 : null,
        label: pin?.label?.en ?? null,
        location: { ...session.movement.location },
        yaw: this.spawnYaw(index),
      },
      dataRoot,
      dataVersion: this.dataVersion,
      url: window.location.href,
      userAgent: navigator.userAgent,
      recordedAt: new Date().toISOString(),
    };
  }

  /** The labelled values of the spawn choice. */
  private spawnValues(): ValueProvenance[] {
    const { spawns, mode } = this.start;
    if (spawns.length === 0) return [];
    return [
      {
        name: 'Spawn points',
        value: `${spawns.length} spawn pins of ${mode ?? 'the map'}`,
        source: 'data',
        note: `Maps/<Map>.json pins (position and yaw); N steps through them, spawn= picks one. Which pin the game gives a player is the match's choice`,
      },
      {
        name: 'Spawn facing',
        value: "the spawn pin's yaw, pitch and roll 0",
        source: 'data',
        note: "the robot and the camera (control rotation) face the pin's yaw only: SGameMode's RestartPlayerAtPlayerStart (0x1455e2c90) keeps the yaw of the start's SSpawnComponent rotation (0x145321c50: a per-team DirectionOfTeamSpawns entry, else the start's own yaw; findings/static-gaps.md section 8). No level's team directions are exported",
      },
    ];
  }

  private spawnYaw(index: number): number {
    return this.start.spawns[index]?.yaw ?? 0;
  }

  /** Respawn at spawn pin `index` (the playable-box start when the mode
   * has none). */
  private respawn(index: number): void {
    const session = this.session;
    const world = this.world;
    if (!session || !world) return;
    this.spawnIndex = index;
    const yaw = this.spawnYaw(index);
    const location = this.startPoint(world, index);
    session.respawnAt(location, yaw);
    this.legs?.reset();
    this.recorder?.event({ kind: 'respawn', location, yaw });
    this.input.lookAt(yaw);
    this.wake();
  }

  /** Start asking for frames again. */
  private wake(): void {
    this.stillFrames = 0;
    this.ctx.requestFrame();
  }

  /** "spawn 3 of 14 (team 1)" or "spawn 1 of 4 (Firing Range)", for the HUD. */
  private spawnLabel(): string {
    const { spawns } = this.start;
    if (spawns.length === 0) return 'no spawn pins: playable-area start (T)';
    const pin = spawns[this.spawnIndex];
    const name = pin.label?.en;
    const which =
      name !== undefined
        ? ` (${name})`
        : pin.team === undefined
          ? ''
          : ` (team ${pin.team})`;
    return `spawn ${this.spawnIndex + 1} of ${spawns.length}${which}: T respawn, N next`;
  }

  /** Step the model's legs and pose them with the chassis's Control Rig
   * (`legs=1`). */
  private async loadLegs(
    drawn: RobotModel,
    model: ModuleModel,
    ref: ChassisRigRef
  ): Promise<void> {
    const url = `${this.start.dataRoot}/Rigs/${ref.rigId}.json`;
    const program: RigProgram = parseRigProgram(
      await fetchJson<unknown>(url),
      url
    );
    const session = this.session;
    if (this.disposed || !session) return;
    const bones: ModelBone[] = model.bones.map((b) => ({
      ...b,
      scale: b.scale ?? [1, 1, 1],
    }));
    this.legsFor = (s) => {
      const settings = s.robot.meshPose?.settings;
      if (!settings) throw new Error('the legs need the mesh pose');
      return new RobotLegs({
        robot: s.robot,
        settings,
        rig: ref,
        program,
        bones,
      });
    };
    this.legs = this.legsFor(session);
    drawn.useBones(this.legs.rig.referencePose);
  }

  /** The mesh pose's inputs: the chassis animation values and the
   * model's `Pelvis` pivot. Null (no model drawn) when
   * the model did not load or the chassis has no values. */
  private meshPoseSetup(
    chassisId: string,
    model: ModuleModel | null,
    tables: ChassisAnimTables
  ): MeshPoseSetup | null {
    if (!model) return null;
    const pivot = pelvisPivot(model.bones);
    if (!pivot) {
      console.warn(`[movement] ${chassisId}: the model has no Pelvis bone`);
      return null;
    }
    try {
      return {
        settings: chassisAnimSettings(chassisId, tables),
        pivot,
      };
    } catch (err) {
      console.warn('[movement]', err);
      return null;
    }
  }

  /** Where the capsule's centre starts (movement/start_point.ts); the
   * playable-box fallback is labelled in the details list. */
  private startPoint(world: ExactCollisionWorld, index: number): Vec3 {
    const { playableBox, options } = this.start;
    const spawn = this.start.spawns[index] ?? null;
    const start = startPoint(
      world,
      spawn,
      playableBox,
      options.capsule.halfHeight
    );
    if (
      start.standIn &&
      !this.collisionValues.some((v) => v.name === 'Start point')
    ) {
      const { x, y, z } = start.location;
      this.collisionValues.push({
        name: 'Start point',
        value: `(${Math.round(x)}, ${Math.round(y)}, ${Math.round(z - options.capsule.halfHeight)})`,
        source: 'placeholder',
        note: 'no spawn pin in this map mode: the playable box centre, dropped onto the collision',
      });
    }
    return start.location;
  }

  /** Shoulder <-> centre camera (V, or Z held 0.5 s as in game). */
  private toggleCameraRig(): void {
    const s = this.session;
    if (!s) return;
    s.setCameraRig(s.cameraRigKind === 'side' ? 'central' : 'side');
    this.recorder?.event({ kind: 'rig', rig: s.cameraRigKind });
    this.wake();
  }

  /** Step and draw; the viewer calls this on every 3D frame while driving
   * and asks for another frame when it returns true. */
  frame(now: number): boolean {
    const frameSeconds =
      this.lastFrame === null ? 0 : (now - this.lastFrame) / 1000;
    const frameMs = this.lastFrame === null ? 0 : now - this.lastFrame;
    this.lastFrame = now;
    const session = this.session;
    if (!session) return false;
    // Keys only count while the mouse is captured; the view always does.
    const view = this.scripted ?? this.input.state();
    const input =
      this.scripted || this.input.locked
        ? view
        : {
            ...view,
            forward: 0,
            right: 0,
            jump: false,
            dash: false,
            repulsor: false,
          };
    // Z, as the game's player input: before the movement tick, once a frame.
    const shoulder = this.shoulderTrigger.tick(
      !this.scripted && this.input.locked && this.input.shoulderKey(),
      frameSeconds
    );
    if (shoulder === 'swap') {
      session.swapShoulder();
      this.recorder?.event({ kind: 'shoulder' });
    } else if (shoulder === 'switchRig') this.toggleCameraRig();
    if (this.start.options.fullFuel)
      session.robot.fuel.value = session.robot.fuel.maxValue;
    const result = session.update(frameSeconds, input);
    this.recorder?.frame(now, frameSeconds, input, session, result);
    if (result.fellOutOfWorld) this.fellOutOfWorld++;
    this.lastFrameStats = result;
    if (frameMs > 0) {
      const q = result.queries;
      this.stats.add({
        frameMs,
        simMs: result.simMs,
        collisionMs: q.ms,
        collisionMsPerStep: result.steps > 0 ? q.ms / result.steps : 0,
        queries: q.sweeps + q.lineTraces + q.overlaps,
        steps: result.steps,
      });
    }

    const m = session.movement;
    const center = session.renderLocation(result.alpha);
    const floor = m.currentFloor;
    const foot = vec(center.x, center.y, center.z - m.capsule.halfHeight);
    const pose = session.robot.meshPose?.pose;
    if (pose && this.robotModel) {
      if (this.legs) {
        const began = performance.now();
        this.robotModel.setBones(this.legs.update(frameSeconds));
        this.legsMs = performance.now() - began;
        // The legs' traces are not the movement's.
        this.world?.takeStats();
      }
      this.robotModel.update(pose, sub(center, m.location));
    }
    this.capsuleMesh.update(
      center,
      m.isFalling(),
      foot,
      floor.isWalkableFloor() ? floor.hitResult.impactNormal : null
    );
    // The game's camera at the drawn location (between fixed steps it
    // differs from the one the aim was traced from).
    placeRigCamera(this.ctx.camera, session.view(center, input));
    this.aimMarker.update(session.lastAim, center, this.overlay.detailsShown);

    const robot = session.robot;
    this.hud.update({
      speed: size(m.velocity),
      fuel: robot.fuel.value,
      fuelMax: robot.fuel.maxValue,
      jumpCost: session.jetpack.jumpFuelCost,
      dashFuel: robot.dash.startFuel,
      noRegen: robot.fuel.regenBlockers.active,
      spawn: this.spawnLabel(),
      recording: this.recorder
        ? `REC ${this.recorder.seconds.toFixed(1)} s, ${this.recorder.frameCount} frames: C stops and saves`
        : null,
    });

    const active = this.scripted !== null || this.input.locked;
    const needed = active || !this.atRest(center, pose);
    if (!needed || now - this.lastOverlay > 100) {
      this.lastOverlay = now;
      this.overlay.showStats(
        session,
        this.stats.summary(),
        this.build,
        this.lastFrameStats,
        this.input.locked,
        this.gaps
      );
    }
    // Resume from rest with a zero-length frame, not the idle time.
    if (!needed) this.lastFrame = null;
    return needed;
  }

  /** True once nothing drawn has changed for IDLE_FRAMES frames (without
   * input the robot settles: walking at rest, fuel full, the mesh pose's
   * springs still). */
  private atRest(
    center: Vec3,
    pose: { location: Vec3; rotation: readonly number[] } | undefined
  ): boolean {
    const session = this.session;
    if (!session) return true;
    const m = session.movement;
    const state = [
      center.x,
      center.y,
      center.z,
      m.velocity.x,
      m.velocity.y,
      m.velocity.z,
      session.robot.fuel.value,
      ...(pose
        ? [pose.location.x, pose.location.y, pose.location.z, ...pose.rotation]
        : []),
    ];
    const still =
      state.length === this.lastState.length &&
      state.every((v, i) => Math.abs(v - this.lastState[i]) <= STILL);
    this.lastState = state;
    this.stillFrames = still ? this.stillFrames + 1 : 0;
    return this.stillFrames >= IDLE_FRAMES;
  }

  private benchSteps(
    steps: number,
    seconds: number,
    yawPerStep: number
  ): StepBench | null {
    const session = this.session;
    if (!session) return null;
    const collision: number[] = [];
    const update: number[] = [];
    let queries = 0;
    let fallingSteps = 0;
    let yaw = this.input.state().viewYaw;
    const began = performance.now();
    for (let i = 0; i < steps; i++) {
      yaw += yawPerStep;
      const result = session.update(seconds, {
        forward: 1,
        right: 0,
        viewYaw: yaw,
        viewPitch: 0,
        jump: false,
        dash: false,
      });
      collision.push(result.queries.ms);
      update.push(result.simMs);
      queries +=
        result.queries.sweeps +
        result.queries.lineTraces +
        result.queries.overlaps;
      if (session.movement.isFalling()) fallingSteps++;
    }
    const totalMs = performance.now() - began;
    return {
      steps,
      collisionMs: summarize(collision),
      updateMs: summarize(update),
      updateMeanMs: totalMs / steps,
      queriesPerStep: queries / steps,
      fallingSteps,
    };
  }

  report(): DriveReport {
    const m = this.session?.movement;
    return {
      build: this.build,
      frames: this.stats.count,
      summary: this.stats.summary(),
      mode: m?.movementMode ?? (this.error ? 'failed' : 'loading'),
      speed: m ? size2D(m.velocity) : 0,
      chassis: this.session?.chassisId ?? null,
      location: m ? { ...m.location } : null,
      fellOutOfWorld: this.fellOutOfWorld,
      error: this.error,
      legsMs: this.legsMs,
      legs: this.legs?.stepping.mode ?? null,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.input.dispose();
    this.overlay.dispose();
    this.hud.dispose();
    this.capsuleMesh.dispose();
    this.aimMarker.group.removeFromParent();
    this.aimMarker.dispose();
    this.ctx.camera.fov = this.viewerFov;
    // A shake's roll tilts it (rig_camera.ts).
    this.ctx.camera.up.set(0, 1, 0);
    this.ctx.camera.updateProjectionMatrix();
    this.boundaryMesh?.dispose();
    this.boundaryMesh = null;
    this.robotModel?.dispose();
    this.robotModel = null;
    this.legs = null;
    this.legsFor = null;
    this.session = null;
    delete window.__wrfDrive;
  }
}
