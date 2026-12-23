import type { FrontKind } from './facadeArt.ts';
import type { LandmarkKind } from './landmarks.ts';
import type { Emblem, SignDesign, SignSpec } from './shopSigns.ts';
import type { LotStyle } from './lotStyles.ts';

// What's known about how the streets look: board colours of businesses that are on the
// map, and the types for what each town's own file (streetsSs15.ts and the others) says
// about its rows, landmarks and shops. All of it was read off openly licensed street
// photos (KartaView contributors, CC BY-SA 4.0, mostly from mid-2020); where the map
// and a photo disagree about who trades somewhere, the map wins. Looks only: the map
// data, and what the game does with it, is untouched.

export interface ShopLook {
  bg: string;
  fg: string;
  accent?: string;
  design?: SignDesign;
  emblem?: Emblem;
  tag?: string;
  zh?: string;
  front?: FrontKind;
  style?: LotStyle;
  wall?: string;
  /** A second sign standing out from the wall. */
  blade?: 'round' | 'upright';
}

const L = (bg: string, fg: string, more: Omit<ShopLook, 'bg' | 'fg'> = {}): ShopLook => ({ bg, fg, ...more });

/** Matched against the start of a business's name, ignoring case. */
const KNOWN: [string, ShopLook][] = [
  // chemists and clinics
  ['watsons', L('#00857c', '#ffffff', { front: 'pharmacy' })],
  ['guardian', L('#f58220', '#ffffff', { front: 'pharmacy' })],
  ['caring', L('#ffffff', '#d6001c', { emblem: 'cross', front: 'pharmacy' })],
  ['big pharmacy', L('#d3222a', '#ffffff', { emblem: 'cross', front: 'pharmacy' })],
  ['aa pharmacy', L('#ffffff', '#0a7d4b', { emblem: 'cross', front: 'pharmacy' })],
  ['farmasi newton', L('#1f7a42', '#ffffff', { emblem: 'cross', front: 'pharmacy' })],
  ['farmasi', L('#1d4fa3', '#ffffff', { emblem: 'cross', front: 'pharmacy' })],
  ['eu yan sang', L('#7a1420', '#f0d79a', { zh: '余仁生', design: 'serif', front: 'pharmacy' })],
  ['klinik mediviron', L('#1d4fa3', '#ffffff', { emblem: 'cross', front: 'clinic' })],
  // convenience stores and supermarkets
  ['7-eleven', L('#ffffff', '#0b7a43', { accent: '#e4502b', design: 'stripes', front: 'mart' })],
  ['99 speedmart', L('#1d5a36', '#ffd200', { accent: '#e2231a', design: 'band', front: 'mart' })],
  ['kk super', L('#e8442a', '#ffffff', { accent: '#2f9e4f', design: 'stripes', front: 'mart' })],
  ['familymart', L('#ffffff', '#0067b1', { accent: '#00a94f', design: 'stripes', front: 'mart' })],
  ['mynews', L('#e2231a', '#ffffff', { front: 'mart' })],
  ['cu', L('#5b2d8e', '#c9f000', { front: 'mart' })],
  ['jaya grocer', L('#c8102e', '#ffffff', { front: 'mart' })],
  ['mr.diy', L('#ffd100', '#141414', { front: 'mart' })],
  ['dt mart', L('#f4f3ee', '#c8232b', { front: 'mart' })],
  // banks
  ['maybank', L('#ffc83d', '#141414', { emblem: 'bank', front: 'bank' })],
  ['cimb', L('#c8102e', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['rhb', L('#0067b1', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['public bank', L('#dfe3e6', '#c8102e', { emblem: 'bank', front: 'bank', style: 'modern', wall: '#cfd5d9' })],
  ['affin', L('#f4f6f8', '#0a3a82', { emblem: 'bank', front: 'bank' })],
  ['bank simpanan', L('#1f8a9a', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['ambank', L('#e2231a', '#ffd100', { emblem: 'bank', front: 'bank' })],
  ['hong leong', L('#0a2f6b', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['bank islam', L('#8f949a', '#8a1530', { emblem: 'bank', front: 'bank', wall: '#efeeea' })],
  ['hsbc', L('#ffffff', '#db0011', { emblem: 'bank', front: 'bank', wall: '#f0efeb' })],
  ['ocbc', L('#d3222a', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['kwsp', L('#f4f5f6', '#c8232b', { front: 'office' })],
  // food and drink
  ['mcdonald', L('#1b1b1b', '#ffffff', { accent: '#ffc72c', design: 'band', front: 'eatery', style: 'dark', wall: '#2f2d2b' })],
  ['kfc', L('#c8102e', '#ffffff', { front: 'eatery' })],
  ['texas chicken', L('#8a1c1c', '#f7d04a', { front: 'eatery' })],
  ['pizza hut', L('#e31837', '#ffffff', { front: 'eatery' })],
  ['domino', L('#006491', '#ffffff', { accent: '#e31837', design: 'band', front: 'eatery' })],
  ['us pizza', L('#d8232a', '#ffffff', { front: 'eatery' })],
  ['subway', L('#0b5c3b', '#ffffff', { accent: '#ffc20d', design: 'band', front: 'eatery' })],
  ['a&w', L('#e8641b', '#ffffff', { front: 'eatery' })],
  ['burger king', L('#f5ebdc', '#c8102e', { front: 'eatery' })],
  ['starbucks', L('#1e1c1a', '#ffffff', { accent: '#0f7a4f', emblem: 'cup', front: 'cafe', blade: 'round' })],
  ['zus coffee', L('#0a2a66', '#ffffff', { emblem: 'cup', front: 'cafe' })],
  ['gigi coffee', L('#1f6f4a', '#ffffff', { emblem: 'cup', front: 'cafe' })],
  ['oldtown', L('#4a2a1a', '#e6c070', { zh: '旧街场白咖啡', design: 'serif', front: 'cafe' })],
  ['tealive', L('#5b2d8e', '#ffffff', { emblem: 'cup', front: 'cafe' })],
  ['mixue', L('#e2231a', '#ffffff', { zh: '蜜雪冰城', front: 'cafe', blade: 'round' })],
  ['nasi kandar pelita', L('#16245c', '#e9c257', { design: 'serif', tag: '24 JAM', front: 'eatery' })],
  ['pelita', L('#16245c', '#e9c257', { design: 'serif', tag: 'NASI KANDAR · 24 JAM', front: 'eatery' })],
  ['rt pastry', L('#d63a5e', '#ffffff', { design: 'script', front: 'cafe' })],
  ['chilly pan mee', L('#b6d63a', '#c8232b', { front: 'hawker' })],
  // other chains
  ['pressto', L('#f6f6f4', '#1f6fc4', { accent: '#e2458c', design: 'band', front: 'cafe', blade: 'upright' })],
  ['press to', L('#f6f6f4', '#1f6fc4', { accent: '#e2458c', design: 'band', front: 'cafe', blade: 'upright' })],
  ['panasonic', L('#1d3f9a', '#ffffff', { front: 'office' })],
  ['sports toto', L('#e2231a', '#ffffff', { front: 'office' })],
  ['magnum', L('#111111', '#ffd100', { front: 'office' })],
  ['da ma cai', L('#e2231a', '#ffd100', { zh: '大马彩', front: 'office' })],
  // SS15
  ['restoran kwai sun', L('#e9e3b8', '#1f6b3a', { zh: '桂生餐馆', front: 'hawker' })],
  ['soon seng', L('#3f9b46', '#ffffff', { zh: '顺盛鲜菜', tag: 'KEDAI BUAH-BUAHAN', front: 'fruit' })],
  ['restoran al shamiah', L('#f4f2ee', '#b3202a', { front: 'eatery', design: 'plate' })],
  ['restoran long khee', L('#e0762a', '#1e1209', { zh: '龙记', front: 'hawker' })],
  ['ryoshi izakaya', L('#f1eee4', '#141414', { zh: '漁', accent: '#c8232b', front: 'eatery' })],
  ['the brew house', L('#17181a', '#f0ead8', { design: 'serif', emblem: 'cup', front: 'cafe' })],
  ['beer mad', L('#17181a', '#ffffff', { front: 'cafe', design: 'serif' })],
  ['gao ren guan', L('#3a1512', '#f0c04a', { zh: '高人馆', front: 'eatery' })],
  ['pusat akuarium', L('#1f5fb8', '#ffffff', { front: 'boutique' })],
  ['klinik keluarga lee', L('#1f5fb8', '#ffffff', { emblem: 'cross', front: 'clinic' })],
  ['bangkok curry', L('#e8732a', '#ffffff', { zh: '曼谷咖喱鱼头', front: 'eatery' })],
  ['bee ho', L('#efe6cc', '#1f6b3a', { zh: '美好火锅', front: 'eatery' })],
  ['128 thai', L('#1f4a3c', '#f3d77a', { front: 'eatery' })],
  ['lim brother', L('#2f5fae', '#ffffff', { emblem: 'wheel', front: 'workshop' })],
  ['automatic motors', L('#3b3e42', '#f1f1ef', { front: 'office' })],
  ['soi 55', L('#17181a', '#ffffff', { front: 'eatery', tag: 'THAI KITCHEN' })],
  ['flower lane', L('#c8232b', '#ffffff', { front: 'boutique', design: 'script' })],
  ['v.k.1 auto', L('#2a5fa8', '#ffffff', { emblem: 'wheel', front: 'workshop' })],
  ['kimotor', L('#1c3f94', '#ffd21f', { emblem: 'wheel', front: 'workshop' })],
  ['canai cafe', L('#e8732a', '#fff3d6', { front: 'hawker', design: 'script' })],
  ['signature kitchen', L('#5d6a78', '#ffffff', { front: 'office', design: 'serif' })],
  ['my sj hotel', L('#1b1c1f', '#ffffff', { emblem: 'bed', front: 'office' })],
  ['pott glasses', L('#17181a', '#ffffff', { accent: '#c8232b', emblem: 'glasses', front: 'boutique', blade: 'round' })],
  ['cor blimey', L('#1f6f86', '#ffffff', { front: 'eatery', design: 'serif', blade: 'round' })],
  ['proline', L('#1d55a8', '#ffffff', { front: 'office' })],
  ['glitz', L('#2f3236', '#c6e04a', { emblem: 'bed', front: 'office', blade: 'upright' })],
  ['old 7', L('#f4f3ef', '#141414', { design: 'serif', front: 'salon', blade: 'upright' })],
  ["joe's barber", L('#17181a', '#ffffff', { design: 'script', emblem: 'scissors', front: 'salon', blade: 'round' })],
  ['naughty nelly', L('#17181a', '#ffffff', { design: 'serif', front: 'cafe' })],
  ['masterline', L('#5a1a1c', '#ffffff', { front: 'salon', emblem: 'scissors' })],
  ['2nd street', L('#f4f3ef', '#c8232b', { front: 'boutique' })],
  ['spazio', L('#6e7276', '#ffffff', { design: 'serif', emblem: 'scissors', front: 'salon' })],
  ['stoned', L('#111111', '#ffffff', { front: 'boutique', style: 'gable' })],
  ['malaya optical', L('#33191c', '#ffffff', { emblem: 'glasses', front: 'boutique' })],
  ['max hotel', L('#1b1c1f', '#ffffff', { emblem: 'bed', front: 'office', blade: 'upright' })],
  ['de uptown', L('#4a2f20', '#ffffff', { design: 'serif', emblem: 'bed', front: 'office' })],
  ['ielts', L('#ffffff', '#e8732a', { emblem: 'book', front: 'office' })],
  // Sri Petaling
  ['hsbc amanah', L('#ffffff', '#db0011', { emblem: 'bank', front: 'bank' })],
  ['the garden', L('#f0c62f', '#3a2413', { front: 'eatery', tag: 'STEAMBOAT' })],
  ['bank rakyat', L('#1f5fa8', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['bk autoworld', L('#1f4fa3', '#ffffff', { emblem: 'wheel', front: 'workshop' })],
  // Sri Hartamas
  ['portobello', L('#efe6cc', '#2a2a2a', { design: 'serif', front: 'cafe' })],
  ['eatalia', L('#f4c531', '#141414', { front: 'cafe' })],
  ['kyomo', L('#17181a', '#f3efe4', { design: 'serif', front: 'eatery' })],
  ['poliklinik', L('#1d5fb4', '#ffffff', { emblem: 'cross', front: 'clinic' })],
];

/** What a business of this name looks like, if anyone went and looked. */
export function knownLook(name: string): ShopLook | undefined {
  const n = name.toLowerCase();
  for (const [key, look] of KNOWN) if (n === key || (n.startsWith(key) && !/[a-z0-9]/.test(n[key.length] ?? ''))) return look;
  return undefined;
}

/** A shop, or just a building, as the photos show it: by the middle of its street front. */
export interface SeenShop extends SignSpec {
  x: number;
  z: number;
  /** Upstairs rather than over the shop front. */
  upper?: boolean;
  /** Its board runs the whole width of the front. */
  wide?: boolean;
  front?: FrontKind;
  /** A second sign standing out from the wall. */
  blade?: 'round' | 'upright';
  style?: LotStyle;
  wall?: string;
  /** Its second colour: piers, fins, bands between the floors. */
  trim?: string;
  floors?: number;
}

/** A shop that isn't on the map (its board, lettering, and the building if that's known too). Names nobody could read are made up. */
export const S = (x: number, z: number, name: string, bg: string, fg: string, more: Partial<Omit<SeenShop, 'x' | 'z' | 'name' | 'bg' | 'fg'>> = {}): SeenShop => ({ x, z, name, bg, fg, ...more });
/** A lot whose building is known, whoever is in it. */
export const H = (x: number, z: number, more: Pick<SeenShop, 'style' | 'wall' | 'trim' | 'floors' | 'blade'>): SeenShop => ({ x, z, name: '', bg: '', fg: '', ...more });

export interface Landmark { at: [number, number]; kind: LandmarkKind }

/** How the lots in one part of town are built. The first part a lot is in counts. */
export interface Row {
  where(x: number, z: number): boolean;
  /** Each lot picks one: name a style more than once to see more of it. */
  styles: LotStyle[];
  floors?: number;
  /** Paint, for some of the styles; the rest pick their own. */
  walls?: Partial<Record<LotStyle, string[]>>;
  trims?: Partial<Record<LotStyle, string>>;
}

export const within = (x0: number, x1: number, z0: number, z1: number) => (x: number, z: number) => x >= x0 && x < x1 && z >= z0 && z < z1;

export interface Street {
  rows: Row[];
  /** The buildings everyone knows, by a point inside their footprint. */
  landmarks: Landmark[];
  shops: SeenShop[];
}
