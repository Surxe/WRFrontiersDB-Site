/**
 * A world-space grid drawn on the map's surfaces while switched on: lines
 * every 10 m (as the Firing Range's floor in game) and faint ones every
 * metre near the camera, on the two axes along each surface (from the
 * surface's own slope, so floors, walls and ramps all get one). The map is
 * drawn untextured, so without it a flat floor shows no motion: drive mode
 * at 300 km/h over a plain grey plane reads as slow (findings/
 * drive-feel-2026-12-07.md). Built into the material's shader once, after
 * any earlier hook (height_tint.ts); switching is a uniform.
 */
import * as THREE from 'three';

/** Scene units are cm (map_viewer.ts scales the glTF metres up). */
const MAJOR_CM = 1000;
const MINOR_CM = 100;

export class WorldGrid {
  private readonly uniforms = {
    worldGrid: { value: 0 },
    worldGridMajor: { value: MAJOR_CM },
    worldGridMinor: { value: MINOR_CM },
  };

  /** Make `material` take the grid (keeps its earlier shader hook). */
  apply(material: THREE.Material): void {
    const before = material.onBeforeCompile.bind(material);
    material.onBeforeCompile = (shader, renderer) => {
      before(shader, renderer);
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'varying vec3 vGridPos;\nvoid main() {')
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 gridWorld = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            gridWorld = instanceMatrix * gridWorld;
          #endif
          vGridPos = (modelMatrix * gridWorld).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'void main() {',
          `uniform float worldGrid;
          uniform float worldGridMajor;
          uniform float worldGridMinor;
          varying vec3 vGridPos;
          float gridLine(vec2 uv, float spacing, float width) {
            vec2 w = fwidth(uv);
            vec2 d = abs(fract(uv / spacing - 0.5) - 0.5) * spacing / max(w, vec2(1e-4));
            return 1.0 - min(min(d.x, d.y) / width, 1.0);
          }
          void main() {`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          if (worldGrid > 0.5) {
            vec3 n = abs(normalize(cross(dFdx(vGridPos), dFdy(vGridPos))));
            vec2 uv = n.y >= max(n.x, n.z)
              ? vGridPos.xz
              : (n.x >= n.z ? vGridPos.yz : vGridPos.xy);
            float major = gridLine(uv, worldGridMajor, 1.5);
            // Metre lines fade out before they would shimmer.
            float far = length(fwidth(uv));
            float minor = gridLine(uv, worldGridMinor, 1.0)
              * (1.0 - smoothstep(4.0, 12.0, far)) * 0.45;
            diffuseColor.rgb *= 1.0 - 0.5 * max(major, minor);
          }`
        );
    };
    material.needsUpdate = true;
  }

  get enabled(): boolean {
    return this.uniforms.worldGrid.value > 0.5;
  }

  set enabled(on: boolean) {
    this.uniforms.worldGrid.value = on ? 1 : 0;
  }
}
