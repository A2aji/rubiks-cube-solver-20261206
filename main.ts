// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
// One program, Node 22: reads every cube.txt under $MAKEFUN_INPUT_DIR and
// writes a solving move string to $MAKEFUN_OUTPUT_DIR/<id>/solution.txt.
//
// Method: Kociemba two-phase search with pruning tables, written from the
// competition's own specification (the facelet order, the 18 moves and the
// cubie model the kit's checker replays with). Phase 1 drives the cube into
// the subgroup where every corner and edge is oriented and the UD-slice edges
// sit in the slice; phase 2 finishes inside that subgroup with quarter turns
// of U/D and half turns of R/L/F/B. The search deepens the total length from
// short to long and keeps the shortest solution it finds, under a fixed node
// budget per cube (work, never the wall clock, so two runs agree byte for
// byte). Scrambles here are 16-18 moves, so a solution of at most 18 moves
// always exists; par sits two under the scramble length.
//
// Determinism: no clock, no randomness, no environment reads. All tables are
// built at start-up from the move definitions; nothing is read from outside
// the repository and the input directory.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model (cubie form). Faces U R F D L B = 0..5; a move is face*3+power,
// power 0 = quarter turn clockwise, 1 = half turn, 2 = counter-quarter.
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';

// The six face turns as cubie permutations and orientation deltas (the kit's
// cube model: corners URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL UB DR
// DF DL DB FR FL BL BR).
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions of each corner / edge (face*9 + n - 1), Kociemba order.
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

function solvedCube(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// this = this * m, the kit model's multiply: new cp[to] = this.cp[m.cp[to]].
function multiply(c: Cubie, m: Cubie): Cubie {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + m.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

function faceCube(face: number): Cubie {
  return { cp: BASIC_CP[face].slice(), co: BASIC_CO[face].slice(), ep: BASIC_EP[face].slice(), eo: BASIC_EO[face].slice() };
}

// The 18 move cubes: move m = face*3+power applies the face turn power+1 times.
const MOVE_CUBE: Cubie[] = [];
for (let m = 0; m < 18; m++) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  let c = solvedCube();
  const fc = faceCube(face);
  for (let k = 0; k < times; k++) c = multiply(c, fc);
  MOVE_CUBE.push(c);
}

function applyMove(c: Cubie, m: number): Cubie {
  return multiply(c, MOVE_CUBE[m]);
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Parse a 54-letter facelet string (Kociemba order U,R,F,D,L,B) into cubies,
// following the kit model's reading. Returns null when it names no cube.
function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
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
  return c;
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------------------
// Coordinates. twist 0..2186, flip 0..2047, slice 0..494, corner perm
// 0..40319, UD-edge perm 0..40319, slice perm 0..23.
// ---------------------------------------------------------------------------

const FACT: number[] = [1];
for (let i = 1; i <= 12; i++) FACT.push(FACT[i - 1] * i);

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  return FACT[n] / (FACT[k] * FACT[n - k]);
}

// Lehmer code of a permutation of 0..n-1.
function permToIndex(p: number[]): number {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}

function indexToPerm(idx: number, n: number): number[] {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const out = new Array<number>(n);
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rest / f) | 0;
    rest -= q * f;
    out[i] = pool.splice(q, 1)[0];
  }
  return out;
}

// Rank of the sorted 8 positions of the UD edges among the 12 edge slots.
// Solved (UD edges in slots 0..7) ranks 0; the slice edges sit in the rest.
function sliceRank(positions: number[]): number {
  let idx = 0;
  for (let k = 0; k < 8; k++) idx += binom(positions[k], k + 1);
  return idx;
}

function sliceUnrank(idx: number): number[] {
  const pos = new Array<number>(8);
  let rest = idx;
  for (let k = 7; k >= 0; k--) {
    const ub = k === 7 ? 11 : pos[k + 1] - 1;
    let p = k;
    while (p + 1 <= ub && binom(p + 1, k + 1) <= rest) p++;
    pos[k] = p;
    rest -= binom(p, k + 1);
  }
  return pos;
}

function twistOf(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}

function flipOf(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i];
  return t;
}

function sliceOf(c: Cubie): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] < 8) pos.push(i);
  return sliceRank(pos);
}

function cornerPermOf(c: Cubie): number {
  return permToIndex(c.cp);
}

function edgePermUDOf(c: Cubie): number {
  return permToIndex(c.ep.slice(0, 8));
}

function slicePermOf(c: Cubie): number {
  return permToIndex(c.ep.slice(8, 12).map((v) => v - 8));
}

// Cubes carrying a single coordinate (everything else solved).
function cubeFromTwist(t: number): Cubie {
  const c = solvedCube();
  let rest = t;
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = rest % 3;
    sum += c.co[i];
    rest = (rest / 3) | 0;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}

function cubeFromFlip(t: number): Cubie {
  const c = solvedCube();
  let sum = 0;
  for (let i = 0; i <= 10; i++) {
    c.eo[i] = (t >> (10 - i)) & 1;
    sum += c.eo[i];
  }
  c.eo[11] = sum % 2;
  return c;
}

function cubeFromSlice(t: number): Cubie {
  const c = solvedCube();
  const pos = sliceUnrank(t);
  const inUD = new Set(pos);
  const sliceEdges = [8, 9, 10, 11];
  const udEdges = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0;
  let ui = 0;
  for (let i = 0; i < 12; i++) {
    c.ep[i] = inUD.has(i) ? udEdges[ui++] : sliceEdges[si++];
  }
  return c;
}

function cubeFromCornerPerm(t: number): Cubie {
  const c = solvedCube();
  c.cp = indexToPerm(t, 8);
  return c;
}

function cubeFromEdgePermUD(t: number): Cubie {
  const c = solvedCube();
  c.ep = indexToPerm(t, 8).concat([8, 9, 10, 11]);
  return c;
}

function cubeFromSlicePerm(t: number): Cubie {
  const c = solvedCube();
  c.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(indexToPerm(t, 4).map((v) => v + 8));
  return c;
}

// ---------------------------------------------------------------------------
// Move tables for the coordinates, built once at start-up.
// ---------------------------------------------------------------------------

function buildMoveTable(size: number, fromCoord: (v: number) => Cubie, coordOf: (c: Cubie) => number): Int32Array {
  const table = new Int32Array(size * 18);
  for (let v = 0; v < size; v++) {
    const c = fromCoord(v);
    for (let m = 0; m < 18; m++) {
      applyMoveInPlace(c, m);
      table[v * 18 + m] = coordOf(c);
      applyMoveInPlace(c, invMove(m));
    }
  }
  return table;
}

function invMove(m: number): number {
  // Quarter and counter-quarter undo each other; a half turn undoes itself.
  return ((m / 3) | 0) * 3 + [2, 1, 0][m % 3];
}

// In-place move application with module-level scratch (no allocation in search).
const TMP_CP = new Array<number>(8);
const TMP_CO = new Array<number>(8);
const TMP_EP = new Array<number>(12);
const TMP_EO = new Array<number>(12);

function applyMoveInPlace(c: Cubie, m: number): void {
  const mc = MOVE_CUBE[m];
  for (let to = 0; to < 8; to++) {
    TMP_CP[to] = c.cp[mc.cp[to]];
    TMP_CO[to] = (c.co[mc.cp[to]] + mc.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    TMP_EP[to] = c.ep[mc.ep[to]];
    TMP_EO[to] = (c.eo[mc.ep[to]] + mc.eo[to]) % 2;
  }
  for (let i = 0; i < 8; i++) {
    c.cp[i] = TMP_CP[i];
    c.co[i] = TMP_CO[i];
  }
  for (let i = 0; i < 12; i++) {
    c.ep[i] = TMP_EP[i];
    c.eo[i] = TMP_EO[i];
  }
}

const twistMove = buildMoveTable(2187, cubeFromTwist, twistOf);
const flipMove = buildMoveTable(2048, cubeFromFlip, flipOf);
const sliceMove = buildMoveTable(495, cubeFromSlice, sliceOf);
const cpMove = buildMoveTable(40320, cubeFromCornerPerm, cornerPermOf);
const epMove = buildMoveTable(40320, cubeFromEdgePermUD, edgePermUDOf);
const spMove = buildMoveTable(24, cubeFromSlicePerm, slicePermOf);

// ---------------------------------------------------------------------------
// Pruning tables: BFS depths from solved. Phase 1 uses the three combined
// pair tables (twist x flip, twist x slice, flip x slice); the max of the
// three is the heuristic. Phase 2 uses the two combined tables (corner perm
// x slice perm, UD-edge perm x slice perm).
// ---------------------------------------------------------------------------

function bfsDepths(size: number, moves: number[], moveTable: Int32Array): Int8Array {
  const depth = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  depth[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const v = queue[head++];
    const d = depth[v];
    for (const m of moves) {
      const w = moveTable[v * 18 + m];
      if (depth[w] < 0) {
        depth[w] = d + 1;
        queue[tail++] = w;
      }
    }
  }
  return depth;
}

const ALL_MOVES: number[] = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
// Phase 2 moves: quarter turns of U and D, half turns of R, L, F, B.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// Combined pair pruning tables for phase 1.

// The two slice combinations carry the same idea for the slice coordinate,
// which the separate slice table bounds only weakly (max 5). The phase-1
// heuristic is max(twistFlipD, twistSliceD, flipSliceD).
function bfsPair(aSize: number, bSize: number, moveA: Int32Array, moveB: Int32Array): Int8Array {
  const size = aSize * bSize;
  const depth = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  depth[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const v = queue[head++];
    const d = depth[v];
    const a = (v / bSize) | 0;
    const b = v % bSize;
    const aBase = a * 18;
    const bBase = b * 18;
    for (let m = 0; m < 18; m++) {
      const w = moveA[aBase + m] * bSize + moveB[bBase + m];
      if (depth[w] < 0) {
        depth[w] = d + 1;
        queue[tail++] = w;
      }
    }
  }
  return depth;
}

const twistFlipD = bfsPair(2187, 2048, twistMove, flipMove);
const twistSliceD = bfsPair(2187, 495, twistMove, sliceMove);
const flipSliceD = bfsPair(2048, 495, flipMove, sliceMove);

// The pair BFS above is written for the corner table; the edge table needs
// its own coordinate move table, so build both with a shared routine.
function bfsPairDepthsWith(coordMove: Int32Array): Int8Array {
  const size = 40320 * 24;
  const depth = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  depth[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const v = queue[head++];
    const d = depth[v];
    const a = (v / 24) | 0;
    const sp = v % 24;
    for (const m of P2_MOVES) {
      const w = coordMove[a * 18 + m] * 24 + spMove[sp * 18 + m];
      if (depth[w] < 0) {
        depth[w] = d + 1;
        queue[tail++] = w;
      }
    }
  }
  return depth;
}

const cpSpD = bfsPairDepthsWith(cpMove);
const epSpD = bfsPairDepthsWith(epMove);

// ---------------------------------------------------------------------------
// Search. Budgets are node counts, never the clock, so runs are identical.
// ---------------------------------------------------------------------------

let searchNodes = 0;
let searchCap = 0;
let aborted = false;

function tick(): boolean {
  searchNodes++;
  if (searchNodes > searchCap) {
    aborted = true;
    return false;
  }
  return true;
}

const p2Path = new Array<number>(24);
let p2Len = 0;

// Scratch for ordering phase-2 moves by child heuristic (packed h<<5|m),
// one array per search depth so recursion never clobbers its parent's list.
const p2CandByDepth: Int32Array[] = [];
for (let d = 0; d < 25; d++) p2CandByDepth.push(new Int32Array(10));

function dfs2(cp: number, ep: number, sp: number, depth: number, maxDepth: number, prevFace: number): boolean {
  if (cp === 0 && ep === 0 && sp === 0) {
    p2Len = depth;
    return true;
  }
  if (depth === maxDepth || aborted) return false;
  const h = Math.max(cpSpD[cp * 24 + sp], epSpD[ep * 24 + sp]);
  if (h > maxDepth - depth) return false;
  if (!tick()) return false;
  // Try the moves that leave the smallest heuristic first.
  const p2Cand = p2CandByDepth[depth];
  let n = 0;
  for (const m of P2_MOVES) {
    const face = (m / 3) | 0;
    if (face === prevFace || face === prevFace - 3) continue;
    const ncp = cpMove[cp * 18 + m];
    const nep = epMove[ep * 18 + m];
    const nsp = spMove[sp * 18 + m];
    const ch = Math.max(cpSpD[ncp * 24 + nsp], epSpD[nep * 24 + nsp]);
    if (ch > maxDepth - depth - 1) continue;
    p2Cand[n++] = (ch << 5) | m;
  }
  for (let i = 1; i < n; i++) {
    const v = p2Cand[i];
    let j = i - 1;
    while (j >= 0 && p2Cand[j] > v) {
      p2Cand[j + 1] = p2Cand[j];
      j--;
    }
    p2Cand[j + 1] = v;
  }
  for (let i = 0; i < n; i++) {
    const m = p2Cand[i] & 31;
    p2Path[depth] = m;
    if (dfs2(cpMove[cp * 18 + m], epMove[ep * 18 + m], spMove[sp * 18 + m], depth + 1, maxDepth, (m / 3) | 0)) return true;
    if (aborted) return false;
  }
  return false;
}

const p1Path = new Array<number>(24);
let found: number[] | null = null;
// The cube the current search started from; a G1 node's cube is rebuilt by
// replaying the phase-1 path from it (G1 nodes are rare, so replaying beats
// maintaining the cube through every phase-1 node).
let searchStart: Cubie = solvedCube();

// Scratch for ordering phase-1 moves by child heuristic (packed h<<5|m),
// one array per search depth so recursion never clobbers its parent's list.
const p1CandByDepth: Int32Array[] = [];
for (let d = 0; d < 25; d++) p1CandByDepth.push(new Int32Array(18));

function dfs1(
  tw: number, fl: number, sl: number,
  depth: number, maxD1: number, maxLen: number, prevFace: number,
): boolean {
  // In the phase-2 subgroup: rebuild the cube and try to finish within the
  // remaining moves.
  if (tw === 0 && fl === 0 && sl === 0) {
    const cube = cloneCube(searchStart);
    for (let i = 0; i < depth; i++) applyMoveInPlace(cube, p1Path[i]);
    const rem = maxLen - depth;
    if (rem >= 0 && dfs2(cornerPermOf(cube), edgePermUDOf(cube), slicePermOf(cube), 0, rem, -1)) {
      found = p1Path.slice(0, depth).concat(p2Path.slice(0, p2Len));
      return true;
    }
    if (aborted) return false;
  }
  if (depth === maxD1 || aborted) return false;
  const h = Math.max(twistFlipD[tw * 2048 + fl], twistSliceD[tw * 495 + sl], flipSliceD[fl * 495 + sl]);
  if (h > maxD1 - depth) return false;
  if (!tick()) return false;
  // Try the moves that leave the smallest heuristic first: steepest descent
  // toward the subgroup, which is what makes the search find G1 at all.
  const p1Cand = p1CandByDepth[depth];
  let n = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace || face === prevFace - 3) continue;
    const ntw = twistMove[tw * 18 + m];
    const nfl = flipMove[fl * 18 + m];
    const nsl = sliceMove[sl * 18 + m];
    const ch = Math.max(twistFlipD[ntw * 2048 + nfl], twistSliceD[ntw * 495 + nsl], flipSliceD[nfl * 495 + nsl]);
    if (ch > maxD1 - depth - 1) continue;
    p1Cand[n++] = (ch << 5) | m;
  }
  for (let i = 1; i < n; i++) {
    const v = p1Cand[i];
    let j = i - 1;
    while (j >= 0 && p1Cand[j] > v) {
      p1Cand[j + 1] = p1Cand[j];
      j--;
    }
    p1Cand[j + 1] = v;
  }
  for (let i = 0; i < n; i++) {
    const m = p1Cand[i] & 31;
    p1Path[depth] = m;
    const ntw = twistMove[tw * 18 + m];
    const nfl = flipMove[fl * 18 + m];
    const nsl = sliceMove[sl * 18 + m];
    if (dfs1(ntw, nfl, nsl, depth + 1, maxD1, maxLen, (m / 3) | 0)) return true;
    if (aborted) return false;
  }
  return false;
}

// One bounded search for a solution of at most maxLen moves. Phase 1 is
// deepened from 0 upward, so the first solution found enters the subgroup
// at the shallowest depth. Returns the move list, or null when the node
// cap runs out first.
function search(start: Cubie, maxLen: number, cap: number): number[] | null {
  searchNodes = 0;
  searchCap = cap;
  aborted = false;
  found = null;
  searchStart = start;
  const maxD1 = Math.min(maxLen, 13);
  for (let d1 = 0; d1 <= maxD1; d1++) {
    dfs1(twistOf(start), flipOf(start), sliceOf(start), 0, d1, maxLen, -1);
    if (found !== null || aborted) break;
  }
  return found;
}

// Node caps, tuned on the practice set (see the calibration notes in the
// repository README): the safety pass finds a 20-24 move solution cheaply,
// the improvement passes spend the rest chasing shorter ones, most likely
// first (20, then 19, 18, ...). A failed pass spends its whole cap, so the
// caps are sized to keep the whole set near a third of the wall budget.
const SAFE_CAP = 700_000;
const IMPROVE_CAPS: [number, number][] = [
  [20, 1_500_000],
  [19, 1_000_000],
  [18, 700_000],
  [17, 300_000],
  [16, 300_000],
];

// Merge consecutive moves of one face (powers add mod 4; 0 cancels). The
// search never repeats a face inside a phase, but the phase-1/phase-2
// boundary can: R followed by R2 is R', one move, not two. Pure function
// of the move list, so it cannot change determinism.
function simplify(moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const pow = (m % 3) + 1;
    const top = out.length - 1;
    if (top >= 0 && ((out[top] / 3) | 0) === face) {
      const sum = (((out[top] % 3) + 1) + pow) % 4;
      if (sum === 0) out.pop();
      else out[top] = face * 3 + (sum - 1);
    } else {
      out.push(m);
    }
  }
  return out;
}

function solveOne(start: Cubie): number[] {
  if (isSolved(start)) return [];
  let best = search(start, 24, SAFE_CAP);
  if (!best) best = search(start, 28, SAFE_CAP * 2);
  if (!best) return [];
  best = simplify(best);
  for (const [target, cap] of IMPROVE_CAPS) {
    if (target >= best.length) continue;
    const r = search(start, target, cap);
    if (r) {
      const s = simplify(r);
      if (s.length < best.length) best = s;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Entry point: solve every instance in the input directory.
// ---------------------------------------------------------------------------

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function main(): void {
  const ids = readdirSync(INPUT_DIR).sort();
  for (const id of ids) {
    const cubeText = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8');
    const cube = fromFacelets(cubeText.trim());
    // An input that names no cube cannot be solved; answer empty (the
    // checker then scores it 0) rather than failing the whole run.
    const moves = cube === null ? [] : solveOne(cube);
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

main();
