// Translucent single-colour clouds, to measure what the final volumetric render costs on
// the layout. The shape is the baked coarse field with billow noise pushing its surface in
// and out; light is one key light with two shadow taps a sample, as the final render will
// have, but no colour.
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

out vec4 outputColor;

const float FAR = 14000.0;
const vec3 HORIZON = vec3(0.86, 0.80, 0.78);
const vec3 ZENITH = vec3(0.52, 0.58, 0.72);
const vec3 BELOW = vec3(0.55, 0.53, 0.62);
const vec3 LIT = vec3(1.0, 0.98, 0.96);
const vec3 SHADE = vec3(0.56, 0.56, 0.64);
/** How far billows push the surface out beyond the coarse shape. */
const float FLUFF = 32.0;
const float EXTINCTION = 0.045;

vec3 skyColor(vec3 ray) {
  vec3 sky = mix(HORIZON, ZENITH, smoothstep(-0.05, 0.6, ray.y));
  sky = mix(sky, BELOW, smoothstep(0.0, -0.25, ray.y));
  float sun = max(dot(ray, sunDirection), 0.0);
  return sky + vec3(1.0, 0.75, 0.5) * (0.25 * pow(sun, 8.0) + 0.6 * smoothstep(0.9993, 0.9996, sun));
}

vec3 addPlanet(vec3 sky, vec3 ray) {
  vec3 toCenter = planetCenter - viewOrigin;
  float along = dot(toCenter, ray);
  if (along <= 0.0) return sky;
  float closest = sqrt(max(dot(toCenter, toCenter) - along * along, 0.0));
  if (closest > planetRadius) return sky;
  float depth = sqrt(planetRadius * planetRadius - closest * closest);
  vec3 normal = normalize(viewOrigin + ray * (along - depth) - planetCenter);
  float light = 0.55 + 0.45 * max(dot(normal, normalize(vec3(-0.6, -0.2, -0.8))), 0.0);
  float limb = 1.0 - smoothstep(0.0, planetRadius * 0.02, planetRadius - closest);
  return mix(vec3(0.80, 0.78, 0.86) * light, sky, limb * 0.6);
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
  vec3 background = addPlanet(skyColor(ray), ray);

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
      float shadow = density(p + sunDirection * 30.0, 1.0) * 30.0 + density(p + sunDirection * 90.0, 1.0) * 60.0;
      float light = exp(-shadow * EXTINCTION * 0.6);
      vec3 shade = mix(SHADE, LIT, light) * (0.85 + 0.15 * clamp(p.y / 600.0 + 0.5, 0.0, 1.0));
      vec3 toRift = (riftCenter - p) / 420.0;
      shade += riftLight * 0.55 / (1.0 + dot(toRift, toRift));
      shade = mix(shade, HORIZON, 1.0 - exp(-t / 4200.0));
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
  if (ranOut) background = mix(SHADE, HORIZON, 1.0 - exp(-t / 4200.0));
  color += transmittance * background;
  color += shell * 0.16;
  color = mix(color, vec3(1.0), whiteout);
  outputColor = vec4(pow(color, vec3(1.0 / 2.2)), 1.0);
}
