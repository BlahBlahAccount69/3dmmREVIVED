import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import {
  Type,
  type Content,
  type FunctionDeclaration,
  type GoogleGenAI,
  type ToolConfig,
  type ToolListUnion,
} from '@google/genai';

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

const USER_AGENT = 'Mozilla/5.0 (compatible; 3DMM-Studio-WebSurfer/1.0)';
const MAX_MIDI_BYTES = 280 * 1024;
const MAX_SFX_BYTES = 1200 * 1024;
const MAX_HTML_BYTES = 1100 * 1024;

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
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (nums[2] === 0 || nums[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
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
    if (/^(fc|fd)[0-9a-f]{0,2}:/i.test(ip)) return true;
    if (/^fe[89ab][0-9a-f]:/i.test(ip)) return true;
    if (/^ff[0-9a-f]{2}:/i.test(ip)) return true;
    return false;
  }
  return true;
}

export async function validateExternalUrl(rawUrl: string): Promise<URL> {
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

async function readResponseBytesBounded(
  res: Response,
  maxBytes: number,
  truncateOnLimit = false
): Promise<Uint8Array> {
  const cl = Number(res.headers.get('content-length') || 0);
  if (!truncateOnLimit && cl > maxBytes) {
    throw new Error(`Response too large (${cl} > ${maxBytes})`);
  }
  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      if (!truncateOnLimit) throw new Error('Response exceeded size limit');
      return new Uint8Array(ab.slice(0, maxBytes));
    }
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
      if (total + value.byteLength > maxBytes) {
        if (truncateOnLimit) {
          const take = Math.max(0, maxBytes - total);
          if (take > 0) {
            chunks.push(value.subarray(0, take));
            total += take;
          }
          await reader.cancel().catch(() => {});
          break;
        }
        await reader.cancel().catch(() => {});
        throw new Error(`Stream exceeded max size ${maxBytes}`);
      }
      total += value.byteLength;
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
  options: { maxBytes: number; timeoutMs: number; accept?: string; truncateOnLimit?: boolean }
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

    const bytes = await readResponseBytesBounded(res, options.maxBytes, Boolean(options.truncateOnLimit));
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
  const headText = Buffer.from(bytes.subarray(0, Math.min(80, bytes.length)))
    .toString('ascii')
    .trimStart()
    .toLowerCase();
  if (
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('{')
  ) {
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

  // MP3: "ID3" tag or MPEG frame sync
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
    .replace(/<[^>]+>/g, ' ')
    .replace(/\.[a-z0-9]{2,5}(?:\?.*)?$/i, '')
    .replace(/[_+%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base || base.length < 2) return fallback;
  return base.slice(0, 44).trim();
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function stripTags(s: string): string {
  return decodeHtmlEntities(s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

// Rolling memory of recently picked source URLs across prior movies so back-to-back movies stay fresh
const RECENT_URL_LIMIT = 60;
const recentSelectedUrls: string[] = [];

export function markUrlsRecentlyUsed(urls: string[]): void {
  for (const u of urls) {
    if (!u) continue;
    const idx = recentSelectedUrls.indexOf(u);
    if (idx >= 0) recentSelectedUrls.splice(idx, 1);
    recentSelectedUrls.unshift(u);
  }
  if (recentSelectedUrls.length > RECENT_URL_LIMIT) {
    recentSelectedUrls.length = RECENT_URL_LIMIT;
  }
}

function wasRecentlyUsed(url: string): boolean {
  return recentSelectedUrls.includes(url);
}

interface SearchHit {
  title: string;
  url: string;
  sourceName: string;
  kind: 'midi' | 'sfx';
  durationSec?: number;
  recentlyUsed: boolean;
}

function sortFreshFirst(hits: SearchHit[]): SearchHit[] {
  return [...hits].sort((a, b) => Number(a.recentlyUsed) - Number(b.recentlyUsed));
}

async function searchBitmidi(query: string): Promise<SearchHit[]> {
  try {
    const searchUrl = `https://bitmidi.com/search?q=${encodeURIComponent(query)}`;
    const { bytes, finalUrl } = await safeFetchBytes(searchUrl, {
      maxBytes: MAX_HTML_BYTES,
      timeoutMs: 4500,
      accept: 'text/html,application/xhtml+xml',
    });
    const html = Buffer.from(bytes).toString('utf8');
    const hits: SearchHit[] = [];
    const seen = new Set<string>();
    const rx = /<a\b[^>]*href=["'](\/[a-z0-9-]+-mid)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(html)) !== null && hits.length < 14) {
      const rel = m[1];
      const abs = new URL(rel, finalUrl).toString();
      if (seen.has(abs)) continue;
      seen.add(abs);
      const rawText = stripTags(m[2]);
      const slugTitle = rel.replace(/^\//, '').replace(/-mid$/i, '').replace(/-/g, ' ');
      const title = cleanTrackTitle(rawText.length >= 3 ? rawText : slugTitle, 'BitMidi Track');
      if (isVoiceOrSpeechCandidate(title, abs)) continue;
      hits.push({
        title,
        url: abs,
        sourceName: 'BitMidi',
        kind: 'midi',
        recentlyUsed: wasRecentlyUsed(abs),
      });
    }
    return sortFreshFirst(hits).slice(0, 8);
  } catch {
    return [];
  }
}

async function searchMidiWorld(query: string): Promise<SearchHit[]> {
  try {
    const searchUrl = `https://www.midiworld.com/search/?q=${encodeURIComponent(query)}`;
    const { bytes, finalUrl } = await safeFetchBytes(searchUrl, {
      maxBytes: MAX_HTML_BYTES,
      timeoutMs: 4500,
      accept: 'text/html,application/xhtml+xml',
    });
    const html = Buffer.from(bytes).toString('utf8');
    const hits: SearchHit[] = [];
    const seen = new Set<string>();
    const rx =
      /<a\b[^>]*href=["'](https?:\/\/www\.midiworld\.com\/download\/\d+|\/download\/\d+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(html)) !== null && hits.length < 14) {
      const abs = new URL(m[1], finalUrl).toString();
      if (seen.has(abs)) continue;
      seen.add(abs);
      // Capture surrounding list text if anchor text is just "download"
      const ctxStart = Math.max(0, m.index - 140);
      const ctxText = stripTags(html.slice(ctxStart, m.index + m[0].length));
      const anchorText = stripTags(m[2]);
      const chosenRaw =
        anchorText && !/^(?:download|midi|play)$/i.test(anchorText) ? anchorText : ctxText;
      const title = cleanTrackTitle(chosenRaw.replace(/\bdownload\b/gi, ''), 'MidiWorld Track');
      if (isVoiceOrSpeechCandidate(title, abs)) continue;
      hits.push({
        title,
        url: abs,
        sourceName: 'MidiWorld',
        kind: 'midi',
        recentlyUsed: wasRecentlyUsed(abs),
      });
    }
    return sortFreshFirst(hits).slice(0, 8);
  } catch {
    return [];
  }
}

const VGMUSIC_DIRECTORIES: Array<{ url: string; hintRe: RegExp }> = [
  { url: 'https://www.vgmusic.com/music/console/nintendo/snes/', hintRe: /snes|nintendo|mario|zelda|rpg|fantasy|castle|forest|boss|space|star/i },
  { url: 'https://www.vgmusic.com/music/console/nintendo/nes/', hintRe: /nes|8bit|retro|mario|arcade|adventure|castle|action/i },
  { url: 'https://www.vgmusic.com/music/console/nintendo/n64/', hintRe: /n64|3d|race|kart|mario|zelda|spooky|chase|adventure/i },
  { url: 'https://www.vgmusic.com/music/console/sega/genesis/', hintRe: /sega|genesis|sonic|action|chase|robot|cyber|city|fast/i },
  { url: 'https://www.vgmusic.com/music/computer/pc/dos/', hintRe: /pc|dos|sci-fi|scifi|doom|space|horror|mystery|classical/i },
  { url: 'https://www.vgmusic.com/music/console/sony/ps1/', hintRe: /ps1|sony|horror|mystery|orchestra|battle|city|rpg/i },
];

async function searchVgmusic(query: string): Promise<SearchHit[]> {
  try {
    const tokens = query
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);
    const matchingDirs = VGMUSIC_DIRECTORIES.filter((d) => d.hintRe.test(query));
    const dirsToScan = (matchingDirs.length > 0 ? matchingDirs : VGMUSIC_DIRECTORIES).slice(0, 2);

    const hits: SearchHit[] = [];
    const seen = new Set<string>();
    await Promise.all(
      dirsToScan.map(async (dir) => {
        try {
          const { bytes, finalUrl } = await safeFetchBytes(dir.url, {
            maxBytes: MAX_HTML_BYTES,
            timeoutMs: 4500,
            accept: 'text/html',
            truncateOnLimit: true,
          });
          const html = Buffer.from(bytes).toString('utf8');
          const rx = /<a\b[^>]*href=["']([^"'#]+\.midi?)["'][^>]*>([\s\S]*?)<\/a>/gi;
          const dirHits: Array<SearchHit & { score: number }> = [];
          let m: RegExpExecArray | null;
          while ((m = rx.exec(html)) !== null) {
            const href = m[1];
            const abs = new URL(href, finalUrl).toString();
            if (seen.has(abs)) continue;
            const title = cleanTrackTitle(stripTags(m[2]) || href, 'VGMusic MIDI');
            if (isVoiceOrSpeechCandidate(title, abs)) continue;
            const hay = `${title} ${href}`.toLowerCase();
            let score = 0;
            for (const tok of tokens) {
              if (hay.includes(tok)) score += 5;
            }
            if (score === 0 && tokens.length > 0) continue;
            seen.add(abs);
            dirHits.push({
              title,
              url: abs,
              sourceName: 'VGMusic',
              kind: 'midi',
              recentlyUsed: wasRecentlyUsed(abs),
              score: score + (wasRecentlyUsed(abs) ? -10 : 2),
            });
          }
          dirHits.sort((a, b) => b.score - a.score);
          for (const h of dirHits.slice(0, 5)) {
            hits.push({
              title: h.title,
              url: h.url,
              sourceName: h.sourceName,
              kind: h.kind,
              recentlyUsed: h.recentlyUsed,
            });
          }
        } catch {
          // ignore individual directory failure
        }
      })
    );
    return sortFreshFirst(hits).slice(0, 8);
  } catch {
    return [];
  }
}

async function searchWikimediaMidis(query: string): Promise<SearchHit[]> {
  try {
    const apiUrl =
      'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6' +
      `&gsrsearch=${encodeURIComponent(`filemime:midi ${query} -voice -speech -vocal -spoken`)}` +
      '&gsrlimit=8&prop=imageinfo&iiprop=url|size|mime&format=json';
    const { bytes } = await safeFetchBytes(apiUrl, { maxBytes: 256 * 1024, timeoutMs: 4200 });
    const json = JSON.parse(Buffer.from(bytes).toString('utf8')) as {
      query?: {
        pages?: Record<
          string,
          { title?: string; imageinfo?: Array<{ url?: string; size?: number; mime?: string }> }
        >;
      };
    };
    const out: SearchHit[] = [];
    for (const p of Object.values(json?.query?.pages || {})) {
      const info = p.imageinfo?.[0];
      const url = info?.url;
      if (!url) continue;
      if ((info.size || 0) > MAX_MIDI_BYTES || (info.size || 0) < 22) continue;
      const title = cleanTrackTitle(p.title || '', 'Wikimedia MIDI');
      if (isVoiceOrSpeechCandidate(p.title, title, url)) continue;
      if (!/midi/i.test(info.mime || '') && !/\.midi?(?:\?|$)/i.test(url)) continue;
      out.push({
        title,
        url,
        sourceName: 'Wikimedia Commons',
        kind: 'midi',
        recentlyUsed: wasRecentlyUsed(url),
      });
    }
    return sortFreshFirst(out).slice(0, 6);
  } catch {
    return [];
  }
}

async function searchWikimediaSfx(query: string): Promise<SearchHit[]> {
  try {
    const cleanQ = `${query} -pronunciation -spoken -speech -voice -vocal -reading -interview -audiobook -singing`;
    const apiUrl =
      'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6' +
      `&gsrsearch=${encodeURIComponent(`filetype:audio ${cleanQ}`)}` +
      '&gsrlimit=10&prop=imageinfo&iiprop=url|size|mime|duration&format=json';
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
    const out: SearchHit[] = [];
    for (const p of Object.values(json?.query?.pages || {})) {
      const info = p.imageinfo?.[0];
      const url = info?.url;
      if (!url) continue;
      const size = info.size || 0;
      const dur = info.duration;
      if (size > MAX_SFX_BYTES || size < 512) continue;
      if (typeof dur === 'number' && (dur < 0.08 || dur > 22)) continue;
      const title = cleanTrackTitle(p.title || '', 'Wikimedia SFX');
      if (isVoiceOrSpeechCandidate(p.title, title, url)) continue;
      if (!/\.(wav|ogg|oga|mp3|flac)(?:\?|$)/i.test(url)) continue;
      out.push({
        title,
        url,
        sourceName: 'Wikimedia Commons',
        kind: 'sfx',
        ...(typeof dur === 'number' ? { durationSec: Number(dur.toFixed(1)) } : {}),
        recentlyUsed: wasRecentlyUsed(url),
      });
    }
    return sortFreshFirst(out).slice(0, 7);
  } catch {
    return [];
  }
}

async function searchArchiveOrg(query: string, kind: 'midi' | 'sfx'): Promise<SearchHit[]> {
  try {
    const q =
      kind === 'midi'
        ? `format:"MIDI" AND (${query}) AND NOT (voice OR speech OR audiobook OR vocals OR karaoke)`
        : `(subject:"sound effects" OR collection:sound_effects OR title:"sound effect") AND (${query}) AND NOT (voice OR speech OR audiobook OR podcast OR spoken OR vocals)`;
    const searchUrl =
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}` +
      '&fl[]=identifier,title&rows=5&output=json';
    const { bytes } = await safeFetchBytes(searchUrl, { maxBytes: 180 * 1024, timeoutMs: 4200 });
    const data = JSON.parse(Buffer.from(bytes).toString('utf8')) as {
      response?: { docs?: Array<{ identifier?: string; title?: string }> };
    };
    const docs = (data?.response?.docs || []).filter(
      (d) => d.identifier && !isVoiceOrSpeechCandidate(d.title || '', d.identifier || '')
    );

    const out: SearchHit[] = [];
    await Promise.all(
      docs.slice(0, 3).map(async (doc) => {
        try {
          const metaUrl = `https://archive.org/metadata/${encodeURIComponent(doc.identifier!)}/files`;
          const metaRes = await safeFetchBytes(metaUrl, { maxBytes: 240 * 1024, timeoutMs: 3800 });
          const meta = JSON.parse(Buffer.from(metaRes.bytes).toString('utf8')) as {
            result?: Array<{ name?: string; size?: string | number }>;
          };
          let added = 0;
          for (const f of meta?.result || []) {
            if (added >= 2) break;
            const fname = f.name || '';
            const fsize = Number(f.size || 0);
            if (isVoiceOrSpeechCandidate(fname, doc.title)) continue;
            if (kind === 'midi') {
              if (!/\.midi?$/i.test(fname)) continue;
              if (fsize > 0 && (fsize > MAX_MIDI_BYTES || fsize < 22)) continue;
            } else {
              if (!/\.(wav|mp3|ogg)$/i.test(fname)) continue;
              if (fsize > 0 && (fsize > MAX_SFX_BYTES || fsize < 1024)) continue;
            }
            const url = `https://archive.org/download/${encodeURIComponent(doc.identifier!)}/${fname
              .split('/')
              .map((seg) => encodeURIComponent(seg))
              .join('/')}`;
            out.push({
              title: cleanTrackTitle(fname.split('/').pop() || doc.title || fname, kind === 'midi' ? 'Archive MIDI' : 'Archive SFX'),
              url,
              sourceName: 'Internet Archive',
              kind,
              recentlyUsed: wasRecentlyUsed(url),
            });
            added++;
          }
        } catch {
          // ignore per-doc failure
        }
      })
    );
    return sortFreshFirst(out).slice(0, 6);
  } catch {
    return [];
  }
}

export async function browseWebpageForAudioLinks(rawUrl: string): Promise<{
  ok: boolean;
  url: string;
  pageTitle?: string;
  directAudioLinks: Array<{ title: string; url: string; kindHint: 'midi' | 'audio'; recentlyUsed: boolean }>;
  followUpLinks: Array<{ title: string; url: string }>;
  textSnippet?: string;
  error?: string;
}> {
  try {
    const { bytes, contentType, finalUrl } = await safeFetchBytes(rawUrl, {
      maxBytes: MAX_HTML_BYTES,
      timeoutMs: 5000,
      accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
      truncateOnLimit: true,
    });

    const detectedDirect = detectAudioKind(bytes, finalUrl, contentType);
    if (detectedDirect) {
      return {
        ok: true,
        url: finalUrl,
        directAudioLinks: [
          {
            title: cleanTrackTitle(finalUrl.split('/').pop() || 'Direct Audio', 'Direct Audio'),
            url: finalUrl,
            kindHint: detectedDirect.kind === 'midi' ? 'midi' : 'audio',
            recentlyUsed: wasRecentlyUsed(finalUrl),
          },
        ],
        followUpLinks: [],
        textSnippet: `Direct ${detectedDirect.mimeType} binary (${bytes.length} bytes). Ready to call download_and_verify_audio.`,
      };
    }

    const rawHtml = Buffer.from(bytes).toString('utf8');
    const html = rawHtml
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ');
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const pageTitle = titleMatch ? stripTags(titleMatch[1]).slice(0, 120) : undefined;

    const directAudioLinks: Array<{
      title: string;
      url: string;
      kindHint: 'midi' | 'audio';
      recentlyUsed: boolean;
    }> = [];
    const followUpLinks: Array<{ title: string; url: string }> = [];
    const seenAudio = new Set<string>();
    const seenFollow = new Set<string>();

    const attrRx = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = attrRx.exec(html)) !== null) {
      const href = m[1].trim();
      if (!href || href.startsWith('javascript:') || href.startsWith('mailto:')) continue;
      let abs: string;
      try {
        abs = new URL(href, finalUrl).toString();
      } catch {
        continue;
      }
      const rawLabel = stripTags(m[2]);
      let effectiveLabel = rawLabel;
      if (!effectiveLabel || /^(?:download|midi|play|listen|audio|file)$/i.test(effectiveLabel)) {
        const ctxStart = Math.max(0, m.index - 140);
        const ctxText = stripTags(html.slice(ctxStart, m.index)).replace(/\b(?:download|midi|play)\b/gi, '').trim();
        if (ctxText.length >= 3) {
          effectiveLabel = ctxText.split(/[|\n•]+/).pop()?.trim() || effectiveLabel;
        }
      }
      if (isVoiceOrSpeechCandidate(effectiveLabel, abs)) continue;

      const isMidiHref =
        /\.midi?(?:\?|$)/i.test(abs) ||
        /\/uploads\/\d+\.mid/i.test(abs) ||
        /midiworld\.com\/download\/\d+/i.test(abs);
      const isAudioHref = /\.(?:wav|mp3|ogg|oga|flac)(?:\?|$)/i.test(abs);

      if (isMidiHref || isAudioHref) {
        if (!seenAudio.has(abs) && directAudioLinks.length < 20) {
          seenAudio.add(abs);
          directAudioLinks.push({
            title: cleanTrackTitle(effectiveLabel || abs.split('/').pop() || '', isMidiHref ? 'Web MIDI' : 'Web Audio'),
            url: abs,
            kindHint: isMidiHref ? 'midi' : 'audio',
            recentlyUsed: wasRecentlyUsed(abs),
          });
        }
      } else if (
        !seenFollow.has(abs) &&
        followUpLinks.length < 12 &&
        (/\b(mid|midi|sfx|sound|audio|effect|download|bitmidi\.com\/[a-z0-9-]+-mid)\b/i.test(abs) ||
          /bitmidi\.com/i.test(abs)) &&
        !/\/(login|signup|register|privacy|terms|contact|twitter|facebook)\b/i.test(abs)
      ) {
        seenFollow.add(abs);
        followUpLinks.push({
          title: cleanTrackTitle(effectiveLabel || abs.split('/').pop() || abs, 'Web Page'),
          url: abs,
        });
      }
    }

    // Also inspect <audio> / <source> tags and embedded audio URLs
    const srcRx = /(?:src|data-src|data-audio|data-mp3|data-ogg)\s*=\s*["']([^"'#]+\.(?:midi?|wav|mp3|ogg|oga)(?:\?[^"']*)?)["']/gi;
    while ((m = srcRx.exec(html)) !== null && directAudioLinks.length < 24) {
      try {
        const abs = new URL(m[1], finalUrl).toString();
        if (seenAudio.has(abs) || isVoiceOrSpeechCandidate(abs)) continue;
        seenAudio.add(abs);
        const isMidi = /\.midi?(?:\?|$)/i.test(abs);
        directAudioLinks.push({
          title: cleanTrackTitle(abs.split('/').pop() || 'Embedded Audio', isMidi ? 'Web MIDI' : 'Web Audio'),
          url: abs,
          kindHint: isMidi ? 'midi' : 'audio',
          recentlyUsed: wasRecentlyUsed(abs),
        });
      } catch {
        // ignore bad url
      }
    }

    const bodyNoScripts = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ');
    const textSnippet = stripTags(bodyNoScripts).slice(0, 1000);

    return {
      ok: true,
      url: finalUrl,
      pageTitle,
      directAudioLinks,
      followUpLinks,
      textSnippet,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      url: rawUrl,
      directAudioLinks: [],
      followUpLinks: [],
      error: err instanceof Error ? err.message : 'Failed fetching webpage',
    };
  }
}

async function resolveBitmidiOrTrackPageUrl(rawUrl: string): Promise<{ url: string; inferredTitle?: string }> {
  // If Gemini passed a BitMidi track page (e.g. https://bitmidi.com/mario-bros-theme-mid), resolve <a href="/uploads/123.mid">
  if (/^https?:\/\/(?:www\.)?bitmidi\.com\/[^?]+-mid\/?$/i.test(rawUrl)) {
    const inspected = await browseWebpageForAudioLinks(rawUrl);
    const midiLink = inspected.directAudioLinks.find((l) => l.kindHint === 'midi');
    if (midiLink) {
      return { url: midiLink.url, inferredTitle: inspected.pageTitle || midiLink.title };
    }
  }
  return { url: rawUrl };
}

export async function downloadAndVerifyOnlineAudio(params: {
  url: string;
  title: string;
  category: 'music' | 'sfx';
  sourceName?: string;
}): Promise<{ ok: boolean; item?: DiscoveredOnlineAudioItem; reason?: string }> {
  const { url, title, category, sourceName } = params;
  if (isVoiceOrSpeechCandidate(title, url)) {
    return { ok: false, reason: 'Rejected: looks like human voice/speech/singing (use SAPI4 TTS for voices).' };
  }

  try {
    const resolved = await resolveBitmidiOrTrackPageUrl(url);
    const fetchUrl = resolved.url;
    if (isVoiceOrSpeechCandidate(resolved.inferredTitle, fetchUrl)) {
      return { ok: false, reason: 'Rejected: resolved track title/URL indicates voice or singing.' };
    }

    const { bytes, contentType, finalUrl } = await safeFetchBytes(fetchUrl, {
      maxBytes: category === 'music' ? MAX_MIDI_BYTES : MAX_SFX_BYTES,
      timeoutMs: 6000,
    });
    const detected = detectAudioKind(bytes, finalUrl, contentType);
    if (!detected) {
      return {
        ok: false,
        reason: 'Downloaded content is not valid MIDI (MThd) or WAV/MP3/OGG/FLAC binary audio (possibly an HTML page). Use browse_webpage first.',
      };
    }
    if (category === 'music' && detected.kind !== 'midi') {
      return { ok: false, reason: `Expected a MIDI file for music, got ${detected.mimeType}.` };
    }
    if (category === 'sfx' && detected.kind !== 'sfx') {
      return { ok: false, reason: 'Expected WAV/MP3/OGG SFX audio, got MIDI.' };
    }

    const hostLabel = (() => {
      try {
        return new URL(url).hostname.replace(/^www\./, '');
      } catch {
        return 'Web';
      }
    })();
    const hash = crypto.createHash('sha1').update(finalUrl).digest('hex').slice(0, 10);
    const cleanName = cleanTrackTitle(
      title || resolved.inferredTitle || finalUrl.split('/').pop() || '',
      detected.kind === 'midi' ? 'Web MIDI' : 'Web SFX'
    );
    const dataUrl = `data:${detected.mimeType};base64,${Buffer.from(bytes).toString('base64')}`;

    return {
      ok: true,
      item: {
        id: `online_${detected.kind}_${hash}`,
        name: cleanName,
        category: detected.kind === 'midi' ? 'music' : 'sfx',
        isMidi: detected.kind === 'midi',
        mimeType: detected.mimeType,
        dataUrl,
        sourceUrl: url,
        sourceName: sourceName || hostLabel,
      },
    };
  } catch (err: unknown) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Download failed',
    };
  }
}

const searchMidiSitesDecl: FunctionDeclaration = {
  name: 'search_midi_sites',
  description:
    'Search live MIDI websites across the web (BitMidi bitmidi.com, MidiWorld midiworld.com, VGMusic vgmusic.com, Wikimedia Commons, and Internet Archive) for instrumental .mid background music matching a mood, theme, genre, game, or scene.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: 'Search keywords for instrumental MIDI music (no voice/vocal/karaoke terms), e.g. "halloween spooky", "space sci-fi synth", "jazz chase", "pirate sea shanty".',
      },
      site: {
        type: Type.STRING,
        description: 'Optional target site: "all" (default), "bitmidi", "midiworld", "vgmusic", "wikimedia", or "archive".',
      },
    },
    required: ['query'],
  },
};

const searchSfxSitesDecl: FunctionDeclaration = {
  name: 'search_sfx_sites',
  description:
    'Search live non-voice sound effect repositories (Wikimedia Commons SFX, Internet Archive SFX) for real sound effect files (.wav/.mp3/.ogg). Never returns voices or speech.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: 'Sound effect keywords (non-voice only!), e.g. "laser blast", "police siren", "thunderstorm", "creaking door", "rocket launch", "sword clang".',
      },
    },
    required: ['query'],
  },
};

const browseWebpageDecl: FunctionDeclaration = {
  name: 'browse_webpage',
  description:
    'Fetch and inspect any public webpage (such as pages found via Google Search, bitmidi.com, vgmusic.com, midiworld.com, GitHub, archive.org, SFX sites) to extract direct downloadable .mid/.wav/.mp3/.ogg audio URLs and follow-up track links.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      url: {
        type: Type.STRING,
        description: 'Full http/https webpage URL to browse.',
      },
    },
    required: ['url'],
  },
};

const downloadAndVerifyAudioDecl: FunctionDeclaration = {
  name: 'download_and_verify_audio',
  description:
    'Download and verify an online MIDI (.mid/.midi, or BitMidi track page / MidiWorld download URL) or non-voice SFX (.wav/.mp3/.ogg) so it becomes ready for the movie. Rejects voices, speech, HTML error pages, and invalid binaries.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      url: {
        type: Type.STRING,
        description: 'Direct audio/MIDI URL (or BitMidi/MidiWorld track download URL) to download and verify.',
      },
      title: {
        type: Type.STRING,
        description: 'Descriptive short name for this MIDI or SFX track in the movie (e.g. "BitMidi Haunted Mansion" or "Laser Zap SFX").',
      },
      category: {
        type: Type.STRING,
        description: 'Must be "music" (for MIDI) or "sfx" (for non-voice sound effects).',
      },
      sourceName: {
        type: Type.STRING,
        description: 'Optional website source label, e.g. "BitMidi", "VGMusic", "MidiWorld", "Web Search".',
      },
    },
    required: ['url', 'title', 'category'],
  },
};

export async function surfWebForMovieAudio(options: {
  prompt: string;
  client: GoogleGenAI;
  modelChain: ReadonlyArray<{ model: string; thinkingLevel?: 'MINIMAL' | 'LOW' }>;
  timeoutMs?: number;
  skipMidis?: boolean;
}): Promise<DiscoveredOnlineAudioItem[]> {
  const { prompt, client, modelChain, timeoutMs = 24000, skipMidis = false } = options;
  const cleanPrompt = String(prompt || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 500);
  const startedAt = Date.now();
  const collected = new Map<string, DiscoveredOnlineAudioItem>();
  const usedNames = new Set<string>();

  const recentUrlsNote =
    recentSelectedUrls.length > 0
      ? `\nURLs used in recent movies (AVOID picking these again so this movie has fresh audio!):\n${recentSelectedUrls.slice(0, 15).join('\n')}`
      : '';

  const surfingPrompt = skipMidis
    ? `You are the Audio Researcher for a 3D Movie Maker film.\n` +
      `Movie concept: "${cleanPrompt || 'Creative multi-scene 3D Movie Maker adventure'}"\n\n` +
      `YOUR TASK:\n` +
      `Actively surf the live web using Google Search AND your web-surfing tools (search_sfx_sites, browse_webpage, download_and_verify_audio) to gather fresh, varied NON-VOICE sound effects tailored to THIS story's scenes and actions:\n` +
      `- DO NOT search for, download, or include ANY MIDI music tracks (category: "music" is DISABLED for this movie).\n` +
      `- Gather ONLY 4 to 6 distinct NON-VOICE sound effects (category: "sfx") matching concrete actions/props/settings in this story (lasers, explosions, sirens, doors, thunder, footsteps, animals, magic chimes, engines, bells, crashes, etc.).\n\n` +
      `CRITICAL RULES:\n` +
      `- STRICTLY EXCLUDE ALL VOICES, SPEECH, SINGING, VOCALS, LYRICS, KARAOKE, SPOKEN WORDS, OR PRONUNCIATIONS (spoken dialogue is generated separately by SAPI4 TTS).\n` +
      `- Do NOT reuse generic tracks from previous movies—tailor queries across Wikimedia Commons, Internet Archive, and Google Search!` +
      recentUrlsNote +
      `\n- Call download_and_verify_audio on every candidate you want to include. Only tracks confirmed ok:true by download_and_verify_audio will exist for the movie!\n` +
      `- Work fast in parallel batches of tool calls. Stop once you have verified 4-6 SFX.`
    : `You are the Audio Researcher for a 3D Movie Maker film.\n` +
      `Movie concept: "${cleanPrompt || 'Creative multi-scene 3D Movie Maker adventure'}"\n\n` +
      `YOUR TASK:\n` +
      `Actively surf the live web using Google Search AND your web-surfing tools (search_midi_sites, search_sfx_sites, browse_webpage, download_and_verify_audio) to gather fresh, varied audio tailored specifically to THIS story's scenes and actions:\n` +
      `1) Gather 3 to 5 distinct instrumental MIDI music tracks (category: "music") from MIDI sites like BitMidi (bitmidi.com), VGMusic (vgmusic.com), MidiWorld (midiworld.com), Internet Archive, Wikimedia Commons, or any web search result.\n` +
      `2) Gather 4 to 6 distinct NON-VOICE sound effects (category: "sfx") matching concrete actions/props/settings in this story (lasers, explosions, sirens, doors, thunder, footsteps, animals, magic chimes, engines, bells, crashes, etc.).\n\n` +
      `CRITICAL RULES:\n` +
      `- STRICTLY EXCLUDE ALL VOICES, SPEECH, SINGING, VOCALS, LYRICS, KARAOKE, SPOKEN WORDS, OR PRONUNCIATIONS (spoken dialogue is generated separately by SAPI4 TTS).\n` +
      `- Do NOT reuse generic tracks from previous movies—tailor queries and pick varied, fitting music & SFX across multiple sites (including bitmidi.com / vgmusic.com / midiworld.com / Google Search pages)!` +
      recentUrlsNote +
      `\n- Call download_and_verify_audio on every candidate you want to include. Only tracks confirmed ok:true by download_and_verify_audio will exist for the movie!\n` +
      `- Work fast in parallel batches of tool calls. Stop once you have verified 3-5 MIDIs and 4-6 SFX.`;

  const tools: ToolListUnion = [
    { googleSearch: {} },
    {
      functionDeclarations: skipMidis
        ? [searchSfxSitesDecl, browseWebpageDecl, downloadAndVerifyAudioDecl]
        : [searchMidiSitesDecl, searchSfxSitesDecl, browseWebpageDecl, downloadAndVerifyAudioDecl],
    },
  ];
  const toolConfig: ToolConfig = { includeServerSideToolInvocations: true };

  // Prefer gemini-4-hydrogen first for multi-tool web surfing when present in chain, deduplicating identical model names
  const seenModelNames = new Set<string>();
  const orderedModels = [
    ...modelChain.filter((m) => /gemini-4/i.test(m.model)),
    ...modelChain.filter((m) => !/gemini-4/i.test(m.model)),
  ].filter((m) => {
    if (seenModelNames.has(m.model)) return false;
    seenModelNames.add(m.model);
    return true;
  });

  const executeToolCall = async (name: string, args: Record<string, unknown>) => {
    if (name === 'search_midi_sites') {
      if (skipMidis) {
        return { results: [], note: 'MIDI search disabled for this movie.' };
      }
      const q = String(args.query || '').trim().slice(0, 64);
      const site = String(args.site || 'all').toLowerCase();
      if (!q || isVoiceOrSpeechCandidate(q)) {
        return { results: [], note: 'Empty or voice-related query skipped.' };
      }
      const tasks: Array<Promise<SearchHit[]>> = [];
      if (site === 'all' || site === 'bitmidi') tasks.push(searchBitmidi(q));
      if (site === 'all' || site === 'midiworld') tasks.push(searchMidiWorld(q));
      if (site === 'all' || site === 'vgmusic') tasks.push(searchVgmusic(q));
      if (site === 'all' || site === 'wikimedia') tasks.push(searchWikimediaMidis(q));
      if (site === 'all' || site === 'archive') tasks.push(searchArchiveOrg(q, 'midi'));
      const lists = await Promise.all(tasks);
      const merged: SearchHit[] = [];
      const seen = new Set<string>();
      for (const list of lists) {
        for (const hit of list) {
          if (seen.has(hit.url)) continue;
          seen.add(hit.url);
          merged.push(hit);
        }
      }
      return { results: sortFreshFirst(merged).slice(0, 18) };
    }

    if (name === 'search_sfx_sites') {
      const q = String(args.query || '').trim().slice(0, 64);
      if (!q || isVoiceOrSpeechCandidate(q)) {
        return { results: [], note: 'Empty or voice-related query skipped.' };
      }
      const [wiki, arch] = await Promise.all([
        searchWikimediaSfx(q),
        searchArchiveOrg(q, 'sfx'),
      ]);
      const seen = new Set<string>();
      const merged: SearchHit[] = [];
      for (const hit of [...wiki, ...arch]) {
        if (seen.has(hit.url)) continue;
        seen.add(hit.url);
        merged.push(hit);
      }
      return { results: sortFreshFirst(merged).slice(0, 16) };
    }

    if (name === 'browse_webpage') {
      const url = String(args.url || '').trim();
      if (!url) return { ok: false, error: 'URL missing' };
      return await browseWebpageForAudioLinks(url);
    }

    if (name === 'download_and_verify_audio') {
      const url = String(args.url || '').trim();
      const rawTitle = String(args.title || '').trim();
      const cat = String(args.category || '').toLowerCase() === 'music' ? 'music' : 'sfx';
      const sourceName = args.sourceName ? String(args.sourceName).trim().slice(0, 32) : undefined;
      if (!url) return { ok: false, reason: 'URL required' };
      if (skipMidis && (cat === 'music' || /\.midi?(?:\?|$)/i.test(url))) {
        return { ok: false, reason: 'MIDIs are disabled for this movie.' };
      }
      if (collected.has(url)) {
        const existing = collected.get(url)!;
        return {
          ok: true,
          alreadyVerified: true,
          registeredSoundName: existing.name,
          category: existing.category,
          isMidi: existing.isMidi,
        };
      }
      const res = await downloadAndVerifyOnlineAudio({ url, title: rawTitle, category: cat, sourceName });
      if (!res.ok || !res.item) {
        return { ok: false, reason: res.reason || 'Verification failed' };
      }
      // Guarantee collision-free registered name for Phase 2 movie plan
      let uniqueName = res.item.name;
      let suffix = 2;
      while (usedNames.has(`${res.item.category}:${uniqueName.toLowerCase()}`)) {
        uniqueName = `${res.item.name.slice(0, 38)} ${suffix++}`;
      }
      res.item.name = uniqueName;
      usedNames.add(`${res.item.category}:${uniqueName.toLowerCase()}`);
      collected.set(url, res.item);

      const midiCount = Array.from(collected.values()).filter((x) => x.isMidi).length;
      const sfxCount = Array.from(collected.values()).filter((x) => !x.isMidi).length;
      return {
        ok: true,
        registeredSoundName: res.item.name,
        category: res.item.category,
        isMidi: res.item.isMidi,
        sourceName: res.item.sourceName,
        sourceUrl: res.item.sourceUrl,
        verifiedProgress: { midis: midiCount, sfx: sfxCount },
      };
    }

    return { ok: false, error: `Unknown tool: ${name}` };
  };

  for (const entry of orderedModels) {
    if (Date.now() - startedAt > timeoutMs - 2000) break;
    try {
      const contents: Content[] = [{ role: 'user', parts: [{ text: surfingPrompt }] }];
      const discoveredFallbackUrls: Array<{ url: string; title: string; kind: 'music' | 'sfx' }> = [];

      for (let round = 0; round < 5; round++) {
        const remainingMs = timeoutMs - (Date.now() - startedAt);
        if (remainingMs < 2500) break;

        const roundTimeoutMs = Math.min(remainingMs, 8000);
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), roundTimeoutMs);
        let resp;
        try {
          resp = await client.models.generateContent({
            model: entry.model,
            contents,
            config: {
              tools,
              toolConfig,
              maxOutputTokens: 2048,
              abortSignal: ac.signal,
            },
          });
        } finally {
          clearTimeout(timer);
        }

        if (!resp) break;

        const modelContent = resp.candidates?.[0]?.content;
        if (modelContent) {
          contents.push(modelContent);
        }

        // Capture any audio/MIDI URLs mentioned in grounding chunks or response text as backup for auto-verify if Gemini didn't finish downloading
        const chunks =
          (
            resp.candidates?.[0]?.groundingMetadata as
              | { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> }
              | undefined
          )?.groundingChunks || [];
        for (const ch of chunks) {
          const uri = ch?.web?.uri;
          const title = ch?.web?.title || '';
          if (!uri || isVoiceOrSpeechCandidate(uri, title)) continue;
          if (/\.midi?(?:\?|$)|bitmidi\.com\/[a-z0-9-]+-mid|midiworld\.com\/download\/\d+/i.test(uri)) {
            if (!skipMidis) {
              discoveredFallbackUrls.push({ url: uri, title: cleanTrackTitle(title, 'Online MIDI'), kind: 'music' });
            }
          } else if (/\.(wav|mp3|ogg|oga)(?:\?|$)/i.test(uri)) {
            discoveredFallbackUrls.push({ url: uri, title: cleanTrackTitle(title, 'Online SFX'), kind: 'sfx' });
          }
        }
        const rawText = resp.text || '';
        const textUrls = rawText.match(/https?:\/\/[^\s"'<>()[\]]+/gi) || [];
        for (const uRaw of textUrls) {
          const u = uRaw.replace(/[.,;:!?]+$/, '');
          if (isVoiceOrSpeechCandidate(u)) continue;
          if (/\.midi?(?:\?|$)|bitmidi\.com\/[a-z0-9-]+-mid|midiworld\.com\/download\/\d+/i.test(u)) {
            if (!skipMidis) {
              discoveredFallbackUrls.push({
                url: u,
                title: cleanTrackTitle(u.split('/').pop() || '', 'Online MIDI'),
                kind: 'music',
              });
            }
          } else if (/\.(wav|mp3|ogg|oga)(?:\?|$)/i.test(u)) {
            discoveredFallbackUrls.push({
              url: u,
              title: cleanTrackTitle(u.split('/').pop() || '', 'Online SFX'),
              kind: 'sfx',
            });
          }
        }

        const fnCalls = resp.functionCalls;
        if (!fnCalls || fnCalls.length === 0) {
          break;
        }

        const results = await Promise.all(
          fnCalls.map(async (fc) => {
            try {
              return await executeToolCall(
                fc.name || '',
                (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>
              );
            } catch (err: unknown) {
              return { ok: false, error: err instanceof Error ? err.message : 'Tool error' };
            }
          })
        );

        contents.push({
          role: 'user',
          parts: fnCalls.map((fc, idx) => ({
            functionResponse: {
              id: fc.id,
              name: fc.name || '',
              response: results[idx] as Record<string, unknown>,
            },
          })),
        });

        const midiCount = Array.from(collected.values()).filter((x) => x.isMidi).length;
        const sfxCount = Array.from(collected.values()).filter((x) => !x.isMidi).length;
        if (skipMidis ? sfxCount >= 5 : midiCount >= 5 && sfxCount >= 6) {
          break;
        }
      }

      // If Gemini surfaced direct URLs via Google Search text/grounding without calling download_and_verify_audio before budget ended, verify up to a few of those exact discovered URLs
      const curMidi = Array.from(collected.values()).filter((x) => x.isMidi).length;
      const curSfx = Array.from(collected.values()).filter((x) => !x.isMidi).length;
      if (((skipMidis ? false : curMidi < 2) || curSfx < 2) && discoveredFallbackUrls.length > 0) {
        const toVerify = discoveredFallbackUrls
          .filter((d) => !collected.has(d.url) && (!skipMidis || d.kind !== 'music'))
          .slice(0, 6);
        await Promise.all(
          toVerify.map((d) =>
            executeToolCall('download_and_verify_audio', {
              url: d.url,
              title: d.title,
              category: d.kind,
            })
          )
        );
      }

      if (collected.size > 0) {
        const out = Array.from(collected.values());
        return skipMidis ? out.filter((x) => !x.isMidi && x.category !== 'music') : out;
      }
      // If model completed cleanly with 0 collected (unlikely), stop trying other models unless API errored
      break;
    } catch (err) {
      console.warn(`Web-surfing audio pass failed on model=${entry.model}:`, err instanceof Error ? err.message : err);
    }
  }

  const out = Array.from(collected.values());
  return skipMidis ? out.filter((x) => !x.isMidi && x.category !== 'music') : out;
}
