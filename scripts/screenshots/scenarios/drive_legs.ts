/**
 * Drive mode's posed legs (`legs=`): the chassis's own Control Rig with the
 * feet set by hand, beside the unposed model, for chassis with different
 * legs. The feet do not step: the game's stepping is not ported.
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

/** A stride, and one foot up on something: cm, left then right. */
const STRIDE = '170,0,0,-170,0,0';
const RAISED = '90,0,130,-40,0,0';

/** Driving, landed, and the rig's springs settled. */
async function driving(page: Page): Promise<void> {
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
    "Drive mode: legs posed by the game's Control Rig with hand-set feet " +
    '(Loki, Grim, Siren, Ares), and the unposed model.',
  async run(session) {
    for (const chassis of CHASSIS) {
      const name = chassis.toLowerCase();
      for (const [state, legs, caption] of [
        ['unposed', '', 'no rig (the default): the reference pose'],
        ['rest', '&legs=rest', 'the rig, feet at rest: the same stance'],
        ['stride', `&legs=${STRIDE}`, 'left foot 1.7 m ahead, right behind'],
        ['raised', `&legs=${RAISED}`, 'left foot 1.3 m up, both level'],
      ] as const) {
        const view = await session.open(
          `/maps?map=FiringRange&drive=1&chassis=${chassis}${legs}`,
          { ready: driving }
        );
        await view.shot(`${name}-${state}`, `${chassis}: ${caption}`, VIEWPORT);
        await view.close();
      }
    }
  },
};
