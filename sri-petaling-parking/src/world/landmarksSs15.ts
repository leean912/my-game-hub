import { windowUv } from './facadeArt.ts';
import { awning, barrel, hash, parapet, pick, rail } from './facadeParts.ts';
import { blades, boardOn, canopy, flats, glazing, hipped, inset, round, walls, type Landmarks } from './landmarkKit.ts';

// SS15's own: the mall and its towers, the university, the market, the offices by it.
export const SS15_LANDMARKS = {
  courtyard({ kit, pts, seed, faces, signs, cell, body }) {
    // SS15 Courtyard: a dark podium with railed balconies, slatted screens and a glass
    // canopy; car park floors behind coloured blades; the flats above, set back.
    body(pts, 0, 23.5, 'concrete#565a5f', 0.5);
    for (const F of faces) {
      const c = cell(F), n = Math.max(1, Math.round(F.len / 9)), w = F.len / n;
      c.bold.box(F, 0, F.len, 4.25, 4.55, 0, 0.55, '#3b3f44'); // the balcony along the first floor
      if (F.len > 5) rail(c, F, 0.1, F.len - 0.1, 4.55, 1, 0.52, '#8b9095');
      for (let i = 0; i < n; i++) {
        const h = hash(seed, i + Math.round(F.len));
        if (h & 1) {
          for (let s = i * w + 0.5; s < (i + 1) * w - 0.5; s += 0.5) c.solid.rect(F, s, s + 0.26, 4.7, 7.6, 0.05, h & 2 ? '#d8c088' : '#23262a');
        } else c.win.rect(F, i * w + 0.4, (i + 1) * w - 0.4, 4.6, 7.7, 0.05, '#ffffff', windowUv('green', (h & 12) === 0));
        c.win.rect(F, i * w + 0.5, (i + 1) * w - 0.5, 9.6, 11.6, 0.05, '#ffffff', windowUv('tinted', (h & 48) === 0));
        if ((h & 0x300) === 0x100) awning(c, F, i * w + 0.4, (i + 1) * w - 0.4, 3.9, 0.9, ['#a3262a', '#a3262a']);
      }
      if (F.len > 8) canopy(c, F, 8.2, 1.4, 'green');
      for (let y = 13.4; y < 23; y += 3.1) c.solid.ledge(F, 0, F.len, y, y + 0.9, 0, 0.1, '#3a3e43');
      blades(c, F, 0.62, 13.2, 23.6, 0.1, 0.5, ['#6d7a2f', '#a59a35', '#7d4a30', '#4f5a34', '#8f7a3a', '#5b3a2c'], seed);
    }
    const tower = inset(pts, 0.52, 0.06);
    body(tower, 23.5, 66, 'plaster#e4e2dc', 0.3);
    for (const F of walls(tower)) {
      const c = cell(F);
      flats(kit, F, 24, 65, seed);
      for (const s of [0, F.len - 1.4]) c.solid.box(F, s, s + 1.4, 23.5, 66.6, 0, 0.3, 'plaster#d9a94a');
    }
    signs.push(boardOn(pts, [0, 1], 12.5, 11, 1.6, { name: 'SS15 COURTYARD', bg: '#22262b', fg: '#ffffff', design: 'serif' }, 0.6));
    signs.push(boardOn(pts, [1, 0], 12.5, 9, 1.5, { name: 'JAYA GROCER', bg: '#c8102e', fg: '#ffffff' }, 0.6));
  },

  subang({ pts, seed, faces, signs, cell, body }) {
    // Subang Square: beige, with rows of square windows, blue glass between its piers.
    body(pts, 0, 17, 'plaster#d8cdb2', 0.45);
    for (const F of faces) {
      const c = cell(F);
      glazing(c, F, 4.6, 16.6, 4, 3.2, 'tinted', '#c6b999', seed, 0.5, 0.9);
      for (let s = 0; s <= F.len; s += Math.max(6, F.len / Math.max(1, Math.round(F.len / 9.6)))) c.bold.box(F, Math.min(s, F.len - 0.7), Math.min(s, F.len - 0.7) + 0.7, 0, 17.6, 0, 0.4, 'plaster#cbbd9c', 0.4);
      if (F.len > 8) canopy(c, F, 4.15);
    }
    const tower = inset(pts, 0.6, -0.1);
    body(tower, 17, 54, 'plaster#d5c9ac', 0.4);
    for (const F of walls(tower)) {
      const c = cell(F);
      glazing(c, F.sub(1.3, F.len - 1.3), 17.4, 53, 3.3, 2.6, 'curtain', '#dfe4e8', seed + 1, 0.06, 0.3);
      for (const s of [0, F.len / 2 - 0.6, F.len - 1.2]) c.bold.box(F, s, s + 1.2, 17, 56, 0, 0.5, 'plaster#d5c9ac', 0.4);
    }
    body(inset(pts, 0.4, -0.1), 54, 58, 'plaster#d5c9ac');
    signs.push(boardOn(pts, [0, 1], 15.4, 12, 1.6, { name: 'Subang Square', bg: '#d8cdb2', fg: '#3b4350', design: 'serif' }, 0.55));
    signs.push(boardOn(pts, [1, 0], 15.4, 10, 1.6, { name: 'Subang Square', bg: '#d8cdb2', fg: '#3b4350', design: 'serif' }, 0.55));
  },

  asiae({ pts, seed, faces, signs, cell, body }) {
    // Asia e University: a white tower with a round glass bay ringed in white slabs, one side in dark slats.
    body(pts, 0, 31, 'plaster#e6e8e9', 0.4);
    const long = faces.slice().sort((a, b) => b.len - a.len)[1] ?? faces[0];
    for (const F of faces) {
      const c = cell(F);
      if (F === long) { c.solid.rect(F, 0.3, F.len - 0.3, 5, 30.6, 0.05, 'slats#4a4c50'); continue; }
      glazing(c, F, 4.4, 30.4, 3.25, 3, 'curtain', '#f7f8f9', seed, 0.4, 0.9);
    }
    // the drum on the corner that looks down the street
    let at = pts[0];
    for (const p of pts) if (p[1] - p[0] * 0.6 > at[1] - at[0] * 0.6) at = p;
    const [cx, cz] = at;
    // held a little inside the walls so it never stands further out than the collider allows at street level
    for (const F of walls(round(cx, cz, 5.2, 14), 0.5)) glazing(cell(F), F, 6.6, 33, 3.3, 3, 'curtain', null, seed + 2, 0.02, 0.2);
    body(round(cx, cz, 5.1, 14), 6.3, 33, '#dfe3e6', 0);
    for (let y = 6.6; y <= 33; y += 3.3) body(round(cx, cz, 5.75, 14), y - 0.35, y, '#f7f8f9', 0.3, '#f7f8f9');
    body(round(cx, cz, 3.2, 14), 33, 36, '#eceeef', 0.3);
    signs.push(boardOn(pts, [-0.7, 0.7], 12, 7.5, 2.2, { name: 'ASIA e UNIVERSITY', bg: '#f6f7f8', fg: '#8c1d25', design: 'plain' }, 0.4));
  },

  asiaeWing({ pts, seed, faces, cell, body }) {
    body(pts, 0, 24, 'plaster#dfe2e3', 0.4);
    for (const F of faces) glazing(cell(F), F, 4.4, 23.4, 3.2, 2.8, 'tinted', '#f7f8f9', seed, 0.3, 0.8);
  },

  market({ kit, pts, faces, signs, cell, body }) {
    // Pasar SS15: low walls under great orange-red roofs on dark steel.
    body(pts, 0, 5.2, 'plaster#8f8a82', 0.7);
    for (const F of faces) {
      const c = cell(F);
      for (let s = 0.2; s < F.len; s += 4.2) c.solid.box(F, s, s + 0.3, 0, 7.4, 0, 0.24, '#3b3836');
      c.solid.ledge(F, 0, F.len, 4.9, 5.25, 0, 0.3, '#4b4642');
      if (F.len > 10) c.bold.tiles(F, -0.3, F.len + 0.3, 5.5, 0.95, 6.7, -0.4, '#a5482f');
    }
    hipped(kit, pts, 6.6, 0.2, '#a94b31');
    signs.push(boardOn(pts, [0, -1], 4.3, 9, 1.2, { name: 'PASAR SS15', zh: '巴刹', bg: '#1f6b3a', fg: '#ffffff' }, 0.45));
  },

  carpark({ pts, seed, faces, signs, cell, body }) {
    // Open decks on dark steel: a parapet and rail at each floor, plants along some of them.
    body(inset(pts, 0.9), 0, 9.6, '#3c4045', 0);
    for (const F of faces) {
      const c = cell(F);
      for (let s = 0; s < F.len; s += 6) c.bold.box(F, s, s + 0.4, 0, 10.4, -0.4, 0.04, '#4a4e53');
      for (const y of [0, 3.2, 6.4, 9.6]) {
        c.bold.box(F, 0, F.len, y === 0 ? 0 : y - 0.35, y + (y === 0 ? 1.0 : 0.3), -0.25, 0.06, 'concrete#a9a69e', 0.7);
        if (!y) continue;
        rail(c, F, 0, F.len, y + 0.3, 0.9, 0.02, '#5b6066');
        for (let s = 1, i = 0; s < F.len - 2; s += 3.1, i++) if (hash(seed + y * 7, i) & 1) c.solid.box(F, s, s + 2, y + 0.2, y + 0.75 + (hash(i, 3) % 4) * 0.12, 0.02, 0.4, 'grass#5f7f3c');
      }
    }
    signs.push(boardOn(pts, [0, -1], 4.3, 6, 1.1, { name: 'TEMPAT LETAK KERETA', bg: '#1d4fa3', fg: '#ffffff' }, 0.2));
  },

  podium({ kit, pts, seed, faces, cell, body }) {
    // Condos over a car park podium screened with coloured blades.
    body(pts, 0, 14, 'plaster#a9a9a6', 0.5);
    for (const F of faces) {
      const c = cell(F);
      glazing(c, F, 0.6, 7.4, 3.4, 4, 'tinted', '#8f8f8c', seed, 0.5);
      blades(c, F, 0.95, 7.6, 14, 0.06, 0.42, ['#8d9a7a', '#a48d7a', '#8b93a6', '#b0aa9a', '#97a58a'], seed + 3);
      c.bold.ledge(F, 0, F.len, 13.9, 14.4, -0.2, 0.2, '#c9c8c3', 0.4);
    }
    const tower = inset(pts, 0.5), top = 50 + (hash(seed, 4) % 5) * 4;
    body(tower, 14, top, 'plaster#dcd9d2', 0.35);
    for (const F of walls(tower)) {
      flats(kit, F, 14.6, top - 0.6, seed);
      cell(F).solid.box(F, F.len * 0.44, F.len * 0.56, 14, top + 0.6, 0, 0.35, pick(['#8f5b45', '#7c8790', '#a7793f'], seed));
    }
    body(inset(pts, 0.3), top, top + 3, '#8f9499');
  },

  offices({ pts, seed, faces, cell, body }) {
    // Cream offices, a bowed bay of blue-green glass to each, under its own curved metal roof.
    body(pts, 0, 18.5, 'plaster#ddd2b8', 0.6);
    for (const F of faces) {
      const c = cell(F), n = Math.max(1, Math.round(F.len / 8)), w = F.len / n;
      for (let i = 0; i < n; i++) {
        const a = i * w, half = Math.min(2.5, w * 0.34), m = a + w * 0.42, k = 5;
        const bow = (t: number): [number, number] => [m + (t * 2 - 1) * half, Math.sin(Math.PI * (0.12 + 0.76 * t)) * 1.35 - 0.45];
        for (let r = 0; r < 4; r++) for (let q = 0; q < k; q++) {
          const [s0, d0] = bow(q / k), [s1, d1] = bow((q + 1) / k), y = 4.5 + r * 3.5;
          c.win.quad(F.p(s0, y, d0), F.p(s1, y, d1), F.p(s1, y + 3.4, d1), F.p(s0, y + 3.4, d0), '#ffffff', windowUv(hash(seed, i) & 1 ? 'green' : 'curtain', (hash(seed + r, i * 5 + q) & 7) < 2));
          c.solid.quad(F.p(s0, y + 3.4, d0 + 0.03), F.p(s1, y + 3.4, d1 + 0.03), F.p(s1, y + 3.52, d1 + 0.03), F.p(s0, y + 3.52, d0 + 0.03), '#c9d3da');
        }
        for (let r = 0; r < 4; r++) c.win.rect(F, m + half + 0.5, a + w - 0.35, 5.2 + r * 3.5, 6.9 + r * 3.5, 0.04, '#ffffff', windowUv('casement', (hash(seed + r, i) & 7) < 2));
        barrel(c, F, m - half - 0.5, m + half + 0.5, 18.6, 1.5, -5, 1.5, '#8d9aa3', '#c9d3da');
        c.bold.box(F, a, a + 0.3, 0, 19.3, 0, 0.35, 'plaster#cfc3a5', 0.6);
      }
      parapet(c, F, 0, F.len, 18.5, 18.5, 'plaster#ddd2b8', 0.4);
    }
  },
} satisfies Landmarks;
