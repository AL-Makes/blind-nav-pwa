export type GuidanceMode = 'idle' | 'reach' | 'walk';

export interface ParsedVoiceIntent {
  mode: GuidanceMode;
  targetObject: string | null;
  displayLabel: string;
  spokenConfirmation: string;
  rawTranscript: string;
}

/**
 * Broad synonym dictionary mapping everyday spoken objects to COCO classes
 * when a direct neural match exists; any object NOT in this list is still
 * accepted as an open-vocabulary target and located via salient foreground object detection!
 */
export const COCO_SYNONYM_MAP: Record<string, string> = {
  fork: 'fork',
  forks: 'fork',
  silverware: 'fork',
  utensil: 'fork',
  cutlery: 'fork',
  spoon: 'spoon',
  spoons: 'spoon',
  teaspoon: 'spoon',
  tablespoon: 'spoon',
  knife: 'knife',
  knives: 'knife',
  blade: 'knife',
  cup: 'cup',
  cups: 'cup',
  mug: 'cup',
  coffee: 'cup',
  tea: 'cup',
  glass: 'wine glass',
  tumbler: 'cup',
  drink: 'cup',
  can: 'cup',
  bottle: 'bottle',
  'water bottle': 'bottle',
  water: 'bottle',
  soda: 'bottle',
  flask: 'bottle',
  thermos: 'bottle',
  medicine: 'bottle',
  pill: 'bottle',
  bowl: 'bowl',
  plate: 'bowl',
  dish: 'bowl',
  phone: 'cell phone',
  'cell phone': 'cell phone',
  iphone: 'cell phone',
  smartphone: 'cell phone',
  mobile: 'cell phone',
  remote: 'remote',
  controller: 'remote',
  chair: 'chair',
  seat: 'chair',
  stool: 'chair',
  couch: 'couch',
  sofa: 'couch',
  bench: 'bench',
  table: 'dining table',
  desk: 'dining table',
  backpack: 'backpack',
  bag: 'handbag',
  purse: 'handbag',
  handbag: 'handbag',
  wallet: 'handbag',
  pouch: 'handbag',
  suitcase: 'suitcase',
  luggage: 'suitcase',
  umbrella: 'umbrella',
  cane: 'umbrella',
  book: 'book',
  notebook: 'book',
  magazine: 'book',
  paper: 'book',
  laptop: 'laptop',
  computer: 'laptop',
  macbook: 'laptop',
  keyboard: 'keyboard',
  mouse: 'mouse',
  scissors: 'scissors',
  toothbrush: 'toothbrush',
  clock: 'clock',
  watch: 'clock',
  vase: 'vase',
  plant: 'potted plant',
  apple: 'apple',
  banana: 'banana',
  orange: 'orange',
  sandwich: 'sandwich',
  food: 'bowl',
  snack: 'bowl',
};

const WALK_KEYWORDS = [
  'walk',
  'walking',
  'navigate',
  'navigation',
  'obstacle',
  'obstacles',
  'path',
  'corridor',
  'street',
  'sidewalk',
  'hallway',
  'guide me forward',
  'move forward',
];

const STOP_KEYWORDS = [
  'stop',
  'pause',
  'idle',
  'turn off',
  'quiet',
  'sleep',
  'mute',
];

const WALK_DEFAULT_RESET_KEYWORDS = [
  'done',
  'finished',
  'got it',
  'cancel',
  'reset',
  'default',
  'back to walking',
  'resume walking',
  'path finding',
  'pathfinding',
];

const RESUME_KEYWORDS = ['resume', 'start', 'continue', 'unpause', 'wake up'];

/**
 * Open-ended natural language voice parser.
 * Understands ANY object the user wants to locate or pick up:
 * - "I am trying to pick up a fork" -> target: 'fork'
 * - "Where did I put my keys" -> target: 'keys'
 * - "Help me find my glasses" -> target: 'glasses'
 * - "Grab the doorknob" -> target: 'doorknob'
 * - "Done" / "Walk mode" -> returns to default Path Finding & Obstruction Avoidance
 * - "Pause" / "Stop" -> pauses haptics
 */
export function parseVoiceIntent(transcript: string): ParsedVoiceIntent {
  const cleaned = transcript
    .trim()
    .toLowerCase()
    .replace(/[.?!,;]+$/g, '');

  if (
    !cleaned ||
    WALK_DEFAULT_RESET_KEYWORDS.some((kw) => cleaned === kw || cleaned.includes(kw)) ||
    RESUME_KEYWORDS.some((kw) => cleaned === kw)
  ) {
    return {
      mode: 'walk',
      targetObject: null,
      displayLabel: 'Default Path & Hazard Guard',
      spokenConfirmation:
        'Default path finding active. 1 vibrate steers right, 2 vibrates steers left, rapid alarm means stop immediately.',
      rawTranscript: transcript || 'Default Path Finding',
    };
  }

  // Explicit pause/stop commands
  if (
    STOP_KEYWORDS.some(
      (kw) => cleaned === kw || cleaned.startsWith(`${kw} `) || cleaned.endsWith(` ${kw}`)
    )
  ) {
    return {
      mode: 'idle',
      targetObject: null,
      displayLabel: 'Paused',
      spokenConfirmation: 'Navigation paused. Tap resume or speak a command anytime.',
      rawTranscript: transcript,
    };
  }

  // Check walking / obstacle avoidance intent (if not asking to pick up something)
  const hasReachVerb =
    /\b(pick up|pickup|grab|find|reach|locate|where is|where are|look for|looking for|get|touch|take|hold|dropped|lost|search for)\b/i.test(
      cleaned
    );

  if (!hasReachVerb && WALK_KEYWORDS.some((kw) => cleaned.includes(kw))) {
    return {
      mode: 'walk',
      targetObject: null,
      displayLabel: 'Walking Obstacle Guide',
      spokenConfirmation:
        'Walking obstacle mode active. 1 vibrate steers right, 2 vibrates steers left.',
      rawTranscript: transcript,
    };
  }

  // Extract open-ended target object from natural spoken phrases:
  // e.g. "I am trying to pick up a fork", "where did I put my keys on the counter", "where is the doorknob"
  const extractionPatterns = [
    /(?:trying to|want to|need to|help me|can you|please)?\s*(?:pick up|pickup|grab|find|reach for|reach|locate|where did i (?:put|leave|drop)|where (?:is|are|can i find)|where's|look for|looking for|get|touch|take|hold|dropped|lost|search for|i need)\s+(?:a|an|the|my|some|this|that|those|these)?\s*([a-z0-9\s-]{2,30}?)(?:\s+(?:on|in|at|near|by|from|off|over|please|right now|for me)\b.*)?$/i,
    /^(?:a|an|the|my)?\s*([a-z0-9\s-]{2,25})$/i,
  ];

  for (const regex of extractionPatterns) {
    const match = cleaned.match(regex);
    if (match && match[1]) {
      const spokenItem = match[1]
        .trim()
        .replace(/^(a|an|the|my|some)\s+/i, '')
        .trim();

      if (spokenItem && !WALK_KEYWORDS.includes(spokenItem)) {
        const displayLabel = spokenItem.charAt(0).toUpperCase() + spokenItem.slice(1);
        return {
          mode: 'reach',
          targetObject: spokenItem.toLowerCase(),
          displayLabel,
          spokenConfirmation: `Scanning for ${spokenItem}. 1 vibrate means move right, 2 vibrates means move left.`,
          rawTranscript: transcript,
        };
      }
    }
  }

  // Fallback if sentence structure was unusual: check if any known object word appears anywhere
  for (const [word] of Object.entries(COCO_SYNONYM_MAP)) {
    const pattern = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (pattern.test(cleaned)) {
      const displayLabel = word.charAt(0).toUpperCase() + word.slice(1);
      return {
        mode: 'reach',
        targetObject: word.toLowerCase(),
        displayLabel,
        spokenConfirmation: `Scanning for ${word}. 1 vibrate means move right, 2 vibrates means move left.`,
        rawTranscript: transcript,
      };
    }
  }

  return {
    mode: 'walk',
    targetObject: null,
    displayLabel: 'Default Path & Hazard Guard',
    spokenConfirmation:
      'Default path finding active. Say what you want to pick up anytime, for example: I am trying to pick up a fork.',
    rawTranscript: transcript,
  };
}

export function speakFeedback(text: string, priority: 'polite' | 'assertive' = 'assertive'): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    if (priority === 'assertive') {
      window.speechSynthesis.cancel();
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.08;
    utterance.pitch = 1.0;
    utterance.volume = 1.0;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore TTS errors on restricted browsers
  }
}
