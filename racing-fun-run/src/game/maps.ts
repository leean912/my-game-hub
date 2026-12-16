// The maps on the first screen. Only Genting Highlands is playable so far: the road, the land and the
// buildings in src/route/ are Genting's. The others are shown as "coming soon" until their roads are built.
// To add a playable map: build its road the way scripts/build-map.ts builds Genting's, have the route, the
// terrain and the HUD load the chosen map's data instead of Genting's, give saved best times a per-map key
// (hud.ts), then set `ready: true` here.

export interface RaceMap {
  id: string;
  name: string;
  /** From where to where. */
  route: string;
  blurb: string;
  /** Short facts for the map's card. */
  facts: string[];
  ready: boolean;
}

export const MAPS: RaceMap[] = [
  {
    id: 'genting',
    name: 'Genting Highlands',
    route: 'Karak Highway at Genting Sempah → Resorts World',
    blurb: 'The real road up, every bend and hairpin where it really is: up to 950 m, down into Gohtong Jaya, then the long climb past Chin Swee into the clouds.',
    facts: ['18.7 km', '528 → 1,700 m', 'hairpins', '3 races'],
    ready: true,
  },
  {
    id: 'soon',
    name: 'New map',
    route: 'Another real Malaysian road',
    blurb: 'A new road is being traced, bend for bend. Coming soon.',
    facts: [],
    ready: false,
  },
];
