// Layout greybox: the cloud world as smooth, single-coloured solids, with simple light
// that only serves to read the forms, distance fog for depth, the sky, sun and planet as
// flat shapes, and optionally the route drawn as a line.

uniform vec2 resolution;
uniform vec3 viewOrigin;
uniform mat3 cameraBasis;
uniform vec2 viewScale;
uniform vec3 planetCenter;
uniform float planetRadius;
uniform vec3 sunDirection;
uniform vec3 routePoints[ROUTE_POINTS];
uniform float showRoute;
/** Index of the mass the layout editor has selected, or -1. */
uniform float selectedMass;

out vec4 outputColor;

const float FAR = 16000.0;
const vec3 CLOUD = vec3(0.90, 0.86, 0.84);
const vec3 HORIZON = vec3(0.86, 0.80, 0.78);
const vec3 ZENITH = vec3(0.52, 0.58, 0.72);
const vec3 FORM_LIGHT = normalize(vec3(0.35, 0.8, -0.5));

// Below the horizon, where there is no cloud: a darker haze, so gaps between masses show.
const vec3 BELOW = vec3(0.55, 0.53, 0.62);

vec3 skyColor(vec3 ray) {
  vec3 sky = mix(HORIZON, ZENITH, smoothstep(-0.05, 0.6, ray.y));
  sky = mix(sky, BELOW, smoothstep(0.0, -0.25, ray.y));
  float sun = max(dot(ray, sunDirection), 0.0);
  sky += vec3(1.0, 0.75, 0.5) * (0.25 * pow(sun, 8.0) + 0.6 * smoothstep(0.9993, 0.9996, sun));
  return sky;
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
  vec3 planet = vec3(0.80, 0.78, 0.86) * light;
  float limb = 1.0 - smoothstep(0.0, planetRadius * 0.02, planetRadius - closest);
  return mix(planet, sky, limb * 0.6);
}

#ifdef COARSE_ONLY
// Layout editor: the shape is the coarse field alone, one texture read a step.
float viewShape(vec3 p) {
  float box = coarseBox(p);
  return box > 0.0 ? box : coarseDistance(p);
}
#define marchShape(p, near) viewShape(p)
#define surfaceShape viewShape
#else
#define surfaceShape worldShape
#endif

vec3 normalAt(vec3 p, float t) {
  float e = 0.4 + t * 0.002;
  vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * surfaceShape(p + k.xyy * e) + k.yyx * surfaceShape(p + k.yyx * e)
    + k.yxy * surfaceShape(p + k.yxy * e) + k.xxx * surfaceShape(p + k.xxx * e)
  );
}

// Closest approach of the view ray to the route, if it lies in front of the scene.
float routeLine(vec3 ray, float sceneDepth, float pixelAngle) {
  float best = 1e9;
  for (int i = 0; i < ROUTE_POINTS - 1; i++) {
    vec3 a = routePoints[i] - viewOrigin;
    vec3 b = routePoints[i + 1] - viewOrigin;
    vec3 ab = b - a;
    // Closest points between the ray (origin, ray) and the segment a + s * ab.
    float aa = dot(ab, ab);
    float ar = dot(ab, ray);
    float denom = aa - ar * ar;
    float s = denom > 1e-6 ? clamp((dot(a, ray) * ar - dot(a, ab)) / denom, 0.0, 1.0) : 0.0;
    vec3 point = a + ab * s;
    float t = dot(point, ray);
    if (t <= 1.0 || t > sceneDepth) continue;
    float angle = length(point - ray * t) / t;
    best = min(best, angle / pixelAngle);
  }
  return 1.0 - smoothstep(1.0, 2.0, best);
}

void main() {
  vec2 ndc = gl_FragCoord.xy / resolution * 2.0 - 1.0;
  vec3 ray = normalize(cameraBasis * vec3(ndc * viewScale, 1.0));

  // Inside a cloud: walk out along the ray, counting how much cloud it crosses. The final
  // clouds are translucent, so this shows as white mist rather than a solid wall.
  float t = 1.0;
  float inside = 0.0;
  for (int i = 0; i < 48; i++) {
    float d = surfaceShape(viewOrigin + ray * t);
    if (d >= 0.0 || inside > 600.0) break;
    float step = max(-d, 3.0);
    t += step;
    inside += step;
  }

  bool hit = false;
  for (int i = 0; i < 260; i++) {
    vec3 p = viewOrigin + ray * t;
    // Above or below every cloud and moving away: nothing more to hit.
    if ((p.y > cloudTop() && ray.y >= 0.0) || (p.y < DEEP - 200.0 && ray.y <= 0.0)) break;
    // Exact once within a few hit distances of a surface.
    float d = marchShape(p, 0.004 * t + 4.0);
    if (d < 0.0015 * t) {
      hit = true;
      break;
    }
    t += d * 0.8;
    if (t > FAR) break;
  }

  vec3 sky = addPlanet(skyColor(ray), ray);
  vec3 color = sky;
  if (hit) {
    vec3 p = viewOrigin + ray * t;
    vec3 n = normalAt(p, t);
    // Light that reads the form: from above and a little behind the camera.
    float form = 0.3 + 0.7 * max(dot(n, FORM_LIGHT), 0.0);
    // Cheap occlusion: how much cloud sits just outside the surface.
    // Read from the coarse field: occlusion is soft, so it needs no exact shape.
    float occlusion = clamp(coarseDistance(p + n * 30.0) / 30.0, 0.0, 1.0) * 0.5
      + clamp(coarseDistance(p + n * 80.0) / 80.0, 0.0, 1.0) * 0.5;
    color = CLOUD * form * mix(0.55, 1.0, occlusion);
    // Distance fog toward the horizon colour gives the layers depth.
    color = mix(color, HORIZON, 1.0 - exp(-t / 3800.0));

    // The selected mass glows orange, brightest along its outline, even when far away.
    if (selectedMass >= 0.0 && abs(cloudMassAt(p) - selectedMass) < 0.5) {
      float rim = pow(1.0 - abs(dot(n, ray)), 2.0);
      color = mix(color, vec3(1.0, 0.55, 0.22), 0.4 + 0.55 * rim);
    }
  }

  if (showRoute > 0.5) {
    float pixelAngle = 2.0 * viewScale.y / resolution.y;
    color = mix(color, vec3(0.95, 0.25, 0.2), routeLine(ray, hit ? t : FAR, pixelAngle));
  }

  color = mix(color, CLOUD * 1.04, 1.0 - exp(-inside / 140.0));

  outputColor = vec4(pow(color, vec3(1.0 / 2.2)), 1.0);

#ifdef MASS_ID
  // Which mass this pixel shows, as index + 1 over red and green (0: none). Inside a cloud,
  // the cloud the camera is in.
  float mass = inside > 0.0 ? cloudMassAt(viewOrigin) : hit ? cloudMassAt(viewOrigin + ray * t) : -1.0;
  float id = mass + 1.0;
  outputColor = vec4(mod(id, 256.0) / 255.0, floor(id / 256.0) / 255.0, 0.0, 1.0);
#endif
}
