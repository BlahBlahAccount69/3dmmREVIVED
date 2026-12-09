import {
  ActionKeyframe,
  ActorEntity,
  CameraCutEvent,
  ImportedAudioCue,
  KeyframePosition,
  Movie,
  PropActionKeyframe,
  PropEntity,
  Scene,
  SceneTransition,
  ScreenTextBox,
  TdtActionKeyframe,
  TdtTextEntity,
} from '../types/movie';
import {
  CatalogActorItem,
  CatalogPropItem,
  CatalogSceneItem,
  getCachedBackgroundView,
  loadBackgroundView,
  LoadedBackgroundView,
  loadTdtMaterialSwatches,
  loadTemplate,
  normalizeTdtActionName,
  ParsedTemplate,
  TDF_FONT_OPTIONS,
  TDT_ACTIONS,
  TDT_SHAPE_OPTIONS,
  ThreeDmmCatalog,
} from './threeDmmEngine';
import { CatalogSoundItem, sound3DMM, synthesizeSapi4Tts } from './soundLibrary';
import {
  buildGeminiMoviePlanSchema,
  buildSystemInstruction,
  CatalogSummaryPayload,
  extractCreditsRequested,
  extractNoMidiPreference,
  extractRequestedActorCount,
  extractRequestedSceneCount,
  MODEL_FALLBACK_CHAIN,
  type MoviePlotDigest,
  PLOT_GENERATOR_SYSTEM_INSTRUCTION,
  PLOT_RESPONSE_SCHEMA,
  type PlotSpatialPoint,
} from './aiTrainingContext';
import { selectFullTrainedCorpusContext, type TrainingCorpus } from './trainedCorpusFormatter';
import { getArchive } from './chunkyParser';
import { assetUrl } from '../utils/assetUrl';

interface AiKeyframePlan {
  frame: number;
  x: number;
  y: number;
  z: number;
  rotX?: number;
  rotY: number;
  rotZ?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
  visible?: boolean;
  colorHex?: string;
}

interface AiActionSegmentPlan {
  frame: number;
  actionName: string;
}

interface AiMoviePlan {
  title: string;
  plot: string;
  scenes: {
    sceneName: string;
    durationFrames: number;
    transition?: SceneTransition | string;
    cameraCuts?: { frame: number; viewIndex: number }[];
    actors?: {
      name: string;
      customName?: string;
      costumePreset?: number;
      colorHex?: string;
      startFrame?: number;
      endFrame?: number;
      actionSegments?: AiActionSegmentPlan[];
      keyframes?: AiKeyframePlan[];
    }[];
    props?: {
      name: string;
      customName?: string;
      costumePreset?: number;
      colorHex?: string;
      startFrame?: number;
      endFrame?: number;
      actionSegments?: AiActionSegmentPlan[];
      keyframes?: AiKeyframePlan[];
    }[];
    tdtTexts?: {
      text: string;
      fontName?: string;
      shapeName?: string;
      action?: string;
      celOffset?: number;
      freeze?: boolean;
      actionSegments?: AiActionSegmentPlan[];
      colorHex?: string;
      startFrame?: number;
      endFrame?: number;
      x: number;
      y: number;
      z: number;
      rotX?: number;
      rotY?: number;
      rotZ?: number;
      scale?: number;
      scaleX?: number;
      scaleY?: number;
      scaleZ?: number;
      keyframes?: AiKeyframePlan[];
    }[];
    textBoxes?: {
      text: string;
      fontName?: string;
      fontSize?: number;
      bold?: boolean;
      italic?: boolean;
      startFrame: number;
      endFrame: number;
      placement?: string;
      isScrolling?: boolean;
      colorHex?: string;
      bgColorHex?: string;
    }[];
    audioCues?: {
      frame: number;
      soundName: string;
      loop?: boolean;
    }[];
    ttsVoices?: {
      frame: number;
      speaker?: string;
      text: string;
      voice?: string;
      pitch?: number;
      speed?: number;
      waitForFinish?: boolean;
    }[];
  }[];
}

const COMMON_ACTOR_ACTIONS = [
  'At Rest',
  'Walk Fast',
  'Walk Slowly',
  'Walk Backwards',
  'Run',
  'Run Scared',
  'Sneak',
  'Crawl',
  'Greet',
  'Dance',
  'Laugh',
  'Jump',
  'Karate Kick',
  'Faint',
  'Fall',
  'Fly',
  'Kneel',
  'Mad, Sad',
  'Sit, Talk, Stand',
  'Spin',
  'Think',
  'Yell',
  'Talk',
];

const COMMON_PROP_ACTIONS = [
  'At Rest',
  'Grow',
  'Grow Fast',
  'Shrink',
  'Shrink Fast',
  'Spin',
  'Spin Fast',
  'Squash',
  'Stretch',
];

const FONT_2D_LIST = [
  'Comic Sans MS',
  'Arial',
  'Futura',
  'Times New Roman',
  'Courier New',
  'Impact',
  'Verdana',
  'Georgia',
  'Trebuchet MS',
  'Tahoma',
  'Brush Script MT',
  'Century Gothic',
];

const SIGNATURE_SOUND_PATTERNS = [
  /funny moment|happy end|triumph|danger|scare|tension|specter|quest|mystery|geist|bistro|villain|ghoul|wraith|spirit|safari|explore|dream|sleuth|search|howdy|imaginopolis|rockin|3d movie|clue hunt|sneaking|east side|hangin|calliope|sadness/i,
  /explosion|rocket launch|owl hoot|thunder|siren|chuckle|laugh|crash|scream|applause|footstep|static|mega|ebase|look3|rover|ahhh|zap|thump|whiff/i,
  /surprise|oh no|hey|watch out|hurry|all right|yipee|worked|follow me|stop!|get him|creation|doggy|mega/i,
];

const DIVERSE_SAPI4_VOICES: Array<{
  voice: string;
  pitch: number;
  speed: number;
  isFemale?: boolean;
}> = [
  { voice: 'Sam', pitch: 100, speed: 150 },
  { voice: 'Mike', pitch: 112, speed: 170 },
  { voice: 'Mary', pitch: 169, speed: 170, isFemale: true },
  { voice: 'Adult Male #1, American English (TruVoice)', pitch: 82, speed: 145 },
  { voice: 'Adult Female #1, American English (TruVoice)', pitch: 200, speed: 150, isFemale: true },
  { voice: 'Adult Male #3, American English (TruVoice)', pitch: 114, speed: 155 },
  { voice: 'Adult Female #2, American English (TruVoice)', pitch: 225, speed: 158, isFemale: true },
  { voice: 'Adult Male #4, American English (TruVoice)', pitch: 92, speed: 148 },
  { voice: 'Mike in Hall', pitch: 112, speed: 165 },
  { voice: 'Mary in Hall', pitch: 169, speed: 168, isFemale: true },
  { voice: 'Adult Male #5, American English (TruVoice)', pitch: 132, speed: 155 },
];

const FEMALE_HINT_RE =
  /\b(mary|margaret|lucy|nakita|claire|sara|sarah|alice|anna|emma|lily|queen|princess|mom|mother|sister|girl|woman|lady|witch|nurse|grandma|mrs\.?|ms\.?)\b/i;

function isBonziVoiceName(voice?: string): boolean {
  const v = (voice || '').trim().toLowerCase();
  return /bonzi|adult\s*male\s*#?2/i.test(v);
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return (min + max) * 0.5;
  return Math.max(min, Math.min(max, v));
}

function validHex(hex?: string): string | undefined {
  if (!hex || typeof hex !== 'string') return undefined;
  const trimmed = hex.trim();
  return /^#[0-9a-f]{6}$/i.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

function isColorablePrimitiveProp(name?: string): boolean {
  return /^(?:torus|sphere|cube|cylinder|explosio(?:n)?)\b/i.test((name || '').trim());
}

function normalizeTransition(raw?: string): SceneTransition | undefined {
  const clean = (raw || '').trim().toLowerCase();
  if (!clean) return undefined;
  if (clean === 'cut') return 'cut';
  if (clean === 'dissolve') return 'dissolve';
  if (clean === 'fadetoblack' || clean === 'fade_to_black' || clean === 'black') return 'fadeToBlack';
  if (clean === 'fadetowhite' || clean === 'fade_to_white' || clean === 'white') return 'fadeToWhite';
  return undefined;
}

function findSceneMatch(name: string, scenes: CatalogSceneItem[]): CatalogSceneItem {
  const clean = (name || '').trim().toLowerCase();
  return (
    scenes.find((s) => s.name.toLowerCase() === clean) ||
    scenes.find((s) => s.name.toLowerCase().includes(clean) || clean.includes(s.name.toLowerCase())) ||
    scenes[0]
  );
}

const CATALOG_NAME_ALIASES: Record<string, string> = {
  explosion: 'explosio',
  explode: 'explosio',
  skelly: 'skelly',
  skeleton: 'skelly',
  cathy: 'cathy scratch',
  mcgee: 'mcgee',
  laura: 'laura',
  nakita: 'nakita',
};

function findCatalogEntityByName<T extends { name: string }>(
  name: string,
  items: T[],
  fallbackPick: () => T
): T {
  const clean = (name || '').trim().toLowerCase();
  if (!clean || items.length === 0) return fallbackPick();

  const exact = items.find((item) => item.name.trim().toLowerCase() === clean);
  if (exact) return exact;

  const alnumClean = clean.replace(/[^a-z0-9]/g, '');
  const aliased = CATALOG_NAME_ALIASES[alnumClean] || clean;
  if (alnumClean.length >= 2) {
    const alnumExact = items.find((item) => {
      const iLow = item.name.trim().toLowerCase();
      const iAlnum = iLow.replace(/[^a-z0-9]/g, '');
      return iLow === aliased || iAlnum === alnumClean;
    });
    if (alnumExact) return alnumExact;

    const substr = items.find((item) => {
      const iLow = item.name.trim().toLowerCase();
      const iAlnum = iLow.replace(/[^a-z0-9]/g, '');
      return (
        iLow.includes(clean) ||
        clean.includes(iLow) ||
        iLow.includes(aliased) ||
        (iAlnum.length >= 2 && (iAlnum.includes(alnumClean) || alnumClean.includes(iAlnum)))
      );
    });
    if (substr) return substr;
  }

  const tokens = clean.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  if (tokens.length > 0) {
    let best: T | null = null;
    let bestScore = 0;
    for (const item of items) {
      const iLow = item.name.trim().toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (iLow.includes(tok)) score += tok.length;
      }
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }
    if (best) return best;
  }

  return fallbackPick();
}

function findActorMatch(name: string, actors: CatalogActorItem[]): CatalogActorItem {
  return findCatalogEntityByName(
    name,
    actors,
    () => actors[Math.floor(Math.random() * Math.max(1, actors.length))]
  );
}

function findPropMatch(name: string, props: CatalogPropItem[]): CatalogPropItem {
  return findCatalogEntityByName(name, props, () => props[0]);
}

function resolveTemplateAction(tmpl: ParsedTemplate, requestedName: string): { anid: number; name: string } {
  const clean = (requestedName || '').trim().toLowerCase();
  const actions = tmpl.actions;
  if (actions.length === 0) return { anid: 0, name: 'At Rest' };

  const exact = actions.find((a) => a.name.trim().toLowerCase() === clean);
  if (exact) return exact;

  const tokens = clean.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  let best = actions[0];
  let bestScore = -1;
  for (const act of actions) {
    const aLow = act.name.trim().toLowerCase();
    let score = 0;
    if (aLow.includes(clean) || clean.includes(aLow)) score += 5;
    for (const tok of tokens) {
      if (aLow.includes(tok)) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = act;
    }
  }
  return bestScore > 0 ? best : actions[0];
}

function resolveCostumeCmids(
  tmpl: ParsedTemplate | null,
  presetIndex: number | undefined
): number[] | undefined {
  if (!tmpl || presetIndex === undefined || !Number.isFinite(presetIndex)) return undefined;
  const idx = Math.max(0, Math.round(presetIndex));
  const cmids = tmpl.costumeSets
    .map((setIds) => (setIds.length > 0 ? setIds[idx % setIds.length] : undefined))
    .filter((id): id is number => id !== undefined);
  return cmids.length > 0 ? cmids : undefined;
}

function resolveActionNameAtFrame(
  actionMap: Record<number, { actionName?: string; action?: string }>,
  frame: number
): string {
  const keys = Object.keys(actionMap)
    .map(Number)
    .filter((k) => k <= frame)
    .sort((a, b) => a - b);
  if (keys.length === 0) return 'At Rest';
  const entry = actionMap[keys[keys.length - 1]];
  return (entry?.actionName || entry?.action || 'At Rest').toLowerCase();
}

function lerpAngle(a: number, b: number, t: number): number {
  const TAU = Math.PI * 2;
  const diff = ((((b - a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
  return a + diff * t;
}

function lerpRotation(a: number, b: number, t: number): number {
  // Preserve deliberate multi-quarter / full-turn animated spins (e.g. 0 -> 6.28) instead of taking 0-deg shortcut
  if (Math.abs(b - a) > Math.PI * 1.5) {
    return a + (b - a) * t;
  }
  return lerpAngle(a, b, t);
}

function angleDiffRad(a: number, b: number): number {
  const TAU = Math.PI * 2;
  return ((((b - a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
}

function isDirectionalVehicleProp(name?: string): boolean {
  return /^(?:car|police car|taxi|ambulance|airplane|spaceship)$/i.test((name || '').trim());
}

const LAZY_CUBE_REAL_PROP_RULES: Array<{ re: RegExp; target: string }> = [
  { re: /\b(?:spaceship|ufo|saucer|starship|shuttle)\b/i, target: 'Spaceship' },
  { re: /\b(?:rocket|missile)\b/i, target: 'Rocket' },
  { re: /\b(?:airplane|aeroplane|aircraft|biplane|airliner|jet)\b/i, target: 'Airplane' },
  { re: /\b(?:police\s*car|cop\s*car|squad\s*car|patrol\s*car)\b/i, target: 'Police car' },
  { re: /\b(?:ambulance|paramedic|medic\s*van)\b/i, target: 'Ambulance' },
  { re: /\b(?:taxi|cab)\b/i, target: 'Taxi' },
  { re: /\b(?:car|automobile|sedan|jeep|truck|van|vehicle|buggy|kart|racecar)\b/i, target: 'Car' },
  { re: /\b(?:hot\s*air\s*balloon|balloon)\b/i, target: 'Balloon' },
  { re: /\bparachute\b/i, target: 'Parachute' },
  { re: /\b(?:treasure\s*chest|treasure|chest)\b/i, target: 'Treasure chest' },
  { re: /\b(?:safe|bank\s*vault|vault)\b/i, target: 'Safe' },
  { re: /\b(?:coffin|casket|sarcophagus)\b/i, target: 'Coffin' },
  { re: /\b(?:tent|campsite|teepee|pavilion)\b/i, target: 'Tent' },
  { re: /\btotem\b/i, target: 'Totem pole 1' },
  { re: /\b(?:earth|planet\s*earth|world\s*globe)\b/i, target: 'Earth' },
  { re: /\b(?:explosion|explosio|fireball|blast|boom|detonation)\b/i, target: 'Explosio' },
];

const LAZY_CUBE_GEOMETRY_EXCLUSION_RE =
  /\b(?:wall|floor|ground|deck|ceiling|roof|desk|table|counter|shelf|cabinet|bookcase|monitor|screen|tv|television|keyboard|tower|pc|computer|panel|sign|board|door|window|wall\b|slab|platform|stage|step|stair|beam|frame|box|crate|house|room|building|sofa|couch|bed|chair|bench)\b/i;

export function upgradeLazyCubeProps(
  rawScenes: AiMoviePlan['scenes'],
  catalogProps: CatalogPropItem[]
): void {
  if (!Array.isArray(rawScenes) || catalogProps.length === 0) return;
  const hasProp = (target: string) =>
    catalogProps.some((p) => p.name.trim().toLowerCase() === target.toLowerCase());

  for (const sp of rawScenes) {
    const props = sp.props || [];
    for (const pp of props) {
      const baseLow = (pp.name || '').trim().toLowerCase();
      const custom = (pp.customName || '').trim();
      if (baseLow !== 'cube' || !custom) continue;

      // 1) Upgrade standalone Cube named after a real 3DMM prop (Car, Spaceship, Chest, Rocket, etc.)
      let upgradedRealProp: string | null = null;
      for (const rule of LAZY_CUBE_REAL_PROP_RULES) {
        if (rule.re.test(custom) && hasProp(rule.target)) {
          upgradedRealProp = rule.target;
          break;
        }
      }

      if (upgradedRealProp && (!LAZY_CUBE_GEOMETRY_EXCLUSION_RE.test(custom) || /\b(?:car|rocket|spaceship|airplane|chest|safe|coffin|tent|balloon|earth|explosion)\b/i.test(custom))) {
        pp.name = upgradedRealProp;
        if (upgradedRealProp !== 'Explosio') {
          delete pp.colorHex;
          for (const kf of pp.keyframes || []) {
            delete kf.colorHex;
            // Reset distorted flat/elongated placeholder cube stretch onto real 3DMM prop mesh
            if (
              (kf.scaleX !== undefined && (kf.scaleX > 2.2 || kf.scaleX < 0.35)) ||
              (kf.scaleY !== undefined && (kf.scaleY > 2.2 || kf.scaleY < 0.35)) ||
              (kf.scaleZ !== undefined && (kf.scaleZ > 2.2 || kf.scaleZ < 0.35))
            ) {
              kf.scaleX = 1;
              kf.scaleY = 1;
              kf.scaleZ = 1;
            }
          }
        }
        continue;
      }

      if (LAZY_CUBE_GEOMETRY_EXCLUSION_RE.test(custom)) continue;

      // 2) Upgrade obvious round / ring / cylindrical lone Cubes into Sphere / Torus / Cylinder
      if (/\b(?:sphere|ball|orb|planet|moon|sun|boulder|rock|bubble|dome|globe|head|apple|orange)\b/i.test(custom) && hasProp('Sphere')) {
        pp.name = 'Sphere';
      } else if (/\b(?:torus|ring|halo|donut|doughnut|wheel|tire|portal|hoop|wreath|crown|life\s*preserver)\b/i.test(custom) && hasProp('Torus')) {
        pp.name = 'Torus';
      } else if (/\b(?:cylinder|pillar|column|pole|pipe|barrel|log|tree\s*trunk|trunk|chimney|tube|rod|bottle|can|cup|mug|drum|cannon|telescope)\b/i.test(custom) && hasProp('Cylinder')) {
        pp.name = 'Cylinder';
      }
    }
  }
}

export function buildEntityKeyframes(
  rawKfs: AiKeyframePlan[] | undefined,
  totalFrames: number,
  fallbackX: number,
  fallbackZ: number,
  opts: {
    colorHex?: string;
    allowColor?: boolean;
    startFrame?: number;
    endFrame?: number;
    isActor?: boolean;
    entityName?: string;
    allowSlowUser?: boolean;
    actionMap?: Record<number, { actionName?: string; action?: string }>;
    onRemapFrames?: (remap: Array<{ origF: number; newF: number }>) => void;
    onEnsureMoveLocomotion?: (
      f0: number,
      f1: number,
      speed: number,
      dx: number,
      dy: number,
      dz: number,
      yStart: number,
      yEnd: number,
      rotYStart: number
    ) => void;
    onEnsureStopRest?: (stopFrame: number, nextMoveFrame: number | null, yPos: number) => void;
    onEnsureStationaryRest?: (f0: number, f1: number, yPos: number) => void;
  }
): Record<number, KeyframePosition> {
  const allowColor = opts.allowColor !== false;
  const defaultColor = allowColor ? validHex(opts.colorHex) : undefined;
  const parsedKfs: Record<number, KeyframePosition> = {};

  if (Array.isArray(rawKfs)) {
    for (const kf of rawKfs) {
      const f = Math.round(clamp(kf.frame, 0, totalFrames));
      const baseScale =
        kf.scale !== undefined && Number.isFinite(kf.scale) && kf.scale > 0.01
          ? clamp(kf.scale, 0.05, 10.0)
          : 1;
      const sx =
        kf.scaleX !== undefined && Number.isFinite(kf.scaleX) && kf.scaleX > 0.01
          ? clamp(kf.scaleX, 0.05, 10.0)
          : baseScale;
      const sy =
        kf.scaleY !== undefined && Number.isFinite(kf.scaleY) && kf.scaleY > 0.01
          ? clamp(kf.scaleY, 0.05, 10.0)
          : baseScale;
      const sz =
        kf.scaleZ !== undefined && Number.isFinite(kf.scaleZ) && kf.scaleZ > 0.01
          ? clamp(kf.scaleZ, 0.05, 10.0)
          : baseScale;
      const entry: KeyframePosition = {
        x: clamp(kf.x, -30, 30),
        y: clamp(kf.y, -5, 22),
        z: clamp(kf.z, -30, 30),
        rotY: Number.isFinite(kf.rotY) ? kf.rotY : 0,
      };
      if (kf.rotX !== undefined && Math.abs(kf.rotX) > 0.01 && Number.isFinite(kf.rotX)) {
        entry.rotX = kf.rotX;
      }
      if (kf.rotZ !== undefined && Math.abs(kf.rotZ) > 0.01 && Number.isFinite(kf.rotZ)) {
        entry.rotZ = kf.rotZ;
      }
      if (Math.abs(sx - 1) > 0.02 || Math.abs(sy - 1) > 0.02 || Math.abs(sz - 1) > 0.02) {
        entry.scaleX = Number(sx.toFixed(3));
        entry.scaleY = Number(sy.toFixed(3));
        entry.scaleZ = Number(sz.toFixed(3));
      }
      if (kf.visible !== undefined) {
        entry.visible = Boolean(kf.visible);
      }
      if (allowColor) {
        const kfColor = validHex(kf.colorHex) || defaultColor;
        if (kfColor) {
          entry.color = kfColor;
        }
      }
      parsedKfs[f] = entry;
    }
  }

  if (!parsedKfs[0]) {
    const firstKey = Object.keys(parsedKfs).map(Number).sort((a, b) => a - b)[0];
    parsedKfs[0] =
      firstKey !== undefined
        ? { ...parsedKfs[firstKey] }
        : {
            x: fallbackX,
            y: 0,
            z: fallbackZ,
            rotY: 0,
            ...(defaultColor ? { color: defaultColor } : {}),
          };
  }

  // Enforce entity-level startFrame / endFrame visibility gates when provided
  let effStartFrame = 0;
  if (opts.startFrame !== undefined && Number.isFinite(opts.startFrame)) {
    const sf = Math.round(clamp(opts.startFrame, 0, totalFrames));
    effStartFrame = sf;
    if (sf > 0) {
      const sorted = Object.keys(parsedKfs).map(Number).sort((a, b) => a - b);
      const ref = parsedKfs[sf] || parsedKfs[sorted.find((k) => k >= sf) ?? sorted[0]];
      parsedKfs[0] = { ...ref, visible: false };
      parsedKfs[sf] = { ...(parsedKfs[sf] || ref), visible: true };
    }
  }
  if (opts.endFrame !== undefined && Number.isFinite(opts.endFrame)) {
    const ef = Math.round(clamp(opts.endFrame, 0, totalFrames));
    if (ef > effStartFrame && ef < totalFrames) {
      const sorted = Object.keys(parsedKfs).map(Number).sort((a, b) => a - b);
      const prevKey = [...sorted].reverse().find((k) => k <= ef) ?? sorted[0];
      const ref = parsedKfs[ef] || parsedKfs[prevKey];
      parsedKfs[ef] = { ...ref, visible: false };
    }
  }

  // Anti-snail speed normalization: compress overly stretched 0..durationFrames slow drifts
  // unless user explicitly requested slow/snail/creep motion or entity uses Sneak/Walk Slowly/Crawl
  const kfs: Record<number, KeyframePosition> = {};
  const origFrames = Object.keys(parsedKfs).map(Number).sort((a, b) => a - b);

  if (origFrames.length >= 2 && !opts.allowSlowUser) {
    const remapped: { origF: number; newF: number; pos: KeyframePosition; compressed: boolean }[] = [
      { origF: origFrames[0], newF: origFrames[0], pos: parsedKfs[origFrames[0]], compressed: false },
    ];
    let anyCompressed = false;

    for (let i = 0; i < origFrames.length - 1; i++) {
      const f0 = origFrames[i];
      const f1 = origFrames[i + 1];
      const p0 = parsedKfs[f0];
      const p1 = parsedKfs[f1];
      const origSpan = f1 - f0;
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
      const prevNewF = remapped[remapped.length - 1].newF;
      const segAct = opts.actionMap ? resolveActionNameAtFrame(opts.actionMap, f0) : '';
      const isSlowAct = /sneak|walk slowly|crawl/i.test(segAct);
      const isFastSeg =
        /run|fly|bang|grow fast|shrink fast/i.test(segAct) ||
        /car|rocket|explosio|plane|ufo|missile|laser/i.test(opts.entityName || '');
      const speed = origSpan > 0 ? dist / origSpan : dist;

      let stepSpan = origSpan;
      let compressed = false;
      const isFullSceneSmear = f0 === 0 && origSpan >= Math.max(26, totalFrames * 0.78);
      const needsCompression = opts.isActor
        ? (isFullSceneSmear && speed < 0.26) || (origSpan >= 30 && speed < 0.16)
        : (isFullSceneSmear && speed < 0.45) || (origSpan >= 24 && isFastSeg && speed < 0.45);
      if (
        p0.visible !== false &&
        p1.visible !== false &&
        !isSlowAct &&
        dist >= 1.2 &&
        needsCompression
      ) {
        const targetSpeed = opts.isActor ? (isFastSeg ? 0.72 : 0.42) : isFastSeg ? 1.25 : 0.65;
        const maxComp = Math.min(origSpan - 1, Math.max(22, Math.round(totalFrames * 0.72)));
        stepSpan = Math.round(clamp(dist / targetSpeed, 10, Math.max(11, maxComp)));
        compressed = stepSpan < origSpan;
        if (compressed) anyCompressed = true;
      }
      const nextF = Math.min(totalFrames, prevNewF + Math.max(1, stepSpan));
      remapped.push({ origF: f1, newF: nextF, pos: p1, compressed });
    }

    if (anyCompressed && opts.onRemapFrames) {
      opts.onRemapFrames(remapped.map((r) => ({ origF: r.origF, newF: r.newF })));
    }

    // If a slow single bounce/oscillation (e.g. f=0 -> f=30 -> f=60 returning near start) got compressed,
    // repeat the snappy compressed cycle up to the original end frame so the object keeps moving!
    const first = remapped[0];
    const last = remapped[remapped.length - 1];
    const loopDist = Math.hypot(last.pos.x - first.pos.x, last.pos.y - first.pos.y, last.pos.z - first.pos.z);
    const cycleSpan = last.newF - first.newF;
    if (
      anyCompressed &&
      remapped.length >= 3 &&
      first.pos.visible !== false &&
      last.pos.visible !== false &&
      loopDist < 1.5 &&
      cycleSpan >= 4 &&
      last.origF >= Math.max(24, totalFrames * 0.65) &&
      last.newF + cycleSpan <= last.origF
    ) {
      let cursor = last.newF;
      while (cursor + cycleSpan <= last.origF) {
        for (let r = 1; r < remapped.length; r++) {
          const offset = remapped[r].newF - first.newF;
          const cycF = Math.min(last.origF, cursor + offset);
          kfs[cycF] = { ...remapped[r].pos };
        }
        cursor += cycleSpan;
      }
    }

    for (const r of remapped) {
      kfs[r.newF] = r.pos;
    }
  } else {
    Object.assign(kfs, parsedKfs);
  }

  const anchorFrames = Object.keys(kfs).map(Number).sort((a, b) => a - b);

  // Align actor locomotion & stop transitions strictly with movement segments [f0, f1)
  if (opts.isActor && anchorFrames.length > 0) {
    const segMoves: boolean[] = [];
    for (let i = 0; i < anchorFrames.length - 1; i++) {
      const f0 = anchorFrames[i];
      const f1 = anchorFrames[i + 1];
      const p0 = kfs[f0];
      const p1 = kfs[f1];
      const span = f1 - f0;
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const dz = p1.z - p0.z;
      const dist = Math.hypot(dx, dy, dz);
      const moved = span >= 1 && p0.visible !== false && p1.visible !== false && dist > 0.35;
      segMoves.push(moved);
      if (moved && opts.onEnsureMoveLocomotion) {
        opts.onEnsureMoveLocomotion(f0, f1, dist / span, dx, dy, dz, p0.y, p1.y, p0.rotY);
      } else if (!moved && opts.onEnsureStationaryRest) {
        opts.onEnsureStationaryRest(f0, f1, p0.y);
      }
    }

    if (segMoves.length === 0 && opts.onEnsureStationaryRest) {
      const fOnly = anchorFrames[0];
      opts.onEnsureStationaryRest(fOnly, totalFrames, kfs[fOnly].y);
    }

    // Whenever an actor stops after a moving segment (either entering a stationary segment or halting before scene end),
    // guarantee the action switches cleanly to At Rest (or preserves explicit Talk/Laugh/Sit/etc.) at that exact stop frame!
    if (opts.onEnsureStopRest) {
      for (let i = 1; i < anchorFrames.length; i++) {
        const prevMoved = segMoves[i - 1];
        const curMoved = i < segMoves.length ? segMoves[i] : false;
        const stopF = anchorFrames[i];
        if (prevMoved && !curMoved && (i < segMoves.length || stopF < totalFrames)) {
          let nextMoveF: number | null = null;
          for (let j = i + 1; j < segMoves.length; j++) {
            if (segMoves[j]) {
              nextMoveF = anchorFrames[j];
              break;
            }
          }
          opts.onEnsureStopRest(stopF, nextMoveF, kfs[stopF].y);
        }
      }
    }
  }

  // Densify EVERY frame (step = 1) along moving segments so both discrete 6 FPS playback
  // (default enableInterpolation = false) and 60 FPS interpolation animate fluidly with zero stalling!
  const densified: Record<number, KeyframePosition> = { ...kfs };

  for (let i = 0; i < anchorFrames.length - 1; i++) {
    const f0 = anchorFrames[i];
    const f1 = anchorFrames[i + 1];
    const p0 = densified[f0] || kfs[f0];
    const p1 = densified[f1] || kfs[f1];
    const span = f1 - f0;
    if (span < 2 || p0.visible === false || p1.visible === false) continue;

    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const dz = p1.z - p0.z;
    const horizDist = Math.hypot(dx, dz);
    const activeAct = opts.actionMap ? resolveActionNameAtFrame(opts.actionMap, f0) : '';
    const isJumping = opts.isActor && /jump|hop/i.test(activeAct);
    const isBackwards = opts.isActor && /walk backwards/i.test(activeAct);
    const isLocomotion = /walk|run|sneak|crawl|fly/i.test(activeAct);
    const rotChanged =
      Math.abs(p1.rotY - p0.rotY) > 0.04 ||
      Math.abs((p1.rotX ?? 0) - (p0.rotX ?? 0)) > 0.04 ||
      Math.abs((p1.rotZ ?? 0) - (p0.rotZ ?? 0)) > 0.04;
    const scaleChanged =
      Math.abs((p1.scaleX ?? 1) - (p0.scaleX ?? 1)) > 0.03 ||
      Math.abs((p1.scaleY ?? 1) - (p0.scaleY ?? 1)) > 0.03 ||
      Math.abs((p1.scaleZ ?? 1) - (p0.scaleZ ?? 1)) > 0.03;
    const colorChanged = allowColor && (p0.color || '') !== (p1.color || '');
    const isMoving = horizDist > 0.25 || Math.abs(dy) > 0.25 || isJumping;
    if (!isMoving && !rotChanged && !scaleChanged && !colorChanged) continue;

    const travelYaw =
      horizDist > 0.25 ? (isBackwards ? Math.atan2(-dx, -dz) : Math.atan2(dx, dz)) : p0.rotY;

    const shouldFaceVehicleTravel =
      !opts.isActor &&
      isDirectionalVehicleProp(opts.entityName) &&
      horizDist > 0.4 &&
      Math.abs(p0.rotY) < 0.08 &&
      Math.abs(p1.rotY) < 0.08;

    const shouldAutoFaceTravel =
      horizDist > 0.25 &&
      ((opts.isActor && (isLocomotion || isJumping || (Math.abs(p0.rotY) < 0.08 && Math.abs(p1.rotY) < 0.08))) ||
        shouldFaceVehicleTravel);

    // Aim depart keyframe f0 in the travel direction so actor/vehicle faces where it goes from frame 1
    if (shouldAutoFaceTravel) {
      densified[f0] = { ...p0, rotY: Number(travelYaw.toFixed(3)) };
    }

    // Preserve travel direction on arrival f1 when p1 was left at default 0 and isn't intentionally facing camera
    const hasLaterTurn = i + 2 < anchorFrames.length && dist3DApprox(p1, kfs[anchorFrames[i + 2]]) < 0.35;
    if (
      shouldAutoFaceTravel &&
      Math.abs(travelYaw) > 0.35 &&
      Math.abs(p1.rotY) < 0.05 &&
      (!hasLaterTurn ? Math.abs(angleDiffRad(p1.rotY, travelYaw)) > 0.35 : true)
    ) {
      densified[f1] = { ...p1, rotY: Number(travelYaw.toFixed(3)) };
    }

    const p0Eff = densified[f0] || p0;
    const p1Eff = densified[f1] || p1;

    for (let f = f0 + 1; f < f1; f++) {
      if (densified[f]) continue;
      const t = (f - f0) / span;
      const arcY = isJumping ? Math.sin(t * Math.PI) * 0.9 : 0;
      const entry: KeyframePosition = {
        x: Number((p0.x + dx * t).toFixed(3)),
        y: Number((p0.y + dy * t + arcY).toFixed(3)),
        z: Number((p0.z + dz * t).toFixed(3)),
        rotY: shouldAutoFaceTravel
          ? Number(lerpRotation(p0Eff.rotY, p1Eff.rotY, t).toFixed(3))
          : Number(lerpRotation(p0.rotY, p1.rotY, t).toFixed(3)),
      };
      if (p0.rotX !== undefined || p1.rotX !== undefined) {
        entry.rotX = Number(lerpRotation(p0.rotX ?? 0, p1.rotX ?? 0, t).toFixed(3));
      }
      if (p0.rotZ !== undefined || p1.rotZ !== undefined) {
        entry.rotZ = Number(lerpRotation(p0.rotZ ?? 0, p1.rotZ ?? 0, t).toFixed(3));
      }
      const sx = (p0.scaleX ?? 1) + ((p1.scaleX ?? 1) - (p0.scaleX ?? 1)) * t;
      const sy = (p0.scaleY ?? 1) + ((p1.scaleY ?? 1) - (p0.scaleY ?? 1)) * t;
      const sz = (p0.scaleZ ?? 1) + ((p1.scaleZ ?? 1) - (p0.scaleZ ?? 1)) * t;
      if (Math.abs(sx - 1) > 0.02 || Math.abs(sy - 1) > 0.02 || Math.abs(sz - 1) > 0.02) {
        entry.scaleX = Number(sx.toFixed(3));
        entry.scaleY = Number(sy.toFixed(3));
        entry.scaleZ = Number(sz.toFixed(3));
      }
      if (allowColor && p0.color) entry.color = p0.color;
      densified[f] = entry;
    }
  }

  return densified;
}

function dist3DApprox(a?: KeyframePosition, b?: KeyframePosition): number {
  if (!a || !b) return Infinity;
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

function rectForPlacement(placement?: string, isScrolling?: boolean) {
  const mode = (placement || '').toLowerCase();
  if (isScrolling || mode === 'credits') {
    return { left: 56, top: 18, right: 488, bottom: 294 };
  }
  if (mode === 'top') {
    return { left: 32, top: 14, right: 512, bottom: 82 };
  }
  if (mode === 'center') {
    return { left: 54, top: 102, right: 490, bottom: 204 };
  }
  return { left: 32, top: 224, right: 512, bottom: 294 };
}

function getSoundSourceLabel(item: CatalogSoundItem): string | undefined {
  if (item.sourceLabel) return item.sourceLabel;
  if (item.category === 'speech') return '3DMM Stock Voice (SVTH)';
  return undefined;
}

function normalizeVoiceText(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/\((?:custom|echo|short)\)/gi, ' ')
    .replace(/\.\.\./g, ' ')
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findMatchingExistingVoice(
  spokenText: string,
  soundCatalog: CatalogSoundItem[]
): CatalogSoundItem | null {
  const normInput = normalizeVoiceText(spokenText);
  if (normInput.length < 3) return null;

  const voicePool = soundCatalog.filter(
    (s) => s.category === 'speech' && !s.isMidi
  );

  let best: CatalogSoundItem | null = null;
  let bestScore = 0;

  for (const item of voicePool) {
    const rawName = item.name.trim();
    const isEllipsis = rawName.includes('...');
    const normItem = normalizeVoiceText(rawName);
    if (normItem.length < 3) continue;

    if (normItem === normInput) {
      return item;
    }

    let score = 0;
    if (isEllipsis && normItem.length >= 5 && normInput.startsWith(normItem)) {
      score = 90 + normItem.length;
    } else if (normInput.includes(normItem) && normItem.length >= 6 && normInput.length <= normItem.length * 1.9) {
      score = 65 + normItem.length;
    } else if (normItem.includes(normInput) && normInput.length >= 6 && normItem.length <= normInput.length * 1.9) {
      score = 60 + normInput.length;
    }

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return bestScore >= 65 ? best : null;
}

function pickCuratedSounds(prompt: string, soundCatalog: CatalogSoundItem[]): CatalogSoundItem[] {
  const promptTokens = (prompt || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);

  // Prompt-dependent seed so different stories don't always rank un-matched stock catalog items identically
  let promptSeed = 2166136261;
  for (let i = 0; i < (prompt || '').length; i++) {
    promptSeed = Math.imul(promptSeed ^ prompt.charCodeAt(i), 16777619);
  }

  const pickCategory = (category: 'music' | 'sfx' | 'speech', pattern: RegExp, limit: number) => {
    const pool = soundCatalog.filter((s) => s.category === category);

    const scored = pool
      .map((item) => {
        const hay = `${item.name} ${getSoundSourceLabel(item) || ''}`.toLowerCase();
        let score = 0;
        if (pattern.test(item.name)) score += 2;
        for (const tok of promptTokens) {
          if (hay.includes(tok)) score += 6;
        }
        const hash = ((Math.imul(item.cno, 2654435761) ^ promptSeed) >>> 0) % 1000;
        return { item, score, hash };
      })
      .sort((a, b) => b.score - a.score || a.hash - b.hash);

    if (category === 'speech') {
      return scored.map((s) => s.item);
    }

    return scored.slice(0, limit).map((s) => s.item);
  };

  return [
    ...pickCategory('music', SIGNATURE_SOUND_PATTERNS[0], 45),
    ...pickCategory('sfx', SIGNATURE_SOUND_PATTERNS[1], 45),
    ...pickCategory('speech', SIGNATURE_SOUND_PATTERNS[2], 60),
  ];
}

export function diversifyAiMovieBlocking(rawScenes: AiMoviePlan['scenes'], prompt: string): void {
  if (!Array.isArray(rawScenes) || rawScenes.length === 0) return;
  const userRequestedDirection =
    /\b(to the right|go right|move right|walk right|run right|from left to right|left-to-right|to the left|go left|move left|walk left|run left|from right to left|right-to-left|walk forward|go forward|move forward|walk backward|walk backwards|go backward)\b/i.test(
      prompt || ''
    );

  let prevSceneStopFrame: number | null = null;

  for (let sIdx = 0; sIdx < rawScenes.length; sIdx++) {
    const sp = rawScenes[sIdx];
    const actors = sp.actors || [];
    if (actors.length === 0) continue;
    const totalFrames = Math.round(clamp(sp.durationFrames || 54, 12, 360));

    type ActorMetric = {
      ap: NonNullable<AiMoviePlan['scenes'][number]['actors']>[number];
      kfs: AiKeyframePlan[];
      firstIdx: number;
      lastMoveIdx: number;
      horiz: number;
      isRightward: boolean;
      isPureCardinal: boolean;
      dirBucket: number;
    };

    const metrics: ActorMetric[] = [];
    for (const ap of actors) {
      if (!Array.isArray(ap.keyframes) || ap.keyframes.length === 0) continue;
      ap.keyframes.sort((a, b) => a.frame - b.frame);
      const kfs = ap.keyframes;
      let firstIdx = kfs.findIndex((k) => k.visible !== false);
      if (firstIdx < 0) firstIdx = 0;

      let lastMoveIdx = -1;
      for (let i = kfs.length - 1; i >= 1; i--) {
        if (kfs[i].visible === false || kfs[i - 1].visible === false) continue;
        const d = Math.hypot(kfs[i].x - kfs[i - 1].x, kfs[i].y - kfs[i - 1].y, kfs[i].z - kfs[i - 1].z);
        if (d > 0.35) {
          lastMoveIdx = i;
          break;
        }
      }

      const endIdx = lastMoveIdx >= 1 ? lastMoveIdx : firstIdx;
      const dxTotal = kfs[endIdx].x - kfs[firstIdx].x;
      const dzTotal = kfs[endIdx].z - kfs[firstIdx].z;
      const horiz = Math.hypot(dxTotal, dzTotal);
      const isRightward =
        horiz > 1.8 && dxTotal > 1.5 && Math.abs(dzTotal) <= Math.max(2.2, dxTotal * 0.45);
      const isPureCardinal =
        horiz > 1.8 &&
        (Math.abs(dzTotal) <= Math.max(1.1, Math.abs(dxTotal) * 0.22) ||
          Math.abs(dxTotal) <= Math.max(1.1, Math.abs(dzTotal) * 0.22));
      const ang = Math.atan2(dxTotal, dzTotal);
      const dirBucket = ((Math.round((ang / Math.PI) * 4) % 8) + 8) % 8;
      metrics.push({ ap, kfs, firstIdx, lastMoveIdx, horiz, isRightward, isPureCardinal, dirBucket });
    }

    if (!userRequestedDirection) {
      const moving = metrics.filter((m) => m.horiz > 1.8);
      const rightward = moving.filter((m) => m.isRightward);
      const distinctBuckets = new Set(moving.map((m) => m.dirBucket)).size;
      const allMonotonousCardinal =
        moving.length >= 2 &&
        moving.every((m) => m.isPureCardinal) &&
        distinctBuckets <= 1;

      if (moving.length > 0 && (rightward.length >= Math.ceil(moving.length * 0.6) || allMonotonousCardinal)) {
        const sceneHash = Math.abs(
          (sp.sceneName || '')
            .split('')
            .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 0) +
            sIdx * 5
        );
        const stationary = metrics.filter((m) => m.horiz <= 0.6);
        const anchorToDest = moving.length === 1 && stationary.length >= 1;
        let cx = 0;
        let cz = -1.2;
        if (anchorToDest) {
          const endKf = moving[0].kfs[moving[0].lastMoveIdx >= 1 ? moving[0].lastMoveIdx : moving[0].firstIdx];
          cx = endKf.x;
          cz = endKf.z;
        } else {
          let sumX = 0;
          let sumZ = 0;
          let cnt = 0;
          for (const m of moving) {
            for (const k of m.kfs) {
              sumX += k.x;
              sumZ += k.z;
              cnt++;
            }
          }
          if (cnt > 0) {
            cx = sumX / cnt;
            cz = sumZ / cnt;
          }
        }

        // 8-direction rotation offsets covering diagonals, forward, backward, left, and right
        const rotationTable = [
          Math.PI * 0.28,  // Diagonal Back/Front-Right
          Math.PI * 0.72,  // Diagonal Front-Right -> Back-Left
          -Math.PI * 0.35, // Diagonal Front-Left
          Math.PI,         // Right-to-Left / opposite
          Math.PI * 0.5,   // Back-to-Front / Forward
          -Math.PI * 0.5,  // Front-to-Back / Backward
          -Math.PI * 0.75, // Opposite diagonal
          Math.PI * 0.16,  // Slight diagonal variation
        ];

        const targetsToTransform = anchorToDest ? rightward : moving;
        for (let tIdx = 0; tIdx < targetsToTransform.length; tIdx++) {
          const m = targetsToTransform[tIdx];
          const rotTheta = rotationTable[(sceneHash + sIdx + tIdx * 3) % rotationTable.length];
          const cosT = Math.cos(rotTheta);
          const sinT = Math.sin(rotTheta);
          const isBackwards = (m.ap.actionSegments || []).some((s) =>
            /walk backwards/i.test(s.actionName || '')
          );

          for (let i = 0; i < m.kfs.length; i++) {
            const rx = m.kfs[i].x - cx;
            const rz = m.kfs[i].z - cz;
            const nx = cx + rx * cosT - rz * sinT;
            const nz = (anchorToDest ? cz : -1.2) + (rx * sinT + rz * cosT) * 0.82;
            m.kfs[i].x = Number(clamp(nx, -11.5, 11.5).toFixed(2));
            m.kfs[i].z = Number(clamp(nz, -10.5, 7.0).toFixed(2));
          }
          for (let i = 0; i < m.kfs.length - 1; i++) {
            const dx = m.kfs[i + 1].x - m.kfs[i].x;
            const dz = m.kfs[i + 1].z - m.kfs[i].z;
            if (Math.hypot(dx, dz) > 0.35) {
              const travelRot = Number(
                (isBackwards ? Math.atan2(-dx, -dz) : Math.atan2(dx, dz)).toFixed(3)
              );
              m.kfs[i].rotY = travelRot;
              m.kfs[i + 1].rotY = travelRot;
            }
          }
        }
      }
    }

    // Stagger identical stop frames and overlapping final resting points
    const sceneStops: Array<{ x: number; z: number; frame: number }> = [];
    for (let mIdx = 0; mIdx < metrics.length; mIdx++) {
      const m = metrics[mIdx];
      if (m.lastMoveIdx < 1) continue;
      const stopKf = m.kfs[m.lastMoveIdx];
      const prevKf = m.kfs[m.lastMoveIdx - 1];
      const origStopF = stopKf.frame;

      const collidesFrame = (f: number) =>
        sceneStops.some((s) => Math.abs(s.frame - f) <= 2) ||
        (prevSceneStopFrame !== null && Math.abs(prevSceneStopFrame - f) <= 2);

      if (collidesFrame(origStopF) && totalFrames >= 20) {
        const candidates = [origStopF + 7, origStopF - 6, origStopF + 11, origStopF - 10, origStopF + 4];
        const minAllowed = Math.min(totalFrames - 3, prevKf.frame + 4);
        const maxAllowed = Math.max(minAllowed, totalFrames - 2);
        let chosen = origStopF;
        for (const cand of candidates) {
          if (cand >= minAllowed && cand <= maxAllowed && !collidesFrame(cand)) {
            chosen = cand;
            break;
          }
        }
        if (chosen === origStopF) {
          chosen = Math.round(clamp(origStopF + (mIdx % 2 === 0 ? 6 : -5), minAllowed, maxAllowed));
        }

        const delta = chosen - origStopF;
        if (delta !== 0) {
          stopKf.frame = chosen;
          for (let j = m.lastMoveIdx + 1; j < m.kfs.length; j++) {
            if (m.kfs[j].frame < totalFrames && m.kfs[j].visible !== false) {
              m.kfs[j].frame = Math.round(clamp(m.kfs[j].frame + delta, chosen + 1, totalFrames));
            }
          }
          if (Array.isArray(m.ap.actionSegments)) {
            for (const seg of m.ap.actionSegments) {
              if (seg.frame >= origStopF - 2) {
                seg.frame = Math.round(clamp(seg.frame + delta, chosen, totalFrames));
              }
            }
          }
        }
      }

      if (sceneStops.some((s) => Math.hypot(s.x - stopKf.x, s.z - stopKf.z) < 1.25)) {
        const altX = Number(clamp(stopKf.x + (mIdx % 2 === 0 ? 2.4 : -2.4), -10.5, 10.5).toFixed(2));
        const altZ = Number(clamp(stopKf.z + (mIdx % 2 === 0 ? -1.4 : 1.4), -9.5, 6.2).toFixed(2));
        for (let j = m.lastMoveIdx; j < m.kfs.length; j++) {
          if (Math.hypot(m.kfs[j].x - stopKf.x, m.kfs[j].z - stopKf.z) < 0.2) {
            m.kfs[j].x = altX;
            m.kfs[j].z = altZ;
          }
        }
        stopKf.x = altX;
        stopKf.z = altZ;
        const dx = stopKf.x - prevKf.x;
        const dz = stopKf.z - prevKf.z;
        if (Math.hypot(dx, dz) > 0.35) {
          prevKf.rotY = Number(Math.atan2(dx, dz).toFixed(3));
        }
      }

      sceneStops.push({ x: stopKf.x, z: stopKf.z, frame: stopKf.frame });
      if (mIdx === 0) {
        prevSceneStopFrame = stopKf.frame;
      }
    }
  }
}

const CORPUS_EXPRESSIVE_MOTIFS: string[][] = [
  ['Greet', 'Talk', 'Laugh', 'At Rest'],
  ['Think', 'Talk', 'Jump', 'At Rest'],
  ['Talk', 'Laugh', 'Dance', 'At Rest'],
  ['Greet', 'Think', 'Talk', 'At Rest'],
  ['Think', 'Spin', 'Greet', 'At Rest'],
];

const PET_EXPRESSIVE_MOTIFS: string[][] = [
  ['Greet', 'Jump', 'Spin', 'At Rest'],
  ['Dance', 'Jump', 'Talk', 'At Rest'],
];

const HERO_ACTION_MOTIFS: string[][] = [
  ['Think', 'Greet', 'Karate Kick', 'At Rest'],
  ['Talk', 'Jump', 'Greet', 'At Rest'],
];

function isLocomotionActionName(name?: string): boolean {
  return /\b(walk|run|sneak|crawl|fly)\b/i.test(name || '');
}

function isRestActionName(name?: string): boolean {
  return /^(?:at rest|none|idle)?$/i.test((name || '').trim());
}

export function refineTrained3dmmChoreography(
  rawScenes: AiMoviePlan['scenes'],
  prompt: string,
  catalogScenes: CatalogSceneItem[],
  soundCatalog: CatalogSoundItem[]
): void {
  if (!Array.isArray(rawScenes) || rawScenes.length === 0) return;

  const allowSlowUser =
    /\b(slow|slowly|snail|turtle|sloth|creep|tiptoe|gentle|gently|gradual|drift)\b/i.test(
      prompt || ''
    );
  const soundCatByName = new Map<string, CatalogSoundItem>();
  for (const s of soundCatalog || []) {
    soundCatByName.set(s.name.trim().toLowerCase(), s);
  }

  for (let sIdx = 0; sIdx < rawScenes.length; sIdx++) {
    const sp = rawScenes[sIdx];
    const totalFrames = Math.round(clamp(sp.durationFrames || 54, 12, 360));
    const matchedBg = findSceneMatch(sp.sceneName, catalogScenes);
    const viewCount = Math.max(1, matchedBg.views.length);

    // 1) Corpus-trained camera cut rhythm (every ~12-20f across multi-view scenes)
    const isSpecialPaletteBg = /ge-black/i.test(matchedBg.name);
    const existingCuts = [...(sp.cameraCuts || [])]
      .map((c) => ({
        frame: Math.round(clamp(c.frame ?? 0, 0, totalFrames)),
        viewIndex: Math.round(clamp(c.viewIndex ?? 0, 0, viewCount - 1)),
      }))
      .sort((a, b) => a.frame - b.frame);

    if (existingCuts.length === 0 || existingCuts[0].frame > 0) {
      existingCuts.unshift({ frame: 0, viewIndex: existingCuts[0]?.viewIndex ?? 0 });
    }
    if (!isSpecialPaletteBg && viewCount > 1 && totalFrames >= 30 && existingCuts.length < 2) {
      const targetCutCount = Math.min(4, Math.max(2, Math.floor(totalFrames / 18) + 1));
      const step = Math.round(clamp(totalFrames / targetCutCount, 12, 22));
      const baseView = existingCuts[0].viewIndex;
      const mergedByFrame = new Map<number, number>();
      for (const c of existingCuts) mergedByFrame.set(c.frame, c.viewIndex);
      for (let k = 1; k < targetCutCount; k++) {
        const f = Math.round(k * step);
        if (f >= 8 && f <= totalFrames - 5 && !mergedByFrame.has(f)) {
          mergedByFrame.set(f, (baseView + k) % viewCount);
        }
      }
      sp.cameraCuts = Array.from(mergedByFrame.entries())
        .map(([frame, viewIndex]) => ({ frame, viewIndex }))
        .sort((a, b) => a.frame - b.frame);
    } else {
      sp.cameraCuts = existingCuts;
    }

    const actors = sp.actors || [];
    if (actors.length === 0) continue;

    // 2) Ensure valid sorted keyframes and de-stack overlapping initial/crowd stage slots
    for (let aIdx = 0; aIdx < actors.length; aIdx++) {
      const ap = actors[aIdx];
      if (!Array.isArray(ap.keyframes) || ap.keyframes.length === 0) {
        const slotX = Number(((aIdx - (actors.length - 1) * 0.5) * 3.0).toFixed(2));
        ap.keyframes = [{ frame: 0, x: slotX, y: 0, z: -1.5 - (aIdx % 3) * 1.6, rotY: 0 }];
      }
      ap.keyframes.sort((a, b) => a.frame - b.frame);
      ap.actionSegments = [...(ap.actionSegments || [])]
        .map((seg) => ({
          frame: Math.round(clamp(seg.frame ?? 0, 0, totalFrames)),
          actionName: (seg.actionName || 'At Rest').trim() || 'At Rest',
        }))
        .sort((a, b) => a.frame - b.frame);
    }

    const occupiedStartSpots: Array<{ x: number; z: number }> = [];
    for (let aIdx = 0; aIdx < actors.length; aIdx++) {
      const ap = actors[aIdx];
      const kfs = ap.keyframes!;
      const firstVis = kfs.find((k) => k.visible !== false) || kfs[0];
      const lastVis = [...kfs].reverse().find((k) => k.visible !== false) || kfs[kfs.length - 1];
      const tooClose = occupiedStartSpots.some(
        (p) => Math.hypot(p.x - firstVis.x, p.z - firstVis.z) < 1.65
      );
      if (tooClose) {
        const tier = aIdx % 3; // 0: midground, 1: foreground, 2: background
        const depthTargetZ = tier === 1 ? 2.4 : tier === 2 ? -5.8 : -1.2;
        const sideSign = aIdx % 2 === 0 ? 1 : -1;
        const ringOffset = Math.floor(aIdx / 2) + 1;
        const targetX = Number(clamp(firstVis.x + sideSign * (1.8 + ringOffset * 1.4), -10.2, 10.2).toFixed(2));
        const targetZ = Number(clamp(depthTargetZ + ((aIdx % 5) - 2) * 0.55, -8.8, 5.4).toFixed(2));
        const dxShift = targetX - firstVis.x;
        const dzShift = targetZ - firstVis.z;
        const isStationary = Math.hypot(lastVis.x - firstVis.x, lastVis.z - firstVis.z) < 0.6;
        for (const k of kfs) {
          if (isStationary || Math.hypot(k.x - firstVis.x, k.z - firstVis.z) < 0.35) {
            k.x = Number(clamp(k.x + dxShift, -10.5, 10.5).toFixed(2));
            k.z = Number(clamp(k.z + dzShift, -9.2, 5.8).toFixed(2));
          }
        }
        occupiedStartSpots.push({ x: targetX, z: targetZ });
      } else {
        occupiedStartSpots.push({ x: firstVis.x, z: firstVis.z });
      }
    }

    // Collect scene speech & shock/SFX frames for dialogue & reaction sync
    const speechEvents: Array<{ frame: number; speaker?: string; isYell: boolean }> = [];
    for (const vp of sp.ttsVoices || []) {
      speechEvents.push({
        frame: Math.round(clamp(vp.frame ?? 0, 0, totalFrames)),
        speaker: vp.speaker,
        isYell: /!|nooo|aaah|whoa|stop|hurry|help/i.test(vp.text || ''),
      });
    }
    const shockFrames: number[] = [];
    for (const ac of sp.audioCues || []) {
      const f = Math.round(clamp(ac.frame ?? 0, 0, totalFrames));
      const low = (ac.soundName || '').trim().toLowerCase();
      const cat = soundCatByName.get(low);
      if (cat?.category === 'speech') {
        speechEvents.push({
          frame: f,
          isYell: /nooo|aaah|whoa|stop|watch out|oh no|help|get him/i.test(low),
        });
      }
      if (/explosion|bang|crash|scream|owl|siren|thunder|surprise|oh no|watch out|zap|monster/i.test(low)) {
        shockFrames.push(f);
      }
    }

    // Hero prop action enrichment + explosion shock frames
    for (const pp of sp.props || []) {
      const pName = pp.name || '';
      const segs = (pp.actionSegments = pp.actionSegments || []);
      const pkfs = pp.keyframes || [];
      if (/explosio/i.test(pName)) {
        const hasBang = segs.some((s) => /bang|grow/i.test(s.actionName || ''));
        const bangF = Math.round(clamp(pp.startFrame ?? Math.round(totalFrames * 0.45), 0, Math.max(0, totalFrames - 4)));
        if (!hasBang) {
          segs.push({ frame: bangF, actionName: 'Bang!' });
        }
        if (pp.startFrame === undefined && totalFrames >= 24 && !pkfs.some((k) => k.visible === false)) {
          const ref = pkfs[0] || { frame: 0, x: 0, y: 0, z: -1, rotY: 0 };
          pp.startFrame = bangF;
          pp.endFrame = Math.min(totalFrames, bangF + 10);
          if (pkfs.length === 1) {
            pkfs.push({ ...ref, frame: bangF });
          }
        }
        shockFrames.push(bangF);
      } else if (/rocket/i.test(pName) && pkfs.length >= 2) {
        if (!segs.some((s) => /fly/i.test(s.actionName || ''))) {
          segs.push({ frame: 0, actionName: 'Fly' });
        }
      } else if (/safe|chest|coffin/i.test(pName)) {
        if (segs.length === 0 || segs.every((s) => isRestActionName(s.actionName))) {
          segs.push({ frame: Math.round(clamp(totalFrames * 0.25, 2, Math.max(2, totalFrames - 6))), actionName: 'Open and Close' });
        }
      }
    }

    // 3) Break lazy 0->dur slides, enrich static statues with multi-beat corpus chains, face partners
    const findPartnerPos = (selfIdx: number, refFrame: number) => {
      const selfKfs = actors[selfIdx].keyframes!;
      const selfPt =
        [...selfKfs].reverse().find((k) => k.frame <= refFrame && k.visible !== false) ||
        selfKfs.find((k) => k.visible !== false) ||
        selfKfs[0];
      let bestDist = Infinity;
      let bestPt: { x: number; z: number } | null = null;
      for (let o = 0; o < actors.length; o++) {
        if (o === selfIdx) continue;
        const okfs = actors[o].keyframes!;
        const opt =
          [...okfs].reverse().find((k) => k.frame <= refFrame && k.visible !== false) ||
          okfs.find((k) => k.visible !== false);
        if (!opt) continue;
        const d = Math.hypot(opt.x - selfPt.x, opt.z - selfPt.z);
        if (d > 0.3 && d < bestDist) {
          bestDist = d;
          bestPt = opt;
        }
      }
      return bestPt ? Math.atan2(bestPt.x - selfPt.x, bestPt.z - selfPt.z) : null;
    };

    for (let aIdx = 0; aIdx < actors.length; aIdx++) {
      const ap = actors[aIdx];
      const kfs = ap.keyframes!;
      const segs = ap.actionSegments!;
      const visStart = Math.round(clamp(ap.startFrame ?? (kfs.find((k) => k.visible !== false)?.frame ?? 0), 0, totalFrames - 2));
      const visEnd = Math.round(clamp(ap.endFrame ?? totalFrames, visStart + 2, totalFrames));
      const span = visEnd - visStart;

      const isPet = /\b(cathy|sasha|fabrice)\b/i.test(`${ap.name} ${ap.customName || ''}`);
      const isHero = /\b(henry|wanda|crash)\b/i.test(`${ap.name} ${ap.customName || ''}`);
      const motifPool = isPet ? PET_EXPRESSIVE_MOTIFS : isHero ? HERO_ACTION_MOTIFS : CORPUS_EXPRESSIVE_MOTIFS;
      const motif = motifPool[(sIdx + aIdx) % motifPool.length];

      const visibleKfs = kfs.filter((k) => k.visible !== false);
      const firstKf = visibleKfs[0] || kfs[0];
      const lastKf = visibleKfs[visibleKfs.length - 1] || kfs[kfs.length - 1];
      const totalHoriz = Math.hypot(lastKf.x - firstKf.x, lastKf.z - firstKf.z);
      const totalVert = Math.abs(lastKf.y - firstKf.y);

      const distinctNonRestCount = new Set(
        segs.map((s) => s.actionName.trim().toLowerCase()).filter((nm) => !isRestActionName(nm))
      ).size;

      // Case A: Full-scene lazy single linear slide (2 visible keyframes spanning >=75% of visibility window)
      if (
        !allowSlowUser &&
        visibleKfs.length === 2 &&
        totalHoriz >= 1.6 &&
        lastKf.frame - firstKf.frame >= Math.max(24, span * 0.72) &&
        span >= 24
      ) {
        const stagger = aIdx === 0 || span < 30 ? 0 : Math.min((aIdx % 4) * 3, Math.floor(span * 0.22));
        const departF = Math.min(visEnd - 12, firstKf.frame + stagger);
        const travelDur = Math.round(
          clamp(totalHoriz / 0.56, 7, Math.min(15, Math.max(8, Math.floor((visEnd - departF) * 0.44))))
        );
        const arriveF = Math.min(visEnd - 6, departF + travelDur);
        const travelYaw = Number(Math.atan2(lastKf.x - firstKf.x, lastKf.z - firstKf.z).toFixed(3));
        const startAct =
          segs.find((s) => isLocomotionActionName(s.actionName))?.actionName ||
          (firstKf.y > 1.2 || lastKf.y > 1.2 ? 'Fly' : totalHoriz / travelDur >= 1.3 ? 'Run' : 'Walk Fast');

        const nextKfs: AiKeyframePlan[] = [];
        if (departF > firstKf.frame) {
          nextKfs.push({ ...firstKf, frame: firstKf.frame, rotY: travelYaw });
          nextKfs.push({ ...firstKf, frame: departF, rotY: travelYaw });
        } else {
          nextKfs.push({ ...firstKf, frame: firstKf.frame, rotY: travelYaw });
        }
        nextKfs.push({ ...lastKf, frame: arriveF, rotY: travelYaw });
        ap.keyframes = nextKfs;

        // Turn toward partner cleanly right after arriving instead of waiting until final scene frame
        const partnerYaw = findPartnerPos(aIdx, arriveF + 2);
        const endYaw = partnerYaw !== null ? Number(partnerYaw.toFixed(3)) : travelYaw;
        const turnF = Math.min(visEnd, arriveF + 2);
        if (Math.abs(angleDiffRad(travelYaw, endYaw)) > 0.22 && turnF > arriveF) {
          nextKfs.push({ ...lastKf, frame: turnF, rotY: endYaw });
        }

        const nextSegs: AiActionSegmentPlan[] = [];
        if (departF > visStart) {
          nextSegs.push({ frame: visStart, actionName: 'At Rest' });
        }
        nextSegs.push({ frame: departF, actionName: startAct });
        const holdLen = visEnd - arriveF;
        if (holdLen >= 16) {
          nextSegs.push({ frame: arriveF, actionName: motif[0] });
          nextSegs.push({ frame: Math.min(visEnd - 4, arriveF + 7), actionName: motif[1] });
          nextSegs.push({ frame: Math.min(visEnd - 1, arriveF + 15), actionName: motif[3] });
        } else {
          nextSegs.push({ frame: arriveF, actionName: motif[0] });
          if (holdLen >= 9) {
            nextSegs.push({ frame: visEnd - 3, actionName: 'At Rest' });
          }
        }
        ap.actionSegments = nextSegs;
      } else if (!allowSlowUser && distinctNonRestCount <= 1 && span >= 14) {
        // Case B & C: Moving actors missing post-stop acting OR stationary statues stuck on 1 action
        // Stagger crowd entrances on dense casts when safe
        const hasEarlySpeech = speechEvents.some((ev) => ev.frame <= 6);
        if (actors.length > 5 && aIdx >= 4 && ap.startFrame === undefined && totalFrames >= 36 && !hasEarlySpeech && totalHoriz < 0.6) {
          ap.startFrame = Math.min(Math.floor(totalFrames * 0.25), (aIdx - 3) * 3);
        }

        const effectiveStart = Math.max(visStart, ap.startFrame ?? visStart);
        // Find stationary hold window to populate with 3-beat expressive chain
        let moveEndF = effectiveStart;
        for (let i = 1; i < visibleKfs.length; i++) {
          if (Math.hypot(visibleKfs[i].x - visibleKfs[i - 1].x, visibleKfs[i].z - visibleKfs[i - 1].z) > 0.45) {
            moveEndF = Math.max(moveEndF, visibleKfs[i].frame);
          }
        }

        // Face partner on stationary segments if still frozen at rotY=0
        if (totalHoriz < 0.6) {
          const partnerYaw = findPartnerPos(aIdx, effectiveStart);
          if (partnerYaw !== null && Math.abs(firstKf.rotY) < 0.08) {
            for (const k of kfs) {
              k.rotY = Number(partnerYaw.toFixed(3));
            }
          }
        } else {
          const partnerYaw = findPartnerPos(aIdx, moveEndF + 1);
          if (partnerYaw !== null && Math.abs(lastKf.rotY) < 0.08) {
            lastKf.rotY = Number(partnerYaw.toFixed(3));
          }
        }

        const beatStart = moveEndF > effectiveStart ? moveEndF : effectiveStart + ((aIdx % 3) * 2);
        const avail = visEnd - beatStart;
        if (avail >= 10) {
          const step = Math.round(clamp(avail / 3.4, 5, 13));
          const merged = [...(ap.actionSegments || [])];
          const addIfClear = (f: number, act: string) => {
            if (f < effectiveStart || f >= visEnd) return;
            if (!merged.some((s) => Math.abs(s.frame - f) <= 3)) {
              merged.push({ frame: f, actionName: act });
            }
          };
          addIfClear(beatStart, motif[0]);
          addIfClear(beatStart + step, motif[1]);
          if (avail >= 20) addIfClear(beatStart + step * 2, motif[2]);
          addIfClear(Math.min(visEnd - 2, beatStart + step * 3), 'At Rest');
          ap.actionSegments = merged.sort((a, b) => a.frame - b.frame);
        }
      }
    }

    // 4) Sync speech audio / TTS cues with Talk/Yell & sync explosion/shock SFX with reactions
    const isActorMovingAt = (ap: NonNullable<AiMoviePlan['scenes'][number]['actors']>[number], frame: number) => {
      const kfs = ap.keyframes || [];
      for (let i = 0; i < kfs.length - 1; i++) {
        if (frame >= kfs[i].frame && frame < kfs[i + 1].frame) {
          if (Math.hypot(kfs[i + 1].x - kfs[i].x, kfs[i + 1].z - kfs[i].z) > 0.6) return true;
        }
      }
      return false;
    };

    for (let sE = 0; sE < speechEvents.length; sE++) {
      const ev = speechEvents[sE];
      let targetIdx = -1;
      if (ev.speaker) {
        const spkLow = ev.speaker.trim().toLowerCase();
        targetIdx = actors.findIndex(
          (a) =>
            (a.customName || '').toLowerCase().includes(spkLow) ||
            a.name.toLowerCase().includes(spkLow) ||
            spkLow.includes(a.name.toLowerCase())
        );
      }
      if (targetIdx < 0) targetIdx = sE % actors.length;
      const targetActor = actors[targetIdx];
      if (!targetActor || isActorMovingAt(targetActor, ev.frame)) continue;

      const segs = (targetActor.actionSegments = targetActor.actionSegments || []);
      const talkAct = ev.isYell ? 'Yell' : 'Talk';
      const existingAtEv = segs.find((s) => Math.abs(s.frame - ev.frame) <= 2);
      if (existingAtEv) {
        if (!isLocomotionActionName(existingAtEv.actionName)) {
          existingAtEv.actionName = talkAct;
        }
      } else {
        segs.push({ frame: ev.frame, actionName: talkAct });
      }
      const restAt = Math.min(totalFrames - 1, ev.frame + 10);
      if (
        restAt > ev.frame + 5 &&
        !segs.some((s) => s.frame > ev.frame && s.frame <= restAt + 2) &&
        !isActorMovingAt(targetActor, restAt)
      ) {
        segs.push({ frame: restAt, actionName: 'At Rest' });
      }
      segs.sort((a, b) => a.frame - b.frame);
    }

    for (let rIdx = 0; rIdx < shockFrames.length; rIdx++) {
      const rf = Math.min(totalFrames - 4, shockFrames[rIdx] + 1);
      const reactor = actors[(rIdx + (actors.length > 1 ? 1 : 0)) % actors.length];
      if (!reactor || isActorMovingAt(reactor, rf)) continue;
      const segs = (reactor.actionSegments = reactor.actionSegments || []);
      const reactAct = rIdx % 2 === 0 ? 'Jump' : 'Faint';
      if (!segs.some((s) => Math.abs(s.frame - rf) <= 2)) {
        segs.push({ frame: rf, actionName: reactAct });
        const settleF = Math.min(totalFrames - 1, rf + 9);
        if (settleF > rf + 4 && !segs.some((s) => s.frame > rf && s.frame <= settleF + 2)) {
          segs.push({ frame: settleF, actionName: 'At Rest' });
        }
        segs.sort((a, b) => a.frame - b.frame);
      }
    }
  }
}

let cachedStaticCorpus: TrainingCorpus | null | undefined;

async function loadStaticTrainingCorpus(): Promise<TrainingCorpus | null> {
  if (cachedStaticCorpus !== undefined) return cachedStaticCorpus;
  try {
    const res = await fetch(assetUrl('3dmm/training_data.json'));
    if (!res.ok) {
      cachedStaticCorpus = null;
      return null;
    }
    const parsed = (await res.json()) as TrainingCorpus;
    cachedStaticCorpus = parsed && Array.isArray(parsed.movies) ? parsed : null;
    return cachedStaticCorpus;
  } catch {
    cachedStaticCorpus = null;
    return null;
  }
}

async function callGeminiRestGenerate(params: {
  apiKey: string;
  model: string;
  thinkingLevel?: 'MINIMAL' | 'LOW';
  systemInstruction: string;
  userMessage: string;
  schema: Record<string, unknown>;
}): Promise<AiMoviePlan> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    params.model
  )}:generateContent`;
  const generationConfig: Record<string, unknown> = {
    responseMimeType: 'application/json',
    responseSchema: params.schema,
    maxOutputTokens: 65536,
  };
  if (params.thinkingLevel) {
    generationConfig.thinkingConfig = { thinkingLevel: params.thinkingLevel };
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': params.apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: params.systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: params.userMessage }] }],
      generationConfig,
    }),
  });

  const payload = (await resp.json().catch(() => ({}))) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    error?: { message?: string; status?: string };
  };

  if (!resp.ok) {
    throw new Error(
      payload?.error?.message || `Gemini API HTTP ${resp.status}${payload?.error?.status ? ` (${payload.error.status})` : ''}`
    );
  }

  const text = (payload.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || '')
    .join('')
    .trim();
  if (!text) {
    throw new Error(`Gemini (${params.model}) returned an empty response.`);
  }
  const parsed = JSON.parse(text) as AiMoviePlan;
  if (!parsed || !Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
    throw new Error(`Gemini (${params.model}) returned a plan with no scenes.`);
  }
  return parsed;
}

async function requestDirectGeminiFallback(
  prompt: string,
  catalogSummary: CatalogSummaryPayload,
  directorName?: string
): Promise<AiMoviePlan> {
  const apiKey = (import.meta.env.VITE_GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'AI Movie Generator endpoint returned HTTP 405 on static hosting (no Node/Express server) and no GEMINI_API_KEY was provided at build time. Add GEMINI_API_KEY to your repository Actions Secrets (or build environment) and redeploy.'
    );
  }

  const trimmedPrompt = (prompt || '').trim();
  const requestedSceneCount = extractRequestedSceneCount(trimmedPrompt);
  const requestedActorCount = extractRequestedActorCount(trimmedPrompt);
  const noMidis = extractNoMidiPreference(trimmedPrompt);
  const targetSceneCount = requestedSceneCount ?? 8;
  const corpus = await loadStaticTrainingCorpus();
  const { corpusPromptText: corpusExemplars, matchedMovieNames } = selectFullTrainedCorpusContext(
    corpus,
    trimmedPrompt,
    targetSceneCount
  );
  const schema = buildGeminiMoviePlanSchema(requestedSceneCount) as unknown as Record<string, unknown>;

  const rawCatalogSounds = catalogSummary.sounds || [];
  const userProvidedSounds = rawCatalogSounds.filter(
    (s) => s.userProvided && (!noMidis || !s.isMidi)
  );
  const userMusicNames = userProvidedSounds
    .filter((s) => s.category === 'music')
    .map((s) => s.name);

  const effectiveCatalogSummary: CatalogSummaryPayload = {
    ...catalogSummary,
    sounds: rawCatalogSounds.filter((s) => {
      if (noMidis && s.isMidi) return false;
      if (userMusicNames.length > 0 && !s.userProvided && s.category === 'music') return false;
      return true;
    }),
  };

  const systemInstruction = buildSystemInstruction({
    prompt: trimmedPrompt,
    requestedSceneCount,
    requestedActorCount,
    corpusExemplars,
    directorName,
    noMidis,
    userMusicNames,
  });

  const userSentHint =
    userProvidedSounds.length > 0
      ? ` USER-PROVIDED AUDIO ATTACHED BY THE USER (REQUIRED — USE EVERY SINGLE ONE!): [${userProvidedSounds
          .map((s) => `"${s.name}" (${s.isMidi ? 'MIDI' : s.category})`)
          .join(', ')}]. You MUST place EVERY one of these exact soundName entries into scenes[].audioCues${
          userMusicNames.length > 0
            ? ' (use ONLY the user music tracks for scene music at frame 0 with loop:true and NEVER use stock MIDIs)'
            : ''
        }!`
      : '';

  const noMidiHint = noMidis
    ? ' CRITICAL AUDIO RULE: The user requested NO MIDIs. NEVER add any MIDI track (isMidi: true) to scenes[].audioCues!'
    : '';

  const creditsHint = extractCreditsRequested(trimmedPrompt)
    ? ' CRITICAL CREDITS RULE: The user requested END CREDITS. Put REAL multi-line scrolling 2D credits in scenes[].textBoxes (isScrolling:true, placement:"credits", startFrame:0, endFrame:durationFrames) — NEVER emit a voice saying "The credits begin to roll"!'
    : '';

  const userMessage = JSON.stringify({
    storyIdea:
      trimmedPrompt.length > 0
        ? trimmedPrompt
        : 'Create a hilarious, imaginative multi-scene (7-10+ scenes with intro & outro/credits) 3D Movie Maker adventure with varied scene lengths, scene transitions (cut/dissolve/fadeToBlack/fadeToWhite), clear setup, progression across different sets, custom character/prop names, multi-actor cast in varied costumes, animated & stretched/colored props, dynamic camera cuts, 3D word, 2D dialogue/credits, and real MIDIs, SFX, and existing voices from catalogSummary.sounds alongside selective new ttsVoices.',
    ...(requestedSceneCount !== null
      ? { requestedSceneCount }
      : { targetSceneRange: '7-12', minimumScenes: 7, supportsIntroAndOutro: true }),
    ...(requestedActorCount !== null ? { requestedActorCount } : {}),
    trainedCorpusCount: corpus?.movies.length ?? 0,
    topMatchedTrainedMovies: matchedMovieNames,
    trainingDirective:
      'You have been trained on all 46 .3MM movies (animation grammar, camera cuts, multi-beat actor action chains, keyframe blocking, animated props, 3D titles, scrolling credits, and audio cues). Follow EVERY instruction in storyIdea visibly on screen and animate every scene richly.' +
      noMidiHint +
      creditsHint +
      userSentHint,
    catalogSummary: effectiveCatalogSummary,
  });

  let lastErr: unknown;
  for (const entry of MODEL_FALLBACK_CHAIN) {
    try {
      const parsed = await callGeminiRestGenerate({
        apiKey,
        model: entry.model,
        thinkingLevel: entry.thinkingLevel,
        systemInstruction,
        userMessage,
        schema,
      });

      const minimumDesiredScenes = requestedSceneCount ?? 7;
      let safetyRounds = 0;
      while (parsed.scenes.length < minimumDesiredScenes && safetyRounds < 3) {
        safetyRounds++;
        const missing = minimumDesiredScenes - parsed.scenes.length;
        try {
          const extSchema = buildGeminiMoviePlanSchema(missing) as unknown as Record<string, unknown>;
          const extPrompt = JSON.stringify({
            storyIdea:
              trimmedPrompt ||
              'Continue this 3DMM movie adventure seamlessly with rich multi-scene progression, real MIDIs/SFX/sample voices from catalogSummary.sounds, and a climactic finale & outro/credits.',
            existingTitle: parsed.title,
            existingPlot: parsed.plot,
            existingSceneNames: parsed.scenes.map((s) => s.sceneName),
            instruction: `Continue this exact story seamlessly and generate AT LEAST ${missing} additional distinct scenes so total scenes reaches ${minimumDesiredScenes} or more (>6 scenes). Do NOT repeat existing scenes.`,
            catalogSummary: effectiveCatalogSummary,
          });
          const extParsed = await callGeminiRestGenerate({
            apiKey,
            model: entry.model,
            thinkingLevel: entry.thinkingLevel,
            systemInstruction: buildSystemInstruction({
              prompt: trimmedPrompt,
              requestedSceneCount: missing,
              requestedActorCount,
              corpusExemplars,
              directorName,
              noMidis,
              userMusicNames,
            }),
            userMessage: extPrompt,
            schema: extSchema,
          });
          if (Array.isArray(extParsed.scenes) && extParsed.scenes.length > 0) {
            parsed.scenes = [...parsed.scenes, ...extParsed.scenes];
          } else {
            break;
          }
        } catch {
          break;
        }
      }

      return parsed;
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Gemini static fallback failed to generate a movie.');
}

interface OnlineAudioApiItem {
  id: string;
  name: string;
  category: 'music' | 'sfx';
  isMidi: boolean;
  mimeType: string;
  dataUrl: string;
  sourceUrl: string;
  sourceName: string;
}

async function requestAiMoviePlan(
  prompt: string,
  catalogSummary: CatalogSummaryPayload,
  directorName?: string
): Promise<{ moviePlan: AiMoviePlan; onlineAudioAssets: OnlineAudioApiItem[] }> {
  const trimmedDirector = directorName?.trim();
  let serverStatus = 0;
  let serverErrorMessage = '';

  try {
    const res = await fetch('/api/ai/generate-movie', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        catalogSummary,
        ...(trimmedDirector ? { directorName: trimmedDirector } : {}),
      }),
    });
    serverStatus = res.status;

    const contentType = res.headers.get('content-type') || '';
    const isJson = /application\/json/i.test(contentType);
    const payload = isJson
      ? ((await res.json().catch(() => ({}))) as {
          moviePlan?: AiMoviePlan;
          onlineAudioAssets?: OnlineAudioApiItem[];
          error?: string;
        })
      : {};

    if (res.ok && payload.moviePlan) {
      return {
        moviePlan: payload.moviePlan,
        onlineAudioAssets: Array.isArray(payload.onlineAudioAssets) ? payload.onlineAudioAssets : [],
      };
    }

    const isStaticEndpointMissing =
      res.status === 404 ||
      res.status === 405 ||
      res.status === 501 ||
      !isJson;
    if (!isStaticEndpointMissing && payload.error) {
      serverErrorMessage = payload.error;
    } else if (!isStaticEndpointMissing && res.ok === false) {
      serverErrorMessage = `AI Movie Generator server request failed (${res.status}).`;
    }
  } catch (err) {
    // Network/offline error reaching /api route: fall through only if status wasn't a server 5xx/400/403
    if (serverStatus && serverStatus !== 404 && serverStatus !== 405) {
      throw err;
    }
  }

  if (serverErrorMessage) {
    throw new Error(serverErrorMessage);
  }

  // Fallback for static-only hosting (e.g., GitHub Pages returning HTTP 405 / 404 with no Express server)
  const fallbackPlan = await requestDirectGeminiFallback(prompt, catalogSummary, trimmedDirector);
  return { moviePlan: fallbackPlan, onlineAudioAssets: [] };
}

function normalize2dTextPreserveLines(raw: string): string {
  return String(raw || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 4000);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractCastAliasesFromMovie(
  movie: Movie
): Array<{ actorName: string; alias: string; creditLine: string }> {
  const actorNames = new Set<string>();
  for (const sc of movie.scenes || []) {
    for (const a of sc.actors || []) {
      const nm = (a.name || '').trim();
      if (nm) actorNames.add(nm);
    }
  }
  if (actorNames.size === 0) return [];

  const textLines: string[] = [];
  for (const sc of movie.scenes || []) {
    for (const tb of sc.textBoxes || []) {
      const norm = normalize2dTextPreserveLines(tb.text || '');
      if (norm) {
        for (const ln of norm.split('\n')) {
          const clean = ln.trim();
          if (clean) textLines.push(clean);
        }
      }
    }
    for (const tdt of sc.tdtTexts || []) {
      const txt = (tdt.text || '').trim();
      if (txt) textLines.push(txt);
    }
  }

  const found = new Map<string, { actorName: string; alias: string; creditLine: string }>();
  const skipAliases = /^(?:himself|herself|itself|themselves|themself|actor|prop|starring|cast|credits?|the\s+end)$/i;

  for (const fullActorName of actorNames) {
    const tokens = new Set<string>([fullActorName]);
    const firstWord = fullActorName.split(/\s+/)[0]?.trim();
    if (firstWord && firstWord.length >= 3) {
      tokens.add(firstWord);
    }
    const tokenList = Array.from(tokens).sort((a, b) => b.length - a.length);

    for (const line of textLines) {
      for (const token of tokenList) {
        const esc = escapeRegExp(token);
        const patterns = [
          // e.g. "Michael-Owtzain", "Michael - Owtzain", "Michael: Owtzain", "Michael = Owtzain"
          new RegExp(`^\\s*${esc}\\s*[-–—:=]\\s*(.+?)\\s*$`, 'i'),
          // Inline separated list or clause e.g. "Cast: Michael-Owtzain" or "Michael-Owtzain,"
          new RegExp(`\\b${esc}\\s*[-–—:=]\\s*([A-Za-z0-9'#.][A-Za-z0-9'#.\\- ]{1,40})`, 'i'),
          // e.g. "Sasha...............................as Rover" or "Michael as Owtzain"
          new RegExp(`\\b${esc}(?:[\\s.…•\\-–—]+)(?:as|plays?|starring\\s+as)\\s+([A-Za-z0-9'#.][A-Za-z0-9'#.\\- ]{1,40})`, 'i'),
          // e.g. "Owtzain (Michael)"
          new RegExp(`^\\s*([A-Za-z0-9'#.][A-Za-z0-9'#.\\- ]{1,40})\\s*\\(\\s*${esc}\\s*\\)`, 'i'),
        ];

        for (const rx of patterns) {
          const m = rx.exec(line);
          if (!m) continue;
          const rawAlias = (m[1] || '')
            .replace(/^["'“”‘’]+|["'“”‘’,.;:]+$/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          if (
            !rawAlias ||
            rawAlias.length < 2 ||
            rawAlias.toLowerCase() === fullActorName.toLowerCase() ||
            rawAlias.toLowerCase() === token.toLowerCase() ||
            skipAliases.test(rawAlias)
          ) {
            continue;
          }
          if (!found.has(fullActorName)) {
            found.set(fullActorName, {
              actorName: fullActorName,
              alias: rawAlias,
              creditLine: line.slice(0, 160),
            });
          }
        }
      }
    }
  }

  return Array.from(found.values());
}

function roundCoord(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 10) / 10;
}

function describeFacingYaw(rotY: number): string {
  const twoPi = Math.PI * 2;
  let a = rotY % twoPi;
  if (a > Math.PI) a -= twoPi;
  if (a <= -Math.PI) a += twoPi;
  const deg = (a * 180) / Math.PI;
  if (Math.abs(deg) <= 25) return 'toward camera';
  if (deg > 25 && deg <= 68) return 'front-right';
  if (deg > 68 && deg <= 112) return 'right';
  if (deg > 112 && deg <= 155) return 'back-right';
  if (deg > 155 || deg <= -155) return 'away from camera';
  if (deg < -25 && deg >= -68) return 'front-left';
  if (deg < -68 && deg >= -112) return 'left';
  return 'back-left';
}

function describeStagePlacement(x: number, y: number, z: number, stageAligned: boolean): string {
  if (!stageAligned) {
    const height =
      y >= 4 ? `elevated(y=${roundCoord(y)})` : y <= -25 ? `deep below(y=${roundCoord(y)})` : y <= -1.5 ? `lower level(y=${roundCoord(y)})` : 'ground';
    return `world(${roundCoord(x)}, ${roundCoord(y)}, ${roundCoord(z)}) ${height}`;
  }
  const lr =
    x <= -6 ? 'far left' : x < -1.8 ? 'left' : x >= 6 ? 'far right' : x > 1.8 ? 'right' : 'center';
  const depth =
    z >= 3 ? 'foreground' : z <= -22 ? 'distant background' : z <= -3 ? 'background' : 'midground';
  const vert =
    y >= 6 ? 'high in air' : y >= 1.5 ? 'elevated' : y <= -25 ? 'deep below' : y <= -1.2 ? 'lower level' : 'ground';
  return `${lr} ${depth} (${vert})`;
}

const SCENE_SETTING_DESCRIPTIONS: Array<{ match: RegExp; bkgdCno: number; desc: string }> = [
  { match: /^my[-_ ]?street/i, bkgdCno: 0, desc: 'Misty City Street (urban sidewalk, lampposts, buildings)' },
  { match: /^my[-_ ]?mall/i, bkgdCno: 1, desc: 'Shopping Mall Interior (shops, atrium, upper/lower walkways)' },
  { match: /^my[-_ ]?rest/i, bkgdCno: 2, desc: 'Restaurant Interior (dining tables, counter, kitchen doorway)' },
  { match: /^ad[-_ ]?landscape/i, bkgdCno: 3, desc: 'Outdoor Jungle / Park Landscape (trees, hills, open sky)' },
  { match: /^ad[-_ ]?hut/i, bkgdCno: 4, desc: 'Jungle Hut Interior (wooden walls, doorway, rustic room)' },
  { match: /^ad[-_ ]?cave/i, bkgdCno: 5, desc: 'Underground Cave / Cavern (rock walls, cavern depths)' },
  { match: /^hh[-_ ]?exterior/i, bkgdCno: 6, desc: 'Haunted House Exterior (spooky mansion, front yard, graveyard path)' },
  { match: /^hh[-_ ]?interior/i, bkgdCno: 7, desc: 'Haunted House Interior (spooky mansion foyer, staircase, doors)' },
  { match: /^hh[-_ ]?dining/i, bkgdCno: 8, desc: 'Haunted House Dining Room (long banquet table, candles, portraits)' },
  { match: /^hh[-_ ]?lab/i, bkgdCno: 9, desc: 'Mad Scientist Laboratory (vats, coils, glowing lab machinery)' },
  { match: /^ad[-_ ]?airplane/i, bkgdCno: 10, desc: 'Airplane (passenger cabin interior & mid-flight sky exterior depending on camera)' },
  {
    match: /^ge[-_ ]?black/i,
    bkgdCno: 11,
    desc: '4-Backdrop Blank Stage ("GE-Black" — ONLY viewIndex 0 is black; views 1, 2, 3 are NON-BLACK: 1=Solid White, 2=Bright Blue Sky, 3=Outer Space Starfield)',
  },
];

const GE_BLACK_VIEW_INFO: Record<number, { label: string; shortLabel: string; isBlack: boolean }> = {
  0: { label: 'Solid Black backdrop (the ONLY black view)', shortLabel: 'Solid Black backdrop', isBlack: true },
  1: { label: 'Solid White backdrop / studio (NON-BLACK)', shortLabel: 'Solid White backdrop (NON-BLACK)', isBlack: false },
  2: { label: 'Bright Blue Sky & clouds backdrop (NON-BLACK)', shortLabel: 'Bright Blue Sky backdrop (NON-BLACK)', isBlack: false },
  3: { label: 'Outer Space Starfield backdrop (NON-BLACK)', shortLabel: 'Outer Space Starfield backdrop (NON-BLACK)', isBlack: false },
};

function describeSceneSetting(sceneName: string, bkgdCno: number): { isGeBlack: boolean; settingDescription: string } {
  const clean = (sceneName || '').replace(/\s+Background$/i, '').trim();
  const isGeBlack = bkgdCno === 11 || /^ge[-_ ]?black/i.test(clean);
  const found =
    SCENE_SETTING_DESCRIPTIONS.find((d) => d.match.test(clean)) ||
    SCENE_SETTING_DESCRIPTIONS.find((d) => d.bkgdCno === bkgdCno);
  return {
    isGeBlack,
    settingDescription: found ? found.desc : clean || `Scene #${bkgdCno}`,
  };
}

function buildEffectiveCameraCuts(sc: Scene): Array<{ frame: number; icam: number }> {
  const raw = Array.isArray(sc.cameraCuts)
    ? [...sc.cameraCuts]
        .filter((c) => c && Number.isFinite(c.frame) && Number.isFinite(c.icam))
        .map((c) => ({ frame: Math.max(0, Math.round(c.frame)), icam: Math.max(0, Math.round(c.icam)) }))
        .sort((a, b) => a.frame - b.frame)
    : [];
  const baseIcam = Math.max(0, Math.round(sc.icam ?? 0));
  if (raw.length === 0) {
    return [{ frame: 0, icam: baseIcam }];
  }
  if (raw[0].frame > 0) {
    return [{ frame: 0, icam: baseIcam }, ...raw];
  }
  return raw;
}

function summarizeGeBlackBackdrops(cuts: Array<{ frame: number; icam: number }>): {
  activeBackdrops: string[];
  backdropSummary: string;
} {
  const uniqueOrder: number[] = [];
  const counts = new Map<number, number>();
  const shortFlashViews = new Set<number>();

  for (let i = 0; i < cuts.length; i++) {
    const v = cuts[i].icam;
    if (!uniqueOrder.includes(v)) uniqueOrder.push(v);
    counts.set(v, (counts.get(v) || 0) + 1);
    if (i > 0 && i + 1 < cuts.length) {
      const dur = cuts[i + 1].frame - cuts[i].frame;
      if (dur <= 2 && cuts[i - 1].icam === cuts[i + 1].icam && v === 1) {
        shortFlashViews.add(v);
      }
    }
  }

  const activeBackdrops = uniqueOrder.map((v) => {
    const info = GE_BLACK_VIEW_INFO[v];
    if (!info) return `Custom/Unknown viewIndex ${v}`;
    return `${info.shortLabel} [viewIndex ${v}]`;
  });

  if (uniqueOrder.length === 1) {
    const v = uniqueOrder[0];
    const info = GE_BLACK_VIEW_INFO[v];
    return {
      activeBackdrops,
      backdropSummary: info
        ? `Plays 100% against ${info.shortLabel} (viewIndex ${v}) — ${info.isBlack ? 'this IS the 1 black view' : 'NOT a black background!'}`
        : `Uses GE-Black viewIndex ${v}`,
    };
  }

  const primaryView = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? uniqueOrder[0];
  const primaryLabel = GE_BLACK_VIEW_INFO[primaryView]?.shortLabel || `viewIndex ${primaryView}`;
  const hasFlashWhite = shortFlashViews.has(1) && primaryView !== 1;
  const seqLabels = uniqueOrder
    .map((v) => GE_BLACK_VIEW_INFO[v]?.shortLabel || `viewIndex ${v}`)
    .join(' -> ');

  const backdropSummary = hasFlashWhite
    ? `Primary setting is ${primaryLabel} (viewIndex ${primaryView}), with brief 1–2 frame cuts to Solid White (viewIndex 1, NON-BLACK) acting as bright explosion/laser flashes`
    : `Switches backdrops across ${seqLabels} (remember: views 1=White, 2=Blue Sky, 3=Outer Space Starfield are NON-BLACK; only view 0 is black)`;

  return { activeBackdrops, backdropSummary };
}

const PRIMITIVE_SHAPE_NAMES = new Set(['cube', 'sphere', 'cylinder', 'torus']);

function isPrimitiveShapePropName(name: string): boolean {
  return PRIMITIVE_SHAPE_NAMES.has((name || '').trim().toLowerCase());
}

function isCustomPropOrFxTdt(
  tdt: TdtTextEntity,
  duplicateCount: number
): boolean {
  const t = (tdt.text || '').trim();
  if (!t) return true;
  const noSpaces = t.replace(/\s+/g, '');
  // Single or 2-char glyphs used as beams, bars, dots, wheels, ornaments, etc.
  if (noSpaces.length <= 2) return true;
  // Repeated single character runs of any length (e.g. "---", "===", "I I I", "oooo", "___", "...")
  if (/^(.)\1+$/i.test(noSpaces)) return true;
  // Symbol / ASCII-art only strings (no letters at all, e.g. "|--|", "<>", "###", "000", "/_\\")
  if (!/[A-Za-z]/.test(t) && !/^\d{4}$/.test(t)) return true;
  // Repeated identical 3D texts in the same scene are almost always duplicated geometry parts
  if (duplicateCount >= 2 && t.length <= 16) return true;

  // Check if the 3D text was non-uniformly stretched or tilted like sculpted geometry
  const kfs = Object.values(tdt.keyframes || {});
  const isSculptedGeometry = kfs.some((k) => {
    const sx = k.scaleX ?? 1;
    const sy = k.scaleY ?? 1;
    const sz = k.scaleZ ?? 1;
    const minS = Math.max(0.02, Math.min(sx, sy, sz));
    const maxS = Math.max(sx, sy, sz);
    const nonUniformStretch = maxS / minS > 1.45;
    const tilted = Math.abs(k.rotX ?? 0) > 0.35 || Math.abs(k.rotZ ?? 0) > 0.35;
    return nonUniformStretch || tilted;
  });
  if (isSculptedGeometry && (!/\s/.test(t) || t.length <= 5)) {
    return true;
  }

  return false;
}

function formatSceneAudiosForPlot(audios: ImportedAudioCue[]): string[] {
  const result: string[] = [];
  const sfxGroups = new Map<string, { label: string; frames: number[] }>();

  const sorted = [...(audios || [])]
    .filter((a) => a && !a.isStopper)
    .sort((a, b) => (a.frame ?? 0) - (b.frame ?? 0));

  for (const aud of sorted) {
    const frame = Math.max(0, Math.round(aud.frame ?? 0));
    const cat =
      aud.category === 'speech' || aud.category === 'sfx' || aud.category === 'music'
        ? aud.category
        : aud.isMidi || aud.midiData
        ? 'music'
        : aud.ttsVoice || aud.ttsText
        ? 'speech'
        : 'sfx';
    const rawName = (aud.filename || '').trim();
    const spoken = (aud.ttsText || '').trim();

    if (cat === 'speech') {
      const speakerMatch = /^([^:]{1,36}):\s*/.exec(rawName);
      const speakerPrefix = speakerMatch ? `${speakerMatch[1].trim()}: ` : '';
      const lineText = spoken
        ? `${speakerPrefix}"${spoken}"`
        : rawName || 'Spoken line';
      result.push(`[SPEECH @f${frame}] ${lineText}`);
    } else if (cat === 'music') {
      const label = rawName || 'Background MIDI';
      const entry = `[MUSIC @f${frame}] ${label}`;
      if (!result.includes(entry)) result.push(entry);
    } else {
      const label = rawName || 'Sound Effect';
      const key = label.toLowerCase();
      const grp = sfxGroups.get(key);
      if (grp) {
        grp.frames.push(frame);
      } else {
        sfxGroups.set(key, { label, frames: [frame] });
      }
    }
  }

  for (const grp of sfxGroups.values()) {
    const frameList = grp.frames.slice(0, 6).map((f) => `f${f}`).join(',');
    const extra = grp.frames.length > 6 ? ',…' : '';
    const countTag = grp.frames.length > 1 ? ` (x${grp.frames.length})` : '';
    result.push(`[SFX @${frameList}${extra}${countTag}] ${grp.label}`);
  }

  return result.slice(0, 32);
}

function toStageRelativePoint(
  kf: KeyframePosition,
  isWorldMode: boolean,
  baseBgView: LoadedBackgroundView | null
): { x: number; y: number; z: number; rotY: number; stageAligned: boolean } {
  if (!isWorldMode || !baseBgView) {
    return {
      x: kf.x,
      y: kf.y,
      z: kf.z,
      rotY: kf.rotY || 0,
      stageAligned: !isWorldMode,
    };
  }
  const o = baseBgView.stageOrigin;
  const r = baseBgView.camRightXZ;
  const f = baseBgView.camForwardXZ;
  const dx = kf.x - o.x;
  const dy = kf.y - o.y;
  const dz = kf.z - o.z;
  const det = r.x * -f.z - -f.x * r.z;
  let sx = dx;
  let sz = dz;
  if (Math.abs(det) > 1e-6) {
    sx = (-f.z * dx + f.x * dz) / det;
    sz = (-r.z * dx + r.x * dz) / det;
  }
  const facingCamRotY = Math.atan2(-f.x, -f.z);
  return {
    x: sx,
    y: dy,
    z: sz,
    rotY: (kf.rotY || 0) - facingCamRotY,
    stageAligned: true,
  };
}

function simplifyEntityWaypoints<
  T extends {
    x: number;
    y: number;
    z: number;
    isSpecial: boolean;
  },
>(points: T[], maxPoints = 7): T[] {
  if (points.length <= maxPoints) return points;
  const keepIndices = new Set<number>([0, points.length - 1]);
  for (let i = 1; i < points.length - 1; i++) {
    if (points[i].isSpecial && keepIndices.size < maxPoints - 2) {
      keepIndices.add(i);
    }
  }
  const pointToSegmentDist = (
    p: { x: number; y: number; z: number },
    a: { x: number; y: number; z: number },
    b: { x: number; y: number; z: number }
  ) => {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const lenSq = abx * abx + aby * aby + abz * abz;
    if (lenSq < 1e-8) return Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z);
    const t = Math.max(
      0,
      Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq)
    );
    return Math.hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby), p.z - (a.z + t * abz));
  };

  while (keepIndices.size < maxPoints) {
    const sortedKept = Array.from(keepIndices).sort((a, b) => a - b);
    let bestIdx = -1;
    let bestDist = 0.35;
    for (let s = 0; s < sortedKept.length - 1; s++) {
      const i0 = sortedKept[s];
      const i1 = sortedKept[s + 1];
      for (let k = i0 + 1; k < i1; k++) {
        const d = pointToSegmentDist(points[k], points[i0], points[i1]);
        if (d > bestDist) {
          bestDist = d;
          bestIdx = k;
        }
      }
    }
    if (bestIdx < 0) break;
    keepIndices.add(bestIdx);
  }

  return Array.from(keepIndices)
    .sort((a, b) => a - b)
    .map((idx) => points[idx]);
}

function summarizeEntityMotion(params: {
  keyframes: Record<number, KeyframePosition> | undefined;
  actionTimeline: Array<{ frame: number; action: string }>;
  isWorldMode: boolean;
  getBgViewAtFrame: (frame: number) => LoadedBackgroundView | null;
}) {
  const entries = Object.entries(params.keyframes || {})
    .map(([fStr, kf]) => ({ frame: Number(fStr), kf }))
    .filter((e) => Number.isFinite(e.frame) && e.kf)
    .sort((a, b) => a.frame - b.frame);

  if (entries.length === 0) {
    return {
      moves: false,
      appearsMidScene: false,
      disappearsMidScene: false,
      movementSummary: 'stationed at default origin',
      rawSeries: [] as Array<{ frame: number; x: number; y: number; z: number; visible: boolean }>,
    };
  }

  const actionAtFrame = (frame: number): string | undefined => {
    let active: string | undefined;
    for (const ev of params.actionTimeline) {
      if (ev.frame <= frame) active = ev.action;
      else break;
    }
    return active;
  };
  const actionFrameSet = new Set(params.actionTimeline.map((a) => a.frame));

  const mapped = entries.map((e, idx) => {
    const activeView = params.isWorldMode ? params.getBgViewAtFrame(e.frame) : null;
    const conv = toStageRelativePoint(e.kf, params.isWorldMode, activeView);
    const visible = e.kf.visible !== false;
    const prevVisible = idx > 0 ? entries[idx - 1].kf.visible !== false : visible;
    const visChanged = idx > 0 && visible !== prevVisible;
    const actAt = actionFrameSet.has(e.frame) ? actionAtFrame(e.frame) : undefined;
    return {
      frame: e.frame,
      // Camera-aligned coords for describing screen placement at that frame
      x: conv.x,
      y: conv.y,
      z: conv.z,
      rotY: conv.rotY,
      // Raw invariant coords for distanceMoved & inter-entity distances across cuts
      rawX: e.kf.x,
      rawY: e.kf.y,
      rawZ: e.kf.z,
      icam: activeView?.icam,
      visible,
      stageAligned: conv.stageAligned,
      action: actAt || actionAtFrame(e.frame),
      color: e.kf.color,
      isSpecial: visChanged || actionFrameSet.has(e.frame),
    };
  });

  const visiblePoints = mapped.filter((p) => p.visible);
  const firstPt = mapped[0];
  const lastPt = mapped[mapped.length - 1];
  const firstVis = visiblePoints[0] || firstPt;
  const lastVis = visiblePoints[visiblePoints.length - 1] || lastPt;

  let pathLength = 0;
  let maxDispFromStart = 0;
  let peakPt = firstVis;
  for (let i = 0; i < visiblePoints.length; i++) {
    const p = visiblePoints[i];
    if (i > 0) {
      const prev = visiblePoints[i - 1];
      pathLength += Math.hypot(p.rawX - prev.rawX, p.rawY - prev.rawY, p.rawZ - prev.rawZ);
    }
    const disp = Math.hypot(p.rawX - firstVis.rawX, p.rawY - firstVis.rawY, p.rawZ - firstVis.rawZ);
    if (disp > maxDispFromStart) {
      maxDispFromStart = disp;
      peakPt = p;
    }
  }
  const directDist = Math.hypot(
    lastVis.rawX - firstVis.rawX,
    lastVis.rawY - firstVis.rawY,
    lastVis.rawZ - firstVis.rawZ
  );
  const totalMoved = Math.max(pathLength, directDist);
  // Ignore slight action root wobble/dance jitter (<1.25u displacement from start)
  const moves = totalMoved > 0.75 && maxDispFromStart > 1.25;
  const appearsMidScene = mapped[0].visible === false && visiblePoints.length > 0;
  const disappearsMidScene = mapped.some((p, idx) => idx > 0 && p.visible === false);

  const toSpatialPoint = (p: (typeof mapped)[number]): PlotSpatialPoint => ({
    frame: p.frame,
    x: roundCoord(p.x),
    y: roundCoord(p.y),
    z: roundCoord(p.z),
    facing: describeFacingYaw(p.rotY),
    place: describeStagePlacement(p.x, p.y, p.z, p.stageAligned),
    ...(p.visible === false ? { visible: false } : {}),
    ...(p.action ? { action: p.action } : {}),
  });

  const startPosition = toSpatialPoint(firstVis);
  const endPosition = toSpatialPoint(lastVis);
  const simplified = simplifyEntityWaypoints(mapped, 7).map(toSpatialPoint);

  const sameCamSpan =
    !params.isWorldMode || (firstVis.icam !== undefined && firstVis.icam === lastVis.icam);
  const dx = lastVis.x - firstVis.x;
  const dy = lastVis.y - firstVis.y;
  const dz = lastVis.z - firstVis.z;
  const dirParts: string[] = [];
  if (sameCamSpan && firstVis.stageAligned) {
    if (Math.abs(dx) > 1.2) dirParts.push(dx > 0 ? 'right' : 'left');
    if (Math.abs(dz) > 1.2) dirParts.push(dz > 0 ? 'toward camera' : 'into background');
    if (Math.abs(dy) > 1.0) dirParts.push(dy > 0 ? `up +${roundCoord(dy)}` : `down ${roundCoord(dy)}`);
  } else {
    const wdy = lastVis.rawY - firstVis.rawY;
    if (Math.abs(wdy) > 1.0) dirParts.push(wdy > 0 ? `up +${roundCoord(wdy)}` : `down ${roundCoord(wdy)}`);
  }

  let movementSummary: string;
  if (!moves) {
    movementSummary = `stays at ${startPosition.place} (${startPosition.x}, ${startPosition.y}, ${startPosition.z}), facing ${startPosition.facing}`;
  } else if (directDist < totalMoved * 0.45 && maxDispFromStart > 2.0 && peakPt !== firstVis && peakPt !== lastVis) {
    const peakPos = toSpatialPoint(peakPt);
    const endVerb = directDist <= 12 ? 'then returns near' : 'then finishes at';
    movementSummary = `moves ${roundCoord(totalMoved)} units in a path/loop: starts at ${startPosition.place} (${startPosition.x}, ${startPosition.y}, ${startPosition.z}) at f${firstVis.frame}, reaches ${peakPos.place} (${peakPos.x}, ${peakPos.y}, ${peakPos.z}) at f${peakPt.frame}, ${endVerb} ${endPosition.place} (${endPosition.x}, ${endPosition.y}, ${endPosition.z}) at f${lastVis.frame}`;
  } else {
    const dirLabel = dirParts.length > 0 ? ` (${dirParts.join(', ')})` : '';
    movementSummary = `moves ${roundCoord(totalMoved)} units${dirLabel}: from ${startPosition.place} (${startPosition.x}, ${startPosition.y}, ${startPosition.z}) at f${firstVis.frame} to ${endPosition.place} (${endPosition.x}, ${endPosition.y}, ${endPosition.z}) at f${lastVis.frame}`;
  }
  if (appearsMidScene) {
    movementSummary = `hidden at start, appears at f${firstVis.frame}; ` + movementSummary;
  }
  if (disappearsMidScene) {
    const hideEv = mapped.find((p, idx) => idx > 0 && !p.visible);
    if (hideEv) movementSummary += `; disappears at f${hideEv.frame}`;
  }

  const maxScale = entries.reduce((mx, e) => {
    const s = Math.max(e.kf.scaleX ?? 1, e.kf.scaleY ?? 1, e.kf.scaleZ ?? 1);
    return Math.max(mx, s);
  }, 1);
  const minScale = entries.reduce((mn, e) => {
    const s = Math.min(e.kf.scaleX ?? 1, e.kf.scaleY ?? 1, e.kf.scaleZ ?? 1);
    return Math.min(mn, s);
  }, 1);
  const scaleSummary =
    maxScale >= 1.75
      ? `large (up to ${roundCoord(maxScale)}x)`
      : minScale <= 0.45
      ? `small (down to ${roundCoord(minScale)}x)`
      : undefined;

  const firstColor = mapped.find((p) => Boolean(p.color))?.color;

  return {
    moves,
    appearsMidScene,
    disappearsMidScene,
    startPosition,
    endPosition: mapped.length > 1 ? endPosition : undefined,
    distanceMoved: roundCoord(totalMoved),
    movementSummary,
    pathWaypoints: simplified.length > 1 ? simplified : undefined,
    scaleSummary,
    color: firstColor,
    rawSeries: visiblePoints.map((p) => ({
      frame: p.frame,
      x: p.rawX,
      y: p.rawY,
      z: p.rawZ,
      visible: p.visible,
    })),
  };
}

export function buildMoviePlotDigest(movie: Movie): MoviePlotDigest {
  const castAliases = extractCastAliasesFromMovie(movie);
  const aliasByActor = new Map<string, string>(
    castAliases.map((entry) => [entry.actorName.toLowerCase(), entry.alias])
  );

  return {
    title: movie.title || 'Untitled Movie',
    sceneCount: movie.scenes.length,
    ...(castAliases.length > 0 ? { castAliases } : {}),
    scenes: movie.scenes.map((sc, sIdx) => {
      const isWorldMode = sc.coordMode === 'world';
      const effectiveCuts = buildEffectiveCameraCuts(sc);
      const { isGeBlack, settingDescription } = describeSceneSetting(sc.sceneName || '', sc.bkgdCno);

      const getBgViewAtFrame = (frame: number): LoadedBackgroundView | null => {
        if (!isWorldMode) return null;
        let activeIcam = effectiveCuts[0]?.icam ?? sc.icam ?? 0;
        for (const c of effectiveCuts) {
          if (c.frame <= frame) activeIcam = c.icam;
          else break;
        }
        return (
          getCachedBackgroundView(sc.bkgdCno, activeIcam) ||
          getCachedBackgroundView(sc.bkgdCno, sc.icam ?? 0)
        );
      };

      const stageAligned = !isWorldMode || Boolean(getBgViewAtFrame(0));
      const geBlackInfo = isGeBlack ? summarizeGeBlackBackdrops(effectiveCuts) : null;

      interface SceneEntityPosTracker {
        label: string;
        series: Array<{ frame: number; x: number; y: number; z: number }>;
      }
      const sceneTrackers: SceneEntityPosTracker[] = [];

      const actors = sc.actors.map((a) => {
        const timeline: Array<{ frame: number; action: string }> = [];
        const actionsSet: string[] = [];
        if (a.actionKeyframes && Object.keys(a.actionKeyframes).length > 0) {
          Object.entries(a.actionKeyframes)
            .sort(([fa], [fb]) => Number(fa) - Number(fb))
            .forEach(([fStr, v]) => {
              const nm = (v.actionName || '').trim();
              if (!nm) return;
              if (!actionsSet.includes(nm)) actionsSet.push(nm);
              timeline.push({ frame: Number(fStr), action: nm });
            });
        } else if (a.actionName) {
          actionsSet.push(a.actionName);
          timeline.push({ frame: 0, action: a.actionName });
        }

        const motion = summarizeEntityMotion({
          keyframes: a.keyframes,
          actionTimeline: timeline,
          isWorldMode,
          getBgViewAtFrame,
        });

        const resolvedAlias = aliasByActor.get((a.name || '').trim().toLowerCase());
        const displayName = resolvedAlias ? `${resolvedAlias} (${a.name})` : a.name;
        if (motion.rawSeries.length > 0) {
          sceneTrackers.push({ label: displayName, series: motion.rawSeries });
        }

        return {
          name: displayName,
          actions: actionsSet.length > 0 ? actionsSet : ['At Rest'],
          ...(motion.moves ? { moves: true } : {}),
          ...(motion.appearsMidScene ? { appearsMidScene: true } : {}),
          ...(motion.disappearsMidScene ? { disappearsMidScene: true } : {}),
          ...(motion.startPosition ? { startPosition: motion.startPosition } : {}),
          ...(motion.endPosition ? { endPosition: motion.endPosition } : {}),
          ...(motion.distanceMoved !== undefined ? { distanceMoved: motion.distanceMoved } : {}),
          movementSummary: motion.movementSummary,
          ...(motion.pathWaypoints ? { pathWaypoints: motion.pathWaypoints } : {}),
          ...(timeline.length > 1 ? { actionTimeline: timeline.slice(0, 14) } : {}),
        };
      });

      interface CustomPartNode {
        label: string;
        kind: 'shape' | 'glyph3d';
        startX: number;
        startY: number;
        startZ: number;
        dx: number;
        dy: number;
        dz: number;
        moves: boolean;
        color?: string;
        place: string;
        movementSummary: string;
      }
      const customPartNodes: CustomPartNode[] = [];

      const props = sc.props.map((p) => {
        const timeline: Array<{ frame: number; action: string }> = [];
        const actionsSet: string[] = [];
        if (p.actionKeyframes && Object.keys(p.actionKeyframes).length > 0) {
          Object.entries(p.actionKeyframes)
            .sort(([fa], [fb]) => Number(fa) - Number(fb))
            .forEach(([fStr, v]) => {
              const nm = (v.action || '').trim();
              if (!nm) return;
              if (!actionsSet.includes(nm)) actionsSet.push(nm);
              timeline.push({ frame: Number(fStr), action: nm });
            });
        } else if (p.action) {
          actionsSet.push(p.action);
          timeline.push({ frame: 0, action: p.action });
        }

        const motion = summarizeEntityMotion({
          keyframes: p.keyframes,
          actionTimeline: timeline,
          isWorldMode,
          getBgViewAtFrame,
        });
        if (motion.rawSeries.length > 0) {
          sceneTrackers.push({ label: p.name, series: motion.rawSeries });
        }
        const isPrimitiveShape = isPrimitiveShapePropName(p.name);
        if (isPrimitiveShape && motion.rawSeries.length > 0) {
          const s0 = motion.rawSeries[0];
          const s1 = motion.rawSeries[motion.rawSeries.length - 1];
          customPartNodes.push({
            label: p.name,
            kind: 'shape',
            startX: s0.x,
            startY: s0.y,
            startZ: s0.z,
            dx: s1.x - s0.x,
            dy: s1.y - s0.y,
            dz: s1.z - s0.z,
            moves: motion.moves,
            color: motion.color,
            place: motion.startPosition?.place || 'stage',
            movementSummary: motion.movementSummary,
          });
        }

        return {
          name: p.name,
          actions: actionsSet.length > 0 ? actionsSet : ['At Rest'],
          ...(motion.moves ? { moves: true } : {}),
          ...(motion.appearsMidScene ? { appearsMidScene: true } : {}),
          ...(motion.disappearsMidScene ? { disappearsMidScene: true } : {}),
          ...(motion.startPosition ? { startPosition: motion.startPosition } : {}),
          ...(motion.endPosition ? { endPosition: motion.endPosition } : {}),
          ...(motion.distanceMoved !== undefined ? { distanceMoved: motion.distanceMoved } : {}),
          movementSummary: motion.movementSummary,
          ...(motion.pathWaypoints ? { pathWaypoints: motion.pathWaypoints } : {}),
          ...(timeline.length > 1 ? { actionTimeline: timeline.slice(0, 12) } : {}),
          ...(motion.scaleSummary ? { scaleSummary: motion.scaleSummary } : {}),
          ...(motion.color ? { color: motion.color } : {}),
          ...(isPrimitiveShape ? { isPrimitiveShape: true } : {}),
        };
      });

      const allTdtEntities = (sc.tdtTexts || []).filter((t) => Boolean((t.text || '').trim()));
      const rawTdtTextCounts = new Map<string, number>();
      for (const t of allTdtEntities) {
        const k = t.text.trim().toLowerCase();
        rawTdtTextCounts.set(k, (rawTdtTextCounts.get(k) || 0) + 1);
      }

      const glyphFxGroups = new Map<
        string,
        { text: string; count: number; moves: boolean; actions: Set<string>; summary?: string }
      >();
      const realWordTdtEntities: typeof allTdtEntities = [];

      for (const t of allTdtEntities) {
        const cleanTxt = t.text.trim();
        const dupCount = rawTdtTextCounts.get(cleanTxt.toLowerCase()) || 1;
        if (isCustomPropOrFxTdt(t, dupCount)) {
          const timeline: Array<{ frame: number; action: string }> = [];
          const acts = new Set<string>();
          if (t.actionKeyframes && Object.keys(t.actionKeyframes).length > 0) {
            Object.entries(t.actionKeyframes)
              .sort(([fa], [fb]) => Number(fa) - Number(fb))
              .forEach(([fStr, v]) => {
                const nm = String(v.action || '').trim();
                if (!nm) return;
                acts.add(nm);
                timeline.push({ frame: Number(fStr), action: nm });
              });
          } else if (t.action) {
            acts.add(String(t.action));
            timeline.push({ frame: 0, action: String(t.action) });
          }
          const motion = summarizeEntityMotion({
            keyframes: t.keyframes,
            actionTimeline: timeline,
            isWorldMode,
            getBgViewAtFrame,
          });
          if (motion.rawSeries.length > 0) {
            const s0 = motion.rawSeries[0];
            const s1 = motion.rawSeries[motion.rawSeries.length - 1];
            customPartNodes.push({
              label: `3D glyph "${cleanTxt}"`,
              kind: 'glyph3d',
              startX: s0.x,
              startY: s0.y,
              startZ: s0.z,
              dx: s1.x - s0.x,
              dy: s1.y - s0.y,
              dz: s1.z - s0.z,
              moves: motion.moves,
              color: motion.color,
              place: motion.startPosition?.place || 'stage',
              movementSummary: motion.movementSummary,
            });
          }
          const grpKey = cleanTxt;
          const existing = glyphFxGroups.get(grpKey);
          if (existing) {
            existing.count += 1;
            existing.moves = existing.moves || motion.moves;
            acts.forEach((a) => existing.actions.add(a));
          } else {
            glyphFxGroups.set(grpKey, {
              text: cleanTxt,
              count: 1,
              moves: motion.moves,
              actions: acts,
              summary: motion.moves ? motion.movementSummary : undefined,
            });
          }
        } else {
          realWordTdtEntities.push(t);
        }
      }

      // Cluster co-located or co-moving primitive shapes & sculpted 3D text parts into cohesive custom prop assemblies
      const customPropAssemblies: string[] = [];
      if (customPartNodes.length >= 2) {
        const visited = new Array<boolean>(customPartNodes.length).fill(false);
        for (let i = 0; i < customPartNodes.length; i++) {
          if (visited[i]) continue;
          const queue = [i];
          visited[i] = true;
          const cluster: CustomPartNode[] = [];
          while (queue.length > 0) {
            const curIdx = queue.shift()!;
            const cur = customPartNodes[curIdx];
            cluster.push(cur);
            for (let j = 0; j < customPartNodes.length; j++) {
              if (visited[j]) continue;
              const oth = customPartNodes[j];
              const startDist = Math.hypot(
                cur.startX - oth.startX,
                cur.startY - oth.startY,
                cur.startZ - oth.startZ
              );
              const motionDiff = Math.hypot(cur.dx - oth.dx, cur.dy - oth.dy, cur.dz - oth.dz);
              const bothMoveTogether = cur.moves && oth.moves && motionDiff <= 2.0 && startDist <= 12.0;
              if (startDist <= 5.2 || bothMoveTogether) {
                visited[j] = true;
                queue.push(j);
              }
            }
          }
          if (cluster.length >= 2) {
            const partCounts = new Map<string, number>();
            const colorSet = new Set<string>();
            for (const c of cluster) {
              partCounts.set(c.label, (partCounts.get(c.label) || 0) + 1);
              if (c.color) colorSet.add(c.color);
            }
            const partDesc = Array.from(partCounts.entries())
              .map(([lbl, cnt]) => (cnt > 1 ? `${cnt}x ${lbl}` : lbl))
              .join(', ');
            const movingNode = cluster.find((c) => c.moves);
            const colorNote = colorSet.size > 0 ? ` (colors: ${Array.from(colorSet).slice(0, 4).join(', ')})` : '';
            const motionNote = movingNode ? `; ${movingNode.movementSummary}` : `; stationed at ${cluster[0].place}`;
            customPropAssemblies.push(
              `Custom prop assembly (${cluster.length} combined parts: ${partDesc})${colorNote}${motionNote} — treat as ONE in-universe object/scenery prop, NEVER describe as separate shapes or "shifting 3D text"`
            );
          }
        }
      }

      const words3D = realWordTdtEntities.map((t) => t.text);
      const visual3dEffects = Array.from(glyphFxGroups.values()).map((g) => {
        const countPrefix = g.count > 1 ? `${g.count}x ` : '';
        const motionNote = g.summary ? ` (${g.summary})` : '';
        return `${countPrefix}custom 3D sculpted prop/FX piece "${g.text}"${motionNote} — depicts an in-universe object, beam, trim, or decoration, NOT spoken/shifting text`;
      });

      const words3DDetails = realWordTdtEntities.map((t) => {
        const timeline: Array<{ frame: number; action: string }> = [];
        const actionsSet: string[] = [];
        if (t.actionKeyframes && Object.keys(t.actionKeyframes).length > 0) {
          Object.entries(t.actionKeyframes)
            .sort(([fa], [fb]) => Number(fa) - Number(fb))
            .forEach(([fStr, v]) => {
              const nm = String(v.action || '').trim();
              if (!nm) return;
              if (!actionsSet.includes(nm)) actionsSet.push(nm);
              timeline.push({ frame: Number(fStr), action: nm });
            });
        } else if (t.action) {
          actionsSet.push(String(t.action));
          timeline.push({ frame: 0, action: String(t.action) });
        }
        const motion = summarizeEntityMotion({
          keyframes: t.keyframes,
          actionTimeline: timeline,
          isWorldMode,
          getBgViewAtFrame,
        });
        return {
          text: t.text,
          actions: actionsSet.length > 0 ? actionsSet : ['At Rest'],
          ...(motion.moves ? { moves: true } : {}),
          ...(motion.appearsMidScene ? { appearsMidScene: true } : {}),
          ...(motion.disappearsMidScene ? { disappearsMidScene: true } : {}),
          ...(motion.startPosition ? { startPosition: motion.startPosition } : {}),
          ...(motion.endPosition ? { endPosition: motion.endPosition } : {}),
          ...(motion.distanceMoved !== undefined ? { distanceMoved: motion.distanceMoved } : {}),
          movementSummary: motion.movementSummary,
          ...(motion.pathWaypoints ? { pathWaypoints: motion.pathWaypoints } : {}),
          ...(timeline.length > 1 ? { actionTimeline: timeline.slice(0, 10) } : {}),
        };
      });

      // Compute high-signal spatial proximity & approach relationships
      const spatialInteractions: string[] = [];
      const interpPosAtFrame = (
        series: Array<{ frame: number; x: number; y: number; z: number }>,
        f: number
      ) => {
        if (f <= series[0].frame) return series[0];
        if (f >= series[series.length - 1].frame) return series[series.length - 1];
        for (let i = 0; i < series.length - 1; i++) {
          if (f >= series[i].frame && f <= series[i + 1].frame) {
            const span = Math.max(1, series[i + 1].frame - series[i].frame);
            const t = (f - series[i].frame) / span;
            return {
              x: series[i].x + (series[i + 1].x - series[i].x) * t,
              y: series[i].y + (series[i + 1].y - series[i].y) * t,
              z: series[i].z + (series[i + 1].z - series[i].z) * t,
            };
          }
        }
        return series[series.length - 1];
      };

      const maxPairEntities = Math.min(sceneTrackers.length, 14);
      for (let i = 0; i < maxPairEntities && spatialInteractions.length < 10; i++) {
        for (let j = i + 1; j < maxPairEntities && spatialInteractions.length < 10; j++) {
          const aTr = sceneTrackers[i];
          const bTr = sceneTrackers[j];
          const a0 = aTr.series[0];
          const b0 = bTr.series[0];
          const a1 = aTr.series[aTr.series.length - 1];
          const b1 = bTr.series[bTr.series.length - 1];
          const startDist = Math.hypot(a0.x - b0.x, a0.y - b0.y, a0.z - b0.z);
          const endDist = Math.hypot(a1.x - b1.x, a1.y - b1.y, a1.z - b1.z);

          let minDist = Math.min(startDist, endDist);
          let minFrame = startDist <= endDist ? a0.frame : a1.frame;
          const overlapStart = Math.max(a0.frame, b0.frame);
          const overlapEnd = Math.min(a1.frame, b1.frame);
          if (overlapEnd > overlapStart) {
            const step = Math.max(1, Math.floor((overlapEnd - overlapStart) / 6));
            for (let f = overlapStart; f <= overlapEnd; f += step) {
              const pa = interpPosAtFrame(aTr.series, f);
              const pb = interpPosAtFrame(bTr.series, f);
              const d = Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
              if (d < minDist) {
                minDist = d;
                minFrame = f;
              }
            }
          }

          if (startDist <= 3.2 && endDist <= 3.2) {
            spatialInteractions.push(`${aTr.label} stays right next to ${bTr.label} (~${roundCoord(endDist)} units apart)`);
          } else if (startDist > 5.5 && endDist <= 3.6) {
            spatialInteractions.push(`${aTr.label} & ${bTr.label} converge/meet (from ${roundCoord(startDist)} to ${roundCoord(endDist)} units apart)`);
          } else if (startDist <= 3.6 && endDist > 5.5) {
            spatialInteractions.push(`${aTr.label} & ${bTr.label} move apart (from ${roundCoord(startDist)} to ${roundCoord(endDist)} units apart)`);
          } else if (minDist <= 3.2 && minFrame > overlapStart && minFrame < overlapEnd) {
            spatialInteractions.push(`${aTr.label} passes near ${bTr.label} around frame ${minFrame} (dist ${roundCoord(minDist)})`);
          } else if (startDist <= 4.5) {
            spatialInteractions.push(`${aTr.label} starts near ${bTr.label} (dist ${roundCoord(startDist)})`);
          }
        }
      }

      const onscreen2dText = (sc.textBoxes || [])
        .map((tb) => ({
          text: normalize2dTextPreserveLines(tb.text || ''),
          isScrollingCredits: Boolean(tb.isScrolling),
          startFrame: tb.startFrame,
          endFrame: tb.endFrame,
        }))
        .filter((tb) => tb.text.length > 0);
      const captionsAndCredits = onscreen2dText.map((tb) => tb.text);
      const soundsAndMusic = formatSceneAudiosForPlot(sc.audios || []);

      return {
        sceneNumber: sIdx + 1,
        sceneName: sc.sceneName || `Scene ${sIdx + 1}`,
        settingDescription,
        ...(geBlackInfo
          ? {
              activeBackdrops: geBlackInfo.activeBackdrops,
              backdropSummary: geBlackInfo.backdropSummary,
            }
          : {}),
        durationSeconds: Number((Math.max(1, sc.totalFrames) / 6).toFixed(1)),
        transition: sc.transition,
        coordSystem: stageAligned
          ? 'camera-relative stage (x: -left/+right, y: height above floor, z: -background/+foreground)'
          : '3DMM world coordinates',
        cameraCutsCount: effectiveCuts.length,
        cameraCuts: effectiveCuts.slice(0, 24).map((c) => ({
          frame: c.frame,
          viewIndex: c.icam,
          ...(isGeBlack && GE_BLACK_VIEW_INFO[c.icam]
            ? { environment: GE_BLACK_VIEW_INFO[c.icam].label }
            : {}),
        })),
        actors,
        props,
        ...(customPropAssemblies.length > 0 ? { customPropAssemblies } : {}),
        words3D,
        ...(visual3dEffects.length > 0 ? { visual3dEffects } : {}),
        ...(words3DDetails.length > 0 ? { words3DDetails } : {}),
        ...(spatialInteractions.length > 0 ? { spatialInteractions } : {}),
        captionsAndCredits,
        ...(onscreen2dText.length > 0 ? { onscreen2dText } : {}),
        soundsAndMusic,
      };
    }),
  };
}

export async function generatePlotForMovie(movie: Movie): Promise<string> {
  if (!movie.scenes || movie.scenes.length === 0) {
    throw new Error('Add at least one scene before generating a plot.');
  }
  // Ensure all referenced camera view bases are warm for imported world-space .3MM scenes so stage positions resolve accurately at every cut
  if (typeof window !== 'undefined') {
    const viewKeys = new Map<string, { bkgdCno: number; icam: number }>();
    for (const sc of movie.scenes) {
      if (sc.coordMode === 'world') {
        const cuts = buildEffectiveCameraCuts(sc);
        let perSceneCount = 0;
        for (const c of cuts) {
          const k = `${sc.bkgdCno}:${c.icam}`;
          if (!viewKeys.has(k) && !getCachedBackgroundView(sc.bkgdCno, c.icam)) {
            viewKeys.set(k, { bkgdCno: sc.bkgdCno, icam: c.icam });
            perSceneCount++;
            if (perSceneCount >= 12) break;
          }
        }
      }
    }
    if (viewKeys.size > 0) {
      await Promise.race([
        Promise.allSettled(
          Array.from(viewKeys.values()).map((v) => loadBackgroundView(v.bkgdCno, v.icam))
        ),
        new Promise((r) => setTimeout(r, 3000)),
      ]);
    }
  }
  const movieDigest = buildMoviePlotDigest(movie);

  let serverStatus = 0;
  let serverErrorMessage = '';
  try {
    const res = await fetch('/api/ai/add-plot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ movieDigest }),
    });
    serverStatus = res.status;
    const contentType = res.headers.get('content-type') || '';
    const isJson = /application\/json/i.test(contentType);
    const payload = isJson
      ? ((await res.json().catch(() => ({}))) as { plot?: string; error?: string })
      : {};
    if (res.ok && payload.plot && payload.plot.trim()) {
      return payload.plot.trim();
    }
    const isStaticEndpointMissing =
      res.status === 404 || res.status === 405 || res.status === 501 || !isJson;
    if (!isStaticEndpointMissing && payload.error) {
      serverErrorMessage = payload.error;
    } else if (!isStaticEndpointMissing && res.ok === false) {
      serverErrorMessage = `AI Plot server request failed (${res.status}).`;
    }
  } catch (err) {
    if (serverStatus && serverStatus !== 404 && serverStatus !== 405) {
      throw err;
    }
  }

  if (serverErrorMessage) {
    throw new Error(serverErrorMessage);
  }

  // Static fallback if deployed without Express server
  const apiKey = (import.meta.env.VITE_GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('AI Plot endpoint unavailable and no GEMINI_API_KEY is configured.');
  }
  const userMessage = JSON.stringify({
    instruction:
      'Write a clear, cohesive plot summary for this exact 3D Movie Maker movie so the viewer watching it understands what happens from start to finish.',
    movie: movieDigest,
  });
  let lastErr: unknown;
  for (const entry of MODEL_FALLBACK_CHAIN) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        entry.model
      )}:generateContent`;
      const generationConfig: Record<string, unknown> = {
        responseMimeType: 'application/json',
        responseSchema: PLOT_RESPONSE_SCHEMA,
        maxOutputTokens: 2048,
      };
      if (entry.thinkingLevel) {
        generationConfig.thinkingConfig = { thinkingLevel: entry.thinkingLevel };
      }
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: PLOT_GENERATOR_SYSTEM_INSTRUCTION }] },
          contents: [{ role: 'user', parts: [{ text: userMessage }] }],
          generationConfig,
        }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        error?: { message?: string };
      };
      if (!resp.ok) {
        throw new Error(payload?.error?.message || `Gemini API HTTP ${resp.status}`);
      }
      const text = (payload.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('')
        .trim();
      const parsed = JSON.parse(text) as { plot?: string };
      const cleanPlot = (parsed?.plot || '').trim();
      if (cleanPlot) return cleanPlot;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to generate plot.');
}

const VOICE_LIKE_CUE_NAME_RE =
  /\b(voice|voices|vocal|speech|spoken|talk|talking|dialogue|dialog|narrat\w*|say|says|whisper|monologue|singing|singer|karaoke|lyric)\b/i;

function onlineAssetsToCatalogItems(items: OnlineAudioApiItem[], cnoBase = 990000): CatalogSoundItem[] {
  const out: CatalogSoundItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || !it.dataUrl || !it.name) continue;
    // Strictly exclude any voice/speech items—only music (MIDI) & non-voice SFX
    if (it.category !== 'music' && it.category !== 'sfx') continue;
    if (VOICE_LIKE_CUE_NAME_RE.test(it.name)) continue;
    out.push({
      cno: cnoBase + i,
      msndCno: -1,
      name: it.name,
      category: it.category,
      isMidi: Boolean(it.isMidi && it.category === 'music'),
      onlineDataUrl: it.dataUrl,
      onlineUrl: it.sourceUrl,
      sourceLabel: it.isMidi ? `Web Surfed MIDI (${it.sourceName})` : `Web Surfed SFX (${it.sourceName})`,
    });
  }
  return out;
}

export interface UserAiAudioInput {
  id?: string;
  name: string;
  category: 'sfx' | 'speech' | 'music';
  audioData: string;
  midiData?: string;
  isMidi?: boolean;
}

type AiSoundItem = CatalogSoundItem & {
  userProvided?: boolean;
  userAudioData?: string;
  userMidiData?: string;
};

export async function generateAiMovie(options: {
  prompt: string;
  catalog: ThreeDmmCatalog;
  soundCatalog: CatalogSoundItem[];
  directorName?: string;
  userAudioAssets?: UserAiAudioInput[];
}): Promise<Movie> {
  const { prompt, catalog, soundCatalog, directorName, userAudioAssets } = options;
  if (catalog.scenes.length === 0 || catalog.actors.length === 0) {
    throw new Error('3D Movie Maker catalog is still loading. Please wait a moment and try again.');
  }

  const noMidis = extractNoMidiPreference(prompt);

  // Convert explicitly user-sent MIDIs, sounds & voices into prioritized AI sound items (never auto-leaked from prior movies)
  const userSoundItems: AiSoundItem[] = (userAudioAssets || [])
    .filter((u) => Boolean(u && u.name && (u.audioData || u.midiData)))
    .filter((u) => !noMidis || !(u.isMidi || u.midiData))
    .map((u, idx) => {
      const isMidi = Boolean(u.isMidi || u.midiData);
      const cat: 'sfx' | 'speech' | 'music' = isMidi ? 'music' : u.category;
      return {
        cno: 880000 + idx,
        msndCno: -1,
        name: u.name.trim(),
        category: cat,
        isMidi,
        sourceLabel: isMidi
          ? 'User Sent MIDI (REQUIRED)'
          : cat === 'speech'
          ? 'User Sent Voice (REQUIRED)'
          : cat === 'music'
          ? 'User Sent Music (REQUIRED)'
          : 'User Sent SFX (REQUIRED)',
        userProvided: true,
        userAudioData: u.audioData || undefined,
        userMidiData: u.midiData || undefined,
      };
    });

  const userMusicItems = userSoundItems.filter((u) => u.category === 'music');

  // Built-in SOUND.3TH sounds + user-explicitly-sent items (filter out MIDIs when noMidis, and hide stock music when user sent custom music)
  const basePickedSounds: AiSoundItem[] = pickCuratedSounds(prompt, soundCatalog).filter((s) => {
    if (noMidis && (s.isMidi || /\.midi?$/i.test(s.name))) return false;
    if (userMusicItems.length > 0 && s.category === 'music') return false;
    return true;
  });
  const pickedSounds: AiSoundItem[] = [...userSoundItems, ...basePickedSounds];

  const specialPropActions: Record<string, string[]> = {};
  for (const p of catalog.props) {
    if (/rocket/i.test(p.name)) specialPropActions[p.name] = ['Fly'];
    else if (/coffin|safe|chest/i.test(p.name)) specialPropActions[p.name] = ['Open and Close'];
    else if (/explosio/i.test(p.name)) specialPropActions[p.name] = ['Bang!', 'Grow Fast'];
  }

  const catalogSummary: CatalogSummaryPayload = {
    scenes: catalog.scenes.map((s) => ({ name: s.name, viewCount: Math.max(1, s.views.length) })),
    actors: catalog.actors.map((a) => a.name),
    commonActorActions: COMMON_ACTOR_ACTIONS,
    props: catalog.props.map((p) => p.name),
    commonPropActions: COMMON_PROP_ACTIONS,
    specialPropActions,
    tdtFonts: TDF_FONT_OPTIONS.map((f) => f.name),
    tdtShapes: TDT_SHAPE_OPTIONS.map((s) => s.name),
    tdtActions: [...TDT_ACTIONS],
    fonts2d: FONT_2D_LIST,
    transitions: ['cut', 'dissolve', 'fadeToBlack', 'fadeToWhite'],
    sounds: pickedSounds.map((s) => {
      const label = getSoundSourceLabel(s);
      return {
        name: s.name,
        category: s.category,
        ...(label ? { sourceLabel: label } : {}),
        ...(s.isMidi ? { isMidi: true } : {}),
        ...(s.userProvided ? { userProvided: true } : {}),
      };
    }),
  };

  const { moviePlan: plan, onlineAudioAssets } = await requestAiMoviePlan(
    prompt,
    catalogSummary,
    directorName
  );
  const onlineSoundItems: AiSoundItem[] = onlineAssetsToCatalogItems(onlineAudioAssets, 990000).filter(
    (s) => !(noMidis && (s.isMidi || s.category === 'music')) && !(userMusicItems.length > 0 && s.category === 'music')
  );
  const effectiveSoundCatalog: AiSoundItem[] = [
    ...userSoundItems,
    ...onlineSoundItems,
    ...soundCatalog.filter((s) => !(noMidis && (s.isMidi || /\.midi?$/i.test(s.name)))),
  ];
  for (const s of onlineSoundItems) {
    pickedSounds.splice(userSoundItems.length, 0, s);
  }

  const rawScenes = plan.scenes || [];
  upgradeLazyCubeProps(rawScenes, catalog.props);
  diversifyAiMovieBlocking(rawScenes, prompt);
  refineTrained3dmmChoreography(rawScenes, prompt, catalog.scenes, effectiveSoundCatalog);

  // Intercept any ttsVoices lines that already match authentic built-in SOUND.3TH SVTH speech clips,
  // and strip lazy meta-narration lines (like "The credits begin to roll") that aren't real dialogue
  const fakeCreditsNarrationRe =
    /\bcredits?\s+(?:begin\s+to\s+roll|start\s+rolling|are\s+rolling|now\s+rolling|will\s+now\s+roll)\b|^(?:now\s+)?(?:cue|roll|here\s+(?:come|are))\s+(?:the\s+)?(?:end\s+)?credits?\b/i;

  for (const sp of rawScenes) {
    if (!Array.isArray(sp.ttsVoices) || sp.ttsVoices.length === 0) continue;
    const keptTts: NonNullable<typeof sp.ttsVoices> = [];
    const audioList = (sp.audioCues = sp.audioCues || []);
    for (const vp of sp.ttsVoices) {
      const spoken = (vp.text || '').trim();
      if (!spoken || fakeCreditsNarrationRe.test(spoken)) {
        continue;
      }
      const existingMatch = findMatchingExistingVoice(spoken, soundCatalog);
      if (existingMatch) {
        const f = Math.round(clamp(vp.frame ?? 0, 0, Math.max(12, sp.durationFrames || 54)));
        if (!audioList.some((ac) => ac.frame === f && ac.soundName.toLowerCase() === existingMatch.name.toLowerCase())) {
          audioList.push({ frame: f, soundName: existingMatch.name, loop: false });
        }
      } else {
        keptTts.push(vp);
      }
    }
    sp.ttsVoices = keptTts;
  }

  // Upgrade any non-scrolling credit boxes to real scrolling credits, and guarantee real scrolling credits if requested
  const creditsRequested = extractCreditsRequested(prompt);
  let hasAnyScrollingCredits = false;
  for (let sIdx = 0; sIdx < rawScenes.length; sIdx++) {
    const sp = rawScenes[sIdx];
    const dur = Math.round(clamp(sp.durationFrames || 54, 12, 360));
    for (const tb of sp.textBoxes || []) {
      const isCreditLike =
        tb.isScrolling ||
        (tb.placement || '').toLowerCase() === 'credits' ||
        (sIdx === rawScenes.length - 1 &&
          /\b(?:directed\s+by|starring|end\s+credits|credits|cast:|music\s+by)\b/i.test(tb.text || ''));
      if (isCreditLike) {
        tb.isScrolling = true;
        tb.placement = 'credits';
        tb.startFrame = 0;
        tb.endFrame = Math.max(tb.endFrame || dur, dur);
        hasAnyScrollingCredits = true;
      }
    }
  }

  if (creditsRequested && !hasAnyScrollingCredits && rawScenes.length > 0) {
    const castSeen = new Set<string>();
    const castLines: string[] = [];
    for (const sc of rawScenes) {
      for (const act of sc.actors || []) {
        const role = (act.customName || '').trim();
        const base = (act.name || '').trim();
        const label = role && role.toLowerCase() !== base.toLowerCase() ? `${role} (${base})` : base;
        if (label && !castSeen.has(label.toLowerCase())) {
          castSeen.add(label.toLowerCase());
          castLines.push(label);
        }
      }
    }
    const cleanDir = (directorName || '').trim();
    const musicLabels = userMusicItems.map((m) => m.name).filter(Boolean);
    const creditsBody = [
      (plan.title || '3D Movie Maker Film').trim().toUpperCase(),
      '',
      ...(cleanDir ? [`Directed by ${cleanDir}`, ''] : []),
      ...(castLines.length > 0 ? ['STARRING CAST', ...castLines.slice(0, 14), ''] : []),
      ...(musicLabels.length > 0 ? ['MUSIC', ...musicLabels.slice(0, 6), ''] : []),
      'Made with 3D Movie Maker',
      'THE END',
    ].join('\n');

    const lastScene = rawScenes[rawScenes.length - 1];
    const lastIsBlackOutro =
      /ge-?black/i.test(lastScene.sceneName || '') &&
      (lastScene.actors || []).length === 0 &&
      (lastScene.textBoxes || []).every((tb) => !tb.isScrolling);

    if (lastIsBlackOutro) {
      const dur = Math.max(48, Math.round(lastScene.durationFrames || 48));
      lastScene.durationFrames = dur;
      lastScene.cameraCuts = [{ frame: 0, viewIndex: 0 }];
      lastScene.transition = 'fadeToBlack';
      (lastScene.textBoxes = lastScene.textBoxes || []).push({
        text: creditsBody,
        fontName: 'Impact',
        fontSize: 16,
        bold: true,
        italic: false,
        startFrame: 0,
        endFrame: dur,
        placement: 'credits',
        isScrolling: true,
        colorHex: '#fef08a',
        bgColorHex: 'transparent',
      });
    } else {
      const blackBg = catalog.scenes.find((s) => /ge-?black/i.test(s.name))?.name || 'GE-Black';
      rawScenes.push({
        sceneName: blackBg,
        durationFrames: 48,
        transition: 'fadeToBlack',
        cameraCuts: [{ frame: 0, viewIndex: 0 }],
        actors: [],
        props: [],
        textBoxes: [
          {
            text: creditsBody,
            fontName: 'Impact',
            fontSize: 16,
            bold: true,
            italic: false,
            startFrame: 0,
            endFrame: 48,
            placement: 'credits',
            isScrolling: true,
            colorHex: '#fef08a',
            bgColorHex: 'transparent',
          },
        ],
        audioCues: [],
      });
    }
  }

  const stripSuffix = (s: string) =>
    s
      .replace(/\s*\((?:clear wav|3dmm|user sent[^)]*|midi)\)\s*$/i, '')
      .trim()
      .toLowerCase();

  const resolveSoundInList = (cueName: string, list: AiSoundItem[]): AiSoundItem | undefined => {
    const clean = (cueName || '').trim().toLowerCase();
    if (!clean) return undefined;
    const stripped = stripSuffix(clean);
    return (
      list.find((s) => s.name.toLowerCase() === clean) ||
      list.find((s) => stripSuffix(s.name) === stripped && stripped.length > 0) ||
      list.find((s) => s.name.toLowerCase().includes(clean) || clean.includes(s.name.toLowerCase()))
    );
  };

  // Strip ALL MIDIs unconditionally when the user asked for no MIDIs
  if (noMidis) {
    for (const sp of rawScenes) {
      if (!Array.isArray(sp.audioCues)) continue;
      sp.audioCues = sp.audioCues.filter((ac) => {
        const clean = (ac.soundName || '').trim().toLowerCase();
        if (!clean) return false;
        if (/\.midi?$/i.test(clean) || /\bmidi\b/i.test(clean)) return false;
        const userHit = resolveSoundInList(clean, userSoundItems);
        if (userHit) return !userHit.isMidi;
        const origCatalogHit = resolveSoundInList(clean, soundCatalog);
        if (origCatalogHit && origCatalogHit.isMidi) return false;
        const hit = resolveSoundInList(clean, effectiveSoundCatalog);
        if (hit && hit.isMidi) return false;
        return true;
      });
    }
  }

  const onlineMidiPool = noMidis ? [] : onlineSoundItems.filter((s) => s.category === 'music');
  const onlineSfxPool = onlineSoundItems.filter((s) => s.category === 'sfx');
  const stockMidiPool = noMidis
    ? []
    : pickedSounds.filter((s) => !s.userProvided && s.category === 'music' && !s.onlineDataUrl);
  const midiPool = [...onlineMidiPool, ...stockMidiPool];

  let onlineMidiUsed = 0;
  let onlineSfxUsed = 0;

  if (userMusicItems.length > 0 && rawScenes.length > 0) {
    // User provided their own music: use ONLY user music across all scenes, never overwrite with stock/web MIDIs
    const placedUserMusicCnos = new Set<number>();
    for (let sIdx = 0; sIdx < rawScenes.length; sIdx++) {
      const sp = rawScenes[sIdx];
      const audioList = (sp.audioCues = sp.audioCues || []);
      const kept: typeof audioList = [];
      let sceneUserMusicCount = 0;

      for (const ac of audioList) {
        const userMusicMatch = resolveSoundInList(ac.soundName, userMusicItems);
        if (userMusicMatch) {
          kept.push({
            frame: ac.frame ?? 0,
            soundName: userMusicMatch.name,
            loop: ac.loop ?? true,
          });
          placedUserMusicCnos.add(userMusicMatch.cno);
          sceneUserMusicCount++;
          continue;
        }
        const matchedAny = resolveSoundInList(ac.soundName, effectiveSoundCatalog) ||
          resolveSoundInList(ac.soundName, soundCatalog);
        if (matchedAny && matchedAny.category === 'music' && !matchedAny.userProvided) {
          // Drop non-user stock/online music when user provided custom music
          continue;
        }
        if (matchedAny?.onlineDataUrl && matchedAny.category === 'sfx') {
          onlineSfxUsed++;
        }
        kept.push(ac);
      }

      if (sceneUserMusicCount === 0) {
        const assigned = userMusicItems[sIdx % userMusicItems.length];
        kept.unshift({ frame: 0, soundName: assigned.name, loop: true });
        placedUserMusicCnos.add(assigned.cno);
      }
      sp.audioCues = kept;
    }

    // If the user sent more music tracks than scenes, distribute remaining user music tracks cleanly
    let extraIdx = 0;
    for (const um of userMusicItems) {
      if (placedUserMusicCnos.has(um.cno)) continue;
      const sp = rawScenes[extraIdx % rawScenes.length];
      extraIdx++;
      const dur = Math.max(12, sp.durationFrames || 54);
      const midFrame = Math.min(dur - 2, Math.max(4, Math.floor(dur / 2)));
      (sp.audioCues = sp.audioCues || []).push({ frame: midFrame, soundName: um.name, loop: true });
      placedUserMusicCnos.add(um.cno);
    }
  } else if (!noMidis) {
    // Ensure every scene has MIDI music (preferring freshly web-surfed MIDIs first, then SOUND.3TH MIDIs) without repeating consecutively
    let lastSceneMidiName = '';
    for (let sIdx = 0; sIdx < rawScenes.length; sIdx++) {
      const sp = rawScenes[sIdx];
      const audioList = (sp.audioCues = sp.audioCues || []);
      const midiCues = audioList.filter((ac) => {
        const hit = resolveSoundInList(ac.soundName, effectiveSoundCatalog);
        return hit?.category === 'music';
      });
      for (const ac of audioList) {
        const hit = resolveSoundInList(ac.soundName, effectiveSoundCatalog);
        if (hit?.onlineDataUrl) {
          if (hit.category === 'music') onlineMidiUsed++;
          else if (hit.category === 'sfx') onlineSfxUsed++;
        }
      }

      if (midiCues.length === 0 && midiPool.length > 0) {
        const chosenMidi = midiPool[sIdx % midiPool.length];
        if (chosenMidi) {
          audioList.push({ frame: 0, soundName: chosenMidi.name, loop: true });
          lastSceneMidiName = chosenMidi.name.toLowerCase();
          if (chosenMidi.onlineDataUrl) onlineMidiUsed++;
        }
      } else if (midiCues.length > 0) {
        const firstMidi = midiCues[0].soundName.trim().toLowerCase();
        if (firstMidi === lastSceneMidiName && midiPool.length > 1 && sIdx > 0) {
          const alt =
            midiPool.find((m) => m.name.toLowerCase() !== firstMidi) || midiPool[0];
          if (alt) {
            midiCues[0].soundName = alt.name;
            lastSceneMidiName = alt.name.toLowerCase();
            if (alt.onlineDataUrl) onlineMidiUsed++;
          }
        } else {
          lastSceneMidiName = firstMidi;
        }
      }
    }

    // Spread freshly web-surfed MIDIs across scenes if Gemini left any surfed tracks unused
    if (onlineMidiUsed === 0 && onlineMidiPool.length > 0 && rawScenes.length > 0) {
      let onlineIdx = 0;
      for (let sIdx = 0; sIdx < rawScenes.length && onlineIdx < onlineMidiPool.length; sIdx++) {
        const sp = rawScenes[sIdx];
        const audioList = (sp.audioCues = sp.audioCues || []);
        const existingMidiIdx = audioList.findIndex((ac) => {
          const hit = resolveSoundInList(ac.soundName, effectiveSoundCatalog);
          return hit?.category === 'music';
        });
        const onlineMidi = onlineMidiPool[onlineIdx++];
        if (existingMidiIdx >= 0) {
          audioList[existingMidiIdx].soundName = onlineMidi.name;
        } else {
          audioList.push({ frame: 0, soundName: onlineMidi.name, loop: true });
        }
      }
    }
  } else {
    for (const sp of rawScenes) {
      for (const ac of sp.audioCues || []) {
        const hit = resolveSoundInList(ac.soundName, effectiveSoundCatalog);
        if (hit?.onlineDataUrl && hit.category === 'sfx') {
          onlineSfxUsed++;
        }
      }
    }
  }

  if (onlineSfxUsed === 0 && onlineSfxPool.length > 0 && rawScenes.length > 0) {
    const startIdx = rawScenes.length > 2 ? 1 : 0;
    for (let i = 0; i < Math.min(onlineSfxPool.length, rawScenes.length - startIdx); i++) {
      const sp = rawScenes[startIdx + i];
      const audioList = (sp.audioCues = sp.audioCues || []);
      const dur = Math.max(18, sp.durationFrames || 48);
      const beatFrame = Math.min(dur - 2, Math.max(4, Math.round(dur * 0.4)));
      audioList.push({ frame: beatFrame, soundName: onlineSfxPool[i].name, loop: false });
    }
  }

  // Guarantee EVERY remaining user-sent SFX & voice is actually used inside the movie scenes
  if (userSoundItems.length > 0 && rawScenes.length > 0) {
    const usedUserCnos = new Set<number>();
    for (const sp of rawScenes) {
      for (const ac of sp.audioCues || []) {
        const hit = resolveSoundInList(ac.soundName, userSoundItems);
        if (hit) usedUserCnos.add(hit.cno);
      }
    }

    let userSfxSceneCursor = 0;
    let userSpeechSceneCursor = 0;

    for (const uItem of userSoundItems) {
      if (uItem.category === 'music' || usedUserCnos.has(uItem.cno)) continue;

      if (uItem.category === 'speech') {
        const sIdx = userSpeechSceneCursor % rawScenes.length;
        userSpeechSceneCursor++;
        const sp = rawScenes[sIdx];
        const audioList = (sp.audioCues = sp.audioCues || []);
        const dur = Math.max(12, sp.durationFrames || 54);
        const f = Math.min(dur - 2, 4 + Math.floor(userSpeechSceneCursor / rawScenes.length) * 12);
        audioList.push({ frame: f, soundName: uItem.name, loop: false });
        usedUserCnos.add(uItem.cno);
      } else {
        const sIdx = userSfxSceneCursor % rawScenes.length;
        userSfxSceneCursor++;
        const sp = rawScenes[sIdx];
        const audioList = (sp.audioCues = sp.audioCues || []);
        const dur = Math.max(12, sp.durationFrames || 54);
        const beatFrame = Math.min(
          dur - 2,
          Math.max(2, Math.round(dur * 0.32) + Math.floor(userSfxSceneCursor / rawScenes.length) * 8)
        );
        audioList.push({ frame: beatFrame, soundName: uItem.name, loop: false });
        usedUserCnos.add(uItem.cno);
      }
    }
  }

  // Parallel pre-hydration of TDT swatches, unique TMPLS.3CN templates, and all matched sounds (Online, SNDS, .3MM custom)
  const matchedActorsMap = new Map<string, CatalogActorItem>();
  const matchedPropsMap = new Map<string, CatalogPropItem>();
  const neededTmpls = new Set<number>();
  const matchedSoundsByName = new Map<string, AiSoundItem>();
  const neededSoundItems = new Map<number, AiSoundItem>();

  for (const sp of rawScenes) {
    for (const ap of sp.actors || []) {
      const catActor = findActorMatch(ap.name, catalog.actors);
      matchedActorsMap.set(ap.name, catActor);
      neededTmpls.add(catActor.tmplCno);
    }
    for (const pp of sp.props || []) {
      const catProp = findPropMatch(pp.name, catalog.props);
      matchedPropsMap.set(pp.name, catProp);
      neededTmpls.add(catProp.tmplCno);
    }
    for (const ac of sp.audioCues || []) {
      const cleanName = (ac.soundName || '').trim().toLowerCase();
      if (!cleanName || matchedSoundsByName.has(cleanName)) continue;
      const match =
        resolveSoundInList(cleanName, userSoundItems) ||
        resolveSoundInList(cleanName, pickedSounds) ||
        resolveSoundInList(cleanName, effectiveSoundCatalog);
      if (match && !(noMidis && match.isMidi)) {
        matchedSoundsByName.set(cleanName, match);
        neededSoundItems.set(match.cno, match);
      }
    }
  }

  const templateCache = new Map<number, ParsedTemplate>();
  const soundCache = new Map<
    number,
    { audioData: string; midiData?: string; isMidi: boolean; isCustomAudio?: boolean }
  >();

  const allowBonziExplicit = /\bbonzi\b/i.test(prompt || '');
  const speakerVoiceMap = new Map<string, { voice: string; pitch: number; speed: number }>();
  let bonziSpeakersCount = 0;
  let poolCursor = 0;
  const pickNextDiversePreset = (speakerKey: string) => {
    const preferFemale = FEMALE_HINT_RE.test(speakerKey);
    const candidates = preferFemale
      ? DIVERSE_SAPI4_VOICES.filter((v) => v.isFemale)
      : DIVERSE_SAPI4_VOICES;
    const chosen = candidates[poolCursor % candidates.length];
    poolCursor++;
    return { voice: chosen.voice, pitch: chosen.pitch, speed: chosen.speed };
  };

  const resolvedTtsByLine = new Map<
    string,
    { voice: string; pitch?: number; speed?: number }
  >();
  const ttsTasks: Array<{
    key: string;
    text: string;
    voice: string;
    pitch?: number;
    speed?: number;
  }> = [];
  const seenTtsKeys = new Set<string>();
  for (let sIdx = 0; sIdx < rawScenes.length; sIdx++) {
    const sp = rawScenes[sIdx];
    for (let vIdx = 0; vIdx < (sp.ttsVoices || []).length; vIdx++) {
      const vp = sp.ttsVoices![vIdx];
      const text = (vp.text || '').trim().slice(0, 220);
      if (!text) continue;

      const speakerKey = (vp.speaker || `speaker_${sIdx}_${vIdx}`).trim().toLowerCase();
      let chosenVoice = (vp.voice || '').trim();
      let chosenPitch = vp.pitch;
      let chosenSpeed = vp.speed;

      const cachedSpeaker = speakerVoiceMap.get(speakerKey);
      if (cachedSpeaker) {
        chosenVoice = cachedSpeaker.voice;
        if (chosenPitch === undefined) chosenPitch = cachedSpeaker.pitch;
        if (chosenSpeed === undefined) chosenSpeed = cachedSpeaker.speed;
      } else {
        if (!chosenVoice) {
          const picked = pickNextDiversePreset(speakerKey);
          chosenVoice = picked.voice;
          chosenPitch = chosenPitch ?? picked.pitch;
          chosenSpeed = chosenSpeed ?? picked.speed;
        } else if (isBonziVoiceName(chosenVoice) && !allowBonziExplicit) {
          if (bonziSpeakersCount >= 1) {
            const picked = pickNextDiversePreset(speakerKey);
            chosenVoice = picked.voice;
            chosenPitch = picked.pitch;
            chosenSpeed = picked.speed;
          } else {
            bonziSpeakersCount++;
          }
        }
        speakerVoiceMap.set(speakerKey, {
          voice: chosenVoice,
          pitch: chosenPitch ?? 120,
          speed: chosenSpeed ?? 155,
        });
      }

      const lineRefId = `${sIdx}:${vIdx}`;
      resolvedTtsByLine.set(lineRefId, {
        voice: chosenVoice,
        pitch: chosenPitch,
        speed: chosenSpeed,
      });

      const key = `${chosenVoice}|${chosenPitch ?? ''}|${chosenSpeed ?? ''}|${text}`;
      if (seenTtsKeys.has(key)) continue;
      seenTtsKeys.add(key);
      ttsTasks.push({ key, text, voice: chosenVoice, pitch: chosenPitch, speed: chosenSpeed });
    }
  }

  const ttsResultMap = new Map<
    string,
    { audioData: string; voice: string; pitch: number; speed: number }
  >();

  const runTtsBatch = async () => {
    const queue = [...ttsTasks];
    const workers = Array.from({ length: Math.min(4, Math.max(1, queue.length)) }, async () => {
      while (queue.length > 0) {
        const task = queue.shift();
        if (!task) break;
        try {
          const res = await synthesizeSapi4Tts({
            text: task.text,
            voice: task.voice,
            pitch: task.pitch,
            speed: task.speed,
          });
          if (sound3DMM.getClearAudio() && res.audioData) {
            res.audioData = await sound3DMM.upgradeAudioDataUrlToClear(res.audioData, 180.0);
          }
          ttsResultMap.set(task.key, res);
        } catch (err) {
          console.warn('SAPI4 TTS synthesis failed for line:', task.text, err);
        }
      }
    });
    await Promise.all(workers);
  };

  const loadTemplatesBatch = async () => {
    await Promise.all(
      Array.from(neededTmpls).map(async (tmplCno) => {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const tmpl = await loadTemplate(tmplCno);
            templateCache.set(tmplCno, tmpl);
            return;
          } catch {
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
            }
          }
        }
      })
    );
  };

  const [swatches] = await Promise.all([
    loadTdtMaterialSwatches().catch(() => []),
    runTtsBatch(),
    loadTemplatesBatch(),
    ...Array.from(neededSoundItems.values()).map(async (item) => {
      try {
        if (item.userProvided) {
          if (item.isMidi && item.userMidiData) {
            soundCache.set(item.cno, {
              audioData: '',
              midiData: item.userMidiData,
              isMidi: true,
              isCustomAudio: true,
            });
            return;
          }
          if (item.userAudioData) {
            const finalAudioData = sound3DMM.getClearAudio()
              ? await sound3DMM.upgradeAudioDataUrlToClear(item.userAudioData, 180.0)
              : item.userAudioData;
            soundCache.set(item.cno, {
              audioData: finalAudioData,
              isMidi: false,
              isCustomAudio: true,
            });
            return;
          }
        }
        if (item.onlineDataUrl) {
          if (item.isMidi) {
            soundCache.set(item.cno, {
              audioData: '',
              midiData: item.onlineDataUrl,
              isMidi: true,
              isCustomAudio: true,
            });
          } else {
            let formattedWav = item.onlineDataUrl;
            try {
              formattedWav = await sound3DMM.formatAudioDataUrlTo3dmmWav(item.onlineDataUrl, 12.0);
            } catch {
              // Keep original decoded container DataURL if browser offline decode failed
            }
            soundCache.set(item.cno, {
              audioData: formattedWav,
              isMidi: false,
              isCustomAudio: true,
            });
          }
          return;
        }
        const extracted = await sound3DMM.extractSoundItemCueData(item);
        if (extracted) soundCache.set(item.cno, extracted);
      } catch {
        // ignore missing audio cache miss
      }
    }),
  ]);

  const solidTdtSwatches = swatches.filter((s) => !s.isTexture);
  const tdtPaletteSwatches = solidTdtSwatches.length > 0 ? solidTdtSwatches : swatches;

  const allowSlowUser =
    /\b(slow|slowly|snail|turtle|sloth|creep|tiptoe|gentle|gently|gradual|drift)\b/i.test(
      prompt || ''
    );

  const builtScenes: Scene[] = [];

  for (let sIdx = 0; sIdx < rawScenes.length; sIdx++) {
    const sp = rawScenes[sIdx];
    const matchedBg = findSceneMatch(sp.sceneName, catalog.scenes);
    const totalFrames = Math.round(clamp(sp.durationFrames || 54, 12, 360));
    const views = matchedBg.views;

    // Resolve camera cuts using authentic CAM chids (CatalogCameraView.icam)
    const cutByFrame = new Map<number, CameraCutEvent>();
    for (const c of sp.cameraCuts || []) {
      const f = Math.round(clamp(c.frame, 0, totalFrames));
      const vIdx = Math.round(clamp(c.viewIndex, 0, Math.max(0, views.length - 1)));
      const realIcam = views[vIdx]?.icam ?? 0;
      cutByFrame.set(f, { frame: f, icam: realIcam, yaw: 0, pitch: 0 });
    }
    if (!cutByFrame.has(0)) {
      const defaultIcam = views[0]?.icam ?? 0;
      cutByFrame.set(0, { frame: 0, icam: defaultIcam, yaw: 0, pitch: 0 });
    }
    const cameraCuts = Array.from(cutByFrame.values()).sort((a, b) => a.frame - b.frame);
    const initialIcam = cameraCuts[0].icam;

    // Resolve Actors + real TMPLS.3CN ACTNs + real CMTL costumes
    const actors: ActorEntity[] = [];
    for (let aIdx = 0; aIdx < (sp.actors || []).length; aIdx++) {
      const ap = sp.actors![aIdx];
      const catActor = matchedActorsMap.get(ap.name) || findActorMatch(ap.name, catalog.actors);
      const tmpl = templateCache.get(catActor.tmplCno) || null;

      const akfs: Record<number, ActionKeyframe> = {};
      for (const seg of ap.actionSegments || []) {
        const f = Math.round(clamp(seg.frame, 0, totalFrames));
        const resolved = tmpl
          ? resolveTemplateAction(tmpl, seg.actionName)
          : { anid: 0, name: seg.actionName || 'At Rest' };
        akfs[f] = { anid: resolved.anid, actionName: resolved.name };
      }
      if (!akfs[0]) {
        const firstAct = tmpl?.actions[0] || { anid: 0, name: 'At Rest' };
        akfs[0] = { anid: firstAct.anid, actionName: firstAct.name };
      }

      const defaultSlotX = (aIdx - ((sp.actors?.length || 1) - 1) * 0.5) * 4.0;
      const costumeCmids = resolveCostumeCmids(tmpl, ap.costumePreset);
      const remapActionMap = <T extends Record<number, unknown>>(
        mapObj: T,
        remap: Array<{ origF: number; newF: number }>
      ) => {
        if (remap.length === 0) return;
        const next: Record<number, unknown> = {};
        for (const [fKey, val] of Object.entries(mapObj)) {
          const fNum = Number(fKey);
          let mappedF = fNum;
          for (let r = 0; r < remap.length; r++) {
            if (fNum === remap[r].origF) {
              mappedF = remap[r].newF;
              break;
            }
            if (r + 1 < remap.length && fNum > remap[r].origF && fNum < remap[r + 1].origF) {
              const frac = (fNum - remap[r].origF) / Math.max(1, remap[r + 1].origF - remap[r].origF);
              mappedF = Math.round(remap[r].newF + frac * (remap[r + 1].newF - remap[r].newF));
              break;
            }
          }
          if (fNum > remap[remap.length - 1].origF) {
            const delta = fNum - remap[remap.length - 1].origF;
            mappedF = Math.min(totalFrames, remap[remap.length - 1].newF + delta);
          }
          next[mappedF] = val;
        }
        for (const k of Object.keys(mapObj)) delete mapObj[Number(k)];
        Object.assign(mapObj, next);
      };

      const actorKfs = buildEntityKeyframes(ap.keyframes, totalFrames, defaultSlotX, 0, {
        allowColor: false,
        startFrame: ap.startFrame,
        endFrame: ap.endFrame,
        isActor: true,
        entityName: catActor.name,
        allowSlowUser,
        actionMap: akfs,
        onRemapFrames: (remap) => remapActionMap(akfs, remap),
        onEnsureMoveLocomotion: (f0, f1, speed, dx, dy, dz, yStart, yEnd, rotYStart) => {
          const curAct = resolveActionNameAtFrame(akfs, f0);
          const horiz = Math.hypot(dx, dz);
          const pickMoveAct = () => {
            if (yStart > 1.2 || yEnd > 1.2 || (Math.abs(dy) > 1.4 && Math.abs(dy) > horiz * 0.6)) {
              return tmpl ? resolveTemplateAction(tmpl, 'Fly') : { anid: 0, name: 'Fly' };
            }
            if (horiz > 0.4) {
              const yaw = Math.atan2(dx, dz);
              // Check if intentionally backing up while facing opposite direction
              if (Math.cos(rotYStart - yaw) < -0.65 && horiz < 7) {
                const back = tmpl?.actions.find((a) => /walk backwards/i.test(a.name));
                if (back) return back;
              }
            }
            const target = speed >= 2.1 ? 'Run' : speed < 0.72 ? 'Walk Slowly' : 'Walk Fast';
            return tmpl ? resolveTemplateAction(tmpl, target) : { anid: 0, name: target };
          };
          // If still At Rest (or non-locomotion pose over any noticeable move) at move start f0, switch immediately to matching locomotion
          const isAlreadyMovingAct = /walk|run|sneak|crawl|fly|jump|hop|fall/i.test(curAct);
          if (/^at rest$/i.test(curAct.trim()) || (!isAlreadyMovingAct && Math.hypot(dx, dy, dz) > 0.85)) {
            const moveAct = pickMoveAct();
            akfs[f0] = { anid: moveAct.anid, actionName: moveAct.name };
          }
          // Eliminate mid-move At Rest dropouts strictly inside (f0, f1): move to arrival f1
          for (const fkStr of Object.keys(akfs)) {
            const fk = Number(fkStr);
            if (fk > f0 && fk < f1 && /^at rest$/i.test(akfs[fk].actionName.trim())) {
              const stopped = akfs[fk];
              delete akfs[fk];
              if (!akfs[f1]) akfs[f1] = stopped;
            }
          }
        },
        onEnsureStopRest: (stopFrame, nextMoveFrame, yPos) => {
          const restAct =
            tmpl?.actions.find((a) => /^at rest$/i.test(a.name.trim())) ||
            tmpl?.actions.find((a) => /at rest/i.test(a.name)) ||
            tmpl?.actions[0] || { anid: 0, name: 'At Rest' };

          const isHorizLoco = (nm: string) =>
            /walk|run|sneak|crawl/i.test(nm) || (/fly/i.test(nm) && yPos <= 1.2);

          const curAtStop = resolveActionNameAtFrame(akfs, stopFrame);
          const hoveringInAir = /fly/i.test(curAtStop) && yPos > 1.2;
          if (/walk|run|sneak|crawl|fly/i.test(curAtStop) && !hoveringInAir) {
            akfs[stopFrame] = { anid: restAct.anid, actionName: restAct.name };
          }

          // Clear lingering ground locomotion inside the stationary window (stopFrame, stopLimit),
          // and clear delayed "At Rest" ONLY if no expressive acting beat ran before it.
          const stopLimit = nextMoveFrame ?? totalFrames + 1;
          for (const fkStr of Object.keys(akfs)
            .map(Number)
            .sort((a, b) => a - b)
            .map(String)) {
            const fk = Number(fkStr);
            if (fk > stopFrame && fk < stopLimit) {
              const nm = akfs[fk].actionName.trim();
              if (isHorizLoco(nm)) {
                delete akfs[fk];
              } else if (/^at rest$/i.test(nm)) {
                const prevNm = resolveActionNameAtFrame(akfs, fk - 1);
                if (/walk|run|sneak|crawl|fly|^at rest$/i.test(prevNm)) {
                  delete akfs[fk];
                }
              }
            }
          }
        },
        onEnsureStationaryRest: (f0, f1, yPos) => {
          const restAct =
            tmpl?.actions.find((a) => /^at rest$/i.test(a.name.trim())) ||
            tmpl?.actions.find((a) => /at rest/i.test(a.name)) ||
            tmpl?.actions[0] || { anid: 0, name: 'At Rest' };
          const isHorizLoco = (nm: string) =>
            /walk|run|sneak|crawl/i.test(nm) || (/fly/i.test(nm) && yPos <= 1.2);
          const curAtStart = resolveActionNameAtFrame(akfs, f0);
          if (isHorizLoco(curAtStart)) {
            akfs[f0] = { anid: restAct.anid, actionName: restAct.name };
          }
          for (const fkStr of Object.keys(akfs)) {
            const fk = Number(fkStr);
            if (fk > f0 && fk < f1) {
              const nm = akfs[fk].actionName.trim();
              if (isHorizLoco(nm)) {
                akfs[fk] = { anid: restAct.anid, actionName: restAct.name };
              }
            }
          }
        },
      });

      const displayActorName = (ap.customName || '').trim().slice(0, 48) || catActor.name;

      actors.push({
        id: `ai_actor_${sIdx}_${aIdx}_${Math.random().toString(36).slice(2, 6)}`,
        tmplCno: catActor.tmplCno,
        name: displayActorName,
        anid: akfs[0].anid,
        actionName: akfs[0].actionName,
        actionKeyframes: akfs,
        ...(costumeCmids ? { costumeCmids } : {}),
        keyframes: actorKfs,
      });
    }

    // Resolve Props + real TMPLS.3CN ACTNs + costumes + non-uniform stretch + restricted colorHex
    const props: PropEntity[] = [];
    for (let pIdx = 0; pIdx < (sp.props || []).length; pIdx++) {
      const pp = sp.props![pIdx];
      const catProp = matchedPropsMap.get(pp.name) || findPropMatch(pp.name, catalog.props);
      const tmpl = templateCache.get(catProp.tmplCno) || null;
      const canColorProp = isColorablePrimitiveProp(catProp.name);

      const pakfs: Record<number, PropActionKeyframe> = {};
      for (const seg of pp.actionSegments || []) {
        const f = Math.round(clamp(seg.frame, 0, totalFrames));
        const resolved = tmpl
          ? resolveTemplateAction(tmpl, seg.actionName)
          : { anid: undefined, name: seg.actionName || 'At Rest' };
        pakfs[f] = {
          action: resolved.name,
          ...(resolved.anid !== undefined ? { anid: resolved.anid } : {}),
        };
      }
      if (!pakfs[0]) {
        const firstAct = tmpl?.actions[0];
        pakfs[0] = {
          action: firstAct?.name || 'At Rest',
          ...(firstAct ? { anid: firstAct.anid } : {}),
        };
      }

      const costumeCmids = resolveCostumeCmids(tmpl, pp.costumePreset);
      const displayPropName = (pp.customName || '').trim().slice(0, 48) || catProp.name;

      props.push({
        id: `ai_prop_${sIdx}_${pIdx}_${Math.random().toString(36).slice(2, 6)}`,
        tmplCno: catProp.tmplCno,
        name: displayPropName,
        action: pakfs[0].action,
        ...(pakfs[0].anid !== undefined ? { anid: pakfs[0].anid } : {}),
        actionKeyframes: pakfs,
        ...(costumeCmids ? { costumeCmids } : {}),
        keyframes: buildEntityKeyframes(
          pp.keyframes,
          totalFrames,
          pIdx % 2 === 0 ? -4.5 : 4.5,
          -2,
          {
            colorHex: canColorProp ? pp.colorHex : undefined,
            allowColor: canColorProp,
            startFrame: pp.startFrame,
            endFrame: pp.endFrame,
            isActor: false,
            entityName: catProp.name,
            allowSlowUser,
            actionMap: pakfs,
          }
        ),
      });
    }

    // Resolve 3D TDT words with authentic actions, stretch/rotation, sample-movie frames & optional keyframes
    const tdtTexts: TdtTextEntity[] = [];
    for (let tIdx = 0; tIdx < (sp.tdtTexts || []).length; tIdx++) {
      const tp = sp.tdtTexts![tIdx];
      const textVal = (tp.text || '').trim();
      if (!textVal) continue;
      const font =
        TDF_FONT_OPTIONS.find((f) => f.name.toLowerCase() === (tp.fontName || '').toLowerCase()) ||
        TDF_FONT_OPTIONS[0];
      const shape =
        TDT_SHAPE_OPTIONS.find((s) => s.name.toLowerCase() === (tp.shapeName || '').toLowerCase()) ||
        TDT_SHAPE_OPTIONS[0];
      const startF = Math.round(clamp(tp.startFrame ?? 0, 0, totalFrames));
      const rawEndF =
        tp.endFrame !== undefined && Number.isFinite(tp.endFrame)
          ? Math.round(clamp(tp.endFrame, 0, totalFrames))
          : totalFrames;
      const hasValidEndF = rawEndF > startF && rawEndF < totalFrames;
      const baseSc =
        tp.scale !== undefined && Number.isFinite(tp.scale) && tp.scale > 0.01
          ? clamp(tp.scale, 0.05, 8.0)
          : 0.7;
      const sx =
        tp.scaleX !== undefined && Number.isFinite(tp.scaleX) && tp.scaleX > 0.01
          ? clamp(tp.scaleX, 0.05, 8.0)
          : baseSc;
      const sy =
        tp.scaleY !== undefined && Number.isFinite(tp.scaleY) && tp.scaleY > 0.01
          ? clamp(tp.scaleY, 0.05, 8.0)
          : baseSc;
      const sz =
        tp.scaleZ !== undefined && Number.isFinite(tp.scaleZ) && tp.scaleZ > 0.01
          ? clamp(tp.scaleZ, 0.05, 8.0)
          : baseSc;
      const basePos: KeyframePosition = {
        x: clamp(tp.x, -30, 30),
        y: clamp(tp.y, -5, 22),
        z: clamp(tp.z, -30, 30),
        ...(tp.rotX !== undefined && Number.isFinite(tp.rotX) ? { rotX: tp.rotX } : {}),
        rotY: tp.rotY !== undefined && Number.isFinite(tp.rotY) ? tp.rotY : 0,
        ...(tp.rotZ !== undefined && Number.isFinite(tp.rotZ) ? { rotZ: tp.rotZ } : {}),
        scaleX: Number(sx.toFixed(3)),
        scaleY: Number(sy.toFixed(3)),
        scaleZ: Number(sz.toFixed(3)),
        visible: true,
      };

      const matchedTdtAction = normalizeTdtActionName(tp.action);
      const tdtAkfs: Record<number, TdtActionKeyframe> = {};
      if (Array.isArray(tp.actionSegments) && tp.actionSegments.length > 0) {
        for (const seg of tp.actionSegments) {
          const sf = Math.round(clamp(seg.frame, 0, totalFrames));
          const segAct = normalizeTdtActionName(seg.actionName);
          tdtAkfs[sf] = {
            action: segAct,
            celOffset: 0,
            ...(segAct === 'At Rest' ? { freeze: true } : { freeze: false }),
          };
        }
      }
      if (!tdtAkfs[startF]) {
        const celOff =
          tp.celOffset !== undefined && Number.isFinite(tp.celOffset)
            ? Math.max(0, Math.round(tp.celOffset))
            : 0;
        const frz =
          tp.freeze !== undefined
            ? Boolean(tp.freeze)
            : matchedTdtAction === 'At Rest';
        tdtAkfs[startF] = {
          action: matchedTdtAction,
          celOffset: celOff,
          freeze: frz,
        };
      }

      let kfs: Record<number, KeyframePosition> = {};
      if (Array.isArray(tp.keyframes) && tp.keyframes.length > 0) {
        const mappedTdtKfs: AiKeyframePlan[] = tp.keyframes.map((k) => {
          const kBase =
            k.scale !== undefined && Number.isFinite(k.scale) && k.scale > 0.01 ? k.scale : undefined;
          const kSx =
            k.scaleX !== undefined && Number.isFinite(k.scaleX) && k.scaleX > 0.01
              ? k.scaleX
              : (kBase ?? sx);
          const kSy =
            k.scaleY !== undefined && Number.isFinite(k.scaleY) && k.scaleY > 0.01
              ? k.scaleY
              : (kBase ?? sy);
          const kSz =
            k.scaleZ !== undefined && Number.isFinite(k.scaleZ) && k.scaleZ > 0.01
              ? k.scaleZ
              : (kBase ?? sz);
          const { colorHex: _dropHex, ...restK } = k;
          return {
            ...restK,
            scaleX: kSx,
            scaleY: kSy,
            scaleZ: kSz,
          };
        });
        kfs = buildEntityKeyframes(mappedTdtKfs, totalFrames, basePos.x, basePos.z, {
          startFrame: startF,
          endFrame: hasValidEndF ? rawEndF : undefined,
          isActor: false,
          entityName: 'tdt',
          allowSlowUser,
          onRemapFrames: (remap) => {
            if (remap.length === 0) return;
            const nextAkfs: Record<number, TdtActionKeyframe> = {};
            for (const [fKey, val] of Object.entries(tdtAkfs)) {
              const fNum = Number(fKey);
              let mappedF = fNum;
              for (let r = 0; r < remap.length; r++) {
                if (fNum === remap[r].origF) {
                  mappedF = remap[r].newF;
                  break;
                }
                if (r + 1 < remap.length && fNum > remap[r].origF && fNum < remap[r + 1].origF) {
                  const frac =
                    (fNum - remap[r].origF) / Math.max(1, remap[r + 1].origF - remap[r].origF);
                  mappedF = Math.round(remap[r].newF + frac * (remap[r + 1].newF - remap[r].newF));
                  break;
                }
              }
              nextAkfs[mappedF] = val;
            }
            for (const k of Object.keys(tdtAkfs)) delete tdtAkfs[Number(k)];
            Object.assign(tdtAkfs, nextAkfs);
          },
        });
      } else {
        if (startF > 0) {
          kfs[0] = { ...basePos, visible: false };
        }
        kfs[startF] = { ...basePos, visible: true };
        if (hasValidEndF) {
          kfs[rawEndF] = { ...basePos, visible: false };
        }
      }

      tdtTexts.push({
        id: `ai_tdt_${sIdx}_${tIdx}_${Math.random().toString(36).slice(2, 6)}`,
        text: textVal.slice(0, 28),
        tdfCno: font.tdfCno,
        tdts: shape.tdts,
        mtrlCno: tdtPaletteSwatches[tIdx % Math.max(1, tdtPaletteSwatches.length)]?.mtrlCno,
        action: matchedTdtAction,
        actionKeyframes: tdtAkfs,
        keyframes: kfs,
      });
    }

    // Resolve 2D onscreen text boxes & slow scrolling credits with accurate fonts, bold/italic & transparent or solid colors
    const textBoxes: ScreenTextBox[] = [];
    for (let bIdx = 0; bIdx < (sp.textBoxes || []).length; bIdx++) {
      const bp = sp.textBoxes![bIdx];
      const txt = (bp.text || '').trim();
      if (!txt) continue;
      const startFrame = Math.round(clamp(bp.startFrame ?? 0, 0, totalFrames));
      const endFrame = Math.round(clamp(bp.endFrame ?? totalFrames, startFrame, totalFrames));
      const isScrolling = Boolean(bp.isScrolling);
      const rect = rectForPlacement(bp.placement, isScrolling);
      const reqFont = (bp.fontName || '').trim().replace(/['"]/g, '');
      const matchedFont =
        FONT_2D_LIST.find((f) => f.toLowerCase() === reqFont.toLowerCase()) ||
        (reqFont.length > 0 ? reqFont : 'Arial');
      const fontSize = Math.round(
        clamp(bp.fontSize ?? (isScrolling ? 16 : 16), 10, 44)
      );
      const rawBg = (bp.bgColorHex || '').trim().toLowerCase();
      const resolvedBg =
        !rawBg || rawBg === 'transparent' || rawBg === 'none' || rawBg === 'clear'
          ? undefined
          : validHex(bp.bgColorHex);
      textBoxes.push({
        id: `ai_tbox_${sIdx}_${bIdx}_${Math.random().toString(36).slice(2, 6)}`,
        text: txt,
        fontName: matchedFont,
        fontSize,
        color: validHex(bp.colorHex) || '#fef08a',
        ...(resolvedBg ? { bgColor: resolvedBg } : {}),
        bold: bp.bold !== undefined ? Boolean(bp.bold) : !bp.italic,
        ...(bp.italic !== undefined ? { italic: Boolean(bp.italic) } : {}),
        startFrame,
        endFrame,
        ...rect,
        isScrolling,
      });
    }

    // Populate pre-hydrated SNDS.3CN WAV, MIDS, and custom .3MM voices/SFX cues
    const audios: ImportedAudioCue[] = [];
    const usedAudioKeys = new Set<string>();
    const usedVoiceFrames = new Set<number>();
    for (let aIdx = 0; aIdx < (sp.audioCues || []).length; aIdx++) {
      const ac = sp.audioCues![aIdx];
      const cleanName = (ac.soundName || '').trim().toLowerCase();
      if (!cleanName) continue;
      const match = matchedSoundsByName.get(cleanName);
      if (!match) continue;
      const f = Math.round(clamp(ac.frame ?? 0, 0, totalFrames));
      const key = `${f}:${
        match.category === 'music'
          ? match.userProvided
            ? `usermusic:${match.cno}`
            : 'midi'
          : match.cno
      }`;
      if (usedAudioKeys.has(key)) continue;
      usedAudioKeys.add(key);

      const extracted = soundCache.get(match.cno);
      if (!extracted) continue;
      const waitSpeech = match.category === 'speech' && !match.isMidi;
      if (waitSpeech) usedVoiceFrames.add(f);
      audios.push({
        id: `ai_snd_${sIdx}_${aIdx}_${Math.random().toString(36).slice(2, 6)}`,
        frame: f,
        filename: match.name,
        audioData: extracted.audioData || '',
        midiData: extracted.midiData,
        isMidi: match.isMidi || extracted.isMidi,
        isCustomAudio: Boolean(
          extracted.isCustomAudio ||
            match.midiFileUrl ||
            match.sampleFile ||
            match.onlineDataUrl ||
            match.userProvided
        ),
        category: match.category,
        loop: ac.loop ?? (match.isMidi || match.category === 'music'),
        ...(waitSpeech ? { waitForFinish: true } : {}),
        ...(match.msndCno >= 0 && !match.sampleFile && !match.onlineDataUrl && !match.userProvided
          ? { msndCno: match.msndCno }
          : {}),
      });
    }

    // Populate SAPI4 synthesized voice lines (varied voices, speed, pitch, waitForFinish; skip if unreachable after 10 retries)
    const indexedTts = (sp.ttsVoices || [])
      .map((vp, origIdx) => ({ vp, origIdx }))
      .sort((a, b) => (a.vp.frame ?? 0) - (b.vp.frame ?? 0));
    for (const { vp, origIdx } of indexedTts) {
      const text = (vp.text || '').trim().slice(0, 220);
      if (!text) continue;
      const resolved = resolvedTtsByLine.get(`${sIdx}:${origIdx}`);
      if (!resolved) continue;
      const key = `${resolved.voice}|${resolved.pitch ?? ''}|${resolved.speed ?? ''}|${text}`;
      const synth = ttsResultMap.get(key);
      if (!synth) continue;

      let f = Math.round(clamp(vp.frame ?? 0, 0, totalFrames));
      while (usedVoiceFrames.has(f) && f < totalFrames) {
        f++;
      }
      usedVoiceFrames.add(f);
      const speakerTag = vp.speaker ? `${vp.speaker.trim()}: ` : '';
      audios.push({
        id: `ai_tts_${sIdx}_${origIdx}_${Math.random().toString(36).slice(2, 6)}`,
        frame: f,
        filename: `${speakerTag}${text.slice(0, 28)}`,
        audioData: synth.audioData,
        category: 'speech',
        isCustomAudio: true,
        waitForFinish: vp.waitForFinish !== false,
        ttsVoice: synth.voice,
        ttsPitch: synth.pitch,
        ttsSpeed: synth.speed,
        ttsText: text,
      });
    }

    const sceneTransition = normalizeTransition(sp.transition);

    builtScenes.push({
      id: `ai_scene_${sIdx}_${Math.random().toString(36).slice(2, 6)}`,
      bkgdCno: matchedBg.bkgdCno,
      sceneName: matchedBg.name,
      icam: initialIcam,
      cameraAngle: { yaw: 0, pitch: 0 },
      cameraCuts,
      ...(sceneTransition ? { transition: sceneTransition } : {}),
      coordMode: 'stage',
      actors,
      props,
      tdtTexts: tdtTexts.length > 0 ? tdtTexts : undefined,
      textBoxes: textBoxes.length > 0 ? textBoxes : undefined,
      audios,
      totalFrames,
    });
  }

  if (builtScenes.length === 0) {
    throw new Error('Gemini returned a plan with no scenes.');
  }

  return {
    title: (plan.title || 'AI 3DMM Movie').trim(),
    plot: (plan.plot || '').trim() || undefined,
    scenes: builtScenes,
  };
}
