/** BP_Character's third-person camera spring (`Character.json`): the
 * restitution and damping curves per axis and the spring's substep. */
import { DEFAULT_PAWN_ID } from './character';
import { parseRichCurve, type RichCurve } from './rich_curve';

export type SpringAxes = Readonly<Record<'x' | 'y' | 'z', RichCurve>>;

export interface CameraSpringData {
  restitution: SpringAxes;
  damping: SpringAxes;
  /** CameraVelocityMaxDeltaTime, s. */
  maxDeltaTime: number;
}

export function parseCameraSpring(
  characters: Readonly<Record<string, unknown>>,
  id: string = DEFAULT_PAWN_ID
): CameraSpringData {
  const raw = characters[id] as Record<string, unknown> | undefined;
  if (!raw) throw new Error(`Character.json has no ${id}`);
  const axes = (kind: string): SpringAxes => {
    const curve = (axis: string) => {
      const name = `camera_${kind}_${axis}`;
      return parseRichCurve(raw[name], `Character.json ${id}.${name}`);
    };
    return { x: curve('x'), y: curve('y'), z: curve('z') };
  };
  const maxDeltaTime = raw.camera_velocity_max_delta_time;
  if (typeof maxDeltaTime !== 'number' || !(maxDeltaTime > 0))
    throw new Error(
      `Character.json ${id}.camera_velocity_max_delta_time: missing`
    );
  return {
    restitution: axes('restitution'),
    damping: axes('damping'),
    maxDeltaTime,
  };
}
