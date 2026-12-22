// Which map this page is playing. Everything about the road is worked out once, as the page loads, so the map
// is picked by the address (?map=sepang): choosing another one on the map screen reloads with it. The tests
// run one map at a time and set globalThis.RFR_MAP instead.

export type MapId = 'genting' | 'sepang';

const forced = (globalThis as { RFR_MAP?: string }).RFR_MAP;
const asked = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('map') : null;

export const MAP_ID: MapId = (forced ?? asked) === 'sepang' ? 'sepang' : 'genting';
