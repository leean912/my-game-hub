// Vehicle sizes. Each one is drawn as its Polyfork model (vehicleGeo.ts, scaled to these
// lengths and widths by scripts/pack-vehicles.ts), or as a box car when there's no model.
// The sizes are also what physics and the AI go by (colliders, gaps, which bays fit).

export interface CarType {
  key: string;
  length: number;
  width: number;
  bodyH: number;
  cabinH: number;
  cabinLen: number;
  /** Cabin offset along the car (negative = toward the back). */
  cabinZ: number;
  wheelR: number;
  /** A lorry's cargo box behind the cab: height, length and offset along the vehicle. */
  cargo?: { h: number; len: number; z: number };
  /** A motorbike (two wheels, a rider; cabinH is the rider sitting on it). */
  bike?: boolean;
  /** Lorries and buses. */
  heavy?: boolean;
}

/** Height of the bottom of the body above the road. */
export const CLEARANCE = 0.26;

export const CAR_TYPES = {
  /** Kancil / Axia: a small boxy kompak. */
  kompak: { key: 'kompak', length: 3.6, width: 1.62, bodyH: 0.62, cabinH: 0.58, cabinLen: 2.0, cabinZ: -0.15, wheelR: 0.28 },
  /** Myvi: the hatchback everyone drives (and yours). */
  hatch: { key: 'hatch', length: 3.9, width: 1.72, bodyH: 0.66, cabinH: 0.62, cabinLen: 2.2, cabinZ: -0.2, wheelR: 0.3 },
  /** Saga / Vios / City. */
  sedan: { key: 'sedan', length: 4.4, width: 1.74, bodyH: 0.64, cabinH: 0.56, cabinLen: 2.1, cabinZ: -0.15, wheelR: 0.31 },
  /** Alza / Avanza. */
  mpv: { key: 'mpv', length: 4.9, width: 1.85, bodyH: 0.85, cabinH: 0.8, cabinLen: 3.5, cabinZ: -0.3, wheelR: 0.33 },
  /** X70 / CR-V: a tall boxy SUV. */
  suv: { key: 'suv', length: 4.6, width: 1.85, bodyH: 0.85, cabinH: 0.8, cabinLen: 2.8, cabinZ: -0.2, wheelR: 0.44 },
  /** Alphard / Vellfire: the big black luxury MPV. */
  alphard: { key: 'alphard', length: 4.9, width: 1.85, bodyH: 0.85, cabinH: 0.8, cabinLen: 3.6, cabinZ: -0.25, wheelR: 0.34 },
  /** A red budget taxi. */
  taxi: { key: 'taxi', length: 4.4, width: 1.74, bodyH: 0.64, cabinH: 0.56, cabinLen: 2.1, cabinZ: -0.15, wheelR: 0.29 },
  /** Gran Max: a small box van. */
  keivan: { key: 'keivan', length: 3.4, width: 1.6, bodyH: 0.9, cabinH: 0.8, cabinLen: 3.0, cabinZ: -0.2, wheelR: 0.3 },
} satisfies Record<string, CarType>;

/** Hilux / Ranger: a double-cab pickup (too long for the bays: traffic, double-parking, the motorway). */
export const PICKUP: CarType = { key: 'pickup', length: 5.3, width: 1.85, bodyH: 0.85, cabinH: 0.75, cabinLen: 2.3, cabinZ: 0.55, wheelR: 0.4 };
/** A high-roof delivery van (traffic, double-parking, the motorway). */
export const VAN: CarType = { key: 'van', length: 5.4, width: 1.95, bodyH: 1.0, cabinH: 1.25, cabinLen: 4.2, cabinZ: -0.4, wheelR: 0.37 };

/** Small delivery lorry (cab up front, box behind): unloading in a jam, and on the motorway. */
export const LORRY: CarType = {
  key: 'lorry', length: 6.0, width: 2.2, bodyH: 0.75, cabinH: 1.35, cabinLen: 1.6, cabinZ: 2.05, wheelR: 0.4,
  cargo: { h: 1.7, len: 3.9, z: -0.95 }, heavy: true,
};
/** The same size with an aluminium box. */
export const LORRY_ALU: CarType = {
  key: 'lorry-alu', length: 6.0, width: 2.2, bodyH: 0.75, cabinH: 1.3, cabinLen: 1.6, cabinZ: 2.1, wheelR: 0.41,
  cargo: { h: 2.15, len: 4.0, z: -0.9 }, heavy: true,
};
/** Motorway lorries and the bus. */
export const GARBAGE: CarType = { key: 'garbage', length: 7.6, width: 2.4, bodyH: 0.85, cabinH: 1.5, cabinLen: 1.9, cabinZ: 2.75, wheelR: 0.43, cargo: { h: 2.2, len: 5.2, z: -1.1 }, heavy: true };
export const LORRY_BIG: CarType = { key: 'lorry-big', length: 8.0, width: 2.45, bodyH: 0.95, cabinH: 1.55, cabinLen: 1.9, cabinZ: 2.95, wheelR: 0.48, cargo: { h: 2.25, len: 5.8, z: -1.0 }, heavy: true };
export const MIXER: CarType = { key: 'mixer', length: 8.6, width: 2.45, bodyH: 0.95, cabinH: 1.6, cabinLen: 1.9, cabinZ: 3.2, wheelR: 0.49, cargo: { h: 2.9, len: 5.6, z: -1.2 }, heavy: true };
export const CONTAINER: CarType = { key: 'container', length: 16.3, width: 2.5, bodyH: 1.0, cabinH: 1.7, cabinLen: 2.2, cabinZ: 6.9, wheelR: 0.51, cargo: { h: 2.75, len: 12.2, z: -1.9 }, heavy: true };
export const BUS: CarType = { key: 'bus', length: 11, width: 2.5, bodyH: 2.94, cabinH: 0, cabinLen: 10, cabinZ: 0, wheelR: 0.47, heavy: true };

/** A kapcai / small motorbike with its rider (collider: 0.6 m wide, 1.9 m long; the handlebars are a bit wider). */
export const BIKE: CarType = {
  key: 'bike', length: 1.9, width: 0.6, bodyH: 0.5, cabinH: 1.0, cabinLen: 0.6, cabinZ: -0.1, wheelR: 0.3, bike: true,
};
/** A scooter, same size. */
export const SCOOTER: CarType = {
  key: 'scooter', length: 1.9, width: 0.6, bodyH: 0.5, cabinH: 1.0, cabinLen: 0.6, cabinZ: -0.1, wheelR: 0.23, bike: true,
};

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
};
const pickOf = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
/** A colour this kind of vehicle comes in. */
export const colorFor = (t: CarType) => pickOf(ONLY[t.key] ?? CAR_COLORS);

/** A car you'd find in a bay on a Malaysian street (all of them fit a 5 m bay). */
export function randomCarType(): CarType {
  const r = Math.random();
  if (r < 0.16) return CAR_TYPES.kompak;
  if (r < 0.42) return CAR_TYPES.hatch;
  if (r < 0.64) return CAR_TYPES.sedan;
  if (r < 0.73) return CAR_TYPES.mpv;
  if (r < 0.86) return CAR_TYPES.suv;
  if (r < 0.92) return CAR_TYPES.alphard;
  if (r < 0.96) return CAR_TYPES.keivan;
  return CAR_TYPES.taxi;
}

/** Something driving around the streets: mostly cars, a few pickups and vans. */
export function randomTrafficType(): CarType {
  const r = Math.random();
  if (r < 0.05) return PICKUP;
  if (r < 0.09) return VAN;
  return randomCarType();
}

/** Someone stopped in the lane with the hazards on: delivery vans most of all. */
export function randomDoubleParkerType(): CarType {
  const r = Math.random();
  if (r < 0.14) return VAN;
  if (r < 0.22) return CAR_TYPES.keivan;
  if (r < 0.27) return PICKUP;
  return randomCarType();
}

/** A kapcai most of the time, sometimes a scooter. */
export const randomBikeType = (): CarType => (Math.random() < 0.65 ? BIKE : SCOOTER);

/** The lorry stopped to unload. */
export const randomLorryType = (): CarType => (Math.random() < 0.55 ? LORRY : LORRY_ALU);

/** On the motorway: cars, lorries of every size, now and then a bus. */
export function randomHighwayType(rnd: () => number = Math.random): CarType {
  const r = rnd();
  if (r < 0.05) return BUS;
  if (r < 0.1) return LORRY;
  if (r < 0.14) return LORRY_ALU;
  if (r < 0.18) return LORRY_BIG;
  if (r < 0.2) return GARBAGE;
  if (r < 0.22) return MIXER;
  if (r < 0.25) return CONTAINER;
  if (r < 0.3) return PICKUP;
  if (r < 0.34) return VAN;
  const cars = [CAR_TYPES.kompak, CAR_TYPES.hatch, CAR_TYPES.hatch, CAR_TYPES.sedan, CAR_TYPES.sedan, CAR_TYPES.mpv, CAR_TYPES.suv, CAR_TYPES.suv, CAR_TYPES.alphard, CAR_TYPES.taxi];
  return cars[Math.floor(rnd() * cars.length)];
}

export const carHeight = (t: CarType) => CLEARANCE + t.bodyH + Math.max(t.cabinH, t.cargo?.h ?? 0);
