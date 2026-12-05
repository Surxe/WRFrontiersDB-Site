/**
 * Painted modules: the parser's rendered models (`Models/Render/<id>.glb` +
 * `.json`) drawn with an approximation of the game's robot material (M_Robot).
 *
 * M_Robot paints a part from two masks: the ID mask picks one of 8
 * sub-materials per texel (color, metalness, roughness, emissive), and the
 * wear mask adds ambient occlusion (G), dirt (B) and scratches (R). A
 * customization Material replaces the 8 sub-materials. The game also tiles
 * surface, camo and roughness patterns and decals over that; those textures
 * are not exported, so they are left out (see the parser's parsers/paint.py).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type {
  PaintRenderMaterial,
  RenderMaterial,
  RenderModel,
  SubMaterial,
} from '../../../types/model_render';

const RENDER_ROOT = '/WRFrontiersDB-Data/current/Models/Render';
const TEXTURE_ROOT = '/WRFrontiersDB-Data/current/Models/Textures';
const SUB_MATERIAL_COUNT = 8;
/** ID mask texels hold `index * 32 + 16`. */
const ID_STEP = 32;
/** The game's emissive values are HDR; this keeps lamps from washing out. */
const EMISSIVE_SCALE = 0.35;
/** Lowest roughness drawn. In game a sub-material's roughness is broken up by
 * tiled grunge patterns (not exported); a flat 0 would draw a mirror. */
const ROUGHNESS_FLOOR = 0.4;
/** How strongly painted parts reflect the studio environment. */
const ENVIRONMENT_INTENSITY = 0.35;
/** Drawn for materials the data could not describe. */
const NEUTRAL = new THREE.Color(0x8a8d90);

/** One mesh component's material section, in module space. */
export interface RenderPart {
  /** The component's mesh asset (`SK_*`), as in RenderModel.meshes. */
  asset: string;
  geometry: THREE.BufferGeometry;
  material: RenderMaterial;
}

export interface LoadedRender {
  model: RenderModel;
  parts: RenderPart[];
  /** Masks by texture path, loaded. */
  textures: Map<string, THREE.Texture>;
}

function loadTexture(
  loader: THREE.TextureLoader,
  path: string,
  isId: boolean
): Promise<THREE.Texture> {
  return loader.loadAsync(`${TEXTURE_ROOT}/${path}.webp`).then((texture) => {
    // UE UVs start top-left, as the image does.
    texture.flipY = false;
    texture.colorSpace = THREE.NoColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    if (isId) {
      // Indices must not be blended.
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = THREE.NearestFilter;
      texture.generateMipmaps = false;
    }
    texture.needsUpdate = true;
    return texture;
  });
}

/** A float copy of a (possibly quantized, normalized) vertex attribute. */
function floatAttribute(
  attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute
): THREE.Float32BufferAttribute {
  const { count, itemSize } = attribute;
  const values = new Float32Array(count * itemSize);
  const read = [
    (i: number) => attribute.getX(i),
    (i: number) => attribute.getY(i),
    (i: number) => attribute.getZ(i),
    (i: number) => attribute.getW(i),
  ];
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < itemSize; c++) values[i * itemSize + c] = read[c](i);
  }
  return new THREE.Float32BufferAttribute(values, itemSize);
}

/** A node's geometry in module space: float attributes (gltfpack quantizes
 * them) with the node transforms (its dequantization) baked in, so placement
 * works as for the untextured mesh. */
function moduleSpaceGeometry(node: THREE.Mesh): THREE.BufferGeometry {
  const source = node.geometry as THREE.BufferGeometry;
  const geometry = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const attribute = source.getAttribute(name);
    if (attribute) geometry.setAttribute(name, floatAttribute(attribute));
  }
  geometry.setIndex(source.getIndex());
  geometry.applyMatrix4(node.matrixWorld);
  return geometry;
}

/** The asset of the mesh component a GLB node belongs to (gltfpack keeps the
 * named node as a parent of its dequantized mesh). */
function componentAsset(
  node: THREE.Object3D,
  assets: ReadonlySet<string>
): string | null {
  for (let at: THREE.Object3D | null = node; at; at = at.parent) {
    if (assets.has(at.name)) return at.name;
  }
  return null;
}

/**
 * Loads rendered models on demand and keeps them for the page's lifetime,
 * sharing masks between modules.
 */
export class RenderCache {
  private readonly gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly models = new Map<string, Promise<LoadedRender | null>>();
  private readonly textures = new Map<string, Promise<THREE.Texture | null>>();

  /** A module's rendered model; null when it has none or it failed to load. */
  load(modelId: string): Promise<LoadedRender | null> {
    let promise = this.models.get(modelId);
    if (!promise) {
      promise = this.loadModel(modelId).catch((err: unknown) => {
        console.warn(`render model ${modelId}:`, err);
        return null;
      });
      this.models.set(modelId, promise);
    }
    return promise;
  }

  private texture(path: string): Promise<THREE.Texture | null> {
    let promise = this.textures.get(path);
    if (!promise) {
      promise = loadTexture(
        this.textureLoader,
        path,
        path.endsWith('_ID')
      ).catch((err: unknown) => {
        console.warn(`mask ${path}:`, err);
        return null;
      });
      this.textures.set(path, promise);
    }
    return promise;
  }

  private async loadModel(modelId: string): Promise<LoadedRender> {
    const response = await fetch(`${RENDER_ROOT}/${modelId}.json`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const model = (await response.json()) as RenderModel;
    const gltf = await this.gltf.loadAsync(`${RENDER_ROOT}/${model.glb}`);
    const assets = new Set(model.meshes.map(({ asset }) => asset));
    gltf.scene.updateMatrixWorld(true);

    const parts: RenderPart[] = [];
    gltf.scene.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const asset = componentAsset(node, assets);
      const source = node.material as THREE.Material;
      if (!asset) return;
      parts.push({
        asset,
        geometry: moduleSpaceGeometry(node),
        material: model.materials[source.name] ?? { kind: 'unknown' },
      });
      (node.geometry as THREE.BufferGeometry).dispose();
      source.dispose();
    });

    const paths = new Set<string>();
    for (const material of Object.values(model.materials)) {
      if (material.kind !== 'paint') continue;
      paths.add(material.id_mask);
      if (material.wear_mask) paths.add(material.wear_mask);
    }
    const textures = new Map<string, THREE.Texture>();
    await Promise.all(
      [...paths].map(async (path) => {
        const texture = await this.texture(path);
        if (texture) textures.set(path, texture);
      })
    );
    return { model, parts, textures };
  }
}

// ---------------- materials ----------------

const linear = (hex: string): THREE.Color => new THREE.Color(`#${hex}`);

interface PaintUniforms {
  [name: string]: THREE.IUniform;
}

function paintUniforms(
  material: PaintRenderMaterial,
  subs: readonly SubMaterial[],
  idMap: THREE.Texture,
  wearMap: THREE.Texture | null
): PaintUniforms {
  const slot = (i: number): SubMaterial =>
    subs[i] ?? material.sub_materials[i] ?? material.sub_materials[0];
  const indices = [...Array(SUB_MATERIAL_COUNT).keys()];
  return {
    paintIdMap: { value: idMap },
    paintWearMap: { value: wearMap },
    paintHasWear: { value: wearMap ? 1 : 0 },
    paintColor: { value: indices.map((i) => linear(slot(i).color)) },
    paintMetalness: { value: indices.map((i) => slot(i).metalness) },
    paintRoughness: { value: indices.map((i) => slot(i).roughness) },
    paintEmissive: {
      value: indices.map((i) => slot(i).emissive * EMISSIVE_SCALE),
    },
    paintAoStrength: { value: material.ao_strength },
    paintDirtColor: { value: linear(material.dirt.color) },
    paintDirtAmount: { value: material.dirt.amount },
    paintScratchColor: { value: linear(material.scratch.color) },
    paintScratchAmount: { value: material.scratch.amount },
  };
}

const PAINT_VERTEX_HEAD = /* glsl */ `
varying vec2 vPaintUv;
`;

const PAINT_FRAGMENT_HEAD = /* glsl */ `
varying vec2 vPaintUv;
uniform sampler2D paintIdMap;
uniform sampler2D paintWearMap;
uniform float paintHasWear;
uniform vec3 paintColor[${SUB_MATERIAL_COUNT}];
uniform float paintMetalness[${SUB_MATERIAL_COUNT}];
uniform float paintRoughness[${SUB_MATERIAL_COUNT}];
uniform float paintEmissive[${SUB_MATERIAL_COUNT}];
uniform float paintAoStrength;
uniform vec3 paintDirtColor;
uniform float paintDirtAmount;
uniform vec3 paintScratchColor;
uniform float paintScratchAmount;
`;

// Runs after <color_fragment>: diffuseColor is the material color (white).
const PAINT_COLOR = /* glsl */ `
int paintSlot = int(clamp(floor(texture2D(paintIdMap, vPaintUv).r * 255.0 / ${ID_STEP}.0), 0.0, ${SUB_MATERIAL_COUNT - 1}.0));
vec3 paintWear = paintHasWear > 0.5 ? texture2D(paintWearMap, vPaintUv).rgb : vec3(0.0, 1.0, 0.0);
float paintScratch = clamp(paintWear.r * paintScratchAmount, 0.0, 1.0);
float paintDirt = clamp(paintWear.b * paintDirtAmount, 0.0, 1.0);
vec3 paintBase = mix(paintColor[paintSlot], paintDirtColor, paintDirt);
paintBase = mix(paintBase, paintScratchColor, paintScratch);
diffuseColor.rgb = paintBase * mix(1.0, paintWear.g, paintAoStrength);
`;

function paintShader(uniforms: PaintUniforms) {
  return (shader: THREE.WebGLProgramParametersWithUniforms): void => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      PAINT_VERTEX_HEAD +
      shader.vertexShader.replace(
        '#include <uv_vertex>',
        '#include <uv_vertex>\n\tvPaintUv = uv;'
      );
    shader.fragmentShader =
      PAINT_FRAGMENT_HEAD +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>\n${PAINT_COLOR}`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>\n\troughnessFactor = mix(${ROUGHNESS_FLOOR.toFixed(2)}, 1.0, clamp(mix(paintRoughness[paintSlot], 0.35, paintScratch), 0.0, 1.0));`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          '#include <metalnessmap_fragment>\n\tmetalnessFactor = mix(paintMetalness[paintSlot], 1.0, paintScratch);'
        )
        .replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance = paintColor[paintSlot] * paintEmissive[paintSlot];'
        );
  };
}

export interface PaintOptions {
  /** The 8 sub-materials of the part's customization Material, or null for
   * its own paint. */
  subMaterials: readonly SubMaterial[] | null;
  opacity: number;
  /** What metal parts reflect (paintEnvironment); without one, metal draws
   * black. */
  environment: THREE.Texture | null;
}

/** A neutral studio environment for painted materials to reflect: the
 * game's robots are mostly metal. Only painted materials use it, so the
 * untextured meshes and hitboxes look as before. */
export function paintEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  return texture;
}

/** A three.js material for one part section, or null when it is not drawn. */
export function paintedMaterial(
  part: RenderPart,
  loaded: LoadedRender,
  options: PaintOptions
): THREE.Material | null {
  const material = part.material;
  const translucent = options.opacity < 1;
  const common = {
    side: THREE.DoubleSide,
    transparent: translucent,
    opacity: options.opacity,
    depthWrite: !translucent,
    envMap: options.environment,
    envMapIntensity: ENVIRONMENT_INTENSITY,
  };
  switch (material.kind) {
    case 'hidden':
      return null;
    case 'lamp':
      return new THREE.MeshStandardMaterial({
        ...common,
        color: linear(material.color),
        emissive: linear(material.color),
        emissiveIntensity: 1,
        roughness: 0.5,
      });
    case 'flat':
      return new THREE.MeshStandardMaterial({
        ...common,
        color: linear(material.color),
        metalness: material.metalness,
        roughness: material.roughness,
        emissive: linear(material.color),
        emissiveIntensity: material.emissive * EMISSIVE_SCALE,
      });
    case 'paint': {
      const idMap = loaded.textures.get(material.id_mask);
      if (!idMap) break;
      const wearMap = material.wear_mask
        ? (loaded.textures.get(material.wear_mask) ?? null)
        : null;
      const painted = new THREE.MeshStandardMaterial({
        ...common,
        color: 0xffffff,
        emissive: 0xffffff,
      });
      painted.onBeforeCompile = paintShader(
        paintUniforms(material, options.subMaterials ?? [], idMap, wearMap)
      );
      // One program for every painted part: only uniforms differ.
      painted.customProgramCacheKey = () => 'wrf-robot-paint';
      return painted;
    }
    case 'unknown':
      break;
  }
  return new THREE.MeshStandardMaterial({
    ...common,
    color: NEUTRAL,
    roughness: 0.7,
    metalness: 0.2,
  });
}
