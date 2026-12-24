import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'react-native-reanimated';
import { WEBGL_SHADER } from './shader';
import { ENERGY, OPACITY, type NucleusProps } from './types';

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
  const still = useReducedMotion();
  const target = useRef(mood);
  useEffect(() => {
    target.current = mood;
  }, [mood]);

  useEffect(() => {
    const gl = canvas.current?.getContext('webgl', { premultipliedAlpha: true, antialias: false });
    const at = gl && prepare(gl);
    if (!gl || !at) return;
    let frame = 0;
    let energy = ENERGY[target.current];
    let opacity = OPACITY(target.current);
    const draw = (now: number) => {
      energy += (ENERGY[target.current] - energy) * 0.05;
      opacity += (OPACITY(target.current) - opacity) * 0.08;
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.uniform2f(at.size!, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.uniform1f(at.time!, still ? 12 : now / 1000);
      gl.uniform1f(at.level!, level?.get() ?? 0);
      gl.uniform1f(at.energy!, energy);
      gl.uniform1f(at.opacity!, opacity);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [still, level, size]);

  const pixels = Math.round(size * Math.min(2, window.devicePixelRatio || 1));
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
