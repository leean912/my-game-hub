// What you can race in, up Genting or round Sepang: a big bike or a sports car
// (and the seven rivals ride or drive the same). Generic shapes, no real makes or models.
// Tune them here (or live with the debug panel, G).

/** Bike shapes the rider model knows (the kapcai's is still there for traffic riders). */
export type BikeId = 'kapcai' | 'bigbike';
export type VehicleId = 'bigbike' | 'sports';

export interface VehicleSpec {
  id: VehicleId;
  kind: 'bike' | 'car';
  name: string;
  /** One line on the card (and the one round the circuit, where there's no traffic). */
  blurb: string;
  circuitBlurb: string;
  /** Top speed (km/h). */
  topKmh: number;
  /** Pull at low speed (m/s²); it fades towards top speed. */
  accel: number;
  /** Braking (m/s²). */
  brake: number;
  /** Sharpest turn at low speed (rad/s), and the most cornering grip (m/s²), which limits turning at speed. */
  turnRate: number;
  turnG: number;
  /** A car's tightest turning circle (m, radius): at low speed it can't turn sharper than this. */
  minRadius: number;
  /** Width and length for collisions (m). */
  width: number;
  length: number;
  /** How hard knocks hit (1 = normal; lower = steadier). A bike falls when its balance runs out; a car just shakes. */
  wobble: number;
  hornPitch: number;
  engine: 'four' | 'car';
  /** The player's colour; rivals get their own. */
  color: number;
  /** For the card: 0..5. */
  stats: { speed: number; handling: number; toughness: number };
}

export const VEHICLES: VehicleSpec[] = [
  {
    id: 'bigbike',
    kind: 'bike',
    name: 'Big Bike',
    blurb: 'A litre superbike. Threads the gaps in the traffic, flies on the straights, and throws you off if you get it wrong. Hold Space (or Shift) to drift: back wheel sliding, round the hairpins.',
    circuitBlurb: 'A litre superbike. Flies down both straights, leans right over through the sweepers, and throws you off if you get greedy. Hold Space (or Shift) to drift round the hairpins.',
    topKmh: 180,
    accel: 6.5,
    brake: 9,
    turnRate: 0.8,
    turnG: 9,
    minRadius: 0,
    width: 0.86,
    length: 2.1,
    wobble: 1.25,
    hornPitch: 1.25,
    engine: 'four',
    color: 0xc9182b,
    stats: { speed: 4, handling: 3, toughness: 1 },
  },
  {
    id: 'sports',
    kind: 'car',
    name: 'Sports Car',
    blurb: 'Low, wide and loud. More grip through the bends and it shrugs off a bump, but it\'s too wide for the gaps. Hold Space (or Shift) to drift: handbrake on, tail out, round the hairpins.',
    circuitBlurb: 'Low, wide and loud. More grip and more top end than the bike and it shrugs off a knock. Hold Space (or Shift) to drift: handbrake on, tail out, round the hairpins.',
    topKmh: 230,
    accel: 7.2,
    brake: 10.5,
    turnRate: 1.5,
    turnG: 10.5,
    minRadius: 5.6,
    width: 1.95,
    length: 4.5,
    wobble: 0.5,
    hornPitch: 0.9,
    engine: 'car',
    color: 0xf2c400,
    stats: { speed: 5, handling: 4, toughness: 4 },
  },
];

export const vehicleById = (id: string) => VEHICLES.find((v) => v.id === id);
