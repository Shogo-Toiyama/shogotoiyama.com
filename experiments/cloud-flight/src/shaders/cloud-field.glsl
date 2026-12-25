// Shared by the cloud pass: the cloud forms, their billows and their slow motion.

uniform sampler3D noiseVolume;
uniform sampler3D billowVolume;
uniform sampler3D nearVolume;
uniform vec3 nearMin;
uniform vec3 nearSize;
uniform sampler3D farVolume;
uniform sampler3D farSkip;
uniform vec3 farMin;
uniform vec3 farSize;
uniform float time;
// Weight of the finest billow octave: 1 at rest, 0 in flight.
uniform float detail;

const float SEA_LEVEL = -4.2;
const float BILLOW_REACH = 0.35;
const float DENSITY = 5.0;
// Mean of one billow octave, used in place of the finest octave when it is skipped.
const float BILLOW_MEAN = 0.32;

float noiseAt(vec3 p) {
  return texture(noiseVolume, p / 32.0).r;
}

// One cellular cell per world unit at frequency 1.
float billowAt(vec3 p) {
  return texture(billowVolume, p / 8.0).r;
}

float smoothUnion(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Slow, bounded flow. The large forms are sampled through this warp, so they bulge,
// lean and drift a little without wandering away from the composition.
vec3 flowWarp(vec3 p) {
  vec3 q = p * 0.07 + vec3(time * 0.010, time * 0.016, time * 0.007);
  return (vec3(noiseAt(q), noiseAt(q + 17.3), noiseAt(q + 41.9)) - 0.5) * 2.2;
}

// Baked signed distances. Outside a volume's box, the distance to the box is added, which
// keeps every value a safe lower bound for skipping empty space.
float nearShape(vec3 p) {
  vec3 uvw = (p - nearMin) / nearSize;
  vec3 inside = clamp(uvw, 0.0, 1.0);
  return texture(nearVolume, inside).r + length((uvw - inside) * nearSize);
}

float farShape(vec3 p) {
  vec3 uvw = (p - farMin) / farSize;
  vec3 inside = clamp(uvw, 0.0, 1.0);
  float outside = length((uvw - inside) * farSize);
  // The coarse grid answers for empty space; the fine volume only near clouds.
  float skip = texture(farSkip, inside).r + outside;
  if (skip > 6.0) return skip;
  return texture(farVolume, inside).r + outside;
}

float seaShape(vec3 p) {
  return p.y - SEA_LEVEL - 1.2 * (noiseAt(p * 0.30 + vec3(time * 0.004, 0.0, 0.0)) - 0.5);
}

// Approximate signed distance to the large forms (negative inside), already warped.
float cloudShape(vec3 q) {
  return smoothUnion(seaShape(q), smoothUnion(nearShape(q), farShape(q), 1.5), 1.1);
}

// Billows rise slowly: each octave scrolls upward at its own speed, so the surface
// seems to boil while the large forms stay put.
float billows(vec3 q, float fineWeight) {
  float b = 0.56 * billowAt(q * 0.50 + time * vec3(0.006, -0.012, 0.004))
    + 0.28 * billowAt(q * 1.55 + vec3(3.1, 1.7, 5.3) + time * vec3(-0.014, -0.030, 0.010));
  float fine = fineWeight > 0.0
    ? billowAt(q * 3.80 + vec3(7.3, 2.9, 0.6) + time * vec3(0.030, -0.060, -0.020))
    : BILLOW_MEAN;
  return b + 0.16 * mix(BILLOW_MEAN, fine, fineWeight);
}

// Signed distance to the billowed surface (negative inside).
float billowSurface(vec3 q, float shape, float fineWeight) {
  // Erode less deep inside the forms so billows never punch holes through a tower.
  float erosion = (1.0 - billows(q, fineWeight)) * 1.45 * clamp(1.0 + shape * 0.45, 0.25, 1.0);
  return shape - BILLOW_REACH + erosion;
}

float densityFromShape(vec3 q, float shape, float fineWeight) {
  if (shape > BILLOW_REACH) return 0.0;
  return smoothstep(0.0, 0.14, -billowSurface(q, shape, fineWeight)) * DENSITY;
}

// Density for light and occlusion taps: no finest octave, and a soft edge. A crisp edge
// makes each tap switch on or off as it crosses the surface, which shows up as flat
// terraces and rings of shade instead of a gradient.
float tapDensity(vec3 q) {
  float shape = cloudShape(q);
  if (shape > BILLOW_REACH + 0.5) return 0.0;
  return smoothstep(-0.5, 0.5, -billowSurface(q, shape, 0.0)) * DENSITY;
}
