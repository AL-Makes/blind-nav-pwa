export const COCO_CLASSES = [
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat',
  'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat', 'dog',
  'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack', 'umbrella',
  'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard', 'sports ball', 'kite',
  'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket', 'bottle',
  'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple', 'sandwich', 'orange',
  'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair', 'couch', 'potted plant',
  'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse', 'remote', 'keyboard', 'cell phone',
  'microwave', 'oven', 'toaster', 'sink', 'refrigerator', 'book', 'clock', 'vase', 'scissors',
  'teddy bear', 'hair drier', 'toothbrush',
] as const;

export type CocoClass = (typeof COCO_CLASSES)[number];
const COCO = new Set<string>(COCO_CLASSES);

/** Spoken words -> COCO class. */
const SYNONYMS: Record<string, CocoClass> = {
  mug: 'cup', glass: 'cup', tumbler: 'cup', coffee: 'cup', tea: 'cup', 'coffee cup': 'cup',
  'water bottle': 'bottle', water: 'bottle', soda: 'bottle', beer: 'bottle', can: 'bottle', drink: 'bottle',
  wine: 'wine glass', 'wineglass': 'wine glass',
  phone: 'cell phone', iphone: 'cell phone', mobile: 'cell phone', smartphone: 'cell phone', cellphone: 'cell phone',
  plate: 'bowl', dish: 'bowl', 'cereal bowl': 'bowl',
  sofa: 'couch', settee: 'couch',
  table: 'dining table', desk: 'dining table', 'kitchen table': 'dining table',
  seat: 'chair', stool: 'chair',
  television: 'tv', monitor: 'tv', screen: 'tv',
  computer: 'laptop', notebook: 'laptop', macbook: 'laptop',
  controller: 'remote', 'remote control': 'remote', clicker: 'remote',
  bag: 'handbag', purse: 'handbag', 'hand bag': 'handbag', rucksack: 'backpack', 'back pack': 'backpack',
  luggage: 'suitcase',
  ball: 'sports ball', football: 'sports ball', basketball: 'sports ball', 'soccer ball': 'sports ball',
  fridge: 'refrigerator',
  plant: 'potted plant', flower: 'vase', flowers: 'vase',
  doughnut: 'donut', 'hot dog': 'hot dog', hotdog: 'hot dog',
  teddy: 'teddy bear', 'stuffed animal': 'teddy bear',
  'hair dryer': 'hair drier', 'hairdryer': 'hair drier',
  bike: 'bicycle', motorbike: 'motorcycle', 'scooter': 'motorcycle',
  puppy: 'dog', kitten: 'cat', kitty: 'cat',
  man: 'person', woman: 'person', someone: 'person', people: 'person', child: 'person', kid: 'person',
  'tooth brush': 'toothbrush', blade: 'knife',
  watch: 'clock', 'magazine': 'book',
};

/** Unknown words that would be wrongly mapped by naive matching. */
const NOT_COCO = new Set(['glasses', 'sunglasses', 'eyeglasses', 'spectacles', 'keys', 'key', 'wallet']);

/** Visually similar classes accepted as a tentative match. */
const RELATED: Partial<Record<CocoClass, CocoClass[]>> = {
  cup: ['wine glass', 'bottle', 'bowl', 'vase'],
  'wine glass': ['cup', 'bottle', 'vase'],
  bottle: ['cup', 'vase', 'wine glass'],
  bowl: ['cup'],
  fork: ['spoon', 'knife', 'toothbrush'],
  spoon: ['fork', 'knife', 'toothbrush'],
  knife: ['fork', 'spoon', 'scissors'],
  'cell phone': ['remote'],
  remote: ['cell phone'],
  laptop: ['keyboard', 'tv'],
  handbag: ['backpack', 'suitcase'],
  backpack: ['handbag', 'suitcase'],
  apple: ['orange'],
  orange: ['apple'],
  couch: ['chair', 'bed'],
  chair: ['couch', 'bench'],
};

export const OBSTACLE_CLASSES = new Set<string>([
  'person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck', 'train', 'fire hydrant', 'stop sign',
  'parking meter', 'bench', 'chair', 'couch', 'potted plant', 'bed', 'dining table', 'toilet',
  'suitcase', 'refrigerator', 'dog', 'cat', 'horse', 'cow', 'umbrella', 'tv', 'oven', 'sink',
]);

export const TRAFFIC_CLASSES = new Set<string>(['car', 'bus', 'truck', 'motorcycle', 'train', 'bicycle']);

export interface ResolvedTarget {
  /** Name to speak/display. */
  label: string;
  /** Exact COCO class, or null when only a saliency search is possible. */
  coco: CocoClass | null;
  related: CocoClass[];
}

const singular = (w: string) =>
  w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.endsWith('ches') || w.endsWith('shes') || w.endsWith('xes') ? w.slice(0, -2) : w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;

function lookup(phrase: string): CocoClass | null {
  if (NOT_COCO.has(phrase)) return null;
  if (COCO.has(phrase)) return phrase as CocoClass;
  if (SYNONYMS[phrase]) return SYNONYMS[phrase];
  const s = singular(phrase);
  if (NOT_COCO.has(s)) return null;
  if (COCO.has(s)) return s as CocoClass;
  return SYNONYMS[s] ?? null;
}

/** Map any spoken object name onto the detector's vocabulary where possible. */
export function resolveTarget(spoken: string): ResolvedTarget {
  const label = spoken.trim().toLowerCase();
  const words = label.split(/\s+/);
  if (words.some((w) => NOT_COCO.has(w))) return { label, coco: null, related: [] };

  let coco = lookup(label);
  // "red coffee mug" -> try trailing phrases first ("coffee mug", "mug"), the head noun is last in English.
  for (let i = 1; !coco && i < words.length; i++) coco = lookup(words.slice(i).join(' '));
  for (let i = words.length - 1; !coco && i >= 0; i--) coco = lookup(words[i]);

  return { label, coco, related: coco ? RELATED[coco] ?? [] : [] };
}
