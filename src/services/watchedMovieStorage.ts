import { ImportedAudioCue, Movie, Scene } from '../types/movie';

export const WATCHED_MOVIE_STORAGE_KEY = '3dmm_watched_movie_v1';
export const CUSTOM_SOUNDS_STORAGE_KEY = '3dmm_custom_sounds_v1';

interface StoredWatchedMoviePayload {
  version: 1;
  savedAt: number;
  movie: Movie;
}

export interface StoredCustomSound {
  id: string;
  name: string;
  category: 'sfx' | 'speech' | 'music';
  audioData: string;
  midiData?: string;
  isMidi?: boolean;
  waitForFinish?: boolean;
  savedAt: number;
}

interface StoredCustomSoundsPayload {
  version: 1;
  items: StoredCustomSound[];
}

function isValidScene(s: unknown): s is Scene {
  if (!s || typeof s !== 'object') return false;
  const obj = s as Partial<Scene>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.bkgdCno === 'number' &&
    typeof obj.sceneName === 'string' &&
    typeof obj.totalFrames === 'number' &&
    Array.isArray(obj.actors) &&
    Array.isArray(obj.props) &&
    Array.isArray(obj.audios)
  );
}

function isValidMovie(m: unknown): m is Movie {
  if (!m || typeof m !== 'object') return false;
  const obj = m as Partial<Movie>;
  if (typeof obj.title !== 'string' || !Array.isArray(obj.scenes)) return false;
  return obj.scenes.every(isValidScene);
}

function trySetItem(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function stripAudioPayload(cue: ImportedAudioCue, stripAllInlineData: boolean): ImportedAudioCue {
  const hasCatalogMsndFallback =
    typeof cue.msndCno === 'number' && cue.msndCno >= 0 && !cue.isCustomAudio;
  if (!stripAllInlineData && !hasCatalogMsndFallback) {
    return cue;
  }
  return {
    ...cue,
    audioData: '',
    ...(cue.midiData && (stripAllInlineData || hasCatalogMsndFallback)
      ? { midiData: undefined }
      : {}),
    ...(cue.playlist
      ? {
          playlist: cue.playlist.map((p) => ({
            ...p,
            audioData: undefined,
            midiData: undefined,
          })),
        }
      : {}),
  };
}

export function inferCueCategory(
  cue: Pick<ImportedAudioCue, 'category' | 'isMidi' | 'midiData' | 'filename' | 'ttsVoice'>
): 'sfx' | 'speech' | 'music' {
  if (cue.category === 'sfx' || cue.category === 'speech' || cue.category === 'music') {
    return cue.category;
  }
  if (cue.isMidi || cue.midiData) return 'music';
  if (cue.ttsVoice) return 'speech';
  const name = cue.filename || '';
  if (/\b(music|midi|song|theme|score|bgm|tune)\b/i.test(name)) return 'music';
  if (/\b(sfx|effect|bang|boom|crash|door|step|laser|horn|bark|bell|pop|thud|whoosh)\b/i.test(name)) {
    return 'sfx';
  }
  return 'speech';
}

export function isCustomAudioCue(cue: ImportedAudioCue): boolean {
  if (cue.isStopper) return false;
  if (cue.isCustomAudio) return Boolean(cue.audioData || cue.midiData || (cue.playlist && cue.playlist.length > 0));
  return cue.msndCno === undefined && Boolean(cue.audioData || cue.midiData);
}

export function clearWatchedMovieStorage(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(WATCHED_MOVIE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function saveWatchedMovieToStorage(movie: Movie): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  if (!isValidMovie(movie) || movie.scenes.length === 0) return false;

  const basePayload: StoredWatchedMoviePayload = {
    version: 1,
    savedAt: Date.now(),
    movie,
  };

  try {
    // 1. Save full movie intact (including all custom/TTS audio & MIDI data)
    if (trySetItem(WATCHED_MOVIE_STORAGE_KEY, JSON.stringify(basePayload))) {
      return true;
    }

    // 2. Fallback for localStorage quota: strip inline blobs on stock SNDS.3CN cues while preserving custom audio
    const compactMsndMovie: Movie = {
      ...movie,
      scenes: movie.scenes.map((sc) => ({
        ...sc,
        audios: sc.audios.map((cue) => stripAudioPayload(cue, false)),
      })),
    };
    if (
      trySetItem(
        WATCHED_MOVIE_STORAGE_KEY,
        JSON.stringify({ version: 1, savedAt: Date.now(), movie: compactMsndMovie })
      )
    ) {
      return true;
    }

    // 3. Last-resort quota fallback: strip oversized inline audio blobs (> 24 KB) while preserving choreography
    const ultraCompactMovie: Movie = {
      ...movie,
      scenes: movie.scenes.map((sc) => ({
        ...sc,
        audios: sc.audios.map((cue) => {
          const totalLen = (cue.audioData?.length || 0) + (cue.midiData?.length || 0);
          return totalLen > 24576 ? stripAudioPayload(cue, true) : stripAudioPayload(cue, false);
        }),
      })),
    };
    return trySetItem(
      WATCHED_MOVIE_STORAGE_KEY,
      JSON.stringify({ version: 1, savedAt: Date.now(), movie: ultraCompactMovie })
    );
  } catch {
    return false;
  }
}

export function loadWatchedMovieFromStorage(): Movie | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(WATCHED_MOVIE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredWatchedMoviePayload> | Movie;
    const candidate =
      parsed && typeof parsed === 'object' && 'movie' in parsed
        ? (parsed as StoredWatchedMoviePayload).movie
        : (parsed as Movie);
    if (!isValidMovie(candidate) || candidate.scenes.length === 0) return null;
    return candidate;
  } catch {
    return null;
  }
}

function isValidStoredCustomSound(item: unknown): item is StoredCustomSound {
  if (!item || typeof item !== 'object') return false;
  const obj = item as Partial<StoredCustomSound>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.name === 'string' &&
    (obj.category === 'sfx' || obj.category === 'speech' || obj.category === 'music') &&
    (Boolean(obj.audioData) || Boolean(obj.midiData))
  );
}

export function loadCustomSoundsFromStorage(): StoredCustomSound[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_SOUNDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<StoredCustomSoundsPayload> | StoredCustomSound[];
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.items)
        ? parsed.items
        : [];
    return arr.filter(isValidStoredCustomSound);
  } catch {
    return [];
  }
}

function saveCustomSoundsListToStorage(list: StoredCustomSound[]): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  const trimmed = list.slice(0, 50);
  for (let limit = trimmed.length; limit >= 0; limit--) {
    const slice = trimmed.slice(0, limit);
    const payload: StoredCustomSoundsPayload = { version: 1, items: slice };
    if (trySetItem(CUSTOM_SOUNDS_STORAGE_KEY, JSON.stringify(payload))) {
      return true;
    }
  }
  return false;
}

function cuePayloadSignature(item: {
  category: 'sfx' | 'speech' | 'music';
  audioData?: string;
  midiData?: string;
  name: string;
}): string {
  const data = item.midiData || item.audioData || '';
  return `${item.category}::${item.name.trim().toLowerCase()}::${data.length}:${data.slice(0, 64)}`;
}

export function upsertCustomSoundInStorage(cue: ImportedAudioCue): StoredCustomSound[] {
  if (!isCustomAudioCue(cue)) return loadCustomSoundsFromStorage();
  const payloadAudio = cue.audioData || cue.playlist?.find((p) => p.audioData)?.audioData || '';
  const payloadMidi = cue.midiData || cue.playlist?.find((p) => p.midiData)?.midiData;
  if (!payloadAudio && !payloadMidi) return loadCustomSoundsFromStorage();

  const category = inferCueCategory(cue);
  const entry: StoredCustomSound = {
    id: cue.id || 'csnd_' + Math.random().toString(36).substring(2, 9),
    name: cue.filename || (category === 'music' ? 'Custom Music' : category === 'sfx' ? 'Custom SFX' : 'Custom Voice'),
    category,
    audioData: payloadAudio,
    ...(payloadMidi ? { midiData: payloadMidi, isMidi: true } : {}),
    ...(cue.waitForFinish ? { waitForFinish: true } : {}),
    savedAt: Date.now(),
  };

  const existing = loadCustomSoundsFromStorage();
  const sig = cuePayloadSignature(entry);
  const deduped = [
    entry,
    ...existing.filter((item) => cuePayloadSignature(item) !== sig),
  ];
  saveCustomSoundsListToStorage(deduped);
  return deduped;
}

export function syncMovieCustomSoundsToStorage(movie: Movie): StoredCustomSound[] {
  const existing = loadCustomSoundsFromStorage();
  const bySig = new Map<string, StoredCustomSound>();
  for (const item of existing) {
    bySig.set(cuePayloadSignature(item), item);
  }

  let changed = false;
  for (const sc of movie.scenes) {
    for (const cue of sc.audios) {
      if (!isCustomAudioCue(cue)) continue;
      const payloadAudio = cue.audioData || cue.playlist?.find((p) => p.audioData)?.audioData || '';
      const payloadMidi = cue.midiData || cue.playlist?.find((p) => p.midiData)?.midiData;
      if (!payloadAudio && !payloadMidi) continue;
      const category = inferCueCategory(cue);
      const entry: StoredCustomSound = {
        id: cue.id || 'csnd_' + Math.random().toString(36).substring(2, 9),
        name:
          cue.filename ||
          (category === 'music' ? 'Custom Music' : category === 'sfx' ? 'Custom SFX' : 'Custom Voice'),
        category,
        audioData: payloadAudio,
        ...(payloadMidi ? { midiData: payloadMidi, isMidi: true } : {}),
        ...(cue.waitForFinish ? { waitForFinish: true } : {}),
        savedAt: Date.now(),
      };
      const sig = cuePayloadSignature(entry);
      if (!bySig.has(sig)) {
        bySig.set(sig, entry);
        changed = true;
      }
    }
  }

  const nextList = Array.from(bySig.values()).sort((a, b) => b.savedAt - a.savedAt);
  if (changed) {
    saveCustomSoundsListToStorage(nextList);
  }
  return nextList;
}

export function removeCustomSoundFromStorage(id: string): StoredCustomSound[] {
  const existing = loadCustomSoundsFromStorage();
  const next = existing.filter((item) => item.id !== id);
  saveCustomSoundsListToStorage(next);
  return next;
}
