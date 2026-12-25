import * as THREE from 'three';
import type { CSM } from 'three/examples/jsm/csm/CSM.js';

type CompileCallback = NonNullable<THREE.Material['onBeforeCompile']>;

const hookMap = new WeakMap<THREE.Material, CompileCallback[]>();
const keyTags = new WeakMap<THREE.Material, string[]>();

/**
 * Safely composes multiple `onBeforeCompile` hooks (e.g. CSM + POM/Flake/Translucency)
 * without overwriting earlier shader injections.
 */
export function chainOnBeforeCompile(
  mat: THREE.Material,
  cacheTag: string,
  hook: CompileCallback
): void {
  const existing = hookMap.get(mat);
  if (!existing) {
    const list: CompileCallback[] = [];
    if (mat.onBeforeCompile) {
      list.push(mat.onBeforeCompile);
    }
    list.push(hook);
    hookMap.set(mat, list);

    const tags = [cacheTag];
    keyTags.set(mat, tags);
    mat.customProgramCacheKey = () => tags.join('|');

    mat.onBeforeCompile = function (
      shader: THREE.WebGLProgramParametersWithUniforms,
      renderer: THREE.WebGLRenderer
    ) {
      for (const fn of list) {
        fn.call(this, shader, renderer);
      }
    };
  } else {
    existing.push(hook);
    const tags = keyTags.get(mat)!;
    if (!tags.includes(cacheTag)) tags.push(cacheTag);
  }
}

/**
 * Registers a material with Cascaded Shadow Maps while preserving custom shader hooks.
 */
export function setupCsmMaterialSafe(csm: CSM | null, mat: THREE.Material): void {
  if (!csm) return;
  const prevHooks = hookMap.get(mat)?.slice() ?? (mat.onBeforeCompile ? [mat.onBeforeCompile] : []);
  const prevTags = keyTags.get(mat)?.slice() ?? [];

  mat.onBeforeCompile = () => {};
  csm.setupMaterial(mat);
  const csmHook = mat.onBeforeCompile;

  const combined: CompileCallback[] = [csmHook, ...prevHooks];
  hookMap.set(mat, combined);

  const tags = ['csm', ...prevTags];
  keyTags.set(mat, tags);
  mat.customProgramCacheKey = () => tags.join('|');

  mat.onBeforeCompile = function (
    shader: THREE.WebGLProgramParametersWithUniforms,
    renderer: THREE.WebGLRenderer
  ) {
    for (const fn of combined) {
      fn.call(this, shader, renderer);
    }
  };
}

/**
 * Feature 2: Clearcoat Flake Shader
 * Injects 3D Voronoi/cellular metallic micro-flake normal perturbation beneath a glossy clearcoat layer,
 * plus crisp view-dependent metallic sparkle glints.
 */
export function applyClearcoatFlakeShader(
  mat: THREE.MeshPhysicalMaterial,
  opts?: { flakeScale?: number; flakeStrength?: number }
): void {
  const flakeScale = opts?.flakeScale ?? 165.0;
  const flakeStrength = opts?.flakeStrength ?? 0.065;

  chainOnBeforeCompile(mat, 'clearcoat-flake-v1', (shader) => {
    shader.uniforms.uFlakeScale = { value: flakeScale };
    shader.uniforms.uFlakeStrength = { value: flakeStrength };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFlakeLocalPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFlakeLocalPos = position;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uFlakeScale;
        uniform float uFlakeStrength;
        varying vec3 vFlakeLocalPos;
        vec3 hash33Flake(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.xxy + p.yxx) * p.zyx);
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec3 flakeCell = floor(vFlakeLocalPos * uFlakeScale);
        vec3 flakeRand = hash33Flake(flakeCell);
        vec3 flakeJitter = normalize(flakeRand * 2.0 - 1.0);
        float flakePresent = step(0.32, flakeRand.x);
        normal = normalize(normal + flakeJitter * (uFlakeStrength * flakePresent));`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float flakeSpec = pow(max(dot(normal, geometryViewDir), 0.0), 38.0);
        vec3 flakeCellHi = hash33Flake(floor(vFlakeLocalPos * (uFlakeScale * 1.45)));
        float glint = step(0.76, flakeCellHi.z) * flakeSpec * 0.55;
        reflectedLight.directSpecular += diffuseColor.rgb * glint * vec3(1.1, 1.05, 1.0);`
      );
  });
}

/**
 * Feature 4: Parallax Occlusion Mapping (POM) for Road Asphalt
 * Ray-marches a heightmap in tangent space (derived via dFdx/dFdy) to render real asphalt cracks,
 * stone aggregate depth, crevice self-shadowing, and bumped normal specular response.
 */
export function applyRoadParallaxOcclusionShader(
  mat: THREE.MeshStandardMaterial,
  heightMap: THREE.Texture,
  opts?: { scale?: number; wet?: boolean }
): void {
  const heightScale = opts?.scale ?? 0.036;
  const isWet = opts?.wet ? 1.0 : 0.0;

  chainOnBeforeCompile(mat, 'road-pom-v1', (shader) => {
    shader.uniforms.uPomHeightMap = { value: heightMap };
    shader.uniforms.uPomScale = { value: heightScale };
    shader.uniforms.uPomWet = { value: isWet };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPomWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 wpPom = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wpPom = instanceMatrix * wpPom;
        #endif
        wpPom = modelMatrix * wpPom;
        vPomWorldPos = wpPom.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPomHeightMap;
        uniform float uPomScale;
        uniform float uPomWet;
        varying vec3 vPomWorldPos;

        vec2 computeRoadPomUv(vec2 baseUv, vec3 viewDirWorld, out float outHeight, out float outCreviceAo) {
          vec3 dpdx = dFdx(vPomWorldPos);
          vec3 dpdy = dFdy(vPomWorldPos);
          vec2 duvdx = dFdx(baseUv);
          vec2 duvdy = dFdy(baseUv);
          float det = duvdx.x * duvdy.y - duvdx.y * duvdy.x;
          vec2 T = vec2(1.0, 0.0);
          vec3 tangentW = vec3(1.0, 0.0, 0.0);
          vec3 bitanW = vec3(0.0, 0.0, 1.0);
          if (abs(det) > 1e-6) {
            float invDet = 1.0 / det;
            tangentW = normalize((dpdx * duvdy.y - dpdy * duvdx.y) * invDet);
            bitanW = normalize((-dpdx * duvdy.x + dpdy * duvdx.x) * invDet);
          }
          vec3 surfN = normalize(cross(dpdx, dpdy));
          vec3 viewTs = vec3(
            dot(viewDirWorld, tangentW),
            dot(viewDirWorld, bitanW),
            max(0.22, abs(dot(viewDirWorld, surfN)))
          );
          const float numLayers = 8.0;
          float layerDepth = 1.0 / numLayers;
          float currLayer = 0.0;
          vec2 deltaUv = (viewTs.xy / viewTs.z) * uPomScale / numLayers;
          vec2 currUv = baseUv;
          float h = 1.0 - texture2D(uPomHeightMap, currUv).r;
          for (int i = 0; i < 8; i++) {
            if (currLayer >= h) break;
            currUv -= deltaUv;
            h = 1.0 - texture2D(uPomHeightMap, currUv).r;
            currLayer += layerDepth;
          }
          vec2 prevUv = currUv + deltaUv;
          float afterDepth = h - currLayer;
          float beforeDepth = (1.0 - texture2D(uPomHeightMap, prevUv).r) - currLayer + layerDepth;
          float w = clamp(afterDepth / max(0.0001, afterDepth - beforeDepth), 0.0, 1.0);
          vec2 finalUv = mix(currUv, prevUv, w);
          float finalH = texture2D(uPomHeightMap, finalUv).r;
          outHeight = finalH;
          outCreviceAo = smoothstep(0.05, 0.55, finalH) * 0.45 + 0.55;
          return finalUv;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `float pomHeightVal = 0.5;
        float pomCreviceAo = 1.0;
        #ifdef USE_MAP
          vec2 pomRoadUv = computeRoadPomUv(vMapUv, normalize(cameraPosition - vPomWorldPos), pomHeightVal, pomCreviceAo);
          vec4 sampledDiffuseColor = texture2D(map, pomRoadUv);
          diffuseColor *= sampledDiffuseColor;
          diffuseColor.rgb *= pomCreviceAo;
        #else
          vec2 pomRoadUv = vec2(0.0);
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          vec4 texelRoughness = texture2D(roughnessMap, pomRoadUv);
          roughnessFactor *= texelRoughness.g;
        #endif
        if (uPomWet > 0.5) {
          float puddle = smoothstep(0.50, 0.30, pomHeightVal);
          roughnessFactor = mix(roughnessFactor, 0.08, puddle * 0.85);
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        #ifdef USE_MAP
          float hL = texture2D(uPomHeightMap, pomRoadUv - vec2(0.0039, 0.0)).r;
          float hR = texture2D(uPomHeightMap, pomRoadUv + vec2(0.0039, 0.0)).r;
          float hD = texture2D(uPomHeightMap, pomRoadUv - vec2(0.0, 0.0039)).r;
          float hU = texture2D(uPomHeightMap, pomRoadUv + vec2(0.0, 0.0039)).r;
          vec3 pomBump = normalize(vec3((hL - hR) * 2.2, (hD - hU) * 2.2, 1.0));
          normal = normalize(normal + vec3(pomBump.x, pomBump.y, 0.0) * 0.45);
        #endif`
      );
  });
}

/**
 * Feature 5: Leaf Translucency (Subsurface Sunlight Transmission)
 * Adds warm backlit sun scattering and wrap-diffuse glow through tree foliage cards.
 */
export function applyLeafTranslucencyShader(
  mat: THREE.MeshStandardMaterial,
  sunDirWorld: THREE.Vector3,
  sunColorHex = '#fde68a'
): void {
  const sunCol = new THREE.Color(sunColorHex);
  chainOnBeforeCompile(mat, 'leaf-translucency-v1', (shader) => {
    shader.uniforms.uLeafSunDir = { value: sunDirWorld };
    shader.uniforms.uLeafSunColor = { value: sunCol };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLeafWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 wpLeaf = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wpLeaf = instanceMatrix * wpLeaf;
        #endif
        wpLeaf = modelMatrix * wpLeaf;
        vLeafWorldPos = wpLeaf.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uLeafSunDir;
        uniform vec3 uLeafSunColor;
        varying vec3 vLeafWorldPos;`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        vec3 leafViewWorld = normalize(cameraPosition - vLeafWorldPos);
        float sunTransmit = pow(clamp(dot(leafViewWorld, -uLeafSunDir) * 0.5 + 0.5, 0.0, 1.0), 2.8);
        float edgeGlow = pow(1.0 - abs(dot(normal, geometryViewDir)), 1.4);
        vec3 sssTint = diffuseColor.rgb * uLeafSunColor * (0.38 + 0.85 * sunTransmit + 0.30 * edgeGlow);
        reflectedLight.indirectDiffuse += sssTint * 0.52;`
      );
  });
}
