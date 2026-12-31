// The clouds, on their own and at a lower resolution than the rest: they are soft, and by
// far the most work. The shape is the baked coarse field with billow noise pushing its
// surface in and out. The light is painted rather than physical: the amount of key light
// reaching a point picks a colour from mauve shade through salmon to cream, thin edges
// toward the sun glow gold, and distance dissolves into the haze around the sun.
//
// Three layers come out: the clouds in front of the opening words, those from there to the rift, and
// those behind it, each its colour and in alpha how much shows through; composite.frag puts the words,
// the rift and the sky in between.
//
// Needs compositionGLSL() and scene.glsl before it.

/** Steps a ray may take: the quality setting. */
uniform int maxSteps;
/** The words, as seen from the camera. */
uniform sampler2D titleLayer;

layout(location = 0) out vec4 frontLayer;
layout(location = 1) out vec4 backLayer;
layout(location = 2) out vec4 nearLayer;

const float FAR = 14000.0;
/** Cloud from shade to full light. */
const vec3 SHADE = vec3(0.17, 0.125, 0.25);
const vec3 MIDDLE = vec3(0.68, 0.27, 0.29);
const vec3 LIT = vec3(1.0, 0.67, 0.50);
const vec3 EDGE_GOLD = vec3(1.0, 0.40, 0.10);
const vec3 CORAL = vec3(0.95, 0.30, 0.16);
/** Where the clouds' light comes from: the sun's side, but higher, so tops and flanks catch it. */
const vec3 KEY = normalize(vec3(-0.55, 0.42, 0.55));
/** How far billows push the surface out beyond the coarse shape. */
const float FLUFF = 32.0;
const float EXTINCTION = 0.045;

/**
 * The coarse shape in motion: each part of a mass is read from a little way off, by an
 * offset that wanders. As in real clouds the large shapes barely move: they lean and swell
 * a little, slowly, and the life is in the billows (see density). All of it swings back, so
 * no cloud ever leaves. A shock wave shoves them outward as it passes.
 */
vec3 cloudShift(vec3 p) {
  vec3 a = p.yzx * vec3(0.0085, 0.0062, 0.0071) + vec3(0.36, 0.28, 0.32) * time;
  vec3 b = p.zxy * vec3(0.0041, 0.0048, 0.0037) - vec3(0.17, 0.21, 0.15) * time + 2.0;
  vec3 c = p.zxx * vec3(0.0031, 0.0037, 0.0029) + vec3(0.13, 0.11, 0.09) * time + vec3(0.0, 1.7, 4.0);
  // Close to the camera masses keep to their places, so none drifts across the way ahead.
  float sway = smoothstep(150.0, 800.0, length(p - viewOrigin));
  vec3 shift = sin(a) * 9.0 + sin(b) * 16.0 * (0.4 + 0.6 * sway) + sin(c) * vec3(28.0, 13.0, 18.0) * sway;
  if (wavePush.x > 0.0) {
    vec3 away = p - riftCenter;
    float r = length(away);
    vec3 behind = waveRadius - r;
    vec3 push = wavePush * smoothstep(0.0, 1100.0, behind) * exp(-max(behind, 0.0) / 9000.0);
    shift -= away / max(r, 1.0) * (push.x + push.y + push.z) / (1.0 + r / 5000.0);
  }
  return shift;
}
/** The furthest cloudShift() can reach: beyond it, open air needs no shift worked out. */
float shiftLimit() {
  return 80.0 + dot(wavePush, vec3(1.0));
}
/** Within that reach the shifts bend distances, so jumps are cut to stay short of a cloud. */
float safeJump() {
  return 0.76 / (1.0 + dot(wavePush, vec3(0.0025)));
}

/** Cloud density at p, a distance d from the shifted coarse shape; 0 to 1. lod 0 reads two noise octaves, 1 only the large one. */
float density(vec3 p, float d, float lod) {
  if (d > FLUFF) return 0.0;
  // The billows well up and lean with one wind. The small ones go faster than the large,
  // so they keep forming and dissolving instead of sliding along as one.
  vec3 q = p / 420.0 + time * vec3(0.009, -0.016, -0.004);
  float billow = texture(billows, q).r;
  if (lod < 0.5) billow = billow * 0.65 + texture(billows, p / 127.0 + 0.41 + time * vec3(0.045, -0.080, -0.020)).r * 0.35;
  float surface = -d + (billow - 0.45) * FLUFF * 2.0;
  // Fades out before the limit where the search for cloud stops, which would show as a line.
  return clamp(surface / 28.0, 0.0, 1.0) * smoothstep(FLUFF, FLUFF - 14.0, d);
}

/**
 * How much of the light the words take from a cloud at p, `behind` their plane by so much. The light for
 * this comes from over the visitor's left shoulder, so the shadow falls to the lower right of the words.
 * Clouds in front of the plane get it too while the words still lie over everything.
 */
float titleShadow(vec3 p, float behind, float jitter) {
  float strength = 0.85 * exp(-max(behind, 0.0) / 260.0) * (behind < 0.0 ? 1.0 - titleVeil : 1.0);
  if (strength < 0.02) return 0.0;
  float drop = clamp(behind, 22.0, 90.0);
  vec3 v = (p + vec3(-0.38, 0.55, 0.0) * drop - viewOrigin) * cameraBasis;
  vec2 uv = (v.xy / v.z / viewScale - viewShift) * 0.5 + 0.5;
  // Read a little off, another way each time, which rounds off the pixels of the small copy.
  float turn = jitter * 6.2831853;
  vec2 off = vec2(cos(turn), sin(turn)) * 0.010 * sqrt(fract(jitter * 7.31));
  return strength * textureLod(titleLayer, uv + off * vec2(resolution.y / resolution.x, 1.0), 3.0).a;
}

/** Where the ray enters and leaves the box the clouds lie in. */
vec2 boxSpan(vec3 origin, vec3 ray) {
  vec3 inverse = 1.0 / ray;
  vec3 a = (coarseMin - origin) * inverse;
  vec3 b = (coarseMin + coarseSize - origin) * inverse;
  vec3 near = min(a, b);
  vec3 far = max(a, b);
  return vec2(max(max(near.x, near.y), max(near.z, 0.0)), min(min(far.x, far.y), far.z));
}

void main() {
  vec2 ndc = gl_FragCoord.xy / resolution * 2.0 - 1.0;
  float shell;
  vec3 ray = viewRay(ndc, shell);
  float jump = safeJump();
  vec3 haze = hazeColor(ray);
  float edgeGlow = 0.18 + 0.75 * towardSun(ray);

  vec2 span = boxSpan(viewOrigin, ray);
  span.y = min(span.y, FAR);

  // Where the rift stands: at one of its shards, or level with its middle.
  vec2 inRift = (ndc * 0.5 + 0.5 - riftShare.xy) / riftShare.zw;
  float riftDistance = inRift == clamp(inRift, 0.0, 1.0) ? texture(riftLayer, inRift).a : 0.0;
  if (riftDistance <= 0.0) riftDistance = dot(riftCenter - viewOrigin, cameraBasis[2]) / max(dot(ray, cameraBasis[2]), 0.01);
  // And the words, on a plane facing the opening view.
  float titleDistance = titleAhead > 0.0 ? titleAhead / max(dot(ray, normalize(vec3(0.0, 0.1, 1.0))), 0.01) : 0.0;
  float jitter = grain();

  vec3 color = vec3(0.0);
  float transmittance = 1.0;
  float t = span.x;
  // What lies in front of the rift, once the ray has passed it.
  vec4 before = vec4(0.0, 0.0, 0.0, 1.0);
  bool behind = false;
  // And in front of the words.
  vec4 nearest = vec4(0.0, 0.0, 0.0, 1.0);
  bool past = titleDistance <= 0.0;
  /** How much of what is still to come shows through the layers already finished. */
  float through = 1.0;
  bool started = false;
  float light = 0.0;
  float limit = shiftLimit();
  for (int i = 0; i < 512; i++) {
    if (!past && t >= titleDistance) {
      nearest = vec4(color, transmittance);
      through = transmittance;
      color = vec3(0.0);
      transmittance = 1.0;
      past = true;
    }
    if (!behind && t >= riftDistance) {
      before = vec4(color, transmittance);
      through *= transmittance;
      color = vec3(0.0);
      transmittance = 1.0;
      behind = true;
    }
    if (i >= maxSteps || t > span.y || transmittance * through < 0.03) break;
    vec3 p = viewOrigin + ray * t;
    // Finer steps near the camera, longer far away, and longer again as the ray uses up
    // its steps, so rays that graze the near clouds still reach the ones behind.
    float used = float(i) / float(maxSteps);
    float step = clamp(t * 0.008, 5.0, 60.0) * (1.0 + 4.0 * used * used);
    // Well clear of any cloud, wherever it may have shifted: jump the whole way.
    float open = coarseDistance(p) - coarseError * 0.5 - FLUFF;
    if (open > limit * 4.0) {
      t += open - limit;
      continue;
    }
    vec3 shift = cloudShift(p);
    float d = coarseDistance(p + shift) - coarseError * 0.5;
    // The same limit density() uses: beyond it there is no cloud.
    if (d > FLUFF) {
      t += max((d - FLUFF) * jump, step);
      continue;
    }
    if (!started) {
      t += step * jitter;
      started = true;
      p = viewOrigin + ray * t;
      d = coarseDistance(p + shift) - coarseError * 0.5;
    }
    // Far away, finer while little has been absorbed: the first steps into a cloud make its
    // edge. Everywhere, longer once most of it is: what is left hardly shows.
    float seen = transmittance * through;
    step *= mix(1.7, mix(1.0, 0.55, smoothstep(12.0, 26.0, step)), smoothstep(0.1, 0.7, seen));
    // End a step on the plane of the words, or the clouds would meet it in a ragged line.
    if (!past) step = min(step, max(titleDistance - t, 0.5));
    float lod = step > 20.0 ? 1.0 : 0.0;
    float sigma = density(p, d, lod) * EXTINCTION;
    if (sigma > 0.0) {
      // Two taps toward the light: how much cloud shades this point. The shift hardly
      // changes over so short a way, and deep in the cloud neither does the light.
      if (transmittance * through > 0.05) {
        vec3 near = p + KEY * 30.0;
        vec3 far = p + KEY * 90.0;
        float shadow = density(near, coarseDistance(near + shift) - coarseError * 0.5, 1.0) * 30.0
          + density(far, coarseDistance(far + shift) - coarseError * 0.5, 1.0) * 60.0;
        // And a look much further along, at the coarse shape only: it carries the light
        // gradually round a whole cloud, where the short taps alone end it abruptly.
        float wide = smoothstep(-200.0, 420.0, coarseDistance(p + KEY * 240.0 + shift));
        light = 0.70 * exp(-shadow * EXTINCTION * 0.75) + 0.30 * wide;
        if (titleAhead > 0.0) light *= 1.0 - titleShadow(p, dot(p - viewOrigin, normalize(vec3(0.0, 0.1, 1.0))) - titleAhead, fract(jitter + float(i) * 0.618));
      }
      vec3 shade = mix(SHADE, MIDDLE, smoothstep(0.0, 0.58, light));
      shade = mix(shade, LIT, smoothstep(0.36, 1.0, light));
      // Warm light held inside the shade: from the valley below, and in slow drifting patches.
      float patches = 0.5 + 0.5 * sin(p.x * 0.0052 + p.z * 0.0031 + 1.5 * sin(p.y * 0.006 + p.z * 0.0023 + time * 0.05));
      float below = smoothstep(260.0, -160.0, p.y);
      shade += CORAL * (1.0 - light) * (0.02 + 0.13 * patches * patches + 0.07 * below);
      // Thin edges let the sun through.
      shade += EDGE_GOLD * edgeGlow * (1.0 - smoothstep(0.0, 0.8, sigma / EXTINCTION)) * (0.35 + 0.65 * light);
      vec3 toRift = (riftCenter - p) / 520.0;
      shade += RIFT_ORANGE * riftLight * 1.5 / (1.0 + dot(toRift, toRift));
      shade = mix(shade, haze, 1.0 - exp(-t / 4600.0));
      float absorbed = 1.0 - exp(-sigma * step);
      color += transmittance * absorbed * shade;
      transmittance *= 1.0 - absorbed;
    }
    t += step;
  }

  // A ray that ran out of steps was still among clouds: finish it as distant cloud, not as
  // sky, which would show as bright scraps.
  if (t < span.y && transmittance * through >= 0.03) {
    color += transmittance * mix(MIDDLE, haze, 1.0 - exp(-t / 4600.0));
    transmittance = 0.0;
  }
  if (!past) {
    nearest = vec4(color, transmittance);
    color = vec3(0.0);
    transmittance = 1.0;
  }
  nearLayer = nearest;
  frontLayer = behind ? before : vec4(color, transmittance);
  backLayer = behind ? vec4(color, transmittance) : vec4(0.0, 0.0, 0.0, 1.0);
}
