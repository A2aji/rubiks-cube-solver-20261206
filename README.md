# Rubik's Cube solver — two-phase search

A solver for make.fun's **"Build the best Rubik's Cube solver, 6 December 2026"**
bounty (`rubiks-cube-solver-01-run-20261206`). One program, `main.ts`
(Node 22), reads every `cube.txt` under `$MAKEFUN_INPUT_DIR` (a 54-letter
facelet string, Kociemba order U,R,F,D,L,B) and writes a solving move string
to `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`.

## Method

Kociemba two-phase search, written from the competition's own specification:

- **Phase 1** drives the cube into the subgroup where every corner and edge
  is oriented and the UD-slice edges sit in the slice. The search is guided
  by three combined pruning tables built at start-up — twist x flip,
  twist x slice, flip x slice (BFS depths, max 9) — and orders moves by
  steepest descent of that heuristic.
- **Phase 2** finishes inside the subgroup with quarter turns of U/D and
  half turns of R/L/F/B, pruned by the combined corner-perm x slice-perm
  and UD-edge-perm x slice-perm tables.
- The search deepens the total length from short to long (safety pass at
  24 moves, then improvement passes at 20, 19, 18, 17, 16) and keeps the
  shortest solution, merging consecutive moves of one face at the end
  (R followed by R2 is R', one move, not two).
- Budgets are **node counts, never the wall clock**, so two runs agree byte
  for byte (the competition requires deterministic output). No clock, no
  randomness, no environment reads, no network.

## Local grade (kit's `grade-local`, practice set)

- Score **672,148** of 1,000,000 (house baseline two-phase 1.0.0: 585,405)
- 10/10 instances answered, average solution **19.6 moves** (18–20)
- 13.2 s per execution of the 60 s wall budget (22%), deterministic —
  the two executions reproduce byte for byte
- On 20 freshly drawn random scrambles (16–18 moves, same generator):
  20/20 solved, average 19.7 moves, worst 24

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is the whole entry (plus this README and the MIT license). It
needs nothing installed and reads nothing outside the repository and the
input directory.
