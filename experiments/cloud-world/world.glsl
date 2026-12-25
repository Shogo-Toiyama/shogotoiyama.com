// The cloud world: one continuous body of cloud, shared by every renderer.
//
// worldShape(p) is the signed distance to the cloud body (negative inside). There is no
// floor and no separate cloud object: a rolling landscape whose top rises gradually from
// a valley along the route toward both sides, with broad swells that climb sideways and
// more swells out to the horizon. Below the top surface everything is cloud, so no base
// is ever seen.
//
// DETAIL_OCTAVES sets how many octaves of rounded lumps cover the surface. The layout
// greybox uses 2 (big smooth masses); the final render uses more. Everything else, and
// so the composition, is identical.
//
// Needs, defined before this file:
//   #define CORRIDOR_POINTS, CORRIDOR_STEP (float), DETAIL_OCTAVES
//   uniform vec2 corridor[CORRIDOR_POINTS]: route x and height every CORRIDOR_STEP of depth

uniform vec2 corridor[CORRIDOR_POINTS];

const float LUMP_SIZE = 90.0;
// The camera's way stays at least this far from any cloud.
const float CLEARANCE = 26.0;

float hash12(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  return 0.55 * valueNoise(p) + 0.3 * valueNoise(p * 2.03 + 17.1) + 0.15 * valueNoise(p * 4.01 + 41.7);
}

float smoothUnion(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float smoothMax(float a, float b, float k) {
  return -smoothUnion(-a, -b, k);
}

// Route x and height at a depth; straight-line extrapolation past the last sample.
vec2 corridorAt(float z) {
  float f = z / CORRIDOR_STEP;
  float last = float(CORRIDOR_POINTS - 1);
  if (f >= last) {
    vec2 slope = corridor[CORRIDOR_POINTS - 1] - corridor[CORRIDOR_POINTS - 2];
    return corridor[CORRIDOR_POINTS - 1] + slope * (f - last);
  }
  f = max(f, 0.0);
  int i = int(f);
  return mix(corridor[i], corridor[i + 1], fract(f));
}

// Broad swell of cloud: a rounded top and a long, gentle foot, stretched along the valley
// so swells read as ridges that rise sideways rather than columns that shoot straight up.
float swell(vec2 xz, vec2 centre, float height, float radius) {
  vec2 d = (xz - centre) / vec2(radius, radius * 1.5);
  float t = max(1.0 - dot(d, d), 0.0);
  return height * t * t;
}

// Swells placed by hand along the route: offset from the route, depth, height, radius.
// Negative offsets are on the left. Placed from the reference composition: in the opening
// view a huge rise fills the left edge and climbs out of frame, a lower one rises on the
// right, and smaller ones step down toward the glow where the valley vanishes. The pair
// near depth 1300 pinches the valley into the gate the camera threads.
const int SWELL_COUNT = 14;
const vec4 SWELLS[SWELL_COUNT] = vec4[](
  vec4(-600.0, 750.0, 480.0, 520.0),
  vec4(-420.0, 300.0, 160.0, 300.0),
  vec4(900.0, 950.0, 260.0, 520.0),
  vec4(520.0, 420.0, 90.0, 320.0),
  vec4(-270.0, 1300.0, 280.0, 260.0),
  vec4(270.0, 1340.0, 230.0, 250.0),
  vec4(-750.0, 1500.0, 420.0, 500.0),
  vec4(820.0, 1700.0, 330.0, 480.0),
  vec4(400.0, 2000.0, 220.0, 380.0),
  vec4(-480.0, 2150.0, 380.0, 450.0),
  vec4(620.0, 2600.0, 300.0, 460.0),
  vec4(-420.0, 2950.0, 280.0, 420.0),
  vec4(-1100.0, 2400.0, 450.0, 600.0),
  vec4(1300.0, 2900.0, 400.0, 600.0)
);

// More swells to the horizon, one chance per cell, kept low near the route.
const float FIELD_CELL = 1100.0;

float fieldSwells(vec2 xz) {
  vec2 cell = floor(xz / FIELD_CELL);
  float height = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 c = cell + vec2(x, y);
      if (hash12(c * 1.7 + 3.1) > 0.7) continue;
      vec2 centre = (c + 0.2 + 0.6 * vec2(hash12(c + 11.3), hash12(c + 27.9))) * FIELD_CELL;
      float radius = 350.0 + 250.0 * hash12(c + 5.7);
      float top = 100.0 + 200.0 * hash12(c + 41.2);
      vec2 route = corridorAt(centre.y);
      if (abs(centre.x - route.x) < radius + 250.0) top = min(top, max(route.y - 120.0, 0.0));
      height += swell(xz, centre, top, radius);
    }
  }
  return height;
}

// Height of the cloud top: rolling everywhere, rising gradually from the valley floor
// toward both sides (higher on the left), with broad swells on top.
float landscapeHeight(vec2 xz) {
  vec2 route = corridorAt(xz.y);
  float lateral = xz.x - route.x;
  float valley = 1.0 - smoothstep(1900.0, 3200.0, xz.y);
  float relief = 70.0 * (fbm(xz / 420.0) - 0.5) + 30.0 * (fbm(xz / 140.0 + 7.3) - 0.5);
  float side = lateral < 0.0 ? 380.0 : 230.0;
  float bank = valley * side * pow(smoothstep(60.0, 1300.0, abs(lateral)), 1.3);
  float trough = valley * 15.0 * (1.0 - smoothstep(30.0, 160.0, abs(lateral)));
  float height = 10.0 + relief + bank - trough;
  for (int i = 0; i < SWELL_COUNT; i++) {
    vec4 s = SWELLS[i];
    height += swell(xz, vec2(corridorAt(s.y).x + s.x, s.y), s.z, s.w);
  }
  return height + fieldSwells(xz);
}

// The large forms, before lumps. The slopes stay gentle, so a scaled height difference is
// a safe distance bound.
float layoutShape(vec3 p) {
  return (p.y - landscapeHeight(p.xz)) * 0.6;
}

// Rounded lumps on the surface: octaves of random spheres on a grid, each octave half the
// size of the last and kept to a thin shell around the surface (after Inigo Quilez's
// "fbm SDF"). Lumps on lumps give the cumulus look.
float gridSphere(vec3 i, vec3 f, vec3 corner) {
  return length(f - corner) - 0.5 * hash13(i + corner);
}

float sphereGrid(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  return min(
    min(min(gridSphere(i, f, vec3(0, 0, 0)), gridSphere(i, f, vec3(0, 0, 1))), min(gridSphere(i, f, vec3(0, 1, 0)), gridSphere(i, f, vec3(0, 1, 1)))),
    min(min(gridSphere(i, f, vec3(1, 0, 0)), gridSphere(i, f, vec3(1, 0, 1))), min(gridSphere(i, f, vec3(1, 1, 0)), gridSphere(i, f, vec3(1, 1, 1))))
  );
}

const mat3 OCTAVE_TURN = mat3(0.00, 1.60, 1.20, -1.60, 0.72, -0.96, -1.20, -0.96, 1.28);

float addLumps(vec3 p, float d) {
  // Lumps only reach a little way out from the surface; far from it, skip them.
  if (d > LUMP_SIZE * 0.6) return d - LUMP_SIZE * 0.25;
  float size = LUMP_SIZE;
  vec3 q = p / LUMP_SIZE;
  for (int i = 0; i < DETAIL_OCTAVES; i++) {
    float lumps = size * sphereGrid(q);
    lumps = smoothMax(lumps, d - 0.1 * size, 0.3 * size);
    d = smoothUnion(lumps, d, 0.3 * size);
    q = OCTAVE_TURN * q;
    size *= 0.5;
  }
  return d;
}

float worldShape(vec3 p) {
  float d = addLumps(p, layoutShape(p));
  // Keep a clear tube around the route.
  float tube = length(p.xy - corridorAt(p.z)) - CLEARANCE;
  return smoothMax(d, -tube, 12.0);
}
