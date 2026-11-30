[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Kikuk00/makefun-rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Kikuk00/makefun-rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Build the best Rubik's Cube solver, 29 November 2026

Herbert Kociemba's two-phase algorithm, written from the algorithm itself: all
move and pruning tables are generated at startup from the cube's own move
definitions. No lookup data is shipped — the entry is one small source file.

## How it works

- Phase 1 searches for a short sequence that brings the cube into the
  subgroup where corners and edges are oriented and the middle slice is
  correct, guided by pruning tables (twist+slice, flip+slice) generated at
  startup.
- Phase 2 finishes the cube inside that subgroup, guided by its own pruning
  tables (corner permutation + slice, edge permutation + slice).
- The search is budgeted by work, never by the clock: every cube gets a fixed
  number of search nodes, so two runs of the program write byte-identical
  output. No clock is read anywhere.

## Verification (practice set, kit scorer)

- Practice score **670,078 / 1,000,000** — all 10 cubes solved, every solution
  16–20 moves against par 14–16.
- House baseline (make.fun's own two-phase 1.0.0) scores **564,967** on the
  same practice set, so this solver beats the baseline by 105,111 points.
- Runs in ~18 s for the whole 10-cube set (limit 60 s); two runs produce
  byte-identical output.

## How to run

```sh
node main.ts
```

Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`). Node 22, standard
library only — no third-party packages, no network.
