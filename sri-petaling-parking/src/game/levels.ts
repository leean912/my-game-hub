// Level presets, the same on every map. Every level is a hunt for one of only
// 1-3 free bays in a real commercial centre (Sri Petaling, SS15: both ~600 x 600 m);
// what changes is how hostile the streets are. Traffic numbers are scaled for that size.
// Level 4 (Nightmare) turns everything up: wall-to-wall traffic, slow drivers, jams.
// There's no time limit: the clock counts up and you try to park fast.

export interface LevelDef {
  id: number;
  name: string;
  subtitle: string;
  freeBays: number;        // free bays in play; when one gets taken, another car soon pulls out
  doubleParkers: number;   // cars parked in the lane with hazards on
  cruisers: number;        // normal AI traffic
  hunters: number;         // spot-snatchers racing you for the free bays
  tailgaters: number;      // aggressive drivers in the traffic: get stuck behind you and they honk (they never follow you)
  slowDrivers: number;     // drivers crawling along hunting for a spot, stopping to peer at the shops (honk and they hurry up a bit)
  aggression: number;      // 0..1: traffic speed, how close they follow, how quickly they honk
  leaverEvery: number;     // seconds between extra cars leaving near you (0 = never)
  wrongWayEvery: number;   // seconds between wrong-way drivers (0 = never)
  wrongWayMax: number;     // how many can be on the streets at once
  jamEvery: number;        // seconds between random traffic jams near you (lorry unloading, breakdown, accident)
  jamMax: number;          // how many jams at once
  jamFirst: number;        // about how many seconds into the round the first jam starts
  jamQueue: number;        // a new jam already has up to this many cars stuck behind it (at least half that)
  pedestrians: number;     // people on the five-foot ways around you
  pedCross: number;        // 0..1: how often they cross to the shops opposite
  savers: number;          // 0..1: chance a free bay has someone standing in it "saving" it ("my car is on the way!")
  bikes: number;           // motorbikes in the traffic (lane splitting, honking at indicators)
  bikeHunters: number;     // how many of the snatchers are on motorbikes
  bikeDoubleParkers: number; // motorbikes parked in the lane, across the bay mouths
  bikeWrongWay: number;    // 0..1: share of the wrong-way drivers that are motorbikes
  dpStubborn: number;      // 0..1: share of double-parkers' drivers who ignore your horn ("kebal": 4-6 honks; the rest come after 1-2)
  dpStay: number;          // about how long (s) a double-parker stays before driving off by itself (0.4-1.6 times this); new ones take their place
  timeOfDay: 'morning' | 'noon' | 'dusk' | 'night';
}

export const LEVELS: LevelDef[] = [
  {
    id: 1,
    name: 'Pagi Yang Tenang',
    subtitle: 'A quiet morning, by local standards: double-parkers already out, and a couple of snatchers circling for the same bays as you.',
    freeBays: 3,
    doubleParkers: 24,
    cruisers: 24,
    hunters: 2,
    tailgaters: 0,
    slowDrivers: 0,
    aggression: 0.15,
    leaverEvery: 18,
    wrongWayEvery: 30,
    wrongWayMax: 1,
    jamEvery: 80,
    jamMax: 1,
    jamFirst: 24,
    jamQueue: 6,
    pedestrians: 45,
    pedCross: 0.25,
    savers: 0.25,
    bikes: 12,
    bikeHunters: 0,
    bikeDoubleParkers: 8,
    bikeWrongWay: 0.4,
    dpStubborn: 0.15,
    dpStay: 150,
    timeOfDay: 'morning',
  },
  {
    id: 2,
    name: 'Lunch Hour',
    subtitle: 'Everyone wants to eat now. Double-parkers everywhere, impatient tailgaters on your bumper, snatchers racing you for every bay.',
    freeBays: 2,
    doubleParkers: 56,
    cruisers: 32,
    hunters: 4,
    tailgaters: 6,
    slowDrivers: 0,
    aggression: 0.55,
    leaverEvery: 14,
    wrongWayEvery: 20,
    wrongWayMax: 2,
    jamEvery: 60,
    jamMax: 2,
    jamFirst: 24,
    jamQueue: 6,
    pedestrians: 60,
    pedCross: 0.32,
    savers: 0.35,
    bikes: 20,
    bikeHunters: 2,
    bikeDoubleParkers: 16,
    bikeWrongWay: 0.5,
    dpStubborn: 0.25,
    dpStay: 150,
    timeOfDay: 'noon',
  },
  {
    id: 3,
    name: 'Dinner Rush',
    subtitle: 'Streets choked with double-parkers and motorbikes, tailgaters everywhere, and barely a bay to be had.',
    freeBays: 1,
    doubleParkers: 90,
    cruisers: 40,
    hunters: 7,
    tailgaters: 12,
    slowDrivers: 0,
    aggression: 1,
    leaverEvery: 10,
    wrongWayEvery: 14,
    wrongWayMax: 3,
    jamEvery: 45,
    jamMax: 2,
    jamFirst: 24,
    jamQueue: 6,
    pedestrians: 75,
    pedCross: 0.4,
    savers: 0.4,
    bikes: 28,
    bikeHunters: 4,
    bikeDoubleParkers: 24,
    bikeWrongWay: 0.5,
    dpStubborn: 0.35,
    dpStay: 150,
    timeOfDay: 'dusk',
  },
  {
    id: 4,
    name: 'Nightmare',
    subtitle: 'Friday night. Wall-to-wall traffic, jams everywhere, slow drivers crawling for a spot, double-parkers on every street.',
    freeBays: 1,
    doubleParkers: 140,
    cruisers: 60,
    hunters: 8,
    tailgaters: 14,
    slowDrivers: 14,
    aggression: 1,
    leaverEvery: 10,
    wrongWayEvery: 12,
    wrongWayMax: 4,
    jamEvery: 20,
    jamMax: 4,
    jamFirst: 5,
    jamQueue: 12,
    pedestrians: 90,
    pedCross: 0.45,
    savers: 0.5,
    bikes: 40,
    bikeHunters: 6,
    bikeDoubleParkers: 32,
    bikeWrongWay: 0.6,
    dpStubborn: 0.5,
    dpStay: 150,
    timeOfDay: 'night',
  },
];
