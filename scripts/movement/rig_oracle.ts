/**
 * Checks the leg rigs' port against the real engine, and keeps UE's poses
 * for tests/movement/leg_rig.ts. UE 5.4.4 runs the same rigs, rebuilt from
 * the export, through the RigRef commandlet of the local project
 * wrf-movement-ref (its README has the command):
 *
 *   npx tsx scripts/movement/rig_oracle.ts jobs <export dir> <jobs.json>
 *   UnrealEditor-Cmd ... -run=RigRef -jobs=<jobs.json> -out=<dir>
 *   npx tsx scripts/movement/rig_oracle.ts import <dir>
 *
 * <export dir> holds the Exporter's CR_*_Chassis.json files
 * (WRFrontiersDB-CUE4Parse). Redo this when a patch changes the rigs.
 */
import fs from 'fs';
import path from 'path';
import type { Transform } from '../../src/scripts/movement/math/transform';
import type { Vec3 } from '../../src/scripts/movement/math/vec';
import {
  KEPT_FRAMES,
  legRig,
  modelOf,
  onePerRig,
  rigFrames,
  UE_POSES,
  type UePoses,
} from '../../tests/movement/support/rig_frames';

const ueVector = ({ x, y, z }: Vec3) => ({ X: x, Y: y, Z: z });

const ueTransform = ({ Rotation: q, Translation, Scale3D }: Transform) => ({
  Rotation: { X: q[0], Y: q[1], Z: q[2], W: q[3] },
  Translation: ueVector(Translation),
  Scale3D: ueVector(Scale3D),
});

/** A property as UE's JSON has it. */
function ueValue(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if ('Rotation' in value) return ueTransform(value as Transform);
  if ('pitch' in value) {
    const { pitch, yaw, roll } = value as Record<string, number>;
    return { Pitch: pitch, Yaw: yaw, Roll: roll };
  }
  return ueVector(value as Vec3);
}

function writeJobs(exportDir: string, file: string): void {
  const exported = new Map(
    fs
      .readdirSync(exportDir, { recursive: true, encoding: 'utf8' })
      .filter((name) => /CR_[^/]*_Chassis\.json$/.test(name))
      .map((name) => [path.basename(name, '.json'), path.join(exportDir, name)])
  );
  const jobs = onePerRig().map((chassis) => {
    const rig = legRig(chassis);
    return {
      id: chassis.rigId,
      rig: exported.get(chassis.rigId),
      bones: modelOf(chassis.chassisId).bones.map(({ name }, i) => ({
        name,
        transform: ueTransform(rig.referencePose[i]),
      })),
      frames: rigFrames(rig, chassis).map(({ dt, properties }) => ({
        dt,
        properties: Object.fromEntries(
          Object.entries(properties).map(([k, v]) => [k, ueValue(v)])
        ),
      })),
    };
  });
  fs.writeFileSync(file, JSON.stringify(jobs));
  console.warn(`${jobs.length} rigs -> ${file}`);
}

/** Compare every bone of every frame, then keep some of UE's frames. */
function importPoses(dir: string): void {
  const kept: UePoses = {};
  let worst = 0;
  for (const chassis of onePerRig()) {
    const ue = JSON.parse(
      fs.readFileSync(path.join(dir, `${chassis.rigId}.json`), 'utf8')
    ) as { elements: string[]; frames: number[][][] };
    const rig = legRig(chassis);
    const names = modelOf(chassis.chassisId)
      .bones.map(({ name }) => name)
      .filter((name) => ue.elements.includes(`1:${name}`));
    const at = names.map((name) => ue.elements.indexOf(`1:${name}`));
    rigFrames(rig, chassis).forEach(({ dt, properties }, frame) => {
      rig.evaluate(properties, dt);
      names.forEach((name, i) => {
        const [x, y, z] = ue.frames[frame][at[i]];
        const p = rig.posedBone(name)!.Translation;
        worst = Math.max(worst, Math.hypot(p.x - x, p.y - y, p.z - z));
      });
    });
    const round = (v: number, i: number) => Number(v.toFixed(i < 3 ? 4 : 6));
    kept[chassis.rigId] = {
      bones: names,
      frames: KEPT_FRAMES.map((frame) =>
        at.flatMap((i) => ue.frames[frame][i].slice(0, 7).map(round))
      ),
    };
  }
  fs.mkdirSync(path.dirname(UE_POSES), { recursive: true });
  fs.writeFileSync(UE_POSES, JSON.stringify(kept) + '\n');
  console.warn(
    `${Object.keys(kept).length} rigs, every frame: the port is within ${worst.toExponential(1)} cm of UE`
  );
}

const [command, ...args] = process.argv.slice(2);
if (command === 'jobs' && args.length === 2) writeJobs(args[0], args[1]);
else if (command === 'import' && args.length === 1) importPoses(args[0]);
else
  throw new Error('usage: rig_oracle.ts jobs <export> <file> | import <dir>');
