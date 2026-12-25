import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'react-native-reanimated';
import { WEBGL_SHADER } from './shader';
import { ENERGY, OPACITY, START, type NucleusProps } from './types';

const VERTEX = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }';
const NAMES = ['u_size', 'u_time', 'u_level', 'u_energy', 'u_opacity'] as const;

function prepare(gl: WebGLRenderingContext) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, WEBGL_SHADER],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, 'a');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const at = NAMES.map((name) => gl.getUniformLocation(program, name));
  return { size: at[0], time: at[1], level: at[2], energy: at[3], opacity: at[4] };
}

/** The same drawing, made by WebGL: Skia would add eight megabytes to the page. */
export function Nucleus({ size, mood = 'idle', level }: NucleusProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pixels = Math.round(size * Math.min(2, window.devicePixelRatio || 1));
  const still = useReducedMotion();
  const target = useRef(mood);
  const resume = useRef<() => void>(undefined);
  useEffect(() => {
    target.current = mood;
    resume.current?.();
  }, [mood]);

  // A phone can take its drawing away from a page left aside for long, and give it back empty.
  const [life, setLife] = useState(0);
  useEffect(() => {
    const element = canvas.current;
    const askBack = (event: Event) => event.preventDefault();
    const restart = () => setLife((lives) => lives + 1);
    element?.addEventListener('webglcontextlost', askBack);
    element?.addEventListener('webglcontextrestored', restart);
    return () => {
      element?.removeEventListener('webglcontextlost', askBack);
      element?.removeEventListener('webglcontextrestored', restart);
    };
  }, []);

  useEffect(() => {
    const element = canvas.current;
    const gl = element?.getContext('webgl', {
      premultipliedAlpha: true,
      antialias: false,
      // What is drawn only once must last.
      preserveDrawingBuffer: still,
    });
    const at = gl && prepare(gl);
    if (!element || !gl || !at) return;
    let frame = 0;
    let seen = false;
    let energy = ENERGY[target.current];
    let opacity = OPACITY(target.current);
    const draw = (now: number) => {
      const missing = [ENERGY[target.current] - energy, OPACITY(target.current) - opacity] as const;
      energy += missing[0] * 0.05;
      opacity += missing[1] * 0.08;
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.uniform2f(at.size!, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.uniform1f(at.time!, still ? START : now / 1000);
      gl.uniform1f(at.level!, level?.get() ?? 0);
      gl.uniform1f(at.energy!, energy);
      gl.uniform1f(at.opacity!, opacity);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const changes = !still || !!level || missing.some((much) => Math.abs(much) > 0.005);
      frame = changes ? requestAnimationFrame(draw) : 0;
    };
    // Drawing costs battery: it rests while nobody sees it, and when it would always be the same.
    resume.current = () => {
      if (seen && !frame) frame = requestAnimationFrame(draw);
    };
    const observer = new IntersectionObserver((changes) => {
      seen = changes.at(-1)?.isIntersecting ?? false;
      if (seen) resume.current?.();
      else {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    });
    observer.observe(element);
    return () => {
      resume.current = undefined;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [still, level, pixels, life]);

  return (
    <canvas
      ref={canvas}
      width={pixels}
      height={pixels}
      style={{ width: size, height: size, display: 'block' }}
      aria-hidden
    />
  );
}

export type { NucleusMood } from './types';
