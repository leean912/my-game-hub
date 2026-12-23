import { MAP_ID, type MapId } from '../route/current.ts';
import type { SkyKind } from '../world/env.ts';

// The three races on each map. Tune them here.
//
// Up Genting: the same road, more traffic each time. All in the day; the first
// two may get a passing shower, the last one ("Evil") is in the clouds: thick
// mist the higher you go, and everyone drives with their headlights on.
//
// Round Sepang: no traffic, just the eight of you and the laps, the rivals
// sharper each time. The last one is run in the afternoon thunderstorm.

export interface LevelDef {
  id: string;
  name: string;
  subtitle: string;
  blurb: string;
  /** Traffic per lane (vehicles per km, before the window around you trims it). Car races get 3/4 of it (a car can't squeeze through the gaps). */
  density: number;
  /** Shares of lorries and buses (tour coaches up to the resort). */
  lorries: number;
  buses: number;
  /** Kapcai riders per km on the left edge. */
  bikes: number;
  /** Cars' own speeds where the road lets them (km/h), and the right (fast) lane's. */
  carKmh: [number, number];
  fastLaneKmh: number;
  /** How pushy the drivers are (0..1), and how many change lanes without signalling. */
  aggression: number;
  noSignal: number;
  /** Seconds between lane hoggers turning up ahead of you, and between groups of sports cars racing up through the traffic. */
  hoggerEvery: number;
  sportsEvery: number;
  /** A shower some time in the race: the chance of one, and of a second. */
  rainChance: number;
  /** Mist (0 = none, 1 = the Evil clouds). */
  fog: number;
  /** The rivals: how close to the limit they ride (share of their grip), and how rough they are (0..1). */
  rivalSkill: [number, number];
  rivalAggro: [number, number];
  /** How much the traffic out of your sight slows the rivals who are far from you (share of their pace): on bikes, in cars (a car has to wait for a gap or for the car in front to move over). */
  hiddenTraffic: [number, number];
  /** Seconds between drivers just ahead of you deciding they want your lane. */
  signalEvery: number;
  /** The sky it's run under (world/skies.ts). */
  sky: SkyKind;
  /** Round a circuit: how many laps. */
  laps?: number;
  /** Pouring from the grid to the flag, under a black sky with lightning (lights on). */
  storm?: boolean;
}

const GENTING: LevelDef[] = [
  {
    id: 'pagi',
    name: 'Pagi Isnin',
    subtitle: 'Monday morning',
    blurb: 'The odd car and tour bus heading up, a lorry crawling in the left lane, maybe a shower over Gohtong Jaya. The rivals are fast but not that fast.',
    density: 7,
    lorries: 0.1,
    buses: 0.08,
    bikes: 0.5,
    carKmh: [55, 80],
    fastLaneKmh: 85,
    aggression: 0.3,
    noSignal: 0.1,
    hoggerEvery: 200,
    sportsEvery: 170,
    rainChance: 0.6,
    fog: 0,
    sky: 'morning',
    rivalSkill: [0.8, 0.9],
    rivalAggro: [0.25, 0.55],
    hiddenTraffic: [0.05, 0.3],
    signalEvery: 22,
  },
  {
    id: 'minggu',
    name: 'Hujung Minggu',
    subtitle: 'Weekend',
    blurb: 'Half of KL is going up: cars nose to tail, express buses, lane hoggers, and sports-car clubs racing up through all of it. Showers about.',
    density: 13,
    lorries: 0.06,
    buses: 0.14,
    bikes: 0.7,
    carKmh: [45, 75],
    fastLaneKmh: 80,
    aggression: 0.5,
    noSignal: 0.2,
    hoggerEvery: 130,
    sportsEvery: 100,
    rainChance: 0.75,
    fog: 0,
    sky: 'noon',
    rivalSkill: [0.85, 0.94],
    rivalAggro: [0.45, 0.8],
    hiddenTraffic: [0.06, 0.35],
    signalEvery: 15,
  },
  {
    id: 'evil',
    name: 'Evil',
    subtitle: 'Kabus tebal',
    blurb: 'In the clouds: thick mist the higher you climb, headlights on, a bend you can\'t see until you\'re in it. Packed road, short fuses, lorries, and the rivals ride like they\'ve got nothing to lose.',
    density: 17,
    lorries: 0.13,
    buses: 0.12,
    bikes: 0.6,
    carKmh: [40, 70],
    fastLaneKmh: 75,
    aggression: 0.8,
    noSignal: 0.35,
    hoggerEvery: 90,
    sportsEvery: 75,
    rainChance: 0,
    fog: 1,
    sky: 'mist',
    rivalSkill: [0.89, 0.97],
    rivalAggro: [0.6, 1],
    hiddenTraffic: [0.07, 0.4],
    signalEvery: 11,
  },
];

/** A circuit race: no traffic at all. */
const track = (d: Pick<LevelDef, 'id' | 'name' | 'subtitle' | 'blurb' | 'laps' | 'sky' | 'storm' | 'rainChance' | 'rivalSkill' | 'rivalAggro'>): LevelDef => ({
  density: 0, lorries: 0, buses: 0, bikes: 0, carKmh: [0, 0], fastLaneKmh: 0, aggression: 0, noSignal: 0,
  hoggerEvery: 1e9, sportsEvery: 1e9, fog: 0, hiddenTraffic: [0, 0], signalEvery: 1e9, ...d,
});

const SEPANG: LevelDef[] = [
  track({
    id: 'sepang-latihan',
    name: 'Latihan',
    subtitle: 'Practice day',
    blurb: 'Two laps under the noon sun. Quick rivals, but they\'re still feeling out the kerbs. A shower might blow through.',
    laps: 2,
    sky: 'noon',
    rainChance: 0.25,
    rivalSkill: [0.8, 0.88],
    rivalAggro: [0.2, 0.5],
  }),
  track({
    id: 'sepang-lumba',
    name: 'Hari Lumba',
    subtitle: 'Race day',
    blurb: 'Three laps with the stands packed. They brake late, lean on you and shut the door, and the sky may open halfway round.',
    laps: 3,
    sky: 'afternoon',
    rainChance: 0.55,
    rivalSkill: [0.87, 0.94],
    rivalAggro: [0.45, 0.8],
  }),
  track({
    id: 'sepang-evil',
    name: 'Evil',
    subtitle: 'Ribut petang',
    blurb: 'The afternoon thunderstorm: three laps in pouring rain and lightning, gravel traps waiting, and rivals who race as if it\'s dry.',
    laps: 3,
    sky: 'storm',
    storm: true,
    rainChance: 1,
    rivalSkill: [0.91, 0.98],
    rivalAggro: [0.65, 1],
  }),
];

export const LEVELS_OF: Record<MapId, LevelDef[]> = { genting: GENTING, sepang: SEPANG };
/** The races on the map being played. */
export const LEVELS = LEVELS_OF[MAP_ID];
