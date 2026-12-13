/**
 * Drive mode's stepped legs (`legs=1`): the game's stepping and the
 * chassis's own Control Rig, standing and mid-stride, beside the unposed
 * model, for chassis with different legs.
 */
import type { Page } from 'playwright';
import { NO_INPUT } from '../../../src/scripts/movement/input/input_state';
import type { Scenario } from '../harness';

const VIEWPORT = '#map-viewport';

/** No movement; the view turned off the robot's facing, to see the legs
 * from the side. */
const STILL = { ...NO_INPUT, viewYaw: 60, viewPitch: -8 };

/** The chassis to show. */
const CHASSIS = ['Loki', 'Grim', 'Siren', 'Ares'] as const;

/** Driving, landed, and the rig's springs settled. */
async function driving(page: Page, walk = false): Promise<void> {
  await page.waitForFunction(
    () => {
      const report = window.__wrfDrive?.report();
      return report?.error || report?.location;
    },
    null,
    { timeout: 120_000 }
  );
  // Without pointer lock drive mode only runs on scripted input: none.
  await page.evaluate((still) => window.__wrfDrive?.script(still), STILL);
  if (walk) {
    await page.waitForTimeout(4000);
    await page.evaluate((input) => window.__wrfDrive?.script(input), {
      ...STILL,
      forward: 1,
    });
    await page.waitForTimeout(700);
    await page.evaluate((still) => window.__wrfDrive?.script(still), STILL);
    return;
  }
  // Only the scene, enlarged around the robot.
  await page.addStyleTag({
    content: `
      ${VIEWPORT} :not(canvas, :has(canvas)) { display: none !important; }
      ${VIEWPORT} { overflow: hidden; }
      ${VIEWPORT} canvas { transform: scale(2.4); transform-origin: 35% 98%; }
    `,
  });
  await page.waitForTimeout(6000);
}

export const driveLegs: Scenario = {
  name: 'drive-legs',
  description:
    "Drive mode: legs stepped as the game does and posed by the chassis's " +
    'Control Rig (Loki, Grim, Siren, Ares), and the unposed model.',
  async run(session) {
    for (const chassis of CHASSIS) {
      const name = chassis.toLowerCase();
      for (const [state, legs, caption, walk] of [
        ['unposed', '', 'no legs (the default): the reference pose', false],
        ['standing', '&legs=1', 'stepped legs, standing', false],
        ['walking', '&legs=1', 'stepped legs, 0.7 s into a walk', true],
      ] as const) {
        const view = await session.open(
          `/maps?map=FiringRange&drive=1&chassis=${chassis}${legs}`,
          { ready: (page) => driving(page, walk) }
        );
        await view.shot(`${name}-${state}`, `${chassis}: ${caption}`, VIEWPORT);
        await view.close();
      }
    }
  },
};
