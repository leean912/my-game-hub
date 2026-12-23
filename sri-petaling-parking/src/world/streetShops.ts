import type { FrontKind } from './facadeKit.ts';
import type { LandmarkKind } from './landmarks.ts';
import type { Emblem, SignDesign, SignSpec } from './shopSigns.ts';
import type { LotStyle } from './shoplots.ts';

// How the street looks, from Google Maps and Street View (imagery dated 2020-2026):
// board colours of businesses that are on the map, shops that are on the street but not
// on OpenStreetMap, the landmark buildings and which rows are built which way.
// Looks only: the map data, and what the game does with it, is untouched.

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
}

const L = (bg: string, fg: string, more: Omit<ShopLook, 'bg' | 'fg'> = {}): ShopLook => ({ bg, fg, ...more });

/** Matched against the start of a business's name, ignoring case. */
const KNOWN: [string, ShopLook][] = [
  ['watsons', L('#00857c', '#ffffff', { front: 'pharmacy' })],
  ['guardian', L('#f58220', '#ffffff', { front: 'pharmacy' })],
  ['caring', L('#ffffff', '#d6001c', { emblem: 'cross', front: 'pharmacy' })],
  ['big pharmacy', L('#ffd100', '#1d2a5b', { emblem: 'cross', front: 'pharmacy' })],
  ['aa pharmacy', L('#ffffff', '#0a7d4b', { emblem: 'cross', front: 'pharmacy' })],
  ['farmasi', L('#1d4fa3', '#ffffff', { emblem: 'cross', front: 'pharmacy' })],
  ['mega kulim', L('#ffffff', '#1565c0', { emblem: 'cross', front: 'pharmacy' })],
  ['7-eleven', L('#ffffff', '#0b7a43', { accent: '#e4002b', design: 'band', front: 'mart' })],
  ['99 speedmart', L('#ffd200', '#c8102e', { front: 'mart' })],
  ['kk super', L('#e5252c', '#ffffff', { front: 'mart' })],
  ['familymart', L('#ffffff', '#0067b1', { accent: '#00a94f', design: 'band', front: 'mart' })],
  ['mynews', L('#e2231a', '#ffffff', { front: 'mart' })],
  ['cu', L('#5b2d8e', '#c9f000', { front: 'mart' })],
  ['jaya grocer', L('#c8102e', '#ffffff', { front: 'mart' })],
  ['mr.diy', L('#ffd100', '#141414', { front: 'mart' })],
  ['maybank', L('#ffc83d', '#141414', { emblem: 'bank', front: 'bank' })],
  ['cimb', L('#c8102e', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['rhb', L('#0067b1', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['public bank', L('#c8102e', '#ffffff', { emblem: 'bank', front: 'bank', wall: '#c3cbd1' })],
  ['affin', L('#0a3a82', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['bank simpanan', L('#00897b', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['ambank', L('#e2231a', '#ffd100', { emblem: 'bank', front: 'bank' })],
  ['hong leong', L('#0a2f6b', '#ffffff', { emblem: 'bank', front: 'bank' })],
  ['mcdonald', L('#c8102e', '#ffc72c', { front: 'eatery' })],
  ['kfc', L('#c8102e', '#ffffff', { front: 'eatery' })],
  ['texas chicken', L('#8a1c1c', '#f7d04a', { front: 'eatery' })],
  ['pizza hut', L('#e31837', '#ffffff', { front: 'eatery' })],
  ['domino', L('#006491', '#ffffff', { accent: '#e31837', design: 'band', front: 'eatery' })],
  ['us pizza', L('#d8232a', '#ffffff', { front: 'eatery', tag: 'RESTORAN' })],
  ['starbucks', L('#00704a', '#ffffff', { emblem: 'cup', front: 'cafe' })],
  ['zus coffee', L('#0a2a66', '#ffffff', { emblem: 'cup', front: 'cafe' })],
  ['gigi coffee', L('#1f6f4a', '#ffffff', { emblem: 'cup', front: 'cafe' })],
  ['burger king', L('#f5ebdc', '#c8102e', { front: 'eatery' })],
  ['kgb', L('#f5f3ee', '#c8232b', { front: 'eatery' })],
  ['menya hanabi', L('#f7f5ef', '#141414', { accent: '#c9252c', zh: '麺屋はなび', front: 'eatery', tag: 'RESTORAN' })],
  ['little bally', L('#f5f2ea', '#d4572b', { tag: 'KAFE', front: 'cafe' })],
  ['peppercorn', L('#e8b934', '#3b2414', { front: 'cafe' })],
  ['bang ga bang ga', L('#f6f4ef', '#2b2b2b', { zh: '방가방가', front: 'eatery' })],
  ['fun hammett', L('#eeeeec', '#222222', { design: 'serif', front: 'office', style: 'modern', wall: '#eef0f1' })],
  ['lim fried chicken', L('#c8232b', '#ffffff', { tag: 'RESTORAN', front: 'eatery' })],
  ['proline', L('#1d55a8', '#ffffff', { front: 'office', wall: '#3f6fb5' })],
  ['nasi kandar pelita', L('#16245c', '#e9c257', { design: 'serif', tag: 'NASI KANDAR · 24 JAM', front: 'eatery' })],
  ['eng teck', L('#e99b2e', '#1e1209', { tag: 'RESTORAN', zh: '新青山福建面', front: 'hawker' })],
  ['the barber lab', L('#151312', '#d7b56a', { design: 'serif', tag: 'KEDAI GUNTING RAMBUT', front: 'salon' })],
  ['wartek', L('#f4f2ee', '#8a1f1a', { tag: 'RESTORAN', front: 'eatery' })],
  ['old 7', L('#f4f3ef', '#141414', { design: 'serif', emblem: 'scissors', front: 'salon' })],
  ['rock station', L('#111111', '#e9c968', { front: 'boutique' })],
  ['buttermilk', L('#f3ead7', '#3a2c1a', { design: 'serif', front: 'cafe' })],
  ['ecovape', L('#ffffff', '#3a8b2f', { front: 'phones' })],
  ['chitose', L('#f4f2ec', '#c3392f', { zh: '千歳', design: 'emblem', emblem: 'bowl', front: 'eatery', style: 'plain', wall: '#6d7178' })],
  ['k p mak', L('#f4c531', '#14213d', { accent: '#2f7a2a', zh: '猫山王', tag: 'KEDAI BUAH-BUAHAN', front: 'fruit' })],
  ['soon seng', L('#9fcf7e', '#13401d', { zh: '顺盛鲜菜', tag: 'KEDAI BUAH-BUAHAN', front: 'fruit' })],
  ['the core hotel', L('#2e3136', '#ffffff', { design: 'serif', emblem: 'bed', front: 'office', style: 'dark', wall: '#44484f' })],
  ['de uptown', L('#111111', '#ffffff', { design: 'serif', emblem: 'bed', front: 'office' })],
  ['hotel sri petaling', L('#4a148c', '#ffffff', { design: 'serif', emblem: 'bed', front: 'office' })],
  ['stoned', L('#111111', '#ffffff', { front: 'boutique' })],
  ['sports toto', L('#e2231a', '#ffffff', { front: 'office' })],
  ['magnum', L('#111111', '#ffd100', { front: 'office' })],
  ['da ma cai', L('#e2231a', '#ffd100', { zh: '大马彩', front: 'office' })],
  ['fei fan', L('#141414', '#f4f1ea', { accent: '#c8232b', zh: '飛凡火鍋', front: 'eatery' })],
  ['hanbing', L('#1c1c1f', '#ffffff', { design: 'script', front: 'cafe' })],
  ['portobello', L('#f4f2ec', '#222222', { design: 'serif', front: 'cafe' })],
  ['eatalia', L('#f4c531', '#141414', { front: 'cafe' })],
  ['press to', L('#141414', '#4fb4e8', { front: 'cafe' })],
  ['curlers', L('#141414', '#ffffff', { emblem: 'scissors', front: 'salon' })],
  ['forgotten', L('#8d9094', '#ffffff', { front: 'boutique' })],
];

/** What a business of this name looks like, if anyone went and looked. */
export function knownLook(name: string): ShopLook | undefined {
  const n = name.toLowerCase();
  for (const [key, look] of KNOWN) if (n === key || (n.startsWith(key) && !/[a-z0-9]/.test(n[key.length] ?? ''))) return look;
  return undefined;
}

export interface SeenShop extends SignSpec {
  x: number;
  z: number;
  /** On the first floor rather than over the shop front. */
  upper?: boolean;
  front?: FrontKind;
  style?: LotStyle;
  wall?: string;
}

type More = Partial<Omit<SeenShop, 'x' | 'z' | 'name' | 'bg' | 'fg'>>;
const S = (x: number, z: number, name: string, bg: string, fg: string, more: More = {}): SeenShop => ({ x, z, name, bg, fg, ...more });

/** Shops on the street that OpenStreetMap doesn't have, on the lot Street View shows them on. */
export const SEEN: Record<string, SeenShop[]> = {
  ss15: [
    // Jalan SS 15/4
    S(-85, 82, 'AN XIN MEAT SHOP', '#c4252b', '#ffffff', { zh: '安心肉店', front: 'mart', style: 'dark' }),
    S(-78, 82, 'M DENTAL', '#d9d3c8', '#3a2f28', { emblem: 'tooth', tag: 'KLINIK PERGIGIAN', front: 'clinic' }),
    S(-65, 83, 'UNCLE MI XIAN', '#f4f2ea', '#1c1c1c', { zh: '米鲜生', tag: 'RESTORAN', front: 'eatery', style: 'dark' }),
    S(63, 45, 'E-SPEC BOUTIQUE', '#1c1a19', '#e2382d', { design: 'script', emblem: 'glasses', front: 'boutique' }),
    S(67, 41, 'HUNGRY BABY', '#151210', '#d8b25a', { zh: '爱吃宝宝', tag: 'RESTORAN', front: 'eatery' }),
    S(72, 36, 'SPECTACLEX', '#17181a', '#ffffff', { tag: 'KEDAI OPTIK', emblem: 'glasses', front: 'boutique' }),
    S(81, 27, 'ATOMY', '#1c64b8', '#ffffff', { upper: true }),
    S(85, 56, 'SUMIKA', '#2d201a', '#f2ead8', { zh: '炭家', design: 'wood', front: 'eatery' }),
    S(81, 59, 'TAIWAN TEA HOUSE', '#c8232b', '#ffffff', { zh: '台湾茶屋', upper: true, wall: '#b9342f' }),
    S(143, -36, 'THE GELATO SPOT', '#9a9894', '#1f1f1f', { front: 'cafe', design: 'serif' }),
    S(143, -37, 'OMNITECH PRINT SYSTEMS', '#f4f5f6', '#1d3f8f', { upper: true, tag: 'PUSAT PERCETAKAN' }),
    S(148, -41, 'NINE PERCENT KOPITIAM', '#1f6b50', '#ffffff', { zh: '九分海南茶室', front: 'cafe' }),
    S(158, -16, 'SHELTER', '#111214', '#ffffff', { front: 'cafe', style: 'dark' }),
    // Jalan SS 15/4B
    S(-153, 26, 'SHANGHAI HAWKER STREET', '#f6f3ec', '#b3202a', { zh: '上海大排档', tag: 'RESTORAN', front: 'hawker' }),
    S(-152, 8, 'MIXUE', '#e2231a', '#ffffff', { zh: '蜜雪冰城', front: 'cafe' }),
    S(-157, 8, 'DING XIANG', '#16110d', '#e2bd62', { zh: '鼎香生肉麵', design: 'wood', tag: 'RESTORAN', front: 'eatery' }),
    S(-162, 8, 'MOMOYO', '#d8252e', '#ffffff', { front: 'cafe' }),
    S(-150, 8, 'PUDDING KAFE', '#f3c9d8', '#6b3a2a', { design: 'script', front: 'cafe' }),
    S(-59, 26, 'JENG PAN MEE', '#efc94c', '#15100a', { zh: '正板面', tag: 'RESTORAN', front: 'eatery' }),
    S(-59, 8, 'FOWLBOYS', '#8a3a25', '#ffffff', { design: 'wood', front: 'eatery' }),
    S(-64, 8, 'BINQ', '#f6f4ee', '#e3681c', { tag: 'KAFE', front: 'cafe' }),
    // Jalan SS 15/4C
    S(-159, -69, 'SAGA SECURITY SERVICES', '#efc93a', '#141414', { tag: 'PERKHIDMATAN KAWALAN KESELAMATAN', front: 'office' }),
    S(-151, -69, 'WAI PO JIA', '#f6f3ec', '#c4232b', { zh: '外婆家猪肚鸡', tag: 'RESTORAN', front: 'eatery' }),
    S(-139, -69, 'JSI SHIPPING', '#efd25a', '#1c3f8f', { upper: true, tag: 'PERKHIDMATAN PENGHANTARAN' }),
    // Jalan SS 15/4D, the south side
    S(-131, 258, 'MALAYA OPTICAL', '#5c1f24', '#ffffff', { emblem: 'glasses', front: 'boutique' }),
    S(-132, 259, 'AVOCADIAN', '#2f7a3a', '#ffffff', { upper: true, emblem: 'fruit' }),
    S(-125, 258, 'T&T FRUITS', '#5a3b23', '#ffd76a', { tag: 'KEDAI BUAH-BUAHAN', front: 'fruit' }),
    S(-125, 258, 'PARKHILL DENTAL', '#f6f7f5', '#2c7a4b', { upper: true, emblem: 'tooth', tag: 'KLINIK PERGIGIAN' }),
    S(-122, 258, 'DAILY PULSE', '#f6f5f0', '#141414', { design: 'serif', tag: 'KAFE', front: 'cafe' }),
    S(-121, 258, 'FARMASI UNIPHARM', '#1d4fa3', '#ffffff', { emblem: 'cross', front: 'pharmacy' }),
    S(37, 262, "LEE'S FANDBEE", '#c92a2f', '#ffffff', { design: 'script', front: 'eatery' }),
    S(37, 262, 'BORMAS', '#e4572e', '#ffffff', { upper: true, tag: 'KEDAI FOTOSTAT' }),
    S(42, 262, 'THE GUITAR STORE', '#f4f3ef', '#141414', { upper: true, tag: 'GALERI MUZIK' }),
    S(46, 262, 'SAM HARDWARE', '#9aa0a6', '#1c1c1c', { front: 'workshop' }),
    // Jalan SS 15/4E
    S(-180, -129, 'LASH LAB', '#161412', '#d9b968', { upper: true, tag: 'PUSAT KECANTIKAN' }),
    S(-182, -129, 'BP HEALTH SCREENING', '#f6f4f0', '#c8232b', { zh: 'BP检验中心', emblem: 'cross', front: 'clinic' }),
    // Jalan SS 15/8A
    S(-71, 212, 'RYUKO HAIR SALON', '#111111', '#ffffff', { design: 'script', tag: 'SALUN RAMBUT', front: 'salon' }),
    S(-71, 212, 'LAB PUSAT KECANTIKAN', '#f3f1ed', '#1b1b1b', { upper: true }),
    S(-64, 212, 'FLYING FISH', '#dfeefa', '#1e4f8f', { tag: 'PENJUAL IKAN DAN HASIL LAUT', front: 'mart' }),
    S(-64, 212, 'ENLIVEN HAIR CARE', '#141414', '#ffffff', { upper: true, design: 'script' }),
    S(-58, 212, 'BAKE WITH YEN', '#c4232b', '#ffffff', { front: 'boutique' }),
    S(-51, 212, 'FIRST STOP', '#b1222a', '#ffffff', { upper: true }),
    S(102, 209, 'KIM YONG GEE', '#f4f1e8', '#2c1c10', { zh: '金鏞记', design: 'wood', tag: 'RESTORAN', front: 'eatery' }),
    S(106, 209, 'THE PURPLE HOUSE', '#3d2140', '#ffffff', { upper: true, design: 'serif', style: 'louvre', wall: '#3d3a44' }),
    // Jalan SS 15/8B
    S(-162, 154, 'PENANG ASAM HOUSE', '#f6f4ee', '#e8661c', { design: 'script', front: 'eatery' }),
    S(-162, 150, 'CHICKEN RICE GUYS', '#121110', '#f4b72c', { tag: 'RESTORAN', emblem: 'bowl', front: 'eatery' }),
    S(-147, 149, 'KLINIK PUSRAWI', '#f2e9c4', '#1a2a5a', { emblem: 'cross', front: 'clinic' }),
  ],
};

export interface Landmark { at: [number, number]; kind: LandmarkKind }

/** The buildings everyone knows, by a point inside their footprint. */
export const LANDMARKS: Record<string, Landmark[]> = {
  ss15: [
    { at: [-180, -201], kind: 'courtyard' },
    { at: [149, -136], kind: 'subang' },
    { at: [155, -66], kind: 'asiae' },
    { at: [184, -88], kind: 'asiaeWing' },
    { at: [-66, 146], kind: 'market' },
    { at: [33, 181], kind: 'carpark' },
    { at: [175, 167], kind: 'podium' },
    { at: [115, 105], kind: 'podium' },
    { at: [153, 68], kind: 'podium' },
    { at: [190, 59], kind: 'podium' },
    { at: [133, -212], kind: 'offices' },
    { at: [169, -218], kind: 'offices' },
  ],
};

/** Which way the rows are built in each part of town (the first box a row is in wins). */
export const ROW_STYLES: Record<string, { x0: number; x1: number; z0: number; z1: number; styles: LotStyle[] }[]> = {
  ss15: [
    { x0: -300, x1: 300, z0: 185, z1: 300, styles: ['gable'] }, // SS 15/8A and the south side of 15/4D
    { x0: -215, x1: -120, z0: 100, z1: 200, styles: ['gable'] }, // SS 15/8B
    { x0: -115, x1: 30, z0: 55, z1: 90, styles: ['dark', 'arch', 'hood'] }, // the west end of SS 15/4
    { x0: 30, x1: 300, z0: -60, z1: 110, styles: ['hood', 'arch', 'hood', 'modern'] }, // SS 15/4 going north-east
    { x0: -300, x1: 300, z0: -300, z1: 300, styles: ['arch', 'arch', 'arch', 'hood'] },
  ],
  'sri-petaling': [{ x0: -500, x1: 500, z0: -500, z1: 500, styles: ['sp', 'sp', 'sp', 'plain', 'hood'] }],
  hartamas: [{ x0: -500, x1: 500, z0: -500, z1: 500, styles: ['clad', 'clad', 'modern', 'plain'] }],
};
