// The full-screen quad, and how much of the great star the camera sees past the clouds: found once
// a frame here, since every pixel's lens ghosts need the same answer.
//
// Needs compositionGLSL() before it.

in vec3 position;
uniform vec3 viewOrigin;
uniform vec3 starDirection;
flat out float starVisible;

void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
  float clearance = 1000.0;
  float t = 40.0;
  for (int i = 0; i < 64; i++) {
    vec3 p = viewOrigin + starDirection * t;
    if (coarseBox(p) > 0.0 || clearance < -40.0) break;
    float d = coarseDistance(p);
    clearance = min(clearance, d);
    t += max(d * 0.8, 40.0);
  }
  starVisible = smoothstep(-25.0, 60.0, clearance);
}
