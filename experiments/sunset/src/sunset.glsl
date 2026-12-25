precision highp float;
precision highp sampler3D;

uniform vec2 resolution;
uniform sampler3D noiseVolume;
uniform sampler3D billowVolume;
uniform int sampleCount;

out vec4 fragmentColor;

// The sun sits low in the gap between the two cloud towers, close enough that its light
// fans out sideways and catches the inner faces of both towers.
const vec3 SUN_POSITION = vec3(0.4, -1.2, 26.0);
const vec3 LIGHT_DIRECTION = normalize(SUN_POSITION);
const vec3 PLANET_DIRECTION = normalize(vec3(0.34, 0.35, 1.0));
const float NEAR = 1.6;
const float FAR = 36.0;
const float DENSITY = 5.0;

float noiseAt(vec3 p) {
  return texture(noiseVolume, p / 32.0).r;
}

float cloudNoise(vec3 p) {
  return 0.55 * noiseAt(p)
    + 0.28 * noiseAt(p * 2.07 + 11.3)
    + 0.12 * noiseAt(p * 4.17 + 2.1)
    + 0.05 * noiseAt(p * 8.33 + 19.2);
}

// One cellular cell per world unit at frequency 1.
float billowAt(vec3 p) {
  return texture(billowVolume, p / 8.0).r;
}

float smoothUnion(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Stacked puffs, each xyz = centre and w = radius, generated tier by tier: two towers
// that climb out of the frame at the sides, with ledges reaching toward the central gap.
const int LOBE_COUNT = 67;
const vec4 LOBES[LOBE_COUNT] = vec4[](
  vec4(-19.24, -2.49, 16.14, 3.17),
  vec4(-15.22, -2.79, 17.01, 3.05),
  vec4(-11.30, -2.72, 16.18, 2.41),
  vec4(-7.15, -2.59, 16.45, 2.40),
  vec4(-3.19, -2.21, 16.79, 2.23),
  vec4(-18.32, 0.85, 17.08, 3.28),
  vec4(-14.10, 0.58, 18.13, 2.35),
  vec4(-9.61, 0.90, 17.24, 2.06),
  vec4(-7.11, 0.58, 16.91, 1.92),
  vec4(-8.03, 1.13, 15.67, 1.43),
  vec4(-7.55, 1.38, 15.90, 1.19),
  vec4(-5.60, 1.31, 16.25, 0.98),
  vec4(-3.88, 1.53, 14.74, 0.94),
  vec4(-16.82, 3.56, 17.98, 2.67),
  vec4(-13.55, 4.09, 18.15, 2.13),
  vec4(-10.46, 4.17, 18.19, 2.29),
  vec4(-7.03, 4.31, 18.89, 1.81),
  vec4(-15.89, 6.69, 18.40, 2.52),
  vec4(-11.65, 7.39, 17.57, 2.17),
  vec4(-7.88, 6.91, 17.92, 1.60),
  vec4(-17.27, 9.69, 19.04, 2.32),
  vec4(-13.18, 10.07, 19.24, 1.89),
  vec4(-9.04, 10.26, 19.27, 1.47),
  vec4(-17.75, 13.04, 18.83, 2.95),
  vec4(-13.73, 13.68, 18.30, 2.17),
  vec4(-10.19, 13.26, 18.97, 1.63),
  vec4(-10.09, 4.80, 16.34, 1.30),
  vec4(-7.97, 5.26, 16.88, 1.01),
  vec4(-7.25, 5.19, 15.61, 0.83),
  vec4(-10.89, 9.15, 17.60, 1.29),
  vec4(-9.29, 8.91, 17.27, 0.94),
  vec4(-7.67, 8.98, 16.32, 0.68),
  vec4(18.69, -2.75, 16.30, 2.99),
  vec4(15.28, -2.64, 17.75, 2.56),
  vec4(11.50, -2.37, 16.69, 2.65),
  vec4(7.86, -1.91, 17.99, 2.22),
  vec4(4.49, -2.39, 16.20, 2.01),
  vec4(17.84, 1.03, 16.82, 2.62),
  vec4(14.48, 0.93, 16.79, 2.12),
  vec4(10.00, 1.03, 18.46, 2.12),
  vec4(6.64, 0.92, 17.23, 1.94),
  vec4(17.19, 3.82, 18.56, 2.23),
  vec4(13.81, 4.12, 18.97, 2.06),
  vec4(11.21, 4.23, 18.48, 2.04),
  vec4(8.01, 3.92, 17.06, 1.47),
  vec4(16.35, 6.43, 18.89, 1.89),
  vec4(12.96, 7.05, 19.48, 1.98),
  vec4(9.41, 6.64, 17.95, 1.56),
  vec4(9.88, 2.05, 16.80, 1.17),
  vec4(8.49, 2.12, 16.60, 1.22),
  vec4(7.06, 2.25, 16.56, 0.87),
  vec4(6.79, 2.00, 16.58, 0.88),
  vec4(11.12, 5.19, 16.29, 1.03),
  vec4(9.93, 5.15, 15.84, 0.86),
  vec4(8.36, 5.26, 17.11, 0.63),
  vec4(-5.80, -3.31, 24.31, 1.60),
  vec4(-3.97, -3.78, 23.03, 1.59),
  vec4(-1.91, -3.50, 24.87, 1.74),
  vec4(0.22, -3.30, 23.42, 1.42),
  vec4(1.88, -3.63, 24.17, 1.26),
  vec4(3.95, -3.68, 24.82, 1.17),
  vec4(5.97, -3.39, 24.81, 1.10),
  vec4(-9.00, -6.40, 8.50, 3.00),
  vec4(-5.00, -7.00, 7.50, 2.40),
  vec4(9.50, -6.20, 9.00, 3.00),
  vec4(5.50, -7.00, 8.00, 2.30),
  vec4(0.50, -7.60, 7.50, 2.20)
);

// Approximate signed distance to the large cloud forms (negative inside).
float cloudShape(vec3 p) {
  float d = p.y + 4.2 - 1.2 * (noiseAt(p * 0.30) - 0.5);
  for (int i = 0; i < LOBE_COUNT; i++) {
    vec4 lobe = LOBES[i];
    d = smoothUnion(d, length(p - lobe.xyz) - lobe.w, 1.1);
  }
  return d;
}

// How far billow erosion can push the surface outward. Space farther than this
// from the large forms is empty, so the march can skip it.
const float BILLOW_REACH = 0.35;

float cloudDensity(vec3 p, float shape) {
  if (shape > BILLOW_REACH) return 0.0;
  // Three octaves of rounded billows: big lobes, then smaller ones on top of them.
  float billows = 0.56 * billowAt(p * 0.50)
    + 0.28 * billowAt(p * 1.55 + vec3(3.1, 1.7, 5.3))
    + 0.16 * billowAt(p * 3.80 + vec3(7.3, 2.9, 0.6));
  // Erode less deep inside the forms so billows never punch holes through a tower.
  float erosion = (1.0 - billows) * 1.45 * clamp(1.0 + shape * 0.45, 0.25, 1.0);
  float surface = shape - BILLOW_REACH + erosion;
  return smoothstep(0.0, 0.14, -surface) * DENSITY;
}

float cloudDensity(vec3 p) {
  return cloudDensity(p, cloudShape(p));
}

vec3 starLayer(vec2 grid, float occupancy, float size, float intensity) {
  vec2 cell = floor(grid);
  vec2 random = vec2(
    fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453),
    fract(sin(dot(cell, vec2(269.5, 183.3))) * 43758.5453)
  );
  vec2 offset = abs(fract(grid) - mix(vec2(0.23), vec2(0.77), random));
  float strength = pow(random.y, 2.5);
  float radius = size * mix(0.58, 1.35, strength);
  float distance = length(offset) / radius;
  float core = exp(-distance * distance * 2.8);
  float flare = exp(-min(offset.x, offset.y) / (radius * 0.22))
    * exp(-max(offset.x, offset.y) / (radius * 2.8)) * strength * 0.21;
  vec3 tint = mix(vec3(0.56, 0.70, 1.0), vec3(1.0, 0.79, 0.62), random.y);
  return tint * (core + flare) * intensity * mix(0.23, 1.0, strength)
    * step(1.0 - occupancy, random.x);
}

vec3 skyColor(vec3 ray) {
  float elevation = smoothstep(-0.28, 0.58, ray.y);
  vec3 sky = mix(vec3(0.065, 0.031, 0.074), vec3(0.004, 0.005, 0.019), elevation);
  vec2 skyPlane = ray.xy / ray.z;

  // A broken diagonal band of stars and dust gives the sky a sense of depth.
  float galacticLatitude = dot(skyPlane, vec2(-0.64, 0.77)) - 0.28;
  float dust = cloudNoise(vec3(skyPlane * 9.0, 12.0));
  float bandDistance = (galacticLatitude + (dust - 0.5) * 0.17) * 7.0;
  float band = exp(-bandDistance * bandDistance);
  float clouds = smoothstep(0.30, 0.76, dust) * band;
  sky += mix(vec3(0.045, 0.035, 0.095), vec3(0.24, 0.105, 0.11), dust) * clouds;
  sky += starLayer(skyPlane * 129.0, 0.21 + band * 0.20, 0.13, 0.45);
  sky += starLayer(skyPlane * 64.0 + 7.1, 0.085, 0.094, 0.90);
  sky += starLayer(skyPlane * 18.0 + 27.2, 0.040, 0.051, 2.2);
  return sky;
}

vec3 addPlanet(vec3 sky, vec3 ray) {
  float radius = 0.174;
  float projection = dot(ray, PLANET_DIRECTION);
  float radialDistance = length(ray * projection - PLANET_DIRECTION);
  float disk = 1.0 - smoothstep(radius - 0.0012, radius + 0.0012, radialDistance);
  float outside = max(0.0, radialDistance - radius);
  float illuminatedSide = smoothstep(-0.06, 0.22, PLANET_DIRECTION.x - ray.x + (PLANET_DIRECTION.y - ray.y) * 0.9);
  vec3 atmosphere = mix(vec3(0.11, 0.12, 0.23), vec3(0.63, 0.34, 0.19), illuminatedSide);
  sky += atmosphere * (exp(-outside * 155.0) + 0.16 * exp(-outside * 27.0)) * (1.0 - disk);
  if (disk <= 0.0) return sky;

  float depth = sqrt(max(0.0, radius * radius - radialDistance * radialDistance));
  vec3 normal = normalize(ray * (projection - depth) - PLANET_DIRECTION);
  float light = smoothstep(-0.50, 0.86, dot(normal, normalize(vec3(-0.73, -0.48, -0.49))));
  float currents = cloudNoise(normal * 3.15 + 18.0);
  float terrain = cloudNoise(normal * 5.5 + vec3(currents * 2.6, 8.5, 14.0));
  float continents = smoothstep(0.43, 0.56, terrain);
  vec3 ocean = mix(vec3(0.065, 0.12, 0.25), vec3(0.34, 0.52, 0.59), light);
  vec3 land = mix(vec3(0.22, 0.19, 0.27), vec3(0.93, 0.57, 0.37), light);
  vec3 surface = mix(ocean, land, continents);
  vec3 cloudPosition = normal * vec3(7.8, 12.4, 8.6);
  float cloudBands = cloudNoise(cloudPosition + vec3(currents * 4.2, -currents * 1.6, 6.2));
  vec3 upperClouds = mix(vec3(0.36, 0.43, 0.63), vec3(1.47, 0.97, 0.70), light);
  vec3 planet = mix(surface, upperClouds, smoothstep(0.44, 0.73, cloudBands) * 0.79);
  planet += atmosphere * pow(clamp(1.0 - depth / radius, 0.0, 1.0), 3.0);
  return mix(sky, planet, disk);
}

float henyeyGreenstein(float cosine, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.566 * pow(1.0 + g2 - 2.0 * g * cosine, 1.5));
}

vec3 sunGlow(vec3 ray) {
  float c = max(dot(ray, LIGHT_DIRECTION), 0.0);
  return vec3(1.0, 0.46, 0.20) * (0.18 * pow(c, 5.0) + 0.8 * pow(c, 60.0) + 2.0 * pow(c, 900.0));
}

vec3 marchClouds(vec3 sky, vec3 ray) {
  float transmittance = 1.0;
  vec3 scattered = vec3(0.0);
  uvec2 pixel = uvec2(gl_FragCoord.xy);
  uint seed = pixel.x * 147103961u + pixel.y * 1667832073u;
  seed = (seed ^ (seed >> 16u)) * 2146121005u;
  float jitter = float((seed ^ (seed >> 15u)) & 65535u) / 65536.0;

  const float STEP = 0.11;
  vec3 sunColor = vec3(1.0, 0.50, 0.22) * 2.6;
  // Blue is scattered out first, so light that travelled through cloud turns orange.
  vec3 extinctionTint = vec3(0.62, 1.0, 1.55);

  float distance = NEAR + STEP * jitter;
  for (int i = 0; i < 400; i++) {
    if (i >= sampleCount || transmittance < 0.01 || distance > FAR) break;
    vec3 p = ray * distance;
    float shape = cloudShape(p);
    if (shape > BILLOW_REACH + 0.05) {
      // Empty space: jump toward the cloud forms.
      distance += max(shape - BILLOW_REACH, STEP) + STEP * jitter * 0.5;
      continue;
    }
    float density = cloudDensity(p, shape);
    if (density > 0.01) {
      vec3 toSun = SUN_POSITION - p;
      float sunDistance = length(toSun);
      vec3 lightDirection = toSun / sunDistance;
      // Strong forward scattering makes the edges facing the sun glow.
      float cosine = dot(ray, lightDirection);
      float phase = mix(henyeyGreenstein(cosine, 0.6), henyeyGreenstein(cosine, -0.1), 0.45) * 12.566;
      float falloff = 220.0 / (60.0 + sunDistance * sunDistance);
      float opticalDepth = cloudDensity(p + lightDirection * 0.18) * 0.18
        + cloudDensity(p + lightDirection * 0.55) * 0.40
        + cloudDensity(p + lightDirection * 1.30) * 0.85
        + cloudDensity(p + lightDirection * 2.80) * 1.40;

      // Multiple scattering: weaker, softer octaves that reach deeper into the cloud.
      vec3 direct = vec3(0.0);
      float weight = 1.0;
      float reach = 1.0;
      float anisotropy = 1.0;
      for (int k = 0; k < 3; k++) {
        float octavePhase = mix(1.0, phase, anisotropy);
        direct += weight * octavePhase * exp(-opticalDepth * reach * extinctionTint);
        weight *= 0.45;
        reach *= 0.30;
        anisotropy *= 0.4;
      }
      float powder = 1.0 - exp(-density * 0.9);
      direct *= mix(0.55, 1.0, powder);

      // Sky light from above: undersides and creases between billows fall into shade.
      float above = cloudDensity(p + vec3(0.0, 0.45, 0.0)) + cloudDensity(p + vec3(0.0, 1.2, 0.0)) * 0.6;
      float skyOcclusion = exp(-above * 0.35);
      float height = smoothstep(-5.0, 8.0, p.y);
      vec3 ambient = mix(vec3(0.13, 0.075, 0.16), vec3(0.25, 0.15, 0.26), height) * mix(0.5, 1.0, skyOcclusion);
      // Warm bounce from the glowing sea of cloud below.
      ambient += vec3(0.09, 0.035, 0.03) * (1.0 - height);

      vec3 luminance = sunColor * falloff * direct + ambient;
      float distanceFade = smoothstep(14.0, FAR, distance);
      luminance = mix(luminance, vec3(0.55, 0.30, 0.30), 0.45 * distanceFade);

      float stepTransmittance = exp(-density * STEP);
      scattered += transmittance * luminance * (1.0 - stepTransmittance);
      transmittance *= stepTransmittance;
    }
    distance += STEP;
  }

  return scattered + transmittance * sky;
}

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - resolution) / resolution.y;
  // Keep the planet and cloud gap in view on tall screens.
  float aspect = resolution.x / resolution.y;
  float wide = smoothstep(0.6, 1.5, aspect);
  vec3 ray = normalize(vec3(uv.x + (1.0 - wide) * 0.09, uv.y + 0.13, mix(0.94, 1.45, wide)));
  vec3 sky = addPlanet(skyColor(ray), ray) + sunGlow(ray);
  vec3 color = marchClouds(sky, ray);
  color = acesFilm(color * 0.9);
  color = pow(color, vec3(1.0 / 2.2));
  fragmentColor = vec4(color, 1.0);
}
