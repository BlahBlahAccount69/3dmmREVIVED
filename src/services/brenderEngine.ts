import * as THREE from 'three';
import { Palette256 } from './mbmpDecoder';
import { BRenderMaterialMeta, getBrenderMeta, LoadedBackgroundView } from './threeDmmEngine';

export const BRENDER_WIDTH = 544;
export const BRENDER_HEIGHT = 306;
export const BRENDER_PIXELS = BRENDER_WIDTH * BRENDER_HEIGHT;

// Authentic Argonaut BRender 4x4 ordered dither matrix (drivers/pentprim/dither.c)
const BR_DITHER_4X4 = new Float32Array([
  (13 - 8.5) / 16, (8 - 8.5) / 16, (10 - 8.5) / 16, (3 - 8.5) / 16,
  (1 - 8.5) / 16, (12 - 8.5) / 16, (6 - 8.5) / 16, (15 - 8.5) / 16,
  (4 - 8.5) / 16, (9 - 8.5) / 16, (7 - 8.5) / 16, (14 - 8.5) / 16,
  (16 - 8.5) / 16, (5 - 8.5) / 16, (11 - 8.5) / 16, (2 - 8.5) / 16,
]);

// Authentic BRender default shade count (tools/mkshades/mkshades.c & BRENFUN.CPP)
const SHADE_LEVELS = 64;
const shadeTableCache = new WeakMap<Palette256, Uint8Array>();
const customRampCache = new WeakMap<Palette256, Map<string, Uint8Array>>();

/**
 * Pure Euclidean RGB distance matching Argonaut mkshades.c setEntry8()
 * across active 3DMM SOCPAL+GLCR entries (10..245, plus 255 pure white).
 */
function findNearestPaletteIndex(palette: Palette256, r: number, g: number, b: number): number {
  let bestIdx = 244;
  let bestDist = Infinity;
  for (let i = 10; i <= 245; i++) {
    const o = i * 3;
    const dr = palette[o] - r;
    const dg = palette[o + 1] - g;
    const db = palette[o + 2] - b;
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  const dwR = 255 - r;
  const dwG = 255 - g;
  const dwB = 255 - b;
  if (dwR * dwR + dwG * dwG + dwB * dwB < bestDist) {
    bestIdx = 255;
  }
  return bestIdx;
}

/**
 * Argonaut mkshades.c makeColour() tone curve:
 * - level < 0.75: scales [0..rgb] proportionally by level / 0.75
 * - level >= 0.75: specularly blends [rgb..255] by (level - 0.75) / 0.25
 */
function evalMkshadesLevel(
  cr: number,
  cg: number,
  cb: number,
  level: number
): [number, number, number] {
  if (level < 0.75) {
    const s = level / 0.75;
    return [s * cr, s * cg, s * cb];
  }
  const s = (level - 0.75) / 0.25;
  const inv = 1 - s;
  return [inv * cr + s * 255, inv * cg + s * 255, inv * cb + s * 255];
}

/**
 * Generates the 256x64 index_shade lookup table mapping (shadeRow, sourceTexelIdx) -> SOCPAL+GLCR index,
 * matching MTRL::_ptmapShadeTable in Microsoft 3D Movie Maker and Argonaut mkshades.c.
 * Levels span 0.20..0.82 (0.267x shadow floor -> 1.0x unlit texel at 0.75 -> slight highlight at 0.82),
 * matching the quantized ramps authored in SOCPAL.BMP.
 */
export function getOrBuildShadeTable(palette: Palette256): Uint8Array {
  const cached = shadeTableCache.get(palette);
  if (cached) return cached;

  const table = new Uint8Array(SHADE_LEVELS * 256);
  for (let row = 0; row < SHADE_LEVELS; row++) {
    const level = 0.20 + (row / (SHADE_LEVELS - 1)) * 0.62;
    const rowOff = row * 256;
    for (let idx = 0; idx < 256; idx++) {
      const o = idx * 3;
      const [r, g, b] = evalMkshadesLevel(palette[o], palette[o + 1], palette[o + 2], level);
      table[rowOff + idx] = findNearestPaletteIndex(palette, r, g, b);
    }
  }
  shadeTableCache.set(palette, table);
  return table;
}

function getOrBuildCustomColorRamp(palette: Palette256, rLin: number, gLin: number, bLin: number): Uint8Array {
  let map = customRampCache.get(palette);
  if (!map) {
    map = new Map();
    customRampCache.set(palette, map);
  }
  const rSrgb = Math.round(Math.pow(Math.max(0, Math.min(1, rLin)), 1 / 2.2) * 255);
  const gSrgb = Math.round(Math.pow(Math.max(0, Math.min(1, gLin)), 1 / 2.2) * 255);
  const bSrgb = Math.round(Math.pow(Math.max(0, Math.min(1, bLin)), 1 / 2.2) * 255);
  const key = `${rSrgb}_${gSrgb}_${bSrgb}`;
  const existing = map.get(key);
  if (existing) return existing;

  const ramp = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    const level = 0.20 + (i / 15) * 0.62;
    const [nr, ng, nb] = evalMkshadesLevel(rSrgb, gSrgb, bSrgb, level);
    ramp[i] = findNearestPaletteIndex(palette, nr, ng, nb);
  }
  map.set(key, ramp);
  return ramp;
}

interface LightVec {
  x: number;
  y: number;
  z: number;
  intensity: number;
}

interface ClipVert {
  cx: number;
  cy: number;
  cz: number;
  cw: number;
  u: number;
  v: number;
  lit: number;
}

export class BRenderRasterizer {
  public readonly width = BRENDER_WIDTH;
  public readonly height = BRENDER_HEIGHT;
  public readonly colorIndexBuf = new Uint8Array(BRENDER_PIXELS);
  public readonly depthBuf = new Uint16Array(BRENDER_PIXELS);
  public readonly rgbaOut = new Uint8ClampedArray(BRENDER_PIXELS * 4);

  // Reusable per-vertex transform scratch arrays
  private vCap = 0;
  private vCx = new Float32Array(0);
  private vCy = new Float32Array(0);
  private vCz = new Float32Array(0);
  private vCw = new Float32Array(0);
  private vU = new Float32Array(0);
  private vV = new Float32Array(0);
  private vLit = new Float32Array(0);

  private readonly _projView = new THREE.Matrix4();
  private readonly _mvp = new THREE.Matrix4();
  private readonly _normMat = new THREE.Matrix3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _pos = new THREE.Vector3();
  private readonly _scl = new THREE.Vector3();
  private readonly _boxCorner = new THREE.Vector3();
  private readonly _yellowIndices = new WeakMap<Palette256, number>();

  private readonly _clipIn: ClipVert[] = Array.from({ length: 6 }, () => ({
    cx: 0, cy: 0, cz: 0, cw: 0, u: 0, v: 0, lit: 0,
  }));
  private readonly _clipOut: ClipVert[] = Array.from({ length: 6 }, () => ({
    cx: 0, cy: 0, cz: 0, cw: 0, u: 0, v: 0, lit: 0,
  }));

  private ensureVertCapacity(count: number) {
    if (count <= this.vCap) return;
    this.vCap = Math.max(count, this.vCap * 2, 1024);
    this.vCx = new Float32Array(this.vCap);
    this.vCy = new Float32Array(this.vCap);
    this.vCz = new Float32Array(this.vCap);
    this.vCw = new Float32Array(this.vCap);
    this.vU = new Float32Array(this.vCap);
    this.vV = new Float32Array(this.vCap);
    this.vLit = new Float32Array(this.vCap);
  }

  private getYellowIndex(palette: Palette256): number {
    const cached = this._yellowIndices.get(palette);
    if (cached !== undefined) return cached;
    const idx = findNearestPaletteIndex(palette, 255, 255, 0);
    this._yellowIndices.set(palette, idx);
    return idx;
  }

  private drawLineZTested(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    colorIdx: number
  ) {
    const ix0 = Math.round(x0);
    const iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const steps = Math.max(Math.abs(ix1 - ix0), Math.abs(iy1 - iy0), 1);
    if (steps > 2000) return;

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = Math.round(ix0 + (ix1 - ix0) * t);
      const py = Math.round(iy0 + (iy1 - iy0) * t);
      if (px < 0 || px >= BRENDER_WIDTH || py < 0 || py >= BRENDER_HEIGHT) continue;
      const z16 = Math.max(0, Math.min(32766, Math.round((z0 + (z1 - z0) * t) * 32768)));
      const p = py * BRENDER_WIDTH + px;
      if (z16 <= this.depthBuf[p] + 18) {
        this.colorIndexBuf[p] = colorIdx;
      }
    }
  }

  public renderFrame(
    bgView: LoadedBackgroundView | null,
    camera: THREE.PerspectiveCamera,
    groups: THREE.Object3D[],
    selectionBox?: { visible: boolean; position: THREE.Vector3; scale: THREE.Vector3 } | null
  ): Uint8ClampedArray {
    // 1. Initialize working index & ZBMP 16-bit depth buffers (BWLD::_CleanWorkingBuffers)
    if (bgView?.mbmpIndices && bgView.mbmpIndices.length === BRENDER_PIXELS) {
      this.colorIndexBuf.set(bgView.mbmpIndices);
    } else {
      this.colorIndexBuf.fill(0);
    }
    if (bgView?.zbmpRaw && bgView.zbmpRaw.length === BRENDER_PIXELS) {
      this.depthBuf.set(bgView.zbmpRaw);
    } else {
      this.depthBuf.fill(32767);
    }

    const palette = bgView?.palette;
    if (!palette) {
      this.rgbaOut.fill(0);
      return this.rgbaOut;
    }

    const shadeTable = getOrBuildShadeTable(palette);

    // 2. Build active GLLT directional lights (BR_LIGHT_DIRECT shines along local -Z, so L = +Z)
    const lights: LightVec[] = [];
    if (bgView?.lights && bgView.lights.length > 0) {
      for (const l of bgView.lights) {
        l.matrix.decompose(this._pos, this._quat, this._scl);
        const lx = new THREE.Vector3(0, 0, 1).applyQuaternion(this._quat).normalize();
        lights.push({ x: lx.x, y: lx.y, z: lx.z, intensity: l.intensity });
      }
    } else {
      const def = new THREE.Vector3(0.45, 0.72, 0.52).normalize();
      lights.push({ x: def.x, y: def.y, z: def.z, intensity: 1.0 });
    }

    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    this._projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

    // 3. Rasterize all visible actor, prop, and TDT meshes into 8-bit colorIndexBuf + 16-bit depthBuf
    for (const rootGroup of groups) {
      rootGroup.updateMatrixWorld(true);
      this.traverseAndRender(rootGroup, lights, palette, shadeTable);
    }

    // 4. Optional Z-tested yellow wireframe box while dragging
    if (selectionBox?.visible) {
      const yellowIdx = this.getYellowIndex(palette);
      const px = selectionBox.position.x;
      const py = selectionBox.position.y;
      const pz = selectionBox.position.z;
      const hx = selectionBox.scale.x;
      const hy = selectionBox.scale.y;
      const hz = selectionBox.scale.z;
      const corners: [number, number, number][] = [];
      const cornerSigns = [
        [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
        [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
      ];
      for (const [sx, sy, sz] of cornerSigns) {
        this._boxCorner.set(px + sx * hx, py + sy * hy, pz + sz * hz).project(camera);
        corners.push([
          (this._boxCorner.x * 0.5 + 0.5) * BRENDER_WIDTH,
          (0.5 - this._boxCorner.y * 0.5) * BRENDER_HEIGHT,
          this._boxCorner.z,
        ]);
      }
      const edges = [
        [0, 1], [1, 2], [2, 3], [3, 0],
        [4, 5], [5, 6], [6, 7], [7, 4],
        [0, 4], [1, 5], [2, 6], [3, 7],
      ];
      for (const [a, b] of edges) {
        const ca = corners[a];
        const cb = corners[b];
        if (ca[2] >= -1 && ca[2] < 1 && cb[2] >= -1 && cb[2] < 1) {
          this.drawLineZTested(ca[0], ca[1], Math.max(0, ca[2]), cb[0], cb[1], Math.max(0, cb[2]), yellowIdx);
        }
      }
    }

    // 5. Convert 8-bit SOCPAL+GLCR palette indices to crisp RGBA8 ImageData buffer
    const out = this.rgbaOut;
    const idxBuf = this.colorIndexBuf;
    for (let i = 0; i < BRENDER_PIXELS; i++) {
      const pi = idxBuf[i] * 3;
      const o = i * 4;
      out[o] = palette[pi];
      out[o + 1] = palette[pi + 1];
      out[o + 2] = palette[pi + 2];
      out[o + 3] = 255;
    }

    return out;
  }

  private traverseAndRender(
    obj: THREE.Object3D,
    lights: LightVec[],
    palette: Palette256,
    shadeTable: Uint8Array
  ) {
    if (!obj.visible) return;

    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      this.rasterizeMesh(mesh, lights, palette, shadeTable);
    }

    const children = obj.children;
    for (let i = 0; i < children.length; i++) {
      this.traverseAndRender(children[i], lights, palette, shadeTable);
    }
  }

  private rasterizeMesh(
    mesh: THREE.Mesh,
    lights: LightVec[],
    palette: Palette256,
    shadeTable: Uint8Array
  ) {
    const geo = mesh.geometry;
    const posAttr = geo.getAttribute('position');
    if (!posAttr || posAttr.count === 0) return;

    const normAttr = geo.getAttribute('normal');
    const uvAttr = geo.getAttribute('uv');
    const indexAttr = geo.getIndex();

    const curMat = mesh.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial | undefined;
    const litMat = (mesh.userData?.litMaterial as THREE.MeshStandardMaterial | undefined) || curMat;
    if (!curMat || !litMat) return;

    const brenderMeta = getBrenderMeta(litMat) || getBrenderMeta(curMat);

    const isDoubleSided =
      curMat.side === THREE.DoubleSide ||
      litMat.side === THREE.DoubleSide ||
      Boolean(geo.userData?.isIsolatedInwardShell);

    const tmap = brenderMeta?.tmapRaw ?? null;
    const txxf = brenderMeta?.txxf ?? null;

    // Resolve ramp / custom tint vs textured TMAP mode
    const solidBase = brenderMeta?.indexBase ?? 15;
    const solidRange = brenderMeta?.indexRange ?? 7;
    let customRamp: Uint8Array | null = null;
    const ka = brenderMeta?.ka ?? 0.0;
    const kd = brenderMeta?.kd ?? 1.0;

    const matColor = (curMat as THREE.MeshStandardMaterial).color || (litMat as THREE.MeshStandardMaterial).color;
    const curHex = matColor ? '#' + matColor.getHexString() : '#ffffff';
    if (!tmap) {
      if (!brenderMeta || curHex.toLowerCase() !== brenderMeta.baseColorHex.toLowerCase()) {
        if (matColor) {
          customRamp = getOrBuildCustomColorRamp(palette, matColor.r, matColor.g, matColor.b);
        }
      }
    }

    const vCount = posAttr.count;
    this.ensureVertCapacity(vCount);

    this._mvp.multiplyMatrices(this._projView, mesh.matrixWorld);
    this._normMat.getNormalMatrix(mesh.matrixWorld);

    const m = this._mvp.elements;
    const nm = this._normMat.elements;
    const lCount = lights.length;

    const posArr = posAttr.array as Float32Array;
    const posStride = posAttr.itemSize || 3;
    const normArr = normAttr ? (normAttr.array as Float32Array) : null;
    const uvArr = uvAttr ? (uvAttr.array as Float32Array) : null;

    const vCx = this.vCx;
    const vCy = this.vCy;
    const vCz = this.vCz;
    const vCw = this.vCw;
    const vU = this.vU;
    const vV = this.vV;
    const vLit = this.vLit;

    // Transform & shade every vertex once (Gouraud BR_MATF_LIGHT | BR_MATF_SMOOTH per light8.c)
    for (let i = 0; i < vCount; i++) {
      const pOff = i * posStride;
      const lx = posArr[pOff];
      const ly = posArr[pOff + 1];
      const lz = posArr[pOff + 2];

      vCx[i] = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
      vCy[i] = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
      vCz[i] = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
      vCw[i] = m[3] * lx + m[7] * ly + m[11] * lz + m[15];

      if (uvArr) {
        const uOff = i * 2;
        const uRaw = uvArr[uOff];
        const vRaw = uvArr[uOff + 1];
        if (txxf) {
          vU[i] = txxf.a * uRaw + txxf.c * vRaw + txxf.tx;
          vV[i] = txxf.b * uRaw + txxf.d * vRaw + txxf.ty;
        } else {
          vU[i] = uRaw;
          vV[i] = vRaw;
        }
      } else {
        vU[i] = 0;
        vV[i] = 0;
      }

      if (normArr) {
        const nxL = normArr[pOff];
        const nyL = normArr[pOff + 1];
        const nzL = normArr[pOff + 2];
        let wnx = nm[0] * nxL + nm[3] * nyL + nm[6] * nzL;
        let wny = nm[1] * nxL + nm[4] * nyL + nm[7] * nzL;
        let wnz = nm[2] * nxL + nm[5] * nyL + nm[8] * nzL;
        const nLen = Math.hypot(wnx, wny, wnz);
        if (nLen > 1e-6) {
          const invLen = 1 / nLen;
          wnx *= invLen;
          wny *= invLen;
          wnz *= invLen;
        }
        let intensity = ka;
        for (let li = 0; li < lCount; li++) {
          const lt = lights[li];
          const dot = wnx * lt.x + wny * lt.y + wnz * lt.z;
          if (dot > 0) {
            intensity += dot * kd * lt.intensity;
          }
        }
        vLit[i] = intensity < 0 ? 0 : intensity > 1 ? 1 : intensity;
      } else {
        vLit[i] = 0.7;
      }
    }

    const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(vCount / 3);
    const idxArr = indexAttr ? indexAttr.array : null;

    for (let f = 0; f < triCount; f++) {
      const i0 = idxArr ? idxArr[f * 3] : f * 3;
      const i1 = idxArr ? idxArr[f * 3 + 1] : f * 3 + 1;
      const i2 = idxArr ? idxArr[f * 3 + 2] : f * 3 + 2;

      const cw0 = vCw[i0], cw1 = vCw[i1], cw2 = vCw[i2];
      const cz0 = vCz[i0], cz1 = vCz[i1], cz2 = vCz[i2];

      // Near-plane trivial reject / clip (z + w >= 0)
      const d0 = cz0 + cw0;
      const d1 = cz1 + cw1;
      const d2 = cz2 + cw2;
      if (d0 < 0 && d1 < 0 && d2 < 0) continue;

      if (d0 >= 0 && d1 >= 0 && d2 >= 0 && cw0 > 1e-5 && cw1 > 1e-5 && cw2 > 1e-5) {
        this.rasterizeClippedTri(
          vCx[i0], vCy[i0], cz0, cw0, vU[i0], vV[i0], vLit[i0],
          vCx[i1], vCy[i1], cz1, cw1, vU[i1], vV[i1], vLit[i1],
          vCx[i2], vCy[i2], cz2, cw2, vU[i2], vV[i2], vLit[i2],
          isDoubleSided, tmap, solidBase, solidRange, customRamp, palette, shadeTable
        );
      } else {
        // Clip triangle against near plane (cz + cw >= 0)
        const cIn = this._clipIn;
        const cOut = this._clipOut;
        const idxT = [i0, i1, i2];
        for (let k = 0; k < 3; k++) {
          const vi = idxT[k];
          cIn[k].cx = vCx[vi];
          cIn[k].cy = vCy[vi];
          cIn[k].cz = vCz[vi];
          cIn[k].cw = vCw[vi];
          cIn[k].u = vU[vi];
          cIn[k].v = vV[vi];
          cIn[k].lit = vLit[vi];
        }
        const inLen = 3;
        let outLen = 0;
        for (let k = 0; k < inLen; k++) {
          const cur = cIn[k];
          const nxt = cIn[(k + 1) % inLen];
          const fCur = cur.cz + cur.cw;
          const fNxt = nxt.cz + nxt.cw;
          const inCur = fCur >= 0;
          const inNxt = fNxt >= 0;
          if (inCur && inNxt) {
            const dst = cOut[outLen++];
            dst.cx = nxt.cx; dst.cy = nxt.cy; dst.cz = nxt.cz; dst.cw = nxt.cw;
            dst.u = nxt.u; dst.v = nxt.v; dst.lit = nxt.lit;
          } else if (inCur && !inNxt) {
            const t = fCur / (fCur - fNxt);
            const dst = cOut[outLen++];
            dst.cx = cur.cx + (nxt.cx - cur.cx) * t;
            dst.cy = cur.cy + (nxt.cy - cur.cy) * t;
            dst.cz = cur.cz + (nxt.cz - cur.cz) * t;
            dst.cw = cur.cw + (nxt.cw - cur.cw) * t;
            dst.u = cur.u + (nxt.u - cur.u) * t;
            dst.v = cur.v + (nxt.v - cur.v) * t;
            dst.lit = cur.lit + (nxt.lit - cur.lit) * t;
          } else if (!inCur && inNxt) {
            const t = fCur / (fCur - fNxt);
            const dA = cOut[outLen++];
            dA.cx = cur.cx + (nxt.cx - cur.cx) * t;
            dA.cy = cur.cy + (nxt.cy - cur.cy) * t;
            dA.cz = cur.cz + (nxt.cz - cur.cz) * t;
            dA.cw = cur.cw + (nxt.cw - cur.cw) * t;
            dA.u = cur.u + (nxt.u - cur.u) * t;
            dA.v = cur.v + (nxt.v - cur.v) * t;
            dA.lit = cur.lit + (nxt.lit - cur.lit) * t;

            const dB = cOut[outLen++];
            dB.cx = nxt.cx; dB.cy = nxt.cy; dB.cz = nxt.cz; dB.cw = nxt.cw;
            dB.u = nxt.u; dB.v = nxt.v; dB.lit = nxt.lit;
          }
        }

        if (outLen >= 3) {
          const p0 = cOut[0];
          for (let k = 1; k + 1 < outLen; k++) {
            const p1 = cOut[k];
            const p2 = cOut[k + 1];
            if (p0.cw > 1e-5 && p1.cw > 1e-5 && p2.cw > 1e-5) {
              this.rasterizeClippedTri(
                p0.cx, p0.cy, p0.cz, p0.cw, p0.u, p0.v, p0.lit,
                p1.cx, p1.cy, p1.cz, p1.cw, p1.u, p1.v, p1.lit,
                p2.cx, p2.cy, p2.cz, p2.cw, p2.u, p2.v, p2.lit,
                isDoubleSided, tmap, solidBase, solidRange, customRamp, palette, shadeTable
              );
            }
          }
        }
      }
    }
  }

  private rasterizeClippedTri(
    cx0: number, cy0: number, cz0: number, cw0: number, u0: number, v0: number, l0: number,
    cx1: number, cy1: number, cz1: number, cw1: number, u1: number, v1: number, l1: number,
    cx2: number, cy2: number, cz2: number, cw2: number, u2: number, v2: number, l2: number,
    isDoubleSided: boolean,
    tmap: BRenderMaterialMeta['tmapRaw'],
    solidBase: number,
    solidRange: number,
    customRamp: Uint8Array | null,
    palette: Palette256,
    shadeTable: Uint8Array
  ) {
    const iw0 = 1 / cw0;
    const iw1 = 1 / cw1;
    const iw2 = 1 / cw2;

    const nx0 = cx0 * iw0, ny0 = cy0 * iw0, nz0 = cz0 * iw0;
    const nx1 = cx1 * iw1, ny1 = cy1 * iw1, nz1 = cz1 * iw1;
    const nx2 = cx2 * iw2, ny2 = cy2 * iw2, nz2 = cz2 * iw2;

    // Far-plane & viewport trivial reject
    if (nz0 >= 1 && nz1 >= 1 && nz2 >= 1) return;
    if (nx0 < -1 && nx1 < -1 && nx2 < -1) return;
    if (nx0 > 1 && nx1 > 1 && nx2 > 1) return;
    if (ny0 < -1 && ny1 < -1 && ny2 < -1) return;
    if (ny0 > 1 && ny1 > 1 && ny2 > 1) return;

    const ndcCross = (nx1 - nx0) * (ny2 - ny0) - (ny1 - ny0) * (nx2 - nx0);
    if (!isDoubleSided && ndcCross <= 0) return;
    if (Math.abs(ndcCross) < 1e-10) return;

    let x0 = (nx0 * 0.5 + 0.5) * BRENDER_WIDTH;
    let y0 = (0.5 - ny0 * 0.5) * BRENDER_HEIGHT;
    let x1 = (nx1 * 0.5 + 0.5) * BRENDER_WIDTH;
    let y1 = (0.5 - ny1 * 0.5) * BRENDER_HEIGHT;
    let x2 = (nx2 * 0.5 + 0.5) * BRENDER_WIDTH;
    let y2 = (0.5 - ny2 * 0.5) * BRENDER_HEIGHT;

    let za = nz0, zb = nz1, zc = nz2;
    let iwa = iw0, iwb = iw1, iwc = iw2;
    let ua = u0 * iw0, ub = u1 * iw1, uc = u2 * iw2;
    let va = v0 * iw0, vb = v1 * iw1, vc = v2 * iw2;
    let la = l0, lb = l1, lc = l2;

    // Orient triangle clockwise in downward-Y screen space for uniform positive area
    let area2 = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (area2 < 0) {
      const tx = x1; x1 = x2; x2 = tx;
      const ty = y1; y1 = y2; y2 = ty;
      const tz = zb; zb = zc; zc = tz;
      const tw = iwb; iwb = iwc; iwc = tw;
      const tu = ub; ub = uc; uc = tu;
      const tv = vb; vb = vc; vc = tv;
      const tl = lb; lb = lc; lc = tl;
      area2 = -area2;
    }
    if (area2 < 1e-5) return;

    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(BRENDER_WIDTH - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(BRENDER_HEIGHT - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minX > maxX || minY > maxY) return;

    const invArea = 1 / area2;

    const startPx = minX + 0.5;
    const startPy = minY + 0.5;
    const dx12 = x2 - x1, dy12 = y2 - y1;
    const dx20 = x0 - x2, dy20 = y0 - y2;
    const dx01 = x1 - x0, dy01 = y1 - y0;

    // Top-left edge fill bias so shared edges neither double-shade nor leave gaps
    const bias0 = (dy12 < 0 || (dy12 === 0 && dx12 > 0)) ? 0 : -1e-6;
    const bias1 = (dy20 < 0 || (dy20 === 0 && dx20 > 0)) ? 0 : -1e-6;
    const bias2 = (dy01 < 0 || (dy01 === 0 && dx01 > 0)) ? 0 : -1e-6;

    let rowW0 = dx12 * (startPy - y1) - dy12 * (startPx - x1) + bias0;
    let rowW1 = dx20 * (startPy - y2) - dy20 * (startPx - x2) + bias1;
    let rowW2 = dx01 * (startPy - y0) - dy01 * (startPx - x0) + bias2;

    const stepX0 = -dy12, stepY0 = dx12;
    const stepX1 = -dy20, stepY1 = dx20;
    const stepX2 = -dy01, stepY2 = dx01;

    const colorBuf = this.colorIndexBuf;
    const zBuf = this.depthBuf;

    if (tmap && tmap.type === 3 && tmap.pixels.length > 0) {
      const tw = tmap.width;
      const th = tmap.height;
      const tpix = tmap.pixels;

      for (let py = minY; py <= maxY; py++) {
        let e0 = rowW0;
        let e1 = rowW1;
        let e2 = rowW2;
        const rowOff = py * BRENDER_WIDTH;
        const ditherRow = (py & 3) * 4;

        for (let px = minX; px <= maxX; px++) {
          if (e0 >= 0 && e1 >= 0 && e2 >= 0) {
            const b0 = e0 * invArea;
            const b1 = e1 * invArea;
            const b2 = e2 * invArea;
            const ndcZ = b0 * za + b1 * zb + b2 * zc;
            if (ndcZ >= -1.0 && ndcZ < 1.0) {
              const z16 = ndcZ <= 0 ? 0 : Math.min(32766, Math.round(ndcZ * 32768));
              const p = rowOff + px;
              if (z16 < zBuf[p]) {
                const invW = b0 * iwa + b1 * iwb + b2 * iwc;
                const w = invW > 1e-8 ? 1 / invW : 1;
                const uRaw = (b0 * ua + b1 * ub + b2 * uc) * w;
                const vRaw = (b0 * va + b1 * vb + b2 * vc) * w;
                // Unconditional BRender UV modulo wrap (p_piz.c SETUP_UV / perspzi.h)
                const u = uRaw - Math.floor(uRaw);
                const v = vRaw - Math.floor(vRaw);

                const tx = Math.min(tw - 1, Math.max(0, Math.floor(u * tw)));
                const ty = Math.min(th - 1, Math.max(0, Math.floor(v * th)));
                const texIdx = tpix[ty * tw + tx];

                const lit = b0 * la + b1 * lb + b2 * lc;
                const d = BR_DITHER_4X4[ditherRow + (px & 3)];
                const shadeRow = Math.max(
                  0,
                  Math.min(SHADE_LEVELS - 1, Math.floor(lit * (SHADE_LEVELS - 1) + 0.5 + d))
                );
                zBuf[p] = z16;
                colorBuf[p] = shadeTable[shadeRow * 256 + texIdx];
              }
            }
          }
          e0 += stepX0;
          e1 += stepX1;
          e2 += stepX2;
        }
        rowW0 += stepY0;
        rowW1 += stepY1;
        rowW2 += stepY2;
      }
    } else if (tmap && tmap.rgba && tmap.rgba.length > 0) {
      const tw = tmap.width;
      const th = tmap.height;
      const trgba = tmap.rgba;

      for (let py = minY; py <= maxY; py++) {
        let e0 = rowW0;
        let e1 = rowW1;
        let e2 = rowW2;
        const rowOff = py * BRENDER_WIDTH;
        const ditherRow = (py & 3) * 4;

        for (let px = minX; px <= maxX; px++) {
          if (e0 >= 0 && e1 >= 0 && e2 >= 0) {
            const b0 = e0 * invArea;
            const b1 = e1 * invArea;
            const b2 = e2 * invArea;
            const ndcZ = b0 * za + b1 * zb + b2 * zc;
            if (ndcZ >= -1.0 && ndcZ < 1.0) {
              const z16 = ndcZ <= 0 ? 0 : Math.min(32766, Math.round(ndcZ * 32768));
              const p = rowOff + px;
              if (z16 < zBuf[p]) {
                const invW = b0 * iwa + b1 * iwb + b2 * iwc;
                const w = invW > 1e-8 ? 1 / invW : 1;
                const uRaw = (b0 * ua + b1 * ub + b2 * uc) * w;
                const vRaw = (b0 * va + b1 * vb + b2 * vc) * w;
                const u = uRaw - Math.floor(uRaw);
                const v = vRaw - Math.floor(vRaw);
                const tx = Math.min(tw - 1, Math.max(0, Math.floor(u * tw)));
                const ty = Math.min(th - 1, Math.max(0, Math.floor(v * th)));
                const to = (ty * tw + tx) * 4;
                const level = 0.20 + (b0 * la + b1 * lb + b2 * lc) * 0.62;
                const [rLit, gLit, bLit] = evalMkshadesLevel(trgba[to], trgba[to + 1], trgba[to + 2], level);
                const d = BR_DITHER_4X4[ditherRow + (px & 3)] * 24;
                zBuf[p] = z16;
                colorBuf[p] = findNearestPaletteIndex(
                  palette,
                  Math.max(0, Math.min(255, rLit + d)),
                  Math.max(0, Math.min(255, gLit + d)),
                  Math.max(0, Math.min(255, bLit + d))
                );
              }
            }
          }
          e0 += stepX0;
          e1 += stepX1;
          e2 += stepX2;
        }
        rowW0 += stepY0;
        rowW1 += stepY1;
        rowW2 += stepY2;
      }
    } else if (customRamp) {
      for (let py = minY; py <= maxY; py++) {
        let e0 = rowW0;
        let e1 = rowW1;
        let e2 = rowW2;
        const rowOff = py * BRENDER_WIDTH;
        const ditherRow = (py & 3) * 4;

        for (let px = minX; px <= maxX; px++) {
          if (e0 >= 0 && e1 >= 0 && e2 >= 0) {
            const b0 = e0 * invArea;
            const b1 = e1 * invArea;
            const b2 = e2 * invArea;
            const ndcZ = b0 * za + b1 * zb + b2 * zc;
            if (ndcZ >= -1.0 && ndcZ < 1.0) {
              const z16 = ndcZ <= 0 ? 0 : Math.min(32766, Math.round(ndcZ * 32768));
              const p = rowOff + px;
              if (z16 < zBuf[p]) {
                const lit = b0 * la + b1 * lb + b2 * lc;
                const d = BR_DITHER_4X4[ditherRow + (px & 3)];
                const step = Math.max(0, Math.min(15, Math.floor(lit * 15 + 0.5 + d)));
                zBuf[p] = z16;
                colorBuf[p] = customRamp[step];
              }
            }
          }
          e0 += stepX0;
          e1 += stepX1;
          e2 += stepX2;
        }
        rowW0 += stepY0;
        rowW1 += stepY1;
        rowW2 += stepY2;
      }
    } else {
      // Pure original MTRL 8-color SOCPAL ramp (indexBase .. indexBase + indexRange) + 4x4 Bayer dither
      for (let py = minY; py <= maxY; py++) {
        let e0 = rowW0;
        let e1 = rowW1;
        let e2 = rowW2;
        const rowOff = py * BRENDER_WIDTH;
        const ditherRow = (py & 3) * 4;

        for (let px = minX; px <= maxX; px++) {
          if (e0 >= 0 && e1 >= 0 && e2 >= 0) {
            const b0 = e0 * invArea;
            const b1 = e1 * invArea;
            const b2 = e2 * invArea;
            const ndcZ = b0 * za + b1 * zb + b2 * zc;
            if (ndcZ >= -1.0 && ndcZ < 1.0) {
              const z16 = ndcZ <= 0 ? 0 : Math.min(32766, Math.round(ndcZ * 32768));
              const p = rowOff + px;
              if (z16 < zBuf[p]) {
                const lit = b0 * la + b1 * lb + b2 * lc;
                const d = BR_DITHER_4X4[ditherRow + (px & 3)];
                const step = Math.max(
                  0,
                  Math.min(solidRange, Math.floor(lit * solidRange + 0.5 + d))
                );
                zBuf[p] = z16;
                colorBuf[p] = Math.min(255, solidBase + step);
              }
            }
          }
          e0 += stepX0;
          e1 += stepX1;
          e2 += stepX2;
        }
        rowW0 += stepY0;
        rowW1 += stepY1;
        rowW2 += stepY2;
      }
    }
  }
}
