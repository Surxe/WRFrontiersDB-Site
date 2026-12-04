/**
 * UI text of the /log_import page, as localization keys (site `Web_UI` keys in
 * public/locales/en.json). The page resolves them at build time and passes
 * them to page.ts, as /models does (model_viewer/strings.ts).
 */
import type { LocalizationRef } from '../model_viewer/strings';

const site = (Key: string): LocalizationRef => ({
  Key,
  TableNamespace: 'Web_UI',
});

export const LOG_IMPORT_STRINGS = {
  title: site('LogImport_Title'),
  metaDescription: site('LogImport_Meta_Description'),
  intro: site('LogImport_Intro'),
  where: site('LogImport_Where'),
  privacy: site('LogImport_Privacy'),
  pick: site('LogImport_Pick'),
  drop: site('LogImport_Drop'),
  reading: site('LogImport_Reading'),
  failed: site('LogImport_Failed'),
  lastHeading: site('LogImport_Last_Heading'),
  lastNone: site('LogImport_Last_None'),
  hangarHeading: site('LogImport_Hangar_Heading'),
  hangarIncomplete: site('LogImport_Hangar_Incomplete'),
  otherHeading: site('LogImport_Other_Heading'),
  editsHeading: site('LogImport_Edits_Heading'),
  editsNone: site('LogImport_Edits_None'),
  warningsHeading: site('LogImport_Warnings_Heading'),
  open3d: site('LogImport_Open_3D'),
  compare: site('LogImport_Compare'),
  copyCode: site('LogImport_Copy_Code'),
  copied: site('LogImport_Copied'),
  editorOpen: site('LogImport_Editor_Open'),
  skins: site('LogImport_Skins'),
  layoutInferred: site('LogImport_Layout_Inferred'),
  stateSaved: site('LogImport_State_Saved'),
  stateSaveFailed: site('LogImport_State_Save_Failed'),
  stateUnsaved: site('LogImport_State_Unsaved'),
  stateUnchanged: site('LogImport_State_Unchanged'),
} as const satisfies Record<string, LocalizationRef>;
