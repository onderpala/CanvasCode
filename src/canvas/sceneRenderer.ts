/**
 * WebGL2 renderer for everything on the board that is not a live editor: the
 * dotted grid, folder areas and file cards.
 *
 * All of it is instanced rectangles. Borders, rounded corners and the header
 * strip are computed in the fragment shader, so they stay sharp at any zoom.
 * Card text comes from mipmapped texture arrays: every card has a small layer,
 * and the cards near enough to read also borrow from a fixed set of large ones:
 * one for an ordinary card, more for a bigger one, side by side as tiles.
 * Panning and zooming therefore only change three uniforms and issue one draw
 * call, whatever the number of files.
 */

/** Texture layer size. Halves cleanly seven times, down to 7 × 5. */
export const CARD_TEX_W = 448
export const CARD_TEX_H = 320
const MIP_LEVELS = 7
/** The small texture is the large one's mip chain from this level down: 112 × 80. */
const SMALL_LEVEL = 2
const SMALL_CHUNK = 64
/** Large layers take 0.75 MB each; this is more cards than a readable zoom shows. */
export const LARGE_LAYERS = 192
const FLOATS = 14

export interface SceneCard {
  x: number
  y: number
  width: number
  height: number
  accent: Rgb
  /** A coloured frame: changed by another program, or being edited by it. */
  mark: 'none' | 'changed' | 'editing'
  /** Layers in the two texture arrays, or -1 while that one has no text yet. */
  small: number
  large: number
  /** For a card of several tiles: their large layers, row by row, once they have text. */
  tiles?: { columns: number; rows: number; layers: number[] }
}

export interface SceneRegion {
  x: number
  y: number
  width: number
  height: number
  color: Rgb
  /** Fill and border opacity. */
  fill: number
  border: number
}

export type Rgb = [number, number, number]

export interface SceneColors {
  bg: Rgb
  surface: Rgb
  header: Rgb
  border: Rgb
  dot: Rgb
  changed: Rgb
  editing: Rgb
}

const MARKS = { none: 0, changed: 1, editing: 2 }

const GRID_VS = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

const GRID_FS = `#version 300 es
precision highp float;
uniform vec2 uView;
uniform vec3 uCamera;
uniform float uDpr;
uniform float uStep;
uniform vec3 uBg;
uniform vec3 uDot;
out vec4 color;
void main() {
  vec3 c = uBg;
  if (uStep > 0.0) {
    vec2 p = vec2(gl_FragCoord.x, uView.y * uDpr - gl_FragCoord.y) / uDpr;
    vec2 cell = mod(p - uCamera.xy, uStep) - uStep * 0.5;
    c = mix(uBg, uDot, 1.0 - smoothstep(0.7, 1.4, length(cell)));
  }
  color = vec4(c, 1.0);
}`

const RECT_VS = `#version 300 es
layout(location = 0) in vec4 aRect;
layout(location = 1) in vec4 aColor;
layout(location = 2) in vec4 aStyle;
layout(location = 3) in vec2 aLayers;
uniform vec2 uView;
uniform vec3 uCamera;
out vec2 vPos;
flat out vec2 vSize;
flat out vec4 vColor;
flat out vec4 vStyle;
flat out vec2 vLayers;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  // One screen pixel of slack so the anti-aliased edge is not cut off.
  vec2 local = corner * aRect.zw + (corner * 2.0 - 1.0) / uCamera.z;
  vec2 screen = (aRect.xy + local) * uCamera.z + uCamera.xy;
  gl_Position = vec4(screen / uView * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  vPos = local;
  vSize = aRect.zw;
  vColor = aColor;
  vStyle = aStyle;
  vLayers = aLayers;
}`

// aStyle: kind (0 folder area, 1 card, 2 a tile of a card's text), corner radius, then for an area its fill
// and border alpha, for a card its mark (see MARKS)
const RECT_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform vec3 uCamera;
uniform float uDpr;
uniform sampler2DArray uSmall;
uniform sampler2DArray uLarge;
uniform vec3 uSurface;
uniform vec3 uHeader;
uniform vec3 uBorder;
uniform vec3 uChanged;
uniform vec3 uEditing;
// How much of the folders' fill and border is left at this zoom.
uniform vec2 uRegion;
in vec2 vPos;
flat in vec2 vSize;
flat in vec4 vColor;
flat in vec4 vStyle;
flat in vec2 vLayers;
out vec4 color;
const float HEADER = 26.0;
void main() {
  float px = 1.0 / (uCamera.z * uDpr);
  vec2 uv = vPos / vSize;
  // Sampled before any branch: derivatives are undefined in varying control flow.
  vec4 small = texture(uSmall, vec3(uv, max(vLayers.x, 0.0)), -0.4);
  vec4 large = texture(uLarge, vec3(uv, max(vLayers.y, 0.0)), -0.4);

  if (vStyle.x > 1.5) {
    // Stored with the opacity multiplied in, which the blending does again.
    if (vPos.x < 0.0 || vPos.y < 0.0 || vPos.x > vSize.x || vPos.y > vSize.y) discard;
    color = vec4(large.rgb / max(large.a, 0.004), large.a);
    return;
  }

  vec2 q = abs(vPos - vSize * 0.5) - vSize * 0.5 + vStyle.y;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - vStyle.y;
  float inside = clamp(0.5 - d / px, 0.0, 1.0);
  if (inside <= 0.0) discard;

  if (vStyle.x < 0.5) {
    float w = clamp(1.0 / uCamera.z, 1.0, 6.0);
    float edge = clamp((d + w) / px + 0.5, 0.0, 1.0);
    color = vec4(vColor.rgb, inside * mix(vStyle.z * uRegion.x, vStyle.w * uRegion.y, edge));
    return;
  }

  float w = max(1.0, 0.75 * px);
  vec3 c = mix(uSurface, uHeader, clamp((HEADER - vPos.y) / px + 0.5, 0.0, 1.0));
  c = mix(c, uBorder, clamp(1.0 - abs(vPos.y - HEADER) / max(1.0, px), 0.0, 1.0));
  c = mix(c, vColor.rgb, clamp((3.0 - vPos.y) / px + 0.5, 0.0, 1.0));
  c = mix(c, vColor.rgb, clamp((3.5 - distance(vPos, vec2(12.5, 14.0))) / px + 0.5, 0.0, 1.0));
  vec4 text = vLayers.y >= 0.0 ? large : vLayers.x >= 0.0 ? small : vec4(0.0);
  c = text.rgb + c * (1.0 - text.a);
  if (vStyle.z > 0.5) {
    // At least 1.5 screen pixels, to stand out from afar.
    float mark = vStyle.z > 1.5 ? max(3.0, 3.0 / uCamera.z) : max(2.0, 1.5 / uCamera.z);
    c = mix(c, vStyle.z > 1.5 ? uEditing : uChanged, clamp((d + mark) / px + 0.5, 0.0, 1.0));
  } else {
    c = mix(c, uBorder, clamp((d + w) / px + 0.5, 0.0, 1.0));
  }
  color = vec4(c, inside);
}`

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const program = gl.createProgram()!
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(gl.getShaderInfoLog(shader) ?? 'shader failed to compile')
    }
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'program failed to link')
  }
  return program
}

export class SceneRenderer {
  private readonly gl: WebGL2RenderingContext
  private readonly grid: WebGLProgram
  private readonly rects: WebGLProgram
  private readonly uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>()
  private readonly vao: WebGLVertexArrayObject
  private readonly emptyVao: WebGLVertexArrayObject
  private readonly buffer: WebGLBuffer
  private readonly large: WebGLTexture
  private small: WebGLTexture | null = null
  private smallLayers = 0
  /** How many cards can have text at all; 2048 on desktop GPUs, at least 256. */
  readonly maxCards: number
  private firstCard = 0
  private count = 0
  private readonly mips: CanvasRenderingContext2D[] = []
  private tile: CanvasRenderingContext2D | null = null

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.grid = compile(gl, GRID_VS, GRID_FS)
    this.rects = compile(gl, RECT_VS, RECT_FS)
    this.emptyVao = gl.createVertexArray()!
    this.vao = gl.createVertexArray()!
    this.buffer = gl.createBuffer()!
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    let offset = 0
    for (const [location, size] of [4, 4, 4, 2].entries()) {
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, FLOATS * 4, offset * 4)
      gl.vertexAttribDivisor(location, 1)
      offset += size
    }
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    for (let level = 1; level < MIP_LEVELS; level++) {
      const canvas = document.createElement('canvas')
      canvas.width = CARD_TEX_W >> level
      canvas.height = CARD_TEX_H >> level
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.imageSmoothingQuality = 'high'
      this.mips.push(ctx)
    }
    this.maxCards = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number
    this.large = this.createArray(CARD_TEX_W, CARD_TEX_H, MIP_LEVELS, LARGE_LAYERS)
    this.ensureCards(1)
  }

  /** Null when WebGL2 is unavailable; the DOM tiers take over. */
  static create(canvas: HTMLCanvasElement): SceneRenderer | null {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'high-performance',
    })
    if (!gl || gl.isContextLost()) return null
    try {
      return new SceneRenderer(gl)
    } catch (error) {
      console.error('GPU canvas unavailable, using DOM rendering', error)
      return null
    }
  }

  private createArray(width: number, height: number, levels: number, layers: number): WebGLTexture {
    const { gl } = this
    const texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture)
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, width, height, layers)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return texture
  }

  /** Make room for `needed` cards. Returns true when existing small layers were lost. */
  ensureCards(needed: number): boolean {
    if (Math.min(needed, this.maxCards) <= this.smallLayers) return false
    this.smallLayers = Math.min(this.maxCards, (Math.ceil(needed / SMALL_CHUNK) + 1) * SMALL_CHUNK)
    this.gl.deleteTexture(this.small)
    this.small = this.createArray(
      CARD_TEX_W >> SMALL_LEVEL,
      CARD_TEX_H >> SMALL_LEVEL,
      MIP_LEVELS - SMALL_LEVEL,
      this.smallLayers,
    )
    return true
  }

  /** Mips are built per card: generateMipmap would redo every layer for each edit. */
  uploadCard(small: number, large: number, source: HTMLCanvasElement): void {
    if (large >= 0) this.uploadLevel(this.large, 0, large, source)
    this.uploadMips(small, large, source)
    this.gl.flush()
  }

  /** The same for a card drawn over several tiles. */
  uploadTiles(small: number, layers: number[], columns: number, source: HTMLCanvasElement): void {
    if (!this.tile) {
      const canvas = document.createElement('canvas')
      canvas.width = CARD_TEX_W
      canvas.height = CARD_TEX_H
      this.tile = canvas.getContext('2d', { willReadFrequently: true })!
    }
    const { tile } = this
    layers.forEach((layer, i) => {
      tile.clearRect(0, 0, CARD_TEX_W, CARD_TEX_H)
      tile.drawImage(source, -(i % columns) * CARD_TEX_W, -Math.floor(i / columns) * CARD_TEX_H)
      this.uploadLevel(this.large, 0, layer, tile.canvas)
      this.uploadMips(-1, layer, tile.canvas)
    })
    this.uploadMips(small, -1, source)
    this.gl.flush()
  }

  private uploadMips(small: number, large: number, source: HTMLCanvasElement): void {
    let from = source
    this.mips.forEach((ctx, i) => {
      const { width, height } = ctx.canvas
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(from, 0, 0, width, height)
      from = ctx.canvas
      const level = i + 1
      if (large >= 0) this.uploadLevel(this.large, level, large, from)
      if (small >= 0 && level >= SMALL_LEVEL) this.uploadLevel(this.small, level - SMALL_LEVEL, small, from)
    })
  }

  private uploadLevel(
    texture: WebGLTexture | null,
    level: number,
    layer: number,
    source: HTMLCanvasElement,
  ): void {
    const { gl } = this
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture)
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      level,
      0,
      0,
      layer,
      source.width,
      source.height,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      source,
    )
  }

  /** Point one single-tile card of the current scene at other layers, without rebuilding it. */
  setCardLayers(index: number, small: number, large: number): void {
    const { gl } = this
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferSubData(
      gl.ARRAY_BUFFER,
      ((this.firstCard + index + 1) * FLOATS - 2) * 4,
      new Float32Array([small, large]),
    )
  }

  /** Replace the scene. Painted in order: folder areas, then cards. */
  setScene(regions: SceneRegion[], cards: SceneCard[]): void {
    const { gl } = this
    this.firstCard = regions.length
    this.count = regions.length + cards.reduce((sum, c) => sum + 1 + (c.tiles?.layers.length ?? 0), 0)
    const data = new Float32Array(this.count * FLOATS)
    let at = 0
    for (const r of regions) {
      data.set([r.x, r.y, r.width, r.height, ...r.color, 1, 0, 18, r.fill, r.border, -1, -1], at)
      at += FLOATS
    }
    for (const c of cards) {
      data.set([c.x, c.y, c.width, c.height, ...c.accent, 1, 1, 9, MARKS[c.mark], 0, c.small, c.large], at)
      at += FLOATS
      if (!c.tiles) continue
      const { columns, rows, layers } = c.tiles
      const width = c.width / columns
      const height = c.height / rows
      for (const [i, layer] of layers.entries()) {
        const x = c.x + (i % columns) * width
        const y = c.y + Math.floor(i / columns) * height
        data.set([x, y, width, height, 0, 0, 0, 1, 2, 0, 0, 0, -1, layer], at)
        at += FLOATS
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
  }

  /**
   * `width` and `height` are passed in rather than read from the canvas:
   * `clientWidth` would force a layout in the middle of every zoom frame.
   */
  draw(
    camera: readonly [number, number, number],
    width: number,
    height: number,
    gridStep: number,
    colors: SceneColors,
    regionFade: { fill: number; border: number } = { fill: 1, border: 1 },
  ): void {
    const { gl } = this
    const canvas = gl.canvas as HTMLCanvasElement
    const dpr = window.devicePixelRatio || 1
    const bufferW = Math.max(1, Math.round(width * dpr))
    const bufferH = Math.max(1, Math.round(height * dpr))
    if (canvas.width !== bufferW || canvas.height !== bufferH) {
      canvas.width = bufferW
      canvas.height = bufferH
    }
    gl.viewport(0, 0, bufferW, bufferH)

    const frame = (program: WebGLProgram) => {
      gl.useProgram(program)
      gl.uniform2f(this.uniform(program, 'uView'), bufferW / dpr, bufferH / dpr)
      gl.uniform3f(this.uniform(program, 'uCamera'), ...camera)
      gl.uniform1f(this.uniform(program, 'uDpr'), dpr)
    }

    frame(this.grid)
    gl.uniform1f(this.uniform(this.grid, 'uStep'), gridStep)
    gl.uniform3f(this.uniform(this.grid, 'uBg'), ...colors.bg)
    gl.uniform3f(this.uniform(this.grid, 'uDot'), ...colors.dot)
    gl.bindVertexArray(this.emptyVao)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    if (this.count === 0) return
    frame(this.rects)
    gl.uniform3f(this.uniform(this.rects, 'uSurface'), ...colors.surface)
    gl.uniform3f(this.uniform(this.rects, 'uHeader'), ...colors.header)
    gl.uniform3f(this.uniform(this.rects, 'uBorder'), ...colors.border)
    gl.uniform3f(this.uniform(this.rects, 'uChanged'), ...colors.changed)
    gl.uniform3f(this.uniform(this.rects, 'uEditing'), ...colors.editing)
    gl.uniform2f(this.uniform(this.rects, 'uRegion'), regionFade.fill, regionFade.border)
    gl.uniform1i(this.uniform(this.rects, 'uLarge'), 1)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.large)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.small)
    gl.bindVertexArray(this.vao)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count)
  }

  private uniform(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    let known = this.uniforms.get(program)
    if (!known) this.uniforms.set(program, (known = new Map()))
    if (!known.has(name)) known.set(name, this.gl.getUniformLocation(program, name))
    return known.get(name) ?? null
  }

  dispose(): void {
    const { gl } = this
    gl.deleteTexture(this.small)
    gl.deleteTexture(this.large)
    gl.deleteBuffer(this.buffer)
    gl.deleteVertexArray(this.vao)
    gl.deleteVertexArray(this.emptyVao)
    gl.deleteProgram(this.grid)
    gl.deleteProgram(this.rects)
  }
}
