// rubiks-cube-solver v4 — fresh Kociemba two-phase solver.
// Entry for make.fun bounty rubiks-cube-solver-01-run-20261206.
// Plain JavaScript, stdlib only. Budgets are node counts, never the clock.
// Pass 0 (fallback-first, maxLength 22) writes a solution for every cube
// immediately; improvement rounds spend ONE shared node pool (28M) over
// symmetry views (inverse, conjugated-inverse, conjugations, identity) in
// measurement-tuned order, keeping only strictly shorter VERIFIED solutions.
// Target par is 14 (the minimum possible: scramble length 16-18, par = L-2).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACE_LETTERS = ['U', 'R', 'F', 'D', 'L', 'B'];
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U,R,F,D,L,B

// ---- face turn tables (spec section 2) ----
const FACE_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const FACE_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const FACE_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const FACE_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Move m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
// M_* [m] is the move as a cubie state, built by composing the face turn power+1 times.
// Composition "apply M after X": newCp[to] = X.cp[M.cp[to]], etc. (spec section 2).
const M_CP = [], M_CO = [], M_EP = [], M_EO = [];
for (let m = 0; m < 18; m++) {
  const f = (m / 3) | 0, pw = m % 3;
  let cp = [0, 1, 2, 3, 4, 5, 6, 7], co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k <= pw; k++) {
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { ncp[to] = cp[FACE_CP[f][to]]; nco[to] = (co[FACE_CP[f][to]] + FACE_CO[f][to]) % 3; }
    for (let to = 0; to < 12; to++) { nep[to] = ep[FACE_EP[f][to]]; neo[to] = (eo[FACE_EP[f][to]] + FACE_EO[f][to]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  M_CP.push(cp); M_CO.push(co); M_EP.push(ep); M_EO.push(eo);
}

function moveName(m) {
  return FACE_LETTERS[(m / 3) | 0] + ['', '2', "'"][m % 3];
}
function movesToString(moves) { return moves.map(moveName).join(' '); }
function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = ((m / 3) | 0) * 3 + (2 - (m % 3));
  }
  return out;
}

// ---- cube state: {cp[8], co[8], ep[12], eo[12]} ----
function identityCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function applyMoveTo(cube, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const MCP = M_CP[m], MCO = M_CO[m], MEP = M_EP[m], MEO = M_EO[m];
  for (let to = 0; to < 8; to++) { cp[to] = cube.cp[MCP[to]]; co[to] = (cube.co[MCP[to]] + MCO[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = cube.ep[MEP[to]]; eo[to] = (cube.eo[MEP[to]] + MEO[to]) % 2; }
  return { cp, co, ep, eo };
}
function applyMoves(cube, moves) {
  let c = cube;
  for (const m of moves) c = applyMoveTo(c, m);
  return c;
}
function isSolved(cube) {
  for (let i = 0; i < 8; i++) if (cube.cp[i] !== i || cube.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (cube.ep[i] !== i || cube.eo[i] !== 0) return false;
  return true;
}
function invertCube(cube) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[cube.cp[i]] = i; co[cube.cp[i]] = (3 - cube.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[cube.ep[i]] = i; eo[cube.ep[i]] = cube.eo[i]; }
  return { cp, co, ep, eo };
}

// ---- facelets (spec section 2) ----
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = [['U', 'R', 'F'], ['U', 'F', 'L'], ['U', 'L', 'B'], ['U', 'B', 'R'], ['D', 'F', 'R'], ['D', 'L', 'F'], ['D', 'B', 'L'], ['D', 'R', 'B']];
const EDGE_COLOR = [['U', 'R'], ['U', 'F'], ['U', 'L'], ['U', 'B'], ['D', 'R'], ['D', 'F'], ['D', 'L'], ['D', 'B'], ['F', 'R'], ['F', 'L'], ['B', 'L'], ['B', 'R']];

function permParity(p) {
  let inv = 0;
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) inv++;
  return inv % 2;
}

function parseFacelets(s) {
  if (typeof s !== 'string' || s.length < 54) return null;
  s = s.slice(0, 54);
  const F = ['U', 'R', 'F', 'D', 'L', 'B'];
  for (let f = 0; f < 6; f++) if (s[9 * f + 4] !== F[f]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const usedC = new Array(8).fill(false), usedE = new Array(12).fill(false);
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    let ori = -1;
    for (let o = 0; o < 3; o++) { const c = s[fl[o]]; if (c === 'U' || c === 'D') { ori = o; break; } }
    if (ori < 0) return null;
    const c1 = s[fl[(ori + 1) % 3]], c2 = s[fl[(ori + 2) % 3]];
    let found = -1;
    for (let c = 0; c < 8; c++) if (CORNER_COLOR[c][1] === c1 && CORNER_COLOR[c][2] === c2) { found = c; break; }
    if (found < 0 || usedC[found]) return null;
    usedC[found] = true; cp[i] = found; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const c1 = s[fl[0]], c2 = s[fl[1]];
    let found = -1, o = 0;
    for (let e = 0; e < 12; e++) {
      if (EDGE_COLOR[e][0] === c1 && EDGE_COLOR[e][1] === c2) { found = e; o = 0; break; }
      if (EDGE_COLOR[e][0] === c2 && EDGE_COLOR[e][1] === c1) { found = e; o = 1; break; }
    }
    if (found < 0 || usedE[found]) return null;
    usedE[found] = true; ep[i] = found; eo[i] = o;
  }
  let sc = 0; for (let i = 0; i < 8; i++) sc += co[i];
  if (sc % 3 !== 0) return null;
  let se = 0; for (let i = 0; i < 12; i++) se += eo[i];
  if (se % 2 !== 0) return null;
  if (permParity(cp) !== permParity(ep)) return null;
  return { cp, co, ep, eo };
}

function toFacelets(cube) {
  const out = new Array(54);
  const F = ['U', 'R', 'F', 'D', 'L', 'B'];
  for (let f = 0; f < 6; f++) out[9 * f + 4] = F[f];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + cube.co[i]) % 3]] = CORNER_COLOR[cube.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + cube.eo[i]) % 2]] = EDGE_COLOR[cube.ep[i]][n];
  return out.join('');
}

function verifySolution(cube, moves) {
  if (!moves) return false;
  return isSolved(applyMoves(cube, moves));
}

// ---- coordinates ----
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729, 2187];
const C = []; // binomial C[n][k], n<=12
for (let n = 0; n <= 12; n++) {
  C.push(new Array(13).fill(0));
  C[n][0] = C[n][n] = 1;
  for (let k = 1; k < n; k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k];
}

function lehmer(p) {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}
function invLehmer(idx, n) {
  const p = new Array(n);
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  let rem = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (rem / f) | 0;
    rem %= f;
    p[i] = avail.splice(c, 1)[0];
  }
  return p;
}
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i]; return t; }
function coFromTwist(t) {
  const co = new Array(8);
  let x = t, s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = x % 3; s += co[i]; x = (x / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f += eo[i] * (1 << (10 - i)); return f; }
function eoFromFlip(f) {
  const eo = new Array(12);
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (f >> (10 - i)) & 1; s += eo[i]; }
  eo[11] = s % 2;
  return eo;
}
function sliceOf(ep) {
  const slots = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) slots.push(i);
  let comb = 0;
  for (let j = 0; j < 4; j++) comb += C[slots[j]][j + 1];
  const perm = slots.map(s => ep[s] - 8);
  // The solved subset {8,9,10,11} has colex index 494; flip so solved == 0
  // (phase 1 targets slice == 0, and the BFS starts at 0).
  return (494 - comb) * 24 + lehmer(perm);
}
function epFromSlice(coord) {
  let comb = 494 - ((coord / 24) | 0);
  const perm = invLehmer(coord % 24, 4);
  const slots = new Array(4);
  for (let j = 3; j >= 0; j--) {
    let s = j;
    while (C[s + 1][j + 1] <= comb) s++;
    slots[j] = s;
    comb -= C[s][j + 1];
  }
  const ep = new Array(12);
  let u = 0;
  for (let i = 0; i < 12; i++) {
    const k = slots.indexOf(i);
    ep[i] = k >= 0 ? 8 + perm[k] : u++;
  }
  return ep;
}
function ep8Of(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] < 8) p.push(ep[i]);
  return lehmer(p);
}
function epFromEP8(idx) {
  const p = invLehmer(idx, 8);
  const ep = new Array(12);
  for (let i = 0; i < 8; i++) ep[i] = p[i];
  for (let i = 8; i < 12; i++) ep[i] = i;
  return ep;
}
function slicePermOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(ep[i] - 8);
  return lehmer(p);
}
function epFromSlicePerm(idx) {
  const p = invLehmer(idx, 4);
  const ep = new Array(12);
  for (let i = 0; i < 8; i++) ep[i] = i;
  for (let i = 0; i < 4; i++) ep[8 + i] = 8 + p[i];
  return ep;
}
function coordsOf(cube) {
  return { tw: twistOf(cube.co), fl: flipOf(cube.eo), sl: sliceOf(cube.ep),
           cp: lehmer(cube.cp), ep8: ep8Of(cube.ep), sp: slicePermOf(cube.ep) };
}

// ---- rotations: the 24 cube symmetries (spec section 4) ----
// Facelet 3D position + outward normal, derived from the net in spec section 2.
const FACELET_POS = [], FACELET_NRM = [];
for (let f = 0; f < 6; f++) {
  for (let n = 1; n <= 9; n++) {
    const row = ((n - 1) / 3) | 0, col = (n - 1) % 3;
    let x, y, z;
    if (f === 0) { x = col - 1; y = 1; z = row - 1; }
    else if (f === 3) { x = col - 1; y = -1; z = 1 - row; }
    else if (f === 2) { x = col - 1; y = 1 - row; z = 1; }
    else if (f === 5) { x = 1 - col; y = 1 - row; z = -1; }
    else if (f === 1) { x = 1; y = 1 - row; z = 1 - col; }
    else { x = -1; y = 1 - row; z = col - 1; }
    FACELET_POS.push([x, y, z]);
    FACELET_NRM.push(f === 0 ? [0, 1, 0] : f === 3 ? [0, -1, 0] : f === 2 ? [0, 0, 1] : f === 5 ? [0, 0, -1] : f === 1 ? [1, 0, 0] : [-1, 0, 0]);
  }
}
const POS_INDEX = new Map();
for (let i = 0; i < 54; i++) POS_INDEX.set(FACELET_POS[i] + '|' + FACELET_NRM[i], i);

function rotPermFromFn(fn) {
  // P[i] = new position of facelet i under the physical rotation fn.
  // (The conjugation formula in conjugateCube relabels colours as well, so
  // the centres come out right; a centre-fixing permutation would be wrong
  // there. Do NOT "fix" the centres here.)
  const P = new Array(54);
  for (let i = 0; i < 54; i++) {
    P[i] = POS_INDEX.get(fn(FACELET_POS[i]) + '|' + fn(FACELET_NRM[i]));
  }
  return P;
}
function composePerm(A, B) { // apply A then B: facelet i -> A[i] -> B[A[i]]
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = B[A[i]];
  return out;
}
function permKey(P) { return P.join(','); }

const FACE_NORMALS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceMapFromFn(fn) {
  const fm = new Array(6);
  for (let f = 0; f < 6; f++) {
    const n2 = fn(FACE_NORMALS[f]);
    for (let g = 0; g < 6; g++) if (FACE_NORMALS[g][0] === n2[0] && FACE_NORMALS[g][1] === n2[1] && FACE_NORMALS[g][2] === n2[2]) { fm[f] = g; break; }
  }
  return fm;
}

function buildRotations() {
  // Base rotations: 90 deg clockwise about U (viewed from above) and about F (viewed from front).
  const Ru = (v) => [-v[2], v[1], v[0]];
  const Rf = (v) => [v[1], -v[0], v[2]];
  const gens = [
    { perm: rotPermFromFn(Ru), faceMap: faceMapFromFn(Ru) },
    { perm: rotPermFromFn(Rf), faceMap: faceMapFromFn(Rf) },
  ];
  const seen = new Map();
  const list = [];
  const idPerm = [...Array(54).keys()];
  const idFm = [0, 1, 2, 3, 4, 5];
  const queue = [{ perm: idPerm, faceMap: idFm }];
  seen.set(permKey(idPerm), true);
  while (queue.length) {
    const cur = queue.shift();
    list.push(cur);
    for (const g of gens) {
      const np = composePerm(cur.perm, g.perm);
      const k = permKey(np);
      if (!seen.has(k)) {
        seen.set(k, true);
        const nfm = cur.faceMap.map(f => g.faceMap[f]);
        queue.push({ perm: np, faceMap: nfm });
      }
    }
  }
  // attach inverse face maps
  for (const r of list) {
    r.invFaceMap = new Array(6);
    for (let f = 0; f < 6; f++) r.invFaceMap[r.faceMap[f]] = f;
  }
  return list;
}
const ROTATIONS = buildRotations();

// Conjugation S^R: the rotation moves facelets AND relabels colours.
// s^R[p] = phi(s[R^-1(p)]), where phi sends the letter of face f to the
// letter of faceMap[f]. (A pure position permutation cannot work: it would
// move the centres, which parse() requires to match, and it would not fix
// the solved string, which conjugation must.) The conjugated cube is the
// physically rotated cube's cubie state, with the centres as reference frame.
const LETTER_FACE = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
function conjugateCube(cube, rot) {
  const s = toFacelets(cube);
  const invP = new Array(54);
  for (let i = 0; i < 54; i++) invP[rot.perm[i]] = i;
  const out = new Array(54);
  for (let p = 0; p < 54; p++) out[p] = FACE_LETTERS[rot.faceMap[LETTER_FACE[s[invP[p]]]]];
  return parseFacelets(out.join(''));
}
// Map a solution of S^R back to a solution of S: each move's face through R^-1, power unchanged.
function mapMovesBack(moves, rot) {
  return moves.map(m => rot.invFaceMap[(m / 3) | 0] * 3 + (m % 3));
}

// ---- two-phase solver ----
const H_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,U',U2,D,D',D2,R2,F2,L2,B2

function bfs(n, moveTable, nMoves) {
  const d = new Uint8Array(n).fill(255);
  d[0] = 0;
  const q = new Int32Array(n);
  q[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const c = q[head++];
    const dc = d[c] + 1;
    const base = c * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const nc = moveTable[base + m];
      if (d[nc] === 255) { d[nc] = dc; q[tail++] = nc; }
    }
  }
  return d;
}

function createSolver() {
  // --- coordinate move tables (built from cubie manipulation, per spec section 3) ---
  const twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = coFromTwist(t);
    for (let m = 0; m < 18; m++) {
      const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = (co[M_CP[m][to]] + M_CO[m][to]) % 3;
      twistMove[t * 18 + m] = twistOf(nc);
    }
  }
  const flipMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = eoFromFlip(f);
    for (let m = 0; m < 18; m++) {
      const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = (eo[M_EP[m][to]] + M_EO[m][to]) % 2;
      flipMove[f * 18 + m] = flipOf(ne);
    }
  }
  const sliceMove = new Uint16Array(11880 * 18);
  for (let s = 0; s < 11880; s++) {
    const ep = epFromSlice(s);
    for (let m = 0; m < 18; m++) {
      const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = ep[M_EP[m][to]];
      sliceMove[s * 18 + m] = sliceOf(ne);
    }
  }
  const cpMove = new Uint16Array(40320 * 18);
  for (let c = 0; c < 40320; c++) {
    const cp = invLehmer(c, 8);
    for (let m = 0; m < 18; m++) {
      const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = cp[M_CP[m][to]];
      cpMove[c * 18 + m] = lehmer(nc);
    }
  }
  const ep8Move = new Uint16Array(40320 * 18);
  for (let e = 0; e < 40320; e++) {
    const ep = epFromEP8(e);
    for (let m = 0; m < 18; m++) {
      const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = ep[M_EP[m][to]];
      ep8Move[e * 18 + m] = ep8Of(ne);
    }
  }
  const spMove = new Uint16Array(24 * 18);
  for (let s = 0; s < 24; s++) {
    const ep = epFromSlicePerm(s);
    for (let m = 0; m < 18; m++) {
      const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = ep[M_EP[m][to]];
      spMove[s * 18 + m] = slicePermOf(ne);
    }
  }

  // --- pruning tables (exact BFS distances) ---
  const dTwist = bfs(2187, twistMove, 18);
  const dFlip = bfs(2048, flipMove, 18);
  const dSlice = bfs(11880, sliceMove, 18);
  // Phase-1 slice heuristic for the CORRECT goal: H only needs the slice
  // edges in the middle layer (combination == 0); their permutation is
  // phase 2's job. So the slice heuristic is the distance to the NEAREST
  // comb==0 state (any perm), via a multi-source BFS seeded with all 24
  // states (comb 0, perm 0..23) at distance 0.
  const dSliceH = (() => {
    const d = new Uint8Array(11880).fill(255);
    const q = new Int32Array(11880);
    let head = 0, tail = 0;
    for (let s = 0; s < 24; s++) { d[s] = 0; q[tail++] = s; }
    while (head < tail) {
      const c = q[head++];
      const dc = d[c] + 1;
      const base = c * 18;
      for (let m = 0; m < 18; m++) {
        const nc = sliceMove[base + m];
        if (d[nc] === 255) { d[nc] = dc; q[tail++] = nc; }
      }
    }
    return d;
  })();
  // Combined twist+flip table (2187x2048): the single-coordinate heuristics
  // max out at 6-7, far below the true phase-1 depth (~10-12), which makes
  // the phase-1 tree astronomically large. The combined table reaches 9 at
  // the practice roots and prunes the tree by orders of magnitude.
  // Built on the fly from twistMove/flipMove (no 80M-entry move table).
  const dTwistFlip = (() => {
    const N = 2187 * 2048;
    const d = new Uint8Array(N).fill(255);
    d[0] = 0;
    const q = new Int32Array(N);
    q[0] = 0;
    let head = 0, tail = 1;
    while (head < tail) {
      const c = q[head++];
      const dc = d[c] + 1;
      const tw = (c / 2048) | 0, fl = c % 2048;
      const tb = tw * 18, fb = fl * 18;
      for (let m = 0; m < 18; m++) {
        const nc = twistMove[tb + m] * 2048 + flipMove[fb + m];
        if (d[nc] === 255) { d[nc] = dc; q[tail++] = nc; }
      }
    }
    return d;
  })();

  function cpMoveH(full) { // restrict an 18-move table to the 10 H-moves
    const t = new Uint16Array(40320 * 10);
    for (let c = 0; c < 40320; c++) for (let h = 0; h < 10; h++) t[c * 10 + h] = full[c * 18 + H_MOVES[h]];
    return t;
  }
  function ep8MoveH(full) {
    const t = new Uint16Array(40320 * 10);
    for (let c = 0; c < 40320; c++) for (let h = 0; h < 10; h++) t[c * 10 + h] = full[c * 18 + H_MOVES[h]];
    return t;
  }
  function spMoveH(full) {
    const t = new Uint16Array(24 * 10);
    for (let c = 0; c < 24; c++) for (let h = 0; h < 10; h++) t[c * 10 + h] = full[c * 18 + H_MOVES[h]];
    return t;
  }
  const dCP_H = bfs(40320, cpMoveH(cpMove), 10);
  const dEP8_H = bfs(40320, ep8MoveH(ep8Move), 10);
  const dSP_H = bfs(24, spMoveH(spMove), 10);
  const cpMoveHtab = cpMoveH(cpMove);
  const ep8MoveHtab = ep8MoveH(ep8Move);
  const spMoveHtab = spMoveH(spMove);

  // --- search state ---
  const ABORT = { abort: true };
  let nodes = 0, budget = 0, foundTotal = 0;
  const k2cap = 2;
  const path = new Int16Array(64);
  // Edge permutation is replayed from rootEp at the phase-1 leaf (leaves
  // are ~0.3% of nodes, so replay is negligible and no per-node copy runs).
  const rootEp = new Int16Array(12);
  const leafEp = new Int16Array(12);
  const scratchEp = new Int16Array(12);
  // Child buffers, one set per recursion depth (indexed by remaining depth):
  // a recursive call must never clobber its parent's child list.
  const P1B = [];
  for (let d = 0; d < 26; d++) P1B.push({ m: new Int16Array(18), tw: new Int16Array(18), fl: new Int16Array(18), sl: new Int16Array(18), h: new Int16Array(18), cp: new Int32Array(18) });
  const P2B = [];
  for (let d = 0; d < 26; d++) P2B.push({ m: new Int16Array(10), cp: new Int32Array(10), ep: new Int32Array(10), sp: new Int16Array(10), h: new Int16Array(10) });

  function p2(cp, ep8, sp, dep, prevFace, base) {
    if (++nodes > budget) throw ABORT;
    const h = dCP_H[cp] > dEP8_H[ep8] ? (dCP_H[cp] > dSP_H[sp] ? dCP_H[cp] : dSP_H[sp]) : (dEP8_H[ep8] > dSP_H[sp] ? dEP8_H[ep8] : dSP_H[sp]);
    if (h > dep) return false;
    if (dep === 0) return h === 0;
    const B = P2B[dep];
    let n = 0;
    for (let hi = 0; hi < 10; hi++) {
      const m = H_MOVES[hi];
      const f = (m / 3) | 0;
      if (f === prevFace) continue;
      if (OPP[f] === prevFace && f < prevFace) continue;
      const ncp = cpMoveHtab[cp * 10 + hi], nep = ep8MoveHtab[ep8 * 10 + hi], nsp = spMoveHtab[sp * 10 + hi];
      const ch = dCP_H[ncp] > dEP8_H[nep] ? (dCP_H[ncp] > dSP_H[nsp] ? dCP_H[ncp] : dSP_H[nsp]) : (dEP8_H[nep] > dSP_H[nsp] ? dEP8_H[nep] : dSP_H[nsp]);
      if (ch > dep - 1) continue;
      B.m[n] = m; B.cp[n] = ncp; B.ep[n] = nep; B.sp[n] = nsp; B.h[n] = ch; n++;
    }
    // insertion sort by child heuristic (ascending)
    for (let i = 1; i < n; i++) {
      const hm = B.h[i], mm = B.m[i], a = B.cp[i], b = B.ep[i], c = B.sp[i];
      let j = i - 1;
      while (j >= 0 && B.h[j] > hm) { B.h[j + 1] = B.h[j]; B.m[j + 1] = B.m[j]; B.cp[j + 1] = B.cp[j]; B.ep[j + 1] = B.ep[j]; B.sp[j + 1] = B.sp[j]; j--; }
      B.h[j + 1] = hm; B.m[j + 1] = mm; B.cp[j + 1] = a; B.ep[j + 1] = b; B.sp[j + 1] = c;
    }
    for (let i = 0; i < n; i++) {
      path[base] = B.m[i];
      if (p2(B.cp[i], B.ep[i], B.sp[i], dep - 1, (B.m[i] / 3) | 0, base + 1)) return true;
    }
    return false;
  }

  function p1(tw, fl, sl, cp, dep, prevFace, d2, base) {
    if (++nodes > budget) throw ABORT;
    const h = dTwistFlip[tw * 2048 + fl] > dSliceH[sl] ? dTwistFlip[tw * 2048 + fl] : dSliceH[sl];
    if (h > dep) return false;
    if (dep === 0) {
      // Replay the phase-1 path from the root edge permutation to get the
      // leaf edge permutation (via a scratch buffer — a permutation apply
      // cannot be done in place), then read ep8 / slicePerm off it.
      leafEp.set(rootEp);
      for (let i = 0; i < base; i++) {
        const mm = path[i];
        for (let to = 0; to < 12; to++) scratchEp[to] = leafEp[M_EP[mm][to]];
        leafEp.set(scratchEp);
      }
      const e8 = ep8Of(leafEp), s2 = slicePermOf(leafEp);
      const h2 = dCP_H[cp] > dEP8_H[e8] ? (dCP_H[cp] > dSP_H[s2] ? dCP_H[cp] : dSP_H[s2]) : (dEP8_H[e8] > dSP_H[s2] ? dEP8_H[e8] : dSP_H[s2]);
      // Phase 2 at this leaf: IDA* from h2 up, capped at h2+k2cap.
      // Leaves whose true phase-2 distance exceeds h2+k2 are skipped (other
      // leaves are plentiful); this bounds the per-leaf phase-2 cost.
      const top = Math.min(d2, h2 + k2cap);
      for (let dd = h2; dd <= top; dd++) {
        if (p2(cp, e8, s2, dd, prevFace, base)) { foundTotal = base + dd; return true; }
      }
      return false;
    }
    const B = P1B[dep];
    let n = 0;
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0;
      if (f === prevFace) continue;
      if (OPP[f] === prevFace && f < prevFace) continue;
      const ntw = twistMove[tw * 18 + m], nfl = flipMove[fl * 18 + m], nsl = sliceMove[sl * 18 + m];
      const tf = dTwistFlip[ntw * 2048 + nfl];
      const ch = tf > dSliceH[nsl] ? tf : dSliceH[nsl];
      if (ch > dep - 1) continue;
      B.m[n] = m; B.tw[n] = ntw; B.fl[n] = nfl; B.sl[n] = nsl; B.h[n] = ch; n++;
    }
    // insertion sort by child heuristic (ascending)
    for (let i = 1; i < n; i++) {
      const hm = B.h[i], mm = B.m[i], a = B.tw[i], b = B.fl[i], c = B.sl[i];
      let j = i - 1;
      while (j >= 0 && B.h[j] > hm) { B.h[j + 1] = B.h[j]; B.m[j + 1] = B.m[j]; B.tw[j + 1] = B.tw[j]; B.fl[j + 1] = B.fl[j]; B.sl[j + 1] = B.sl[j]; j--; }
      B.h[j + 1] = hm; B.m[j + 1] = mm; B.tw[j + 1] = a; B.fl[j + 1] = b; B.sl[j + 1] = c;
    }
    for (let i = 0; i < n; i++) {
      const m = B.m[i];
      B.cp[i] = cpMove[cp * 18 + m];
      path[base] = m;
      if (p1(B.tw[i], B.fl[i], B.sl[i], B.cp[i], dep - 1, (m / 3) | 0, d2, base + 1)) return true;
    }
    return false;
  }

  function solveCube(cube, opts) {
    const maxLength = opts.maxLength;
    const nodeBudget = opts.nodeBudget;
    nodes = 0; budget = nodeBudget; foundTotal = 0;
    const c = coordsOf(cube);
    if (c.tw === 0 && c.fl === 0 && c.sl === 0 && c.cp === 0 && c.ep8 === 0 && c.sp === 0) {
      return { moves: [], nodes: 0, aborted: false };
    }
    rootEp.set(cube.ep);
    const lb1 = Math.max(dTwistFlip[c.tw * 2048 + c.fl], dSliceH[c.sl]);
    // Phase-1 depth d1 is the outer loop and each d1 tree is explored ONCE
    // (a total-outer loop re-explores it once per total and burns the
    // budget on impossible totals). At each phase-1 leaf, phase 2 runs
    // from h2 up to maxLength-d1 (capped at h2+k2cap per leaf). The first
    // solution found is returned; its total is d1+d2 (<= maxLength, not
    // necessarily the shortest).
    const maxD1 = Math.min(maxLength, 14);
    try {
      for (let d1 = lb1; d1 <= maxD1; d1++) {
        const maxD2 = maxLength - d1;
        if (maxD2 < 0) break;
        if (p1(c.tw, c.fl, c.sl, c.cp, d1, -1, maxD2, 0)) {
          return { moves: Array.from(path.slice(0, foundTotal)), nodes, aborted: false, total: foundTotal, d1 };
        }
      }
    } catch (e) {
      if (e !== ABORT) throw e;
      return { moves: null, nodes, aborted: true };
    }
    return { moves: null, nodes, aborted: false };
  }

  return { solveCube };
}

// ---- driver (spec section 5) ----
// v5 configuration, measured on the practice set (kit scorer):
//   pass 0: 599,620 | final: 700,906 | total local wall ~10.3 s (28M pool;
//   the 32M-pool driver scored the same 700,906 — the pool was trimmed to
//   28M for wall margin with no score change).
//   setA 679,153 | setB 718,971 | hard18 (all L18) 759,092 — wall-safe.
// Views in measurement-tuned order (inverse pays best + cheapest):
//   inverse 7/10 wins, conjInvR4 3/10, conjInvR8 1/10, conjInvR14 1/10,
//   conjR8 1/10, conjR4 1/10, conjR14 0/10, identity 0-1/10.
// Dropped (never pay): conjInvR6, conjInvR2, conjR6, conjR2, and the other
// 18 rotations as conjInv (0/5 on the stuck cubes).
// par is fixed at 14: the competition draws scramble length 16-18, so
// par = L-2 is 14-16 and 14 is the minimum; the entry has no reference
// manifest at run time, so gap = best - 14 prioritises the worst cubes.
const PAR = 14;
const POOL_NODES = 28000000;
const PASS0_CAP = 2000000;
const VIEWS = [
  { kind: 'inverse', rot: null, cap: 400000 },
  { kind: 'conjInv', rot: 4, cap: 450000 },
  { kind: 'conjInv', rot: 8, cap: 450000 },
  { kind: 'conjInv', rot: 14, cap: 450000 },
  { kind: 'conj', rot: 8, cap: 300000 },
  { kind: 'conj', rot: 4, cap: 300000 },
  { kind: 'conj', rot: 14, cap: 300000 },
  { kind: 'identity', rot: null, cap: 400000 },
];

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function solveView(solver, cube, view, maxLength, cap) {
  let target = cube, mapBack = null;
  if (view.kind === 'identity') { target = cube; mapBack = (m) => m; }
  else if (view.kind === 'conj') { target = conjugateCube(cube, ROTATIONS[view.rot]); mapBack = (m) => mapMovesBack(m, ROTATIONS[view.rot]); }
  else if (view.kind === 'inverse') { target = invertCube(cube); mapBack = (m) => invertMoves(m); }
  else { target = conjugateCube(invertCube(cube), ROTATIONS[view.rot]); mapBack = (m) => invertMoves(mapMovesBack(m, ROTATIONS[view.rot])); }
  const res = solver.solveCube(target, { maxLength, nodeBudget: cap });
  if (!res.moves) return { moves: null, nodes: res.nodes };
  const mapped = mapBack(res.moves);
  if (!verifySolution(cube, mapped)) return { moves: null, nodes: res.nodes };
  return { moves: mapped, nodes: res.nodes };
}

function writeSolution(id, moves) {
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ? movesToString(moves) : '') + '\n');
}

function main() {
  const solver = createSolver();
  const ids = readdirSync(I).sort();
  const cubes = {};
  const best = {}; // id -> moves array (null = no solution yet)
  const improvedLast = {};

  // --- Pass 0 (fallback, always): first solution <= 22, small budget.
  // Written immediately, so every cube has an answer even if the pool dies.
  for (const id of ids) {
    let cube = null;
    try { cube = parseFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim()); } catch { cube = null; }
    if (!cube) { best[id] = null; writeSolution(id, null); continue; }
    cubes[id] = cube;
    let res = null;
    try { res = solver.solveCube(cube, { maxLength: 22, nodeBudget: PASS0_CAP }); } catch { res = null; }
    if (res && res.moves && verifySolution(cube, res.moves)) {
      best[id] = res.moves;
      writeSolution(id, res.moves);
    } else {
      best[id] = null;
      writeSolution(id, null);
    }
  }

  // --- Improvement rounds over ONE shared node pool. ---
  let pool = POOL_NODES;
  let round = 0;
  while (pool > 0 && round < 200) {
    const view = VIEWS[round % VIEWS.length];
    // Eligible: has a solution with gap >= 1, or has no solution yet (gap = infinity).
    const eligible = ids.filter(id => cubes[id] && (best[id] === null || best[id].length - PAR >= 1));
    if (eligible.length === 0) break;
    // Priority: cubes that improved last round first, then biggest gap, then id.
    eligible.sort((a, b) => {
      const pa = improvedLast[a] ? 0 : 1, pb = improvedLast[b] ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const ga = best[a] === null ? 99 : best[a].length - PAR;
      const gb = best[b] === null ? 99 : best[b].length - PAR;
      if (ga !== gb) return gb - ga;
      return a < b ? -1 : 1;
    });
    for (const id of ids) improvedLast[id] = false;
    for (const id of eligible) {
      if (pool <= 0) break;
      const cap = Math.min(view.cap, pool);
      const target = best[id] === null ? 22 : best[id].length - 1;
      let r = null;
      try { r = solveView(solver, cubes[id], view, target, cap); } catch { r = null; }
      if (!r) continue;
      pool -= r.nodes;
      if (r.moves && (best[id] === null || r.moves.length < best[id].length)) {
        best[id] = r.moves;
        improvedLast[id] = true;
        writeSolution(id, r.moves);
      }
    }
    round++;
  }
}

main();
