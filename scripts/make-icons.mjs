// Draws the icons of the app from the shader of the nucleus: node scripts/make-icons.mjs
/* global document -- the function `draw` runs in the page. */
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const app = fileURLToPath(new URL('../apps/mobile/', import.meta.url));
const shader = readFileSync(`${app}src/components/nucleus/shader.ts`, 'utf8');
const { WEBGL_SHADER } = await import(
  `data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(shader))}`
);

/** What Android tints with one colour: the ring and the heart of the nucleus. */
const GLYPH = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" fill="none" stroke="#fff"
  stroke-width="7" stroke-linecap="round"><circle cx="48" cy="48" r="13" fill="#fff" stroke="none"/>
  <path d="M48 13a35 35 0 0 1 35 35M48 83a35 35 0 0 1-35-35"/>
  <path d="M27 27a30 30 0 0 0-8 13M69 69a30 30 0 0 0 8-13" stroke-width="5"/></svg>`;

// `scale` is the side of the nucleus compared with the side of the picture.
const ICONS = [
  { file: 'assets/icon.png', side: 1024, scale: 1.16, opaque: true },
  { file: 'assets/adaptive-foreground.png', side: 1024, scale: 0.92 },
  { file: 'assets/adaptive-monochrome.png', side: 1024, scale: 0.5, glyph: true },
  { file: 'assets/splash.png', side: 720, scale: 1 },
  { file: 'assets/favicon.png', side: 96, scale: 1.3 },
  { file: 'assets/notification.png', side: 96, scale: 1, glyph: true },
  { file: 'public/apple-touch-icon.png', side: 180, scale: 1.16, opaque: true },
  { file: 'public/icon-192.png', side: 192, scale: 1.16, opaque: true },
  { file: 'public/icon-512.png', side: 512, scale: 1.16, opaque: true },
  { file: 'public/icon-maskable-512.png', side: 512, scale: 0.92, opaque: true },
];

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage();
page.on('console', (message) => process.stderr.write(`${message.text()}\n`));
for (const { file, side, scale, glyph, opaque } of ICONS) {
  const size = Math.round(side * scale);
  await page.setViewportSize({ width: side, height: side });
  await page.setContent(`<style>
    body { margin: 0; height: 100vh; display: grid; place-items: center; overflow: hidden;
      background: ${opaque ? 'radial-gradient(circle, #0d1a33, #050914 72%)' : 'transparent'} }
    canvas, svg { width: ${size}px; height: ${size}px }
  </style>${glyph ? GLYPH : `<canvas width="${size}" height="${size}"></canvas>`}`);
  if (!glyph) await page.evaluate(draw, WEBGL_SHADER);
  await page.screenshot({ path: `${app}${file}`, omitBackground: !opaque });
}
await browser.close();

function draw(fragment) {
  const canvas = document.querySelector('canvas');
  const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true });
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }'],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const part = gl.createShader(type);
    gl.shaderSource(part, source);
    gl.compileShader(part);
    if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) console.log(gl.getShaderInfoLog(part));
    gl.attachShader(program, part);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const at = (name) => gl.getUniformLocation(program, name);
  gl.uniform2f(at('u_size'), canvas.width, canvas.height);
  gl.uniform1f(at('u_time'), 18);
  gl.uniform1f(at('u_level'), 0.45);
  gl.uniform1f(at('u_energy'), 0.6);
  gl.uniform1f(at('u_opacity'), 1);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
