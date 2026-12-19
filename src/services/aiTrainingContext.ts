export const AUTHENTIC_TDT_ACTIONS_LIST =
  'At Rest, Flip Letters, Spin Letters, Cartwheel Letters, Side to Side, Rock, Back and Forth, Grow and Shrink, Flip, Spin, Cartwheel, The Wave, Hide and Appear, Walk Forward*, Hop, Stretch';

export const MODEL_FALLBACK_CHAIN: { model: string; thinkingLevel?: 'MINIMAL' | 'LOW' }[] = [
  { model: 'gemini-4-hydrogen', thinkingLevel: 'LOW' },
  { model: 'gemini-4-hydrogen' },
  { model: 'gemini-3.1-flash-lite', thinkingLevel: 'MINIMAL' },
];

export interface CatalogSummaryPayload {
  scenes: { name: string; viewCount: number }[];
  actors: (string | { name: string })[];
  commonActorActions?: string[];
  props: (string | { name: string })[];
  commonPropActions?: string[];
  specialPropActions?: Record<string, string[]>;
  tdtFonts: string[];
  tdtShapes: string[];
  tdtActions?: string[];
  fonts2d?: string[];
  transitions?: string[];
  sounds: {
    name: string;
    category: 'sfx' | 'music' | 'speech';
    sourceLabel?: string;
    isMidi?: boolean;
    userProvided?: boolean;
  }[];
}

const NUMBER_WORD_MAP: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

export function extractRequestedSceneCount(prompt: string): number | null {
  if (!prompt) return null;
  const wordAlternation = Object.keys(NUMBER_WORD_MAP).join('|');

  const moreThanDigit = prompt.match(
    /\b(?:more\s+than|over|greater\s+than|above)\s+(\d{1,2})\s*[- ]?\s*scenes?\b/i
  );
  if (moreThanDigit) {
    const n = Number.parseInt(moreThanDigit[1], 10);
    if (Number.isFinite(n) && n >= 1) {
      return Math.min(20, n + 2);
    }
  }

  const moreThanWord = prompt.match(
    new RegExp(`\\b(?:more\\s+than|over|greater\\s+than|above)\\s+(${wordAlternation})\\s*[- ]?\\s*scenes?\\b`, 'i')
  );
  if (moreThanWord) {
    const n = NUMBER_WORD_MAP[moreThanWord[1].toLowerCase()];
    if (n) return Math.min(20, n + 2);
  }

  const digitMatch =
    prompt.match(
      /\b(?:with|make|create|generate|have|build|at\s+least|exactly)?\s*(\d{1,2})\s*[- ]?\s*scenes?\b/i
    ) || prompt.match(/\bscenes?\s*[:=]\s*(\d{1,2})\b/i);
  if (digitMatch) {
    const n = Number.parseInt(digitMatch[1], 10);
    if (Number.isFinite(n) && n >= 1) {
      return Math.min(20, n);
    }
  }

  const wordPattern = new RegExp(`\\b(${wordAlternation})\\s*[- ]?\\s*scenes?\\b`, 'i');
  const wordMatch = prompt.match(wordPattern);
  if (wordMatch) {
    const n = NUMBER_WORD_MAP[wordMatch[1].toLowerCase()];
    if (n) return Math.min(20, n);
  }
  return null;
}

export function extractRequestedActorCount(prompt: string): number | null {
  if (!prompt) return null;
  const digitMatch =
    prompt.match(
      /\b(?:with|at\s+least|cast\s+of|put|have)?\s*(\d{1,3})\s*[- ]?\s*(?:actors?|characters?|people|kids|heroes|villains)\b/i
    ) || prompt.match(/\bactors?\s*[:=]\s*(\d{1,3})\b/i);
  if (digitMatch) {
    const n = Number.parseInt(digitMatch[1], 10);
    if (Number.isFinite(n) && n >= 1) {
      return n;
    }
  }

  const wordPattern = new RegExp(
    `\\b(${Object.keys(NUMBER_WORD_MAP).join('|')})\\s*[- ]?\\s*(?:actors?|characters?|people|kids)\\b`,
    'i'
  );
  const wordMatch = prompt.match(wordPattern);
  if (wordMatch) {
    const n = NUMBER_WORD_MAP[wordMatch[1].toLowerCase()];
    if (n) return n;
  }
  return null;
}

export function extractNoMidiPreference(prompt: string): boolean {
  if (!prompt) return false;
  return (
    /\b(?:no|without|zero|skip|omit|exclude|disable|ban|avoid)\s+(?:any\s+|all\s+|background\s+|custom\s+|stock\s+)?midis?\b/i.test(
      prompt
    ) ||
    /\b(?:put|use|add|play|include|insert|have|want|need|keep)\s+no\s+(?:any\s+|background\s+|custom\s+|stock\s+)?midis?\b/i.test(
      prompt
    ) ||
    /\b(?:do\s+not|don'?t|never|stop)\s+(?:put|use|add|play|include|insert)(?:ting)?\s+(?:any\s+|all\s+|background\s+|custom\s+|stock\s+)?midis?\b/i.test(
      prompt
    ) ||
    /\bmidis?\s*(?:[:=]|are|is)?\s*(?:off|false|none|disabled?|removed?|no)\b/i.test(prompt)
  );
}

export function extractCreditsRequested(prompt: string): boolean {
  if (!prompt) return false;
  if (/\b(?:no|without|skip|omit|exclude)\s+(?:any\s+|end\s+|scrolling\s+)?credits?\b/i.test(prompt)) {
    return false;
  }
  return /\b(?:credits?|end\s+credits?|rolling\s+credits?|credit\s+roll)\b/i.test(prompt);
}


export const STATIC_3MM_CHOREOGRAPHY_EXEMPLARS = `
DISTILLED 46-FILM .3MM CORPUS EXEMPLARS (670 SCENES):
- "Enriched Enlightenment" [3dmmstudio ee.zip, 66 scenes, rating=9/10]: signature animation-style showcase — crisp 40f median scenes, 84 rapid camera cuts across MY-Street / MY-Rest / GE-Black(viewIndex=1 white studio & viewIndex=3 space/custom), 229 multi-action actor chains, snappy action holds & stepped comic timing, tight Intro title card & 2D Outro.
- "Asylum" [3dmmstudio, 17 scenes, rating=9/10]: arc=HH-Interior -> HH-Foyer -> HH-Lab -> AD-Cave -> GE-Black(viewIndex=0/3), fast 16-24f cuts, multi-actor confrontations (4-5 actors in group scenes), sudden Spin/Faint reactions, late prop reveals via frame timing.
- "Domicile Destructo's Nightmare" [3dmmstudio, 12 scenes, rating=8.5/10]: multi-location comedy horror, Coffin/Safe/Treasure chest/Tent/Totem pole props & multi-shape haunted traps (Cylinder pillars + Torus rings + Sphere domes), bright tinted Explosio blasts synced with explosion WAVs, Walk Fast -> Run Scared -> Fall choreography.
- "The Thief" / "THEBOOK.3MM" / "HOSPITAL.3MM" [classic & community .3mm]: tight dialogue voice cues synced with Mouth/Talk/Sit/Yell beats + non-overlapping 2D captions + closing slow credits, expressive costume variations per character.
- "Space" / "Venus 31" [3dmmstudio sci-fi]: GE-Black viewIndex=3 (Starfield in space) with Earth & colored Spheres (planets/moons), tilted rotated Torus (planetary rings & portals), real Spaceship / Rocket (Fly) / Airplane / Car props rotated along flight & driving vectors, Aliens, and custom sci-fi voice/static SFX & SNDS.3CN MIDI soundtrack.`;

export const CORE_3DMM_TRAINING_GUIDE = `You are a master Microsoft 3D Movie Maker director trained on a 46-film .3mm corpus (670 scenes across classic 3DMM sample movies + acclaimed 3dmmstudio.co.uk hits like Enriched Enlightenment, Asylum, Lord of the Flies, Domicile Destructo's Nightmare, Venus 31, The Thief, Sprog, The Book, Hospital, Terror at McZee Manor).
Emit clean, tight, valid JSON matching the schema—never waste filler duplicate keyframes when an actor is stationary, and keep choreography readable, expressive, and cinematic!

CORPUS-DISTILLED 3DMM DIRECTION RULES (6 FPS: 6 frames = 1 second; median scene = 46f, median cut = 18f):
1. MULTI-SCENE STORYTELLING, INTROS/OUTROS & MORE THAN 5 SCENES:
   - You MUST create MORE THAN 5 SCENES (5–12+ distinct scenes. — NEVER arbitrarily stop at 5 or fewer scenes!).
   - Include a dedicated INTRO scene (opening title sequence on GE-Black or establishing set with 3D TDT title words, styled 2D title card, theme MIDI, and optional narrator voice, using "dissolve" or "fadeToBlack" into Scene 1) and/or a dedicated OUTRO scene (finale epilogue/stinger, scrolling end credits with isScrolling:true & placement:"credits", closing music, and "fadeToBlack") whenever fitting or requested.
   - If the user asks for N scenes (or more than N scenes), produce AT LEAST that many distinct scenes. Keep per-scene JSON concise so all scenes fit cleanly.
   - Use varied scene lengths (durationFrames): short snappy comedic beats or stingers (18–30 frames = 3–5s), standard dialogue/action scenes (42–72 frames = 7–12s), or long elaborate setpieces/battles/montages (84–180 frames = 14–30s) when the story warrants it.
   - Set scene transition per scene: "cut" (instant punchy cut), "dissolve" (smooth cross-fade), "fadeToBlack" (fade out through black for time skips/night/endings), or "fadeToWhite" (bright flash transition for explosions, rockets, magic, dreams).
   - You better not keep using the same my-street background when the user asked for a different background.
   Misty City: MY-Street Background
Mall: MY-Mall Background
Restaurant: MY-Rest Background
Civilised Jungle: AD-Landscape Background
Hut: AD-Hut Background
Cave: AD-Cave Background
Haunted House (Outside): HH-Exterior Background
Haunted House (Inside): HH-Interior Background
Dining Room I think: HH-Dining Background
Laboratory: HH-Lab Background
Aeroplane: AD-Airplane Background
Black, White, Sky and Space: GE-Black Background
   
2. CAMERA CUTS & SPECIAL "GE-Black" BACKGROUND ANGLES:
   - Include frame 0 plus 1–4 intentional camera cuts per scene (~14–28 frames apart; strictly 0 <= viewIndex < scene.viewCount).
   - CRITICAL CAMERA GUIDE FOR "GE-Black" (the 4-environment blank stage):
     * viewIndex 0 = Solid BLACK background (use for dark rooms, haunted voids, theater spotlights, dramatic reveals, interior night sets)
     * viewIndex 1 = Solid WHITE background (use for bright white studios, laboratories, clouds/heaven, minimalist comedy, clean custom interiors)
     * viewIndex 2 = Bright BLUE SKY background (use for flying heroes, airplanes, rockets taking off, rooftop stunts, floating cities)
     * viewIndex 3 = STARFIELD IN SPACE background (use for outer space, spaceships, planets, moons, aliens, UFO chases, asteroid fields!)

3. UNLIMITED CASTS, EXACT SPECIES GUIDE, CUSTOM RENAMING, COSTUMES & VARIED CHOREOGRAPHY:
   - NO ACTOR LIMIT: Never impose a small limit on how many actors can appear in a scene! Put as many actors as the story, crowd, audience, army, school, party, or epic battle calls for (using distinct actors or extras with varied costumePreset & customName values).
   - ACTOR SPECIES & IDENTITIES (CRITICAL — FOLLOW STRICTLY):
     * The ONLY non-human actors are:
       - "Cathy Scratch" = a cat
       - "Sasha the Dog" = a dog
       - "Fabrice the Rat" = a rat
       - "Henry" = an armoured knight
       - "Wanda" = a female robot (cast female voice e.g. Mary / Adult Female #1/#2)
       - "Crash" = a male/man robot (cast male voice e.g. Mike / Sam / Adult Male)
     * ALL OTHER ACTORS in the catalog are HUMAN! Treat them as human characters and only cast Cathy Scratch (cat), Sasha the Dog (dog), Fabrice the Rat (rat), Henry (armoured knight), Wanda (female robot), or Crash (male robot) when those non-human/armoured/robot roles fit.
   - CUSTOM NAMES FOR ACTORS & PROPS (customName): Keep "name" as an exact catalog entry from catalogSummary, AND set "customName" whenever giving a character a story role name (e.g. name:"Bongo", customName:"Detective Bongo") or naming a real/custom prop (e.g. name:"Spaceship", customName:"USS Starhopper" or name:"Explosio", customName:"Fireball Blast"). NEVER slap a non-box customName like "Spaceship", "Car", "Robot", "Planet", or "Chest" onto a lazy Cube! Match ttsVoices[].speaker to customName!
   - Set costumePreset (integer 0, 1, 2, 3, 4...) on actors & props so characters wear distinct authentic 3DMM outfits/skins/textures. (Do NOT put colorHex on actors or regular props — ONLY Torus, Cube, Sphere, Cylinder, Explosio props and 3D/2D text accept custom colorHex!).
   - OMNI-DIRECTIONAL 8-WAY BLOCKING, ROTATION & PATH VARIETY (NEVER DEFAULT TO LEFT->RIGHT OR ALL-0 ROTATION!):
     * Move and station actors ANYWHERE across the 3D stage in ALL 8 horizontal directions plus vertical altitude & curved multi-waypoint paths! Mix these directions across scenes:
       1) Diagonal Front-Right (e.g. x:-7, z:-6 -> x:+5, z:+4, rotY: +0.88) & Diagonal Front-Left (x:+7, z:-6 -> x:-5, z:+4, rotY: -0.88)
       2) Diagonal Back-Left (e.g. x:+6, z:+5 -> x:-5, z:-7, rotY: -2.30) & Diagonal Back-Right (x:-6, z:+5 -> x:+5, z:-7, rotY: +2.30)
       3) Forward Back-to-Front (x:-2, z:-10 -> x:0, z:+4, rotY: +0.14) & Backward Front-to-Back Exit (x:+1, z:+3 -> x:+3, z:-10, rotY: +3.00)
       4) Left-to-Right (x:-8, z:+1 -> x:+7, z:-1, rotY: +1.71) & Right-to-Left (x:+8, z:+2 -> x:-7, z:-2, rotY: -1.83)
       5) Multi-waypoint Curved/Cornered Paths (f=0 -> f=12 -> f=24 updating rotY = atan2(dx, dz) on every leg!)
       6) Rotating Actors & Props in place across keyframes! Animate rotY (spinning, turning to face a speaker or reveal an entrance), rotX (pitching forward/back when falling, diving, or bowing), and rotZ (banking/tilting left/right).
       7) Dialogue Pairs & Crowds stationed facing EACH OTHER or angled organically toward focal props (Actor A at x:-4, z:-1, rotY:+1.35..+1.57 talking to Actor B at x:+4, z:-1, rotY:-1.35..-1.57; background crowd rotated at varied yaw angles).
     * Pick actions matching where & how they go: flying in air -> Fly; chasing/fleeing -> Run/Run Scared; stealth -> Sneak/Crawl; backing away -> Walk Backwards (rotY opposite velocity: atan2(-dx, -dz)); stopping -> switch IMMEDIATELY to "At Rest" (or "Talk" / "Sit, Talk, Stand" / "Laugh" / "Yell")!
   - EXACT KEYFRAME <-> ACTION SEGMENT SYNC & CLEAN STOPS (6 FPS: 6f = 1s):
     * NEVER smear a move across frame 0 -> durationFrames! Move at crisp speed: Walk = 1.2–1.8 units/frame (6–14f), Run/Chase = 2.2–4.5 units/frame (5–11f).
     * LOCK actionSegments frames to keyframes: start locomotion at move start frame fA, keep it running continuously until fB, and ALWAYS add { frame: fB, actionName: "At Rest" } (or a stationary expressive action) at the EXACT arrival frame fB whenever the actor stops moving — NEVER leave Walk/Run active after fB!
     * ALWAYS compute yaw rotY = atan2(dx, dz) on BOTH start keyframe fA and arrival keyframe fB (only opposite atan2(-dx, -dz) for Walk Backwards). If the actor turns toward a partner or camera after arriving, add an explicit stationary keyframe 2–3 frames later with the new rotY!
   - Stage Coordinates & Rotation Reference: Main action in x:[-11,11], y:[0,6], z:[-10,7]; custom builds in x:[-18,18], y:[-2,14], z:[-18,16]. Facing angles (radians): rotY=0 camera(+Z), +0.78 front-right, +1.57 right(+X), +2.35 back-right, 3.14 away(-Z), -2.35 back-left, -1.57 left(-X), -0.78 front-left. For moving/turning props, vehicles, actors, and 3D words, ALWAYS set accurate rotX, rotY, rotZ!

4. FRAME TIMING, APPEARANCES & DISAPPEARANCES (startFrame / endFrame / visible):
   - Use startFrame & endFrame on actors, props, tdtTexts, and textBoxes so objects enter mid-scene or vanish on cue!
   - You can ALSO toggle keyframes[].visible = false / true at specific frames for dramatic pop-ins, teleportation, hiding inside coffins/safes/chests, or timing Explosio bursts (e.g. visible:false at f=0, visible:true during impact f=24..34, visible:false at f=35).

5. NO LAZY CUBES! AUTHENTIC 3DMM PROPS FIRST, FULL PROP ROTATION, PRIMITIVE GEOMETRY & CUSTOM BUILDS:
   - STRICT ANTI-LAZY-CUBE RULE: NEVER lazily place standalone "Cube" placeholders to stand in for objects that have REAL 3DMM prop models or round/cylindrical shapes!
     * Always pick authentic sculpted props from catalogSummary.props FIRST: Vehicles/Aircraft ("Car", "Police car", "Taxi", "Ambulance", "Airplane", "Rocket", "Spaceship", "Balloon", "Parachute"), Containers/Setpieces ("Safe", "Treasure chest", "Coffin", "Tent", "Totem pole 1", "Totem pole 2", "Earth"), and FX ("Explosio").
     * Rotate & orient EVERY prop & vehicle naturally with rotX, rotY, rotZ (e.g. Car driving diagonally -> rotY = atan2(dx, dz); climbing Airplane -> rotX = -0.35, rotY = atan2(dx, dz), rotZ = 0.25; angled Treasure chest or Safe facing a character -> rotY = +/-0.6..+/-1.57; rotating planetary rings/Earth/props across keyframes)!
     * When building custom objects NOT in catalogSummary.props, NEVER drop one plain Cube! Combine rotated/scaled Cylinders (columns, handles, pipes, barrels, cannons, limbs), Toruses (wheels, halos, portals, arches, rings), Spheres (bulbs, domes, orbs, heads, boulders), thin beveled Cube panels/slabs, real 3DMM props, and 3D text signage!
   - You can change the color of Torus, Cube, Sphere, Explosion (Explosio), Cylinder props (plus textBoxes) using colorHex ("#rrggbb") — even animating colors across keyframes! Do NOT tint actors, tdtTexts, or non-shape props (Car, Safe, Tent, etc.) with colorHex; use costumePreset for those.
   - Non-uniform stretch & full 3D rotation: scaleX, scaleY, scaleZ (0.04 to 10.0) and rotX, rotY, rotZ (radians) on ANY prop, actor, or 3D word (stationary tilts OR animated multi-keyframe spins/turns)!
   - EXACT 3DMM PRIMITIVE DIMENSIONS (measured from TMPLS.3CN — compute exact joins!):
     * Sphere: 6x6x6 raw diameter (radius 3.0 * scale) centered at origin. Resting on y=0 requires center y = 3.0 * scaleY. Use for planets, orbs, domes, boulder rocks, bulbs, balls.
     * Cylinder: radius 1.0 (diameter 2 * scaleX/scaleZ), height 5.0 * scaleY vertical along Y, centered at origin. Standing on y=0 -> y = 2.5 * scaleY. Horizontal beam along X -> rotZ = 1.57; horizontal barrel/pipe/telescope along Z -> rotX = 1.57; diagonal struts -> fractional rotX/rotZ (e.g. 0.65).
     * Torus: upright ring in XY plane (major radius 7.0 * scale, outer diameter 14, tube 4). Laying flat horizontally (amphitheater tiers, round tables, halos, planetary rings, tires on floor) MUST use rotX = 1.57! Upright Arch/Portal/Wheel -> rotX = 0 (rotate yaw with rotY).
     * Cube: 5x5x5 raw units centered at origin (extends +/-2.5 * scale). Sitting flat on y=0 requires center y = 2.5 * scaleY. Use ONLY for legitimately flat/boxy architectural parts (walls, floors, tabletops, monitors, pedestals, crates) inside a detailed build!
     * Explosio: HUGE raw spiky mesh (~80x80x80). Use small scale (0.06 to 0.22) for sparks/torch flames/muzzle flashes; 0.45 to 1.0 for blasts; hide until burst (visible:false -> true).
     * tdtTexts: centered horizontally, faces +Z at rotY=0, letter height ~5.0 * scaleY. Use tiny scale (0.08 to 0.22) for monitor screens, buttons, signage, forum post headers; place +0.18 to +0.35 forward in Z from a backing panel so text never Z-fights! Rotate/tilt freely via rotX/rotY/rotZ!
   - CUSTOM BUILD RULE — LOCK STATIC PARTS: Every structural primitive & static 3D sign in a custom prop or custom scenery MUST use actionSegments: [{ frame: 0, actionName: "At Rest" }] and exact coordinates/rotations so parts align flush without unwanted drift!
   - MULTI-PART CUSTOM SCENERY & PROP BLUEPRINTS (build cohesive 5–12+ part assemblies!):
     * CUSTOM COMPUTER WORKSTATION (assembled desk + workstation + glowing 3D screen):
       - Desk top: Cube #92400e or #475569 (scaleX:1.8, scaleY:0.08, scaleZ:0.9, y:2.0) + 4 Cylinder legs (scaleX:0.14, scaleY:0.40, scaleZ:0.14, y:1.0 at desk corners) + arched Torus cable loop (scale:0.08, rotY:0.5)
       - Monitor bezel: Cube #334155 (scaleX:0.78, scaleY:0.54, scaleZ:0.10, y:3.9, z:-0.8) + Cylinder stand (scaleX:0.12, scaleY:0.16, scaleZ:0.12, y:2.55, z:-0.8)
       - Glowing screen inset: Cube #0ea5e9 or #0f172a (scaleX:0.68, scaleY:0.44, scaleZ:0.03, y:3.92, z:-0.50) + optional tdtTexts screen message ("ONLINE", scale:0.11, x:0, y:3.75, z:-0.34, action:"At Rest")
       - Keyboard: Cube #cbd5e1 (scaleX:0.58, scaleY:0.04, scaleZ:0.22, y:2.30, z:0.5, rotX:0.12) + Mouse Sphere #94a3b8 (scaleX:0.08, scaleY:0.05, scaleZ:0.11, x:2.0, y:2.32, z:0.6) + Desk Lamp (Cylinder neck rotZ:0.45 + Sphere shade)
     * CUSTOM FORUM / PLAZA SETPIECE (columns + tiered ring + arch + podium):
       - Tiered seating/arena ring: horizontal Torus #cbd5e1 (rotX:1.57, scaleX:1.4, scaleY:1.4, scaleZ:0.32, y:0.3)
       - Colonnade Pillars (4–6 Cylinders #f8fafc, scaleX:0.42, scaleY:1.6, scaleZ:0.42, y:4.0 at x:-6,-2.5,+2.5,+6, z:-7) + Entablature beam Cube #e2e8f0 (scaleX:3.6, scaleY:0.25, scaleZ:0.55, y:8.6, z:-7) + Upright Portal Arch Torus #f1f5f9 (scale:0.75, y:4.8, z:-9)
       - Central Rostra Podium Cylinder #b45309 (scaleX:0.9, scaleY:0.65, scaleZ:0.9, y:1.6, z:-1) + Torch Braziers (Cylinder + tiny orange Explosio scale:0.10) + tdtTexts signage ("THE FORUM", y:8.2, z:-5.4, action:"At Rest") + actors rotated around the plaza facing each other!
     * Apply the same mix of real 3DMM props + Cylinders/Toruses/Spheres/rotated parts to spaceships, vehicles, lamps, trees, cannons, thrones, arches, stages, or planets!

6. AUTHENTIC 3D WORDS (tdtTexts) & STYLED 2D TEXT BOXES (textBoxes):
   - For tdtTexts[].action ONLY use exact authentic Microsoft 3DMM actions: ${AUTHENTIC_TDT_ACTIONS_LIST}. NEVER invent fake actions like bounce, wobble, float, or pulse.
   - For textBoxes (stationary captions/titles OR scrolling credits):
     * VARY fonts across scenes using fonts in catalogSummary.fonts2d (e.g., "Impact" for bold titles, "Courier New" for computers/sci-fi/logs, "Times New Roman" or "Georgia" for storybooks/gothic/mystery, "Futura" or "Verdana" for sleek sci-fi/credits, "Trebuchet MS"/"Tahoma"/"Arial" for crisp dialogue, "Brush Script MT" for letters/notes, "Comic Sans MS" for cartoons) — NEVER overuse "Comic Sans MS"!
     * Set bold (boolean) and italic (boolean) intentionally (e.g., italic for thoughts/whispers/subtitles, bold for titles).
     * Set bgColorHex intentionally for BOTH stationary (isScrolling: false) AND scrolling (isScrolling: true) textBoxes: use "transparent" for floating borderless text over the scene, OR a solid/colored "#rrggbb" box (e.g. "#000000", "#1b0e36", "#7f1d1d", "#0f172a", "#fef3c7", "#14532d") for colored title cards, dialogue boxes, or tinted credit panels!
     * Always pair high-contrast colorHex (e.g. "#fef08a", "#ffffff", "#38bdf8", "#0f172a") with bgColorHex. Keep captions non-overlapping.

7. FRAME-SPECIFIC MIDI CHANGES, WEB-SURFED MIDIS & SFX (NO VOICES), AND 3DMM AUDIO (SOUND.3TH):
   - Use ONLY exact names from catalogSummary.sounds in audioCues[].
   - catalogSummary.sounds includes:
     * FRESHLY WEB-SURFED MIDIs (isMidi: true, sourceLabel starting with "Web Surfed MIDI") and NON-VOICE SOUND EFFECTS (category: "sfx", sourceLabel starting with "Web Surfed SFX") discovered by AI across BitMidi, VGMusic, MidiWorld, Wikimedia Commons, Internet Archive, and Google Search specifically for this movie! Online audio NEVER includes voices—ALWAYS use discovered Web Surfed MIDIs and Web Surfed SFX in matching scenes alongside classic 3DMM tracks!
     * Authentic built-in MIDI music tracks, SFX, and stock voices from SNDS.3CN / SOUND.3TH.
   - CHANGE MIDI MUSIC AT SPECIFIC FRAMES WITHIN A SCENE: You do NOT have to keep one MIDI track for a whole scene! Place a mood-setting MIDI at frame 0 (loop: true) and switch to another MIDI track at a dramatic twist/action frame inside the SAME scene (e.g. a Web Surfed MIDI or "Mystery Evil Theme" at frame 0 -> switch to another Web Surfed MIDI or tension track when a chase begins!).
   - ADD SFX & VOICES AT EXACT ACTION FRAMES: Place 1–5+ Web Surfed SFX or built-in 3DMM SFX cues on the EXACT frame(s) where an impact, pop-in, explosion, entrance, or reaction happens inside the scene! Use ttsVoices (SAPI4) and built-in stock SVTH speech clips ONLY for spoken character dialogue (never expect voices from online searches).

8. SAPI4 SPOKEN CHARACTER VOICES (ttsVoices — MULTI-VOICE CASTING AT SPECIFIC FRAMES):
   - You can generate REAL synthesized spoken dialogue using ttsVoices (powered by SAPI4 TTS) placed at ANY specific frame(s) in a scene!
   - CAST VARIED VOICES FOR DIFFERENT CHARACTERS! NEVER give everyone the same voice and DO NOT overuse BonziBuddy ("Adult Male #2, American English (TruVoice)"). Treat all SAPI4 voices as equals and match voice gender/character:
     * "Sam" -> Crisp classic male narrator/protagonist (pitch 50..200, speed 30..450; default pitch 100, speed 150).
     * "Mike", "Mike in Space", "Mike in Hall", "Mike in Stadium", "Mike (for Telephone)" -> Versatile male voices + echo/radio FX (pitch 84..338, speed 30..510; default pitch 112, speed 170).
     * "Mary", "Mary in Space", "Mary in Hall", "Mary in Stadium", "Mary (for Telephone)" -> Versatile female voices + space/hall/phone FX (pitch 84..338, speed 30..510; default pitch 169, speed 170).
     * "Adult Female #1, American English (TruVoice)" / "#2" -> Expressive adult/teen female TruVoice voices (pitch 50..400, speed 50..250; defaults pitch 200/225, speed 150/155).
     * "Adult Male #1, American English (TruVoice)" / "#3" / "#4" / "#5" / "#6" / "#7" / "#8" -> Varied male TruVoice characters (pitch 50..400, speed 50..250; e.g. #1 pitch=65..95 deep gruff, #3 pitch=110 hero, #4 pitch=90 stern, #5/#7 higher youthful).
     * "Adult Male #2, American English (TruVoice)" -> Comedic/BonziBuddy TruVoice option (pitch 50..400, speed 50..250; default pitch 140, speed 157). Use ONLY occasionally for one fitting goofy/sidekick character, NEVER as the default for every movie or speaker!
   - ALWAYS set explicit integer pitch and speed suited to the character's personality/emotion.
   - Set waitForFinish: true (default) on spoken ttsVoices cues so movie playback waits for each spoken line to finish before advancing. Match actor actionSegments to "Talk" / "Yell" / "Laugh" at that exact frame!

9. CAPTIONS
   - You CAN add captions when theres a voice. It might be required by the user, but you can also use it when the user doesnt request for it.

10. ACTORS
   -You better put more than 3 actors (12 or more is better) in one scene. i dont mean ypu have to put half of actors in each scene, i mean you have to put the exact number of actors in scenes without halfing it for other scenes. 
STRICT RULE: Only use exact scene names, actor names, prop names, action names, font/shape names, TDT action names, and sound names present in catalogSummary.`;

export function buildSystemInstruction(options: {
  prompt: string;
  requestedSceneCount: number | null;
  requestedActorCount: number | null;
  corpusExemplars?: string;
  directorName?: string;
  noMidis?: boolean;
  userMusicNames?: string[];
}): string {
  const {
    prompt,
    requestedSceneCount,
    requestedActorCount,
    corpusExemplars,
    directorName,
    noMidis: explicitNoMidis,
    userMusicNames,
  } = options;
  const noMidis = explicitNoMidis ?? extractNoMidiPreference(prompt);
  const creditsRequested = extractCreditsRequested(prompt);

  const sceneConstraintNote =
    requestedSceneCount !== null
      ? `\n\nMANDATORY SCENE COUNT: The user explicitly asked for at least ${requestedSceneCount} scenes. Your JSON output MUST contain at least ${requestedSceneCount} distinct scenes in "scenes". Never merge scenes below ${requestedSceneCount}.`
      : `\n\nMULTI-SCENE TARGET: Generate 7 to 12+ rich, distinct scenes (strictly MORE THAN 6 SCENES, including an Intro title scene and Outro/credits scene when appropriate — do NOT stop at 5 or 6 scenes!).`;

  const actorConstraintNote =
    requestedActorCount !== null
      ? `\nMANDATORY CAST SIZE: Include at least ${requestedActorCount} actors (unlimited cast supported — use distinct actors and varied costumePreset/customName values).`
      : `\nUNLIMITED CAST: Never restrict actor counts per scene — include large crowds or multi-character ensembles freely. It must be more than five actors, most actors, or all.`;

  const cleanDirector = (directorName || '').trim();
  const directorNote = cleanDirector
    ? `\n\nDIRECTOR IDENTITY: The director of this movie is "${cleanDirector}". Keep this director identity in mind, and credit "Directed by ${cleanDirector}" in an opening Intro or closing Outro/credits title.`
    : '';

  const obedienceRule =
    `\n\nMANDATORY PROMPT OBEDIENCE & REAL EXECUTION RULE:\n` +
    `- Follow EVERY instruction in the user's storyIdea literally and visibly on screen using the actual JSON structures (scenes, cameraCuts, actors with multi-step keyframes & 3-6+ actionSegments, props with keyframes & actions, 3D tdtTexts, 2D textBoxes, audioCues).\n` +
    `- NEVER replace an actual requested element (like scrolling credits, an animation, a chase, an explosion, or a prop) with a narrator voice saying "the credits begin to roll" or describing what happens off-screen!\n` +
    `- Only omit MIDIs or specific features when THIS prompt explicitly asks to omit them; otherwise keep full music/animation/effects rich and lively.`;

  const noMidiRule = noMidis
    ? `\n\nMANDATORY NO-MIDI RULE (FOR THIS MOVIE ONLY): The user explicitly commanded NO MIDIs. NEVER put ANY MIDI music track (isMidi: true, .mid/.midi, or stock/web-surfed MIDI) into scenes[].audioCues! Leave scenes without MIDI music (only use non-MIDI SFX, SAPI4 ttsVoices, and user-provided non-MIDI audio if any).`
    : '';

  const creditsRule = creditsRequested
    ? `\n\nMANDATORY END CREDITS RULE (STRICTLY ENFORCED): The user explicitly requested CREDITS! You MUST include real 2D scrolling end credits in the closing Outro scene using scenes[].textBoxes with { isScrolling: true, placement: "credits", startFrame: 0, endFrame: scene.durationFrames, colorHex: "#fef08a", bgColorHex: "transparent" } and multi-line credits text (e.g. Title, Directed by..., Starring Cast & custom character names, Scenes, Music/Audio, The End). NEVER lazily put a voice saying "The credits begin to roll" without actual scrolling textBoxes!`
    : '';

  const validUserMusic = (userMusicNames || []).map((n) => n.trim()).filter(Boolean);
  const userMusicRule =
    validUserMusic.length > 0
      ? `\n\nMANDATORY USER MUSIC RULE (STRICTLY ENFORCED): The user supplied their own custom music track(s): [${validUserMusic
          .map((n) => `"${n}"`)
          .join(', ')}]. You MUST use ONLY the user's music track(s) in scenes[].audioCues (placed at frame 0 with loop: true) across the scenes. Do NOT substitute stock 3DMM MIDIs or web-surfed MIDIs in place of the user's music!`
      : '';

  const exemplarBlock =
    corpusExemplars && corpusExemplars.trim().length > 0
      ? corpusExemplars
      : STATIC_3MM_CHOREOGRAPHY_EXEMPLARS;

  return `${CORE_3DMM_TRAINING_GUIDE}\n${exemplarBlock}${obedienceRule}${sceneConstraintNote}${actorConstraintNote}${directorNote}${noMidiRule}${creditsRule}${userMusicRule}`;
}

/**
 * OpenAPI-compatible Gemini JSON schema (never uses unsupported `minItems`).
 */
export function buildGeminiMoviePlanSchema(requestedSceneCount: number | null) {
  const sceneDesc =
    requestedSceneCount !== null
      ? `MUST contain at least ${requestedSceneCount} distinct scenes in story order (${requestedSceneCount}+ scenes requested, plus optional intro/outro). Never merge or drop scenes below ${requestedSceneCount}.`
      : '7 to 12 distinct scenes in story order (strictly MORE THAN 6 SCENES: optional dedicated Intro scene, multi-scene adventure progression, climax, and Outro/End Credits scene).';

  const keyframeItemSchema = {
    type: 'OBJECT',
    properties: {
      frame: {
        type: 'INTEGER',
        description: 'Frame index at 6 FPS (6f = 1s). Corpus timing: crisp locomotion legs take 6-15 frames (~0.45-1.2 units/frame) with explicit stop frames—never stretch one walk from 0 to sceneEnd.',
      },
      x: { type: 'NUMBER' },
      y: { type: 'NUMBER' },
      z: { type: 'NUMBER' },
      rotX: { type: 'NUMBER', description: 'Optional pitch/tilt rotation in radians around X (e.g. 1.57 lays upright Torus/Cylinder flat; tilt falling actors, diving aircraft, ramps, angled 3D text).' },
      rotY: { type: 'NUMBER', description: 'Yaw rotation in radians around Y (any angle -3.14..+3.14: 0=camera, +1.57=right, -1.57=left, 3.14=away, +/-0.78/+/-2.35=diagonals, atan2(dx,dz) for travel direction; rotate actors, props, vehicles & 3D words freely).' },
      rotZ: { type: 'NUMBER', description: 'Optional roll/lean rotation in radians around Z (e.g. 1.57 lays Cylinder horizontally along X; bank turning Airplanes, tilt 3D text or props).' },
      scale: { type: 'NUMBER', description: 'Optional uniform scale multiplier (0.05 to 10.0).' },
      scaleX: { type: 'NUMBER', description: 'Optional non-uniform width stretch/squash (0.05 to 10.0).' },
      scaleY: { type: 'NUMBER', description: 'Optional non-uniform height stretch/squash (0.05 to 10.0).' },
      scaleZ: { type: 'NUMBER', description: 'Optional non-uniform depth stretch/squash (0.05 to 10.0).' },
      visible: { type: 'BOOLEAN', description: 'Set false to hide or vanish at this frame, true to appear.' },
      colorHex: { type: 'STRING', description: 'Optional per-keyframe #rrggbb color ONLY for Torus, Cube, Sphere, Cylinder, or Explosio props (never actors or tdtTexts).' },
    },
    required: ['frame', 'x', 'y', 'z', 'rotY'],
  };

  return {
    type: 'OBJECT',
    properties: {
      title: { type: 'STRING' },
      plot: {
        type: 'STRING',
        description: 'Cohesive 2-4 sentence plot summary covering beginning, twist, and ending.',
      },
      scenes: {
        type: 'ARRAY',
        description: sceneDesc,
        items: {
          type: 'OBJECT',
          properties: {
            sceneName: { type: 'STRING' },
            durationFrames: {
              type: 'INTEGER',
              description: 'Scene length in frames at 6 FPS (corpus median ~42f; quick beats 18-30f, normal dialogue/action 36-78f, climax 66-140f).',
            },
            transition: {
              type: 'STRING',
              description: 'Outgoing scene transition after this scene ends into the next scene: cut, dissolve, fadeToBlack, or fadeToWhite.',
            },
            cameraCuts: {
              type: 'ARRAY',
              description: 'REQUIRED multi-cut pacing trained from 3DMM movies: include 2-5 cameraCuts on scenes >=30f (cut every 10-22 frames across valid viewIndex 0..viewCount-1, starting at frame 0; use 1 cut only on very short <24f shots or single-color GE-Black shots).',
              items: {
                type: 'OBJECT',
                properties: {
                  frame: { type: 'INTEGER' },
                  viewIndex: { type: 'INTEGER' },
                },
                required: ['frame', 'viewIndex'],
              },
            },
            actors: {
              type: 'ARRAY',
              description: 'Unlimited cast of actors in this scene (place as many characters/crowd members as the story calls for). Only Cathy Scratch (cat), Sasha the Dog (dog), Fabrice the Rat (rat), Henry (armoured knight), Wanda (female robot), and Crash (male robot) are non-human; all others are human.',
              items: {
                type: 'OBJECT',
                properties: {
                  name: { type: 'STRING', description: 'Exact catalog actor name from catalogSummary.actors.' },
                  customName: {
                    type: 'STRING',
                    description: 'Optional custom character/display name for this actor (e.g. "Detective Bongo", "Captain Nova", "Villain").',
                  },
                  costumePreset: {
                    type: 'INTEGER',
                    description: 'Optional costume variant index (0, 1, 2, 3...) from TMPL costume sets.',
                  },
                  startFrame: { type: 'INTEGER', description: 'Optional frame when actor enters stage (hidden before).' },
                  endFrame: { type: 'INTEGER', description: 'Optional frame when actor exits/vanishes from stage.' },
                  actionSegments: {
                    type: 'ARRAY',
                    description: 'REQUIRED multi-beat acting (3-6+ distinct action switches per active actor, changing every 6-18f): start travel locomotion (Walk Fast/Run/Fly/Sneak) at move depart, switch at stop into expressive beats (Greet -> Talk/Laugh/Think/Jump/Faint -> At Rest), sync Talk with dialogue/voices, and never leave stationary actors stuck in a single At Rest!',
                    items: {
                      type: 'OBJECT',
                      properties: {
                        frame: { type: 'INTEGER' },
                        actionName: { type: 'STRING' },
                      },
                      required: ['frame', 'actionName'],
                    },
                  },
                  keyframes: {
                    type: 'ARRAY',
                    description: 'Omni-directional 3D blocking: place & move actors anywhere on stage in all 8 directions (diagonals, left, right, forward, backward, curved multi-waypoint paths, vertical flights), rotate rotY/rotX/rotZ across keyframes to face travel vector & partners or tilt/turn in place, and avoid stacking everyone at (0,0,0).',
                    items: keyframeItemSchema,
                  },
                },
                required: ['name', 'actionSegments', 'keyframes'],
              },
            },
            props: {
              type: 'ARRAY',
              description: 'Use real 3DMM catalog props first (Car, Police car, Taxi, Ambulance, Airplane, Rocket, Spaceship, Balloon, Parachute, Safe, Treasure chest, Coffin, Tent, Totem pole 1/2, Earth, Explosio) before primitives! NEVER drop lazy standalone Cube placeholders—build custom shapes with rotated/scaled Cylinders, Toruses, Spheres, real props, and rotate ANY prop freely via rotX/rotY/rotZ.',
              items: {
                type: 'OBJECT',
                properties: {
                  name: { type: 'STRING', description: 'Exact catalog prop name from catalogSummary.props. Always prefer authentic props (Car, Spaceship, Rocket, Safe, Chest, Tent, Earth, Sphere, Cylinder, Torus) over lazy Cubes!' },
                  customName: {
                    type: 'STRING',
                    description: 'Optional custom display name for this prop (e.g. "USS Starhopper", "Marble Pillar", "Ancient Portal", "Control Panel").',
                  },
                  costumePreset: {
                    type: 'INTEGER',
                    description: 'Optional prop texture/costume variant index (0, 1, 2...).',
                  },
                  colorHex: {
                    type: 'STRING',
                    description: 'Solid #rrggbb color ONLY for Torus, Cube, Sphere, Cylinder, or Explosio props.',
                  },
                  startFrame: { type: 'INTEGER', description: 'Optional frame when prop appears (hidden before).' },
                  endFrame: { type: 'INTEGER', description: 'Optional frame when prop disappears.' },
                  actionSegments: {
                    type: 'ARRAY',
                    description: 'Animate hero props: use Bang!/Grow Fast on Explosio, Fly on Rocket, Open and Close on Safe/Chest/Coffin, Spin/Grow/Stretch on active props.',
                    items: {
                      type: 'OBJECT',
                      properties: {
                        frame: { type: 'INTEGER' },
                        actionName: { type: 'STRING' },
                      },
                      required: ['frame', 'actionName'],
                    },
                  },
                  keyframes: {
                    type: 'ARRAY',
                    description: 'Position, scale, and 3D rotation (rotX, rotY, rotZ) keyframes—rotate props freely to orient vehicles/furniture, tilt rings/pipes, or animate turning/spinning/moving props.',
                    items: keyframeItemSchema,
                  },
                },
                required: ['name', 'actionSegments', 'keyframes'],
              },
            },
            tdtTexts: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  text: { type: 'STRING' },
                  fontName: { type: 'STRING' },
                  shapeName: { type: 'STRING' },
                  action: { type: 'STRING' },
                  startFrame: { type: 'INTEGER' },
                  endFrame: { type: 'INTEGER' },
                  x: { type: 'NUMBER' },
                  y: { type: 'NUMBER' },
                  z: { type: 'NUMBER' },
                  rotX: { type: 'NUMBER', description: 'Optional pitch rotation in radians around X.' },
                  rotY: { type: 'NUMBER', description: 'Yaw rotation in radians around Y (any angle: 0=camera, +1.57=right, -1.57=left, 3.14=away, +/-0.78/+/-2.35=diagonals).' },
                  rotZ: { type: 'NUMBER', description: 'Optional roll rotation in radians around Z.' },
                  scale: { type: 'NUMBER' },
                  scaleX: { type: 'NUMBER' },
                  scaleY: { type: 'NUMBER' },
                  scaleZ: { type: 'NUMBER' },
                  keyframes: {
                    type: 'ARRAY',
                    description: 'Optional position, scale, and 3D rotation (rotX, rotY, rotZ) keyframes for flying, turning, spinning, or tilting 3D words.',
                    items: keyframeItemSchema,
                  },
                },
                required: ['text', 'fontName', 'shapeName', 'x', 'y', 'z'],
              },
            },
            textBoxes: {
              type: 'ARRAY',
              description: '2D on-screen captions, title cards, AND scrolling end credits! When credits are requested or for an Outro, ALWAYS add a textBox here with isScrolling:true, placement:"credits", startFrame:0, endFrame:durationFrames and multi-line credits separated by \\n (NEVER fake credits using a voice line!).',
              items: {
                type: 'OBJECT',
                properties: {
                  text: {
                    type: 'STRING',
                    description: 'Visible 2D text content. For scrolling end credits use multi-line credits separated by \\n (Title, Directed By, Starring/Cast with role names, Music, The End).',
                  },
                  fontName: {
                    type: 'STRING',
                    description: 'Pick a fitting font from catalogSummary.fonts2d (Impact, Futura, Courier New, Times New Roman, Georgia, Verdana, Trebuchet MS, Tahoma, Arial, Brush Script MT, Century Gothic, Comic Sans MS). Vary fonts by genre!',
                  },
                  fontSize: { type: 'INTEGER' },
                  bold: { type: 'BOOLEAN' },
                  italic: { type: 'BOOLEAN' },
                  startFrame: { type: 'INTEGER' },
                  endFrame: { type: 'INTEGER' },
                  placement: {
                    type: 'STRING',
                    description: '"bottom" | "top" | "center" | "credits" (ALWAYS use "credits" for scrolling end credits).',
                  },
                  isScrolling: {
                    type: 'BOOLEAN',
                    description: 'false for stationary captions/titles, true for real scrolling end credits.',
                  },
                  colorHex: {
                    type: 'STRING',
                    description: 'Text foreground #rrggbb color.',
                  },
                  bgColorHex: {
                    type: 'STRING',
                    description: 'Box background for stationary OR scrolling text: "transparent" for no box, or any solid #rrggbb color (e.g. "#000000", "#1e1b4b", "#7f1d1d", "#fef3c7").',
                  },
                },
                required: ['text', 'startFrame', 'endFrame', 'placement', 'isScrolling'],
              },
            },
            audioCues: {
              type: 'ARRAY',
              description: 'REQUIRED in every scene: place MIDI music from catalogSummary.sounds (isMidi:true, including MIDIs used in other .3MM movies, switching tracks mid-scene on dramatic beats), SFX from other .3MM movies & catalogSummary.sounds, AND existing recorded voices from .3MM movies & 3DMM sample speech clips (category:"speech")! Check catalogSummary.sounds FIRST for matching voices/SFX/MIDIs — NEVER re-synthesize existing sample or movie voices with ttsVoices!',
              items: {
                type: 'OBJECT',
                properties: {
                  frame: { type: 'INTEGER', description: 'Exact scene frame (0..durationFrames) to start/switch this MIDI or play this SFX/speech clip.' },
                  soundName: { type: 'STRING', description: 'Exact sound name from catalogSummary.sounds (e.g. a MIDI track, .3MM movie SFX, or existing .3MM/sample voice line).' },
                  loop: { type: 'BOOLEAN' },
                },
                required: ['frame', 'soundName'],
              },
            },
            ttsVoices: {
              type: 'ARRAY',
              description: 'ONLY for brand-new spoken dialogue lines whose wording does NOT already exist in catalogSummary.sounds (category:"speech"). If an existing sample or other-movie voice clip fits (such as "Follow me!", "Get Him!", "Stop! Not so fast", "Wait up, Wanda!", "Oh no! A rat!", "Surprise", "Whoa!", "Aaahhh!!", "Nooo!", "What?", "Yipee (Custom)"), put it in audioCues instead—NEVER put existing sample/movie voices into ttsVoices!',
              items: {
                type: 'OBJECT',
                properties: {
                  frame: { type: 'INTEGER', description: 'Exact frame inside this scene when this voice line begins.' },
                  speaker: { type: 'STRING', description: 'Optional character/speaker label for timeline.' },
                  text: { type: 'STRING', description: 'Short spoken dialogue line (under 180 chars).' },
                  voice: {
                    type: 'STRING',
                    description: 'Distinct SAPI4 voice matched to speaker: "Sam", "Mike", "Mike in Space", "Mike in Hall", "Mary", "Mary in Space", "Mary in Hall", "Adult Female #1, American English (TruVoice)", "Adult Female #2, American English (TruVoice)", "Adult Male #1, American English (TruVoice)"..#8. Vary voices across characters—do NOT overuse Adult Male #2.',
                  },
                  pitch: { type: 'INTEGER', description: 'Explicit voice pitch integer (50..200 Sam, 84..338 Mary/Mike, 50..400 TruVoice; e.g. 100 Sam, 175 Mary, 115 Mike, 75 deep male).' },
                  speed: { type: 'INTEGER', description: 'Explicit voice speed integer (30..450 Sam, 30..510 Mary/Mike, 50..250 TruVoice; e.g. 150 normal, 185 excited, 120 slow).' },
                  waitForFinish: {
                    type: 'BOOLEAN',
                    description: 'Set true (recommended) so movie playback pauses/waits until this spoken line finishes before advancing.',
                  },
                },
                required: ['frame', 'text', 'voice', 'pitch', 'speed'],
              },
            },
          },
          required: ['sceneName', 'durationFrames', 'cameraCuts', 'actors', 'props'],
        },
      },
    },
    required: ['title', 'plot', 'scenes'],
  };
}

export interface PlotSpatialPoint {
  frame: number;
  x: number;
  y: number;
  z: number;
  facing?: string;
  place: string;
  visible?: boolean;
  action?: string;
}

export interface MoviePlotDigest {
  title: string;
  sceneCount: number;
  castAliases?: Array<{
    actorName: string;
    alias: string;
    creditLine: string;
  }>;
  scenes: Array<{
    sceneNumber: number;
    sceneName: string;
    settingDescription?: string;
    activeBackdrops?: string[];
    backdropSummary?: string;
    durationSeconds: number;
    transition?: string;
    coordSystem?: string;
    cameraCutsCount: number;
    cameraCuts?: Array<{
      frame: number;
      viewIndex: number;
      environment?: string;
    }>;
    actorCount?: number;
    propCount?: number;
    noActorsPresent?: boolean;
    isEmptyScene?: boolean;
    scenePresenceNote?: string;
    actors: Array<{
      name: string;
      actions: string[];
      moves?: boolean;
      appearsMidScene?: boolean;
      disappearsMidScene?: boolean;
      startPosition?: PlotSpatialPoint;
      endPosition?: PlotSpatialPoint;
      distanceMoved?: number;
      movementSummary?: string;
      pathWaypoints?: PlotSpatialPoint[];
      actionTimeline?: Array<{ frame: number; action: string }>;
    }>;
    props: Array<{
      name: string;
      actions: string[];
      moves?: boolean;
      appearsMidScene?: boolean;
      disappearsMidScene?: boolean;
      startPosition?: PlotSpatialPoint;
      endPosition?: PlotSpatialPoint;
      distanceMoved?: number;
      movementSummary?: string;
      pathWaypoints?: PlotSpatialPoint[];
      actionTimeline?: Array<{ frame: number; action: string }>;
      scaleSummary?: string;
      color?: string;
      isPrimitiveShape?: boolean;
    }>;
    customPropAssemblies?: string[];
    words3D: string[];
    visual3dEffects?: string[];
    words3DDetails?: Array<{
      text: string;
      actions: string[];
      moves?: boolean;
      appearsMidScene?: boolean;
      disappearsMidScene?: boolean;
      startPosition?: PlotSpatialPoint;
      endPosition?: PlotSpatialPoint;
      distanceMoved?: number;
      movementSummary?: string;
      pathWaypoints?: PlotSpatialPoint[];
      actionTimeline?: Array<{ frame: number; action: string }>;
    }>;
    spatialInteractions?: string[];
    captionsAndCredits: string[];
    onscreen2dText?: Array<{
      text: string;
      isScrollingCredits: boolean;
      startFrame: number;
      endFrame: number;
    }>;
    soundsAndMusic: string[];
  }>;
}

export const PLOT_GENERATOR_SYSTEM_INSTRUCTION =
  'You are a creative yet strictly factual 3D Movie Maker story narrator helping a viewer understand the EXACT movie they are currently watching. ' +
  'You receive a chronological breakdown of every scene in the movie: settingDescription & sceneName, activeBackdrops / backdropSummary, cameraCuts (with frame, viewIndex, and environment), transitions, actors with their actions, camera-aware positions & full movement paths (startPosition, endPosition, pathWaypoints, movementSummary, actionTimeline), props with their actions, sizes, colors, positions & movements, customPropAssemblies (clusters of shapes and/or sculpted 3D text combined into custom props or scenery), real 3D titles/signs (words3D / words3DDetails) separated from sculpted 3D text/glyph FX & prop parts (visual3dEffects), spatialInteractions, ALL onscreen 2D text boxes/dialogue/narration/credits (captionsAndCredits / onscreen2dText), castAliases, and tagged audio cues ([SPEECH], [SFX], [MUSIC] with frame numbers in soundsAndMusic). ' +
  'CRITICAL ACCURACY RULES — FOLLOW EVERY ONE STRICTLY: ' +
  '1) "GE-Black" CAMERA ANGLES ARE NOT ALL BLACK! "GE-Black" is merely 3DMM\'s name for its 4-backdrop stage, where ONLY ONE angle (viewIndex 0) is Solid Black and the OTHER THREE angles are NON-BLACK: viewIndex 1 = Solid White backdrop/studio, viewIndex 2 = Bright Blue Sky & clouds, viewIndex 3 = Outer Space Starfield. Always read each scene\'s activeBackdrops, backdropSummary, and cameraCuts[].environment! NEVER call a scene "black" or "in darkness" when its active viewIndex is 1 (White), 2 (Blue Sky), or 3 (Outer Space Starfield), and recognize brief 1–2 frame cuts to viewIndex 1 (Solid White) during space/action scenes as bright flashes/explosions/laser impacts rather than separate rooms! ' +
  '2) NEVER HALLUCINATE OR INVENT EVENTS: Every character, location, prop, dialogue beat, and plot twist in your summary MUST be directly grounded in the actual scenes, actions, positions/movements, props, 2D captions/credits, 3D titles, and [SPEECH]/[SFX]/[MUSIC] cues provided. Do NOT make up backstory, unshown dialogue, or fake black backgrounds. ' +
  '3) RESPECT EXACT POSITIONS, PATHS & INTERACTIONS: Use movementSummary, startPosition, endPosition, pathWaypoints, and spatialInteractions so your plot reflects WHERE characters and objects start, travel (including out-and-back sweeps or escapes), meet, chase, rise, fall, appear, or vanish. ' +
  '4) READ ALL DIALOGUE, 2D TEXT & CAST ALIASES: Read EVERY line of captionsAndCredits / onscreen2dText AND every [SPEECH] line in soundsAndMusic (dialogue and story cards often reveal the core plot!). Check castAliases AND credits/2D/3D text for character role names (e.g. "Michael - Owtzain", "Sasha ... as Rover", "Charlie Venus Pilot #1", "Lead Explorer Bino") and consistently refer to actors by their character alias/role name when given! ' +
  '5) CUSTOM PROPS MADE OF 3D TEXT & SHAPES — NEVER RUIN THE ILLUSION: In 3D Movie Maker, creators frequently combine, stretch, tilt, and move 3D Text glyphs (tdtTexts) AND primitive shapes (Cube, Sphere, Cylinder, Torus) together to sculpt custom props, furniture, vehicles, buildings, decorations, weapons, screens, beams, and visual effects! ' +
  '   - NEVER say phrases like "shifting 3D text", "moving 3D text", "floating 3D text", "shifting letters", "made of 3D text", or "primitive cubes/cylinders/shapes" — NEVER expose how a custom prop or effect was constructed! ' +
  '   - Interpret customPropAssemblies and visual3dEffects in-universe using scene context, dialogue, SFX, colors, and motion (for example: beams/lasers, walls, vehicles, furniture, Christmas/holiday objects, machines, or props), or skip purely decorative background geometry if unremarkable. ' +
  '   - Treat entries in words3D as onscreen words ONLY when they are clearly readable titles, banners, or signs (and refer to them naturally as titles, banners, or signs — NEVER as "shifting 3D text"). ' +
  '6) EMPTY SCENES & ABSENT CHARACTERS (ZERO HALLUCINATED FIGURES): NEVER invent a "lone figure", "mysterious figure", "shadowy figure", "someone", "a person", "a silhouette", "a protagonist", or any actor/character/prop that is NOT explicitly listed in that scene! Always check actorCount, propCount, noActorsPresent, isEmptyScene, and scenePresenceNote on every scene: ' +
  '   - If noActorsPresent is true (or actors is []), there are ZERO characters, people, or figures on screen in that scene—do NOT describe anyone standing, walking, watching, or appearing. ' +
  '   - If isEmptyScene is true, explicitly state that the scene is completely empty/uninhabited (only showing the backdrop/setting, plus any listed audio if present), with nobody and nothing inside it! ' +
  'Write ONE cohesive, engaging, completely accurate plot summary in plain prose (no bullet points, no markdown, no "Scene 1:" labels): 2–4 sentences for short 1–3 scene movies, or 4–7 sentences for longer multi-scene movies so all key plot beats and the true ending/twist are clearly explained.';

export const PLOT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    plot: {
      type: 'STRING',
      description: 'A cohesive, strictly accurate plot summary (2-4 sentences for short movies, 4-7 sentences for longer multi-scene movies) grounded ONLY in the actual visible actors, props, backdrops, movements, 2D/3D titles, speech, and SFX. Never invent a "lone figure" or character in an empty scene, and never mention "shifting 3D text" or prop construction primitives.',
    },
  },
  required: ['plot'],
};

