/**
 * A build's paint picker (#model-paint-a / #model-paint-b, a native select in
 * ModelBuildPanel.astro): the build's own paint, a skin or a material for the
 * whole build. A per-part paint from a link (`as=torso:...`) shows as its own
 * entry until another is picked.
 */
import { isEmptyPaint, type PaintSelection } from '../../robot/paint/selection';
import type { ModelText } from '../strings';
import type { Material, Skin } from '../../../types/model_render';

const FROM_LINK = '__link';

export interface PaintChoices {
  skins: Skin[];
  materials: Material[];
}

function byName(
  text: ModelText,
  objects: (Skin | Material)[]
): { id: string; name: string }[] {
  return objects
    .map((object) => ({
      id: object.id,
      name: object.name ? text.text(object.name) : object.id,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Fill `select` with the choices, `paint` selected; `onPick` gets the
 * whole-build paint picked. */
export function renderPaintPicker(
  select: HTMLSelectElement,
  choices: PaintChoices,
  paint: PaintSelection,
  text: ModelText,
  onPick: (paint: PaintSelection) => void
): void {
  const option = (value: string, label: string): HTMLOptionElement => {
    const node = document.createElement('option');
    node.value = value;
    node.textContent = label;
    return node;
  };
  const group = (
    label: string,
    entries: { id: string; name: string }[]
  ): HTMLOptGroupElement => {
    const node = document.createElement('optgroup');
    node.label = label;
    node.append(...entries.map(({ id, name }) => option(id, name)));
    return node;
  };

  const perPart = Object.keys(paint.slots).length > 0;
  select.replaceChildren(
    option('', text.t('paintOwn')),
    ...(perPart ? [option(FROM_LINK, text.t('paintFromLink'))] : []),
    group(text.t('paintSkins'), byName(text, choices.skins)),
    group(text.t('paintMaterials'), byName(text, choices.materials))
  );
  select.value = perPart ? FROM_LINK : (paint.base ?? '');
  select.disabled = false;
  select.onchange = () => {
    if (select.value === FROM_LINK) return;
    const picked: PaintSelection = {
      base: select.value || null,
      slots: {},
    };
    onPick(isEmptyPaint(picked) ? { base: null, slots: {} } : picked);
  };
}
