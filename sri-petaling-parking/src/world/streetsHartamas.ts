import { H, S, within, type Street } from './streetShops.ts';

// Sri Hartamas (Desa Sri Hartamas, Kuala Lumpur), off the street photos. Four-storey rows
// from the nineties: long bands of tinted glass, curved round the corners, in pale
// concrete, the walls between the lots standing up past the roof; white ones under deep
// brown eaves on Jalan 26/70A; the fire station and the police station side by side on the
// avenue of rain trees. The inner streets nobody has photographed freely are built alike,
// their shops' names made up.
export const HARTAMAS: Street = {
  rows: [
    // the avenue, Jalan 23/70A: three storeys on its south-east side
    { where: (x, z) => x > 105 && x < 190 && z > -112 && z < -20 && x - z < 285, styles: ['tint'], floors: 3, trims: { tint: '#6f3f35' }, walls: { tint: ['#e8e7e2', '#dfded8'] } },
    // Jalan 26/70A: white under brown eaves
    { where: (x, z) => x > -98 && x < -28 && z > -14 && z < 56 && x + z > -96 && x + z < 14, styles: ['eave'], floors: 4 },
    // the lots along Jalan 22/70A and the far south-west corner
    { where: within(150, 320, -240, 40), styles: ['tint', 'tint', 'plain', 'modern'], floors: 3 },
    { where: within(-70, 90, 80, 240), styles: ['tint', 'tint', 'plain', 'plain', 'dark'], floors: 3 },
    { where: within(-320, 320, -240, 240), styles: ['tint', 'tint', 'tint', 'tint', 'tint', 'tint', 'tint', 'tint', 'dark', 'plain'], floors: 4, walls: { plain: ['#e9e8e3', '#dddcd6', '#d9d5c8'] } },
  ],
  landmarks: [
    { at: [76, 0], kind: 'firestation' },
    { at: [42, 42], kind: 'police' },
    { at: [88, 79], kind: 'quarters' },
    { at: [128, 44], kind: 'maroonFlats' },
    { at: [-145, -186], kind: 'wisma' },
    { at: [-110, 47], kind: 'darkTower' },
    { at: [221, -214], kind: 'signature' },
    { at: [252, -95], kind: 'glassCorner' },
  ],
  shops: [
    // Jalan 23/70A, its north-west side, from the north-east
    H(119, -120, { style: 'tint', wall: '#e6e5e1', floors: 4 }),
    S(119, -120, 'KLINIK PERGIGIAN DENTAL K', '#27479a', '#ffffff', { upper: true, emblem: 'tooth' }),
    H(100, -121, { style: 'tint', wall: '#e6e5e1', floors: 4 }),
    S(80, -140, 'BUJANG LAPOK CAFE', '#26221d', '#e8b84a', { front: 'cafe', design: 'wood' }),
    S(47, -89, 'SHIN NIHON', '#17181a', '#ffffff', { zh: '新日本', front: 'eatery' }),
    H(61, -60, { style: 'dark', wall: '#1d1f22', floors: 4 }),
    S(61, -60, 'KYOMO', '#17181a', '#f3efe4', { design: 'serif', front: 'eatery', wide: true }),
    H(34, -32, { style: 'tint', wall: '#e4dab6', trim: '#77745c', floors: 4 }),
    S(34, -32, 'STARBUCKS', '#2a2622', '#ffffff', { accent: '#0f7a4f', emblem: 'cup', front: 'cafe', blade: 'round', wide: true }),
    S(21, -27, '3D ART & BONDING', '#e4dab6', '#4a3a24', { upper: true, design: 'serif' }),
    H(-15, 16, { style: 'tint', wall: '#e9e9e6', floors: 4 }),
    S(-15, 16, 'PELITA', '#1a2b6b', '#f0c63a', { design: 'serif', tag: 'RESTORAN NASI KANDAR', front: 'eatery', wide: true }),
    S(-40, 47, 'HOTEL SRI HARTAMAS', '#f2f2f0', '#1f3f8f', { upper: true, emblem: 'bed', style: 'eave', wall: '#f1f0ec', blade: 'upright' }),
    S(-40, 47, 'COFFEA COFFEE', '#1c1a18', '#f0e6d2', { front: 'cafe', design: 'serif', emblem: 'cup' }),
    S(-63, 52, 'BBQ CHON', '#3a1a18', '#ffffff', { upper: true, zh: '삼거리포차', style: 'tint', wall: '#e8e8e6', floors: 4 }),
    S(-69, 76, 'BESTARI', '#2f8f3a', '#ffffff', { front: 'eatery', tag: 'RESTORAN', blade: 'upright' }),
    S(-69, 76, 'KANGNAM STUDIO', '#d9c2a2', '#5a2a1c', { upper: true, zh: '강남' }),
    S(-79, 87, 'PASAR RAYA KK', '#d8401f', '#ffffff', { front: 'mart', tag: '24 JAM', blade: 'upright', style: 'tint', wall: '#e8e8e6', floors: 4 }),
    H(-88, 97, { style: 'tint', wall: '#eceae6', floors: 4 }),
    // and its south-east side, brown strips between the lots
    S(167, -99, 'KLINIK VET HARTAMAS', '#f3f4f4', '#2a7f9a', { front: 'clinic', emblem: 'cross' }),
    S(147, -92, 'VETDERM', '#bcd6e4', '#24506a', { front: 'clinic', emblem: 'cross' }),
    S(130, -74, 'MANGJEK', '#f4f1ec', '#c8232b', { front: 'eatery', tag: 'RESTORAN' }),
    S(117, -43, 'PUSAT TUISYEN BESTARI', '#1f8a56', '#ffffff', { upper: true, emblem: 'book' }),
    H(-39, 92, { style: 'dark', wall: '#3a1f1e', floors: 3 }),
    S(-55, 110, 'CASABLANCA', '#4a4e54', '#ffffff', { front: 'cafe', design: 'script', style: 'modern', wall: '#5c6167', floors: 3 }),
    // Jalan 25/70A
    S(-25, -70, 'THE PINK SALON', '#e9dfe6', '#8a3a6a', { front: 'salon', design: 'script' }),
    S(-14, -60, 'KLINIK GIGI A', '#f4f5f5', '#2a6fb0', { front: 'clinic', emblem: 'tooth', style: 'tint' }),
    S(-6, -53, 'KLINIK MEDIVIRON', '#24409a', '#f2c62e', { emblem: 'cross', front: 'clinic' }),
    S(-6, -53, 'SWIMMING PRO', '#2f343a', '#ffffff', { upper: true }),
    S(3, -45, 'PORTOBELLO ROAD', '#efe6cc', '#2a2a2c', { upper: true, design: 'serif' }),
    S(3, -45, 'WASHING CLEANING CARPET', '#2fa05a', '#ffffff', { upper: true }),
    S(12, -36, 'PRISTINE DENTAL', '#f1ead6', '#6a5a3a', { upper: true, emblem: 'tooth', design: 'serif' }),
    // Jalan 27/70A and 28/70A
    S(-60, -55, 'NAM HEONG', '#17150f', '#e2bd62', { zh: '南香', front: 'eatery', design: 'serif', blade: 'upright' }),
    S(-52, -65, 'THE SPEX SHOP', '#f3f4f1', '#1f8a56', { emblem: 'glasses', front: 'boutique', blade: 'round' }),
    S(-42, -74, 'TWO PESOS', '#c23a22', '#ffe9b0', { front: 'eatery', design: 'script' }),
    S(-34, -85, 'POLIKLINIK HARTAMAS', '#1f57b0', '#ffffff', { emblem: 'cross', front: 'clinic', blade: 'round' }),
    S(-25, -95, 'FOOK YUEN BURGERS', '#9a2a20', '#ffffff', { front: 'eatery', blade: 'upright' }),
    S(-70, -45, 'LAUNDRY BAR', '#1a1b1d', '#ffffff', { front: 'cafe' }),
    S(-99, -49, 'BUSINESS HOTEL HARTAMAS', '#b3262e', '#ffffff', { style: 'plain', wall: '#e0b34a', trim: '#9b3b4a', floors: 4, front: 'office', emblem: 'bed', blade: 'upright' }),
    S(-21, -83, 'PUSAT REFLEKSOLOGI', '#8fc63a', '#1f4a1a', { front: 'salon', tag: 'SNP SERVICES' }),
    S(14, -104, 'COTTON THAI MASSAGE', '#5a3a26', '#f0d9a8', { front: 'salon', design: 'script' }),
    S(-107, -99, 'POLISH WAX WASH', '#f3f3f1', '#c8232b', { front: 'workshop', emblem: 'wheel' }),
    S(-100, -106, 'BOOK ACCESS', '#22409a', '#ffffff', { front: 'office', emblem: 'book' }),
    // Jalan 29/70A and 30/70A
    H(-188, -145, { style: 'dark', wall: '#2b2622', floors: 3 }),
    S(-176, -149, 'SOULED OUT', '#1c1a17', '#e0b04a', { front: 'cafe', design: 'serif', blade: 'round' }),
    S(-216, -117, 'NASI KANDAR DEEN', '#1f4a2c', '#f2c62e', { front: 'hawker', design: 'plate', tag: '24 JAM' }),
    S(-147, -121, 'GLAMOUR', '#17181a', '#ffffff', { front: 'salon', design: 'serif' }),
    S(-157, -131, '1SIX', '#141517', '#ffffff', { front: 'cafe', style: 'dark', wall: '#232428' }),
    // Jalan Sri Hartamas 22
    H(228, -125, { style: 'plain', wall: '#f2f0e8', trim: '#cfc6a6', floors: 3 }),
    S(228, -125, 'MA SA KI', '#f1efe8', '#1a1a1c', { zh: '焼き鳥 まさき', front: 'eatery' }),
  ],
};
