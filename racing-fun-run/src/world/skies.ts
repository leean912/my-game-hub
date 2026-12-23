import type { Look, SkyKind } from './env.ts';

// What each race's sky, light and haze look like (env.ts puts them up). Tune them here.

/** Genting: morning and midday over the hills, and the inside of a cloud. */
export const GENTING_SKIES: Partial<Record<SkyKind, Look>> = {
  // Monday morning, the sun coming over the ridges to the east, haze lying in the valleys.
  morning: {
    top: 0x3a78c2, mid: 0x93bbdc, horizon: 0xeed9b6, sunDir: [0.8, 0.66, 0.3], sun: 0xffd29a, haze: 0.9, disc: 0.028,
    clouds: 0.46, cloudLit: 0xfff3e0, cloudDark: 0x9ea7ba, stars: 0, city: 0, ground: 0x46503c,
    fog: 0xddd6c4, fogNear: 180, fogFar: 4200, light: 0xffe2b8, lightI: 3.2, hemiSky: 0xd6e4fb, hemiGround: 0x7c7f55, hemiI: 1.15, envI: 0.7, exposure: 0.96, wind: 0.5,
    rain: 0x949da3,
  },
  // The weekend, noon: hard light, deep blue, big white clouds over the peaks.
  noon: {
    top: 0x1f63b8, mid: 0x6fa9dd, horizon: 0xd3e5f2, sunDir: [0.35, 1, 0.45], sun: 0xffffff, haze: 0.6, disc: 0.024,
    clouds: 0.55, cloudLit: 0xffffff, cloudDark: 0xa9b7c9, stars: 0, city: 0, ground: 0x4c5744,
    fog: 0xcadbe8, fogNear: 240, fogFar: 4600, light: 0xfff8ec, lightI: 3.2, hemiSky: 0xe0ebfa, hemiGround: 0x7f8662, hemiI: 1.2, envI: 0.65, exposure: 0.95, wind: 0.8,
    rain: 0x8d979f,
  },
  // Evil: a dull day at the bottom, and then you're inside the cloud.
  mist: {
    top: 0x8d99a3, mid: 0xa4aeb6, horizon: 0xbcc4c9, sunDir: [0.3, 1, 0.42], sun: 0xe6ebee, haze: 0.2, disc: 0,
    clouds: 0.8, cloudLit: 0xc6ced3, cloudDark: 0x808b95, stars: 0, city: 0, ground: 0x4a5148,
    fog: 0xb4bdc3, fogNear: 200, fogFar: 4200, light: 0xe8eef2, lightI: 1.7, hemiSky: 0xccd6dd, hemiGround: 0x6a7060, hemiI: 1.15, envI: 0.75, exposure: 0.92, wind: 1.3,
    cloud: 0xaab4ba, cloudFar: 81,
  },
};

/** Sepang: a hard tropical noon, a hazy gold afternoon, and the afternoon storm. */
export const SEPANG_SKIES: Partial<Record<SkyKind, Look>> = {
  noon: {
    top: 0x1f63b8, mid: 0x6fa9dd, horizon: 0xd3e5f2, sunDir: [0.3, 1, 0.42], sun: 0xffffff, haze: 0.6, disc: 0.024,
    clouds: 0.5, cloudLit: 0xffffff, cloudDark: 0xa9b7c9, stars: 0, city: 0, ground: 0x54574a,
    fog: 0xcfdfec, fogNear: 420, fogFar: 4200, light: 0xfff8ec, lightI: 3.0, hemiSky: 0xe6ecf4, hemiGround: 0x8d8a72, hemiI: 1.4, envI: 0.55, exposure: 0.98, wind: 0.8,
    rain: 0x8f9aa2,
  },
  afternoon: {
    top: 0x3a70b0, mid: 0x92b6d4, horizon: 0xf0dcb8, sunDir: [-0.72, 0.52, 0.34], sun: 0xffdca6, haze: 1, disc: 0.028,
    clouds: 0.62, cloudLit: 0xfff0d6, cloudDark: 0x8f98ab, stars: 0, city: 0, ground: 0x52513f,
    fog: 0xded3bd, fogNear: 320, fogFar: 3600, light: 0xffe2b4, lightI: 2.9, hemiSky: 0xe0e4ee, hemiGround: 0x8a7f60, hemiI: 1.25, envI: 0.6, exposure: 0.98, wind: 0.6,
    rain: 0x969b9f,
  },
  storm: {
    top: 0x3b444e, mid: 0x5b6670, horizon: 0x87919a, sunDir: [-0.3, 1, 0.4], sun: 0x9fabb8, haze: 0.12, disc: 0,
    clouds: 0.92, cloudLit: 0x7b8690, cloudDark: 0x2c343c, stars: 0, city: 0, ground: 0x2e3334,
    fog: 0x737e87, fogNear: 60, fogFar: 1100, light: 0xc9d2dc, lightI: 0.8, hemiSky: 0xaeb8c2, hemiGround: 0x3b4430, hemiI: 0.9, envI: 0.95, exposure: 1.0, wind: 3,
  },
};
