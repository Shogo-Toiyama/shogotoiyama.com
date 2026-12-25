// Cloud pass: raymarches the clouds at a reduced resolution. Writes premultiplied
// cloud light with transmittance in alpha, and a representative depth for reprojection.

uniform vec2 resolution;
uniform vec2 jitter;
uniform int frame;
uniform vec3 viewOrigin;
uniform mat3 cameraBasis;
uniform vec2 viewScale;
uniform float stepSize;
uniform int maxSteps;
uniform int lightTaps;
uniform int skyTaps;
// The flight path sampled every CORRIDOR_STEP units of depth, for the line of light.
uniform vec3 corridor[CORRIDOR_POINTS];
uniform float cloudTop;

layout(location = 0) out vec4 cloudLight;
layout(location = 1) out vec4 cloudDepth;

const float NEAR = 0.25;
const float FAR = 360.0;
// Beyond this distance clouds are drawn with fewer taps and without the finest billows.
const float LOD_DISTANCE = 55.0;
const float SKY_DEPTH = 10000.0;

// The sun is a line of light that runs along the flight path, a little below it and ahead
// of each point. It is not physical: it lights the faces of the clouds on both sides that
// turn toward the route, like the painted reference, and it is there all along the flight.
const vec3 SUN_OFFSET = vec3(0.9, -1.0, 0.0);
const float SUN_LEAD = 12.0;
const vec3 SUN_COLOR = vec3(1.0, 0.50, 0.22) * 2.6;
const vec3 HAZE_COLOR = vec3(0.55, 0.30, 0.30);
// Blue is lost first inside the cloud, so light that travelled through it turns orange.
const vec3 EXTINCTION_TINT = vec3(0.62, 1.0, 1.55);

float henyeyGreenstein(float cosine, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.566 * pow(1.0 + g2 - 2.0 * g * cosine, 1.5));
}

// Warm mist that hangs in the gap and glows; it has no density, only light.
vec3 corridorAt(float z) {
  float f = clamp(z / CORRIDOR_STEP, 0.0, float(CORRIDOR_POINTS) - 1.001);
  int i = int(f);
  return mix(corridor[i], corridor[i + 1], fract(f));
}

float gapMist(vec3 p) {
  vec3 centre = corridorAt(p.z) + SUN_OFFSET;
  float across = (p.x - centre.x) / 3.2;
  float above = (p.y - centre.y + 0.5) / 2.4;
  float along = smoothstep(6.0, 15.0, p.z) * (1.0 - smoothstep(30.0, 48.0, p.z));
  return exp(-across * across - above * above) * along;
}

void main() {
  vec2 ndc = (gl_FragCoord.xy + jitter) / resolution * 2.0 - 1.0;
  vec3 ray = normalize(cameraBasis * vec3(ndc * viewScale, 1.0));

  // Interleaved gradient noise, advanced every frame so accumulation averages it out.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float offset = fract(noise + float(frame) * 0.61803399);

  vec3 light = vec3(0.0);
  float transmittance = 1.0;
  float depthSum = 0.0;
  float distance = NEAR + stepSize * offset;

  for (int i = 0; i < 512; i++) {
    if (i >= maxSteps || transmittance < 0.01 || distance > FAR) break;
    vec3 p = viewOrigin + ray * distance;
    // Above every cloud and still climbing: nothing more to hit.
    if (p.y > cloudTop && ray.y >= 0.0) break;
    vec3 q = p + flowWarp(p);
    float shape = cloudShape(q);
    // Steps grow with distance; far clouds need less detail.
    float step = stepSize * (1.0 + distance * 0.03);

    if (shape > BILLOW_REACH + 0.05) {
      // Empty space: jump toward the cloud forms, lighting the mist on the way.
      float jump = max((shape - BILLOW_REACH) * 0.8, step);
      vec3 middle = viewOrigin + ray * (distance + jump * 0.5);
      light += transmittance * vec3(0.30, 0.13, 0.07) * gapMist(middle) * jump * 0.11;
      distance += jump;
      continue;
    }

    bool far = distance > LOD_DISTANCE;
    float density = densityFromShape(q, shape, far ? 0.0 : detail);
    if (density > 0.01) {
      // The line of light starts behind the opening clouds, so the near sea stays in soft shade.
      float sunZ = max(p.z + SUN_LEAD, 24.0);
      vec3 sun = corridorAt(sunZ) + SUN_OFFSET;
      sun.z = sunZ;
      vec3 toSun = sun - p;
      float sunDistance = length(toSun);
      vec3 sunDirection = toSun / sunDistance;
      float falloff = 2.4 / (1.0 + sunDistance * sunDistance / 250.0);

      // Optical depth toward the sun; fewer, longer taps when moving or far away.
      int taps = far ? min(lightTaps, 2) : lightTaps;
      bool fine = taps >= 4;
      float spread = fine ? 2.3 : 4.0;
      float tapWeight = fine ? 0.8 : 1.5;
      float tapDistance = fine ? 0.2 : 0.3;
      float opticalDepth = 0.0;
      for (int k = 0; k < 4; k++) {
        if (k >= taps) break;
        opticalDepth += tapDensity(q + sunDirection * tapDistance) * tapDistance * tapWeight;
        tapDistance *= spread;
      }

      // Multiple scattering: softer octaves that reach deeper into the cloud.
      float cosine = dot(ray, sunDirection);
      float phase = mix(henyeyGreenstein(cosine, 0.6), henyeyGreenstein(cosine, -0.1), 0.45) * 12.566;
      vec3 direct = vec3(0.0);
      float weight = 1.0;
      float reach = 1.0;
      float anisotropy = 1.0;
      for (int k = 0; k < 3; k++) {
        direct += weight * mix(1.0, phase, anisotropy) * exp(-opticalDepth * reach * EXTINCTION_TINT);
        weight *= 0.45;
        reach *= 0.30;
        anisotropy *= 0.4;
      }
      direct *= mix(0.55, 1.0, 1.0 - exp(-density * 0.9));

      // Sky light from above: creases between billows and undersides fall into shade.
      float above = tapDensity(q + vec3(0.0, 0.45, 0.0));
      if (skyTaps > 1 && !far) above += tapDensity(q + vec3(0.0, 1.2, 0.0)) * 0.6;
      else above *= 1.5;
      float skyOcclusion = exp(-above * 0.35);
      float height = smoothstep(-5.0, 8.0, p.y);
      vec3 ambient = mix(vec3(0.13, 0.075, 0.16), vec3(0.25, 0.15, 0.26), height) * mix(0.5, 1.0, skyOcclusion);
      ambient += vec3(0.09, 0.035, 0.03) * (1.0 - height);

      vec3 luminance = SUN_COLOR * falloff * direct + ambient;
      // Aerial perspective: distant clouds sink into a warm haze but stay visible.
      float haze = 1.0 - exp(-max(distance - 15.0, 0.0) * 0.007);
      luminance = mix(luminance, HAZE_COLOR, 0.8 * haze);

      // Only the last stretch before FAR thins out, so the march ends without an edge.
      float ending = smoothstep(FAR * 0.8, FAR, distance);
      float stepTransmittance = exp(-density * step * (1.0 - ending));
      float absorbed = transmittance * (1.0 - stepTransmittance);
      light += luminance * absorbed;
      depthSum += distance * absorbed;
      transmittance *= stepTransmittance;
    }
    distance += step;
  }

  float coverage = 1.0 - transmittance;
  float depth = coverage > 0.02 ? depthSum / coverage : SKY_DEPTH;
  cloudLight = vec4(light, transmittance);
  cloudDepth = vec4(depth, 0.0, 0.0, 1.0);
}
