import { readStn, readTagReversed, unpackChunkBytes } from './kauaiCodec';

export interface ChunkKid {
  ctg: string;
  cno: number;
  chid: number;
}

export interface ChunkMeta {
  ctg: string;
  cno: number;
  fp: number;
  cb: number;
  flags: number;
  packed: boolean;
  kids: ChunkKid[];
  name: string;
}

async function fetchWithRetry(
  url: string,
  init?: RequestInit,
  attempts = 3
): Promise<Response> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, init);
      if (res.ok || res.status === 206 || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) {
        return res;
      }
      lastErr = new Error(`HTTP ${res.status} fetching ${url}`);
    } catch (err) {
      lastErr = err;
    }
    if (i < attempts - 1) {
      await new Promise((r) => setTimeout(r, 150 * Math.pow(2, i)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function isChn2Header(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 28 &&
    bytes[0] === 0x43 &&
    bytes[1] === 0x48 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x32
  );
}

interface SplitArchiveInfo {
  partSize: number;
  totalSize: number;
  partUrls: string[];
}

function stripUrlQueryAndHash(url: string): string {
  return url.replace(/[?#].*$/, '');
}

function resolveSiblingUrl(baseUrl: string, siblingName: string): string {
  try {
    if (typeof document !== 'undefined' && document.baseURI) {
      return new URL(siblingName, new URL(baseUrl, document.baseURI)).href;
    }
    if (/^https?:\/\//i.test(baseUrl)) {
      return new URL(siblingName, baseUrl).href;
    }
  } catch {
    // fallback below
  }
  const clean = stripUrlQueryAndHash(baseUrl);
  const slash = clean.lastIndexOf('/');
  return slash >= 0 ? `${clean.slice(0, slash + 1)}${siblingName}` : siblingName;
}

function isKnownSplitArchiveUrl(url: string): boolean {
  return /(?:^|\/)(TMPLS\.3CN|BKGDS\.3CN)(?:[?#].*)?$/i.test(url);
}

async function tryLoadSplitArchiveInfo(url: string): Promise<SplitArchiveInfo | null> {
  const manifestUrl = `${stripUrlQueryAndHash(url)}.parts.json`;
  try {
    const res = await fetchWithRetry(manifestUrl, { cache: 'default' }, 2);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      partSize?: number;
      totalSize?: number;
      parts?: string[];
    };
    if (
      !json ||
      typeof json.partSize !== 'number' ||
      typeof json.totalSize !== 'number' ||
      !Array.isArray(json.parts) ||
      json.parts.length === 0
    ) {
      return null;
    }
    return {
      partSize: json.partSize,
      totalSize: json.totalSize,
      partUrls: json.parts.map((p) => resolveSiblingUrl(url, p)),
    };
  } catch {
    return null;
  }
}

/**
 * Browser reader for Microsoft 3D Movie Maker CHN2 chunky archives (.3TH, .3CN, .3MM).
 * Uses cache-busted HTTP Range requests for lazy single-chunk reads and cleanly upgrades to a
 * single deduplicated full-buffer download when preloading or if a static CDN drops/throttles Range requests.
 * Also supports transparent split-part archives (.parts.json + .partN) so every static file stays < 25 MiB.
 */
export class ChunkyFile {
  public readonly url: string | null;
  public readonly chunks: ChunkMeta[] = [];
  private byKey = new Map<string, ChunkMeta>();
  private byCtg = new Map<string, ChunkMeta[]>();
  private fullBuffer: Uint8Array | null = null;
  private chunkCache = new Map<string, Uint8Array>();
  private rawChunkPromises = new Map<string, Promise<Uint8Array>>();
  private pendingFullLoad: Promise<Uint8Array> | null = null;
  private rangeSupported: boolean | null = null;
  private consecutiveRangeFailures = 0;
  private activeRangeCount = 0;
  private rangeWaitQueue: Array<() => void> = [];
  private splitInfo: SplitArchiveInfo | null = null;
  private splitPartCache: Array<Uint8Array | null> | null = null;
  private static readonly MAX_CONCURRENT_RANGE = 8;

  private constructor(url: string | null) {
    this.url = url;
  }

  private async withRangeSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.activeRangeCount >= ChunkyFile.MAX_CONCURRENT_RANGE) {
      await new Promise<void>((resolve) => {
        this.rangeWaitQueue.push(resolve);
      });
    }
    this.activeRangeCount++;
    try {
      return await fn();
    } finally {
      this.activeRangeCount--;
      const next = this.rangeWaitQueue.shift();
      if (next) next();
    }
  }

  private getSplitPartLength(partIdx: number): number {
    if (!this.splitInfo) return 0;
    const { partSize, totalSize, partUrls } = this.splitInfo;
    if (partIdx === partUrls.length - 1) {
      return totalSize - partIdx * partSize;
    }
    return partSize;
  }

  private maybeAssembleSplitFullBuffer(): Uint8Array | null {
    if (!this.splitInfo || !this.splitPartCache) return null;
    if (this.splitPartCache.some((p) => !p)) return null;
    const combined = new Uint8Array(this.splitInfo.totalSize);
    let off = 0;
    for (const part of this.splitPartCache) {
      if (!part) return null;
      combined.set(part, off);
      off += part.length;
    }
    this.fullBuffer = combined;
    this.rangeSupported = false;
    this.splitPartCache = null;
    return combined;
  }

  private async readSplitRange(start: number, length: number, attempts = 3): Promise<Uint8Array | null> {
    if (!this.splitInfo) return null;
    if (this.fullBuffer && start + length <= this.fullBuffer.length) {
      return this.fullBuffer.subarray(start, start + length);
    }

    const { partSize, totalSize, partUrls } = this.splitInfo;
    if (start < 0 || start + length > totalSize) return null;

    const firstPart = Math.floor(start / partSize);
    const lastPart = Math.floor((start + length - 1) / partSize);
    const out = firstPart === lastPart ? null : new Uint8Array(length);
    let outOffset = 0;

    for (let pIdx = firstPart; pIdx <= lastPart; pIdx++) {
      const partGlobalStart = pIdx * partSize;
      const partLen = this.getSplitPartLength(pIdx);
      const localStart = pIdx === firstPart ? start - partGlobalStart : 0;
      const localEnd = pIdx === lastPart ? start + length - 1 - partGlobalStart : partLen - 1;
      const expectedLen = localEnd - localStart + 1;

      const cachedPart = this.splitPartCache?.[pIdx];
      let sliceBytes: Uint8Array | null = null;
      if (cachedPart && localEnd < cachedPart.length) {
        sliceBytes = cachedPart.subarray(localStart, localEnd + 1);
      } else {
        const res = await fetchWithRetry(
          partUrls[pIdx],
          {
            headers: { Range: `bytes=${localStart}-${localEnd}` },
            cache: 'default',
          },
          attempts
        );
        if (res.status === 206) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (bytes.length === expectedLen) {
            sliceBytes = bytes;
          }
        } else if (res.status === 200) {
          const fullPart = new Uint8Array(await res.arrayBuffer());
          if (fullPart.length === partLen) {
            if (!this.splitPartCache) {
              this.splitPartCache = new Array<Uint8Array | null>(partUrls.length).fill(null);
            }
            this.splitPartCache[pIdx] = fullPart;
            this.maybeAssembleSplitFullBuffer();
            sliceBytes = fullPart.subarray(localStart, localEnd + 1);
          }
        } else if (res.status === 416) {
          this.rangeSupported = false;
        }
      }

      if (!sliceBytes) return null;
      if (!out) return sliceBytes;
      out.set(sliceBytes, outOffset);
      outOffset += sliceBytes.length;
    }

    return out;
  }

  public static fromBuffer(buffer: ArrayBuffer | Uint8Array, url: string | null = null): ChunkyFile {
    const cf = new ChunkyFile(url);
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    cf.fullBuffer = bytes;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (sig !== 'CHN2') {
      throw new Error(`Invalid ChunkyFile signature "${sig}" (expected CHN2)`);
    }
    const fpIndex = dv.getInt32(20, true);
    const cbIndex = dv.getInt32(24, true);
    cf.parseIndex(bytes.subarray(fpIndex, fpIndex + cbIndex));
    return cf;
  }

  public static async fromUrl(url: string, preloadWhole = false): Promise<ChunkyFile> {
    const cf = new ChunkyFile(url);

    if (isKnownSplitArchiveUrl(url)) {
      const splitInfo = await tryLoadSplitArchiveInfo(url);
      if (splitInfo) {
        cf.splitInfo = splitInfo;
        cf.splitPartCache = new Array<Uint8Array | null>(splitInfo.partUrls.length).fill(null);
      }
    }

    if (preloadWhole) {
      await cf.loadFullBuffer();
      return cf;
    }

    if (cf.splitInfo) {
      try {
        const headBuf = await cf.readSplitRange(0, 64, 2);
        if (headBuf && isChn2Header(headBuf)) {
          const dv = new DataView(headBuf.buffer, headBuf.byteOffset, headBuf.byteLength);
          const fpIndex = dv.getInt32(20, true);
          const cbIndex = dv.getInt32(24, true);
          const idxBuf = await cf.readSplitRange(fpIndex, cbIndex, 2);
          if (idxBuf && idxBuf.length === cbIndex) {
            cf.rangeSupported = true;
            cf.parseIndex(idxBuf);
            return cf;
          }
        }
      } catch {
        // Fallback to full split-buffer load below
      }
      cf.rangeSupported = false;
      await cf.loadFullBuffer();
      return cf;
    }

    try {
      const headRes = await fetchWithRetry(
        url,
        { headers: { Range: 'bytes=0-63' }, cache: 'default' },
        2
      );
      if (headRes.status === 404) {
        const splitInfo = await tryLoadSplitArchiveInfo(url);
        if (splitInfo) {
          cf.splitInfo = splitInfo;
          cf.splitPartCache = new Array<Uint8Array | null>(splitInfo.partUrls.length).fill(null);
          await cf.loadFullBuffer();
          return cf;
        }
      }
      if (headRes.status === 206) {
        const headBuf = new Uint8Array(await headRes.arrayBuffer());
        if (isChn2Header(headBuf)) {
          const dv = new DataView(headBuf.buffer, headBuf.byteOffset, headBuf.byteLength);
          const fpIndex = dv.getInt32(20, true);
          const cbIndex = dv.getInt32(24, true);
          const idxRes = await fetchWithRetry(
            url,
            {
              headers: { Range: `bytes=${fpIndex}-${fpIndex + cbIndex - 1}` },
              cache: 'default',
            },
            2
          );
          if (idxRes.status === 206) {
            const idxBuf = new Uint8Array(await idxRes.arrayBuffer());
            if (idxBuf.length === cbIndex) {
              cf.rangeSupported = true;
              cf.parseIndex(idxBuf);
              return cf;
            }
          }
        }
      } else if (headRes.status === 200) {
        // Static host returned the full archive instead of 206; parse directly without re-fetching!
        const fullBuf = new Uint8Array(await headRes.arrayBuffer());
        if (isChn2Header(fullBuf)) {
          cf.fullBuffer = fullBuf;
          cf.rangeSupported = false;
          const dv = new DataView(fullBuf.buffer, fullBuf.byteOffset, fullBuf.byteLength);
          const fpIndex = dv.getInt32(20, true);
          const cbIndex = dv.getInt32(24, true);
          cf.parseIndex(fullBuf.subarray(fpIndex, fpIndex + cbIndex));
          return cf;
        }
      }
    } catch {
      // Fallback cleanly to full-buffer load below
    }

    cf.rangeSupported = false;
    await cf.loadFullBuffer();
    return cf;
  }

  public ensureFullBuffer(): Promise<Uint8Array> {
    return this.loadFullBuffer();
  }

  private async loadFullBuffer(): Promise<Uint8Array> {
    if (this.fullBuffer) return this.fullBuffer;
    if (!this.url) throw new Error('ChunkyFile has no URL or buffer');
    if (this.pendingFullLoad) return this.pendingFullLoad;

    const url = this.url;
    const p = (async (): Promise<Uint8Array> => {
      if (this.splitInfo) {
        const { totalSize, partUrls } = this.splitInfo;
        const partBuffers = await Promise.all(
          partUrls.map(async (partUrl, idx) => {
            const cached = this.splitPartCache?.[idx];
            if (cached) return cached;
            const res = await fetchWithRetry(partUrl, undefined, 3);
            if (!res.ok) throw new Error(`Failed to fetch ${partUrl}: ${res.status}`);
            return new Uint8Array(await res.arrayBuffer());
          })
        );
        const buf = new Uint8Array(totalSize);
        let offset = 0;
        for (const pb of partBuffers) {
          buf.set(pb, offset);
          offset += pb.length;
        }
        if (offset !== totalSize || !isChn2Header(buf)) {
          throw new Error(`Invalid split CHN2 archive payload from ${url} (len=${offset}/${totalSize})`);
        }
        this.fullBuffer = buf;
        this.rangeSupported = false;
        this.splitPartCache = null;
        if (this.chunks.length === 0) {
          const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
          const fpIndex = dv.getInt32(20, true);
          const cbIndex = dv.getInt32(24, true);
          this.parseIndex(buf.subarray(fpIndex, fpIndex + cbIndex));
        }
        return buf;
      }

      const res = await fetchWithRetry(url, undefined, 3);
      if (res.status === 404) {
        const splitInfo = await tryLoadSplitArchiveInfo(url);
        if (splitInfo) {
          this.splitInfo = splitInfo;
          this.splitPartCache = new Array<Uint8Array | null>(splitInfo.partUrls.length).fill(null);
          this.pendingFullLoad = null;
          return this.loadFullBuffer();
        }
      }
      if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      if (!isChn2Header(buf)) {
        throw new Error(`Invalid CHN2 archive payload from ${url} (len=${buf.length})`);
      }
      this.fullBuffer = buf;
      this.rangeSupported = false;
      if (this.chunks.length === 0) {
        const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        const fpIndex = dv.getInt32(20, true);
        const cbIndex = dv.getInt32(24, true);
        this.parseIndex(buf.subarray(fpIndex, fpIndex + cbIndex));
      }
      return buf;
    })().catch((err) => {
      this.pendingFullLoad = null;
      throw err;
    });

    this.pendingFullLoad = p;
    return p;
  }

  private parseIndex(idxBytes: Uint8Array) {
    if (this.chunks.length > 0) return;
    const dv = new DataView(idxBytes.buffer, idxBytes.byteOffset, idxBytes.byteLength);
    const ilocMac = dv.getInt32(4, true);
    const bvMac = dv.getInt32(8, true);
    const dataBase = 20;
    const locBase = dataBase + bvMac;

    for (let i = 0; i < ilocMac; i++) {
      const bv = dv.getInt32(locBase + i * 8, true);
      const cbItem = dv.getInt32(locBase + i * 8 + 4, true);
      const off = dataBase + bv;

      const ctg = readTagReversed(idxBytes, off);
      const cno = dv.getUint32(off + 4, true);
      const fp = dv.getInt32(off + 8, true);
      const luGrf = dv.getUint32(off + 12, true);
      const flags = luGrf & 0xff;
      const cb = luGrf >>> 8;
      const ckid = dv.getUint16(off + 16, true);

      const kids: ChunkKid[] = [];
      for (let k = 0; k < ckid; k++) {
        const ko = off + 20 + k * 12;
        kids.push({
          ctg: readTagReversed(idxBytes, ko),
          cno: dv.getUint32(ko + 4, true),
          chid: dv.getUint32(ko + 8, true),
        });
      }

      const nameOff = off + 20 + ckid * 12;
      const name = readStn(idxBytes, nameOff, off + cbItem);

      const meta: ChunkMeta = {
        ctg,
        cno,
        fp,
        cb,
        flags,
        packed: (flags & 0x04) !== 0,
        kids,
        name,
      };
      this.chunks.push(meta);
      this.byKey.set(`${ctg}:${cno}`, meta);
      let arr = this.byCtg.get(ctg);
      if (!arr) {
        arr = [];
        this.byCtg.set(ctg, arr);
      }
      arr.push(meta);
    }
  }

  public getChunkMeta(ctg: string, cno: number): ChunkMeta | undefined {
    return this.byKey.get(`${ctg}:${cno >>> 0}`);
  }

  public getChunksByType(ctg: string): ChunkMeta[] {
    return this.byCtg.get(ctg) || [];
  }

  public findKid(parent: ChunkMeta, ctg: string, chid?: number): ChunkMeta | undefined {
    const kid = parent.kids.find(
      (k) => k.ctg === ctg && (chid === undefined || k.chid === (chid >>> 0))
    );
    if (!kid) return undefined;
    return this.getChunkMeta(kid.ctg, kid.cno);
  }

  public findKids(parent: ChunkMeta, ctg: string): { kid: ChunkKid; meta: ChunkMeta }[] {
    const res: { kid: ChunkKid; meta: ChunkMeta }[] = [];
    for (const kid of parent.kids) {
      if (kid.ctg === ctg) {
        const meta = this.getChunkMeta(kid.ctg, kid.cno);
        if (meta) res.push({ kid, meta });
      }
    }
    return res;
  }

  public async readRawChunk(ctg: string, cno: number): Promise<Uint8Array> {
    const key = `${ctg}:${cno >>> 0}`;
    const meta = this.getChunkMeta(ctg, cno);
    if (!meta) throw new Error(`Missing chunk ${key} in ${this.url || 'buffer'}`);

    if (this.fullBuffer) {
      return this.fullBuffer.subarray(meta.fp, meta.fp + meta.cb);
    }

    if (this.pendingFullLoad) {
      const buf = await this.pendingFullLoad;
      return buf.subarray(meta.fp, meta.fp + meta.cb);
    }

    const existing = this.rawChunkPromises.get(key);
    if (existing) return existing;

    const job = (async (): Promise<Uint8Array> => {
      if (this.rangeSupported && this.url) {
        try {
          const rangeData = await this.withRangeSlot(async () => {
            if (this.fullBuffer && meta.fp + meta.cb <= this.fullBuffer.length) {
              return this.fullBuffer.subarray(meta.fp, meta.fp + meta.cb);
            }
            if (this.splitInfo) {
              const bytes = await this.readSplitRange(meta.fp, meta.cb, 3);
              if (bytes) {
                this.consecutiveRangeFailures = 0;
                return bytes;
              }
              return null;
            }
            const res = await fetchWithRetry(
              this.url!,
              {
                headers: { Range: `bytes=${meta.fp}-${meta.fp + meta.cb - 1}` },
                cache: 'default',
              },
              3
            );
            if (res.status === 206) {
              const bytes = new Uint8Array(await res.arrayBuffer());
              if (bytes.length === meta.cb) {
                this.consecutiveRangeFailures = 0;
                return bytes;
              }
            } else if (res.status === 200) {
              const fullBuf = new Uint8Array(await res.arrayBuffer());
              if (isChn2Header(fullBuf) && meta.fp + meta.cb <= fullBuf.length) {
                this.fullBuffer = fullBuf;
                this.rangeSupported = false;
                return fullBuf.subarray(meta.fp, meta.fp + meta.cb);
              }
            } else if (res.status === 416) {
              this.rangeSupported = false;
            }
            return null;
          });
          if (rangeData) return rangeData;
        } catch {
          // Transient Range socket/HTTP error handled below
        }
        this.consecutiveRangeFailures++;
        if (this.consecutiveRangeFailures >= 4) {
          this.rangeSupported = false;
        } else {
          // Single retry directly via Range before giving up on Range for the whole archive
          try {
            const retryBytes = await this.withRangeSlot(async () => {
              if (this.splitInfo) {
                const bytes = await this.readSplitRange(meta.fp, meta.cb, 2);
                if (bytes) {
                  this.consecutiveRangeFailures = 0;
                  return bytes;
                }
                return null;
              }
              const res = await fetchWithRetry(
                this.url!,
                {
                  headers: { Range: `bytes=${meta.fp}-${meta.fp + meta.cb - 1}` },
                  cache: 'default',
                },
                2
              );
              if (res.status === 206) {
                const bytes = new Uint8Array(await res.arrayBuffer());
                if (bytes.length === meta.cb) {
                  this.consecutiveRangeFailures = 0;
                  return bytes;
                }
              }
              return null;
            });
            if (retryBytes) return retryBytes;
          } catch {
            // fall through to full-buffer fallback
          }
          this.rangeSupported = false;
        }
      }

      const buf = await this.loadFullBuffer();
      return buf.subarray(meta.fp, meta.fp + meta.cb);
    })().finally(() => {
      this.rawChunkPromises.delete(key);
    });

    this.rawChunkPromises.set(key, job);
    return job;
  }

  public async readChunk(ctg: string, cno: number): Promise<Uint8Array> {
    const key = `${ctg}:${cno >>> 0}`;
    const cached = this.chunkCache.get(key);
    if (cached) return cached;

    const meta = this.getChunkMeta(ctg, cno);
    if (!meta) throw new Error(`Missing chunk ${key}`);

    const raw = await this.readRawChunk(ctg, cno);
    const unpacked = unpackChunkBytes(raw, meta.packed);
    this.chunkCache.set(key, unpacked);
    return unpacked;
  }
}

const openArchivePromises = new Map<string, Promise<ChunkyFile>>();

export async function getArchive(path: string, preloadWhole = false): Promise<ChunkyFile> {
  let p = openArchivePromises.get(path);
  if (!p) {
    p = ChunkyFile.fromUrl(path, preloadWhole).catch((err) => {
      openArchivePromises.delete(path);
      throw err;
    });
    openArchivePromises.set(path, p);
  }
  const cf = await p;
  if (preloadWhole) {
    await cf.ensureFullBuffer();
  }
  return cf;
}
