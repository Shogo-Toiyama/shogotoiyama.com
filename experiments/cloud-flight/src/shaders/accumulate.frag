// Temporal accumulation at output resolution. At rest it averages many jittered cloud
// frames into one clean image; in flight it reprojects the history along the camera
// move and clamps it to the current frame, which also upsamples the low-res clouds.

uniform sampler2D current;
uniform sampler2D currentDepth;
uniform sampler2D history;
uniform vec2 resolution;
uniform vec2 currentResolution;
uniform vec2 jitter;
uniform vec3 viewOrigin;
uniform mat3 cameraBasis;
uniform vec3 previousPosition;
uniform mat3 previousBasis;
uniform vec2 viewScale;
uniform float blend;
uniform float clampAmount;

out vec4 accumulated;

void main() {
  vec2 uv = gl_FragCoord.xy / resolution;
  // The cloud pass shifted its rays by the jitter; undo it so samples line up.
  vec2 texel = 1.0 / currentResolution;
  vec2 currentUv = uv - jitter * texel;
  vec4 value = texture(current, currentUv);

  // Where did this pixel's cloud sit in the previous frame?
  float depth = texture(currentDepth, currentUv).r;
  vec3 ray = normalize(cameraBasis * vec3((uv * 2.0 - 1.0) * viewScale, 1.0));
  vec3 point = viewOrigin + ray * depth;
  vec3 local = transpose(previousBasis) * (point - previousPosition);
  vec2 previousUv = local.z > 0.01 ? (local.xy / (local.z * viewScale)) * 0.5 + 0.5 : vec2(-1.0);

  bool valid = all(greaterThanEqual(previousUv, vec2(0.0))) && all(lessThanEqual(previousUv, vec2(1.0)));
  if (!valid || blend >= 1.0) {
    accumulated = value;
    return;
  }

  vec4 past = texture(history, previousUv);
  if (clampAmount > 0.0) {
    // Keep history within the colours around this pixel now, so moving edges do not smear.
    vec4 low = value;
    vec4 high = value;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec4 neighbour = texture(current, currentUv + vec2(x, y) * texel);
        low = min(low, neighbour);
        high = max(high, neighbour);
      }
    }
    past = mix(past, clamp(past, low, high), clampAmount);
  }
  accumulated = mix(past, value, blend);
}
