import { useCallback, useLayoutEffect, useRef } from 'react';
import { useWindowDimensions } from 'react-native';
import { useAnimatedReaction } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { pillIconArt } from './pill-icon-art';
import {
  GLASS_GUTTER, PILL_ICON_SIZE, PILL_OPTICS, PILL_RAIL_OPTICS, pillGlassPalette, pillInk, type PillGlassProps, type PillLensFrame,
} from './pill-glass';

const fontStack = '-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",system-ui,sans-serif';
const iconPaths = new Map<string, Path2D>();

const vertexSource = `
  attribute vec2 vertex;
  varying vec2 uv;

  void main() {
    gl_Position = vec4(vertex, 0.0, 1.0);
    uv = vec2(vertex.x, -vertex.y) * 0.5 + 0.5;
  }
`;

const fragmentSource = `
  precision highp float;
  varying vec2 uv;
  uniform sampler2D normalInk;
  uniform sampler2D accentInk;
  uniform vec2 midpoint;
  uniform vec2 radii;
  uniform vec2 size;
  uniform float selectedSlot;
  uniform float slotWidth;
  uniform float pressure;
  uniform float bendEnabled;
  uniform float dark;

  vec4 readNormal(vec2 point) {
    return texture2D(normalInk, point / size);
  }

  vec4 readAccent(vec2 point) {
    return texture2D(accentInk, point / size);
  }

  ${PILL_OPTICS}
  ${PILL_RAIL_OPTICS}

  void main() {
    vec2 point = uv * size;
    gl_FragColor = over(renderGlass(point), paintRail(point));
  }
`;

export function PillGlassBackdrop({ dark, inkReady }: { dark: boolean; inkReady: boolean }) {
  const glass = pillGlassPalette(dark);
  return (
    <div aria-hidden="true" style={{
      position: 'absolute', inset: 0, pointerEvents: 'none', borderRadius: 999,
      backdropFilter: 'saturate(113%) blur(5px)',
      WebkitBackdropFilter: 'saturate(113%) blur(5px)',
      ...(inkReady ? {
        // 羽化后景模糊在底托上下沿的截断，绘制薄色和边光由着色器完成。
        maskImage: 'linear-gradient(180deg, transparent, black 5px, black calc(100% - 6px), transparent)',
      } : {
        background: `linear-gradient(180deg, ${glass.shine}, ${glass.nativeBody} 32%, ${glass.base}), ${glass.shell}`,
        boxShadow: `inset 0 0 0 1px ${glass.fringe}`,
      }),
    }} />
  );
}

type InkProps = Pick<PillGlassProps, 'layout' | 'theme' | 'fontScale'>;

function drawFilm(props: InkProps, width: number, height: number, scale: number, highlighted: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const pen = canvas.getContext('2d');
  if (!pen) throw new Error('Canvas2D');
  pen.scale(canvas.width / width, canvas.height / height);
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  for (const ink of pillInk(props.layout, props.fontScale, props.theme, highlighted)) {
    const art = pillIconArt[ink.page];
    let path = iconPaths.get(art.path);
    if (!path) {
      path = new Path2D(art.path);
      iconPaths.set(art.path, path);
    }
    pen.save();
    pen.translate(ink.x - PILL_ICON_SIZE / 2, ink.iconY - PILL_ICON_SIZE / 2);
    pen.scale(PILL_ICON_SIZE / 24, PILL_ICON_SIZE / 24);
    if (art.rotation) {
      pen.translate(12, 12);
      pen.rotate(art.rotation * Math.PI / 180);
    }
    pen.fillStyle = ink.iconColor;
    pen.fill(path, art.fillRule);
    pen.restore();
    pen.fillStyle = ink.labelColor;
    pen.font = `600 ${ink.size}px ${fontStack}`;
    pen.fillText(ink.label, ink.x, ink.labelY, props.layout.slotWidth - 2);
  }
  return canvas;
}

function attachShader(gl: WebGLRenderingContext, program: WebGLProgram, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('WebGL shader');
  try {
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'WebGL shader');
    gl.attachShader(program, shader);
  } finally {
    gl.deleteShader(shader);
  }
}

function makeRenderer(output: HTMLCanvasElement, props: InkProps, scale: number, refractionEnabled: boolean) {
  const gl = output.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
  if (!gl || gl.isContextLost()) return null;

  const { layout, theme } = props;
  const width = layout.width + GLASS_GUTTER.x * 2;
  const height = layout.height + GLASS_GUTTER.y * 2;
  const cy = layout.height / 2 + GLASS_GUTTER.y;
  output.width = Math.ceil(width * scale);
  output.height = Math.ceil(height * scale);
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  const textures = [gl.createTexture(), gl.createTexture()];
  const dispose = () => {
    gl.useProgram(null);
    gl.deleteProgram(program);
    gl.deleteBuffer(buffer);
    for (const texture of textures) gl.deleteTexture(texture);
  };

  try {
    if (!program || !buffer || textures.some((texture) => !texture)) throw new Error('WebGL resources');
    attachShader(gl, program, gl.VERTEX_SHADER, vertexSource);
    attachShader(gl, program, gl.FRAGMENT_SHADER, fragmentSource);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'WebGL program');
    gl.useProgram(program);
    gl.viewport(0, 0, output.width, output.height);

    // 三角形覆盖输出，普通及高亮图文各上传一次。手势只更新镜片的位置与半径。
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const vertex = gl.getAttribLocation(program, 'vertex');
    gl.enableVertexAttribArray(vertex);
    gl.vertexAttribPointer(vertex, 2, gl.FLOAT, false, 0, 0);

    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    for (const [index, texture] of textures.entries()) {
      const film = drawFilm(props, width, height, scale, index === 1);
      gl.activeTexture(gl.TEXTURE0 + index);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, film);
      gl.uniform1i(gl.getUniformLocation(program, index === 0 ? 'normalInk' : 'accentInk'), index);
    }
    const midpoint = gl.getUniformLocation(program, 'midpoint');
    const radii = gl.getUniformLocation(program, 'radii');
    const selected = gl.getUniformLocation(program, 'selectedSlot');
    const pressure = gl.getUniformLocation(program, 'pressure');
    gl.uniform2f(gl.getUniformLocation(program, 'size'), width, height);
    gl.uniform1f(gl.getUniformLocation(program, 'slotWidth'), layout.slotWidth);
    gl.uniform1f(gl.getUniformLocation(program, 'bendEnabled'), refractionEnabled ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(program, 'dark'), theme.scheme === 'dark' ? 1 : 0);

    return {
      draw(frame: PillLensFrame) {
        gl.uniform2f(midpoint, frame.center + GLASS_GUTTER.x, cy);
        gl.uniform2f(radii, frame.halfWidth, frame.halfHeight);
        gl.uniform1f(selected, frame.selectedSlot);
        gl.uniform1f(pressure, frame.pressure);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

export function PillGlassInk({ layout, theme, fontScale, lens, refractionEnabled, onInkReady }: PillGlassProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ReturnType<typeof makeRenderer>>(null);
  const { scale: deviceScale } = useWindowDimensions();
  const scale = Math.max(2, Math.min(3, deviceScale));
  const paint = useCallback((frame: PillLensFrame) => { renderer.current?.draw(frame); }, []);

  useLayoutEffect(() => {
    const view = canvas.current;
    if (!view || !layout.slotWidth || !layout.height || typeof Path2D === 'undefined') {
      onInkReady(false);
      return;
    }

    const initialize = () => {
      try {
        renderer.current = makeRenderer(view, { layout, theme, fontScale }, scale, refractionEnabled);
        renderer.current?.draw(lens.get());
      } catch {
        renderer.current?.dispose();
        renderer.current = null;
      }
      view.style.visibility = renderer.current ? 'visible' : 'hidden';
      onInkReady(renderer.current !== null);
    };
    const contextLost = (event: Event) => {
      event.preventDefault();
      renderer.current = null;
      view.style.visibility = 'hidden';
      onInkReady(false);
    };

    view.addEventListener('webglcontextlost', contextLost);
    view.addEventListener('webglcontextrestored', initialize);
    initialize();
    return () => {
      view.removeEventListener('webglcontextlost', contextLost);
      view.removeEventListener('webglcontextrestored', initialize);
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [layout, theme, fontScale, scale, lens, refractionEnabled, onInkReady]);

  useAnimatedReaction(
    () => lens.value,
    (frame) => { scheduleOnRN(paint, frame); },
    [lens, paint],
  );

  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      data-testid="pill-navigation-raster"
      style={{
        pointerEvents: 'none', position: 'absolute', left: -GLASS_GUTTER.x, top: -GLASS_GUTTER.y,
        width: layout.width + GLASS_GUTTER.x * 2, height: layout.height + GLASS_GUTTER.y * 2,
      }}
    />
  );
}
