// The two bikes you can pick. Generic shapes, no real makes or models.
// Tune them here (or live with the debug panel, G).

export type BikeId = 'kapcai' | 'bigbike';

export interface BikeSpec {
  id: BikeId;
  name: string;
  /** One line on the bike card. */
  blurb: string;
  /** Top speed (km/h), sitting up (the superman adds a bit: see bikeTuning). */
  topKmh: number;
  /** Pull at low speed (m/s²); it fades towards top speed. */
  accel: number;
  /** Braking (m/s²). */
  brake: number;
  /** Sharpest turn at low speed (rad/s), and the most cornering grip (m/s²), which limits turning at speed. */
  turnRate: number;
  turnG: number;
  /** Width and length for collisions (m). The handlebar sticks out a little more than the width. */
  width: number;
  length: number;
  handlebar: number;
  /** How hard knocks hit your balance (1 = normal; lower = steadier). */
  wobble: number;
  /** The highest speed multiplier this bike can reach. */
  speedCap: number;
  /** Horn pitch (1 = a car's). */
  hornPitch: number;
  engine: 'single' | 'four';
  color: number;
  /** For the bike card: 0..5. */
  stats: { speed: number; handling: number; balance: number };
}

export const BIKES: BikeSpec[] = [
  {
    id: 'kapcai',
    name: 'Kapcai',
    blurb: 'Underbone 110 with a loud exhaust and the jacket worn backwards. The lane-splitting king.',
    topKmh: 120,
    accel: 3.6,
    brake: 7.5,
    turnRate: 1.2,
    turnG: 8.5,
    width: 0.62,
    length: 1.9,
    handlebar: 0.36,
    wobble: 1,
    speedCap: 2,
    hornPitch: 1.55,
    engine: 'single',
    color: 0x1f6fd1,
    stats: { speed: 2, handling: 5, balance: 3 },
  },
  {
    id: 'bigbike',
    name: 'Big Bike',
    blurb: 'A litre superbike on a loan you can\'t afford. Huge speed points, but wide and heavy between the cars.',
    topKmh: 230,
    accel: 6.5,
    brake: 9,
    turnRate: 0.8,
    turnG: 8,
    width: 0.86,
    length: 2.1,
    handlebar: 0.45,
    wobble: 1.25,
    speedCap: 3,
    hornPitch: 1.25,
    engine: 'four',
    color: 0xc9182b,
    stats: { speed: 5, handling: 2, balance: 2 },
  },
];

export const bikeById = (id: string) => BIKES.find((b) => b.id === id);
