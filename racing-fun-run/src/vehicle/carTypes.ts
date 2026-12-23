// Vehicle sizes. Each one is drawn as its Polyfork model (vehicleGeo.ts, the same ones as in
// Parking Rush, plus a fuel tanker and an express coach), or as a box car when there's no model.
// The sizes are also what the traffic and the collisions go by.

export interface CarType {
  key: string;
  length: number;
  width: number;
  bodyH: number;
  /** Height of the cabin on top of the body (0: a bus, one tall box). */
  cabinH: number;
  cabinLen: number;
  /** Cabin offset along the car (negative = toward the back). */
  cabinZ: number;
  wheelR: number;
  /** A lorry's cargo box behind the cab: height, length and offset along the vehicle. */
  cargo?: { h: number; len: number; z: number };
  /** A motorbike (two wheels, a rider; cabinH is the rider sitting on it). */
  bike?: boolean;
  /** A tanker: the cargo is a round tank, not a box. */
  tank?: boolean;
  /** A bus or coach. */
  bus?: boolean;
  /** Big vehicle (lorry, bus, tanker). */
  heavy?: boolean;
  /** The racers' sports car, and the ones that come racing up behind you (its model is in gt3.ts, not in the pack). */
  sports?: boolean;
}

/** Height of the bottom of the body above the road. */
export const CLEARANCE = 0.26;

export const CAR_TYPES = {
  /** Kancil / Axia: a small boxy kompak. */
  kompak: { key: 'kompak', length: 3.6, width: 1.62, bodyH: 0.62, cabinH: 0.58, cabinLen: 2.0, cabinZ: -0.15, wheelR: 0.28 },
  /** Myvi: the hatchback everyone drives. */
  hatch: { key: 'hatch', length: 3.9, width: 1.72, bodyH: 0.66, cabinH: 0.62, cabinLen: 2.2, cabinZ: -0.2, wheelR: 0.3 },
  /** Saga / Vios / City. */
  sedan: { key: 'sedan', length: 4.4, width: 1.74, bodyH: 0.64, cabinH: 0.56, cabinLen: 2.1, cabinZ: -0.15, wheelR: 0.31 },
  /** Alza / Avanza. */
  mpv: { key: 'mpv', length: 4.9, width: 1.85, bodyH: 0.85, cabinH: 0.8, cabinLen: 3.5, cabinZ: -0.3, wheelR: 0.35 },
  /** X70 / CR-V: a tall boxy SUV. */
  suv: { key: 'suv', length: 4.6, width: 1.85, bodyH: 0.85, cabinH: 0.8, cabinLen: 2.8, cabinZ: -0.2, wheelR: 0.44 },
  /** Alphard / Vellfire: the big black luxury MPV. */
  alphard: { key: 'alphard', length: 4.9, width: 1.85, bodyH: 0.85, cabinH: 0.8, cabinLen: 3.6, cabinZ: -0.25, wheelR: 0.34 },
  /** A red budget taxi. */
  taxi: { key: 'taxi', length: 4.4, width: 1.74, bodyH: 0.64, cabinH: 0.56, cabinLen: 2.1, cabinZ: -0.15, wheelR: 0.29 },
  /** Gran Max: a small box van. */
  keivan: { key: 'keivan', length: 3.4, width: 1.6, bodyH: 0.9, cabinH: 0.8, cabinLen: 3.0, cabinZ: -0.2, wheelR: 0.28 },
} satisfies Record<string, CarType>;

/** Hilux / Ranger: a double-cab pickup. */
export const PICKUP: CarType = { key: 'pickup', length: 5.3, width: 1.85, bodyH: 0.85, cabinH: 0.75, cabinLen: 2.3, cabinZ: 0.55, wheelR: 0.4 };
/** A high-roof delivery van. */
export const VAN: CarType = { key: 'van', length: 5.4, width: 1.95, bodyH: 1.0, cabinH: 1.25, cabinLen: 4.2, cabinZ: -0.4, wheelR: 0.37 };

/** Small delivery lorry (cab up front, box behind). */
export const LORRY: CarType = {
  key: 'lorry', length: 6.0, width: 2.2, bodyH: 0.75, cabinH: 1.35, cabinLen: 1.6, cabinZ: 2.05, wheelR: 0.4,
  cargo: { h: 1.7, len: 3.9, z: -0.95 }, heavy: true,
};
/** The same size with an aluminium box. */
export const LORRY_ALU: CarType = {
  key: 'lorry-alu', length: 6.0, width: 2.2, bodyH: 0.75, cabinH: 1.3, cabinLen: 1.6, cabinZ: 2.1, wheelR: 0.41,
  cargo: { h: 2.15, len: 4.0, z: -0.9 }, heavy: true,
};
/** A green and white rubbish truck. */
export const GARBAGE: CarType = {
  key: 'garbage', length: 7.6, width: 2.4, bodyH: 0.85, cabinH: 1.5, cabinLen: 1.9, cabinZ: 2.75, wheelR: 0.43,
  cargo: { h: 2.2, len: 5.2, z: -1.1 }, heavy: true,
};
/** Big highway lorry: the ones that "race" each other side by side at 2 km/h difference. */
export const LORRY_BIG: CarType = {
  key: 'lorry-big', length: 8.0, width: 2.45, bodyH: 0.95, cabinH: 1.55, cabinLen: 1.9, cabinZ: 2.95, wheelR: 0.48,
  cargo: { h: 2.25, len: 5.8, z: -1.0 }, heavy: true,
};
/** Concrete mixer. */
export const MIXER: CarType = {
  key: 'mixer', length: 8.6, width: 2.45, bodyH: 0.95, cabinH: 1.6, cabinLen: 1.9, cabinZ: 3.2, wheelR: 0.49,
  cargo: { h: 2.9, len: 5.6, z: -1.2 }, heavy: true,
};
/** Articulated lorry with a shipping container, on its way to or from the port. */
export const CONTAINER: CarType = {
  key: 'container', length: 16.3, width: 2.5, bodyH: 1.0, cabinH: 1.7, cabinLen: 2.2, cabinZ: 6.9, wheelR: 0.51,
  cargo: { h: 2.75, len: 12.2, z: -1.9 }, heavy: true,
};
/** Fuel tanker. */
export const TANKER: CarType = {
  key: 'tanker', length: 10.5, width: 2.45, bodyH: 0.95, cabinH: 1.55, cabinLen: 2.0, cabinZ: 4.0, wheelR: 0.53,
  cargo: { h: 2.3, len: 7.8, z: -1.1 }, tank: true, heavy: true,
};
/** City bus (red, white and blue). */
export const BUS: CarType = { key: 'bus', length: 11, width: 2.5, bodyH: 2.94, cabinH: 0, cabinLen: 10, cabinZ: 0, wheelR: 0.47, bus: true, heavy: true };
/** Express coach (KL - Seremban - Melaka). */
export const COACH: CarType = { key: 'coach', length: 12, width: 2.5, bodyH: 2.97, cabinH: 0, cabinLen: 11, cabinZ: 0, wheelR: 0.49, bus: true, heavy: true };

/** A kapcai / small motorbike with its rider (0.6 m wide, 1.9 m long; the handlebars are a bit wider). */
export const BIKE: CarType = {
  key: 'bike', length: 1.9, width: 0.6, bodyH: 0.5, cabinH: 1.0, cabinLen: 0.6, cabinZ: -0.1, wheelR: 0.27, bike: true,
};
/** A scooter, same size. */
export const SCOOTER: CarType = {
  key: 'scooter', length: 1.9, width: 0.6, bodyH: 0.5, cabinH: 1.0, cabinLen: 0.6, cabinZ: -0.1, wheelR: 0.23, bike: true,
};

/** A GT3-class sports car: low and wide. */
export const SPORTS: CarType = { key: 'sports', length: 4.5, width: 1.95, bodyH: 0.52, cabinH: 0.44, cabinLen: 1.75, cabinZ: -0.3, wheelR: 0.34, sports: true };
const SPORTS_COLORS = [0xf2c400, 0xd81f26, 0xff6a00, 0x1d1d1f, 0x2f7fd8, 0xf2f2f2, 0x30b050];

/** Every kind of vehicle in the pack (vehicles.bin). */
export const ALL_TYPES: CarType[] = [
  ...Object.values(CAR_TYPES), PICKUP, VAN, LORRY, LORRY_ALU, GARBAGE, LORRY_BIG, MIXER, CONTAINER, TANKER, BUS, COACH, BIKE, SCOOTER,
];

export const CAR_COLORS = [
  0xf2f2f2, 0xe8e8e2, 0xc7cacf, 0x9aa0a6, 0x5d6b78, 0x2b2e33, 0x111418,
  0xb3202a, 0x7a1f2b, 0x1f4e9c, 0x2e6b46, 0xd8c7a1, 0x8a5a2b, 0x6fae3a,
];
/** What colours some vehicles come in (the rest: any of CAR_COLORS). */
const ONLY: Record<string, number[]> = {
  alphard: [0x111418, 0x111418, 0x111418, 0xf2f2f2, 0xe8e8e2, 0x9aa0a6, 0x2b2e33],
  taxi: [0xc0262d],
  van: [0xf2f2f2, 0xf2f2f2, 0xe8e8e2, 0xc7cacf, 0x1f4e9c, 0xd71f26, 0xf2c14e],
  keivan: [0xf2f2f2, 0xf2f2f2, 0xe8e8e2, 0xc7cacf, 0x9aa0a6],
  lorry: [0xf2f2f2, 0x1f4e9c, 0x2e6b46, 0xb3202a],
  'lorry-alu': [0xf2f2f2, 0xf2f2f2, 0x1f4e9c, 0x2e6b46],
  'lorry-big': [0xf2f2f2, 0xe8e8e2, 0x1f4e9c, 0xb3202a],
  container: [0x1f4e9c, 0xb3202a, 0xf2f2f2, 0x2e6b46, 0xe07b39],
  sports: SPORTS_COLORS,
  // The express bus companies' liveries.
  coach: [0x1f4e9c, 0xd9a400, 0x2e6b46, 0xb3202a, 0x6b3fa0, 0xe07b39],
};
const pickOf = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
/** A colour this kind of vehicle comes in. */
export const colorFor = (t: CarType) => pickOf(ONLY[t.key] ?? CAR_COLORS);

/** A car on the highway (or a pickup, or a van). */
export function randomCarType(): CarType {
  const r = Math.random();
  if (r < 0.17) return CAR_TYPES.kompak;
  if (r < 0.4) return CAR_TYPES.hatch;
  if (r < 0.61) return CAR_TYPES.sedan;
  if (r < 0.7) return CAR_TYPES.mpv;
  if (r < 0.82) return CAR_TYPES.suv;
  if (r < 0.87) return CAR_TYPES.alphard;
  if (r < 0.9) return CAR_TYPES.taxi;
  if (r < 0.93) return CAR_TYPES.keivan;
  if (r < 0.97) return PICKUP;
  return VAN;
}

/** A lorry on its way up the mountain: mostly small ones with the hotels' supplies (no containers: they'd never get round the hairpins). */
export function randomLorryType(): CarType {
  const r = Math.random();
  if (r < 0.34) return LORRY;
  if (r < 0.58) return LORRY_ALU;
  if (r < 0.8) return LORRY_BIG;
  if (r < 0.91) return TANKER;
  if (r < 0.96) return MIXER;
  return GARBAGE;
}

/** Mostly coaches up to the resort, now and then a town bus. */
export const randomBusType = (): CarType => (Math.random() < 0.72 ? COACH : BUS);

/** A kapcai most of the time, sometimes a scooter. */
export const randomBikeType = (): CarType => (Math.random() < 0.75 ? BIKE : SCOOTER);

export const carHeight = (t: CarType) => CLEARANCE + t.bodyH + Math.max(t.cabinH, t.cargo?.h ?? 0);
