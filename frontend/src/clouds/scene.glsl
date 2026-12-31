// What the two passes share: the camera, the lights, and the shock waves that bend the view.

uniform vec2 resolution;
uniform vec3 viewOrigin;
uniform mat3 cameraBasis;
uniform vec2 viewScale;
/** How far the picture is moved over the view, in halves of its size: up, for the way in from the stars. */
uniform vec2 viewShift;
uniform vec3 sunDirection;
uniform highp sampler3D billows;
uniform float time;
uniform float frame;
/**
 * The rift (see rift.ts), at twice the picture's resolution: its colour, and in alpha its distance
 * from the camera, 0 where empty. It covers only a part of the picture: left, bottom, width and height,
 * in the picture's pixels, and the same as shares of the picture.
 */
uniform highp sampler2D riftLayer;
uniform vec4 riftWindow;
uniform vec4 riftShare;
uniform vec3 riftCenter;
/** How far ahead of the camera the plane of the opening words is, straight ahead; 0 once they are passed. */
uniform float titleAhead;
/** How far the clouds in front of the words cover them: 0 until the visitor sets off, then 1. */
uniform float titleVeil;
/** How much light the rift gives, 0 while it is closed. */
uniform float riftLight;
/** The shock wave of each strike: how far it has run from the rift, and how far it pushes. */
uniform vec3 waveRadius;
uniform vec3 wavePush;

/** The haze low over the clouds: around the sun, and away from it. */
const vec3 HAZE_GOLD = vec3(1.05, 0.48, 0.15);
const vec3 HAZE_ROSE = vec3(0.72, 0.31, 0.30);
const vec3 RIFT_ORANGE = vec3(1.0, 0.31, 0.06);

/** How far a direction points toward the sun, 0 to 1, by compass bearing more than height. */
float towardSun(vec3 ray) {
  return pow(max(dot(normalize(ray * vec3(1.0, 0.6, 1.0)), normalize(sunDirection * vec3(1.0, 0.6, 1.0))), 0.0), 7.0);
}

vec3 hazeColor(vec3 ray) {
  return mix(HAZE_ROSE, HAZE_GOLD, towardSun(ray));
}


/** Interleaved gradient noise, moving each frame: hides steps and bands. */
float grain() {
  return fract(52.9829189 * fract(dot(gl_FragCoord.xy + frame * 5.588238, vec2(0.06711056, 0.00583715))));
}

/** The view ray through a point of the picture, bent by the shock waves; shell: how strong they are there. */
vec3 viewRay(vec2 ndc, out float shell) {
  vec3 ray = normalize(cameraBasis * vec3((ndc + viewShift) * viewScale, 1.0));
  // The front of each shock wave bends the view: a thin shell seen edge on, hard at its
  // leading edge, torn rather than round, with a weaker second front close behind.
  shell = 0.0;
  vec3 toCenter = riftCenter - viewOrigin;
  float ahead = dot(toCenter, ray);
  if (wavePush.x > 0.0 && ahead > 0.0) {
    vec3 across = ray * ahead - toCenter;
    float miss = length(across);
    vec3 aside = across / max(miss, 1.0);
    float torn = texture(billows, aside * 0.7 + 0.3).r * 0.65 + texture(billows, aside * 2.9).r * 0.35;
    float reach = miss * (1.0 + 0.22 * (torn - 0.45));
    vec3 width = 26.0 + waveRadius * 0.035;
    vec3 front = (reach - waveRadius) / width;
    vec3 echo = (reach - waveRadius * 0.80) / width;
    vec3 strength = wavePush / (1.0 + waveRadius / 6000.0) / 420.0 * (0.45 + 1.1 * torn);
    shell = dot(exp(-front * front * mix(vec3(0.35), vec3(5.0), step(0.0, front))) + 0.35 * exp(-echo * echo), strength);
    ray = normalize(ray - aside * shell * 0.20);
  }
  return ray;
}
