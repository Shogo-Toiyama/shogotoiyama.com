// The finished picture, at full resolution: space, the planet, the clouds behind the rift,
// the rift itself and the clouds in front of it, then the light in the lens. Colours are
// linear light until the last line.
//
// Needs scene.glsl before it.

uniform vec3 planetCenter;
uniform float planetRadius;
/** The clouds in front of the rift and behind it (see clouds.frag). */
uniform sampler2D frontClouds;
uniform sampler2D backClouds;
/** The clouds in front of the opening words, and the words. */
uniform sampler2D nearClouds;
uniform sampler2D titleLayer;
/** How far from its middle anything of the rift can be, to look for it only there. */
uniform float riftReach;
/** The discharges between the crystals (see rift.ts), and how many of the points are in use. */
uniform vec3 bolts[MOST_POINTS];
uniform int boltPoints;
/** The light in the middle of the crystals. */
uniform float riftSeed;
/** How far space has cracked round the tear and round the full opening, 0 to 1; and half the tear's length. */
uniform float crackTear;
uniform float crackPortal;
uniform float tearLength;
/** Fade to white, 0 to 1. */
uniform float whiteout;

/** How strongly the lens ghosts may show, 0 to 1; the great star must also be in sight. */
uniform float ghosts;
uniform vec3 starDirection;
flat in float starVisible;

out vec4 outputColor;

/** The rift faces the way the flight starts (VIEW_FORWARD). */
const vec3 RIFT_FORWARD = normalize(vec3(0.0, 0.1, 1.0));
const vec3 RIFT_RIGHT = vec3(1.0, 0.0, 0.0);
const vec3 RIFT_UP = cross(RIFT_FORWARD, RIFT_RIGHT);
/** Space overhead, and the plum it takes on low over the clouds. */
const vec3 SPACE = vec3(0.0025, 0.003, 0.011);
const vec3 SPACE_LOW = vec3(0.018, 0.011, 0.030);

uvec3 hash(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}

/**
 * One layer of stars, at most one to a cell of the picture plane. share: how many cells
 * hold one; rare: how few of them are bright. Nearly all sit at the edge of sight, as real
 * ones do, and only the brightest get a soft glow. No star is drawn smaller than a pixel,
 * only fainter, so none flicker in flight.
 */
vec3 starLayer(vec2 plane, float cell, float share, float rare, float turn, uint layer) {
  // Each layer's cells lie at their own angle, so they never line up into a pattern.
  vec2 at = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * plane / cell + 512.0;
  vec3 a = vec3(hash(uvec3(uvec2(at), layer)) >> 8u) / 16777215.0;
  if (a.z > share) return vec3(0.0);
  vec3 b = vec3(hash(uvec3(uvec2(at), layer + 7u)) >> 8u) / 16777215.0;
  float pixel = 2.0 * viewScale.y / resolution.y;
  float power = 0.05 + pow(b.y, rare);
  float radius = max(0.00062 + 0.00050 * pow(b.y, rare), pixel * 0.62);
  float margin = min(radius * 2.5 / cell, 0.3);
  float d = length(fract(at) - margin - (1.0 - 2.0 * margin) * a.xy) * cell / radius;
  float twinkle = 0.85 + 0.15 * sin(time * (0.8 + 2.2 * b.x) + b.z * 40.0);
  vec3 tint = mix(vec3(1.0, 0.84, 0.70), vec3(0.80, 0.88, 1.0), b.z);
  float edge = min(min(fract(at).x, 1.0 - fract(at).x), min(fract(at).y, 1.0 - fract(at).y));
  float glow = 0.07 * pow(b.y, rare) / (1.0 + d * d * 0.5) * smoothstep(0.0, 0.2, edge);
  return tint * power * twinkle * (exp(-d * d) + glow) * min(0.0000012 / (pixel * pixel) + 0.35, 1.0);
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
  // Gathered unevenly, in drifts and gaps.
  float clumps = texture(billows, vec3(plane * 0.9, 0.35)).r * 0.6 + texture(billows, vec3(plane * 2.7, 0.85)).r * 0.4;
  clumps = smoothstep(0.25, 0.75, clumps);
  float gathered = 0.25 + 1.1 * clumps * clumps;
  vec3 stars = starLayer(plane, 0.0060, (0.14 + 0.62 * crowd) * gathered, 5.0, 0.5, 1u) * (0.42 + 0.35 * crowd);
  stars += starLayer(plane, 0.019, 0.42 * gathered + 0.15 * crowd, 6.0, 1.2, 2u) * 0.95;
  stars += starLayer(plane, 0.075, 0.55, 9.0, 2.1, 3u) * 2.2;
  // High above the valley, away from all its light, there are more to see.
  stars *= 1.0 + 1.6 * smoothstep(0.55, 0.92, ray.y);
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

/** The planet's axis: its belts run across it. */
const vec3 AXIS = normalize(vec3(-0.46, 0.84, -0.28));
/** Where its light comes from: the low sun, off to the left and a little behind it. */
const vec3 PLANET_LIGHT = normalize(vec3(-0.93, -0.20, -0.06));

/** The planet's face: pale zones and belts, torn into finer and finer streaks, and a storm. */
vec3 planetSurface(vec3 normal) {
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
  float large = texture(billows, around * 0.8 + AXIS * latitude * 1.9 + drift).r - 0.5;
  latitude += large * 0.042;
  float middle = texture(billows, around * 2.4 + AXIS * latitude * 8.0 + drift * 2.0).r - 0.5;
  latitude += middle * 0.017;
  float small = texture(billows, around * 6.1 + AXIS * latitude * 21.0).r - 0.5;
  latitude += small * 0.006;

  float zones = 0.5 + 0.5 * sin(latitude * 30.0 + 1.9 * sin(latitude * 9.7 + 0.8));
  float streaks = texture(billows, vec3(around.x * 0.6, latitude * 11.0, around.z * 0.6)).r;
  float threads = texture(billows, vec3(around.x * 1.4, latitude * 37.0, around.z * 1.4 + 0.3)).r;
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
  float pixel = 2.0 * viewScale.y / resolution.y * scale;

  // The air beyond the edge, brightest where the sun is behind it.
  float sunward = dot(disc / max(r, 0.001), normalize(PLANET_LIGHT.xy));
  float outside = max(r - 1.0, 0.0);
  float air = smoothstep(-0.35, 0.9, sunward);
  vec3 halo = air * (vec3(1.0, 0.66, 0.54) * 0.85 * exp(-outside / 0.006) + vec3(0.60, 0.36, 0.62) * 0.16 * exp(-outside / 0.045));
  float inside = smoothstep(1.0 + pixel, 1.0 - pixel, r);
  vec3 color = sky + halo;

  if (inside > 0.0) {
    vec3 normal = vec3(disc, -sqrt(max(1.0 - r * r, 0.0)));
    float facing = -normal.z;
    float height = dot(normal, PLANET_LIGHT);
    // Day fades over a soft, reddened edge, and the disc darkens toward its rim.
    float day = pow(smoothstep(-0.08, 0.80, height), 1.15);
    vec3 sunset = mix(vec3(1.0, 0.36, 0.24), vec3(1.0), smoothstep(-0.05, 0.42, height));
    vec3 lit = planetSurface(normal) * sunset * day * 1.12 * mix(0.72, 1.0, sqrt(facing));
    // Air over the lit side, thicker toward the edge, veils the surface.
    float veil = pow(1.0 - facing, 3.4) * smoothstep(-0.15, 0.55, height);
    lit = mix(lit, vec3(1.0, 0.66, 0.54), veil * 0.75);
    // Night: a breath of starlight, and the clouds' rosy light from below.
    lit += vec3(0.0035, 0.0035, 0.0090) + vec3(0.060, 0.022, 0.030) * smoothstep(0.25, -1.0, normal.y) * (0.4 + 0.6 * facing);
    // So much air and dust lies before it that its contrast fades, and its night is the colour of the sky.
    vec3 space = mix(SPACE_LOW, SPACE, smoothstep(0.0, 0.42, ray.y));
    lit = mix(lit, space + vec3(0.115, 0.055, 0.085) * day, 0.16);
    color = mix(color, lit, inside);
  }
  // It stands far beyond the clouds and rises out of their haze: thick at its foot, thinning upward in long
  // uneven banks, and brighter where the light comes through.
  vec2 plane = view.xy / view.z;
  float banks = texture(billows, vec3(plane.x * 0.50 + time * 0.0012, plane.y * 1.1, 0.27)).r * 0.7 + texture(billows, vec3(plane.x * 1.4 + time * 0.002, plane.y * 2.6, 0.71)).r * 0.3;
  float depth = smoothstep(0.50, 0.12, ray.y + (banks - 0.5) * 0.30);
  vec3 mist = mix(vec3(0.110, 0.052, 0.085), vec3(0.66, 0.31, 0.30), smoothstep(0.55, -0.95, disc.x + 0.25 * disc.y));
  color = mix(color, mist, depth * 0.92 * smoothstep(1.25, 0.9, r));
  return mix(sky, color, smoothstep(-0.10, 0.10, ray.y));
}

/**
 * Ghosts of the great star between the lenses: images of the lens's six-sided iris, all turned the same way,
 * on the line from the star through the middle of the picture, and a broken arc. Each is a faint pane of
 * rainbow with a brighter rim, where red, green and blue part. They slide along the line as the star moves in the
 * picture or the camera travels, and twinkle with it.
 */
vec3 lensGhosts(vec2 ndc) {
  vec3 s = starDirection * cameraBasis;
  float aspect = resolution.x / resolution.y;
  vec2 stretch = vec2(aspect, 1.0);
  vec2 star = (s.xy / s.z / viewScale - viewShift) * stretch;
  // They come with the star as it enters the picture. To the side it may be well out of it.
  float seen = smoothstep(1.35, 0.95, abs(star.y));
  if (seen <= 0.0) return vec3(0.0);
  vec2 p = ndc * stretch;
  float travel = viewOrigin.z / 6000.0;
  vec3 light = vec3(0.0);
  // Per ghost: place along the line, radius, strength, and how much it is only a rim.
  vec4 kinds[9] = vec4[9](
    vec4(-0.62, 0.018, 0.55, 0.0), vec4(-0.45, 0.048, 0.34, 0.45), vec4(-0.18, 0.026, 0.42, 0.2),
    vec4(0.10, 0.095, 0.20, 0.8), vec4(0.34, 0.022, 0.55, 0.0), vec4(0.46, 0.055, 0.36, 0.5),
    vec4(0.80, 0.150, 0.20, 0.85), vec4(1.25, 0.075, 0.30, 0.6), vec4(1.75, 0.300, 0.15, 0.9));
  for (int i = 0; i < 9; i++) {
    float place = kinds[i].x + travel * (0.25 + 0.12 * float(i));
    vec2 q = p + star * place;
    // A hexagon with soft corners, a little askew.
    q = mat2(0.966, 0.259, -0.259, 0.966) * q;
    vec2 a = abs(q);
    float hexagon = max(a.x * 0.866 + a.y * 0.5, a.y);
    float r = mix(hexagon, length(q), 0.22) / kinds[i].y;
    if (r > 1.2) continue;
    // The glass spreads the colours across the pane, one way for all, as well as at the rim.
    float across = dot(q, vec2(0.83, 0.56)) / kinds[i].y;
    vec3 rainbow = 0.5 + 0.5 * cos(6.2831853 * (vec3(0.02, 0.36, 0.70) + across * 0.42 + r * 0.25 + float(i) * 0.13));
    float soft = clamp(0.004 / kinds[i].y, 0.03, 0.2);
    for (int c = 0; c < 3; c++) {
      float own = r * (1.0 + 0.075 * float(c - 1));
      float pane = smoothstep(1.0 + soft, 1.0 - soft, own);
      float rim = smoothstep(0.72, 1.0, own);
      light[c] += pane * (mix(0.75, 0.42, kinds[i].w) * mix(0.02, 1.9, rainbow[c]) + 0.80 * rim * rim * mix(0.35, 1.6, rainbow[c])) * kinds[i].z;
    }
  }
  float twinkle = 0.84 + 0.16 * sin(time * 1.7);
  vec2 fromStar = p - star;
  float ring = (length(fromStar) - (0.95 + 0.35 * travel)) / 0.13;
  vec3 spectrum = clamp(1.0 - abs(ring * 1.6 + vec3(-0.75, 0.0, 0.75)), 0.0, 1.0);
  float arc = smoothstep(0.55, 1.0, cos(atan(fromStar.y, fromStar.x) + 0.45));
  return seen * (twinkle * light * vec3(1.0, 0.86, 0.80) + (spectrum * 0.8 + 0.2 * smoothstep(1.2, 0.0, abs(ring))) * arc * 0.24);
}

/** How far out in the cracked zone a point of the rift's plane is: 0 at the opening, 1 where the cracks end. */
float crackPlace(vec2 q) {
  float place = 9.0;
  // Uneven all round, so the zone has no neat outline.
  vec2 way = q / max(length(q), 1.0);
  float ragged = 0.55 + 0.9 * texture(billows, vec3(way * 0.42 + 0.5, 0.37)).r;
  if (crackTear > 0.0) {
    float away = length(vec2(q.x, max(abs(q.y) - tearLength, 0.0)));
    place = max(away - 30.0, 0.0) / (330.0 * crackTear * ragged);
  }
  if (crackPortal > 0.0) place = min(place, max(length(q / vec2(1.0, 1.3)) - 440.0, 0.0) / (640.0 * crackPortal * ragged));
  return place;
}

/** The panes are strewn over a grid of bearing and (logarithmic) distance, so many to a radian. */
const float PANES = 15.0 / 6.2831853;
/** Keeps the panes at the very middle from shrinking to nothing. */
const float PANE_CORE = 150.0;

/** The middle of a pane, on the rift's plane. */
vec2 paneMiddle(vec2 cell) {
  uvec3 key = uvec3(uint(int(mod(cell.x, 15.0))), uint(int(cell.y) + 50), 91u);
  vec2 at = (cell + 0.02 + 0.96 * vec3(hash(key) >> 8u).xy / 16777215.0) / PANES;
  float bearing = at.x - 3.14159265;
  return vec2(sin(bearing), cos(bearing)) * (exp(at.y) - PANE_CORE);
}

/**
 * Space broken like glass around the rift: panes with bright gaps between them, small near
 * the opening and larger further out. The gaps are widest at the opening, uneven, and close
 * up outward. light: what the gaps give; returns how far the pane here bends the view.
 */
vec2 crackedSpace(vec2 q, float pixel, out vec4 light) {
  light = vec4(0.0);
  float place = crackPlace(q);
  if (place > 1.6) return vec2(0.0);
  float r = length(q);
  vec2 cell = floor(vec2(atan(q.x, q.y) + 3.14159265, log(r + PANE_CORE)) * PANES);
  vec2 best;
  vec2 nearest = vec2(0.0);
  float shortest = 1e12;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = cell + vec2(x, y);
    vec2 to = paneMiddle(c) - q;
    if (dot(to, to) < shortest) { shortest = dot(to, to); nearest = to; best = c; }
  }
  // The straight line halfway to each neighbour is where the glass gave.
  float world = 1e6;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 to = paneMiddle(best + vec2(x, y)) - q;
    vec2 apart = to - nearest;
    if (dot(apart, apart) > 1.0) world = min(world, dot(0.5 * (nearest + to), normalize(apart)));
  }

  float near = clamp(1.0 - place, 0.0, 1.0);
  float uneven = texture(billows, vec3(q / 520.0, 0.61)).r * 0.6 + texture(billows, vec3(q / 170.0, 0.23)).r * 0.4;
  // Below nothing the gap is shut: that is how the cracks come to an end.
  float width = 15.0 * pow(near, 1.3) * (0.1 + 1.7 * uneven) - 1.4;
  if (width > 0.0) {
    float edge = max(pixel, 0.5);
    float line = smoothstep(width + edge, width - edge, world) * min(width / edge + 0.25, 1.0);
    vec3 fire = mix(vec3(1.5, 0.34, 0.05), vec3(2.8, 2.1, 1.3), smoothstep(2.0, 11.0, width));
    light = vec4(fire * line, line);
    light.rgb += RIFT_ORANGE * 0.55 * near * exp(-world / (width * 1.8 + 3.0)) * (1.0 - line);
  }

  // Each pane has slipped a little its own way, all of it at once.
  uvec3 key = uvec3(uint(int(mod(best.x, 15.0))), uint(int(best.y) + 50), 17u);
  vec3 slip = vec3(hash(key) >> 8u) / 16777215.0;
  float loose = smoothstep(1.05, 0.55, crackPlace(paneMiddle(best)));
  light.rgb += vec3(1.0, 0.55, 0.32) * 0.07 * slip.z * slip.z * loose * (1.0 - light.a);
  return (slip.xy - 0.5) * loose;
}

/** The light of the discharges at a point of the rift's plane: a thread too bright for any colour, in a glow that has one. */
vec3 discharge(vec2 q, float pixel) {
  float thread = 0.0;
  float glow = 0.0;
  float air = 0.0;
  float width = max(3.2, pixel * 0.55);
  for (int i = 1; i < boltPoints; i++) {
    vec3 a = bolts[i - 1];
    vec3 b = bolts[i];
    if (b.z < 0.0) continue;
    vec2 along = b.xy - a.xy;
    float s = clamp(dot(q - a.xy, along) / max(dot(along, along), 0.001), 0.0, 1.0);
    float d = length(q - a.xy - along * s);
    float bright = mix(abs(a.z), b.z, s);
    thread = max(thread, bright * exp(-d * d / (width * width)));
    glow = max(glow, bright * exp(-d / 15.0));
    air = max(air, bright * exp(-d / 70.0));
  }
  return vec3(1.0, 0.93, 0.86) * 4.5 * thread * min(3.2 / width + 0.35, 1.0) + vec3(1.0, 0.50, 0.20) * 1.1 * glow + vec3(1.0, 0.36, 0.12) * 0.22 * air;
}

void main() {
  vec2 ndc = gl_FragCoord.xy / resolution * 2.0 - 1.0;
  float shell;
  vec3 ray = viewRay(ndc, shell);
  vec4 front = texture(frontClouds, ndc * 0.5 + 0.5);
  vec3 toCenter = riftCenter - viewOrigin;
  float ahead = dot(toCenter, ray);
  float fromRift = length(ray * ahead - toCenter);

  // Where the view crosses the rift's plane, and what the broken panes there do to it.
  vec4 cracks = vec4(0.0);
  vec2 slip = vec2(0.0);
  if (crackTear > 0.0 && ahead > 0.0 && front.a > 0.004) {
    float reach = dot(toCenter, RIFT_FORWARD) / dot(ray, RIFT_FORWARD);
    vec3 on = ray * reach - toCenter;
    slip = crackedSpace(vec2(dot(on, RIFT_RIGHT), dot(on, RIFT_UP)), reach * 2.0 * viewScale.y / resolution.y, cracks) * 0.075;
    ray = normalize(ray + cameraBasis[0] * slip.x + cameraBasis[1] * slip.y);
  }
  vec4 back = texture(backClouds, clamp((ndc + slip / viewScale) * 0.5 + 0.5, 0.0, 1.0));

  vec3 riftColor = vec3(0.0);
  float riftCover = 0.0;
  vec2 inRift = gl_FragCoord.xy - riftWindow.xy;
  if (front.a > 0.004 && fromRift < riftReach && inRift == clamp(inRift, vec2(0.0), riftWindow.zw)) {
    for (int i = 0; i < 4; i++) {
      vec4 rift = texelFetch(riftLayer, ivec2(inRift) * 2 + ivec2(i & 1, i >> 1), 0);
      if (rift.a <= 0.0) continue;
      riftColor += rift.rgb * 0.25;
      riftCover += 0.25;
    }
  }

  // Most of the picture is cloud: the sky is only worked out where it shows.
  vec3 color = back.rgb;
  if (front.a * back.a * (1.0 - riftCover) > 0.004) color += back.a * addPlanet(skyColor(ray), ray);
  color = color * (1.0 - cracks.a) + cracks.rgb;
  color = front.rgb + front.a * (riftColor + (1.0 - riftCover) * color);
  // At rest the words lie over all the clouds; what is in front of them comes over them in flight.
  vec4 near = texture(nearClouds, ndc * 0.5 + 0.5);
  vec4 under = mix(near, vec4(0.0, 0.0, 0.0, 1.0), titleVeil);
  if (titleAhead > 0.0) color = under.rgb + under.a * color;
  float words = 0.0;
  if (titleAhead > 0.0) {
    vec4 title = texelFetch(titleLayer, ivec2(gl_FragCoord.xy), 0);
    color = title.rgb + (1.0 - title.a) * color;
    words = title.a * (1.0 - titleVeil);
  }
  if (titleAhead > 0.0) near = mix(vec4(0.0, 0.0, 0.0, 1.0), near, titleVeil);
  color = near.rgb + near.a * color;
  color += vec3(1.0, 0.62, 0.38) * (0.22 * shell + 0.75 * shell * shell);
  // Glare: the sun's, spilling over the clouds in front of it, and the rift's.
  float sun = max(dot(ray, sunDirection), 0.0);
  color += vec3(1.0, 0.42, 0.11) * (0.12 * pow(sun, 12.0) + 0.38 * pow(sun, 70.0)) * (1.0 - riftCover);
  if (riftLight > 0.0 && ahead > 0.0) {
    float miss = fromRift / 420.0;
    color += RIFT_ORANGE * riftLight * (0.34 * exp(-miss * miss * 0.30) + 0.22 * exp(-miss * miss) + 0.13 / (1.0 + miss * miss));
    float close = fromRift / 110.0;
    color += front.a * riftSeed * (vec3(1.0, 0.58, 0.28) * 0.60 * exp(-close * close) + RIFT_ORANGE * 0.34 * exp(-close * 0.55));
    if (boltPoints > 0 && fromRift < 1100.0) {
      float reach = dot(toCenter, RIFT_FORWARD) / dot(ray, RIFT_FORWARD);
      vec3 on = ray * reach - toCenter;
      color += front.a * near.a * discharge(vec2(dot(on, RIFT_RIGHT), dot(on, RIFT_UP)), reach * 2.0 * viewScale.y / resolution.y) * (1.0 - words);
    }
  }
  if (ghosts * starVisible > 0.0) color += lensGhosts(ndc) * ghosts * starVisible * 0.42 * (1.0 - words); // Under the words while they lie over the picture.
  // Bright colours round off toward 1 instead of clipping.
  color /= pow(1.0 + pow(max(color, 0.0), vec3(9.0)), vec3(1.0 / 9.0));
  color = mix(color, vec3(1.0), whiteout);
  // Less than one step of noise keeps the soft gradients free of bands.
  outputColor = vec4(pow(color, vec3(1.0 / 2.2)) + (grain() - 0.5) / 255.0, 1.0);
}
