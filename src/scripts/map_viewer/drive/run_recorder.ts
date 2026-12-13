/**
 * Drive mode's run recorder: while on, it keeps every frame's time, input
 * and resulting state (movement/sim/drive_recording.ts); stopped, it saves
 * the run as a JSON download and keeps it for scripts
 * (`window.__wrfDrive.recording()`). Key C or `record=1` starts and stops
 * it (drive_mode.ts). Off, drive mode holds no recorder: nothing runs per
 * frame.
 *
 * Downloads go to the browser's download folder; the runs are kept under
 * /srv/dev/scratch/wrf-movement-sim/recordings/drive/<date>/.
 */
import type { FrameStats, MovementSession } from '../../movement/session';
import type { InputState } from '../../movement/input/input_state';
import {
  captureState,
  RECORDING_FORMAT,
  RECORDING_VERSION,
  type DriveRecording,
  type RecordedEvent,
  type RecordedFrame,
  type RecordedSetup,
} from '../../movement/sim/drive_recording';

/** A distributive Omit (keeps the event union's variants apart). */
type EventBody = RecordedEvent extends infer E
  ? E extends RecordedEvent
    ? Omit<E, 'frame'>
    : never
  : never;

export class RunRecorder {
  private readonly frames: RecordedFrame[] = [];
  private readonly events: RecordedEvent[] = [];
  private startedAt: number | null = null;

  constructor(private readonly setup: RecordedSetup) {}

  /** Seconds of simulated time recorded. */
  get seconds(): number {
    return this.frames.reduce((t, f) => t + f.dt, 0);
  }

  get frameCount(): number {
    return this.frames.length;
  }

  /** Something changed the session before the next frame. */
  event(body: EventBody): void {
    this.events.push({ ...body, frame: this.frames.length } as RecordedEvent);
  }

  /** After the session's update for this frame. */
  frame(
    now: number,
    dt: number,
    input: InputState,
    session: MovementSession,
    stats: FrameStats
  ): void {
    this.startedAt ??= now;
    this.frames.push({
      dt,
      at: now - this.startedAt,
      input: { ...input },
      state: captureState(session, stats),
    });
  }

  finish(): DriveRecording {
    return {
      format: RECORDING_FORMAT,
      version: RECORDING_VERSION,
      setup: this.setup,
      events: this.events,
      frames: this.frames,
    };
  }
}

/** `drive-FiringRange-Tyr-2026-12-07T11-42-05.json` */
export function recordingFileName(recording: DriveRecording): string {
  const { mapId, chassisId, recordedAt } = recording.setup;
  const chassis = /^BP_Module_(.+)_Chassis/.exec(chassisId)?.[1] ?? chassisId;
  const stamp = recordedAt.slice(0, 19).replace(/:/g, '-');
  return `drive-${mapId}-${chassis}-${stamp}.json`;
}

/** Offer the recording as a download. */
export function downloadRecording(recording: DriveRecording): void {
  const blob = new Blob([JSON.stringify(recording)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = recordingFileName(recording);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
