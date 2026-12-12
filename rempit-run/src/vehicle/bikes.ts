// The three bikes you can pick. Generic shapes, no real makes or models.
// Tune them here (or live with the debug panel, G).

export type BikeId = 'kapcai' | 'scooter' | 'bigbike';

export interface BikeSpec {
  id: BikeId;
  name: string;
  /** One line on the bike card. */
  blurb: string;
  /** Top speed (km/h), and with the superman tuck (Shift) if the bike has one. */
  topKmh: number;
  tuckKmh: number;
  /** Pull at low speed (m/s²); it fades towards top speed. */
  accel: number;
  /** Braking (m/s²). */
  brake: number;
  /** Fastest sideways speed across the lanes (m/s), and how quickly it gets there (1/s). */
  latMax: number;
  latResponse: number;
  /** Width and length for collisions (m). The handlebar sticks out a little more than the width. */
  width: number;
  length: number;
  handlebar: number;
  /** How hard knocks hit your balance (1 = normal; lower = steadier). */
  wobble: number;
  /** Shout points multiplier (nobody expects it from a scooter). */
  shoutBonus: number;
  /** The highest speed multiplier this bike can reach. */
  speedCap: number;
  /** Horn pitch (1 = a car's). */
  hornPitch: number;
  engine: 'single' | 'cvt' | 'four';
  color: number;
  /** For the bike card: 0..5. */
  stats: { speed: number; handling: number; balance: number };
}

export const BIKES: BikeSpec[] = [
  {
    id: 'kapcai',
    name: 'Kapcai',
    blurb: 'Underbone 110 with a loud exhaust and the jacket worn backwards. The lane-splitting king. Shift = superman tuck.',
    topKmh: 120,
    tuckKmh: 134,
    accel: 3.6,
    brake: 7.5,
    latMax: 4.4,
    latResponse: 8,
    width: 0.62,
    length: 1.9,
    handlebar: 0.36,
    wobble: 1,
    shoutBonus: 1,
    speedCap: 2,
    hornPitch: 1.55,
    engine: 'single',
    color: 0x1f6fd1,
    stats: { speed: 2, handling: 5, balance: 3 },
  },
  {
    id: 'scooter',
    name: 'Skuter Mak',
    blurb: "Your mother's scooter, with the shopping basket. Slow but steady, and every insult from it stings 50% more.",
    topKmh: 96,
    tuckKmh: 96,
    accel: 2.7,
    brake: 6.5,
    latMax: 3.6,
    latResponse: 6.5,
    width: 0.68,
    length: 1.85,
    handlebar: 0.38,
    wobble: 0.65,
    shoutBonus: 1.5,
    speedCap: 1.5,
    hornPitch: 1.75,
    engine: 'cvt',
    color: 0xe6d6b8,
    stats: { speed: 1, handling: 3, balance: 5 },
  },
  {
    id: 'bigbike',
    name: 'Big Bike',
    blurb: 'A litre superbike on a loan you can\'t afford. Huge speed points, but wide and heavy between the cars.',
    topKmh: 230,
    tuckKmh: 230,
    accel: 6.5,
    brake: 9,
    latMax: 5,
    latResponse: 5.5,
    width: 0.86,
    length: 2.1,
    handlebar: 0.45,
    wobble: 1.25,
    shoutBonus: 1,
    speedCap: 3,
    hornPitch: 1.25,
    engine: 'four',
    color: 0xc9182b,
    stats: { speed: 5, handling: 2, balance: 2 },
  },
];

export const bikeById = (id: string) => BIKES.find((b) => b.id === id);
