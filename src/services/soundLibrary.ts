import { ChunkyFile, getArchive } from './chunkyParser';
import { ImportedAudioCue } from '../types/movie';
import { midiPlayer } from './midiPlayer';
import { assetUrl } from '../utils/assetUrl';

export interface CatalogSoundItem {
  cno: number;
  msndCno: number;
  name: string;
  category: 'sfx' | 'music' | 'speech';
  isMidi: boolean;
  isStopper?: boolean;
  sampleFile?: string;
  midiFileUrl?: string;
  onlineDataUrl?: string;
  onlineUrl?: string;
  sourceLabel?: string;
}

export interface ValidatedAudioImportResult {
  name: string;
  category: 'sfx' | 'speech' | 'music';
  audioData: string;
  midiData?: string;
  isMidi: boolean;
}

export interface Sapi4VoicePreset {
  id: string;
  label: string;
  minPitch: number;
  maxPitch: number;
  defPitch: number;
  minSpeed: number;
  maxSpeed: number;
  defSpeed: number;
}

export const SAPI4_VOICES: Sapi4VoicePreset[] = [
  { id: 'Sam', label: 'Microsoft Sam', minPitch: 50, maxPitch: 200, defPitch: 100, minSpeed: 30, maxSpeed: 450, defSpeed: 150 },
  { id: 'Mike', label: 'Microsoft Mike', minPitch: 84, maxPitch: 338, defPitch: 112, minSpeed: 30, maxSpeed: 510, defSpeed: 170 },
  { id: 'Mary', label: 'Microsoft Mary', minPitch: 84, maxPitch: 338, defPitch: 169, minSpeed: 30, maxSpeed: 510, defSpeed: 170 },
  { id: 'Adult Male #1, American English (TruVoice)', label: 'Adult Male #1 (TruVoice)', minPitch: 50, maxPitch: 400, defPitch: 50, minSpeed: 50, maxSpeed: 250, defSpeed: 150 },
  { id: 'Adult Female #1, American English (TruVoice)', label: 'Adult Female #1 (TruVoice)', minPitch: 50, maxPitch: 400, defPitch: 200, minSpeed: 50, maxSpeed: 250, defSpeed: 150 },
  { id: 'Adult Male #3, American English (TruVoice)', label: 'Adult Male #3 (TruVoice)', minPitch: 50, maxPitch: 400, defPitch: 110, minSpeed: 50, maxSpeed: 250, defSpeed: 150 },
  { id: 'Adult Female #2, American English (TruVoice)', label: 'Adult Female #2 (TruVoice)', minPitch: 50, maxPitch: 400, defPitch: 225, minSpeed: 50, maxSpeed: 250, defSpeed: 155 },
  { id: 'Adult Male #4, American English (TruVoice)', label: 'Adult Male #4 (TruVoice)', minPitch: 50, maxPitch: 400, defPitch: 90, minSpeed: 50, maxSpeed: 250, defSpeed: 145 },
  { id: 'Adult Male #5, American English (TruVoice)', label: 'Adult Male #5 (TruVoice)', minPitch: 50, maxPitch: 400, defPitch: 130, minSpeed: 50, maxSpeed: 250, defSpeed: 155 },
  { id: 'Adult Male #6, American English (TruVoice)', label: 'Adult Male #6 (TruVoice)', minPitch: 50, maxPitch: 400, defPitch: 100, minSpeed: 50, maxSpeed: 250, defSpeed: 145 },
  { id: 'Adult Male #7, American English (TruVoice)', label: 'Adult Male #7 (TruVoice)', minPitch: 50, maxPitch: 400, defPitch: 150, minSpeed: 50, maxSpeed: 250, defSpeed: 160 },
  { id: 'Adult Male #8, American English (TruVoice)', label: 'Adult Male #8 (TruVoice)', minPitch: 50, maxPitch: 400, defPitch: 80, minSpeed: 50, maxSpeed: 250, defSpeed: 140 },
  { id: 'Mary in Space', label: 'Mary in Space', minPitch: 84, maxPitch: 338, defPitch: 169, minSpeed: 30, maxSpeed: 510, defSpeed: 170 },
  { id: 'Mary in Hall', label: 'Mary in Hall', minPitch: 84, maxPitch: 338, defPitch: 169, minSpeed: 30, maxSpeed: 510, defSpeed: 170 },
  { id: 'Mary in Stadium', label: 'Mary in Stadium', minPitch: 84, maxPitch: 338, defPitch: 169, minSpeed: 30, maxSpeed: 510, defSpeed: 170 },
  { id: 'Mary (for Telephone)', label: 'Mary (for Telephone)', minPitch: 84, maxPitch: 338, defPitch: 169, minSpeed: 30, maxSpeed: 510, defSpeed: 170 },
  { id: 'Mike in Space', label: 'Mike in Space', minPitch: 84, maxPitch: 338, defPitch: 112, minSpeed: 30, maxSpeed: 510, defSpeed: 170 },
  { id: 'Mike in Hall', label: 'Mike in Hall', minPitch: 84, maxPitch: 338, defPitch: 112, minSpeed: 30, maxSpeed: 510, defSpeed: 170 },
  { id: 'Mike in Stadium', label: 'Mike in Stadium', minPitch: 84, maxPitch: 338, defPitch: 112, minSpeed: 30, maxSpeed: 510, defSpeed: 170 },
  { id: 'Mike (for Telephone)', label: 'Mike (for Telephone)', minPitch: 84, maxPitch: 338, defPitch: 112, minSpeed: 30, maxSpeed: 510, defSpeed: 170 },
  { id: 'Adult Male #2, American English (TruVoice)', label: 'Adult Male #2 / Bonzi (TruVoice)', minPitch: 50, maxPitch: 400, defPitch: 140, minSpeed: 50, maxSpeed: 250, defSpeed: 157 },
];

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function synthesizeSapi4Tts(params: {
  text: string;
  voice?: string;
  pitch?: number;
  speed?: number;
}): Promise<{ audioData: string; voice: string; pitch: number; speed: number }> {
  const cleanText = String(params.text || '').trim().slice(0, 280);
  if (!cleanText) {
    throw new Error('TTS text is required.');
  }

  let serverStatus = 0;
  try {
    const res = await fetch('/api/tts/sapi4', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    serverStatus = res.status;
    const isJson = /application\/json/i.test(res.headers.get('content-type') || '');
    const payload = isJson
      ? ((await res.json().catch(() => ({}))) as {
          audioData?: string;
          voice?: string;
          pitch?: number;
          speed?: number;
          error?: string;
        })
      : {};
    if (res.ok && payload.audioData) {
      return {
        audioData: payload.audioData,
        voice: payload.voice || params.voice || 'Sam',
        pitch: payload.pitch ?? params.pitch ?? 100,
        speed: payload.speed ?? params.speed ?? 150,
      };
    }
    if (res.status !== 404 && res.status !== 405 && isJson && payload.error) {
      throw new Error(payload.error);
    }
  } catch (err) {
    if (serverStatus && serverStatus !== 404 && serverStatus !== 405) {
      throw err;
    }
  }

  // Static-host fallback (no /api server, e.g., GitHub Pages)
  const preset =
    SAPI4_VOICES.find((v) => v.id.toLowerCase() === (params.voice || '').trim().toLowerCase()) ||
    SAPI4_VOICES[0];
  const voice = preset.id;
  const pitch = Math.round(
    Math.max(preset.minPitch, Math.min(preset.maxPitch, params.pitch ?? preset.defPitch))
  );
  const speed = Math.round(
    Math.max(preset.minSpeed, Math.min(preset.maxSpeed, params.speed ?? preset.defSpeed))
  );
  const url =
    `https://www.tetyys.com/SAPI4/SAPI4?text=${encodeURIComponent(cleanText)}` +
    `&voice=${encodeURIComponent(voice)}&pitch=${pitch}&speed=${speed}`;
  const direct = await fetch(url);
  if (!direct.ok) {
    throw new Error(`SAPI4 TTS fallback failed (${direct.status}).`);
  }
  const bytes = new Uint8Array(await direct.arrayBuffer());
  if (bytes.length < 44 || bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46) {
    throw new Error('SAPI4 TTS fallback returned invalid WAV audio.');
  }
  return {
    audioData: `data:audio/wav;base64,${uint8ToBase64(bytes)}`,
    voice,
    pitch,
    speed,
  };
}

const MS_ADPCM_ADAPTATION = [
  230, 230, 230, 230, 307, 409, 512, 614,
  768, 614, 512, 409, 307, 230, 230, 230,
];

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(dataUrlOrB64: string): Uint8Array {
  const b64 = dataUrlOrB64.includes(',') ? dataUrlOrB64.split(',')[1] : dataUrlOrB64;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeMsAdpcmSamples(
  bytes: Uint8Array,
  dv: DataView,
  fmtOffset: number,
  dataOffset: number,
  dataSize: number
): { channels: number; sampleRate: number; finalLen: number; outChannels: Float32Array[] } | null {
  const channels = Math.max(1, Math.min(2, dv.getUint16(fmtOffset + 2, true)));
  const sampleRate = dv.getUint32(fmtOffset + 4, true) || 22050;
  const blockAlign = dv.getUint16(fmtOffset + 12, true) || 512;
  const samplesPerBlock = dv.getUint16(fmtOffset + 18, true) || 1012;
  const nCoeff = Math.min(64, dv.getUint16(fmtOffset + 20, true));

  const coeff1: number[] = [];
  const coeff2: number[] = [];
  for (let i = 0; i < nCoeff; i++) {
    coeff1.push(dv.getInt16(fmtOffset + 22 + i * 4, true));
    coeff2.push(dv.getInt16(fmtOffset + 22 + i * 4 + 2, true));
  }
  if (coeff1.length === 0) return null;

  const numBlocks = Math.ceil(dataSize / blockAlign);
  const maxSamples = numBlocks * samplesPerBlock;
  const outChannels = Array.from({ length: channels }, () => new Float32Array(maxSamples));
  let totalOut = 0;

  for (let b = 0; b < numBlocks; b++) {
    const bStart = dataOffset + b * blockAlign;
    const bEnd = Math.min(dataOffset + dataSize, bStart + blockAlign);
    if (bEnd - bStart < 7 * channels) break;

    let p = bStart;
    const bPredictor: number[] = [];
    const delta: number[] = [];
    const samp1: number[] = [];
    const samp2: number[] = [];

    for (let ch = 0; ch < channels; ch++) bPredictor.push(Math.min(coeff1.length - 1, bytes[p++]));
    for (let ch = 0; ch < channels; ch++) {
      delta.push(dv.getInt16(p, true));
      p += 2;
    }
    for (let ch = 0; ch < channels; ch++) {
      samp1.push(dv.getInt16(p, true));
      p += 2;
    }
    for (let ch = 0; ch < channels; ch++) {
      samp2.push(dv.getInt16(p, true));
      p += 2;
    }

    let outIdx = totalOut;
    for (let ch = 0; ch < channels; ch++) {
      outChannels[ch][outIdx] = samp2[ch] / 32768;
      if (outIdx + 1 < maxSamples) outChannels[ch][outIdx + 1] = samp1[ch] / 32768;
    }
    outIdx += 2;

    let ch = 0;
    while (p < bEnd && outIdx < totalOut + samplesPerBlock && outIdx < maxSamples) {
      const byteVal = bytes[p++];
      for (const shift of [4, 0]) {
        const nibbleUnsigned = (byteVal >> shift) & 0x0f;
        const nibbleSigned = nibbleUnsigned >= 8 ? nibbleUnsigned - 16 : nibbleUnsigned;
        const idx = bPredictor[ch];
        let pred = Math.trunc((samp1[ch] * coeff1[idx] + samp2[ch] * coeff2[idx]) / 256);
        pred += nibbleSigned * delta[ch];
        pred = Math.max(-32768, Math.min(32767, pred));
        samp2[ch] = samp1[ch];
        samp1[ch] = pred;
        delta[ch] = Math.max(16, Math.trunc((MS_ADPCM_ADAPTATION[nibbleUnsigned] * delta[ch]) / 256));
        outChannels[ch][outIdx] = pred / 32768;

        ch++;
        if (ch >= channels) {
          ch = 0;
          outIdx++;
        }
        if (outIdx >= totalOut + samplesPerBlock || outIdx >= maxSamples) break;
      }
    }
    totalOut = outIdx;
  }

  const finalLen = Math.max(1, totalOut);
  const fadeSamples = Math.min(32, Math.floor(finalLen / 8));
  if (fadeSamples > 2) {
    for (let ch = 0; ch < channels; ch++) {
      const buf = outChannels[ch];
      for (let i = 0; i < fadeSamples; i++) {
        const w = (i + 1) / fadeSamples;
        buf[i] *= w;
        buf[finalLen - 1 - i] *= w;
      }
    }
  }

  return { channels, sampleRate, finalLen, outChannels };
}

function encodeFloatChannelsToPcm16WavBytes(
  outChannels: Float32Array[],
  finalLen: number,
  sampleRate: number
): Uint8Array {
  const numChannels = outChannels.length;
  const dataSize = finalLen * numChannels * 2;
  const out = new Uint8Array(44 + dataSize);
  const dv = new DataView(out.buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  dv.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, numChannels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * numChannels * 2, true);
  dv.setUint16(32, numChannels * 2, true);
  dv.setUint16(34, 16, true);
  writeStr(36, 'data');
  dv.setUint32(40, dataSize, true);

  let p = 44;
  for (let i = 0; i < finalLen; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const s = Math.max(-1, Math.min(1, outChannels[ch][i] ?? 0));
      dv.setInt16(p, Math.round(s * 32767), true);
      p += 2;
    }
  }
  return out;
}

/**
 * Converts raw RIFF WAV bytes (PCM or MS-ADPCM) directly to a browser-playable PCM WAV DataURL
 * purely in JS without requiring AudioContext unlock or FileReader.
 */
function wavBytesToDataUrlSync(bytes: Uint8Array): string {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 44) return `data:audio/wav;base64,${bytesToBase64(bytes)}`;
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (riff !== 'RIFF') return `data:audio/wav;base64,${bytesToBase64(bytes)}`;

  let off = 12;
  let fmtOffset = -1;
  let fmtSize = 0;
  let dataOffset = -1;
  let dataSize = 0;
  while (off + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
    const size = dv.getUint32(off + 4, true);
    if (id === 'fmt ') {
      fmtOffset = off + 8;
      fmtSize = size;
    } else if (id === 'data') {
      dataOffset = off + 8;
      dataSize = Math.min(size, bytes.length - dataOffset);
    }
    off += 8 + size + (size & 1);
  }

  if (fmtOffset >= 0 && dataOffset >= 0) {
    const formatTag = dv.getUint16(fmtOffset, true);
    if (formatTag === 2 && fmtSize >= 22) {
      const decoded = decodeMsAdpcmSamples(bytes, dv, fmtOffset, dataOffset, dataSize);
      if (decoded) {
        const pcmBytes = encodeFloatChannelsToPcm16WavBytes(
          decoded.outChannels,
          decoded.finalLen,
          decoded.sampleRate
        );
        return `data:audio/wav;base64,${bytesToBase64(pcmBytes)}`;
      }
    }
  }
  return `data:audio/wav;base64,${bytesToBase64(bytes)}`;
}

function decodePcmWavSync(
  ctx: AudioContext,
  bytes: Uint8Array,
  dv: DataView,
  fmtOffset: number,
  dataOffset: number,
  dataSize: number
): AudioBuffer | null {
  const formatTag = dv.getUint16(fmtOffset, true);
  if (formatTag !== 1) return null;
  const channels = Math.max(1, Math.min(2, dv.getUint16(fmtOffset + 2, true)));
  const sampleRate = Math.max(4000, Math.min(192000, dv.getUint32(fmtOffset + 4, true) || 11025));
  const bitsPerSample = dv.getUint16(fmtOffset + 14, true);
  if (bitsPerSample !== 8 && bitsPerSample !== 16) return null;
  const bytesPerSample = bitsPerSample / 8;
  const frameSize = channels * bytesPerSample;
  const numFrames = Math.floor(dataSize / frameSize);
  if (numFrames <= 0) return null;

  const audioBuffer = ctx.createBuffer(channels, numFrames, sampleRate);
  for (let ch = 0; ch < channels; ch++) {
    const chBuf = audioBuffer.getChannelData(ch);
    let p = dataOffset + ch * bytesPerSample;
    if (bitsPerSample === 8) {
      for (let i = 0; i < numFrames; i++) {
        chBuf[i] = (bytes[p] - 128) / 128;
        p += frameSize;
      }
    } else {
      for (let i = 0; i < numFrames; i++) {
        chBuf[i] = dv.getInt16(p, true) / 32768;
        p += frameSize;
      }
    }
  }
  return audioBuffer;
}

/**
 * Decodes Microsoft ADPCM (wFormatTag = 2) or standard 8/16-bit PCM RIFF WAV files
 * from SNDS.3CN / public/3dmm/sound into Web Audio API AudioBuffer.
 */
function decodeWavBytesToAudioBuffer(
  ctx: AudioContext,
  bytes: Uint8Array
): Promise<AudioBuffer> | AudioBuffer {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (riff !== 'RIFF') {
    return ctx.decodeAudioData(toArrayBuffer(bytes));
  }

  let off = 12;
  let fmtOffset = -1;
  let fmtSize = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (off + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
    const size = dv.getUint32(off + 4, true);
    if (id === 'fmt ') {
      fmtOffset = off + 8;
      fmtSize = size;
    } else if (id === 'data') {
      dataOffset = off + 8;
      dataSize = Math.min(size, bytes.length - dataOffset);
    }
    off += 8 + size + (size & 1);
  }

  if (fmtOffset < 0 || dataOffset < 0) {
    return ctx.decodeAudioData(toArrayBuffer(bytes));
  }

  const formatTag = dv.getUint16(fmtOffset, true);
  if (formatTag === 1 && fmtSize >= 16) {
    const pcmBuf = decodePcmWavSync(ctx, bytes, dv, fmtOffset, dataOffset, dataSize);
    if (pcmBuf) return pcmBuf;
  }

  if (formatTag !== 2 || fmtSize < 22) {
    return ctx.decodeAudioData(toArrayBuffer(bytes));
  }

  const decoded = decodeMsAdpcmSamples(bytes, dv, fmtOffset, dataOffset, dataSize);
  if (!decoded) {
    return ctx.decodeAudioData(toArrayBuffer(bytes));
  }

  const audioBuffer = ctx.createBuffer(decoded.channels, decoded.finalLen, decoded.sampleRate);
  for (let ch = 0; ch < decoded.channels; ch++) {
    const channelData = new Float32Array(decoded.finalLen);
    channelData.set(decoded.outChannels[ch].subarray(0, decoded.finalLen));
    audioBuffer.copyToChannel(channelData, ch);
  }
  return audioBuffer;
}

class Sound3DMMManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private wavRawCache = new Map<string, Promise<Uint8Array | null>>();
  private wavUrlCache = new Map<string, Promise<AudioBuffer | null>>();
  private msndBufferCache = new Map<number, Promise<AudioBuffer | null>>();
  private msndMidsCache = new Map<number, Promise<Uint8Array | null>>();
  private sampleArchiveCache = new Map<string, Promise<ChunkyFile>>();
  private catalogPromise: Promise<CatalogSoundItem[]> | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeUiSource: AudioBufferSourceNode | null = null;
  private activeSfxSources = new Set<AudioBufferSourceNode>();
  private activeSfxOnlySources = new Set<AudioBufferSourceNode>();
  private activeSpeechSources = new Set<AudioBufferSourceNode>();
  private activeMusicWavSources = new Set<AudioBufferSourceNode>();
  private activeLoopSfxSources = new Set<AudioBufferSourceNode>();
  private activeHtmlAudios = new Set<{ audio: HTMLAudioElement; category: 'sfx' | 'speech' | 'music' }>();
  private activeBlockingVoices = new Map<string, { startedAt: number; expectedEndAt: number }>();
  private clearAudio = false;

  public setClearAudio(enabled: boolean) {
    this.clearAudio = Boolean(enabled);
  }

  public getClearAudio(): boolean {
    return this.clearAudio;
  }

  public markPendingVoice(id: string, maxWaitMs = 25000) {
    const now = performance.now();
    this.activeBlockingVoices.set(id, { startedAt: now, expectedEndAt: now + maxWaitMs });
  }

  public clearPendingVoice(id: string) {
    this.activeBlockingVoices.delete(id);
  }

  public isWaitingForVoice(): boolean {
    if (this.activeBlockingVoices.size === 0) return false;
    const now = performance.now();
    for (const [id, info] of this.activeBlockingVoices.entries()) {
      if (now >= info.expectedEndAt || now - info.startedAt > 30000) {
        this.activeBlockingVoices.delete(id);
      }
    }
    return this.activeBlockingVoices.size > 0;
  }

  private ensureCtx(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -8;
      comp.ratio.value = 4;
      comp.attack.value = 0.002;
      comp.release.value = 0.08;
      const gain = this.ctx.createGain();
      gain.gain.value = 0.72;
      gain.connect(comp);
      comp.connect(this.ctx.destination);
      this.masterGain = gain;
    }
    return this.ctx;
  }

  private async ensureReadyCtx(): Promise<AudioContext> {
    const ctx = this.ensureCtx();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // ignore
      }
    }
    return ctx;
  }

  private getOutputNode(ctx: AudioContext): AudioNode {
    return this.masterGain || ctx.destination;
  }

  private connectSourceWithClarity(
    ctx: AudioContext,
    src: AudioNode,
    bufferSampleRate: number
  ) {
    const out = this.getOutputNode(ctx);
    if (!this.clearAudio) {
      src.connect(out);
      return;
    }

    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 75;
    highpass.Q.value = 0.707;

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2450;
    presence.Q.value = 1.0;
    presence.gain.value = 3.5;

    const toneFilter = ctx.createBiquadFilter();
    if (bufferSampleRate > 0 && bufferSampleRate <= 16000) {
      toneFilter.type = 'lowpass';
      toneFilter.frequency.value = 4800;
      toneFilter.Q.value = 0.707;
    } else {
      toneFilter.type = 'highshelf';
      toneFilter.frequency.value = 6500;
      toneFilter.gain.value = 2.5;
    }

    const clarityGain = ctx.createGain();
    clarityGain.gain.value = 1.18;

    src.connect(highpass);
    highpass.connect(presence);
    presence.connect(toneFilter);
    toneFilter.connect(clarityGain);
    clarityGain.connect(out);
  }

  public preloadUiWavs(filenames: string[]) {
    for (const filename of filenames) {
      if (!this.wavRawCache.has(filename)) {
        const p = (async () => {
          const urls = [assetUrl(`3dmm/sound/${filename}`), assetUrl(`3dmm/shared_sound/${filename}`)];
          for (const url of urls) {
            try {
              const res = await fetch(url);
              if (!res.ok) continue;
              const bytes = new Uint8Array(await res.arrayBuffer());
              if (
                bytes.length >= 12 &&
                bytes[0] === 0x52 &&
                bytes[1] === 0x49 &&
                bytes[2] === 0x46 &&
                bytes[3] === 0x46
              ) {
                return bytes;
              }
            } catch {
              // continue
            }
          }
          return null;
        })();
        this.wavRawCache.set(filename, p);
      }
    }
  }

  public stopMusic() {
    midiPlayer.stop();
    this.activeMusicWavSources.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
      this.activeSfxSources.delete(src);
    });
    this.activeMusicWavSources.clear();
    for (const item of Array.from(this.activeHtmlAudios)) {
      if (item.category === 'music') {
        try {
          item.audio.pause();
          item.audio.currentTime = 0;
        } catch {
          // ignore
        }
        this.activeHtmlAudios.delete(item);
      }
    }
  }

  public stopSpeech() {
    this.activeSpeechSources.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
      this.activeSfxSources.delete(src);
      this.activeLoopSfxSources.delete(src);
    });
    this.activeSpeechSources.clear();
    this.activeBlockingVoices.clear();
    for (const item of Array.from(this.activeHtmlAudios)) {
      if (item.category === 'speech') {
        try {
          item.audio.pause();
          item.audio.currentTime = 0;
        } catch {
          // ignore
        }
        this.activeHtmlAudios.delete(item);
      }
    }
  }

  public stopLoopingSfx() {
    this.activeLoopSfxSources.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
      this.activeSfxOnlySources.delete(src);
      this.activeSpeechSources.delete(src);
      this.activeMusicWavSources.delete(src);
      this.activeSfxSources.delete(src);
    });
    this.activeLoopSfxSources.clear();
  }

  public stopSfx() {
    this.stopLoopingSfx();
    this.activeSfxOnlySources.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
      this.activeSfxSources.delete(src);
    });
    this.activeSfxOnlySources.clear();
    for (const item of Array.from(this.activeHtmlAudios)) {
      if (item.category === 'sfx') {
        try {
          item.audio.pause();
          item.audio.currentTime = 0;
        } catch {
          // ignore
        }
        this.activeHtmlAudios.delete(item);
      }
    }
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        // ignore
      }
      this.activeSource = null;
    }
  }

  public stopAll() {
    this.stopMusic();
    this.stopSpeech();
    this.stopSfx();
    this.activeSfxSources.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
    });
    this.activeSfxSources.clear();
    this.activeBlockingVoices.clear();
    if (this.activeUiSource) {
      try {
        this.activeUiSource.stop();
      } catch {
        // ignore
      }
      this.activeUiSource = null;
    }
  }

  public async playUiWav(filename: string) {
    try {
      const ctx = await this.ensureReadyCtx();
      let bufPromise = this.wavUrlCache.get(filename);
      if (!bufPromise) {
        bufPromise = (async () => {
          this.preloadUiWavs([filename]);
          const raw = await this.wavRawCache.get(filename);
          if (!raw) return null;
          return await decodeWavBytesToAudioBuffer(ctx, raw);
        })();
        this.wavUrlCache.set(filename, bufPromise);
      }
      const buffer = await bufPromise;
      if (!buffer) {
        this.wavUrlCache.delete(filename);
        return;
      }

      if (this.activeUiSource) {
        try {
          this.activeUiSource.stop();
        } catch {
          // ignore
        }
        this.activeUiSource = null;
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = 0.55;
      src.connect(gain);
      gain.connect(this.getOutputNode(ctx));
      src.onended = () => {
        if (this.activeUiSource === src) this.activeUiSource = null;
      };
      this.activeUiSource = src;
      src.start();
    } catch {
      this.wavUrlCache.delete(filename);
    }
  }

  public async loadSoundCatalog(): Promise<CatalogSoundItem[]> {
    if (this.catalogPromise) return this.catalogPromise;

    this.catalogPromise = (async () => {
      const soundTh = await getArchive(assetUrl('3dmm/3dmovie/SOUND.3TH'), true);
      const items: CatalogSoundItem[] = [];

      const readList = async (ctg: string, category: CatalogSoundItem['category']) => {
        for (const meta of soundTh.getChunksByType(ctg)) {
          if (!meta.name) continue;
          const raw = await soundTh.readChunk(ctg, meta.cno);
          const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
          const msndCno = dv.getUint32(8, true);
          const isStopper =
            msndCno === 12707 ||
            msndCno === 16385 ||
            msndCno === 20479 ||
            /^sound\s*stopper$/i.test(meta.name.trim());
          items.push({
            cno: meta.cno,
            msndCno,
            name: isStopper
              ? category === 'music'
                ? 'Sound Stopper (Music)'
                : category === 'speech'
                  ? 'Sound Stopper (Voice)'
                  : 'Sound Stopper (SFX)'
              : meta.name,
            category,
            isMidi: category === 'music' && !isStopper,
            ...(isStopper ? { isStopper: true } : {}),
          });
        }
      };

      await Promise.all([
        readList('SFTH', 'sfx'),
        readList('SVTH', 'speech'),
        readList('SMTH', 'music'),
      ]);

      return items;
    })().catch((err) => {
      this.catalogPromise = null;
      throw err;
    });

    return this.catalogPromise;
  }

  public getSampleArchive(sampleFile: string): Promise<ChunkyFile> {
    let p = this.sampleArchiveCache.get(sampleFile);
    if (!p) {
      p = ChunkyFile.fromUrl(assetUrl(`3dmm/samples/${sampleFile}`), true).catch((err) => {
        this.sampleArchiveCache.delete(sampleFile);
        throw err;
      });
      this.sampleArchiveCache.set(sampleFile, p);
    }
    return p;
  }

  public async extractSoundItemCueData(
    item: CatalogSoundItem
  ): Promise<{
    audioData: string;
    midiData?: string;
    isMidi: boolean;
    isCustomAudio: boolean;
    wasUpgradedToClear?: boolean;
    category: 'sfx' | 'speech' | 'music';
    name?: string;
  } | null> {
    if (item.midiFileUrl) {
      const res = await fetch(assetUrl(item.midiFileUrl));
      if (!res.ok) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      return {
        audioData: '',
        midiData: `data:audio/midi;base64,${bytesToBase64(bytes)}`,
        isMidi: true,
        isCustomAudio: true,
        category: 'music',
        name: item.name,
      };
    }
    if (item.sampleFile) {
      const sampleChunky = await this.getSampleArchive(item.sampleFile);
      const ex = await this.extractMsndCueData(item.msndCno, sampleChunky);
      if (!ex) return null;
      return {
        ...ex,
        isCustomAudio: true,
        category: item.category || ex.category,
        name: item.name || ex.name,
      };
    }
    const ex = await this.extractMsndCueData(item.msndCno);
    if (!ex) return null;
    return {
      ...ex,
      isCustomAudio: Boolean(ex.wasUpgradedToClear),
      category: item.category || ex.category,
    };
  }

  public async previewCatalogItem(item: CatalogSoundItem) {
    if (item.isStopper || item.msndCno === 20479 || item.msndCno === 16385 || item.msndCno === 12707) {
      if (item.msndCno === 20479 || item.category === 'music') this.stopMusic();
      else if (item.msndCno === 16385 || item.category === 'speech') this.stopSpeech();
      else this.stopSfx();
      return;
    }
    if (item.midiFileUrl) {
      await this.playMidiFileUrl(assetUrl(item.midiFileUrl), false);
      return;
    }
    if (item.sampleFile) {
      const ex = await this.extractSoundItemCueData(item);
      if (ex?.midiData) {
        const ctx = await this.ensureReadyCtx();
        midiPlayer.playMidsBytes(base64ToBytes(ex.midiData), { loop: false, audioCtx: ctx, forceRestart: true });
      } else if (ex?.audioData) {
        await this.playBase64Audio(`sample_${item.cno}`, ex.audioData, false, false, false, item.category);
      }
      return;
    }
    await this.playCatalogMsnd(item.msndCno, false, true);
  }

  /**
   * Resolves an MSND chunk from either an embedded .3MM ChunkyFile or SNDS.3CN,
   * supporting BOTH WAVE (SFX/Speech) and MIDS (MIDI Music) chunks, plus MSND sty category.
   */
  public async extractMsndCueData(
    msndCno: number,
    customChunky?: ChunkyFile
  ): Promise<{
    audioData: string;
    midiData?: string;
    isMidi: boolean;
    category: 'sfx' | 'speech' | 'music';
    isEmbeddedInMovie: boolean;
    wasUpgradedToClear?: boolean;
    name?: string;
  } | null> {
    try {
      let archive: ChunkyFile | null = null;
      let msndMeta = customChunky?.getChunkMeta('MSND', msndCno);
      const isEmbeddedInMovie = Boolean(msndMeta && customChunky);
      if (msndMeta && customChunky) {
        archive = customChunky;
      } else {
        const snds = await getArchive(assetUrl('3dmm/3dmovie/SNDS.3CN'), false);
        msndMeta = snds.getChunkMeta('MSND', msndCno);
        archive = snds;
      }
      if (!msndMeta || !archive) return null;

      let sty = 0;
      try {
        const msndRaw = await archive.readChunk('MSND', msndMeta.cno);
        if (msndRaw.length >= 8) {
          sty = new DataView(msndRaw.buffer, msndRaw.byteOffset, msndRaw.byteLength).getInt32(4, true);
        }
      } catch {
        // fallback below
      }

      const midsKid = archive.findKid(msndMeta, 'MIDS');
      if (midsKid) {
        const raw = await archive.readChunk('MIDS', midsKid.cno);
        const midiData = `data:audio/x-3dmm-mids;base64,${bytesToBase64(raw)}`;
        return {
          audioData: '',
          midiData,
          isMidi: true,
          category: 'music',
          isEmbeddedInMovie,
          name: msndMeta.name,
        };
      }

      const waveKid = archive.findKid(msndMeta, 'WAVE');
      if (waveKid) {
        const raw = await archive.readChunk('WAVE', waveKid.cno);
        let audioData: string;
        let wasUpgradedToClear = false;
        if (this.clearAudio) {
          const upgraded = await this.upgradeWavBytesToClearDataUrl(raw, 180.0);
          audioData = upgraded.audioData;
          wasUpgradedToClear = upgraded.upgraded;
        } else {
          audioData = wavBytesToDataUrlSync(raw);
        }
        const category: 'sfx' | 'speech' | 'music' =
          sty === 2 ? 'sfx' : sty === 4 ? 'music' : 'speech';
        return {
          audioData,
          isMidi: false,
          category,
          isEmbeddedInMovie,
          wasUpgradedToClear,
          name: msndMeta.name,
        };
      }

      return null;
    } catch {
      return null;
    }
  }

  public async playMidiDataUrl(midiDataUrl: string, loop = false) {
    try {
      const ctx = await this.ensureReadyCtx();
      midiPlayer.playMidsBytes(base64ToBytes(midiDataUrl), {
        loop,
        audioCtx: ctx,
        forceRestart: true,
      });
    } catch {
      // ignore preview error
    }
  }

  public async getMsndWaveDataUrl(msndCno: number): Promise<string | null> {
    const res = await this.extractMsndCueData(msndCno);
    return res?.audioData || null;
  }

  private async getStdMsndMids(msndCno: number): Promise<Uint8Array | null> {
    let p = this.msndMidsCache.get(msndCno);
    if (!p) {
      p = (async () => {
        const snds = await getArchive(assetUrl('3dmm/3dmovie/SNDS.3CN'), false);
        const msndMeta = snds.getChunkMeta('MSND', msndCno);
        if (!msndMeta) return null;
        const midsKid = snds.findKid(msndMeta, 'MIDS');
        if (!midsKid) return null;
        return await snds.readChunk('MIDS', midsKid.cno);
      })().catch((err) => {
        this.msndMidsCache.delete(msndCno);
        throw err;
      });
      this.msndMidsCache.set(msndCno, p);
    }
    return p;
  }

  public async playCatalogMsnd(msndCno: number, loop = false, forceRestart = false) {
    try {
      if (msndCno === 20479) {
        this.stopMusic();
        return;
      }
      if (msndCno === 16385) {
        this.stopSpeech();
        return;
      }
      if (msndCno === 12707) {
        this.stopSfx();
        return;
      }
      const ctx = await this.ensureReadyCtx();
      let bufPromise = this.msndBufferCache.get(msndCno);
      if (!bufPromise) {
        bufPromise = (async () => {
          const snds = await getArchive(assetUrl('3dmm/3dmovie/SNDS.3CN'), false);
          const msndMeta = snds.getChunkMeta('MSND', msndCno);
          if (!msndMeta) return null;
          const waveKid = snds.findKid(msndMeta, 'WAVE');
          if (!waveKid) return null;
          const bytes = await snds.readChunk('WAVE', waveKid.cno);
          return decodeWavBytesToAudioBuffer(ctx, bytes);
        })().catch((err) => {
          this.msndBufferCache.delete(msndCno);
          throw err;
        });
        this.msndBufferCache.set(msndCno, bufPromise);
      }
      const buf = await bufPromise;
      if (buf) {
        let cat: 'sfx' | 'speech' | 'music' = 'sfx';
        try {
          const snds = await getArchive(assetUrl('3dmm/3dmovie/SNDS.3CN'), false);
          const msndMeta = snds.getChunkMeta('MSND', msndCno);
          if (msndMeta) {
            const rawHdr = await snds.readChunk('MSND', msndMeta.cno);
            if (rawHdr.length >= 8) {
              const sty = new DataView(rawHdr.buffer, rawHdr.byteOffset, rawHdr.byteLength).getInt32(4, true);
              cat = sty === 4 ? 'music' : sty === 2 ? 'sfx' : 'speech';
            }
          }
        } catch {
          // keep default 'sfx'
        }
        if (loop) this.stopLoopingSfx();
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = Boolean(loop);
        this.connectSourceWithClarity(ctx, src, buf.sampleRate);
        this.activeSfxSources.add(src);
        if (cat === 'speech') this.activeSpeechSources.add(src);
        else if (cat === 'music') this.activeMusicWavSources.add(src);
        else this.activeSfxOnlySources.add(src);
        if (loop) this.activeLoopSfxSources.add(src);
        src.onended = () => {
          this.activeSfxSources.delete(src);
          this.activeSpeechSources.delete(src);
          this.activeMusicWavSources.delete(src);
          this.activeSfxOnlySources.delete(src);
          this.activeLoopSfxSources.delete(src);
        };
        src.start();
        this.activeSource = src;
        return;
      }

      // Check MIDS (MIDI music)
      const mids = await this.getStdMsndMids(msndCno);
      if (mids) {
        midiPlayer.playMidsBytes(mids, { loop, audioCtx: ctx, forceRestart });
      }
    } catch {
      // Ignore playback error
    }
  }

  public async playCue(cue: ImportedAudioCue) {
    const isStopperCue =
      cue.isStopper ||
      cue.msndCno === 20479 ||
      cue.msndCno === 12707 ||
      cue.msndCno === 16385 ||
      /sound\s*stopper/i.test(cue.filename || '');
    if (isStopperCue) {
      if (cue.msndCno === 20479 || cue.category === 'music' || cue.isMidi) {
        this.stopMusic();
      } else if (cue.msndCno === 16385 || cue.category === 'speech') {
        this.stopSpeech();
      } else if (cue.msndCno === 12707 || cue.category === 'sfx') {
        this.stopSfx();
      } else {
        this.stopAll();
      }
      return;
    }

    const ctx = await this.ensureReadyCtx();

    if (cue.playlist && cue.playlist.length > 0) {
      const midiItems = cue.playlist.filter((p) => p.midiData).map((p) => base64ToBytes(p.midiData!));
      if (midiItems.length > 0) {
        void midiPlayer.playMidsPlaylist(midiItems, { loop: cue.loop, audioCtx: ctx });
        return;
      }
      const wavItems = cue.playlist.filter((p) => p.audioData).map((p) => p.audioData!);
      if (wavItems.length > 0) {
        void this.playAudioSequence(wavItems, Boolean(cue.loop), cue.category);
        return;
      }
    }

    if (cue.midiData) {
      midiPlayer.playMidsBytes(base64ToBytes(cue.midiData), {
        loop: cue.loop,
        audioCtx: ctx,
      });
      return;
    }
    if (cue.audioData) {
      const waitVoice = Boolean(cue.waitForFinish && !cue.loop);
      if (waitVoice) this.markPendingVoice(cue.id);
      await this.playBase64Audio(
        cue.id,
        cue.audioData,
        Boolean(cue.loop),
        false,
        waitVoice,
        cue.category || 'speech'
      );
      return;
    }
    if (cue.msndCno !== undefined && cue.msndCno >= 0) {
      await this.playCatalogMsnd(cue.msndCno, cue.loop);
    }
  }

  private async playAudioSequence(
    urls: string[],
    loopLast: boolean,
    category: 'sfx' | 'speech' | 'music' = 'sfx'
  ) {
    for (let i = 0; i < urls.length; i++) {
      const isLast = i === urls.length - 1;
      await this.playBase64Audio(`seq_${i}`, urls[i], isLast && loopLast, !isLast, false, category);
    }
  }

  public async playMidiFileUrl(url: string, loop = true) {
    const ctx = await this.ensureReadyCtx();
    await midiPlayer.playMidiUrl(url, { loop, audioCtx: ctx });
  }

  public async playBase64Audio(
    id: string,
    audioDataUrl: string,
    loop = false,
    waitEnd = false,
    blockingVoice = false,
    category: 'sfx' | 'speech' | 'music' = 'sfx'
  ) {
    try {
      const ctx = await this.ensureReadyCtx();
      const rawBytes = audioDataUrl.includes(',')
        ? base64ToBytes(audioDataUrl)
        : new Uint8Array(await (await fetch(audioDataUrl)).arrayBuffer());
      const buf = await decodeWavBytesToAudioBuffer(ctx, rawBytes);
      if (loop) this.stopLoopingSfx();
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = Boolean(loop);
      this.connectSourceWithClarity(ctx, src, buf.sampleRate);
      this.activeSfxSources.add(src);
      if (category === 'speech' || blockingVoice) this.activeSpeechSources.add(src);
      else if (category === 'music') this.activeMusicWavSources.add(src);
      else this.activeSfxOnlySources.add(src);
      if (loop) this.activeLoopSfxSources.add(src);
      if (blockingVoice) {
        const now = performance.now();
        this.activeBlockingVoices.set(id, {
          startedAt: now,
          expectedEndAt: now + Math.max(150, buf.duration * 1000) + 120,
        });
      }
      await new Promise<void>((resolve) => {
        src.onended = () => {
          this.activeSfxSources.delete(src);
          this.activeSpeechSources.delete(src);
          this.activeMusicWavSources.delete(src);
          this.activeSfxOnlySources.delete(src);
          this.activeLoopSfxSources.delete(src);
          if (blockingVoice) this.activeBlockingVoices.delete(id);
          resolve();
        };
        src.start();
        if (!waitEnd) resolve();
      });
    } catch {
      if (blockingVoice) this.activeBlockingVoices.delete(id);
      try {
        const audio = new Audio(audioDataUrl);
        audio.loop = Boolean(loop);
        const rec = { audio, category: blockingVoice ? ('speech' as const) : category };
        this.activeHtmlAudios.add(rec);
        audio.onended = () => {
          this.activeHtmlAudios.delete(rec);
          if (blockingVoice) this.activeBlockingVoices.delete(id);
        };
        audio.onerror = () => {
          this.activeHtmlAudios.delete(rec);
          if (blockingVoice) this.activeBlockingVoices.delete(id);
        };
        void audio.play().catch(() => {
          this.activeHtmlAudios.delete(rec);
          if (blockingVoice) this.activeBlockingVoices.delete(id);
        });
      } catch {
        if (blockingVoice) this.activeBlockingVoices.delete(id);
      }
    }
  }

  /**
   * Imports and formats a custom voice or sound effect matching original 3DMM
   * (`microsoft/Microsoft-3D-Movie-Maker` MSND.CPP `MSND::FCopyWave` + ESL.CPP):
   * 11,025 Hz, Mono, 8-bit PCM compressed with Microsoft ADPCM (unless 8-bit PCM is smaller).
   */
  public async bitcrushAudioFile(file: File): Promise<string> {
    return this.bitcrushAudioBlob(file, 30.0);
  }

  /**
   * Decodes and formats any audio Blob (recorded voice or uploaded clip).
   * When clearAudio is ON: encodes to clear 44,100 Hz 16-bit PCM WAV with DC/rumble cleanup.
   * When clearAudio is OFF (default): encodes to authentic 11,025 Hz Mono 8-bit / Microsoft ADPCM RIFF WAV.
   */
  public async bitcrushAudioBlob(blob: Blob, maxSeconds = 30.0): Promise<string> {
    const ctx = this.ensureCtx();
    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const audioBuffer = await decodeWavBytesToAudioBuffer(ctx, bytes);
    if (!audioBuffer || audioBuffer.length <= 0 || audioBuffer.duration <= 0) {
      throw new Error('Decoded audio stream is empty.');
    }

    if (this.clearAudio) {
      const clearWavBlob = await encodeClearAudioBufferToWav(audioBuffer, maxSeconds);
      return blobToBase64(clearWavBlob);
    }

    // Authentic 3DMM format from SRC/ENGINE/MSND.CPP & SREC.CPP: 11,025 Hz, Mono
    const targetRate = 11025;
    const duration = Math.max(0.1, Math.min(audioBuffer.duration, maxSeconds));
    const offlineCtx = new OfflineAudioContext(1, Math.max(1, Math.floor(targetRate * duration)), targetRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(offlineCtx.destination);
    source.start(0);
    const resampled = await offlineCtx.startRendering();
    const wavBlob = encodeAudioBufferTo3dmmWav(resampled);
    return blobToBase64(wavBlob);
  }

  private async upgradeWavBytesToClearDataUrl(
    bytes: Uint8Array,
    maxSeconds = 180.0
  ): Promise<{ audioData: string; upgraded: boolean }> {
    try {
      const ctx = this.ensureCtx();
      const audioBuffer = await decodeWavBytesToAudioBuffer(ctx, bytes);
      const clearWavBlob = await encodeClearAudioBufferToWav(audioBuffer, maxSeconds);
      return {
        audioData: await blobToBase64(clearWavBlob),
        upgraded: true,
      };
    } catch {
      return {
        audioData: wavBytesToDataUrlSync(bytes),
        upgraded: false,
      };
    }
  }

  /**
   * Converts an existing RIFF WAV / audio DataURL (including MS-ADPCM or 8-bit 11 kHz WAV)
   * into a clear 44,100 Hz 16-bit PCM WAV DataURL.
   */
  public async upgradeAudioDataUrlToClear(
    audioDataUrl: string,
    maxSeconds = 180.0
  ): Promise<string> {
    try {
      const bytes = base64ToBytes(audioDataUrl);
      const res = await this.upgradeWavBytesToClearDataUrl(bytes, maxSeconds);
      return res.audioData || audioDataUrl;
    } catch {
      return audioDataUrl;
    }
  }

  /**
   * Decodes an audio DataURL (downloaded SFX WAV/MP3/OGG) and formats it into
   * 11,025 Hz Mono 8-bit -> Microsoft ADPCM RIFF WAV DataURL.
   */
  public async formatAudioDataUrlTo3dmmWav(
    audioDataUrl: string,
    maxSeconds = 12.0
  ): Promise<string> {
    const mimeMatch = audioDataUrl.match(/^data:([^;]+);base64,/i);
    const mimeType = mimeMatch?.[1] || 'audio/wav';
    const bytes = base64ToBytes(audioDataUrl);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: mimeType });
    return this.bitcrushAudioBlob(blob, maxSeconds);
  }
}

const MS_ADPCM_STANDARD_COEFFS: readonly [number, number][] = [
  [256, 0],
  [512, -256],
  [0, 0],
  [192, 64],
  [240, 0],
  [460, -208],
  [392, -232],
];

function writeAsciiStr(dv: DataView, off: number, s: string) {
  for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i));
}

function encode8BitPcmWavBytes(u8Samples: Uint8Array, sampleRate: number): Uint8Array {
  const dataSize = u8Samples.length;
  const paddedData = dataSize + (dataSize & 1);
  const out = new Uint8Array(44 + paddedData);
  const dv = new DataView(out.buffer);

  writeAsciiStr(dv, 0, 'RIFF');
  dv.setUint32(4, 36 + paddedData, true);
  writeAsciiStr(dv, 8, 'WAVE');
  writeAsciiStr(dv, 12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // WAVE_FORMAT_PCM
  dv.setUint16(22, 1, true); // Mono
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate, true);
  dv.setUint16(32, 1, true); // nBlockAlign = 1
  dv.setUint16(34, 8, true); // 8-bit
  writeAsciiStr(dv, 36, 'data');
  dv.setUint32(40, dataSize, true);
  out.set(u8Samples, 44);
  return out;
}

function encodeMsAdpcmWavBytes(u8Samples: Uint8Array, sampleRate: number): Uint8Array {
  const totalSamples = u8Samples.length;
  // Convert 11,025 Hz 8-bit unsigned PCM -> centered 16-bit PCM (exact MSND::FCopyWave step)
  const pcm16 = new Int16Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    pcm16[i] = (u8Samples[i] - 128) << 8;
  }

  // Standard Mono 11,025 Hz MS-ADPCM block geometry: 256-byte blocks -> 500 samples/block
  const nBlockAlign = 256;
  const samplesPerBlock = (nBlockAlign - 7) * 2 + 2; // 500
  const numBlocks = Math.max(1, Math.ceil(totalSamples / samplesPerBlock));
  const packedBlocks: Uint8Array[] = [];
  let totalDataBytes = 0;

  const paddedBlock = new Int16Array(samplesPerBlock);
  const bestNibbles = new Uint8Array(samplesPerBlock - 2);
  const trialNibbles = new Uint8Array(samplesPerBlock - 2);

  for (let b = 0; b < numBlocks; b++) {
    const start = b * samplesPerBlock;
    const count = Math.min(samplesPerBlock, totalSamples - start);
    const isFull = count === samplesPerBlock;

    for (let i = 0; i < count; i++) paddedBlock[i] = pcm16[start + i];
    const fillVal = count > 0 ? paddedBlock[count - 1] : 0;
    for (let i = count; i < samplesPerBlock; i++) paddedBlock[i] = fillVal;

    // Even-aligned nibble count for partial tail block (minimum 2 initial samples)
    const blockSamples = Math.max(2, isFull ? samplesPerBlock : count + (count & 1));
    const blockBytesLen = 7 + ((blockSamples - 2) >> 1);

    const samp2Init = paddedBlock[0];
    const samp1Init = paddedBlock[1];

    // Estimate starting step delta from mean adjacent diff over the first 16 samples
    let avgDiff = 0;
    const estSpan = Math.min(blockSamples - 1, 16);
    for (let i = 1; i <= estSpan; i++) {
      avgDiff += Math.abs(paddedBlock[i] - paddedBlock[i - 1]);
    }
    const baseDelta = Math.max(16, Math.min(4096, Math.round((avgDiff / Math.max(1, estSpan)) * 0.45)));

    let bestPred = 0;
    let bestErr = Infinity;
    let bestDeltaInit = baseDelta;

    for (let pIdx = 0; pIdx < MS_ADPCM_STANDARD_COEFFS.length; pIdx++) {
      const [c1, c2] = MS_ADPCM_STANDARD_COEFFS[pIdx];
      let s1 = samp1Init;
      let s2 = samp2Init;
      let delta = baseDelta;
      let errSum = 0;

      for (let i = 2; i < blockSamples; i++) {
        const target = paddedBlock[i];
        const pred = Math.trunc((s1 * c1 + s2 * c2) / 256);
        let q = Math.round((target - pred) / delta);
        if (q > 7) q = 7;
        else if (q < -8) q = -8;
        const nib = q < 0 ? q + 16 : q;
        trialNibbles[i - 2] = nib;

        let recon = pred + q * delta;
        if (recon > 32767) recon = 32767;
        else if (recon < -32768) recon = -32768;

        const diff = target - recon;
        errSum += diff * diff;
        s2 = s1;
        s1 = recon;
        delta = Math.max(16, Math.trunc((MS_ADPCM_ADAPTATION[nib] * delta) / 256));
      }

      if (errSum < bestErr) {
        bestErr = errSum;
        bestPred = pIdx;
        bestDeltaInit = baseDelta;
        bestNibbles.set(trialNibbles.subarray(0, blockSamples - 2));
      }
    }

    const blk = new Uint8Array(blockBytesLen);
    const bdv = new DataView(blk.buffer);
    blk[0] = bestPred;
    bdv.setInt16(1, bestDeltaInit, true);
    bdv.setInt16(3, samp1Init, true);
    bdv.setInt16(5, samp2Init, true);

    let bp = 7;
    for (let i = 0; i < blockSamples - 2; i += 2) {
      blk[bp++] = ((bestNibbles[i] & 0x0f) << 4) | (bestNibbles[i + 1] & 0x0f);
    }

    packedBlocks.push(blk);
    totalDataBytes += blockBytesLen;
  }

  // RIFF (12) + fmt (58) + fact (12) + data (8 + paddedData)
  const paddedData = totalDataBytes + (totalDataBytes & 1);
  const out = new Uint8Array(90 + paddedData);
  const dv = new DataView(out.buffer);

  writeAsciiStr(dv, 0, 'RIFF');
  dv.setUint32(4, 82 + paddedData, true);
  writeAsciiStr(dv, 8, 'WAVE');

  // 'fmt ' chunk (50 bytes = WAVEFORMATEX(18) + wSamplesPerBlock(2) + wNumCoef(2) + COEF[7](28))
  writeAsciiStr(dv, 12, 'fmt ');
  dv.setUint32(16, 50, true);
  dv.setUint16(20, 2, true); // WAVE_FORMAT_ADPCM
  dv.setUint16(22, 1, true); // Mono
  dv.setUint32(24, sampleRate, true); // 11,025 Hz
  dv.setUint32(28, Math.floor((sampleRate * nBlockAlign) / samplesPerBlock), true);
  dv.setUint16(32, nBlockAlign, true);
  dv.setUint16(34, 4, true); // 4-bit ADPCM
  dv.setUint16(36, 32, true); // cbSize
  dv.setUint16(38, samplesPerBlock, true);
  dv.setUint16(40, MS_ADPCM_STANDARD_COEFFS.length, true);
  for (let i = 0; i < MS_ADPCM_STANDARD_COEFFS.length; i++) {
    dv.setInt16(42 + i * 4, MS_ADPCM_STANDARD_COEFFS[i][0], true);
    dv.setInt16(44 + i * 4, MS_ADPCM_STANDARD_COEFFS[i][1], true);
  }

  // 'fact' chunk (required by RIFF spec & 3DMM for non-PCM codecs)
  writeAsciiStr(dv, 70, 'fact');
  dv.setUint32(74, 4, true);
  dv.setUint32(78, totalSamples, true);

  // 'data' chunk
  writeAsciiStr(dv, 82, 'data');
  dv.setUint32(86, totalDataBytes, true);
  let writeOff = 90;
  for (const blk of packedBlocks) {
    out.set(blk, writeOff);
    writeOff += blk.length;
  }
  return out;
}

/**
 * Formats audio exactly like original Microsoft 3D Movie Maker (MSND::FCopyWave):
 * converts to 11,025 Hz Mono 8-bit PCM, compresses via Microsoft ADPCM (wFormatTag = 2),
 * and keeps ADPCM when smaller than 8-bit PCM (falling back to 11,025 Hz 8-bit PCM otherwise).
 */
function encodeAudioBufferTo3dmmWav(buffer: AudioBuffer): Blob {
  const samples = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate || 11025;
  const len = samples.length;
  const u8 = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    u8[i] = Math.max(0, Math.min(255, Math.round((clamped + 1) * 0.5 * 255)));
  }

  const pcm8Bytes = encode8BitPcmWavBytes(u8, sampleRate);
  const adpcmBytes = encodeMsAdpcmWavBytes(u8, sampleRate);
  const chosen = adpcmBytes.length < pcm8Bytes.length ? adpcmBytes : pcm8Bytes;
  const copy = new Uint8Array(chosen.byteLength);
  copy.set(chosen);
  return new Blob([copy.buffer], { type: 'audio/wav' });
}

/**
 * Formats audio to a clear 44,100 Hz 16-bit PCM WAV with gentle 65 Hz high-pass rumble removal
 * and safe peak normalization so imported/recorded voices and SFX stay crisp without clipping.
 */
async function encodeClearAudioBufferToWav(
  audioBuffer: AudioBuffer,
  maxSeconds = 30.0
): Promise<Blob> {
  const targetRate = 44100;
  const channels = Math.max(1, Math.min(2, audioBuffer.numberOfChannels || 1));
  const duration = Math.max(0.1, Math.min(audioBuffer.duration, maxSeconds));
  const totalSamples = Math.max(1, Math.floor(targetRate * duration));

  const offlineCtx = new OfflineAudioContext(channels, totalSamples, targetRate);
  const source = offlineCtx.createBufferSource();
  source.buffer = audioBuffer;

  const highpass = offlineCtx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 65;
  highpass.Q.value = 0.707;

  source.connect(highpass);
  if (audioBuffer.sampleRate > 0 && audioBuffer.sampleRate <= 16000) {
    const lowpass = offlineCtx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 4900;
    lowpass.Q.value = 0.707;
    highpass.connect(lowpass);
    lowpass.connect(offlineCtx.destination);
  } else {
    highpass.connect(offlineCtx.destination);
  }
  source.start(0);

  const rendered = await offlineCtx.startRendering();
  const outChannels: Float32Array[] = [];
  let peak = 0;
  for (let ch = 0; ch < channels; ch++) {
    const chData = new Float32Array(rendered.getChannelData(ch));
    for (let i = 0; i < chData.length; i++) {
      const abs = Math.abs(chData[i]);
      if (abs > peak) peak = abs;
    }
    outChannels.push(chData);
  }

  let scale = 1.0;
  if (peak > 0.95) {
    scale = 0.95 / peak;
  } else if (peak > 0.02 && peak < 0.72) {
    scale = Math.min(2.5, 0.88 / peak);
  }
  if (Math.abs(scale - 1.0) > 0.01) {
    for (const chData of outChannels) {
      for (let i = 0; i < chData.length; i++) {
        chData[i] = Math.max(-1, Math.min(1, chData[i] * scale));
      }
    }
  }

  const pcm16Bytes = encodeFloatChannelsToPcm16WavBytes(outChannels, rendered.length, targetRate);
  const copy = new Uint8Array(pcm16Bytes.byteLength);
  copy.set(pcm16Bytes);
  return new Blob([copy.buffer], { type: 'audio/wav' });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

const ALLOWED_MIDI_EXTENSIONS = new Set(['.mid', '.midi', '.rmi', '.kar', '.smf']);
const ALLOWED_MIDI_MIMES = new Set([
  'audio/midi',
  'audio/x-midi',
  'audio/mid',
  'application/x-midi',
  'audio/sp-midi',
]);
const ALLOWED_AUDIO_EXTENSIONS = new Set([
  '.wav',
  '.wave',
  '.mp3',
  '.mp2',
  '.mp1',
  '.ogg',
  '.oga',
  '.opus',
  '.m4a',
  '.mp4a',
  '.aac',
  '.flac',
  '.webm',
  '.weba',
  '.wma',
  '.aif',
  '.aiff',
  '.aifc',
  '.caf',
  '.amr',
  '.awb',
  '.3gp',
  '.3gpp',
  '.spx',
  '.au',
  '.snd',
  '.wv',
  '.ape',
  '.alac',
  '.mka',
  '.m4b',
  '.m4r',
  '.ac3',
  '.dts',
]);

function extractSmfMidiBytesIfValid(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 14) return null;
  if (bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64) {
    return bytes;
  }
  // RIFF RMID wrapper: RIFF....RMID containing MThd chunk
  if (
    bytes.length >= 26 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x52 &&
    bytes[9] === 0x4d &&
    bytes[10] === 0x49 &&
    bytes[11] === 0x44
  ) {
    const scanLimit = Math.min(bytes.length - 14, 128);
    for (let i = 12; i <= scanLimit; i++) {
      if (bytes[i] === 0x4d && bytes[i + 1] === 0x54 && bytes[i + 2] === 0x68 && bytes[i + 3] === 0x64) {
        return bytes.subarray(i);
      }
    }
  }
  return null;
}

export async function importAudioOrMidiFile(
  file: File,
  chosenCategory: 'sfx' | 'speech' | 'music',
  maxSeconds = 45.0
): Promise<ValidatedAudioImportResult> {
  if (!file || file.size <= 0) {
    throw new Error(`Cannot import "${file?.name || 'file'}". The file is empty.`);
  }

  const extMatch = file.name.match(/\.[a-z0-9]+$/i);
  const ext = extMatch ? extMatch[0].toLowerCase() : '';
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();

  const isMidiExt = ALLOWED_MIDI_EXTENSIONS.has(ext);
  const isMidiMime = ALLOWED_MIDI_MIMES.has(mime);
  const isAudioExt = ALLOWED_AUDIO_EXTENSIONS.has(ext);
  const isAudioMime = mime.startsWith('audio/');
  const isDisallowedVideoMime =
    mime.startsWith('video/') && ext !== '.webm' && ext !== '.ogg' && ext !== '.3gp';
  const isDisallowedNonAudioMime =
    mime.startsWith('image/') ||
    mime.startsWith('text/') ||
    mime.startsWith('font/') ||
    mime.startsWith('model/') ||
    isDisallowedVideoMime;

  if (isDisallowedNonAudioMime || (!isMidiExt && !isMidiMime && !isAudioExt && !isAudioMime)) {
    throw new Error(
      `Cannot import "${file.name}". Only WAV, MP3, OGG, MID/MIDI, or other audio files can be imported.`
    );
  }

  if (isMidiExt || isMidiMime) {
    const ab = await file.arrayBuffer();
    const smfBytes = extractSmfMidiBytesIfValid(new Uint8Array(ab));
    if (!smfBytes) {
      throw new Error(
        `Cannot import "${file.name}". It is not a valid MIDI (.mid / .midi) file.`
      );
    }
    const midiData = `data:audio/midi;base64,${bytesToBase64(smfBytes)}`;
    const cleanName = ext ? file.name.slice(0, -ext.length).trim() || 'Custom MIDI' : file.name;
    return {
      name: cleanName,
      category: 'music',
      audioData: '',
      midiData,
      isMidi: true,
    };
  }

  let dataUrl: string;
  try {
    dataUrl = await sound3DMM.bitcrushAudioBlob(file, maxSeconds);
  } catch {
    throw new Error(
      `Cannot import "${file.name}". Only valid WAV, MP3, OGG, MID/MIDI, and other playable audio files can be imported.`
    );
  }

  const cleanBase =
    (ext && isAudioExt ? file.name.slice(0, -ext.length).trim() : file.name) || 'Custom Audio';
  const suffix = sound3DMM.getClearAudio() ? '(Clear WAV)' : '(3DMM)';
  return {
    name: `${cleanBase} ${suffix}`,
    category: chosenCategory,
    audioData: dataUrl,
    isMidi: false,
  };
}

export const sound3DMM = new Sound3DMMManager();

