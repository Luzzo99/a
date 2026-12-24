/**
 * The nucleus: a sphere of plasma with its halo and two orbits.
 *
 * Written in the part of the language that Skia (iOS and Android) and WebGL (browser) have in
 * common. `nucleus` returns a colour already multiplied by its opacity.
 */
const BODY = `
float hash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash(i + vec3(0.0, 1.0, 0.0)), hash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash(i + vec3(0.0, 0.0, 1.0)), hash(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash(i + vec3(0.0, 1.0, 1.0)), hash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}

float fbm(vec3 p) {
  float sum = 0.0;
  float weight = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += weight * noise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    weight *= 0.5;
  }
  return sum;
}

vec2 turn(vec2 p, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

// A tilted ring with a bright stretch that runs along it. The far half passes behind the sphere.
float orbit(vec2 p, float radius, float tilt, float angle, float speed, float core) {
  vec2 q = turn(p, angle);
  float squeezed = q.y / tilt;
  float r = length(vec2(q.x, squeezed));
  float distance = abs(r - radius) * mix(1.0, tilt, abs(squeezed) / max(r, 0.001));
  float line = exp(-distance * 190.0) + 0.22 * exp(-distance * 34.0);
  float along = atan(squeezed, q.x) - u_time * speed;
  float bright = pow(0.5 + 0.5 * cos(along), 5.0);
  float hidden = step(length(p), core) * step(squeezed, 0.0);
  return line * (0.10 + 0.90 * bright) * (1.0 - hidden);
}

vec4 nucleus(vec2 p) {
  float d = length(p);
  float angle = atan(p.y, p.x);
  float breath = 0.012 * sin(u_time * 1.1);
  float ripple = (noise(vec3(cos(angle) * 1.7, sin(angle) * 1.7, u_time * 2.2)) - 0.5) * 0.12 * u_level;
  float core = 0.46 + breath + 0.035 * u_level + ripple;

  vec3 deep = vec3(0.020, 0.075, 0.260);
  vec3 blue = vec3(0.120, 0.400, 1.000);
  vec3 cyan = vec3(0.250, 0.860, 1.000);
  vec3 white = vec3(0.860, 0.985, 1.000);

  vec3 color = vec3(0.0);

  if (d < core) {
    float z = sqrt(max(0.0, 1.0 - (d * d) / (core * core)));
    vec3 n = vec3(p / core, z);
    n.xz = turn(n.xz, u_time * 0.16);
    n.yz = turn(n.yz, 0.35);
    float speed = u_time * (0.10 + 0.22 * u_energy);
    vec3 q = n * 1.75 + vec3(0.0, -speed, speed * 0.6);
    float warp = fbm(q);
    float field = fbm(q * 1.25 + vec3(warp * 2.1, warp * 1.5, speed));
    float ridge = 1.0 - abs(2.0 * field - 0.96);
    float fine = 1.0 - abs(2.0 * fbm(q * 2.6 + vec3(warp * 2.2, speed, warp)) - 0.95);
    float rim = pow(1.0 - z, 2.2);
    float heart = exp(-d * d / (core * core) * 4.5);

    color = mix(deep * 0.55, blue * 0.30, smoothstep(0.30, 0.72, field));
    color += blue * pow(ridge, 4.0) * (0.34 + 0.20 * u_energy);
    color += cyan * pow(ridge, 16.0) * (0.55 + 0.75 * u_energy);
    color += mix(cyan, white, 0.4) * pow(fine, 14.0) * (0.10 + 0.34 * u_energy);
    color += mix(blue, cyan, 0.55) * rim * (0.95 + 0.25 * u_energy);
    color += mix(cyan, white, 0.3) * heart * (0.10 + 0.42 * u_energy + 0.95 * u_level);
  }

  // The halo starts where the sphere ends and stops before the border of the drawing.
  float edge = smoothstep(core, core - 0.014, d);
  float outside = max(0.0, d - core);
  float halo = exp(-outside * 7.0) * (0.42 + 0.20 * u_energy + 0.55 * u_level);
  vec3 glow = mix(blue, cyan, exp(-outside * 13.0)) * halo * smoothstep(1.0, 0.60, d);
  color = mix(glow, color, edge);
  float alpha = edge;

  float rings = orbit(p, 0.70, 0.30, -0.38, 0.55 + u_energy * 0.9, core)
              + 0.8 * orbit(p, 0.83, 0.46, 0.62, -0.38 - u_energy * 0.6, core);
  color += mix(blue, white, 0.55) * rings * (0.55 + 0.45 * u_energy) * smoothstep(1.0, 0.93, d);

  color = 1.0 - exp(-color * 1.35);
  float light = max(color.r, max(color.g, color.b));
  return vec4(color, clamp(max(alpha, light), 0.0, 1.0)) * u_opacity;
}
`;

const UNIFORMS = `
uniform vec2 u_size;
uniform float u_time;
uniform float u_level;
uniform float u_energy;
uniform float u_opacity;
`;

export const SKIA_SHADER = `${UNIFORMS}${BODY}
half4 main(vec2 xy) {
  vec2 p = (2.0 * xy - u_size) / min(u_size.x, u_size.y);
  return half4(nucleus(p));
}`;

export const WEBGL_SHADER = `precision highp float;
${UNIFORMS}${BODY}
void main() {
  vec2 p = (2.0 * gl_FragCoord.xy - u_size) / min(u_size.x, u_size.y);
  gl_FragColor = nucleus(vec2(p.x, -p.y));
}`;
