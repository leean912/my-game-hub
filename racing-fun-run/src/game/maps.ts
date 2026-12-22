// The maps on the first screen, and the words each one puts on the other screens.
//
// To add one: build its road the way scripts/build-map.ts builds Genting's (a road from A to B) or
// scripts/build-sepang.ts builds the circuit (laps), add it to route/current.ts and route.ts, give it its
// three races (levels.ts) and its world (world/), then list it here.

import type { MapId } from '../route/current.ts';

export interface RaceMap {
  id: MapId;
  name: string;
  /** From where to where. */
  route: string;
  blurb: string;
  /** Short facts for the map's card. */
  facts: string[];
  ready: boolean;
  /** Under the title on the ride screen, and on the race screen. */
  tagline: string;
  racesTagline: string;
  /** How it goes, on the ride screen: [heading, the rest]. */
  howto: [string, string][];
  /** The loading screen, and the pause box. */
  loading: string;
  pause: string;
}

export const MAPS: RaceMap[] = [
  {
    id: 'genting',
    name: 'Genting Highlands',
    route: 'Karak Highway at Genting Sempah → Resorts World',
    blurb: 'The real road up, every bend and hairpin where it really is: up to 950 m, down into Gohtong Jaya, then the long climb past Chin Swee into the clouds.',
    facts: ['18.7 km', '528 → 1,700 m', 'hairpins', '3 races'],
    ready: true,
    tagline: 'Eight of you, the real road up Genting Highlands, 18.7 km from the Karak Highway at Genting Sempah to the top at Resorts World, through the traffic. Satire: illegal racing kills. Don\'t.',
    racesTagline: 'Genting Sempah → Resorts World Genting. Pick your race.',
    howto: [
      ['The race:', 'first to the top wins. 528 m up to 950, down into Gohtong Jaya, then the long climb with the hairpins past Chin Swee to 1,700 m. Climbs slow you, descents speed you up, and the bends decide everything.'],
      ['Nothing steers for you:', 'turn into every bend yourself, brake before it, or meet the guardrail. A bike throws you off; a car spins. Either way it costs you time, not the race.'],
      ['The traffic:', 'tour buses and lorries crawling up, a lane hogger sitting in the right lane, sports-car clubs blasting through. Flash (<b>F</b>) or honk (<b>H</b>) the car in front: in the right lane it moves over to the left (a hogger takes its time); in the left lane, go round it on the right.'],
      ['The rivals', 'ride rough: they block your line, lean on you when you\'re alongside, and have plenty to say. Shout back (<b>T</b>), at your own risk.'],
    ],
    loading: 'Building the road up Genting…',
    pause: 'Pulled over at a lookout point for a selfie. Of course.',
  },
  {
    id: 'sepang',
    name: 'Sepang Circuit',
    route: 'Sepang International Circuit, Selangor',
    blurb: 'The real track by KLIA: the long back straight and main straight either side of the grandstand, the umbrella at turn 15, gravel traps, kerbs and the afternoon sky.',
    facts: ['5.5 km lap', '15 corners', '2–3 laps', '3 races'],
    ready: true,
    tagline: 'Eight of you on the real Sepang International Circuit: 5.5 km, 15 corners, no traffic, nowhere to hide. Satire: illegal racing kills. Take it to the track.',
    racesTagline: 'Sepang International Circuit. Pick your race.',
    howto: [
      ['The race:', 'first over the line after the last lap wins. Start on the main straight by the pit building, run clockwise, and count your laps.'],
      ['Nothing steers for you:', 'brake before the corners, turn in from the outside, clip the inside and use the kerbs on the way out. The rubbered-in line on the asphalt shows the way.'],
      ['Run wide', 'and there\'s paint, then grass or gravel (gravel drags you almost to a stop), then the barrier. Cutting across the inside of a corner gains you nothing.'],
      ['The rivals', 'ride rough: they block your line, lean on you when you\'re alongside, and have plenty to say. Shout back (<b>T</b>), at your own risk.'],
    ],
    loading: 'Laying the asphalt at Sepang…',
    pause: 'Pulled into the pit lane for a teh tarik. Of course.',
  },
];
