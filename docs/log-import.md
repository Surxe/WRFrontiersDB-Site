# Game log import (`/log_import`, prototype)

`/log_import` reads a player's `WRFrontiers.log` in the browser (never uploaded)
and lists the builds it holds, each with a `/models` link. `npm run log-import --
<log>` prints the same from the command line (`--json` for the full result). The
code is `src/scripts/log_import/`; the home page links to it.

Everything below is undocumented debug text the game prints, read from real
logs (Windows client, English, December 2026). A game update may change any of
it.

## What the log gives

| Line                                                                                 | Gives                                                                                              |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `LogCharacter: Character ... info:` + `ModuleName:<id>[, ModuleMaterial:<id>]` lines | A robot's module ids (no `.N`) and skin material ids, depth-first                                  |
| `LogSnapshot: Processing <name> module at index N` + `Module at N socket S exists`   | The editor's module array, display names in the game's language, the filled sockets of each module |
| `LogSnapshot: Added module at P socket S`                                            | A part appended to the array (index = its length)                                                  |
| `LogUIActionRouter: ... leaf-most node [WBP_<Screen>_C_N]`                           | The screen reached                                                                                 |
| `LogMetaClient: Error: Error saving robot: <reason>`                                 | A failed save                                                                                      |
| `LogLoad: LoadMap: <path>`                                                           | Map loads (hangar, firing range, title)                                                            |

Not in the log: levels, quantities, pilot talents, owned inventory, which bot is
active, slot numbers, which side a part is on.

## Slots from a block (`tree.ts`)

A block lists modules depth-first, each part's children in the order they were
added to the robot, not socket order. It is read with:

1. A child takes its parent's first free socket that accepts it; of two
   shoulders the first is the left one.
2. A part that could mount on the part before it or on an ancestor goes on the
   deeper one; the other readings are counted (`alternatives`).

Checked against the data repo: every `CharacterPreset` whose modules are in the
build-code registry, flattened the same way, reads back to its own tree, and in
every preset the left shoulder comes before the right
(`tests/log_import/real_data.ts`). Of 1,648 blocks in the logs checked, 1,641
had one reading.

## Builds from a session (`session.ts`)

- Editor visit: from `WBP_WorkshopEditCharacterScreen` to the next navigation
  screen (Workshop, home, hangar, warehouse, factory builds, ...). The parts and
  pilot lists, popups, the loader and firing-range trips stay inside.
- A walk's ids come from a block with the same filled-socket structure whose
  module names match the walk (any distance), or by structure alone within 10 s
  when names cannot be checked. A walk lists parts, not positions, so a nearby
  block with the same parts in another layout is reported as a possible swap.
- Save: `WBP_Loader` inside the visit; a save error within 3 s fails that
  attempt. States: `saved`, `save_failed`, `unsaved` (changed, no save yet),
  `unchanged`. `last` exports the editor's latest view, saved or not.
- Hangar: the burst of blocks after the first `Hangar/Hangar` load (ends at a gap
  over 1 s), deduplicated; a successful save replaces the bot it was made from.
  A saved bot not in the hangar is listed under `otherSeen`.

Not handled: bots built by hand (`WBP_WorkshopCreateCharacterScreen`), online
matches, game languages other than English and the page's language (names fall
back to structure-only pairing), skins on `/models`.
