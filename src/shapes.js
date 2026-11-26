// 3D wireframe solids, tumbled and projected into the 2D arena, plus a tiny
// stroke font for score numbers.

const PHI = (1 + Math.sqrt(5)) / 2;

function nearestEdges(verts) {
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let min = Infinity;
  for (let i = 0; i < verts.length; i++) {
    for (let j = i + 1; j < verts.length; j++) min = Math.min(min, dist(verts[i], verts[j]));
  }
  const edges = [];
  for (let i = 0; i < verts.length; i++) {
    for (let j = i + 1; j < verts.length; j++) if (dist(verts[i], verts[j]) < min * 1.01) edges.push([i, j]);
  }
  return edges;
}

function build(verts, edges) {
  let max = 0;
  for (const p of verts) max = Math.max(max, Math.hypot(p[0], p[1], p[2]));
  const v = new Float32Array(verts.length * 3);
  verts.forEach((p, i) => { v[i * 3] = p[0] / max; v[i * 3 + 1] = p[1] / max; v[i * 3 + 2] = p[2] / max; });
  if (!edges) edges = nearestEdges(verts);
  const e = new Uint8Array(edges.length * 2);
  edges.forEach((p, i) => { e[i * 2] = p[0]; e[i * 2 + 1] = p[1]; });
  return { v, e, nv: verts.length, ne: edges.length };
}

const TETRA = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
const ALL6 = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];

function ringVerts(n, radius, z, phase = 0) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = phase + i * Math.PI * 2 / n;
    out.push([Math.cos(a) * radius, Math.sin(a) * radius, z]);
  }
  return out;
}

function antiprism(n, h) {
  const verts = [...ringVerts(n, 1, h), ...ringVerts(n, 1, -h, Math.PI / n)];
  const edges = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    edges.push([i, j], [n + i, n + j], [i, n + i], [j, n + i]);
  }
  return build(verts, edges);
}

function bipyramid(n, h) {
  const verts = [...ringVerts(n, 1, 0), [0, 0, h], [0, 0, -h]];
  const edges = [];
  for (let i = 0; i < n; i++) edges.push([i, (i + 1) % n], [i, n], [i, n + 1]);
  return build(verts, edges);
}

function icosaVerts() {
  const out = [];
  for (const a of [-1, 1]) for (const b of [-PHI, PHI]) out.push([0, a, b], [a, b, 0], [b, 0, a]);
  return out;
}

function dodecaVerts() {
  const out = [];
  const i = 1 / PHI;
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) out.push([x, y, z]);
  for (const a of [-i, i]) for (const b of [-PHI, PHI]) out.push([0, a, b], [a, b, 0], [b, 0, a]);
  return out;
}

export const MESH = {
  tetra: build(TETRA, ALL6),
  octa: build([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]),
  cube: build([[1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1], [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1]]),
  icosa: build(icosaVerts()),
  dodeca: build(dodecaVerts()),
  // two interlocked tetrahedra
  stella: build([...TETRA, ...TETRA.map((p) => [-p[0], -p[1], -p[2]])],
    [...ALL6, ...ALL6.map((p) => [p[0] + 4, p[1] + 4])]),
  anti: antiprism(4, 0.62),
  bipyr: bipyramid(5, 0.5),
  // a dart pointing along +x
  spike: build(
    [[1.5, 0, 0], [-0.9, 0, 0], [-0.25, 0.42, 0], [-0.25, 0, 0.42], [-0.25, -0.42, 0], [-0.25, 0, -0.42]],
    [[0, 2], [0, 3], [0, 4], [0, 5], [1, 2], [1, 3], [1, 4], [1, 5], [2, 3], [3, 4], [4, 5], [5, 2]]),
  // the player's ship: swept wings, a notch at the tail and a dorsal fin
  ship: build(
    [[1.05, 0, 0], [-0.75, 0.74, 0], [-0.75, -0.74, 0], [-0.3, 0, 0], [-0.5, 0, 0.36]],
    [[0, 1], [0, 2], [1, 3], [2, 3], [0, 4], [4, 1], [4, 2], [4, 3]]),
};

const tmp = new Float32Array(64 * 3);

// Rotates by rx, then ry, then rz, applies a weak perspective so near edges
// loom, and dims edges that are further from the viewer.
export function drawMesh(L, m, x, y, s, rx, ry, rz, r, g, b, w) {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const v = m.v;
  for (let i = 0; i < m.nv; i++) {
    const vx = v[i * 3], vy = v[i * 3 + 1], vz = v[i * 3 + 2];
    const y1 = vy * cx - vz * sx, z1 = vy * sx + vz * cx;
    const x2 = vx * cy + z1 * sy, z2 = -vx * sy + z1 * cy;
    const x3 = x2 * cz - y1 * sz, y3 = x2 * sz + y1 * cz;
    const p = s * (1 + z2 * 0.28);
    tmp[i * 3] = x + x3 * p; tmp[i * 3 + 1] = y + y3 * p; tmp[i * 3 + 2] = z2;
  }
  const e = m.e;
  for (let i = 0; i < m.ne; i++) {
    const a = e[i * 2] * 3, c = e[i * 2 + 1] * 3;
    const k = 0.62 + 0.38 * (tmp[a + 2] + tmp[c + 2]) * 0.5;
    L.seg(tmp[a], tmp[a + 1], tmp[c], tmp[c + 1], w, r * k, g * k, b * k);
  }
}

// Seven-segment strokes in a 1 x 2 box: bit order A B C D E F G.
const SEG = [
  [0, 2, 1, 2], [1, 2, 1, 1], [1, 1, 1, 0], [0, 0, 1, 0], [0, 0, 0, 1], [0, 1, 0, 2], [0, 1, 1, 1],
];
const DIGIT = [0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110, 0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111];

export function drawNumber(L, text, x, y, h, r, g, b, w) {
  const u = h / 2;                 // one box unit
  const adv = u * 1.6;
  let px = x - (text.length * adv - u * 0.6) / 2;
  const line = (x0, y0, x1, y1) => {
    L.seg(px + (x0 + y0 * 0.18) * u, y + y0 * u, px + (x1 + y1 * 0.18) * u, y + y1 * u, w, r, g, b);
  };
  for (const ch of text) {
    if (ch === 'x') {
      line(0, 0.35, 1, 1.35); line(0, 1.35, 1, 0.35);
    } else if (ch === '+') {
      line(0, 1, 1, 1); line(0.5, 0.5, 0.5, 1.5);
    } else {
      const bits = DIGIT[ch.charCodeAt(0) - 48];
      if (bits !== undefined) {
        for (let i = 0; i < 7; i++) if (bits & (1 << i)) line(SEG[i][0], SEG[i][1], SEG[i][2], SEG[i][3]);
      }
    }
    px += adv;
  }
}
