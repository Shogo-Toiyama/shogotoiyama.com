// Translucent sunset clouds under open space. The shape is the baked coarse field with billow noise
// pushing its surface in and out. The light is painted rather than physical: the amount of
// key light reaching a point picks a colour from mauve shade through salmon to cream, thin
// edges toward the sun glow gold, and distance dissolves into the haze around the sun.
// Colours are linear light.
//
// Needs compositionGLSL() before it, for coarseBox and coarseDistance.

uniform vec2 resolution;
uniform vec3 viewOrigin;
uniform mat3 cameraBasis;
uniform vec2 viewScale;
uniform vec3 planetCenter;
uniform float planetRadius;
uniform vec3 sunDirection;
uniform highp sampler3D billows;
uniform float time;
uniform float frame;
/** Steps a ray may take: the quality setting. */
uniform int maxSteps;
/**
 * The rift (see rift.ts), at twice this resolution: its colour, and in alpha its distance
 * from the camera, 0 where empty.
 */
uniform highp sampler2D riftLayer;
uniform vec3 riftCenter;
/** How much light the rift gives, 0 while it is closed. */
uniform float riftLight;
/** The shock wave of each strike: how far it has run from the rift, and how far it pushes. */
uniform vec3 waveRadius;
uniform vec3 wavePush;
/** Fade to white, 0 to 1. */
uniform float whiteout;

/** How strongly the lens ghosts may show, 0 to 1; the great star must also be in sight. */
uniform float ghosts;
uniform vec3 starDirection;
flat in float starVisible;

out vec4 outputColor;

const float FAR = 14000.0;
/** Space overhead, and the plum it takes on low over the clouds. */
const vec3 SPACE = vec3(0.0025, 0.003, 0.011);
const vec3 SPACE_LOW = vec3(0.018, 0.011, 0.030);
/** The haze low over the clouds: around the sun, and away from it. */
const vec3 HAZE_GOLD = vec3(1.05, 0.48, 0.15);
const vec3 HAZE_ROSE = vec3(0.72, 0.31, 0.30);
/** Cloud from shade to full light. */
const vec3 SHADE = vec3(0.17, 0.125, 0.25);
const vec3 MIDDLE = vec3(0.68, 0.27, 0.29);
const vec3 LIT = vec3(1.0, 0.67, 0.50);
const vec3 EDGE_GOLD = vec3(1.0, 0.40, 0.10);
const vec3 CORAL = vec3(0.95, 0.30, 0.16);
const vec3 RIFT_ORANGE = vec3(1.0, 0.40, 0.11);
/** Where the clouds' light comes from: the sun's side, but higher, so tops and flanks catch it. */
const vec3 KEY = normalize(vec3(-0.55, 0.42, 0.55));
/** How far billows push the surface out beyond the coarse shape. */
const float FLUFF = 32.0;
const float EXTINCTION = 0.045;

/** How far a direction points toward the sun, 0 to 1, by compass bearing more than height. */
float towardSun(vec3 ray) {
  return pow(max(dot(normalize(ray * vec3(1.0, 0.6, 1.0)), normalize(sunDirection * vec3(1.0, 0.6, 1.0))), 0.0), 7.0);
}

vec3 hazeColor(vec3 ray) {
  return mix(HAZE_ROSE, HAZE_GOLD, towardSun(ray));
}

uvec3 hash(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}

/**
 * One layer of stars, at most one to a cell of the picture plane. share: how many cells
 * hold one. No star is drawn smaller than a pixel, only fainter, so none flicker in flight.
 */
vec3 starLayer(vec2 plane, float cell, float share, float size, uint layer) {
  vec2 at = plane / cell + 512.0;
  vec3 a = vec3(hash(uvec3(uvec2(at), layer)) >> 8u) / 16777215.0;
  if (a.z > share) return vec3(0.0);
  vec3 b = vec3(hash(uvec3(uvec2(at), layer + 7u)) >> 8u) / 16777215.0;
  vec2 offset = (fract(at) - 0.2 - 0.6 * a.xy) * cell;
  float pixel = 2.0 * viewScale.y / resolution.y;
  float radius = max(size * (0.6 + 0.8 * b.x), pixel * 0.75);
  float power = (0.12 + b.y * b.y * b.y) * min(size * size / (radius * radius) * 2.0, 1.0);
  float twinkle = 0.8 + 0.2 * sin(time * (0.8 + 2.2 * b.x) + b.z * 40.0);
  vec3 tint = mix(vec3(1.0, 0.72, 0.52), vec3(0.72, 0.82, 1.0), b.z);
  float d = length(offset) / radius;
  return tint * power * twinkle * exp(-d * d);
}

/** Space: stars, and the Milky Way rising behind the crystals toward the upper left. */
vec3 skyColor(vec3 ray) {
  vec3 sky = mix(SPACE_LOW, SPACE, smoothstep(0.0, 0.42, ray.y));

  const vec3 POLE = normalize(vec3(-0.54, -0.58, 0.12));
  float across = dot(ray, POLE);
  // Three octaves of cloudy light, and dust lanes winding along the middle.
  vec3 at = ray * 1.1 + vec3(0.2, 0.6, 0.1);
  float warp = texture(billows, at * 0.6).r - 0.5;
  float bent = across + warp * 0.09;
  float haze = texture(billows, at + warp * 0.35).r * 0.5 + texture(billows, at * 2.7 + warp).r * 0.3 + texture(billows, at * 7.1).r * 0.2;
  float fine = texture(billows, at * 5.3 + warp * 1.7).r * 0.6 + texture(billows, at * 13.0).r * 0.4;
  float wide = exp(-bent * bent / 0.050);
  float core = exp(-bent * bent / 0.0085);
  float dust = smoothstep(0.42, 0.66, haze * 0.55 + fine * 0.45 + 0.10 * core) * exp(-pow((bent + 0.030) / 0.060, 2.0));
  float glow = smoothstep(0.22, 0.78, haze);
  vec3 way = vec3(0.042, 0.021, 0.062) * wide * (0.25 + glow) + vec3(0.78, 0.36, 0.36) * core * (0.20 + glow * glow * 1.5);
  way += vec3(1.0, 0.66, 0.46) * exp(-bent * bent / 0.0026) * glow * (0.3 + glow);
  sky += way * (1.0 - 0.72 * dust);

  vec2 plane = ray.xy / max(ray.z, 0.05);
  float crowd = wide * (1.0 - 0.7 * dust);
  vec3 stars = starLayer(plane, 0.0085, 0.16 + 0.60 * crowd, 0.0010, 1u) * (0.45 + 0.5 * crowd);
  stars += starLayer(plane, 0.026, 0.22 + 0.25 * crowd, 0.0014, 2u) * 1.3;
  stars += starLayer(plane, 0.11, 0.30, 0.0026, 3u) * 2.4;
  // Low over the clouds their glow drowns the stars.
  sky += stars * smoothstep(-0.02, 0.16, ray.y);

  // The great star: a small bright disc, its glow, and four thin rays.
  vec3 view = ray * cameraBasis;
  vec3 star = starDirection * cameraBasis;
  vec2 off = view.xy / max(view.z, 0.05) - star.xy / star.z;
  float near = length(off);
  float pulse = 0.94 + 0.06 * sin(time * 1.7);
  vec2 rays = exp(-abs(off.yx) * 420.0) * exp(-abs(off) * 22.0);
  sky += vec3(1.0, 0.90, 0.82) * pulse * (2.5 * exp(-near * near / 0.00006) + 0.9 * (rays.x + rays.y) + 0.0009 / (near * near + 0.0022));

  // The clouds' light in the thin air just over them, and the sun.
  float low = smoothstep(0.17, -0.03, ray.y);
  sky = mix(sky, hazeColor(ray), low * low * (0.22 + 0.50 * towardSun(ray)));
  float sun = max(dot(ray, sunDirection), 0.0);
  return sky + vec3(1.0, 0.55, 0.20) * (0.10 * pow(sun, 24.0) + 0.55 * pow(sun, 260.0) + 1.5 * pow(sun, 4000.0));
}

/** The planet's face: pale zones and belts, torn into finer and finer streaks, and a storm. */
vec3 planetSurface(vec3 normal) {
  const vec3 AXIS = normalize(vec3(-0.46, 0.84, -0.28));
  float latitude = dot(normal, AXIS);
  vec3 around = normal - AXIS * latitude;
  vec3 drift = vec3(time * 0.0008, 0.0, 0.0);

  // An oval storm: the belts bend round it.
  const vec3 EYE = normalize(vec3(-0.36, -0.30, -0.88));
  const vec3 EAST = normalize(cross(AXIS, EYE));
  vec2 eye = vec2(dot(normal - EYE, EAST) / 0.17, (latitude - dot(EYE, AXIS)) / 0.075);
  float storm = exp(-dot(eye, eye));
  latitude += 0.045 * storm * sign(eye.y) * min(abs(eye.y) * 2.0, 1.0);

  // Each scale of turbulence is carried by the one above it.
  float large = texture(billows, around * 0.55 + AXIS * latitude * 1.3 + drift).r - 0.5;
  latitude += large * 0.060;
  float middle = texture(billows, around * 1.5 + AXIS * latitude * 5.0 + drift * 2.0).r - 0.5;
  latitude += middle * 0.026;
  float small = texture(billows, around * 3.7 + AXIS * latitude * 13.0).r - 0.5;
  latitude += small * 0.009;

  float zones = 0.5 + 0.5 * sin(latitude * 19.0 + 1.7 * sin(latitude * 6.1 + 0.8));
  float streaks = texture(billows, vec3(around.x * 0.6, latitude * 7.0, around.z * 0.6)).r;
  float threads = texture(billows, vec3(around.x * 1.4, latitude * 23.0, around.z * 1.4 + 0.3)).r;
  float pattern = zones * 0.46 + streaks * 0.34 + threads * 0.20 + middle * 0.25;
  vec3 color = mix(vec3(0.34, 0.27, 0.38), vec3(0.62, 0.40, 0.42), smoothstep(0.18, 0.46, pattern));
  color = mix(color, vec3(0.90, 0.68, 0.58), smoothstep(0.42, 0.78, pattern));
  // Toward the poles it turns cooler and plainer.
  color = mix(color, vec3(0.42, 0.40, 0.54), smoothstep(0.55, 0.95, abs(latitude)) * 0.7);
  float ring = exp(-pow(length(eye) - 1.25, 2.0) * 6.0);
  return mix(color * (1.0 - 0.22 * ring), vec3(0.95, 0.66, 0.54), storm * 0.65);
}

/**
 * The planet, drawn as a true circle on the picture plane, so the wide view does not
 * stretch it. The low sun beyond the clouds on the left lights it, so much of it lies in
 * night; its air glows along the lit edge and a little way out into space.
 */
vec3 addPlanet(vec3 sky, vec3 ray) {
  vec3 center = (planetCenter - viewOrigin) * cameraBasis;
  vec3 view = ray * cameraBasis;
  if (center.z <= 0.0) return sky;
  float scale = center.z / planetRadius;
  vec2 disc = (view.xy / view.z - center.xy / center.z) * scale;
  float r = length(disc);
  if (r > 1.25) return sky;
  const vec3 LIGHT = normalize(vec3(-0.84, -0.26, -0.24));
  float pixel = 2.0 * viewScale.y / resolution.y * scale;

  // The air beyond the edge, brightest where the sun is behind it.
  float sunward = dot(disc / max(r, 0.001), normalize(LIGHT.xy));
  float outside = max(r - 1.0, 0.0);
  float air = smoothstep(-0.35, 0.9, sunward);
  vec3 halo = air * (vec3(1.0, 0.62, 0.50) * 0.55 * exp(-outside / 0.010) + vec3(0.60, 0.36, 0.62) * 0.16 * exp(-outside / 0.055));
  float inside = smoothstep(1.0 + pixel, 1.0 - pixel, r);
  vec3 color = sky + halo;
  if (inside > 0.0) {
    vec3 normal = vec3(disc, -sqrt(max(1.0 - r * r, 0.0)));
    float facing = -normal.z;
    float height = dot(normal, LIGHT);
    // Day fades over a soft, reddened edge, and the disc darkens toward its rim.
    float day = pow(smoothstep(-0.10, 0.85, height), 1.25);
    vec3 sunset = mix(vec3(1.0, 0.36, 0.24), vec3(1.0), smoothstep(-0.05, 0.42, height));
    vec3 lit = planetSurface(normal) * sunset * day * 1.0 * mix(0.62, 1.0, sqrt(facing));
    // Air over the lit side, thicker toward the edge, veils the surface.
    float veil = pow(1.0 - facing, 2.6) * smoothstep(-0.15, 0.55, height);
    lit = mix(lit, vec3(1.0, 0.66, 0.54), veil * 0.75);
    // Night: a breath of starlight, and the clouds' rosy light from below.
    lit += vec3(0.0035, 0.0035, 0.0090) + vec3(0.060, 0.022, 0.030) * smoothstep(0.25, -1.0, normal.y) * (0.4 + 0.6 * facing);
    color = mix(color, lit, inside);
  }
  // The haze over the clouds lies in front of it, low down.
  return mix(sky, color, smoothstep(-0.10, 0.10, ray.y));
}

/**
 * The coarse shape in motion: each part of a mass is read from a little way off, by an
 * offset that wanders. As in real clouds the large shapes barely move: they lean and swell
 * a little, slowly, and the life is in the billows (see density). All of it swings back, so
 * no cloud ever leaves. A shock wave shoves them outward as it passes.
 */
float cloudDistance(vec3 p) {
  vec3 a = p.yzx * vec3(0.0085, 0.0062, 0.0071) + vec3(0.36, 0.28, 0.32) * time;
  vec3 b = p.zxy * vec3(0.0041, 0.0048, 0.0037) - vec3(0.17, 0.21, 0.15) * time + 2.0;
  vec3 c = p.zxx * vec3(0.0031, 0.0037, 0.0029) + vec3(0.13, 0.11, 0.09) * time + vec3(0.0, 1.7, 4.0);
  // Close to the camera masses keep to their places, so none drifts across the way ahead.
  float sway = smoothstep(150.0, 800.0, length(p - viewOrigin));
  vec3 q = p + sin(a) * 9.0 + sin(b) * 16.0 * (0.4 + 0.6 * sway) + sin(c) * vec3(28.0, 13.0, 18.0) * sway;
  if (wavePush.x > 0.0) {
    vec3 away = p - riftCenter;
    float r = length(away);
    vec3 behind = waveRadius - r;
    vec3 push = wavePush * smoothstep(0.0, 600.0, behind) * exp(-max(behind, 0.0) / 1500.0);
    q -= away / max(r, 1.0) * (push.x + push.y + push.z) / (1.0 + r / 5000.0);
  }
  return coarseDistance(q);
}
/** The offsets bend distances, so jumps through open air are cut to stay short of a cloud. */
float safeJump() {
  return 0.76 / (1.0 + dot(wavePush, vec3(0.0025)));
}

/** Cloud density at p, 0 to 1. lod 0 reads two noise octaves, 1 only the large one. */
float density(vec3 p, float lod) {
  float d = cloudDistance(p) - coarseError * 0.5;
  if (d > FLUFF) return 0.0;
  // The billows well up and lean with one wind. The small ones go faster than the large,
  // so they keep forming and dissolving instead of sliding along as one.
  vec3 q = p / 420.0 + time * vec3(0.009, -0.016, -0.004);
  float billow = texture(billows, q).r;
  if (lod < 0.5) billow = billow * 0.65 + texture(billows, p / 127.0 + 0.41 + time * vec3(0.045, -0.080, -0.020)).r * 0.35;
  float surface = -d + (billow - 0.45) * FLUFF * 2.0;
  return clamp(surface / 24.0, 0.0, 1.0);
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

/**
 * Rainbow ghosts of the great star between the lenses: soft discs on the line from it through
 * the middle of the picture, sliding along it as the camera travels, and a broken arc. Red,
 * green and blue are bent a little differently, which gives each its rainbow edge.
 */
vec3 lensGhosts(vec2 ndc) {
  vec3 s = starDirection * cameraBasis;
  float aspect = resolution.x / resolution.y;
  vec2 stretch = vec2(aspect, 1.0);
  vec2 star = s.xy / s.z / viewScale * stretch;
  vec2 p = ndc * stretch;
  float travel = viewOrigin.z / 6000.0;
  vec3 light = vec3(0.0);
  // Per ghost: place along the line, radius, strength, and how hollow it is.
  vec4 kinds[6] = vec4[6](
    vec4(-0.45, 0.055, 0.50, 0.0), vec4(0.10, 0.10, 0.20, 0.7), vec4(0.42, 0.045, 0.55, 0.0),
    vec4(0.80, 0.19, 0.20, 0.8), vec4(1.25, 0.08, 0.35, 0.3), vec4(1.75, 0.34, 0.16, 0.9));
  for (int i = 0; i < 6; i++) {
    float place = kinds[i].x + travel * (0.25 + 0.12 * float(i));
    for (int c = 0; c < 3; c++) {
      float bend = 1.0 + 0.055 * float(c - 1);
      float r = length(p + star * place * bend) / (kinds[i].y * (2.0 - bend));
      float disc = smoothstep(1.0, 0.86, r) * mix(1.0, smoothstep(0.35, 1.0, r), kinds[i].w);
      light[c] += disc * kinds[i].z;
    }
  }
  vec2 fromStar = p - star;
  float ring = (length(fromStar) - (0.95 + 0.35 * travel)) / 0.13;
  vec3 spectrum = clamp(1.0 - abs(ring * 1.6 + vec3(-0.75, 0.0, 0.75)), 0.0, 1.0);
  float arc = smoothstep(0.55, 1.0, cos(atan(fromStar.y, fromStar.x) + 0.45));
  return light * vec3(1.0, 0.85, 0.95) + (spectrum * 0.8 + 0.2 * smoothstep(1.2, 0.0, abs(ring))) * arc * 0.24;
}

void main() {
  vec2 ndc = gl_FragCoord.xy / resolution * 2.0 - 1.0;
  vec3 ray = normalize(cameraBasis * vec3(ndc * viewScale, 1.0));

  // The front of each shock wave bends the view, a thin shell seen edge on.
  float shell = 0.0;
  vec3 toCenter = riftCenter - viewOrigin;
  float ahead = dot(toCenter, ray);
  if (wavePush.x > 0.0 && ahead > 0.0) {
    vec3 across = ray * ahead - toCenter;
    float miss = length(across);
    vec3 front = (miss - waveRadius) / (50.0 + waveRadius * 0.07);
    shell = dot(exp(-front * front) * wavePush / (1.0 + waveRadius / 2500.0), vec3(1.0 / 240.0));
    ray = normalize(ray - across / max(miss, 1.0) * shell * 0.07);
  }
  float jump = safeJump();
  vec3 haze = hazeColor(ray);
  float edgeGlow = 0.18 + 0.75 * towardSun(ray);

  vec2 span = boxSpan(viewOrigin, ray);
  span.y = min(span.y, FAR);

  // The rift stands among the clouds: how much of this pixel it covers, and how far away.
  vec3 riftColor = vec3(0.0);
  float riftCover = 0.0;
  float riftDistance = 1e9;
  for (int i = 0; i < 4; i++) {
    vec4 rift = texelFetch(riftLayer, ivec2(gl_FragCoord.xy) * 2 + ivec2(i & 1, i >> 1), 0);
    if (rift.a <= 0.0) continue;
    riftColor += rift.rgb * 0.25;
    riftCover += 0.25;
    riftDistance = min(riftDistance, rift.a);
  }
  bool riftPending = riftCover > 0.0;
  // Interleaved gradient noise, moving each frame, hides the step pattern.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy + frame * 5.588238, vec2(0.06711056, 0.00583715))));

  vec3 color = vec3(0.0);
  float transmittance = 1.0;
  float t = span.x;
  bool started = false;
  for (int i = 0; i < 512; i++) {
    if (riftPending && t >= riftDistance) {
      color += transmittance * riftColor;
      transmittance *= 1.0 - riftCover;
      riftPending = false;
    }
    if (i >= maxSteps || t > span.y || transmittance < 0.03) break;
    vec3 p = viewOrigin + ray * t;
    // Finer steps near the camera, longer far away, and longer again as the ray uses up
    // its steps, so rays that graze the near clouds still reach the ones behind.
    float used = float(i) / float(maxSteps);
    float step = clamp(t * 0.008, 5.0, 60.0) * (1.0 + 4.0 * used * used);
    // The same limit density() uses: beyond it there is no cloud.
    float distance = cloudDistance(p) - coarseError * 0.5 - FLUFF;
    if (distance > 0.0) {
      // Open air: jump by the distance to the nearest possible cloud.
      t += max(distance * jump, step);
      continue;
    }
    if (!started) {
      t += step * jitter;
      started = true;
      p = viewOrigin + ray * t;
    }
    float lod = step > 20.0 ? 1.0 : 0.0;
    float sigma = density(p, lod) * EXTINCTION;
    if (sigma > 0.0) {
      // Two taps toward the light: how much cloud shades this point.
      float shadow = density(p + KEY * 30.0, 1.0) * 30.0 + density(p + KEY * 90.0, 1.0) * 60.0;
      float light = exp(-shadow * EXTINCTION * 0.85);
      vec3 shade = mix(SHADE, MIDDLE, smoothstep(0.02, 0.60, light));
      shade = mix(shade, LIT, smoothstep(0.45, 1.0, light));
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
  bool ranOut = t < span.y && transmittance >= 0.03;
  if (riftPending && !ranOut) {
    color += transmittance * riftColor;
    transmittance *= 1.0 - riftCover;
  }
  if (ranOut) color += transmittance * mix(MIDDLE, haze, 1.0 - exp(-t / 4600.0));
  // Most of the picture is cloud: the sky is only worked out where it shows.
  else if (transmittance > 0.004) color += transmittance * addPlanet(skyColor(ray), ray);
  color += shell * vec3(0.30, 0.17, 0.10);
  // Glare: the sun's, spilling over the clouds in front of it, and the rift's.
  float sun = max(dot(ray, sunDirection), 0.0);
  color += vec3(1.0, 0.42, 0.11) * (0.12 * pow(sun, 12.0) + 0.38 * pow(sun, 70.0));
  if (riftLight > 0.0 && ahead > 0.0) {
    float miss = length(ray * ahead - toCenter) / 420.0;
    color += RIFT_ORANGE * riftLight * (0.55 * exp(-miss * miss) + 0.13 / (1.0 + miss * miss));
  }
  if (ghosts * starVisible > 0.0) color += lensGhosts(ndc) * ghosts * starVisible * 0.42;
  // Bright colours round off toward 1 instead of clipping.
  color /= pow(1.0 + pow(max(color, 0.0), vec3(9.0)), vec3(1.0 / 9.0));
  color = mix(color, vec3(1.0), whiteout);
  // Less than one step of noise keeps the soft gradients free of bands.
  outputColor = vec4(pow(color, vec3(1.0 / 2.2)) + (jitter - 0.5) / 255.0, 1.0);
}
