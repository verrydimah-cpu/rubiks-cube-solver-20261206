// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206 (make.fun, program/v1).
//
// Strategy (all budgets are fixed node counts, never the clock, so two runs
// on the same set write byte-identical answers):
//   1. Kociemba two-phase search (cube.mjs + twophase.mjs, cubejs-derived,
//      see NOTICE) with a 5,000,000-node budget, which keeps improving the
//      first solution it finds until the budget is spent.
//   2. The same search on the inverse cube; inverting its solution back
//      often beats the forward search by a move or two.
//   3. Only when the best so far is still 20+ moves: the same search on the
//      cube physically rotated so the F-B axis becomes the phase-1 (U-D)
//      axis, with the solution's moves mapped back through the rotation.
//   4. If every budgeted search came back empty (never seen on the practice
//      set), fall back to the plain first-solution search at maxLength 22,
//      which always answers. Total work per cube is bounded by roughly
//      15M search nodes plus that one fallback, so the whole 10-cube set
//      stays far inside the 60 s wall even on a much slower machine: the
//      previous run of this bounty was lost to a final-set timeout, and
//      this entry is deliberately budgeted against that failure.
//
// Run: node /bot/main.ts — reads MAKEFUN_INPUT_DIR (default /input),
// writes MAKEFUN_OUTPUT_DIR (default /output), one solution.txt per id,
// creating each output directory but never removing the output root.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, FACES, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

const NODE_BUDGET = 5000000;
const MAX_LEN = 22;
const INV_MOVE = [2, 1, 0, 5, 4, 3, 8, 7, 6, 11, 10, 9, 14, 13, 12, 17, 16, 15];

/** The inverse cube: solving it and inverting the moves solves the original. */
function inverseCube(cube) {
  const inv = new Cube();
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[cube.cp[i]] = i;
    co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[cube.ep[i]] = i;
    eo[cube.ep[i]] = cube.eo[i];
  }
  inv.cp = cp;
  inv.co = co;
  inv.ep = ep;
  inv.eo = eo;
  return inv;
}

const invertMoves = (moves) => moves.slice().reverse().map((m) => INV_MOVE[m]);

// ---- whole-cube rotation about the R-L axis (the "X view") ----
// Each facelet gets 3D coordinates (x toward R, y toward U, z toward F)
// from the net in cube.mjs's header; the rotation (x, y, z) -> (x, z, -y)
// carries the sticker at (pos, normal) to (R pos, R normal), and the
// colour letters are then relabelled by the same rotation so the centres
// sit on their named faces again and Cube.fromFacelets accepts the string.
function faceletPos(fi, r, c) {
  switch (fi) {
    case 0: return [c - 1, 1, r - 1, 0, 1, 0]; // U
    case 1: return [1, 1 - r, 1 - c, 1, 0, 0]; // R
    case 2: return [c - 1, 1 - r, 1, 0, 0, 1]; // F
    case 3: return [c - 1, -1, 1 - r, 0, -1, 0]; // D
    case 4: return [-1, 1 - r, c - 1, -1, 0, 0]; // L
    default: return [1 - c, 1 - r, -1, 0, 0, -1]; // B
  }
}
const rotVec = (v) => [v[0], v[2], -v[1]];
const KEY2IDX = new Map();
for (let fi = 0; fi < 6; fi++)
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) KEY2IDX.set(faceletPos(fi, r, c).join(','), fi * 9 + r * 3 + c);
const ROT_PERM = new Array(54);
const FACE_MAP = {}; // face letter -> face letter its normal rotates to
for (let fi = 0; fi < 6; fi++) {
  const n2 = rotVec(faceletPos(fi, 1, 1).slice(3));
  for (let fj = 0; fj < 6; fj++)
    if (faceletPos(fj, 1, 1).slice(3).join(',') === n2.join(',')) FACE_MAP[FACES[fi]] = FACES[fj];
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      const p = faceletPos(fi, r, c);
      const dest = KEY2IDX.get([...rotVec(p.slice(0, 3)), ...rotVec(p.slice(3))].join(','));
      ROT_PERM[dest] = fi * 9 + r * 3 + c;
    }
}
const FACE_UNMAP = {};
for (const k of Object.keys(FACE_MAP)) FACE_UNMAP[FACE_MAP[k]] = k;

/** The facelet string of the cube rotated into the X view (centres relabelled). */
function rotatedFacelets(s) {
  let out = '';
  for (let j = 0; j < 54; j++) out += FACE_MAP[s[ROT_PERM[j]]];
  return out;
}

/** Map an X-view solution's moves back into the original cube's frame. */
const unrotateMoves = (moves) =>
  moves.map((m) => FACES.indexOf(FACE_UNMAP[FACES[(m / 3) | 0]]) * 3 + (m % 3));

/** The budgeted multi-view search for one cube; always returns a move list. */
function solveCube(cube, facelets) {
  let best = null;
  const offer = (moves) => {
    if (moves !== null && (best === null || moves.length < best.length)) best = moves;
  };
  offer(solve(cube, { maxLength: MAX_LEN, nodes: NODE_BUDGET }).moves);
  const invSol = solve(inverseCube(cube), { maxLength: MAX_LEN, nodes: NODE_BUDGET }).moves;
  if (invSol !== null) offer(invertMoves(invSol));
  if (best !== null && best.length >= 20) {
    const rotated = Cube.fromFacelets(rotatedFacelets(facelets));
    if (rotated !== null) {
      const rotSol = solve(rotated, { maxLength: MAX_LEN, nodes: NODE_BUDGET }).moves;
      if (rotSol !== null) offer(unrotateMoves(rotSol));
    }
  }
  if (best === null) {
    // Guaranteed-answer fallback: the first solution at length <= 22.
    best = solve(cube, { maxLength: MAX_LEN, first: true }).moves ?? [];
  }
  // Safety net: never ship a move list that does not actually solve the
  // cube; if a view-mapping bug ever produced one, the plain first
  // solution replaces it instead of scoring zero for the instance.
  if (!cube.clone().apply(best).isSolved()) {
    best = solve(cube, { maxLength: MAX_LEN, first: true }).moves ?? [];
  }
  return best;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube, facelets);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
