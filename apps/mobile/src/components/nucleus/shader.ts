/**
 * The nucleus: a sphere of plasma inside the rings of an instrument, which turn with what JARVIS is
 * doing and rise with the voice.
 *
 * Written in the part of the language that Skia (iOS and Android) and WebGL (browser) have in
 * common. `nucleus` returns a colour already multiplied by its opacity.
 */
const BODY = `
const float TAU = 6.2831853;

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

// A circle of a given thickness, whose edge is as soft as a pixel.
float ring(float d, float radius, float width, float px) {
  return 1.0 - smoothstep(width, width + px, abs(d - radius));
}

// How far the nearest of \`count\` marks is, along a circle of radius \`d\`.
float marks(float angle, float count, float d) {
  float span = TAU / count;
  return abs(mod(angle + 0.5 * span, span) - 0.5 * span) * d;
}

// A stretch of a circle that begins at \`from\`.
float arc(float angle, float from, float length, float soft) {
  float along = mod(angle - from, TAU);
  return smoothstep(0.0, soft, along) * (1.0 - smoothstep(length - soft, length, along));
}

// When it is lit, each part appears after the one inside it.
float lit(float after) {
  return smoothstep(after, after + 0.34, u_opening);
}

float instrument(float d, float angle, float px) {
  // On a small drawing the finest marks would only be dust.
  float fine = 1.0 - smoothstep(0.012, 0.022, px);
  float late = 1.0 - u_opening;
  float turning = u_time * (0.05 + 0.32 * u_energy) - 2.4 * late * late;

  float light = 0.0;
  // The shell of the sphere, open in three places.
  float shell = arc(mod(angle * 3.0, TAU), turning * 4.0, 5.2, 0.12);
  light += lit(0.10) * 0.55 * ring(d, 0.485, 0.0025, px) * shell;

  // Three plates that turn one way.
  float plates = arc(angle, turning, 1.55, 0.02)
               + arc(angle, turning + 2.25, 0.72, 0.02)
               + arc(angle, turning + 3.60, 1.95, 0.02);
  light += lit(0.22) * 0.42 * ring(d, 0.575, 0.017, px) * plates;
  light += lit(0.30) * 0.24 * ring(d, 0.612, 0.0015, px);

  // The scale, which turns the other way: one mark in six is longer.
  float back = angle + turning * 0.45;
  float small = 1.0 - smoothstep(0.0022, 0.0022 + px, marks(back, 90.0, d));
  float large = 1.0 - smoothstep(0.0032, 0.0032 + px, marks(back, 15.0, d));
  light += lit(0.36) * fine * 0.36 * small * ring(d, 0.672, 0.012, px);
  light += lit(0.42) * fine * 0.85 * large * ring(d, 0.680, 0.022, px);

  // The voice: bars that rise around the circle, the same on both sides.
  float side = abs(mod(angle + 0.25 * TAU, TAU) - 0.5 * TAU);
  float bar = floor(side / TAU * 120.0 + 0.5);
  float wave = noise(vec3(bar * 0.31, u_time * 3.4, 4.0));
  float quick = noise(vec3(bar * 0.83, u_time * 7.0, 9.0));
  float height = 0.004 + 0.018 * u_energy * wave + 0.165 * u_level * (0.25 + 0.75 * wave) * (0.45 + 0.75 * quick);
  float within = smoothstep(0.735 - px, 0.735, d) * (1.0 - smoothstep(0.735 + height, 0.735 + height + px, d));
  float width = 1.0 - smoothstep(0.0062, 0.0062 + px, marks(angle, 120.0, d));
  light += lit(0.52) * fine * (0.50 + 0.50 * u_level) * within * width;

  // The outermost circle, with two lights that run along it.
  float edge = arc(mod(angle * 4.0, TAU), 0.35, 5.6, 0.08);
  light += lit(0.60) * 0.28 * ring(d, 0.940, 0.0018, px) * edge;
  float runner = pow(0.5 + 0.5 * cos(angle - turning * 2.6), 60.0) + 0.6 * pow(0.5 + 0.5 * cos(angle + turning * 1.7 + 2.0), 90.0);
  light += lit(0.66) * (0.9 + 0.5 * u_energy) * ring(d, 0.940, 0.0060, px) * runner;

  // While it thinks, a beam sweeps the field.
  float beam = mod(angle - u_time * 1.9, TAU) / TAU;
  light += 0.22 * smoothstep(0.72, 1.0, u_energy) * pow(beam, 6.0) * smoothstep(0.50, 0.56, d) * (1.0 - smoothstep(0.90, 0.94, d));
  return light;
}

vec4 nucleus(vec2 p) {
  float d = length(p);
  float angle = atan(p.y, p.x);
  float px = 2.0 / min(u_size.x, u_size.y);
  float breath = 0.008 * sin(u_time * 1.1);
  float ripple = (noise(vec3(cos(angle) * 1.7, sin(angle) * 1.7, u_time * 2.2)) - 0.5) * 0.10 * u_level;
  float core = (0.40 + breath + 0.030 * u_level + ripple) * (0.55 + 0.45 * smoothstep(0.0, 0.45, u_opening));

  // It turns amber while it waits for the person.
  vec3 deep = mix(vec3(0.010, 0.060, 0.250), vec3(0.170, 0.060, 0.010), u_warmth);
  vec3 blue = mix(vec3(0.080, 0.360, 1.000), vec3(1.000, 0.420, 0.060), u_warmth);
  vec3 cyan = mix(vec3(0.200, 0.860, 1.000), vec3(1.000, 0.720, 0.250), u_warmth);
  vec3 white = mix(vec3(0.860, 0.985, 1.000), vec3(1.000, 0.940, 0.820), u_warmth);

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
  float edge = 1.0 - smoothstep(core - 0.012, core, d);
  float outside = max(0.0, d - core);
  float halo = exp(-outside * 7.5) * (0.36 + 0.20 * u_energy + 0.55 * u_level);
  vec3 glow = mix(blue, cyan, exp(-outside * 13.0)) * halo * (1.0 - smoothstep(0.60, 1.0, d));
  color = mix(glow, color, edge);

  float light = instrument(d, angle, px) * (1.0 - edge);
  color += mix(mix(blue, cyan, 0.72), white, clamp(light * light * 0.8, 0.0, 0.7)) * light * (0.85 + 0.40 * u_energy);

  color = 1.0 - exp(-color * 1.35);
  float strongest = max(color.r, max(color.g, color.b));
  return vec4(color, clamp(max(edge, strongest), 0.0, 1.0)) * u_opacity;
}
`;

const UNIFORMS = `
uniform vec2 u_size;
uniform float u_time;
uniform float u_level;
uniform float u_energy;
uniform float u_warmth;
uniform float u_opacity;
uniform float u_opening;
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
