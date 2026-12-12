// The four rides. Same road each time (Seremban toll to Sungai Besi toll);
// what changes is the traffic, the weather, the time of day and how short
// everyone's fuse is. Pick a bike first, then one of these.

export type TimeOfDay = 'morning' | 'noon' | 'storm' | 'night';

export interface LevelDef {
  id: number;
  name: string;
  subtitle: string;
  /** Vehicles per lane per km of game road (1 game km = 5 real km). */
  density: number;
  /** Cars' preferred speeds in the slow (lower half) and middle (upper half) lanes (km/h). */
  carKmh: [number, number];
  /** Most cars in the fast lane (on the right, by the median) cruise at about this (km/h). */
  fastLaneKmh: number;
  /** About every this many seconds a speeder comes up the fast lane from behind you (well over the fast-lane speed, flashing whatever is in front). */
  speederEvery: number;
  /** About every this many seconds a lane hogger turns up in the fast lane ahead of you (well under the speed, never moving over). */
  hoggerEvery: number;
  /** Shares of the traffic (the rest are cars). */
  lorries: number;
  buses: number;
  bikes: number;
  /** 0..1: closer following, quicker to rage, more cut-ins. */
  aggression: number;
  /** Share of lane changes made with no signal at all. */
  noSignal: number;
  /** Seconds between "this car wants into your lane" moments near you (0 = only the natural ones). */
  signalEvery: number;
  /** 0..1 stop-and-go waves (the post-Raya jam). */
  jam: number;
  /** Rain: none, a shower between two real km markers, or all the way. */
  rain: 'none' | 'zone' | 'all';
  rainKm: [number, number];
  timeOfDay: TimeOfDay;
  /** About this many metres between hazards (tyre strips, potholes, gravel). */
  hazardGap: number;
  /** How many stretches of road works (cones closing a lane). */
  roadWorks: number;
}

export const LEVELS: LevelDef[] = [
  {
    id: 1,
    name: 'Pagi Hari Biasa',
    subtitle: 'An ordinary weekday morning. Commuters, lorries, a quick shower around Nilai, and riders hiding under every flyover.',
    density: 9,
    carKmh: [85, 108],
    fastLaneKmh: 110,
    speederEvery: 90,
    hoggerEvery: 150,
    lorries: 0.14,
    buses: 0.04,
    bikes: 0.08,
    aggression: 0.3,
    noSignal: 0.15,
    signalEvery: 9,
    jam: 0,
    rain: 'zone',
    rainKm: [283, 293],
    timeOfDay: 'morning',
    hazardGap: 520,
    roadWorks: 1,
  },
  {
    id: 2,
    name: 'Petang Hujan',
    subtitle: 'The afternoon storm, all the way to KL. Spray, puddles, slippery lines, and the flyovers packed with riders waiting it out.',
    density: 10,
    carKmh: [80, 105],
    fastLaneKmh: 110,
    speederEvery: 110,
    hoggerEvery: 130,
    lorries: 0.16,
    buses: 0.05,
    bikes: 0.06,
    aggression: 0.45,
    noSignal: 0.25,
    signalEvery: 8,
    jam: 0,
    rain: 'all',
    rainKm: [0, 999],
    timeOfDay: 'storm',
    hazardGap: 440,
    roadWorks: 2,
  },
  {
    id: 3,
    name: 'Balik KL Lepas Raya',
    subtitle: 'Everyone drives back to KL on the same day. Stop-go for kilometres, lorries banned for the holiday: lane-splitting heaven.',
    density: 26,
    carKmh: [45, 75],
    fastLaneKmh: 110,
    speederEvery: 120,
    hoggerEvery: 180,
    lorries: 0.02,
    buses: 0.06,
    bikes: 0.12,
    aggression: 0.55,
    noSignal: 0.3,
    signalEvery: 6,
    jam: 0.85,
    rain: 'none',
    rainKm: [0, 0],
    timeOfDay: 'noon',
    hazardGap: 650,
    roadWorks: 1,
  },
  {
    id: 4,
    name: 'Malam Jumaat',
    subtitle: 'Friday night. Fewer cars but faster, lorry convoys, short fuses everywhere, and a shower near Kajang. Good luck.',
    density: 8,
    carKmh: [90, 110],
    fastLaneKmh: 110,
    speederEvery: 50,
    hoggerEvery: 140,
    lorries: 0.26,
    buses: 0.05,
    bikes: 0.06,
    aggression: 0.8,
    noSignal: 0.35,
    signalEvery: 7,
    jam: 0,
    rain: 'zone',
    rainKm: [295, 302],
    timeOfDay: 'night',
    hazardGap: 380,
    roadWorks: 2,
  },
];
