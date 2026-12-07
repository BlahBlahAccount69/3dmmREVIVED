import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ImportedAudioCue, Movie } from '../types/movie';
import { CatalogSoundItem, sound3DMM } from '../services/soundLibrary';
import {
  inferCueCategory,
  isCustomAudioCue,
  loadCustomSoundsFromStorage,
  removeCustomSoundFromStorage,
  StoredCustomSound,
  upsertCustomSoundInStorage,
} from '../services/watchedMovieStorage';
import { Mic, Music, Play, RotateCcw, Square, Trash2, Upload, Volume2 } from 'lucide-react';
import { assetUrl } from '../utils/assetUrl';

interface AudioImportModalProps {
  currentFrame: number;
  isOpen: boolean;
  movie: Movie;
  onClose: () => void;
  onAddAudioCue: (cue: ImportedAudioCue) => void;
  clearAudio?: boolean;
}

interface SectionCustomSound {
  key: string;
  storedId?: string;
  name: string;
  category: 'sfx' | 'speech' | 'music';
  audioData: string;
  midiData?: string;
  isMidi?: boolean;
  waitForFinish?: boolean;
  fromCurrentMovie: boolean;
}

const MAX_RECORD_SECONDS = 30;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export const AudioImportModal: React.FC<AudioImportModalProps> = ({
  currentFrame,
  isOpen,
  movie,
  onClose,
  onAddAudioCue,
  clearAudio = false,
}) => {
  const [tab, setTab] = useState<'sfx' | 'speech' | 'music' | 'record' | 'custom'>('sfx');
  const [catalog, setCatalog] = useState<CatalogSoundItem[]>([]);
  const [savedCustomSounds, setSavedCustomSounds] = useState<StoredCustomSound[]>([]);
  const [search, setSearch] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Import custom audio category selector ('speech' | 'sfx' | 'music')
  const [importCategory, setImportCategory] = useState<'speech' | 'sfx' | 'music'>('sfx');

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordElapsedSec, setRecordElapsedSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [voiceName, setVoiceName] = useState('My Voice');
  const [recordedDataUrl, setRecordedDataUrl] = useState<string | null>(null);
  const [recordedDurationSec, setRecordedDurationSec] = useState(0);
  const [recordWaitForFinish, setRecordWaitForFinish] = useState(true);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordRafRef = useRef<number | null>(null);
  const analyserCtxRef = useRef<AudioContext | null>(null);
  const recordStartMsRef = useRef<number>(0);

  const cleanupRecordingResources = useCallback((stopRecorder = true) => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recordRafRef.current !== null) {
      window.cancelAnimationFrame(recordRafRef.current);
      recordRafRef.current = null;
    }
    const mr = mediaRecorderRef.current;
    if (stopRecorder && mr && mr.state !== 'inactive') {
      try {
        mr.stop();
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      mediaStreamRef.current = null;
    }
    if (analyserCtxRef.current) {
      analyserCtxRef.current.close().catch(() => {});
      analyserCtxRef.current = null;
    }
    setIsRecording(false);
    setMicLevel(0);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      cleanupRecordingResources(true);
      return;
    }
    setSavedCustomSounds(loadCustomSoundsFromStorage());
    sound3DMM
      .loadSoundCatalog()
      .then((items) => setCatalog(items))
      .catch(console.error);
    return () => {
      cleanupRecordingResources(true);
    };
  }, [isOpen, movie, cleanupRecordingResources]);

  const allSectionCustomSounds = useMemo<SectionCustomSound[]>(() => {
    const byKey = new Map<string, SectionCustomSound>();

    const makeKey = (cat: 'sfx' | 'speech' | 'music', name: string, data: string) =>
      `${cat}::${name.trim().toLowerCase()}::${data.length}:${data.slice(0, 48)}`;

    // 1. Custom sounds currently inside the active movie (excluding AI-generated/web-surfed sounds)
    for (const sc of movie.scenes) {
      for (const cue of sc.audios) {
        if (!isCustomAudioCue(cue)) continue;
        if (cue.id.startsWith('ai_')) continue;
        const payloadAudio = cue.audioData || cue.playlist?.find((p) => p.audioData)?.audioData || '';
        const payloadMidi = cue.midiData || cue.playlist?.find((p) => p.midiData)?.midiData;
        if (!payloadAudio && !payloadMidi) continue;
        const category = inferCueCategory(cue);
        const name = cue.filename || (category === 'music' ? 'Custom Music' : category === 'sfx' ? 'Custom SFX' : 'Custom Voice');
        const sig = makeKey(category, name, payloadMidi || payloadAudio);
        if (!byKey.has(sig)) {
          byKey.set(sig, {
            key: `mv_${cue.id}`,
            name,
            category,
            audioData: payloadAudio,
            midiData: payloadMidi,
            isMidi: Boolean(cue.isMidi || payloadMidi),
            waitForFinish: cue.waitForFinish,
            fromCurrentMovie: true,
          });
        }
      }
    }

    // 2. Saved custom sounds persisted in localStorage
    for (const item of savedCustomSounds) {
      const sig = makeKey(item.category, item.name, item.midiData || item.audioData);
      const existing = byKey.get(sig);
      if (existing) {
        existing.storedId = item.id;
      } else {
        byKey.set(sig, {
          key: `st_${item.id}`,
          storedId: item.id,
          name: item.name,
          category: item.category,
          audioData: item.audioData,
          midiData: item.midiData,
          isMidi: Boolean(item.isMidi || item.midiData),
          waitForFinish: item.waitForFinish,
          fromCurrentMovie: false,
        });
      }
    }

    return Array.from(byKey.values());
  }, [movie, savedCustomSounds]);

  if (!isOpen) return null;

  const query = search.trim().toLowerCase();

  const customByCategory = {
    sfx: allSectionCustomSounds.filter((s) => s.category === 'sfx'),
    speech: allSectionCustomSounds.filter((s) => s.category === 'speech'),
    music: allSectionCustomSounds.filter((s) => s.category === 'music'),
  };

  const filteredCustom =
    tab === 'sfx' || tab === 'speech' || tab === 'music'
      ? customByCategory[tab].filter((s) => s.name.toLowerCase().includes(query))
      : [];

  const filteredCatalog = catalog.filter(
    (s) =>
      !s.sampleFile &&
      ((tab === 'sfx' && s.category === 'sfx') ||
        (tab === 'speech' && s.category === 'speech') ||
        (tab === 'music' && s.category === 'music')) &&
      s.name.toLowerCase().includes(query)
  );

  const handleSelectCatalogSound = async (item: CatalogSoundItem) => {
    setIsProcessing(true);
    setErrorMsg(null);
    try {
      const extracted = await sound3DMM.extractSoundItemCueData(item);
      const isCustom = Boolean(
        item.sampleFile || item.midiFileUrl || extracted?.isCustomAudio || extracted?.wasUpgradedToClear
      );
      onAddAudioCue({
        id: 'snd_' + Math.random().toString(36).substring(2, 9),
        frame: currentFrame,
        filename: item.name,
        audioData: extracted?.audioData || '',
        midiData: extracted?.midiData,
        isMidi: item.isMidi || extracted?.isMidi,
        category: item.category,
        isCustomAudio: isCustom,
        loop: item.isMidi,
        msndCno: isCustom ? undefined : item.msndCno,
      });
      void sound3DMM.previewCatalogItem(item);
      onClose();
    } catch {
      setErrorMsg('Could not extract sound/MIDI from archive.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePreviewCustomSound = async (item: SectionCustomSound) => {
    if (item.midiData) {
      await sound3DMM.playMidiDataUrl(item.midiData, false);
    } else if (item.audioData) {
      await sound3DMM.playBase64Audio(`custom_prev_${item.key}`, item.audioData, false);
    }
  };

  const handleSelectCustomSound = (item: SectionCustomSound) => {
    const newCue: ImportedAudioCue = {
      id: 'snd_' + Math.random().toString(36).substring(2, 9),
      frame: currentFrame,
      filename: item.name,
      audioData: item.audioData,
      ...(item.midiData ? { midiData: item.midiData } : {}),
      isMidi: Boolean(item.isMidi || item.midiData),
      category: item.category,
      isCustomAudio: true,
      loop: item.category === 'music',
      ...(item.waitForFinish ? { waitForFinish: true } : {}),
    };
    if (item.storedId) {
      setSavedCustomSounds(upsertCustomSoundInStorage(newCue));
    }
    onAddAudioCue(newCue);
    void handlePreviewCustomSound(item);
    onClose();
  };

  const handleDeleteSavedCustomSound = (storedId: string) => {
    setSavedCustomSounds(removeCustomSoundFromStorage(storedId));
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsProcessing(true);
    setErrorMsg(null);
    try {
      const lower = file.name.toLowerCase();
      const isMidiUpload = lower.endsWith('.mid') || lower.endsWith('.midi');
      if (isMidiUpload) {
        const midiDataUrl = await readFileAsDataUrl(file);
        const cleanName = file.name.replace(/\.(midi?|wav|mp3|ogg|webm|m4a)$/i, '') || 'Custom MIDI';
        const cue: ImportedAudioCue = {
          id: 'snd_' + Math.random().toString(36).substring(2, 9),
          frame: currentFrame,
          filename: cleanName,
          audioData: '',
          midiData: midiDataUrl,
          isMidi: true,
          category: 'music',
          isCustomAudio: true,
          loop: true,
        };
        setSavedCustomSounds(upsertCustomSoundInStorage(cue));
        onAddAudioCue(cue);
        void sound3DMM.playMidiDataUrl(midiDataUrl, false);
        onClose();
        return;
      }

      // Format audio as 44.1kHz 16-bit PCM WAV when Clear Sounds & Voices is ON, or authentic 11,025 Hz 3DMM ADPCM when OFF
      const dataUrl = await sound3DMM.bitcrushAudioFile(file);
      const cleanBase = file.name.replace(/\.(wav|mp3|ogg|webm|m4a|aac|flac)$/i, '') || file.name;
      const cue: ImportedAudioCue = {
        id: 'snd_' + Math.random().toString(36).substring(2, 9),
        frame: currentFrame,
        filename: `${cleanBase} ${clearAudio ? '(Clear WAV)' : '(3DMM)'}`,
        audioData: dataUrl,
        category: importCategory,
        isCustomAudio: true,
        ...(importCategory === 'music' ? { loop: true } : {}),
      };
      setSavedCustomSounds(upsertCustomSoundInStorage(cue));
      onAddAudioCue(cue);
      void sound3DMM.playBase64Audio('preview', dataUrl);
      onClose();
    } catch {
      setErrorMsg('Could not decode audio file. Please pick a valid WAV, MP3, OGG, or MIDI.');
    } finally {
      setIsProcessing(false);
    }
  };

  const stopRecording = () => {
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== 'inactive') {
      try {
        mr.stop();
      } catch {
        cleanupRecordingResources(false);
      }
    } else {
      cleanupRecordingResources(false);
    }
  };

  const startRecording = async () => {
    if (isRecording || isProcessing) return;
    setErrorMsg(null);
    setRecordedDataUrl(null);
    setRecordedDurationSec(0);
    setRecordElapsedSec(0);

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setErrorMsg('Microphone recording requires a modern browser with microphone permissions enabled.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const supportedMime =
        typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
          ? preferredTypes.find((t) => MediaRecorder.isTypeSupported(t))
          : undefined;

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      recordChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const meterCtx = new AudioCtx();
        analyserCtxRef.current = meterCtx;
        const src = meterCtx.createMediaStreamSource(stream);
        const analyser = meterCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tickMeter = () => {
          if (!mediaRecorderRef.current || mediaRecorderRef.current.state !== 'recording') return;
          analyser.getByteTimeDomainData(data);
          let peak = 0;
          for (let i = 0; i < data.length; i++) {
            const dev = Math.abs(data[i] - 128) / 128;
            if (dev > peak) peak = dev;
          }
          setMicLevel(Math.min(1, peak * 2.2));
          recordRafRef.current = window.requestAnimationFrame(tickMeter);
        };
        recordRafRef.current = window.requestAnimationFrame(tickMeter);
      } catch {
        // level meter optional
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const elapsed = Math.max(0.2, (Date.now() - recordStartMsRef.current) / 1000);
        const mime = recorder.mimeType || supportedMime || 'audio/webm';
        const rawBlob = new Blob(recordChunksRef.current, { type: mime });
        cleanupRecordingResources(false);

        if (rawBlob.size === 0) {
          setErrorMsg('No audio was captured from the microphone.');
          return;
        }

        setIsProcessing(true);
        try {
          const dataUrl = await sound3DMM.bitcrushAudioBlob(rawBlob, MAX_RECORD_SECONDS);
          setRecordedDataUrl(dataUrl);
          setRecordedDurationSec(Math.min(MAX_RECORD_SECONDS, Number(elapsed.toFixed(1))));
          void sound3DMM.playBase64Audio('voice_preview', dataUrl);
        } catch {
          setErrorMsg('Could not encode recorded voice audio. Try speaking again or check mic input.');
        } finally {
          setIsProcessing(false);
        }
      };

      recordStartMsRef.current = Date.now();
      setIsRecording(true);
      recorder.start(120);

      recordTimerRef.current = window.setInterval(() => {
        const sec = (Date.now() - recordStartMsRef.current) / 1000;
        setRecordElapsedSec(sec);
        if (sec >= MAX_RECORD_SECONDS) {
          stopRecording();
        }
      }, 100);
    } catch (err) {
      cleanupRecordingResources(true);
      const msg = err instanceof Error ? err.message : '';
      if (/denied|notallowed|permission/i.test(msg)) {
        setErrorMsg('Microphone permission was denied. Allow mic access in browser settings and retry.');
      } else {
        setErrorMsg('Could not access microphone. Check that a mic is connected and allowed.');
      }
    }
  };

  const handleAddRecordedVoice = () => {
    if (!recordedDataUrl) return;
    const cleanName = voiceName.trim() || `Voice @ f${currentFrame}`;
    const cue: ImportedAudioCue = {
      id: 'snd_' + Math.random().toString(36).substring(2, 9),
      frame: currentFrame,
      filename: cleanName,
      audioData: recordedDataUrl,
      category: 'speech',
      isCustomAudio: true,
      waitForFinish: recordWaitForFinish,
    };
    setSavedCustomSounds(upsertCustomSoundInStorage(cue));
    onAddAudioCue(cue);
    sound3DMM.stopAll();
    onClose();
  };

  const handleSwitchTab = (nextTab: typeof tab) => {
    if (isRecording) stopRecording();
    setErrorMsg(null);
    setTab(nextTab);
    if (nextTab === 'sfx' || nextTab === 'speech' || nextTab === 'music') {
      setImportCategory(nextTab);
    }
  };

  const sfxCount = catalog.filter((c) => c.category === 'sfx').length + customByCategory.sfx.length;
  const speechCount = catalog.filter((c) => c.category === 'speech').length + customByCategory.speech.length;
  const musicCount = catalog.filter((c) => c.category === 'music').length + customByCategory.music.length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="studio-panel max-w-lg w-full max-h-[90dvh] text-xs text-white overflow-hidden flex flex-col">
        {/* Modal Header */}
        <div className="bg-[#43217c] border-b-2 border-[#120624] px-3 py-2 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 font-bold text-amber-300 text-sm min-w-0">
            <img
              src={assetUrl('3dmm/bmp/3NOTE.BMP')}
              alt=""
              className="h-5 w-auto object-contain image-rendering-pixelated shrink-0"
            />
            <span className="truncate">Add 3DMM Sound / Voice / Music at Frame {currentFrame}</span>
          </div>
          <button
            onClick={() => {
              cleanupRecordingResources(true);
              sound3DMM.stopAll();
              void sound3DMM.playUiWav('CANCEL.WAV');
              onClose();
            }}
            className="studio-btn px-2 py-0.5 font-bold text-white shrink-0"
          >
            ✕
          </button>
        </div>

        {/* Category Tabs */}
        <div className="flex flex-wrap gap-1.5 p-2.5 border-b border-purple-900 bg-[#1b0b38] shrink-0">
          <button
            onClick={() => handleSwitchTab('sfx')}
            className={`px-2 py-1 font-bold ${
              tab === 'sfx' ? 'bg-[#6b36c4] border-2 border-amber-300 text-white' : 'studio-btn text-purple-100'
            }`}
          >
            🔊 Sound Effects ({sfxCount})
          </button>
          <button
            onClick={() => handleSwitchTab('speech')}
            className={`px-2 py-1 font-bold ${
              tab === 'speech' ? 'bg-[#6b36c4] border-2 border-amber-300 text-white' : 'studio-btn text-purple-100'
            }`}
          >
            💬 Voices ({speechCount})
          </button>
          <button
            onClick={() => handleSwitchTab('music')}
            className={`px-2 py-1 font-bold ${
              tab === 'music' ? 'bg-emerald-700 border-2 border-amber-300 text-white' : 'studio-btn text-emerald-200'
            }`}
          >
            🎵 Music ({musicCount})
          </button>
          <button
            onClick={() => handleSwitchTab('record')}
            className={`px-2 py-1 font-bold ${
              tab === 'record' ? 'bg-rose-700 border-2 border-amber-300 text-white' : 'studio-btn text-rose-200'
            }`}
          >
            🎤 Record Voice
          </button>
          <button
            onClick={() => handleSwitchTab('custom')}
            className={`px-2 py-1 font-bold ${
              tab === 'custom' ? 'bg-amber-700 border-2 border-amber-200 text-white' : 'studio-btn text-amber-200'
            }`}
          >
            📁 Import Audio
          </button>
        </div>

        <div className="p-3 flex flex-col gap-2.5 flex-1 min-h-0 overflow-y-auto">
          {tab === 'record' ? (
            <div className="flex flex-col gap-3 py-1">
              <div className="studio-well p-2.5 text-purple-200 leading-relaxed">
                {clearAudio
                  ? <>Record your own voice line with your microphone (up to {MAX_RECORD_SECONDS}s). Clear Sounds &amp; Voices is ON, so it is saved in clear <strong className="text-emerald-300">44,100 Hz 16-bit PCM WAV</strong> format and packed into <code className="text-amber-300">.3mm</code>!</>
                  : <>Record your own voice line with your microphone (up to {MAX_RECORD_SECONDS}s). It is formatted to authentic 11,025 Hz Mono 8-bit / Microsoft ADPCM WAV, saved locally for your next visit, and packed into <code className="text-amber-300">.3mm</code>!</>}
              </div>

              <div className="flex items-center gap-2">
                <label className="text-purple-200 font-semibold shrink-0">Voice Name:</label>
                <input
                  type="text"
                  maxLength={32}
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value)}
                  placeholder="My Voice Line"
                  className="studio-well flex-1 px-2.5 py-1 text-white text-xs focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 text-[11px] text-purple-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={recordWaitForFinish}
                  onChange={(e) => setRecordWaitForFinish(e.target.checked)}
                />
                <span>Wait for recorded voice to finish before advancing frame</span>
              </label>

              {/* Recorder Controls & Meter */}
              <div className="studio-well p-3 flex flex-col gap-2.5 items-center">
                <div className="flex items-center gap-3">
                  {!isRecording ? (
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => void startRecording()}
                      className="bg-rose-700 hover:bg-rose-600 disabled:opacity-50 border-2 border-rose-300 text-white font-bold px-4 py-2 flex items-center gap-2"
                    >
                      <Mic size={15} />
                      <span>{recordedDataUrl ? 'Record New Take' : 'Start Recording'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopRecording}
                      className="bg-rose-600 hover:bg-rose-500 border-2 border-amber-300 text-white font-bold px-4 py-2 flex items-center gap-2 animate-pulse"
                    >
                      <Square size={14} fill="currentColor" />
                      <span>Stop Recording ({recordElapsedSec.toFixed(1)}s / {MAX_RECORD_SECONDS}s)</span>
                    </button>
                  )}
                </div>

                {isRecording && (
                  <div className="w-full flex flex-col gap-1">
                    <div className="w-full h-2.5 bg-[#120624] border border-purple-800 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-500 transition-[width] duration-75"
                        style={{ width: `${Math.max(4, Math.round(micLevel * 100))}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-rose-200 text-center">
                      Listening... click Stop Recording when done.
                    </div>
                  </div>
                )}

                {isProcessing && (
                  <div className="text-amber-300 font-semibold">
                    {clearAudio
                      ? 'Formatting voice to 44,100 Hz 16-bit PCM WAV...'
                      : 'Formatting voice to 11,025 Hz MS-ADPCM WAV...'}
                  </div>
                )}

                {recordedDataUrl && !isRecording && !isProcessing && (
                  <div className="w-full flex flex-col gap-2 border-t border-purple-900/70 pt-2.5">
                    <div className="flex items-center justify-between text-[11px] text-emerald-300">
                      <span>
                        Voice ready ({recordedDurationSec}s •{' '}
                        {clearAudio ? '44.1kHz 16-bit Clear WAV' : '11kHz 3DMM ADPCM WAV'})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setRecordedDataUrl(null);
                          setRecordedDurationSec(0);
                        }}
                        className="studio-btn px-2 py-0.5 flex items-center gap-1 text-purple-200"
                      >
                        <RotateCcw size={10} />
                        <span>Clear</span>
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void sound3DMM.playBase64Audio('voice_preview', recordedDataUrl)}
                        className="studio-btn px-3 py-1.5 flex items-center gap-1.5 font-semibold"
                      >
                        <Play size={12} fill="currentColor" />
                        <span>Preview Voice</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleAddRecordedVoice}
                        className="flex-1 bg-emerald-700 hover:bg-emerald-600 border-2 border-emerald-300 text-white font-bold px-3 py-1.5"
                      >
                        + Add Voice @ Frame {currentFrame}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : tab === 'custom' ? (
            <div className="flex flex-col gap-3 py-2">
              <div className="studio-well p-2.5 text-purple-200 leading-relaxed">
                {clearAudio
                  ? <>Import voices, sound effects (WAV/MP3/OGG), or MIDI music. Clear Sounds &amp; Voices is ON, so audio clips are converted to clear <strong className="text-emerald-300">44,100 Hz 16-bit PCM WAV</strong>, saved locally &amp; placed in your chosen section.</>
                  : <>Import voices, sound effects (WAV/MP3/OGG), or MIDI music. Audio clips are converted to authentic 11,025 Hz Mono 8-bit PCM and compressed with Microsoft ADPCM matching original 3DMM, then saved locally &amp; placed in your chosen section.</>}
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-bold text-amber-200">Save to Section:</span>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setImportCategory('speech')}
                    className={`px-2 py-1.5 font-bold ${
                      importCategory === 'speech'
                        ? 'bg-[#6b36c4] border-2 border-amber-300 text-white'
                        : 'studio-btn text-purple-200'
                    }`}
                  >
                    💬 Voices
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportCategory('sfx')}
                    className={`px-2 py-1.5 font-bold ${
                      importCategory === 'sfx'
                        ? 'bg-[#6b36c4] border-2 border-amber-300 text-white'
                        : 'studio-btn text-purple-200'
                    }`}
                  >
                    🔊 Sound Effects
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportCategory('music')}
                    className={`px-2 py-1.5 font-bold ${
                      importCategory === 'music'
                        ? 'bg-emerald-700 border-2 border-amber-300 text-white'
                        : 'studio-btn text-emerald-200'
                    }`}
                  >
                    🎵 Music
                  </button>
                </div>
              </div>

              <label className="studio-btn cursor-pointer p-4 flex flex-col items-center gap-2 text-center border-dashed border-2 border-amber-400">
                <Upload size={22} className="text-amber-300" />
                <span className="font-bold text-amber-200">
                  {isProcessing
                    ? clearAudio
                      ? 'Converting to 44,100 Hz 16-bit Clear WAV...'
                      : 'Formatting to 11,025 Hz 3DMM ADPCM...'
                    : 'Click to choose audio or .mid file'}
                </span>
                <input
                  type="file"
                  accept="audio/*,.mid,.midi"
                  disabled={isProcessing}
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5 shrink-0">
                <input
                  type="text"
                  placeholder="Search movie custom sounds & 3DMM catalog..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="studio-well flex-1 min-w-0 px-2.5 py-1.5 text-white text-xs focus:outline-none"
                />
                {tab === 'music' && (
                  <button
                    onClick={() => sound3DMM.stopMusic()}
                    className="studio-btn px-2.5 py-1 flex items-center gap-1 text-rose-200 shrink-0"
                    title="Stop MIDI Preview"
                  >
                    <Square size={10} fill="currentColor" />
                    <span>Stop</span>
                  </button>
                )}
              </div>

              <div className="overflow-y-auto flex-1 min-h-0 max-h-64 flex flex-col gap-1 pr-1">
                {filteredCustom.length > 0 && (
                  <div className="flex flex-col gap-1 mb-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300 px-1 pt-0.5">
                      Custom &amp; Movie {tab === 'sfx' ? 'Sound Effects' : tab === 'speech' ? 'Voices' : 'Music'}
                    </div>
                    {filteredCustom.map((item) => (
                      <div
                        key={item.key}
                        className="flex items-center justify-between bg-[#2b1457] border border-amber-500/60 px-2.5 py-1.5 gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {item.isMidi ? (
                            <Music size={13} className="text-emerald-300 shrink-0" />
                          ) : (
                            <Volume2 size={13} className="text-amber-300 shrink-0" />
                          )}
                          <span className="truncate font-semibold text-amber-100">{item.name}</span>
                          <span className="text-[10px] px-1 py-0.5 bg-purple-950/90 border border-purple-700 text-purple-200 shrink-0">
                            {item.fromCurrentMovie ? 'Movie' : 'Saved'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => void handlePreviewCustomSound(item)}
                            className="studio-btn px-2 py-0.5 text-[11px] flex items-center gap-1"
                            title="Preview"
                          >
                            <Play size={10} fill="currentColor" />
                            <span>Play</span>
                          </button>
                          <button
                            disabled={isProcessing}
                            onClick={() => handleSelectCustomSound(item)}
                            className="bg-emerald-700 hover:bg-emerald-600 border border-emerald-400 text-white font-bold px-2.5 py-0.5 text-[11px]"
                          >
                            + Add
                          </button>
                          {item.storedId && (
                            <button
                              onClick={() => handleDeleteSavedCustomSound(item.storedId!)}
                              className="studio-btn p-1 text-rose-300 hover:text-rose-200"
                              title="Remove from saved library"
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {filteredCatalog.map((item) => (
                  <div
                    key={item.cno}
                    className="flex items-center justify-between studio-well px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2 truncate">
                      {item.isMidi ? (
                        <Music size={13} className="text-emerald-300 shrink-0" />
                      ) : (
                        <Volume2 size={13} className="text-cyan-300 shrink-0" />
                      )}
                      <span className="truncate font-semibold">{item.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => void sound3DMM.previewCatalogItem(item)}
                        className="studio-btn px-2 py-0.5 text-[11px] flex items-center gap-1"
                        title="Preview"
                      >
                        <Play size={10} fill="currentColor" />
                        <span>Play</span>
                      </button>
                      <button
                        disabled={isProcessing}
                        onClick={() => void handleSelectCatalogSound(item)}
                        className="bg-emerald-700 hover:bg-emerald-600 border border-emerald-400 text-white font-bold px-2.5 py-0.5 text-[11px]"
                      >
                        + Add
                      </button>
                    </div>
                  </div>
                ))}
                {filteredCustom.length === 0 && filteredCatalog.length === 0 && (
                  <div className="text-center text-purple-300 py-6">
                    {catalog.length === 0 ? 'Loading SOUND.3TH & SNDS.3CN...' : 'No matching sounds.'}
                  </div>
                )}
              </div>
            </>
          )}

          {errorMsg && (
            <div className="bg-rose-950 border border-rose-500 text-rose-200 px-2.5 py-1.5">
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
