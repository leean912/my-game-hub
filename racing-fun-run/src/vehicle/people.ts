import { SHINY, Sculpt, type V } from './sculpt.ts';

// The rider's helmet, from Rempit Run's people.ts.

const SHOE = 0x26272b, VISOR = 0x151b22;

/** A helmet, its middle at (0, y, z). `open`: open-faced, the face showing; else a full-face one with a dark visor. */
export function helmet(s: Sculpt, at: V, color: number, skin: number, open: boolean, stripe?: number) {
  const [x, y, z] = at;
  if (open) {
    s.ball([x, y - 0.045, z + 0.015], [0.098, 0.125, 0.112], skin); // the face
    s.loft([[x, y - 0.08, z - 0.03, 0.143, 0.138], [x, y + 0.03, z - 0.012, 0.152, 0.158], [x, y + 0.11, z - 0.008, 0.125, 0.13], [x, y + 0.155, z - 0.01, 0.055, 0.06]], color, SHINY, 12);
    s.box([0.25, 0.018, 0.09], [x, y + 0.035, z + 0.165], color, SHINY, 0.25); // peak
    // The front of the shell is cut away over the face: a dark opening with the face in it.
    s.box([0.2, 0.105, 0.03], [x, y - 0.03, z + 0.128], skin);
    s.box([0.205, 0.03, 0.02], [x, y - 0.002, z + 0.137], VISOR, SHINY); // shades
    s.box([0.22, 0.025, 0.03], [x, y - 0.115, z + 0.06], SHOE); // chin strap
  } else {
    s.loft([[x, y - 0.135, z + 0.03, 0.098, 0.115], [x, y - 0.06, z + 0.022, 0.135, 0.165], [x, y + 0.03, z, 0.148, 0.165], [x, y + 0.11, z - 0.012, 0.118, 0.135], [x, y + 0.155, z - 0.015, 0.05, 0.06]], color, SHINY, 12);
    // Visor, wrapped round the front, and the vents.
    s.loft([[x, y - 0.045, z + 0.036, 0.122, 0.16], [x, y + 0.035, z + 0.02, 0.132, 0.16], [x, y + 0.062, z + 0.014, 0.12, 0.148]], VISOR, SHINY, 12);
    s.box([0.07, 0.022, 0.02], [x, y - 0.095, z + 0.172], VISOR, SHINY);
    if (stripe !== undefined) s.box([0.055, 0.02, 0.22], [x, y + 0.142, z - 0.02], stripe, SHINY, -0.06);
  }
  return s;
}
