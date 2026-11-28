# Architecture

## Data Layer (WRFrontiersDB-Data/)

- **External data source**: Separate repository as subfolder containing parsed game data
- **Structure**: `current/Objects/{ParseObject}.json` and `current/Localization/{lang}.json`
- **Data is read-only**: Site consumes but never modifies WRFrontiersDB-Data files
- **CI checkout**: `.github/actions/setup` uses Data's shared `checkout-data` action
  (Data is public, so no token), at `main`.
- **Which data is live**: the build writes `/deploy.json` with Data's `record-deploy`
  action: the Data commit (`data_commit`, `data_commit_date_utc`, `data_version`) plus
  this repo's commit and the CI run. Check it with
  `curl -s https://wrf-db.info/deploy.json | jq`, or both frontends at once with the
  Orchestrator's `bin/wrf-deployed`. `/meta_descriptions.json` separately carries
  `build_id` (the CI run) for the Discord bot's stale-CDN check.
- **Build codes for other apps**: the build also serves Data's build-code codec and
  registry, verbatim, as `/build-code.js` and `/build_codes.json`
  (`src/pages/build-code.js.ts`, `src/pages/build_codes.json.ts`). The model viewer
  loads the same `/build_codes.json`. The URLs are a public contract (Data's
  `docs/build-codes.md`).

## Static Site Generation

- **Framework**: Astro 5.x with static output (`output: 'static'`)
- **Base path**: `/` (always)
- **URL pattern**: `/{parseObject}/{id}` (e.g., `/modules/MOD_ArmorShield`)

## Build-time vs Runtime

### Build-time (Node.js)

- `src/utils/parse_object.ts`: Loads JSON from filesystem using `fs` and `path`
- `generateSlugBasedStaticPaths()`: Creates static routes
- Type definitions in `src/types/`

### Runtime (Browser)

- Client-side localization lazy-loaded on language change
- `public/js/*.js`: Plain JavaScript modules (not TypeScript)
- Fetches game localization from `WRFrontiersDB-Data/current/Localization/{lang}.json` and site strings from `public/locales/{lang}.json` (served as `/locales/{lang}.json`), merging the site namespaces over the game ones

### Bundled client scripts (src/scripts)

Newer client code is TypeScript under `src/scripts/`, imported from an Astro
`<script>` tag so Vite bundles it (as opposed to the plain-JS `public/js/`
files, which are served as-is). Bundled code reaches the site's runtime
localization through `src/scripts/localization.ts`, which imports
`/js/localization.js` by URL at runtime rather than bundling it.

`src/scripts/search/` is the shared client-side search: `text.ts` (DOM-free
matching: case/accent-insensitive, every query word must appear) and
`element_filter.ts` (`ElementFilter`, which hides rendered elements, and group
headers left empty, that miss a query). The /models part dropdowns use it via
`ui/part_picker.ts`'s `search` option; any other runtime list can build an
`ElementFilter` from its elements' text and call `apply(query)` on input.

## Robot builds and 3D models (/models)

Two layers:

- **`src/scripts/robot/`: headless core.** No DOM or WebGL, so it runs in the
  browser, at build time (deep links on robot / preset pages) and in tests.
  - `build/`: a robot build as a slot tree resolved from a selection
    (`resolveBuild`), socket compatibility, URL params, observable stores, and
    A/B comparison.
  - `model/`: mount resolution (`placeModules`), hitbox primitives and mesh
    bounds, on three.js math classes (`Matrix4`, ...).
  - `hitbox_area/`: health pools and projected hitbox area per view
    (`measureHitboxes`, `compareHitboxes`).
  - `assembly.ts`: `assemble(modules, tables, cache)` loads the models a
    module list needs, places them and collects their hitboxes. This is the
    entry point for computing a build's numbers on any page:

    ```ts
    const tables = await loadRobotTables();
    const cache = new ModelCache(fetchModuleModel);
    const build = resolveBuild(
      selection,
      tables,
      buildCompatibilityIndex(tables)
    );
    const assembly = await assemble(toPresetModules(build), tables, cache);
    const { areas } = measureHitboxes(assembly.hitboxes);
    ```

- **`src/scripts/viewer3d/`: what the 3D viewers share.** `stage.ts` is the
  base class of every viewer: renderer, scene and lights, the Unreal-to-three
  axis transform (`toUeSpace`), frames on demand, resizing, projecting to the
  canvas, camera framing and easing. Plus `materials.ts` (`MaterialCache`,
  `clearGroup`), `anchored_tags.ts` (cards following projected points),
  `ortho.ts` (aiming and sizing the 2D modes' orthographic cameras),
  `camera_mode.ts` (the 3D / 2D mode) and `ui/` (fullscreen, toggle groups,
  DOM helpers). The page chrome around the canvas is
  `components/viewer/Viewport.astro`, and the 3D / 2D buttons
  `components/viewer/CameraModeToggle.astro`.
- **`src/scripts/model_viewer/`: the /models page.** `page.ts` (the
  controller) wires the stores to `render/` (the three.js viewer, a `Stage`
  that only draws assemblies) and `ui/` (builder dropdowns, area panel, 2D
  labels).
  The page's URL format (build codes, readable build and compare params,
  view params) is documented in
  `docs/models-deep-links.md`.
- **`src/scripts/map_viewer/`: the /maps page.** `page.ts` loads
  `Objects/Map.json` and the chosen map's files from `current/Maps/` (cooked by
  the Parser: `<Map>.glb`, `<Map>.foliage.glb`, `<Map>.<Mode>.glb`, the pins in
  `<Map>.json`; schema in `src/types/map.ts`), `render/map_viewer.ts` is a
  `Stage` with two camera modes, a free-flying pointer-lock camera (3D) and
  an orthographic view straight down with the ground tinted by height
  (2D, `render/height_tint.ts`), over meshopt-compressed, instanced glTF
  (`GLTFLoader` + `MeshoptDecoder`); `pins.ts` draws a mode's pins and their
  labels in either. URL params (`map`, `mode`, `foliage`, `view`) are in
  `params.ts`. The maps ride in the Pages artifact with the data repo; the
  build action fails above 1000 MB (the cap is 1 GB) and warns above 900.

## Movement simulator (MVP)

Drive a robot around a map the way War Robots: Frontiers moves it.
Planning lives outside the repo for now
(`/srv/dev/scratch/wrf-movement-sim/`); this is the MVP stage: the 38
two-legged chassis on every map, UE movement plus WRF's rules plus
exported tuning, every value not established listed as a known gap.

- **Try it:** `/maps?map=CrashSite&drive=1` (query param only; no button;
  any map and mode). Click Fly (or F) to capture the mouse; WASD, mouse
  look, Space jump (hold to fly), Left Shift dash, T respawn, N next spawn,
  1-6 speed tier, B hitboxes, H details and known gaps. Options
  (`map_viewer/drive/options.ts`): `chassis=<name or id>` (default Loki),
  `level=` (default the highest), `lighting=<part id>`, `spawn=<n>`,
  `boundary=1` (draw the boundary walls), `hitboxes=1`; experiments
  `tier=`, `hz=`, `capsule=radius,halfHeight`. An unknown or malformed
  value fails visibly.
- **`src/scripts/movement/`: the simulation, plain TypeScript.** No
  three.js, no DOM, nothing from the viewers or `robot/`; ESLint
  (`no-restricted-imports`, `no-restricted-globals`) enforces it, and the
  per-folder rules below.
  - `engine/`: UE 5.4.4 `UCharacterMovementComponent` walking and falling
    (floor finding, step-up, sliding, falling, substepping), ported from
    Epic's source with function names kept; `character_movement.ts` holds
    the state and the overridable methods, the other files their bodies.
  - `rules/`: War Robots' changes on top, as a subclass (as the game's
    `SCharacterMovementComponent` subclasses UE's), from the
    reverse-engineering findings: `tuned_movement.ts` (the overrides, the
    capsule's facing, the blockers, `RULES_KNOWN_GAPS`),
    `ground_velocity.ts` (WRF's ground `CalcVelocity`: steering, forced
    turns, emergency deceleration, sideways friction, slope acceleration),
    `rotation.ts` (body rotation), `move_along_floor.ts` (the wall-hit
    slowdown), `movement_properties.ts` (the tier-blending provider),
    `mesh_pose/` (the visible mesh's pose relative to the capsule: the
    spring-damper, pelvis sway, tilt and jump dip; display only, never
    read by movement).
  - `data/`: loaders for `MovementType.json`, `CharacterModule.json`,
    UE's `FRichCurve` and the map collision export
    (`collision_file.ts`, `Maps/<Map>.collision.bin`, with part selection);
    fields the simulation applies fail loudly when missing. Imports
    nothing else from `movement/`.
  - `collision/`: the `CollisionWorld` interface (UE scene-query
    semantics, `world.ts`) and its implementation, the exact float64 layer
    in `exact/`: a static BVH broad phase, heightfield cell lookup, and
    closed-form capsule sweeps against boxes, convex hulls, spheres,
    capsules, triangle meshes and heightfield cells that find the
    candidates; a float32 port of Chaos's sweep (`chaos_gjk.ts`, with
    `chaos_simd.ts`, `chaos_epa.ts`, `chaos_heightfield.ts`) then decides
    every reported hit, bit for bit against UE (time, point, normals,
    initial overlaps, the scene query's ranking; MVP session 4.5).
    `export_loader.ts` turns the export into colliders;
    `known_gaps.ts` lists what is not established. `engine/` and `rules/`
    depend only on `world.ts` (ESLint).
  - `input/`, `sim/`, `session.ts`, `placeholders.ts`: input as data, the
    fixed timestep, the session the adapter drives, and where each value
    comes from (data, assumed, UE default, placeholder) for the overlay.
- **`src/scripts/map_viewer/drive/`: the adapter.** Fetches the map's
  collision export and builds the exact world for the shown mode (base,
  the mode's sublevels, one lighting variant; CrashSite 0.2 s, 23 MB),
  steps the session each frame, draws a capsule wireframe, the chassis
  model posed by the session's mesh pose with its hitboxes (the robot
  pages' `hitboxPrimitives`, damage surfaces only) behind a toggle, a
  follow camera, the HUD (speed, fuel gauge, spawn; `hud.ts`), optional
  boundary walls (`boundary_mesh.ts`) and the debug overlay with the known
  gaps (`movement/known_gaps.ts`, built from the values' provenance and
  each layer's list). It asks for frames only while the mouse is captured
  or the robot is still moving. `MapViewer` loads it on demand. The
  chassis list is the data's two-legged chassis minus Kernel
  (`movement/data/chassis_list.ts`). Spawns are the mode's spawn pins,
  facing their yaw; maps without one (the firing range) start at the
  playable box's centre (`movement/start_point.ts`, labelled as a
  stand-in).
- **Measuring:** `npm run bench:drive -- --map <Map>` drives a scripted
  route headless and prints build time, memory and collision time per step
  (`scripts/movement/bench.ts`; software WebGL, so not frame rates); it
  exits non-zero on a load or page error or a fall out of the world, so it
  doubles as the browser smoke run per map.
  `npm run bench:collision -- --map <Map>|all [--containment]` does the
  same in Node without a browser (`scripts/movement/bench_collision.ts`).
- **Tests:** `tests/movement/`: the exact layer per shape against a float64
  box oracle (`support/obb_oracle.ts`) and analytic cases; UE 5.4.4
  reference traces (`reference/traces/`, imported with
  `scripts/movement/import_traces.ts`) replayed under the tolerance
  classes; every map's export loads and a capsule lands on it (skipped
  when the data has no collision export). `chassis_all.ts` loads and
  drives each of the 38 chassis (model, pivot, hitboxes, every level);
  `drive_maps.ts` is a 10 s smoke run per map with every spawn pin;
  `drive_all.heavy.ts` (`npm run vitest:heavy`) drives every chassis on
  every map.

Mount-correction constants live in `src/utils/constants.ts`; see the
`model-correction` skill and `docs/weapon_mount_findings.md`.
