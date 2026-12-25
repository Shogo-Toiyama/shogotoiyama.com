// Post passes, selected by PASS: bright-pass downsample, separable blur, and the final
// pass (zoom blur along the flight, bloom, tone mapping, grading, dithering).

uniform sampler2D source;
uniform sampler2D bloom;
uniform vec2 resolution;
uniform vec2 direction;
uniform vec2 blurCenter;
uniform float blurAmount;
uniform float exposure;

out vec4 outputColor;

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / resolution;

#if PASS == 0
  // Bright pass with a soft knee, 4 taps to downsample.
  vec2 texel = 1.0 / vec2(textureSize(source, 0));
  vec3 c = 0.25 * (texture(source, uv + texel * vec2(-0.5, -0.5)).rgb
    + texture(source, uv + texel * vec2(0.5, -0.5)).rgb
    + texture(source, uv + texel * vec2(-0.5, 0.5)).rgb
    + texture(source, uv + texel * vec2(0.5, 0.5)).rgb);
  float brightness = max(c.r, max(c.g, c.b));
  float knee = clamp(brightness - 0.55, 0.0, 0.9);
  float contribution = max(knee * knee / 3.6, brightness - 1.0) / max(brightness, 1e-4);
  outputColor = vec4(c * contribution, 1.0);

#elif PASS == 1
  // 9-tap Gaussian along one axis.
  vec2 step = direction / resolution;
  vec3 c = texture(source, uv).rgb * 0.2270270;
  c += (texture(source, uv + step * 1.3846154).rgb + texture(source, uv - step * 1.3846154).rgb) * 0.3162162;
  c += (texture(source, uv + step * 3.2307692).rgb + texture(source, uv - step * 3.2307692).rgb) * 0.0702703;
  outputColor = vec4(c, 1.0);

#else
  vec3 color = texture(source, uv).rgb;
  if (blurAmount > 0.0005) {
    // Zoom blur toward the point the camera is flying at: speed without extra detail.
    vec2 toCenter = (uv - blurCenter) * blurAmount;
    vec3 sum = color;
    for (int i = 1; i < 10; i++) {
      sum += texture(source, uv - toCenter * (float(i) / 9.0)).rgb;
    }
    color = sum / 10.0;
  }
  color += texture(bloom, uv).rgb * 0.55;
  color = acesFilm(color * exposure);
  color = pow(color, vec3(1.0 / 2.2));
  // Dither to hide banding in the soft gradients.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  color += (noise - 0.5) / 255.0;
  outputColor = vec4(color, 1.0);
#endif
}
