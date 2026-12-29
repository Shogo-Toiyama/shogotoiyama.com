import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  AddEquation,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  SkinnedMesh,
  Texture,
  type IUniform,
  type Material,
  type Object3D,
  Vector3,
} from 'three';

// The look of a projected body: its own colours pressed into the light of the projection,
// bright edges, scan lines, crystal light from below, and a front that builds it up from the
// feet. It covers part of what is behind it, so it still reads in front of bright clouds.

const color = (hex: string) => ({ value: new Color(hex) });

/** Shared by every part of the body, so one change reaches all of it. */
export const holo = {
  time: { value: 0 },
  /** How far the projection has built up, from 0 to 1. */
  reveal: { value: 1 },
  glitch: { value: 0 },
  /** Where its feet are in the world. The deck moves it, and nothing in its look may slide over it for that. */
  base: { value: new Vector3() },
  height: { value: 1.75 },
  shadowTint: color('#0b1238'),
  middleTint: color('#3f86e8'),
  lightTint: color('#e4f4ff'),
  edgeTint: color('#8fd0ff'),
  crystalLight: color('#ff7a26'),
  /** 0: only the projection's colours. 1: the model's own. */
  keepColor: { value: 0.35 },
  solidity: { value: 0.72 },
  scan: { value: 0.45 },
  edge: { value: 1 },
  underlight: { value: 0.8 },
  /** 1 when the eye is in it: then there is no body to see, only the world through it. */
  inside: { value: 0 },
} satisfies Record<string, IUniform>;

const hash = /* glsl */ `
  float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }`;

const vertexShader = /* glsl */ `
  #include <common>
  #include <morphtarget_pars_vertex>
  #include <skinning_pars_vertex>
  uniform float time, glitch;
  uniform vec3 base;
  varying vec2 vMapUv;
  varying vec3 vWorld, vView, vNormalView;
  ${hash}
  void main() {
    #include <beginnormal_vertex>
    #include <morphinstance_vertex>
    #include <morphnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <morphtarget_vertex>
    #include <skinning_vertex>
    vMapUv = uv;
    vNormalView = transformedNormal;
    vec4 world = modelMatrix * vec4(transformed, 1.0);
    vWorld = world.xyz;
    vec4 view = viewMatrix * world;
    // A disturbance tears the picture into rows that slip sideways.
    float row = floor((world.y - base.y) * 26.0);
    float beat = floor(time * 22.0);
    float slip = hash(row + beat * 17.0) - 0.5;
    view.x += slip * step(0.55, hash(row * 3.1 + beat)) * glitch * 0.32;
    vView = -view.xyz;
    gl_Position = projectionMatrix * view;
  }`;

const revealCut = /* glsl */ `
  uniform float reveal, height;
  uniform vec3 base;
  /** Above 0 where the body has been built. */
  float built(vec3 world) {
    float rough = noise((world - base) * 14.0) * 0.16 + noise((world - base) * 48.0) * 0.05;
    return reveal * (height * 1.05 + 0.24) - (world.y - base.y) - rough;
  }`;

const depthFragment = /* glsl */ `
  uniform float inside;
  varying vec3 vWorld, vView;
  ${hash}
  ${revealCut}
  void main() {
    if (built(vWorld) < 0.0 || inside > 0.5 || length(vView) < 0.6) discard;
    gl_FragColor = vec4(1.0);
  }`;

const fragmentShader = /* glsl */ `
  #include <common>
  uniform sampler2D map;
  uniform vec3 baseColor, shadowTint, middleTint, lightTint, edgeTint, crystalLight;
  uniform float hasMap, time, glitch, keepColor, solidity, scan, edge, underlight, skin, inside;
  varying vec2 vMapUv;
  varying vec3 vWorld, vView, vNormalView;
  ${hash}
  ${revealCut}
  void main() {
    float front = built(vWorld);
    if (front < 0.0) discard;
    vec3 n = vNormalView / max(length(vNormalView), 1e-5);
    vec3 v = normalize(vView);
    if (dot(n, v) < 0.0) n = -n;
    vec3 own = baseColor * mix(vec3(1.0), texture(map, vMapUv).rgb, hasMap);

    // Soft light from above and in front keeps the face's shape readable.
    float key = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.7, 0.75)));
    // Pink skin under blue light turns purple: take some of its colour out first.
    own = mix(own, vec3(luminance(own)) * vec3(0.97, 1.0, 1.05), 0.45 * skin);
    // Dark stays dark: black hair must not glow, or the face loses its frame.
    float lum = clamp(luminance(own), 0.0, 1.0);
    // More contrast on skin, and on dark cloth, whose folds would be lost.
    float shade = mix(0.35 + 0.85 * key * key, 0.30 + 1.14 * key * key * key, max(skin, 1.0 - smoothstep(0.04, 0.14, lum)));
    // White cloth a little back, so the face stays the brightest thing to look at.
    float tone = pow(lum, 0.58) * shade * (1.0 - 0.16 * (1.0 - skin) * smoothstep(0.45, 0.85, lum));
    vec3 projected = mix(shadowTint, middleTint, smoothstep(0.01, 0.50, tone));
    projected = mix(projected, lightTint, smoothstep(0.42, 1.10, tone));
    vec3 body = mix(projected, own * shade * 1.15 + middleTint * 0.05, mix(keepColor, 1.0, 0.12 * skin));

    // Scan lines are a fixed size on the body, and fade before they are too fine to draw.
    float y = (vWorld.y - base.y) * 130.0 - time * 1.6;
    float fine = 1.0 - smoothstep(0.25, 0.6, fwidth(y));
    float line = 0.5 + 0.5 * cos(y * 6.28318);
    // Kept faint on skin, where they would run across the eyes and the mouth.
    body *= 1.0 - scan * fine * (1.0 - line) * mix(0.55, 0.20, skin);
    float sweep = fract((vWorld.y - base.y) / height * 0.55 - time * 0.16);
    body += edgeTint * scan * mix(0.45, 0.22, skin) * smoothstep(0.88, 0.95, sweep) * (1.0 - smoothstep(0.95, 1.0, sweep));

    float facing = clamp(dot(n, v), 0.0, 1.0);
    // The glow belongs to the outline of the body. On a face the same formula also draws the lids,
    // the lips and the jaw in white, and on hair every lock: hold it back on skin and on dark things.
    float rim = pow(1.0 - facing, 3.0) * mix(1.0, 0.30, skin) * mix(0.22, 1.0, smoothstep(0.01, 0.12, lum));
    body += edgeTint * rim * edge * 1.1;

    // The crystals underneath light whatever faces down and out, less the higher it is.
    float low = exp(-(vWorld.y - base.y) * 1.5);
    float down = 0.55 - 0.45 * inverseTransformDirection(n, viewMatrix).y;
    // Dark cloth gives less of it back.
    body += crystalLight * underlight * low * down * (0.35 + rim * 1.6) * mix(0.4, 1.0, smoothstep(0.01, 0.20, lum));

    // Where it is being built it burns.
    float hot = exp(-front * 16.0) * (1.0 - smoothstep(0.985, 1.0, reveal));
    body += mix(crystalLight, vec3(1.0, 0.85, 0.65), hot) * hot * 3.2;

    body *= 0.97 + 0.03 * sin(time * 37.0) * sin(time * 23.0);
    body *= 1.0 + glitch * 0.8 * (hash(floor((vWorld.y - base.y) * 60.0) + floor(time * 30.0)) - 0.3);
    float cover = clamp(solidity + rim * 0.25 + hot, 0.0, 1.0);
    // It opens before the eye that comes up to it.
    gl_FragColor = vec4(body * mix(cover, 1.0, 0.35), cover) * smoothstep(0.25, 0.95, length(vView)) * (1.0 - inside);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const blank = new Texture();

/**
 * Scans can come without normals. Points that share a place are averaged together, or the
 * cuts in the texture would show as creases.
 */
function addNormals(geometry: BufferGeometry) {
  geometry.computeVertexNormals();
  const { position, normal } = geometry.attributes;
  const sums = new Map<string, [number, number, number]>();
  const keys = Array.from({ length: position.count }, (_, i) => [position.getX(i), position.getY(i), position.getZ(i)].map((x) => Math.round(x * 1e5)).join());
  keys.forEach((key, i) => {
    const sum = sums.get(key) ?? [0, 0, 0];
    sums.set(key, [sum[0] + normal.getX(i), sum[1] + normal.getY(i), sum[2] + normal.getZ(i)]);
  });
  keys.forEach((key, i) => normal.setXYZ(i, ...sums.get(key)!));
  geometry.normalizeNormals();
}

/** Dresses a model as a hologram. Its own materials are only read for colour and texture. */
export function makeHologram(root: Object3D) {
  const meshes: Mesh[] = [];
  root.traverse((object) => {
    if ((object as Mesh).isMesh) meshes.push(object as Mesh);
  });
  for (const mesh of meshes) {
    if (!mesh.geometry.attributes.normal) addNormals(mesh.geometry);
    const dress = (source: Material) => {
      const from = source as MeshStandardMaterial;
      return new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          ...holo,
          map: { value: from.map ?? blank },
          hasMap: { value: from.map ? 1 : 0 },
          baseColor: { value: from.color?.clone() ?? new Color(1, 1, 1) },
          skin: { value: /^(head|eye|mouth|hands)/.test(mesh.name) ? 1 : 0 },
        },
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
        blending: CustomBlending,
        blendEquation: AddEquation,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
      });
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(dress) : dress(mesh.material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;

    // First only its depth, so the far side of the body does not show through the near one. It counts as
    // transparent to come after everything behind the body, which would be cut out otherwise.
    const depth = new ShaderMaterial({ vertexShader, fragmentShader: depthFragment, uniforms: holo, side: DoubleSide, colorWrite: false, transparent: true });
    const mask = mesh.clone(false) as Mesh;
    mask.material = depth;
    mask.renderOrder = 1;
    if ((mesh as SkinnedMesh).isSkinnedMesh) (mask as SkinnedMesh).bind((mesh as SkinnedMesh).skeleton, (mesh as SkinnedMesh).bindMatrix);
    mesh.parent!.add(mask);
  }
  const largest = meshes.filter((mesh) => (mesh as SkinnedMesh).isSkinnedMesh).sort((a, b) => b.geometry.attributes.position.count - a.geometry.attributes.position.count)[0];
  // Everything on the same bones can give off motes, not only the part with the most points.
  if (largest) largest.parent!.add(motes(largest as SkinnedMesh, meshes.filter((mesh) => (mesh as SkinnedMesh).skeleton === (largest as SkinnedMesh).skeleton), 900));
}

/** Specks of light that leave the surface and rise. They follow the body as it moves. */
function motes(mesh: SkinnedMesh, from: Mesh[], count: number) {
  const geometry = new BufferGeometry();
  // Pick by area, so finely modelled parts such as hair do not get most of them.
  const picks: { source: BufferGeometry; vertex: number; upTo: number }[] = [];
  let area = 0;
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (const { geometry: source } of from) {
    const corners = source.index;
    const position = source.attributes.position;
    const total = corners ? corners.count : position.count;
    for (let i = 0; i + 2 < total; i += 3) {
      const [p, q, r] = [i, i + 1, i + 2].map((k) => (corners ? corners.getX(k) : k));
      a.fromBufferAttribute(position, p);
      b.fromBufferAttribute(position, q).sub(a);
      c.fromBufferAttribute(position, r).sub(a);
      area += b.cross(c).length();
      picks.push({ source, vertex: p, upTo: area });
    }
  }
  const chosen = Array.from({ length: count }, (_, i) => {
    const at = ((i * 0.61803399) % 1) * area;
    let [low, high] = [0, picks.length - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (picks[middle].upTo < at) low = middle + 1;
      else high = middle;
    }
    return picks[low];
  });
  const copy = (name: string) => {
    const size = mesh.geometry.attributes[name].itemSize;
    const to = new BufferAttribute(new Float32Array(count * 4 * size), size);
    chosen.forEach(({ source, vertex }, i) => {
      for (let corner = 0; corner < 4; corner++) {
        for (let k = 0; k < size; k++) to.setComponent(i * 4 + corner, k, source.attributes[name].getComponent(vertex, k));
      }
    });
    geometry.setAttribute(name, to);
  };
  ['position', 'normal', 'skinIndex', 'skinWeight'].forEach(copy);
  const corners = new Float32Array(count * 4 * 3);
  const index: number[] = [];
  for (let i = 0; i < count; i++) {
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y], c) => corners.set([x, y, i / count], (i * 4 + c) * 3));
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  }
  geometry.setAttribute('corner', new BufferAttribute(corners, 3));
  geometry.setIndex(index);
  const material = new ShaderMaterial({
    uniforms: holo,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    vertexShader: /* glsl */ `
      #include <common>
      #include <skinning_pars_vertex>
      attribute vec3 corner;
      uniform float time, reveal, height;
      uniform vec3 base;
      varying vec2 vCorner;
      varying float vLight;
      ${hash}
      void main() {
        #include <beginnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        float seed = hash(corner.z * 913.0);
        float age = fract(time * (0.10 + seed * 0.14) + seed * 7.0);
        vec3 world = (modelMatrix * vec4(transformed, 1.0)).xyz;
        float front = reveal * (height * 1.05 + 0.24) - (world.y - base.y);
        world += normalize(mat3(modelMatrix) * objectNormal) * age * (0.02 + 0.09 * hash(seed * 31.0));
        world.y += age * age * 0.34;
        world.x += sin(age * 5.0 + seed * 40.0) * 0.03 * age;
        vCorner = corner.xy;
        vLight = smoothstep(0.0, 0.12, age) * (1.0 - age) * step(0.05, front) * step(0.35, hash(seed * 77.0));
        vec4 view = viewMatrix * vec4(world, 1.0);
        view.xy += corner.xy * (0.0022 + 0.0035 * hash(seed * 53.0));
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 edgeTint;
      varying vec2 vCorner;
      varying float vLight;
      void main() {
        float glow = max(1.0 - length(vCorner), 0.0);
        gl_FragColor = vec4(edgeTint * glow * vLight * 1.6, 0.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const points = new SkinnedMesh(geometry, material);
  points.bind(mesh.skeleton, mesh.bindMatrix);
  points.position.copy(mesh.position);
  points.quaternion.copy(mesh.quaternion);
  points.scale.copy(mesh.scale);
  points.frustumCulled = false;
  points.renderOrder = 3;
  return points;
}
