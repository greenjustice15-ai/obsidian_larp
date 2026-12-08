// Tiny WebGL2 program wrapper with reflection-based uniform setting.

export type UVal = number | boolean | ArrayLike<number>;

export class Program {
  readonly prog: WebGLProgram;
  private uni = new Map<string, { loc: WebGLUniformLocation; type: number; size: number }>();
  private attrs = new Map<string, number>();

  constructor(private gl: WebGL2RenderingContext, vs: string, fs: string, name: string) {
    const v = compile(gl, gl.VERTEX_SHADER, vs, name);
    const f = compile(gl, gl.FRAGMENT_SHADER, fs, name);
    const p = gl.createProgram()!;
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    // Location 0 must be a per-vertex array attribute; fixed so VAOs can be shared.
    for (const a of ["aPos", "aCorner", "aSeg"]) gl.bindAttribLocation(p, 0, a);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`Synapse: link failed (${name}): ${gl.getProgramInfoLog(p)}`);
    }
    gl.deleteShader(v);
    gl.deleteShader(f);
    this.prog = p;
    const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < nu; i++) {
      const info = gl.getActiveUniform(p, i)!;
      const base = info.name.replace(/\[0\]$/, "");
      const loc = gl.getUniformLocation(p, info.name);
      if (loc) this.uni.set(base, { loc, type: info.type, size: info.size });
    }
    const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES) as number;
    for (let i = 0; i < na; i++) {
      const info = gl.getActiveAttrib(p, i)!;
      this.attrs.set(info.name, gl.getAttribLocation(p, info.name));
    }
  }

  attr(name: string): number {
    return this.attrs.get(name) ?? -1;
  }

  use(): void {
    this.gl.useProgram(this.prog);
  }

  set(values: Record<string, UVal | undefined>): void {
    const gl = this.gl;
    for (const k in values) {
      const u = this.uni.get(k);
      const v = values[k];
      if (!u || v === undefined) continue;
      const arr = typeof v === "number" ? null : typeof v === "boolean" ? null : (v as ArrayLike<number>);
      const num = typeof v === "boolean" ? (v ? 1 : 0) : (v as number);
      switch (u.type) {
        case gl.FLOAT:
          if (u.size > 1 && arr) gl.uniform1fv(u.loc, arr as Float32List);
          else gl.uniform1f(u.loc, num);
          break;
        case gl.INT:
        case gl.BOOL:
        case gl.SAMPLER_2D:
          gl.uniform1i(u.loc, num);
          break;
        case gl.FLOAT_VEC2:
          gl.uniform2fv(u.loc, arr as Float32List);
          break;
        case gl.FLOAT_VEC3:
          gl.uniform3fv(u.loc, arr as Float32List);
          break;
        case gl.FLOAT_VEC4:
          gl.uniform4fv(u.loc, arr as Float32List);
          break;
        case gl.FLOAT_MAT4:
          gl.uniformMatrix4fv(u.loc, false, arr as Float32List);
          break;
      }
    }
  }

  dispose(): void {
    this.gl.deleteProgram(this.prog);
  }
}

function compile(gl: WebGL2RenderingContext, type: number, src: string, name: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Synapse: shader compile failed (${name}): ${log}`);
  }
  return s;
}

/** Split a multi-stage file marked with `//@name` lines. */
export function stages(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  let cur = "";
  for (const line of src.split("\n")) {
    const m = /^\/\/@(\w+)/.exec(line);
    if (m) {
      cur = m[1];
      out[cur] = "";
    } else if (cur) {
      out[cur] += line + "\n";
    }
  }
  return out;
}
