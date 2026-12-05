import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { GoogleGenAI } from '@google/genai';

export interface OnlineAudioSearchRequest {
  prompt: string;
  midiQueries?: string[];
  sfxQueries?: string[];
  maxMidis?: number;
  maxSfx?: number;
}

export interface DiscoveredOnlineAudioItem {
  id: string;
  name: string;
  category: 'music' | 'sfx';
  isMidi: boolean;
  mimeType: string;
  dataUrl: string;
  sourceUrl: string;
  sourceName: string;
}

const USER_AGENT = '3DMM-Studio-OnlineAudioFinder/1.0 (+https://commons.wikimedia.org)';
const MAX_MIDI_BYTES = 260 * 1024;
const MAX_SFX_BYTES = 1200 * 1024;
const MAX_HTML_BYTES = 350 * 1024;

// Strict voice/speech/vocal exclusion — online voices are unwanted because SAPI4 TTS handles spoken voices
const VOICE_EXCLUSION_RE =
  /\b(voice|voices|vocal|vocals|speech|spoken|talk|talking|dialogue|dialog|narrat\w*|audiobook|podcast|monologue|acapella|a\s*cappella|singing|singer|lyric|lyrics|karaoke|choir|choral|chant|pronunciation|diction|phonetic|tts|sapi|say|says|saying|spokenword|interview|sermon|lecture|reading|announcer|commentary|telephony|voicemail|greeting|human\s+voice|wiktionary|lingua\s*libre|forvo|ll-q\d+)\b/i;

const WIKIMEDIA_LANG_SPOKEN_PREFIX_RE =
  /^(?:file:)?(?:[a-z]{2,3}(?:-[a-z]{2,4}){0,2}|simple)-[^/]*\.(?:ogg|oga|wav|mp3|flac|opus)$/i;

export function isVoiceOrSpeechCandidate(...parts: Array<string | undefined | null>): boolean {
  const combined = parts
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .join(' ');
  if (!combined) return true;
  if (VOICE_EXCLUSION_RE.test(combined)) return true;
  for (const part of parts) {
    if (part && WIKIMEDIA_LANG_SPOKEN_PREFIX_RE.test(part.trim())) {
      return true;
    }
  }
  return false;
}

function isPrivateOrBlockedIpv4(ip: string): boolean {
  const nums = ip.split('.').map(Number);
  if (nums.length !== 4 || nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // Private
  if (a === 192 && b === 168) return true; // Private
  if (a === 192 && b === 0 && (nums[2] === 0 || nums[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrBlockedIp(ipRaw: string): boolean {
  const ip = ipRaw.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateOrBlockedIpv4(ip);
  if (ver === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) {
      return isPrivateOrBlockedIpv4(ip.slice(7));
    }
    if (/^(fc|fd)[0-9a-f]{0,2}:/i.test(ip)) return true; // ULA fc00::/7
    if (/^fe[89ab][0-9a-f]:/i.test(ip)) return true; // Link-local fe80::/10
    if (/^ff[0-9a-f]{2}:/i.test(ip)) return true; // Multicast
    return false;
  }
  return true;
}

async function validateExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Unsupported URL scheme');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed');
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error('Disallowed URL port');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    throw new Error('Blocked local hostname');
  }
  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Blocked private IP host');
    }
    return parsed;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Hostname failed DNS lookup');
  }
  for (const rec of records) {
    if (isPrivateOrBlockedIp(rec.address)) {
      throw new Error('Hostname resolved to blocked IP');
    }
  }
  return parsed;
}

async function readResponseBytesBounded(res: Response, maxBytes: number): Promise<Uint8Array> {
  const cl = Number(res.headers.get('content-length') || 0);
  if (cl > maxBytes) {
    throw new Error(`Response too large (${cl} > ${maxBytes})`);
  }
  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) throw new Error('Response exceeded size limit');
    return new Uint8Array(ab);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Stream exceeded max size ${maxBytes}`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return merged;
}

async function safeFetchBytes(
  rawUrl: string,
  options: { maxBytes: number; timeoutMs: number; accept?: string }
): Promise<{ bytes: Uint8Array; contentType: string; finalUrl: string }> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop < 4; hop++) {
    const safeUrl = await validateExternalUrl(currentUrl);
    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': USER_AGENT,
        ...(options.accept ? { Accept: options.accept } : {}),
      },
      signal: AbortSignal.timeout(options.timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`Redirect (${res.status}) missing location`);
      currentUrl = new URL(loc, safeUrl).toString();
      continue;
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const bytes = await readResponseBytesBounded(res, options.maxBytes);
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    return { bytes, contentType, finalUrl: safeUrl.toString() };
  }
  throw new Error('Too many redirects');
}

function detectAudioKind(
  bytes: Uint8Array,
  urlHint: string,
  contentTypeHint: string
): { kind: 'midi' | 'sfx'; mimeType: string } | null {
  if (bytes.length < 22) return null;

  // MIDI header: "MThd"
  if (bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64) {
    return { kind: 'midi', mimeType: 'audio/midi' };
  }

  // Reject HTML / XML / JSON payloads disguised with audio extensions
  const headText = Buffer.from(bytes.subarray(0, Math.min(64, bytes.length)))
    .toString('ascii')
    .trimStart()
    .toLowerCase();
  if (headText.startsWith('<!doctype') || headText.startsWith('<html') || headText.startsWith('<?xml')) {
    return null;
  }

  if (bytes.length < 512) return null;

  // WAV: "RIFF" ... "WAVE"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return { kind: 'sfx', mimeType: 'audio/wav' };
  }

  // Ogg container: "OggS"
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return { kind: 'sfx', mimeType: 'audio/ogg' };
  }

  // FLAC: "fLaC"
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return { kind: 'sfx', mimeType: 'audio/flac' };
  }

  // MP3: "ID3" tag or MPEG audio frame sync
  const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
  const isMpegSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
  if (isId3 || (isMpegSync && (/\.(mp3)(\?|$)/i.test(urlHint) || /mpeg|mp3/.test(contentTypeHint)))) {
    return { kind: 'sfx', mimeType: 'audio/mpeg' };
  }

  return null;
}

function cleanTrackTitle(raw: string, fallback: string): string {
  const base = raw
    .replace(/^File:/i, '')
    .replace(/\.[a-z0-9]{2,5}(?:\?.*)?$/i, '')
    .replace(/[_+%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base || base.length < 2) return fallback;
  return base.slice(0, 44).trim();
}

const searchResultCache = new Map<
  string,
  { ts: number; items: DiscoveredOnlineAudioItem[] }
>();
const downloadedUrlCache = new Map<string, DiscoveredOnlineAudioItem>();
const CACHE_TTL_MS = 15 * 60 * 1000;

interface CandidateTrack {
  url: string;
  title: string;
  expectedCategory: 'music' | 'sfx';
  sourceName: string;
}

async function downloadAndVerifyCandidate(
  cand: CandidateTrack
): Promise<DiscoveredOnlineAudioItem | null> {
  if (isVoiceOrSpeechCandidate(cand.title, cand.url)) return null;
  const cached = downloadedUrlCache.get(cand.url);
  if (cached) return cached;

  try {
    const { bytes, contentType } = await safeFetchBytes(cand.url, {
      maxBytes: cand.expectedCategory === 'music' ? MAX_MIDI_BYTES : MAX_SFX_BYTES,
      timeoutMs: 5500,
    });
    const detected = detectAudioKind(bytes, cand.url, contentType);
    if (!detected) return null;
    if (cand.expectedCategory === 'music' && detected.kind !== 'midi') return null;
    if (cand.expectedCategory === 'sfx' && detected.kind !== 'sfx') return null;

    const hash = crypto.createHash('sha1').update(cand.url).digest('hex').slice(0, 10);
    const dataUrl = `data:${detected.mimeType};base64,${Buffer.from(bytes).toString('base64')}`;
    const item: DiscoveredOnlineAudioItem = {
      id: `online_${detected.kind}_${hash}`,
      name: cleanTrackTitle(cand.title, detected.kind === 'midi' ? 'Online MIDI' : 'Online SFX'),
      category: detected.kind === 'midi' ? 'music' : 'sfx',
      isMidi: detected.kind === 'midi',
      mimeType: detected.mimeType,
      dataUrl,
      sourceUrl: cand.url,
      sourceName: cand.sourceName,
    };
    if (downloadedUrlCache.size > 160) {
      const oldest = downloadedUrlCache.keys().next().value;
      if (oldest) downloadedUrlCache.delete(oldest);
    }
    downloadedUrlCache.set(cand.url, item);
    return item;
  } catch {
    return null;
  }
}

async function searchWikimediaMidis(query: string): Promise<CandidateTrack[]> {
  try {
    const apiUrl =
      'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6' +
      `&gsrsearch=${encodeURIComponent(`filemime:midi ${query} -voice -speech -vocal -spoken`)}` +
      '&gsrlimit=6&prop=imageinfo&iiprop=url|size|mime&format=json';
    const { bytes } = await safeFetchBytes(apiUrl, { maxBytes: 256 * 1024, timeoutMs: 4200 });
    const json = JSON.parse(Buffer.from(bytes).toString('utf8')) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{ url?: string; size?: number; mime?: string }>;
          }
        >;
      };
    };
    const pages = Object.values(json?.query?.pages || {});
    const out: CandidateTrack[] = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      const url = info?.url;
      if (!url) continue;
      if ((info.size || 0) > MAX_MIDI_BYTES || (info.size || 0) < 22) continue;
      const title = p.title || '';
      if (isVoiceOrSpeechCandidate(title, url)) continue;
      if (!/midi/i.test(info.mime || '') && !/\.midi?(?:\?|$)/i.test(url)) continue;
      out.push({
        url,
        title,
        expectedCategory: 'music',
        sourceName: 'Wikimedia Commons',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchWikimediaSfx(query: string): Promise<CandidateTrack[]> {
  try {
    const cleanQ = `${query} -pronunciation -spoken -speech -voice -vocal -reading -interview -audiobook -singing`;
    const apiUrl =
      'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6' +
      `&gsrsearch=${encodeURIComponent(`filetype:audio ${cleanQ}`)}` +
      '&gsrlimit=8&prop=imageinfo&iiprop=url|size|mime|duration&format=json';
    const { bytes } = await safeFetchBytes(apiUrl, { maxBytes: 256 * 1024, timeoutMs: 4200 });
    const json = JSON.parse(Buffer.from(bytes).toString('utf8')) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{ url?: string; size?: number; mime?: string; duration?: number }>;
          }
        >;
      };
    };
    const pages = Object.values(json?.query?.pages || {});
    const out: CandidateTrack[] = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      const url = info?.url;
      if (!url) continue;
      const size = info.size || 0;
      const dur = info.duration;
      if (size > MAX_SFX_BYTES || size < 512) continue;
      if (typeof dur === 'number' && (dur < 0.1 || dur > 22)) continue;
      const title = p.title || '';
      if (isVoiceOrSpeechCandidate(title, url)) continue;
      if (!/\.(wav|ogg|oga|mp3|flac)(?:\?|$)/i.test(url)) continue;
      out.push({
        url,
        title,
        expectedCategory: 'sfx',
        sourceName: 'Wikimedia Commons',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchArchiveOrg(
  query: string,
  expectedCategory: 'music' | 'sfx'
): Promise<CandidateTrack[]> {
  try {
    const q =
      expectedCategory === 'music'
        ? `format:"MIDI" AND (${query}) AND NOT (voice OR speech OR audiobook OR vocals OR karaoke)`
        : `(subject:"sound effects" OR collection:sound_effects OR title:"sound effect") AND (${query}) AND NOT (voice OR speech OR audiobook OR podcast OR spoken OR vocals)`;
    const searchUrl =
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}` +
      '&fl[]=identifier,title&rows=4&output=json';
    const { bytes } = await safeFetchBytes(searchUrl, { maxBytes: 180 * 1024, timeoutMs: 4000 });
    const data = JSON.parse(Buffer.from(bytes).toString('utf8')) as {
      response?: { docs?: Array<{ identifier?: string; title?: string }> };
    };
    const docs = (data?.response?.docs || []).filter(
      (d) => d.identifier && !isVoiceOrSpeechCandidate(d.title || '', d.identifier || '')
    );

    const results: CandidateTrack[] = [];
    await Promise.all(
      docs.slice(0, 3).map(async (doc) => {
        try {
          const metaUrl = `https://archive.org/metadata/${encodeURIComponent(doc.identifier!)}/files`;
          const metaRes = await safeFetchBytes(metaUrl, { maxBytes: 220 * 1024, timeoutMs: 3600 });
          const meta = JSON.parse(Buffer.from(metaRes.bytes).toString('utf8')) as {
            result?: Array<{ name?: string; size?: string | number; format?: string }>;
          };
          const files = meta?.result || [];
          let addedForDoc = 0;
          for (const f of files) {
            if (addedForDoc >= 2) break;
            const fname = f.name || '';
            const fsize = Number(f.size || 0);
            if (isVoiceOrSpeechCandidate(fname, doc.title)) continue;
            if (expectedCategory === 'music') {
              if (!/\.midi?$/i.test(fname)) continue;
              if (fsize > 0 && (fsize > MAX_MIDI_BYTES || fsize < 22)) continue;
            } else {
              if (!/\.(wav|mp3|ogg)$/i.test(fname)) continue;
              if (fsize > 0 && (fsize > MAX_SFX_BYTES || fsize < 1024)) continue;
            }
            const cleanTitle = fname.split('/').pop() || doc.title || fname;
            results.push({
              url: `https://archive.org/download/${encodeURIComponent(doc.identifier!)}/${fname
                .split('/')
                .map((seg) => encodeURIComponent(seg))
                .join('/')}`,
              title: cleanTitle,
              expectedCategory,
              sourceName: 'Internet Archive',
            });
            addedForDoc++;
          }
        } catch {
          // ignore per-item metadata error
        }
      })
    );
    return results;
  } catch {
    return [];
  }
}

async function discoverViaGeminiGoogleSearch(
  prompt: string,
  geminiClient: GoogleGenAI | null
): Promise<{
  midiQueries: string[];
  sfxQueries: string[];
  candidates: CandidateTrack[];
}> {
  if (!geminiClient) {
    return { midiQueries: [], sfxQueries: [], candidates: [] };
  }

  try {
    const searchPrompt =
      `You are finding online audio assets for a 3D Movie Maker animated film about: "${prompt.slice(0, 320)}".\n` +
      `IMPORTANT: STRICTLY EXCLUDE ALL human voices, speech, spoken words, vocals, singing, acapella, audiobooks, or TTS—voices are generated separately!\n` +
      `Use Google Search to find:\n` +
      `1) 3-4 short search keywords for instrumental MIDI (.mid/.midi) background music matching the mood/setting.\n` +
      `2) 4-5 short search keywords for NON-VOICE sound effects (SFX like explosions, lasers, doors, footsteps, thunder, bells, vehicles, animal noises).\n` +
      `3) Any direct downloadable .mid/.midi MIDI URLs or non-voice .wav/.mp3/.ogg SFX URLs (for example from commons.wikimedia.org, archive.org, bitmidi.com, vgmusic.com, or github) found in search results.\n` +
      `Reply concisely listing MIDI_QUERIES: ..., SFX_QUERIES: ..., and URLS: ...`;

    const response = await Promise.race([
      geminiClient.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: searchPrompt,
        config: {
          tools: [{ googleSearch: {} }],
          maxOutputTokens: 900,
        },
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5500)),
    ]);

    if (!response) {
      return { midiQueries: [], sfxQueries: [], candidates: [] };
    }

    const text = response.text || '';
    const chunks =
      (
        response.candidates?.[0]?.groundingMetadata as
          | { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> }
          | undefined
      )?.groundingChunks || [];

    const midiQueries: string[] = [];
    const sfxQueries: string[] = [];

    const midiLine = text.match(/MIDI_QUERIES\s*:\s*([^\n]+)/i);
    if (midiLine) {
      midiLine[1]
        .split(/[,;|]+/)
        .map((s) => s.replace(/^[-*\d.)\s]+|["'`]/g, '').trim())
        .filter((s) => s.length >= 2 && s.length <= 40 && !isVoiceOrSpeechCandidate(s))
        .forEach((s) => midiQueries.push(s));
    }

    const sfxLine = text.match(/SFX_QUERIES\s*:\s*([^\n]+)/i);
    if (sfxLine) {
      sfxLine[1]
        .split(/[,;|]+/)
        .map((s) => s.replace(/^[-*\d.)\s]+|["'`]/g, '').trim())
        .filter((s) => s.length >= 2 && s.length <= 40 && !isVoiceOrSpeechCandidate(s))
        .forEach((s) => sfxQueries.push(s));
    }

    const rawUrls = new Set<string>();
    const urlMatches = text.match(/https?:\/\/[^\s"'<>()[\]]+/gi) || [];
    for (const u of urlMatches) rawUrls.add(u.replace(/[.,;:!?]+$/, ''));

    const pageUrlsToScan: Array<{ url: string; title: string }> = [];
    const directCandidates: CandidateTrack[] = [];

    const addUrlIfAudio = (u: string, titleHint: string, sourceName: string) => {
      if (isVoiceOrSpeechCandidate(u, titleHint)) return;
      if (/\.midi?(?:\?|$)/i.test(u)) {
        directCandidates.push({
          url: u,
          title: titleHint || decodeURIComponent(u.split('/').pop() || 'Online MIDI'),
          expectedCategory: 'music',
          sourceName,
        });
      } else if (/\.(wav|mp3|ogg|oga)(?:\?|$)/i.test(u)) {
        directCandidates.push({
          url: u,
          title: titleHint || decodeURIComponent(u.split('/').pop() || 'Online SFX'),
          expectedCategory: 'sfx',
          sourceName,
        });
      }
    };

    for (const u of rawUrls) {
      addUrlIfAudio(u, '', 'Web Search');
    }

    for (const ch of chunks) {
      const uri = ch?.web?.uri;
      const title = ch?.web?.title || '';
      if (!uri || isVoiceOrSpeechCandidate(uri, title)) continue;
      if (/\.(midi?|wav|mp3|ogg|oga)(?:\?|$)/i.test(uri)) {
        addUrlIfAudio(uri, title, 'Web Search');
      } else if (
        !/google\.com\/search/i.test(uri) &&
        /\b(midi|sfx|sound|audio|bitmidi|vgmusic|archive\.org|wikimedia)\b/i.test(`${uri} ${title}`)
      ) {
        pageUrlsToScan.push({ url: uri, title });
      }
    }

    // Safely extract direct .mid/.wav/.mp3/.ogg links from up to 3 grounded HTML pages
    await Promise.all(
      pageUrlsToScan.slice(0, 3).map(async ({ url, title }) => {
        try {
          const { bytes, contentType, finalUrl } = await safeFetchBytes(url, {
            maxBytes: MAX_HTML_BYTES,
            timeoutMs: 3200,
            accept: 'text/html,application/xhtml+xml',
          });
          if (!contentType.includes('html') && !contentType.includes('text')) return;
          const html = Buffer.from(bytes).toString('utf8');
          const linkRx =
            /(?:href|src)\s*=\s*["']([^"'#]+\.(?:midi?|wav|mp3|ogg|oga)(?:\?[^"']*)?)["']/gi;
          let m: RegExpExecArray | null;
          let count = 0;
          while ((m = linkRx.exec(html)) !== null && count < 5) {
            try {
              const abs = new URL(m[1], finalUrl).toString();
              if (!isVoiceOrSpeechCandidate(abs, title)) {
                addUrlIfAudio(abs, cleanTrackTitle(abs.split('/').pop() || title, 'Web Audio'), 'Web Search');
                count++;
              }
            } catch {
              // ignore bad relative url
            }
          }
        } catch {
          // ignore unreachable discovery page
        }
      })
    );

    return { midiQueries, sfxQueries, candidates: directCandidates };
  } catch {
    return { midiQueries: [], sfxQueries: [], candidates: [] };
  }
}

const THEME_AUDIO_HINTS: Array<{
  re: RegExp;
  midi: string[];
  sfx: string[];
}> = [
  {
    re: /\b(space|alien|ufo|rocket|planet|galaxy|star|sci-fi|scifi|laser|mars|moon|astronaut)\b/i,
    midi: ['space', 'electronic synth', 'star'],
    sfx: ['laser', 'rocket', 'explosion', 'alien'],
  },
  {
    re: /\b(haunted|ghost|spooky|horror|scary|monster|vampire|zombie|castle|halloween|dark|grave)\b/i,
    midi: ['halloween', 'toccata', 'organ fugue'],
    sfx: ['thunder', 'creak door', 'wind howling', 'owl'],
  },
  {
    re: /\b(car|chase|police|race|city|street|traffic|heist|thief|robber|escape)\b/i,
    midi: ['chase', 'jazz action', 'rock'],
    sfx: ['siren', 'car horn', 'crash', 'tire'],
  },
  {
    re: /\b(pirate|ocean|sea|ship|water|beach|shark|island|treasure)\b/i,
    midi: ['sea shanty', 'pirate', 'adventure'],
    sfx: ['waves', 'cannon', 'splash', 'bell'],
  },
  {
    re: /\b(knight|sword|dragon|medieval|magic|wizard|spell|king|queen|castle)\b/i,
    midi: ['medieval', 'classical', 'fanfare'],
    sfx: ['sword clang', 'dragon roar', 'magic chime', 'horse'],
  },
  {
    re: /\b(cat|dog|pet|rat|animal|jungle|forest|farm|bird)\b/i,
    midi: ['cartoon', 'cheerful piano', 'forest'],
    sfx: ['cat meow', 'dog bark', 'bird', 'splash'],
  },
  {
    re: /\b(party|dance|disco|comedy|funny|circus|clown|birthday)\b/i,
    midi: ['ragtime', 'circus', 'funk disco'],
    sfx: ['applause', 'trumpet fanfare', 'boing', 'bell'],
  },
  {
    re: /\b(robot|computer|lab|science|experiment|machine|cyber)\b/i,
    midi: ['techno', 'synth', 'bach'],
    sfx: ['beep', 'electricity spark', 'machine', 'alarm'],
  },
];

function deriveDefaultQueries(prompt: string): { midiQueries: string[]; sfxQueries: string[] } {
  const midiSet = new Set<string>();
  const sfxSet = new Set<string>();

  for (const hint of THEME_AUDIO_HINTS) {
    if (hint.re.test(prompt)) {
      hint.midi.forEach((m) => midiSet.add(m));
      hint.sfx.forEach((s) => sfxSet.add(s));
    }
  }

  // Also pull salient prompt keywords (never voice words)
  const stopWords = new Set([
    'with', 'that', 'this', 'from', 'they', 'them', 'their', 'about', 'into', 'onto',
    'then', 'when', 'where', 'have', 'make', 'movie', 'scene', 'scenes', 'actor',
    'actors', 'story', 'about', 'adventure', 'comedy', 'talk', 'talks', 'talking',
    'voice', 'voices', 'speak', 'speaking', 'dialogue', 'character', 'characters',
  ]);
  const tokens = (prompt || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w) && !isVoiceOrSpeechCandidate(w));

  for (const tok of tokens.slice(0, 4)) {
    if (sfxSet.size < 6) sfxSet.add(tok);
  }

  if (midiSet.size === 0) {
    midiSet.add('adventure');
    midiSet.add('comedy piano');
    midiSet.add('classical theme');
  }
  if (sfxSet.size === 0) {
    sfxSet.add('explosion');
    sfxSet.add('door creak');
    sfxSet.add('bell');
    sfxSet.add('thunder');
  }

  return {
    midiQueries: Array.from(midiSet).slice(0, 4),
    sfxQueries: Array.from(sfxSet).slice(0, 6),
  };
}

export async function findOnlineAudioForMovie(
  req: OnlineAudioSearchRequest,
  geminiClient: GoogleGenAI | null = null
): Promise<DiscoveredOnlineAudioItem[]> {
  const cleanPrompt = String(req.prompt || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 500);
  const maxMidis = Math.max(1, Math.min(8, Number(req.maxMidis) || 4));
  const maxSfx = Math.max(1, Math.min(10, Number(req.maxSfx) || 5));

  const reqMidis = (req.midiQueries || [])
    .map((q) => String(q || '').trim().slice(0, 48))
    .filter((q) => q.length >= 2 && !isVoiceOrSpeechCandidate(q))
    .slice(0, 4);
  const reqSfx = (req.sfxQueries || [])
    .map((q) => String(q || '').trim().slice(0, 48))
    .filter((q) => q.length >= 2 && !isVoiceOrSpeechCandidate(q))
    .slice(0, 6);

  const cacheKey = JSON.stringify({
    p: cleanPrompt.toLowerCase(),
    m: reqMidis,
    s: reqSfx,
    mm: maxMidis,
    ms: maxSfx,
  });
  const cached = searchResultCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.items;
  }

  const derived = deriveDefaultQueries(cleanPrompt);
  const groundedPromise = discoverViaGeminiGoogleSearch(cleanPrompt, geminiClient);

  // Start fast Wikimedia + Archive searches immediately with derived/requested queries
  const initialMidiQueries = reqMidis.length > 0 ? reqMidis : derived.midiQueries;
  const initialSfxQueries = reqSfx.length > 0 ? reqSfx : derived.sfxQueries;

  const [grounded, ...repoLists] = await Promise.all([
    groundedPromise,
    ...initialMidiQueries.slice(0, 3).map((q) => searchWikimediaMidis(q)),
    ...initialMidiQueries.slice(0, 2).map((q) => searchArchiveOrg(q, 'music')),
    ...initialSfxQueries.slice(0, 3).map((q) => searchWikimediaSfx(q)),
    ...initialSfxQueries.slice(0, 2).map((q) => searchArchiveOrg(q, 'sfx')),
  ]);

  // If Gemini Search grounding suggested extra non-voice queries not yet searched, run a quick second wave if needed
  const allCandidates: CandidateTrack[] = [...grounded.candidates];
  for (const list of repoLists) {
    allCandidates.push(...list);
  }

  const extraQueries: Promise<CandidateTrack[]>[] = [];
  for (const gMidi of grounded.midiQueries.slice(0, 2)) {
    if (!initialMidiQueries.includes(gMidi)) {
      extraQueries.push(searchWikimediaMidis(gMidi));
    }
  }
  for (const gSfx of grounded.sfxQueries.slice(0, 2)) {
    if (!initialSfxQueries.includes(gSfx)) {
      extraQueries.push(searchWikimediaSfx(gSfx));
    }
  }
  if (extraQueries.length > 0) {
    const extraLists = await Promise.all(extraQueries);
    for (const list of extraLists) allCandidates.push(...list);
  }

  // Fallback general MIDI pool if specific prompt MIDI queries came back thin
  const midiCandsCount = allCandidates.filter((c) => c.expectedCategory === 'music').length;
  if (midiCandsCount < 3) {
    const fallbackMidis = await Promise.all([
      searchWikimediaMidis('piano'),
      searchArchiveOrg('video game', 'music'),
    ]);
    for (const list of fallbackMidis) allCandidates.push(...list);
  }

  // Deduplicate candidates by URL & keep voice filter strict
  const dedupedMidi: CandidateTrack[] = [];
  const dedupedSfx: CandidateTrack[] = [];
  const seenUrls = new Set<string>();
  for (const cand of allCandidates) {
    if (seenUrls.has(cand.url)) continue;
    if (isVoiceOrSpeechCandidate(cand.title, cand.url)) continue;
    seenUrls.add(cand.url);
    if (cand.expectedCategory === 'music') dedupedMidi.push(cand);
    else dedupedSfx.push(cand);
  }

  // Download & magic-byte-verify candidates concurrently in bounded batches
  const verifiedMidis: DiscoveredOnlineAudioItem[] = [];
  const verifiedSfx: DiscoveredOnlineAudioItem[] = [];
  const seenNames = new Set<string>();

  const downloadPool = async (
    cands: CandidateTrack[],
    targetLimit: number,
    dest: DiscoveredOnlineAudioItem[]
  ) => {
    const slice = cands.slice(0, targetLimit * 3);
    const batchSize = 4;
    for (let i = 0; i < slice.length && dest.length < targetLimit; i += batchSize) {
      const batch = slice.slice(i, i + batchSize);
      const settled = await Promise.all(batch.map((c) => downloadAndVerifyCandidate(c)));
      for (const item of settled) {
        if (!item) continue;
        const nameKey = `${item.category}:${item.name.toLowerCase()}`;
        if (seenNames.has(nameKey)) continue;
        seenNames.add(nameKey);
        dest.push(item);
        if (dest.length >= targetLimit) break;
      }
    }
  };

  await Promise.all([
    downloadPool(dedupedMidi, maxMidis, verifiedMidis),
    downloadPool(dedupedSfx, maxSfx, verifiedSfx),
  ]);

  const combined = [...verifiedMidis, ...verifiedSfx];
  if (searchResultCache.size > 80) {
    const oldest = searchResultCache.keys().next().value;
    if (oldest) searchResultCache.delete(oldest);
  }
  searchResultCache.set(cacheKey, { ts: Date.now(), items: combined });
  return combined;
}
