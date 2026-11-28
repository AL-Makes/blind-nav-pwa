export type Intent =
  | { kind: 'find'; target: string; speech: string }
  | { kind: 'walk'; speech: string }
  | { kind: 'pause'; speech: string }
  | { kind: 'help'; speech: string }
  | { kind: 'unknown'; speech: string };

const WALK_SPEECH =
  'Path guard on. One buzz, veer right. Two buzzes, veer left. Rapid buzzing means stop.';

export const HELP_SPEECH =
  'Hold the screen and say what you want to find, like: find my keys. ' +
  'Tap once to hear the current instruction. Double tap, or tap with two fingers, to pause or resume. ' +
  'Triple tap, or tap with three fingers, to go back to walking. ' +
  'One buzz means go right, two buzzes means go left, three means grab it, rapid buzzing means stop.';

const HELP = /^(?:help|instructions|what can i (?:do|say)|how does (?:this|it) work)$/;

const FILLER =
  /\b(?:(?:i am|i'm|im) (?:trying|going|looking) to|trying to|i need to|i want to|i'd like to|i would like to|help me|can you|could you|would you|please|let me|hey|okay|ok)\b/g;

const PAUSE =
  /^(?:pause|stop|quiet|be quiet|mute|sleep|hold on|wait)(?: (?:it|now|guidance|navigation|guiding|talking|for now))*$/;

const WALK_START =
  /^(?:resume|continue|unpause|wake up|start|done|finished|got it|cancel|never ?mind|reset|default)\b/;

const WALK_WORDS =
  /\b(?:walk|walking|navigate|navigation|path ?finding|path|obstacles?|sidewalk|street|hallway|go forward|move forward)\b/;

const FIND =
  /\b(?:pick up|pickup|pick|grab|find|locate|reach for|reach|get|fetch|take|hold|touch|look for|looking for|search for|where did i (?:put|leave|drop)|where (?:is|are)|where's|wheres|i dropped|i lost|dropped|lost|i need|i want|hand me|show me)\b(.*)$/;

const LEADING = /^(?:me|for|up|a|an|the|my|some|this|that|these|those|your|our|his|her|their|pair of|set of|bunch of|piece of)\s+/;

const TRAILING =
  /\s(?:on|in|at|near|by|from|off|over|under|inside|behind|beside|next to|around|that|which|please|for me|right now|now|again|real quick)\b.*$/;

const PRONOUN = /^(?:it|them|one|something|anything|to|up)\b/;

const JUNK = new Set([
  'hello', 'hi', 'hey', 'yes', 'no', 'yeah', 'yep', 'nope', 'thanks', 'thank you',
  'what', 'huh', 'um', 'uh', 'hmm', 'test', 'testing',
]);

function normalize(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9' -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanObject(raw: string): string | null {
  let s = ` ${raw.trim()}`.replace(TRAILING, '').trim();
  while (LEADING.test(s)) s = s.replace(LEADING, '');
  s = s.trim();
  if (!s || !/[a-z]/.test(s) || PRONOUN.test(s) || s.split(' ').length > 4) return null;
  return s;
}

const find = (target: string): Intent => ({
  kind: 'find',
  target,
  speech: `Looking for ${target}. One buzz means move right, two buzzes means move left.`,
});

/**
 * Turns free speech into a command. Any object name is accepted as a find target;
 * misheard speech returns 'unknown' so it never silently changes the current mode.
 */
export function parseIntent(raw: string): Intent {
  const text = normalize(raw);
  if (!text) return { kind: 'walk', speech: WALK_SPEECH };

  const core = text.replace(FILLER, ' ').replace(/\s+/g, ' ').trim();

  if (HELP.test(core) || (!core && /\bhelp\b/.test(text))) {
    return { kind: 'help', speech: HELP_SPEECH };
  }
  if (PAUSE.test(core)) {
    return { kind: 'pause', speech: 'Paused. Double tap to resume.' };
  }
  if (WALK_START.test(core)) {
    return { kind: 'walk', speech: WALK_SPEECH };
  }

  const match = FIND.exec(core);
  if (match) {
    const target = cleanObject(match[1]);
    if (target) return find(target);
  }

  if (WALK_WORDS.test(core)) {
    return { kind: 'walk', speech: WALK_SPEECH };
  }

  if (!match && core.split(' ').length <= 3 && !JUNK.has(core)) {
    const target = cleanObject(core);
    if (target) return find(target);
  }

  return {
    kind: 'unknown',
    speech: "Sorry, I didn't catch that. Hold the screen and say what you want to find.",
  };
}
