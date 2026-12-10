import { ImportedAudioCue, Movie, Scene } from '../types/movie';

export const WATCHED_MOVIE_STORAGE_KEY = '3dmm_watched_movie_v1';
const LEGACY_SAVED_SOUNDS_KEYS = ['3dmm_user_imported_sounds_v1', '3dmm_custom_sounds_v1'];

export interface ProjectAudioItem {
  id: string;
  name: string;
  category: 'sfx' | 'speech' | 'music';
  audioData: string;
  midiData?: string;
  isMidi?: boolean;
  sourceLabel?: string;
}

interface StoredWatchedMoviePayload {
  version: 1;
  savedAt: number;
  movie: Movie;
  projectAudioLibrary?: ProjectAudioItem[];
}

function isValidProjectAudioItem(item: unknown): item is ProjectAudioItem {
  if (!item || typeof item !== 'object') return false;
  const obj = item as Partial<ProjectAudioItem>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.name === 'string' &&
    (obj.category === 'sfx' || obj.category === 'speech' || obj.category === 'music') &&
    (Boolean(obj.audioData) || Boolean(obj.midiData))
  );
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

export function clearLegacyCustomSoundsStorage(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  for (const key of LEGACY_SAVED_SOUNDS_KEYS) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

export function clearWatchedMovieStorage(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(WATCHED_MOVIE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function saveWatchedMovieToStorage(
  movie: Movie,
  projectAudioLibrary: ProjectAudioItem[] = []
): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  if (!isValidMovie(movie) || movie.scenes.length === 0) return false;

  const cleanLibrary = projectAudioLibrary.filter(isValidProjectAudioItem).slice(0, 80);

  const basePayload: StoredWatchedMoviePayload = {
    version: 1,
    savedAt: Date.now(),
    movie,
    ...(cleanLibrary.length > 0 ? { projectAudioLibrary: cleanLibrary } : {}),
  };

  try {
    // 1. Save full movie + current project audio library intact
    if (trySetItem(WATCHED_MOVIE_STORAGE_KEY, JSON.stringify(basePayload))) {
      return true;
    }

    // 2. Fallback for localStorage quota: strip inline blobs on stock SNDS.3CN cues while preserving custom audio & library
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
        JSON.stringify({
          version: 1,
          savedAt: Date.now(),
          movie: compactMsndMovie,
          ...(cleanLibrary.length > 0 ? { projectAudioLibrary: cleanLibrary } : {}),
        })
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

export function loadWatchedMovieStateFromStorage(): {
  movie: Movie;
  projectAudioLibrary: ProjectAudioItem[];
} | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  clearLegacyCustomSoundsStorage();
  try {
    const raw = window.localStorage.getItem(WATCHED_MOVIE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredWatchedMoviePayload> | Movie;
    const hasEnvelope = Boolean(parsed && typeof parsed === 'object' && 'movie' in parsed);
    const candidate = hasEnvelope
      ? (parsed as StoredWatchedMoviePayload).movie
      : (parsed as Movie);
    if (!isValidMovie(candidate) || candidate.scenes.length === 0) return null;
    const lib = hasEnvelope && Array.isArray((parsed as StoredWatchedMoviePayload).projectAudioLibrary)
      ? ((parsed as StoredWatchedMoviePayload).projectAudioLibrary || []).filter(isValidProjectAudioItem)
      : [];
    return { movie: candidate, projectAudioLibrary: lib };
  } catch {
    return null;
  }
}

export function loadWatchedMovieFromStorage(): Movie | null {
  return loadWatchedMovieStateFromStorage()?.movie ?? null;
}

