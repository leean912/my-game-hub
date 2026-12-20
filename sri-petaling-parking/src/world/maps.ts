import spData from './maps/sri-petaling.json' with { type: 'json' };
import spPois from './maps/sri-petaling-pois.json' with { type: 'json' };
import ss15Data from './maps/ss15.json' with { type: 'json' };
import ss15Pois from './maps/ss15-pois.json' with { type: 'json' };
import hartamasData from './maps/hartamas.json' with { type: 'json' };
import hartamasPois from './maps/hartamas-pois.json' with { type: 'json' };
import hartamasLand from './maps/hartamas-land.json' with { type: 'json' };
import spLand from './maps/sri-petaling-land.json' with { type: 'json' };
import ss15Land from './maps/ss15-land.json' with { type: 'json' };
import type { MapFile } from './mapData.ts';
import type { MapLand } from './landscape.ts';

// The maps you can play. Each one is a real commercial centre converted from
// OpenStreetMap (scripts/osm-to-level.ts <id>) with its real shops and cafés
// (scripts/osm-pois.ts <id>), plus where rounds start.
//
// To add a map: download the area to data/<id>.osm, add its play area to
// AREAS in scripts/osm-to-level.ts, run both scripts with the id, and add an
// entry here. For grass, trees, car parks and kerbs you can't drive over, also
// run scripts/landscape.ts <id> and set `land`.

export type PoiCat = 'food' | 'cafe' | 'fastfood' | 'bar' | 'bank' | 'health' | 'shop' | 'hotel' | 'office';
/** A real business from OpenStreetMap, in map metres. */
export interface Poi { name: string; zh?: string; cat: PoiCat; x: number; z: number; /** It's the mall itself (its name goes on the main front, ahead of the tenants). */ mall?: boolean }

export type Compass = 'N' | 'E' | 'S' | 'W';

/**
 * Where a round can start: a real spot as GPS coordinates (lat, lng, e.g.
 * copied from Google Maps). It's snapped onto the nearest lane that legally
 * runs the way the car should face, so you start in the correct lane (keep
 * left) pointing with the traffic. `facing` picks the direction on a two-way
 * road; leave it out on a one-way street.
 */
export interface StartPoint {
  name: string;
  lat: number;
  lng: number;
  facing?: Compass;
}

export interface MapDef {
  id: string;
  /** Short name on the map card and in the HUD. */
  name: string;
  /** Where it is. */
  place: string;
  /** One line about what it's like to park there. */
  blurb: string;
  data: MapFile;
  pois: Poi[];
  /** Every round starts at one of these, picked at random (any level). */
  starts: StartPoint[];
  /** Prefix for saved best times. Sri Petaling keeps the old unprefixed keys so earlier records survive. */
  saveKey: string;
  /**
   * This map's twist on every level (the levels themselves are the same on all maps):
   * double-parkers × `doubleParkers`, jams `jamEvery` × as often apart and `jamMax` more at once,
   * the first jam `jamFirst` × as soon.
   */
  tweak?: { doubleParkers?: number; jamEvery?: number; jamMax?: number; jamFirst?: number };
  /**
   * Land cover (scripts/landscape.ts): grass, trees, car parks, the motorway... and the
   * drivable outline, with a kerb wall along it so nothing off the road is a shortcut.
   */
  land?: MapLand;
}

export const MAPS: MapDef[] = [
  {
    id: 'sri-petaling',
    name: 'Sri Petaling',
    place: 'Bandar Baru Sri Petaling, Kuala Lumpur',
    blurb: 'Ring roads around a tight grid of one-way shophouse streets, packed with restaurants and kopitiams.',
    data: spData as unknown as MapFile,
    pois: spPois as Poi[],
    starts: [
      { name: 'Jalan Merah Silu', lat: 3.07161, lng: 101.691044, facing: 'E' },
      { name: 'Jalan Radin', lat: 3.066752, lng: 101.690129, facing: 'E' },
      { name: 'Jalan Merah Caga', lat: 3.070398, lng: 101.695427, facing: 'N' },
    ],
    saveKey: '',
    land: spLand as MapLand,
  },
  {
    id: 'ss15',
    name: 'SS15',
    place: 'SS15, Subang Jaya, Selangor',
    blurb: 'Student café-hopping central: the diagonal Jalan SS 15/4, rows of back-to-back shoplots, SS15 Courtyard and one-way streets off Persiaran Jengka.',
    data: ss15Data as unknown as MapFile,
    pois: ss15Pois as Poi[],
    starts: [
      { name: 'Jalan SS 15/4', lat: 3.07558, lng: 101.58895 },
      { name: 'Jalan SS 15/4D', lat: 3.073578, lng: 101.589839 },
      { name: 'Jalan SS 15/3B', lat: 3.078627, lng: 101.587338, facing: 'E' },
    ],
    saveKey: 'ss15-',
    land: ss15Land as MapLand,
  },
  {
    id: 'hartamas',
    name: 'Hartamas',
    place: 'Desa Sri Hartamas, Kuala Lumpur',
    blurb: 'A small, tight grid of one-way shophouse streets packed with restaurants, bars and mamaks. More double-parkers than anywhere, and the jams to match.',
    data: hartamasData as unknown as MapFile,
    pois: hartamasPois as Poi[],
    starts: [
      { name: 'Jalan Desa Sri Hartamas 22', lat: 3.164051, lng: 101.649852 },
      { name: 'Jalan 24/70A', lat: 3.163087, lng: 101.650619 },
      { name: 'Jalan 26/70A', lat: 3.162055, lng: 101.649749 },
    ],
    saveKey: 'hartamas-',
    tweak: { doubleParkers: 1.6, jamEvery: 0.55, jamMax: 1, jamFirst: 0.5 },
    land: hartamasLand as MapLand,
  },
];

export const mapById = (id: string) => MAPS.find((m) => m.id === id);

/** A level as it plays on `map` (with the map's twist: more double-parkers, more jams...). */
export function levelOn<L extends { doubleParkers: number; bikeDoubleParkers: number; jamEvery: number; jamMax: number; jamFirst: number }>(level: L, map: MapDef): L {
  const t = map.tweak;
  if (!t) return level;
  return {
    ...level,
    doubleParkers: Math.round(level.doubleParkers * (t.doubleParkers ?? 1)),
    bikeDoubleParkers: Math.round(level.bikeDoubleParkers * (t.doubleParkers ?? 1)),
    jamEvery: level.jamEvery * (t.jamEvery ?? 1),
    jamMax: level.jamMax + (t.jamMax ?? 0),
    jamFirst: level.jamFirst * (t.jamFirst ?? 1),
  };
}
