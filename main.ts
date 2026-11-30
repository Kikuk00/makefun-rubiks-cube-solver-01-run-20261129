// A Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, written from
// the algorithm, with all move and pruning tables generated at startup from the
// cube's own move definitions. No lookup data is shipped: everything is derived
// here, so the entry is one small source file.
//
// The search is budgeted by work, never by the clock: every cube gets a fixed
// number of search nodes, so two runs of the program write byte-identical output.
// Nothing is read from the environment except the input/output directory paths
// (the kit starter's convention, for local testing); the solutions do not depend
// on them. No clock is read anywhere.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// The cube
// ---------------------------------------------------------------------------
// Faces U R F D L B, numbered 0..5. A move is face * 3 + power, power 0 a
// clockwise quarter turn, 1 a half turn, 2 a counter-clockwise quarter turn.
// A cubie state is four arrays: cp/co (8 corners), ep/eo (12 edges).
// Corner slots: URF UFL ULB UBR DFR DLF DBL DRB; edge slots:
// UR UF UL UB DR DF DL DB FR FL BL BR.

const FACES = 'URFDLB';

// The six face turns as cubie permutations. Applying a turn b to a state:
// the cubie now at slot `to` is the one that was at slot b.cp[to] (corners)
// or b.ep[to] (edges), twisted by b.co[to] / flipped by b.eo[to]. This is the
// cube's own definition of a clockwise quarter turn of each face.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A cubie state as four plain arrays (used while generating tables).
type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// Returns a fresh cubie: this state after one quarter turn of `face`.
function quarterTurn(c: Cubie, face: number): Cubie {
  const b = BASIC[face];
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = c.cp[b.cp[to]];
    co[to] = (c.co[b.cp[to]] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = c.ep[b.ep[to]];
    eo[to] = (c.eo[b.ep[to]] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// Returns a fresh cubie: this state after move m (face * 3 + power).
function applyMove(c: Cubie, m: number): Cubie {
  const face = (m / 3) | 0;
  let out = c;
  for (let k = 0; k <= m % 3; k++) out = quarterTurn(out, face);
  return out;
}

// ---------------------------------------------------------------------------
// Facelets
// ---------------------------------------------------------------------------
// The facelet string is Kociemba's: 54 letters, faces U R F D L B, nine
// facelets each, row by row as the face is seen from outside. The tables below
// name, for each corner and edge slot, which facelet positions hold its
// stickers: f(face, n) = 9 * faceIndex + n - 1.
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cubie state a facelet string names, or null when it names no cube.
function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// The facelet string a cubie state names.
function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates and their move tables
// ---------------------------------------------------------------------------
// Phase 1 (reach the subgroup G1 = <U, D, R2, L2, F2, B2>) is tracked with
//   twist: corner orientations, 3^7 = 2187 (the 8th corner follows from the sum)
//   flip:  edge orientations, 2^11 = 2048 (the 12th edge follows from parity)
//   slice: which 4 of the 12 edge slots hold the middle-slice edges, C(12,4) = 495
// Phase 2 (solve inside G1, where every corner and edge is oriented) uses
//   cperm: corner permutation, 8! = 40320
//   eperm: permutation of the 8 U/D edges, 8! = 40320
//   sperm: permutation of the 4 middle-slice edges, 4! = 24
// A move table maps (coordinate, move) to the new coordinate. Each table is
// built by taking the cubie that carries only that coordinate, applying the
// move to it, and reading the coordinate back: no table is shipped, each is
// derived here from the move definitions above.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729];

// Binomial coefficients C(n, k) for n <= 12.
const CH: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CH.push(new Array<number>(13).fill(0));
  CH[n][0] = 1;
  for (let k = 1; k <= n; k++) CH[n][k] = CH[n - 1][k - 1] + CH[n - 1][k];
}

// Lehmer code of a permutation p of length n (0..n!-1).
function permIndex(p: number[], n: number): number {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

// The permutation of length n with the given Lehmer code, into out.
function permFromIndex(idx: number, n: number, out: number[]): void {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < n; i++) {
    const q = FACT[n - 1 - i];
    const d = (idx / q) | 0;
    idx -= d * q;
    out[i] = avail.splice(d, 1)[0];
  }
}

// --- coordinate extraction from a cubie ---
function twistOf(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t += c.co[i] * POW3[i];
  return t;
}
function flipOf(c: Cubie): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f += c.eo[i] * (1 << i);
  return f;
}
// Index of the set of edge slots holding the middle edges FR FL BL BR (8..11):
// with the slots sorted a < b < c < d, C(a,1) + C(b,2) + C(c,3) + C(d,4).
function sliceOf(c: Cubie): number {
  const pos = [-1, -1, -1, -1];
  let k = 0;
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos[k++] = i;
  return CH[pos[0]][1] + CH[pos[1]][2] + CH[pos[2]][3] + CH[pos[3]][4];
}
function cpermOf(c: Cubie): number {
  return permIndex(c.cp, 8);
}
function epermOf(c: Cubie): number {
  return permIndex(c.ep.slice(0, 8), 8);
}
function spermOf(c: Cubie): number {
  return permIndex([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8], 4);
}

// --- cubies carrying only one coordinate (all else solved) ---
function cubieFromTwist(t: number): Cubie {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    c.co[i] = t % 3;
    sum += c.co[i];
    t = (t / 3) | 0;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
function cubieFromFlip(f: number): Cubie {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    c.eo[i] = (f >> i) & 1;
    sum += c.eo[i];
  }
  c.eo[11] = sum % 2;
  return c;
}
function cubieFromSlice(s: number): Cubie {
  const c = solvedCubie();
  const pos = [0, 0, 0, 0];
  let d = 11;
  while (CH[d][4] > s) d--;
  pos[3] = d;
  s -= CH[d][4];
  let cc = d - 1;
  while (CH[cc][3] > s) cc--;
  pos[2] = cc;
  s -= CH[cc][3];
  let b = cc - 1;
  while (CH[b][2] > s) b--;
  pos[1] = b;
  s -= CH[b][2];
  let a = b - 1;
  while (CH[a][1] > s) a--;
  pos[0] = a;
  // The four slots in pos hold the middle edges (8..11); the other eight
  // slots hold the U/D edges (0..7) in order, so ep stays a permutation.
  let j = 0;
  for (let i = 0; i < 12; i++) if (i !== pos[0] && i !== pos[1] && i !== pos[2] && i !== pos[3]) c.ep[i] = j++;
  for (let k = 0; k < 4; k++) c.ep[pos[k]] = 8 + k;
  return c;
}
function cubieFromCperm(p: number): Cubie {
  const c = solvedCubie();
  permFromIndex(p, 8, c.cp);
  return c;
}
function cubieFromEperm(p: number): Cubie {
  const c = solvedCubie();
  permFromIndex(p, 8, c.ep);
  return c;
}
function cubieFromSperm(p: number): Cubie {
  const c = solvedCubie();
  const q = [0, 0, 0, 0];
  permFromIndex(p, 4, q);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + q[i];
  return c;
}

// Move tables, built once at startup. Indexed [coordinate * 18 + move].
let TWIST_MOVE: Uint16Array;
let FLIP_MOVE: Uint16Array;
let SLICE_MOVE: Uint16Array;
let CPERM_MOVE: Uint16Array;
let EPERM_MOVE: Uint16Array;
let SPERM_MOVE: Uint16Array;

function buildMoveTables(): void {
  TWIST_MOVE = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const c = cubieFromTwist(t);
    for (let m = 0; m < 18; m++) TWIST_MOVE[t * 18 + m] = twistOf(applyMove(c, m));
  }
  FLIP_MOVE = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const c = cubieFromFlip(f);
    for (let m = 0; m < 18; m++) FLIP_MOVE[f * 18 + m] = flipOf(applyMove(c, m));
  }
  SLICE_MOVE = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const c = cubieFromSlice(s);
    for (let m = 0; m < 18; m++) SLICE_MOVE[s * 18 + m] = sliceOf(applyMove(c, m));
  }
  CPERM_MOVE = new Uint16Array(40320 * 18);
  for (let p = 0; p < 40320; p++) {
    const c = cubieFromCperm(p);
    for (let m = 0; m < 18; m++) CPERM_MOVE[p * 18 + m] = cpermOf(applyMove(c, m));
  }
  // The edge-permutation and slice-permutation tables are only meaningful
  // under phase-2 moves (U, D quarter turns and half turns of R, L, F, B),
  // which keep the U/D edges and the middle edges in their own slots; only
  // those entries are filled, and only those are ever read.
  EPERM_MOVE = new Uint16Array(40320 * 18);
  SPERM_MOVE = new Uint16Array(24 * 18);
  for (let p = 0; p < 40320; p++) {
    const c = cubieFromEperm(p);
    for (const m of PHASE2_MOVES) EPERM_MOVE[p * 18 + m] = epermOf(applyMove(c, m));
  }
  for (let p = 0; p < 24; p++) {
    const c = cubieFromSperm(p);
    for (const m of PHASE2_MOVES) SPERM_MOVE[p * 18 + m] = spermOf(applyMove(c, m));
  }
}

// ---------------------------------------------------------------------------
// Pruning tables
// ---------------------------------------------------------------------------
// A pruning table holds, for a pair of coordinates, the fewest moves that can
// reach the solved pair: a lower bound on the moves still needed, exact for
// that pair alone. Phase 1 uses (twist, slice) and (flip, slice); phase 2
// uses (corner permutation, slice permutation) and (edge permutation, slice
// permutation). Each is built by breadth-first search from the solved pair,
// expanding every move the phase allows.

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase-2 moves: quarter turns of U and D, half turns of R, L, F and B.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let PRUNE_TWIST_SLICE: Int8Array;
let PRUNE_FLIP_SLICE: Int8Array;
let PRUNE_CP_SLICE: Int8Array;
let PRUNE_EP_SLICE: Int8Array;

function buildPrune(n1: number, n2: number, mv1: Uint16Array, mv2: Uint16Array, moves: number[], start: number): Int8Array {
  const size = n1 * n2;
  const dist = new Int8Array(size);
  dist.fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const idx = queue[head++];
    const d = dist[idx];
    const c1 = (idx / n2) | 0;
    const c2 = idx - c1 * n2;
    const base1 = c1 * 18;
    const base2 = c2 * 18;
    for (let k = 0; k < moves.length; k++) {
      const m = moves[k];
      const ni = mv1[base1 + m] * n2 + mv2[base2 + m];
      if (dist[ni] === -1) {
        dist[ni] = d + 1;
        queue[tail++] = ni;
      }
    }
  }
  return dist;
}

function buildPruneTables(): void {
  // The solved pair for the phase-1 tables is (twist 0, slice 494): the
  // solved cube's middle edges sit in the last four slots, which this
  // ranking numbers 494, not 0. The phase-2 pairs solve at (0, 0).
  PRUNE_TWIST_SLICE = buildPrune(2187, 495, TWIST_MOVE, SLICE_MOVE, ALL_MOVES, 494);
  PRUNE_FLIP_SLICE = buildPrune(2048, 495, FLIP_MOVE, SLICE_MOVE, ALL_MOVES, 494);
  PRUNE_CP_SLICE = buildPrune(40320, 24, CPERM_MOVE, SPERM_MOVE, PHASE2_MOVES, 0);
  PRUNE_EP_SLICE = buildPrune(40320, 24, EPERM_MOVE, SPERM_MOVE, PHASE2_MOVES, 0);
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
// Two nested iterative-deepening searches, both budgeted by nodes visited:
//   phase 1 walks all 18 moves toward G1, pruned by the phase-1 tables;
//   phase 2 walks the 10 subgroup moves toward solved, pruned by the phase-2
//   tables. The outer loop tries phase-1 depths from the lower bound upward;
//   every subgroup state reached at exactly that depth gets a phase-2 search,
//   and the best total found so far caps both searches (branch and bound).
// Phase-2 results are cached by subgroup state across all cubes of the run:
// a subgroup state is fully described by its three coordinates there, so a
// cached shortest phase-2 sequence is valid for any cube that reaches it.

// Fixed work budgets: nodes per cube, and nodes per single phase-2 call. A
// call that runs out of its own budget is abandoned, not cached; a cube that
// runs out of its budget keeps the best solution found so far.
const NODES_PER_CUBE = 4000000;
const NODES_PER_PHASE2_CALL = 30000;
const BUDGET = {};

let nodesUsed = 0;
let nodeBudget = 0;
let callNodeLimit = 0;
let bestLen = 0;
let bestMoves: number[] | null = null;
const p2Cache = new Map<number, { moves: number[] } | { fail: number }>();

// Phase-1 search state, one slot per depth (depth <= 13).
const MAXD1 = 13;
const d1Tw = new Int16Array(MAXD1 + 1);
const d1Fl = new Int16Array(MAXD1 + 1);
const d1Sl = new Int16Array(MAXD1 + 1);
const d1Path = new Int16Array(MAXD1 + 1);
// The cubie slots: slot 0 holds the root cube of the cube being solved (put
// there by solveCube, never overwritten); slots 1 and 2 are scratch for
// replaying a phase-1 path when a subgroup state is reached.
const d1Cp = new Int8Array((MAXD1 + 1) * 8);
const d1Co = new Int8Array((MAXD1 + 1) * 8);
const d1Ep = new Int8Array((MAXD1 + 1) * 12);
const d1Eo = new Int8Array((MAXD1 + 1) * 12);
// Scratch cubies for applying a move from one depth slot to the next.
const tCp = new Int8Array(8);
const tCo = new Int8Array(8);
const tEp = new Int8Array(12);
const tEo = new Int8Array(12);
const uCp = new Int8Array(8);
const uCo = new Int8Array(8);
const uEp = new Int8Array(12);
const uEo = new Int8Array(12);

// Writes the cubie at depth slot `from`, after move m, into slot `to`.
function applyMoveToSlot(from: number, m: number, to: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  const b = BASIC[face];
  const fb = from * 8;
  const fe = from * 12;
  const tb = to * 8;
  const te = to * 12;
  // First quarter turn: slot `from` into scratch t.
  for (let i = 0; i < 8; i++) {
    tCp[i] = d1Cp[fb + b.cp[i]];
    tCo[i] = (d1Co[fb + b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    tEp[i] = d1Ep[fe + b.ep[i]];
    tEo[i] = (d1Eo[fe + b.ep[i]] + b.eo[i]) % 2;
  }
  if (times === 1) {
    for (let i = 0; i < 8; i++) {
      d1Cp[tb + i] = tCp[i];
      d1Co[tb + i] = tCo[i];
    }
    for (let i = 0; i < 12; i++) {
      d1Ep[te + i] = tEp[i];
      d1Eo[te + i] = tEo[i];
    }
    return;
  }
  // Second quarter turn: scratch t into scratch u.
  for (let i = 0; i < 8; i++) {
    uCp[i] = tCp[b.cp[i]];
    uCo[i] = (tCo[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    uEp[i] = tEp[b.ep[i]];
    uEo[i] = (tEo[b.ep[i]] + b.eo[i]) % 2;
  }
  if (times === 2) {
    for (let i = 0; i < 8; i++) {
      d1Cp[tb + i] = uCp[i];
      d1Co[tb + i] = uCo[i];
    }
    for (let i = 0; i < 12; i++) {
      d1Ep[te + i] = uEp[i];
      d1Eo[te + i] = uEo[i];
    }
    return;
  }
  // Third quarter turn: scratch u back into scratch t, then into the slot.
  for (let i = 0; i < 8; i++) {
    tCp[i] = uCp[b.cp[i]];
    tCo[i] = (uCo[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    tEp[i] = uEp[b.ep[i]];
    tEo[i] = (uEo[b.ep[i]] + b.eo[i]) % 2;
  }
  for (let i = 0; i < 8; i++) {
    d1Cp[tb + i] = tCp[i];
    d1Co[tb + i] = tCo[i];
  }
  for (let i = 0; i < 12; i++) {
    d1Ep[te + i] = tEp[i];
    d1Eo[te + i] = tEo[i];
  }
}

// Phase-2 search state, one slot per depth (depth <= 24). Corner and edge
// permutations run to 40319, past Int16's range, so these are Uint16.
const MAXD2 = 24;
const d2Cp = new Uint16Array(MAXD2 + 1);
const d2Ep = new Uint16Array(MAXD2 + 1);
const d2Sp = new Int16Array(MAXD2 + 1);
const d2Path = new Int16Array(MAXD2 + 1);
let p2Found: number[] | null = null;

// Depth-first phase-2 search to `limit`; returns true with p2Found set when
// the subgroup state at this depth is solved. `lastFace` prunes duplicate
// sequences: never two moves on one face in a row, and of a pair of opposite
// faces only the higher-numbered one may follow the lower (they commute).
function dfs2(depth: number, limit: number, lastFace: number): boolean {
  if (++nodesUsed > nodeBudget) throw BUDGET;
  if (nodesUsed > callNodeLimit) throw { call: true };
  const cp = d2Cp[depth];
  const ep = d2Ep[depth];
  const sp = d2Sp[depth];
  const h = Math.max(PRUNE_CP_SLICE[cp * 24 + sp], PRUNE_EP_SLICE[ep * 24 + sp]);
  if (depth + h > limit) return false;
  if (h === 0) {
    p2Found = Array.from(d2Path.slice(0, depth));
    return true;
  }
  if (depth === limit) return false;
  for (let k = 0; k < PHASE2_MOVES.length; k++) {
    const m = PHASE2_MOVES[k];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && ((face + 3) % 6) === lastFace && face < lastFace) continue;
    const ncp = CPERM_MOVE[cp * 18 + m];
    const nep = EPERM_MOVE[ep * 18 + m];
    const nsp = SPERM_MOVE[sp * 18 + m];
    const ch = Math.max(PRUNE_CP_SLICE[ncp * 24 + nsp], PRUNE_EP_SLICE[nep * 24 + nsp]);
    if (depth + 1 + ch > limit) continue;
    d2Cp[depth + 1] = ncp;
    d2Ep[depth + 1] = nep;
    d2Sp[depth + 1] = nsp;
    d2Path[depth] = m;
    if (dfs2(depth + 1, limit, face)) return true;
  }
  return false;
}

// The shortest phase-2 sequence for a subgroup state, up to `limit` moves, or
// null when none fits (or the call runs out of its own node budget). Completed
// results are cached by subgroup state for the whole run.
function phase2Min(cp0: number, ep0: number, sp0: number, limit: number): number[] | null {
  const key = (cp0 * 40320 + ep0) * 24 + sp0;
  const cached = p2Cache.get(key);
  if (cached !== undefined) {
    if ('moves' in cached) return cached.moves.length <= limit ? cached.moves : null;
    if (cached.fail >= limit) return null;
  }
  const h0 = Math.max(PRUNE_CP_SLICE[cp0 * 24 + sp0], PRUNE_EP_SLICE[ep0 * 24 + sp0]);
  const start = cached !== undefined && 'fail' in cached ? Math.max(h0, cached.fail + 1) : h0;
  callNodeLimit = nodesUsed + NODES_PER_PHASE2_CALL;
  try {
    for (let d2 = start; d2 <= limit; d2++) {
      d2Cp[0] = cp0;
      d2Ep[0] = ep0;
      d2Sp[0] = sp0;
      p2Found = null;
      if (dfs2(0, d2, -1)) {
        const mv = p2Found as number[];
        p2Cache.set(key, { moves: mv });
        return mv;
      }
    }
  } catch (e) {
    if (e === BUDGET) throw e;
    // A per-call budget abort: this state stays uncached, the search moves on.
    return null;
  }
  p2Cache.set(key, { fail: limit });
  return null;
}

// Called for a phase-1 node at exactly the searched depth that lies in G1:
// replay its phase-1 path from the root cubie (slot 0, never overwritten;
// slots 1 and 2 are scratch), try to finish it in phase 2, and keep the best
// total found so far.
function onG1(depth: number): void {
  let cur = 0;
  for (let i = 0; i < depth; i++) {
    const nxt = cur === 0 ? 1 : cur === 1 ? 2 : 1;
    applyMoveToSlot(cur, d1Path[i], nxt);
    cur = nxt;
  }
  const tb = cur * 8;
  const te = cur * 12;
  const cp = permIndex([d1Cp[tb], d1Cp[tb + 1], d1Cp[tb + 2], d1Cp[tb + 3], d1Cp[tb + 4], d1Cp[tb + 5], d1Cp[tb + 6], d1Cp[tb + 7]], 8);
  const ep = permIndex([d1Ep[te], d1Ep[te + 1], d1Ep[te + 2], d1Ep[te + 3], d1Ep[te + 4], d1Ep[te + 5], d1Ep[te + 6], d1Ep[te + 7]], 8);
  const sp = permIndex([d1Ep[te + 8] - 8, d1Ep[te + 9] - 8, d1Ep[te + 10] - 8, d1Ep[te + 11] - 8], 4);
  const h2 = Math.max(PRUNE_CP_SLICE[cp * 24 + sp], PRUNE_EP_SLICE[ep * 24 + sp]);
  const cap = bestMoves === null ? 22 : bestLen - 1;
  const limit2 = cap - depth;
  if (limit2 < h2) return;
  const mv2 = phase2Min(cp, ep, sp, limit2);
  if (mv2 !== null) {
    const total = depth + mv2.length;
    if (bestMoves === null || total < bestLen) {
      bestLen = total;
      bestMoves = [...d1Path.slice(0, depth), ...mv2];
    }
  }
}

// Depth-first phase-1 search to `limit`: every subgroup state reached at
// exactly that depth gets a phase-2 attempt via onG1. Same-face and
// opposite-face duplicate pruning as in phase 2.
function dfs1(depth: number, limit: number, lastFace: number): void {
  if (++nodesUsed > nodeBudget) throw BUDGET;
  const tw = d1Tw[depth];
  const fl = d1Fl[depth];
  const sl = d1Sl[depth];
  const h = Math.max(PRUNE_TWIST_SLICE[tw * 495 + sl], PRUNE_FLIP_SLICE[fl * 495 + sl]);
  if (depth + h > limit) return;
  if (depth === limit) {
    if (h === 0) onG1(depth);
    return;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && ((face + 3) % 6) === lastFace && face < lastFace) continue;
    const ntw = TWIST_MOVE[tw * 18 + m];
    const nfl = FLIP_MOVE[fl * 18 + m];
    const nsl = SLICE_MOVE[sl * 18 + m];
    const ch = Math.max(PRUNE_TWIST_SLICE[ntw * 495 + nsl], PRUNE_FLIP_SLICE[nfl * 495 + nsl]);
    if (depth + 1 + ch > limit) continue;
    // The cubie is not tracked here: the search walks coordinates only, and
    // onG1 replays the path from the root cubie when it needs the state.
    d1Tw[depth + 1] = ntw;
    d1Fl[depth + 1] = nfl;
    d1Sl[depth + 1] = nsl;
    d1Path[depth] = m;
    dfs1(depth + 1, limit, face);
  }
}

// Solves one cube: the shortest sequence the node budget finds, by trying
// phase-1 depths from the lower bound upward and keeping the best total.
function solveCube(c: Cubie): number[] {
  for (let i = 0; i < 8; i++) {
    d1Cp[i] = c.cp[i];
    d1Co[i] = c.co[i];
  }
  for (let i = 0; i < 12; i++) {
    d1Ep[i] = c.ep[i];
    d1Eo[i] = c.eo[i];
  }
  d1Tw[0] = twistOf(c);
  d1Fl[0] = flipOf(c);
  d1Sl[0] = sliceOf(c);
  nodesUsed = 0;
  nodeBudget = NODES_PER_CUBE;
  bestLen = Infinity;
  bestMoves = null;
  const h1 = Math.max(PRUNE_TWIST_SLICE[d1Tw[0] * 495 + d1Sl[0]], PRUNE_FLIP_SLICE[d1Fl[0] * 495 + d1Sl[0]]);
  try {
    for (let d1b = h1; d1b <= MAXD1; d1b++) {
      if (bestMoves !== null && d1b >= bestLen) break;
      if (bestLen <= 14) break;
      dfs1(0, d1b, -1);
    }
  } catch (e) {
    if (e !== BUDGET) throw e;
    // Out of nodes: keep the best solution found so far for this cube.
  }
  return bestMoves === null ? [] : bestMoves;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruneTables();
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
