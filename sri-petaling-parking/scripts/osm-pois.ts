// Pulls the named shops, restaurants, cafés, banks, clinics... out of the
// OpenStreetMap extract, so the shophouse signboards can show the real names.
//
// Usage: node scripts/osm-pois.ts [map]   map = sri-petaling (default) | ss15
//   (reads data/<map>.osm and the map's lat/lng origin from src/world/maps/<map>.json,
//    writes src/world/maps/<map>-pois.json)
//
// Positions use the same projection as scripts/osm-to-level.ts (metres around
// the map centre stored in the level's meta). Names are © OpenStreetMap
// contributors (ODbL), like the rest of the map.
import { readFileSync, writeFileSync } from 'node:fs';

const mapId = process.argv[2] ?? 'sri-petaling';
const xml = readFileSync(`data/${mapId}.osm`, 'utf8');
const level = JSON.parse(readFileSync(`src/world/maps/${mapId}.json`, 'utf8'));
const { lat0, lon0 } = level.meta as { lat0: number; lon0: number };
const KX = 111320 * Math.cos((lat0 * Math.PI) / 180), KZ = 110540;
const proj = (lat: number, lon: number) => [(lon - lon0) * KX, (lat0 - lat) * KZ];

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

export type PoiCat = 'food' | 'cafe' | 'fastfood' | 'bar' | 'bank' | 'health' | 'shop' | 'hotel' | 'office';

/** What kind of signboard a place gets (null = not a shop-lot business). */
function category(t: Record<string, string>): PoiCat | null {
  const a = t.amenity, s = t.shop;
  if (a === 'restaurant' || a === 'food_court') return 'food';
  if (a === 'cafe' || a === 'ice_cream' || s === 'bakery' || s === 'pastry') return 'cafe';
  if (a === 'fast_food') return 'fastfood';
  if (a === 'bar' || a === 'pub' || s === 'wine') return 'bar';
  if (a === 'bank') return 'bank';
  if (a === 'clinic' || a === 'pharmacy' || a === 'dentist' || a === 'doctors' || t.healthcare) return 'health';
  if (t.tourism === 'hotel' || t.tourism === 'hostel' || t.tourism === 'guest_house') return 'hotel';
  if (s) return 'shop';
  if (t.leisure === 'fitness_centre' || a === 'car_wash' || a === 'alternative') return 'shop';
  if (a === 'prep_school' || a === 'college' || a === 'university' || t.office) return 'office';
  return null; // schools, mosques, parks, markets, police, chargers...
}

// Branch and area words people tack onto names ("Max Hotel SS15", "Rakuzen SS15 Courtyard",
// "Beer Bar - Sri Petaling"): a signboard on the shop itself doesn't say where it is.
const AREA_WORD = /^(?:sri petaling|bandar baru sri petaling|ss\s?15(?:\/\w+)?|subang(?: jaya)?(?: branch)?|courtyard|branch)$/i;
const TRAILING_AREA = /(?:[\s,–-]+|(?<=[㐀-鿿]))(sri petaling|ss\s?15(?:\/\w+)?|subang(?: jaya)?(?: branch)?|courtyard|branch)$/i;
/** Names that need the area to make sense ("Hotel Sri Petaling", "Poliklinik Subang", "... Cawangan Subang Jaya"). */
const keepsArea = (rest: string) => !/[㐀-鿿]/.test(rest) && (rest.split(/\s+/).length < 2 || /\b(cawangan|branch|pasar|medan selera)$/i.test(rest));

/** Tidy an OSM name for a signboard (and pull out a Chinese name written after " - "). */
function signName(raw: string): { name: string; zh?: string } {
  let n = raw.replace(/^\d+\.\s+/, '').trim();
  let zh: string | undefined;
  // "Akitek AKIPRIMA - 立腾建筑设计集团": the part after the dash is the Chinese name.
  const dash = n.match(/^(.*?)\s+[-–]\s+(.+)$/);
  if (dash && /[㐀-鿿]/.test(dash[2]) && !/[㐀-鿿]/.test(dash[1])) { n = dash[1]; zh = dash[2]; }
  // "Launderette (Courtyard @ Subang) - Dry Cleaning / Laundry...": keep the name, drop the strapline.
  else if (dash && dash[2].length > 14) n = dash[1];
  n = n.replace(/\s*[(（][^()（）]*[)）]\s*$/, ''); // trailing "(Subang Jaya)" notes
  n = n.split(/\s+[•|]\s+|\s*@\s*/)[0]; // "Shop • SS15 Subang Jaya", "Cafe @ SS15 Courtyard"
  for (let k = 0; k < 4; k++) {
    const m = n.replace(TRAILING_AREA, '').trim();
    if (m === n || !m || AREA_WORD.test(m) || keepsArea(m)) break;
    n = m;
  }
  n = n.replace(/[\s,–-]+$/, '').trim();
  return { name: n || raw.trim(), zh: zh?.replace(/\s*[(（][^()（）]*[)）]\s*$/, '') };
}

const nodes = new Map<string, { lat: number; lon: number }>();
for (const m of xml.matchAll(/<node id="(\d+)"[^>]*?lat="([\d.-]+)" lon="([\d.-]+)"/g)) nodes.set(m[1], { lat: +m[2], lon: +m[3] });

interface Poi { name: string; zh?: string; cat: PoiCat; x: number; z: number; mall?: boolean }
const pois: Poi[] = [];
for (const m of xml.matchAll(/<(node|way) id="(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g)) {
  const body = m[4] ?? '';
  const tags: Record<string, string> = {};
  for (const t of body.matchAll(/<tag k="([^"]+)" v="([^"]*)"\s*\/>/g)) tags[t[1]] = decode(t[2]);
  if (!tags.name || tags.highway) continue;
  const cat = category(tags);
  if (!cat) continue;
  let lat: number, lon: number;
  if (m[1] === 'node') {
    const a = m[3].match(/lat="([\d.-]+)" lon="([\d.-]+)"/);
    if (!a) continue;
    lat = +a[1];
    lon = +a[2];
  } else {
    const refs = [...body.matchAll(/<nd ref="(\d+)"/g)].map((r) => nodes.get(r[1])).filter((n) => !!n);
    if (!refs.length) continue;
    lat = refs.reduce((s, n) => s + n.lat, 0) / refs.length;
    lon = refs.reduce((s, n) => s + n.lon, 0) / refs.length;
  }
  const { name, zh: zhInName } = signName(tags.name);
  const hasCjk = /[㐀-鿿]/.test(name);
  const zhTag = (tags['name:zh'] ?? zhInName)?.replace(/\s*[(（][^()（）]*[)）]\s*$/, '');
  const zh = !hasCjk && zhTag && zhTag !== name ? zhTag : undefined;
  const [x, z] = proj(lat, lon);
  // A mall's own name goes on its main front, ahead of its tenants.
  pois.push({ name, ...(zh ? { zh } : {}), cat, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, ...(tags.shop === 'mall' ? { mall: true } : {}) });
}

writeFileSync(`src/world/maps/${mapId}-pois.json`, JSON.stringify(pois, null, 1) + '\n');
const byCat = new Map<string, number>();
for (const p of pois) byCat.set(p.cat, (byCat.get(p.cat) ?? 0) + 1);
console.log(`${pois.length} named places: ${[...byCat].map(([k, v]) => `${v} ${k}`).join(', ')}`);
