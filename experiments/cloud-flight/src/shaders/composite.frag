// Composite pass at output resolution: draws the sky, the planet and the far sea for
// every pixel, then lays the accumulated clouds over them. Output is linear HDR.

uniform sampler3D noiseVolume;
uniform sampler2D clouds;
uniform vec2 resolution;
uniform vec3 viewOrigin;
uniform mat3 cameraBasis;
uniform vec2 viewScale;
uniform vec3 planetCenter;
uniform float planetRadius;

out vec4 sceneColor;

const vec3 SUN_DIRECTION = normalize(vec3(0.015, -0.046, 1.0));
const vec3 PLANET_LIGHT = normalize(vec3(-0.73, -0.48, -0.49));
const float SEA_LEVEL = -4.2;

float noiseAt(vec3 p) {
  return texture(noiseVolume, p / 32.0).r;
}

float cloudNoise(vec3 p) {
  return 0.55 * noiseAt(p)
    + 0.28 * noiseAt(p * 2.07 + 11.3)
    + 0.12 * noiseAt(p * 4.17 + 2.1)
    + 0.05 * noiseAt(p * 8.33 + 19.2);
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
  // Stars live on a plane in front of the start view; rays never turn away from it.
  vec2 skyPlane = ray.xy / max(ray.z, 0.05);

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

  // Warm band along the horizon and the glow of the low sun behind the gap.
  sky += vec3(0.22, 0.09, 0.07) * exp(-abs(ray.y + 0.03) * 9.0);
  float c = max(dot(ray, SUN_DIRECTION), 0.0);
  sky += vec3(1.0, 0.46, 0.20) * (0.18 * pow(c, 5.0) + 0.8 * pow(c, 60.0) + 2.0 * pow(c, 900.0));
  return sky;
}

vec3 addPlanet(vec3 sky, vec3 origin, vec3 ray, float pixelAngle) {
  vec3 toCenter = planetCenter - origin;
  float along = dot(toCenter, ray);
  if (along <= 0.0) return sky;
  float closest = sqrt(max(dot(toCenter, toCenter) - along * along, 0.0));
  float edge = pixelAngle * along;
  float disk = 1.0 - smoothstep(planetRadius - edge, planetRadius + edge, closest);

  vec3 side = origin + ray * along - planetCenter;
  float illuminatedSide = smoothstep(-0.3, 0.6, dot(normalize(side), PLANET_LIGHT));
  vec3 atmosphere = mix(vec3(0.11, 0.12, 0.23), vec3(0.63, 0.34, 0.19), illuminatedSide);
  float outside = max(0.0, closest - planetRadius) / planetRadius;
  sky += atmosphere * (exp(-outside * 27.0) + 0.16 * exp(-outside * 4.7)) * (1.0 - disk);
  if (disk <= 0.0) return sky;

  float depth = sqrt(max(planetRadius * planetRadius - closest * closest, 0.0));
  vec3 normal = normalize(origin + ray * (along - depth) - planetCenter);
  float light = smoothstep(-0.50, 0.86, dot(normal, PLANET_LIGHT));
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
  planet += atmosphere * pow(clamp(1.0 - depth / planetRadius, 0.0, 1.0), 3.0);
  return mix(sky, planet, disk);
}

// Beyond the reach of the cloud march, the sea of cloud is a flat, hazy plane.
vec3 addFarSea(vec3 sky, vec3 origin, vec3 ray) {
  if (ray.y >= 0.0) return sky;
  float distance = (SEA_LEVEL + 0.4 - origin.y) / ray.y;
  if (distance <= 0.0) return sky;
  vec3 hit = origin + ray * distance;
  // Mottled billow tops, larger with distance so they do not alias at the horizon.
  float scale = 0.09 / (1.0 + distance * 0.004);
  float tops = cloudNoise(vec3(hit.xz * scale, 3.7));
  float sunward = pow(max(dot(normalize(vec3(ray.x, 0.0, ray.z)), normalize(vec3(SUN_DIRECTION.x, 0.0, SUN_DIRECTION.z))), 0.0), 6.0);
  vec3 sea = mix(vec3(0.20, 0.11, 0.16), vec3(0.62, 0.36, 0.34), smoothstep(0.3, 0.7, tops));
  sea += vec3(0.45, 0.20, 0.09) * sunward * smoothstep(0.35, 0.65, tops);
  float haze = 1.0 - exp(-distance * 0.006);
  sea = mix(sea, vec3(0.50, 0.27, 0.25) + vec3(0.3, 0.12, 0.05) * sunward, haze);
  float horizon = smoothstep(0.0, -0.035, ray.y);
  return mix(sky, sea, horizon);
}

void main() {
  vec2 uv = gl_FragCoord.xy / resolution;
  vec3 ray = normalize(cameraBasis * vec3((uv * 2.0 - 1.0) * viewScale, 1.0));
  float pixelAngle = 2.0 * viewScale.y / resolution.y;

  vec3 sky = skyColor(ray);
  sky = addPlanet(sky, viewOrigin, ray, pixelAngle);
  sky = addFarSea(sky, viewOrigin, ray);
  vec4 cloud = texture(clouds, uv);
  sceneColor = vec4(cloud.rgb + cloud.a * sky, 1.0);
}
