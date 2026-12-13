// Box-vehicle dimensions (from Rempit Run: Parking Rush's cars plus lorries,
// tankers, buses, pickups, and now a sports car). Generic Malaysian shapes: a small kompak, a
// hatchback, a sedan, a big MPV.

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
  /** A tanker: the cargo is a round tank, not a box. */
  tank?: boolean;
  /** A bus: one tall box with a band of windows. */
  bus?: boolean;
  /** Big vehicle (lorry, bus, tanker). */
  heavy?: boolean;
  /** A low sports car: wedge nose, rear wing. */
  sports?: boolean;
}

/** Height of the bottom of the body above the road. */
export const CLEARANCE = 0.26;

export const CAR_TYPES = {
  kompak: { key: 'kompak', length: 3.6, width: 1.62, bodyH: 0.62, cabinH: 0.58, cabinLen: 2.0, cabinZ: -0.15, wheelR: 0.28 },
  hatch: { key: 'hatch', length: 3.9, width: 1.72, bodyH: 0.66, cabinH: 0.62, cabinLen: 2.2, cabinZ: -0.2, wheelR: 0.3 },
  sedan: { key: 'sedan', length: 4.4, width: 1.74, bodyH: 0.64, cabinH: 0.56, cabinLen: 2.1, cabinZ: -0.15, wheelR: 0.31 },
  mpv: { key: 'mpv', length: 4.9, width: 1.85, bodyH: 0.85, cabinH: 0.8, cabinLen: 3.5, cabinZ: -0.3, wheelR: 0.33 },
} satisfies Record<string, CarType>;

/** Small delivery lorry (cab up front, box behind). */
export const LORRY: CarType = {
  key: 'lorry', length: 6.6, width: 2.1, bodyH: 0.75, cabinH: 1.35, cabinLen: 1.7, cabinZ: 2.3, wheelR: 0.42,
  cargo: { h: 2.2, len: 4.4, z: -0.95 }, heavy: true,
};

/** Big highway lorry: the ones that "race" each other side by side at 2 km/h difference. */
export const LORRY_BIG: CarType = {
  key: 'lorry-big', length: 10, width: 2.45, bodyH: 0.95, cabinH: 1.55, cabinLen: 2.0, cabinZ: 3.9, wheelR: 0.52,
  cargo: { h: 2.75, len: 7.5, z: -1.15 }, heavy: true,
};

/** Fuel tanker. */
export const TANKER: CarType = {
  key: 'tanker', length: 10.5, width: 2.45, bodyH: 0.95, cabinH: 1.55, cabinLen: 2.0, cabinZ: 4.15, wheelR: 0.52,
  cargo: { h: 2.3, len: 7.8, z: -1.2 }, tank: true, heavy: true,
};

/** Express bus (KL - Seremban - Melaka). */
export const BUS: CarType = {
  key: 'bus', length: 12, width: 2.5, bodyH: 2.9, cabinH: 0, cabinLen: 11, cabinZ: 0, wheelR: 0.5, bus: true, heavy: true,
};

/** A generic two-door sports car (yours, the rivals', and the groups that race up through the traffic). */
export const SPORTS: CarType = {
  key: 'sports', length: 4.5, width: 1.95, bodyH: 0.52, cabinH: 0.44, cabinLen: 1.75, cabinZ: -0.3, wheelR: 0.34, sports: true,
};

/** Double-cab pickup (with a load in the back, more often than not). */
export const PICKUP: CarType = {
  key: 'pickup', length: 5.3, width: 1.85, bodyH: 0.85, cabinH: 0.75, cabinLen: 2.3, cabinZ: 0.55, wheelR: 0.38,
};

/** A kapcai / small motorbike with its rider (collider: 0.6 m wide, 1.9 m long; the handlebars are a bit wider). */
export const BIKE: CarType = {
  key: 'bike', length: 1.9, width: 0.6, bodyH: 0.5, cabinH: 1.0, cabinLen: 0.6, cabinZ: -0.1, wheelR: 0.3, bike: true,
};

export const CAR_COLORS = [
  0xf2f2f2, 0xe8e8e2, 0xc7cacf, 0x9aa0a6, 0x5d6b78, 0x2b2e33, 0x111418,
  0xb3202a, 0x7a1f2b, 0x1f4e9c, 0x2e6b46, 0xd8c7a1, 0x8a5a2b, 0x6fae3a,
];

export function randomCarType(): CarType {
  const r = Math.random();
  if (r < 0.24) return CAR_TYPES.kompak;
  if (r < 0.56) return CAR_TYPES.hatch;
  if (r < 0.8) return CAR_TYPES.sedan;
  if (r < 0.92) return CAR_TYPES.mpv;
  return PICKUP;
}

export const carHeight = (t: CarType) => CLEARANCE + t.bodyH + Math.max(t.cabinH, t.cargo?.h ?? 0);
