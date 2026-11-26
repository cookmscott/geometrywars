// Shared constants. World units: x right, y up, origin at the arena's bottom-left.
export const ARENA_W = 1600;
export const ARENA_H = 1000;
export const VIEW_H = 720;

// Sim grids keep the arena's 1.6 aspect so cells stay square.
export const QUALITY = {
  low:    { simW: 128, simH: 80,  dyeW: 640,  dyeH: 400, motes: 64,  iters: 14, bloom: 4, scale: 0.8 },
  medium: { simW: 192, simH: 120, dyeW: 960,  dyeH: 600, motes: 96,  iters: 18, bloom: 5, scale: 1 },
  high:   { simW: 256, simH: 160, dyeW: 1280, dyeH: 800, motes: 128, iters: 22, bloom: 5, scale: 1 },
};
export const QUALITY_ORDER = ['low', 'medium', 'high'];

export const PALETTE = [
  [0.1, 0.85, 1.0],   // cyan
  [1.0, 0.15, 0.7],   // magenta
  [1.0, 0.8, 0.12],   // yellow
  [0.6, 0.32, 1.0],   // violet
  [0.5, 1.0, 0.2],    // lime
  [1.0, 0.45, 0.1],   // orange
];

export const TAU = Math.PI * 2;
export const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
