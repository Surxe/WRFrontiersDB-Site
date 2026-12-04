/**
 * The /log_import page: a picked or dropped WRFrontiers.log is read in the
 * browser (never uploaded) and its builds are listed with links to /models.
 */
import {
  importLog,
  buildCode,
  compareLink,
  modelsLink,
  type ImportOptions,
} from './export';
import type { FoundBuild, SaveState } from './session';
import type { MountRegistry } from './tree';
import { BuildCodec, type BuildCodesDoc } from '../robot/build/code';
import { loadRobotTables } from '../robot/data';
import { fetchJson } from '../data/fetch';
import { localizeKey, localizePage } from '../localization';
import type {
  LocalizationData,
  LocalizationKey,
} from '../../types/localization';
import type { LOG_IMPORT_STRINGS } from './strings';
import type { Module } from '../../types/module';

type Strings = Record<keyof typeof LOG_IMPORT_STRINGS, LocalizationKey>;

const root = document.getElementById('log-import-page') as HTMLElement;
const strings = JSON.parse(root.dataset.strings ?? '{}') as Strings;
const input = document.getElementById('log-import-file') as HTMLInputElement;
const drop = document.getElementById('log-import-drop') as HTMLElement;
const fileName = document.getElementById('log-import-file-name') as HTMLElement;
const status = document.getElementById('log-import-status') as HTMLElement;
const results = document.getElementById('log-import-results') as HTMLElement;

const STATE_TEXT: Record<SaveState, keyof Strings> = {
  saved: 'stateSaved',
  save_failed: 'stateSaveFailed',
  unsaved: 'stateUnsaved',
  unchanged: 'stateUnchanged',
};

let loc: LocalizationData | null = null;
const text = (k: keyof Strings): string => localizeKey(strings[k], loc);

const ready = (async () => {
  loc = await localizePage();
  const [registry, tables] = await Promise.all([
    fetchJson<BuildCodesDoc & MountRegistry>('/build_codes.json'),
    loadRobotTables(),
  ]);
  return { registry, modules: tables.modules };
})();

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  content?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

/** A link to this site that keeps the reader's language. */
function withLang(href: string): string {
  const url = new URL(href);
  const lang = new URLSearchParams(window.location.search).get('lang');
  if (lang) url.searchParams.set('lang', lang);
  return url.toString();
}

function render(
  log: string,
  registry: BuildCodesDoc & MountRegistry,
  modules: Record<string, Module>
): void {
  const name = (id: string): string => {
    const key = modules[id]?.name;
    return (key && localizeKey(key, loc)) || id;
  };
  const options: ImportOptions = {
    registry,
    codec: new BuildCodec(registry),
    // The walk's names are in the game's language: try English and the page's.
    displayNames: (id) => {
      const key = modules[id]?.name;
      if (!key) return [];
      return [
        ...new Set(
          [key.en, localizeKey(key, loc)].filter((n): n is string => !!n)
        ),
      ];
    },
    origin: window.location.origin,
  };
  const result = importLog(log, options);
  results.replaceChildren();

  const card = (build: FoundBuild, meta: string): HTMLElement => {
    const c = el('article', 'log-import-card wrf-panel');
    const { chassis, torso } = build.selection;
    c.append(el('h3', '', `${name(chassis)} / ${torso ? name(torso) : ''}`));
    c.append(el('div', 'log-import-meta', meta));
    const parts = el('ul', 'log-import-parts');
    for (const [slot, id] of Object.entries(build.selection)) {
      if (slot === 'chassis' || slot === 'torso') continue;
      const li = el('li', '', name(id));
      li.style.marginLeft = `${(slot.split('.').length - 1) * 1}rem`;
      parts.append(li);
    }
    c.append(parts);
    const skins = Object.values(build.materials);
    if (skins.length) {
      c.append(
        el(
          'div',
          'log-import-skins',
          `${text('skins')}: ${[...new Set(skins)].join(', ')}`
        )
      );
    }
    if (build.alternatives > 0)
      c.append(el('div', 'log-import-warning', text('layoutInferred')));
    for (const w of build.warnings.filter(
      (w) => !w.startsWith('mount positions')
    )) {
      c.append(el('div', 'log-import-warning', w));
    }
    const actions = el('div', 'log-import-actions');
    const open = el(
      'a',
      'wrf-btn wrf-btn--primary wrf-btn--sm',
      text('open3d')
    );
    open.href = withLang(modelsLink(options, build));
    actions.append(open);
    const code = buildCode(options.codec, build);
    if (code) {
      const copy = el(
        'button',
        'wrf-btn wrf-btn--secondary wrf-btn--sm',
        `${text('copyCode')} (${code})`
      );
      copy.type = 'button';
      copy.addEventListener('click', () => {
        void navigator.clipboard
          .writeText(code)
          .then(() => (copy.textContent = text('copied')));
      });
      actions.append(copy);
    }
    c.append(actions);
    return c;
  };

  const section = (
    heading: keyof Strings,
    ...children: HTMLElement[]
  ): HTMLElement => {
    const s = el('section');
    s.append(el('h2', '', text(heading)), ...children);
    results.append(s);
    return s;
  };
  const time = (t: number): string => new Date(t).toLocaleString();

  // Last opened
  const last = result.last;
  if (last?.build) {
    const meta = `${text(STATE_TEXT[last.state])}${last.closed === null ? `, ${text('editorOpen')}` : ''} - ${time(last.opened)}`;
    const cards = el('div', 'log-import-cards');
    cards.append(card(last.build, meta));
    section('lastHeading', cards);
  } else {
    section('lastHeading', el('p', '', text('lastNone')));
  }

  // Hangar
  const hangar = el('div', 'log-import-cards');
  for (const b of result.hangar.bots) hangar.append(card(b, time(b.time)));
  const hs = section('hangarHeading', hangar);
  if (!result.hangar.complete)
    hs.append(el('p', 'log-import-warning', text('hangarIncomplete')));
  if (result.hangar.otherSeen.length) {
    const other = el('div', 'log-import-cards');
    for (const b of result.hangar.otherSeen)
      other.append(card(b, time(b.time)));
    section('otherHeading', other);
  }

  // Edits
  const changed = result.edits.filter(
    (v) => v.state !== 'unchanged' && v.after
  );
  if (changed.length) {
    const cards = el('div', 'log-import-cards');
    for (const v of changed) {
      const c = card(
        v.after!,
        `${text(STATE_TEXT[v.state])} - ${time(v.opened)}`
      );
      const cmp = v.before ? compareLink(options, v.before, v.after!) : null;
      if (cmp) {
        const a = el(
          'a',
          'wrf-btn wrf-btn--secondary wrf-btn--sm',
          text('compare')
        );
        a.href = withLang(cmp);
        c.querySelector('.log-import-actions')?.append(a);
      }
      cards.append(c);
    }
    section('editsHeading', cards);
  } else {
    section('editsHeading', el('p', '', text('editsNone')));
  }

  if (result.warnings.length) {
    const list = el('ul');
    for (const w of result.warnings)
      list.append(el('li', 'log-import-warning', w));
    section('warningsHeading', list);
  }
}

async function load(file: File): Promise<void> {
  fileName.textContent = file.name;
  status.textContent = text('reading');
  try {
    const [{ registry, modules }, log] = await Promise.all([
      ready,
      file.text(),
    ]);
    render(log, registry, modules);
    status.textContent = '';
  } catch (err) {
    console.error(err);
    status.textContent = `${text('failed')} (${err instanceof Error ? err.message : String(err)})`;
  }
}

input.addEventListener('change', () => {
  const file = input.files?.[0];
  if (file) void load(file);
});
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('dragging');
});
drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('dragging');
  const file = e.dataTransfer?.files[0];
  if (file) void load(file);
});
