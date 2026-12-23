import { frontUv, windowUv, type FrontKind } from './facadeArt.ts';
import { condensers, hash, parapet, pick, pipe } from './facadeParts.ts';
import { blades, boardOn, canopy, glazing, inset, walls, type Landmarks } from './landmarkKit.ts';

// Sri Petaling's own: the supermarket in the middle of the shops, the market with the car
// park on top of it, the new mall.

const WHITE = 'plaster#e9e8e2';

export const SRI_PETALING_LANDMARKS = {
  store({ kit, pts, seed, faces, signs, cell, body }) {
    // The Store: blank white walls black with rain, a few small windows high up, roller
    // shutters, a higher hall in the middle, the water tank and the air plant on the roof.
    const top = 8.4;
    body(pts, 0, top, WHITE, 1);
    for (const F of faces) {
      const c = cell(F), n = Math.max(1, Math.round(F.len / 6.5)), w = F.len / n;
      const front = F.oz > 0.7 || F.ox > 0.7; // the sides people go in by
      c.bold.box(F, 0, F.len, top - 1.1, top + 0.5, 0, 0.3, WHITE, 1);
      parapet(c, F, 0, F.len, top, top + 0.5, WHITE, 0.9, 0.3, 0.5);
      for (let i = 0; i < n; i++) {
        const h = hash(seed, i + Math.round(F.len) * 7), a = i * w;
        if (w < 3) continue;
        const what: FrontKind | null = front && h & 1 ? pick(['mart', 'fruit', 'gate', 'mart'] as const, h >>> 2) : (h & 6) === 2 ? 'shutterOld' : null;
        if (what) {
          c.front.rect(F, a + 0.9, a + Math.min(w - 0.5, 5.2), 0.08, 3.1, 0.05, '#ffffff', frontUv(what));
          c.solid.box(F, a + 0.8, a + Math.min(w - 0.4, 5.3), 3.1, 3.4, 0, 0.2, '#8f949a');
        }
        for (let k = 0; k < (h >>> 4) % 4; k++) c.win.rect(F, a + 0.8 + k * 1.5, a + 1.8 + k * 1.5, 5.5, 6.5, 0.04, '#ffffff', windowUv(h & 64 ? 'louvre' : 'casement'));
        if ((h & 0x300) === 0x100) condensers(c, F, a + 1, 3.8, 1 + ((h >>> 10) & 1));
        if ((h & 0x3000) === 0x1000) pipe(c, F, a + 0.25, 0, top - 1.1, h & 0x4000 ? '#b3423a' : '#d9d7d0');
      }
    }
    const hall = inset(pts, 0.56, 0.06);
    body(hall, top, top + 4.6, WHITE, 1, 'metal#9aa1a5');
    for (const F of walls(hall)) {
      const c = cell(F);
      for (let s = 1.4; s + 1.2 < F.len; s += 2.6) if (hash(seed, Math.round(s * 3)) & 1) c.win.rect(F, s, s + 1.1, top + 1.9, top + 2.8, 0.04, '#ffffff', windowUv('louvre'));
      c.bold.box(F, -0.2, F.len + 0.2, top + 3.6, top + 5.1, 0, 0.35, WHITE, 1);
    }
    let cx = 0, cz = 0;
    for (const [x, z] of pts) { cx += x / pts.length; cz += z / pts.length; }
    const far = Math.min(...pts.map((p) => p[1]));
    const roof = kit.at(cx, far + 8).bold;
    roof.block(cx - 6, top + 2.3, far + 6, 17, 3.6, 5.4, 'panels#b5652d', 0, 0.4); // pressed steel, rust brown
    for (let k = 0; k < 4; k++) {
      roof.block(cx + 9 + k * 4.4, top + 1.5, far + 5, 3.4, 2, 2.6, '#dfe3e4', 0, 0.3);
      roof.block(cx + 9 + k * 4.4, top + 1.45, far + 3.68, 2.8, 1.4, 0.06, 'blinds#4a5055');
    }
    signs.push(boardOn(pts, [0, 1], 5.6, 10, 1.7, { name: 'THE STORE', bg: '#f4f3ef', fg: '#1f7a3c', accent: '#e2a62a', tag: 'PASARAYA' }, 0.12));
    signs.push(boardOn(pts, [1, 0], 5.6, 9, 1.6, { name: 'THE STORE', bg: '#f4f3ef', fg: '#1f7a3c', accent: '#e2a62a', tag: 'PASARAYA' }, 0.12));
  },

  decks({ pts, seed, faces, signs, cell, body }) {
    // Pasar Seri Petaling: the market with decks of parking over it, white panels between
    // concrete fins that stand up past the top, red rain pipes down the front.
    body(pts, 0, 13.6, '#3a3d40', 0);
    for (const F of faces) {
      const c = cell(F), n = Math.max(1, Math.round(F.len / 4.3)), w = F.len / n;
      for (const y of [3.7, 7, 10.3, 13.6]) c.bold.box(F, 0, F.len, y - 0.35, y + 0.15, 0, 0.1, 'concrete#c9c8c3', 0.6);
      for (let i = 0; i < n; i++) {
        const h = hash(seed, i + Math.round(F.len)), a = i * w, e = a + w * 0.72;
        // a tall panel, then a slot to see the decks through
        c.bold.box(F, a + 0.18, e, 3.9, 14.6 + (h % 3) * 0.35, 0, 0.2, h & 4 ? 'panels#eceeec' : 'panels#d3d7d6', 0.6);
        c.bold.box(F, a - 0.14, a + 0.14, 0, 15.8, 0, 0.55, WHITE, 0.7);
        for (const y of [3.85, 7.15, 10.45]) c.solid.rect(F, e, a + w - 0.14, y, y + 0.95, 0.05, '#dfe0dc');
        if (i % 3 === 1) pipe(c, F, a - 0.055, 0, 15.6, '#a8432f', 0.55);
        const what = pick<FrontKind>(F.ox > 0.7 ? ['fruit', 'hawker', 'gate', 'fruit'] : ['shutterOld', 'gate', 'shutter', 'shutterOld', 'hawker'], h >>> 5);
        c.front.rect(F, a + 0.3, a + w - 0.3, 0.1, 3.2, 0.05, '#ffffff', frontUv(what));
      }
    }
    signs.push(boardOn(pts, [1, 0], 4.75, 10, 1.7, { name: 'PASAR SERI PETALING', zh: '大城堡巴刹', bg: '#1f5fb4', fg: '#ffffff' }, 0.7));
    signs.push(boardOn(pts, [0, -1], 4.75, 8, 1.5, { name: 'TEMPAT LETAK KERETA', bg: '#f2c81f', fg: '#1a1a1a', tag: '24 JAM' }, 0.7));
    signs.push(boardOn(pts, [0, 1], 4.75, 8, 1.5, { name: 'PASAR SERI PETALING', zh: '大城堡巴刹', bg: '#1f5fb4', fg: '#ffffff' }, 0.7));
  },

  marketplace({ pts, seed, faces, signs, cell, body }) {
    // Urban Marketplace: a glass-fronted mall under decks of parking behind white blades,
    // a tall block of flats on it with dark ribs down its ends.
    body(pts, 0, 19.5, 'panels#dfe2e2', 0.2);
    for (const F of faces) {
      const c = cell(F);
      glazing(c, F, 0.2, 8.6, 4.2, 3.2, 'curtain', '#f0f1f0', seed, 0.1, 0.1);
      if (F.len > 8) canopy(c, F, 4.3, 1.3);
      c.solid.rect(F, 0, F.len, 9, 19.3, 0.03, '#2f3439');
      blades(c, F, 0.8, 8.8, 19.6, 0.06, 0.5, ['#f1f1ee', '#f1f1ee', '#c9cdcf', '#b58a4e'], seed, 0.35);
      c.bold.ledge(F, 0, F.len, 19.2, 20.2, -0.2, 0.3, '#eceeed', 0.2);
    }
    const tower = inset(pts, 0.42), top = 112;
    body(tower, 19.5, top, 'plaster#e3e4e2', 0.2);
    walls(tower).forEach((F, i) => {
      const c = cell(F);
      if (i % 2) {
        const a = F.len * 0.3, b = F.len * 0.7;
        for (const [s, e] of [[0.3, a], [b, F.len - 0.3]]) glazing(c, F.sub(s, e), 20, top - 1, 3.15, 3, 'casement', '#f3f4f2', seed + i, 0.4, 0.8);
        c.solid.rect(F, a, b, 20, top - 1, 0.04, '#3d4247');
        blades(c, F.sub(a, b), 0.95, 20, top - 1, 0.06, 0.55, ['#24272a', '#30353a'], seed, 0.1);
        return;
      }
      glazing(c, F, 20, top - 1, 3.15, 3.2, 'balcony', '#f3f4f2', seed + i, 0.25, 0.15);
      for (const t of [0.24, 0.72]) c.solid.rect(F, F.len * t, F.len * t + 1.5, 20, top - 1, 0.08, '#8f4a3c');
    });
    body(inset(pts, 0.24), top, top + 4, '#8f9499');
    signs.push(boardOn(pts, [0, -1], 11, 16, 2.4, { name: 'URBAN MARKETPLACE', bg: '#1d2023', fg: '#ffffff', design: 'serif' }, 0.62));
    signs.push(boardOn(pts, [1, 0], 11, 12, 2, { name: 'URBAN MARKETPLACE', bg: '#1d2023', fg: '#ffffff', design: 'serif' }, 0.62));
  },
} satisfies Landmarks;
