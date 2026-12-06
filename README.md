[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/JakeSullyID/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/JakeSullyID/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver v4

Entry for [rubiks-cube-solver-01-run-20261206](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) — a fresh Kociemba two-phase solver in a single `main.ts` (plain JavaScript, stdlib only).

## How it works

- **Two-phase search (Kociemba).** Phase 1 reaches the subgroup H (corners + edges oriented, slice edges in the middle layer); phase 2 solves inside H with quarter/half turns only. Coordinates: twist (2187), flip (2048), slice (11880), corner permutation (40320), edge-8 (40320), slice permutation (24), with exact BFS pruning tables.
- **Key fix — the phase-1 goal is the loose one.** H only needs the slice edges *in the middle layer* (combination 0); their permutation is phase 2's job. The slice heuristic is a multi-source BFS to the nearest combination-0 state. Requiring the slice permutation to be 0 in phase 1 inflates phase-1 depth by ~3 moves and explodes the tree (one practice cube needed 75M nodes; with the loose goal it solves in 189k).
- **Combined twist+flip table (2187×2048).** The single-coordinate heuristics max out at 6–7, far below the true phase-1 depth (~10–12). The combined table reaches 9 at the practice roots and prunes the tree by orders of magnitude. Built on the fly from the twist/flip move tables (~0.6 s).
- **Symmetry views via conjugation.** The solver also solves the inverse cube, conjugated cubes, and conjugated-inverse cubes (5 face-to-U rotations), mapping solutions back and verifying each by replay. The inverse view is the strongest (7/10 practice cubes improved in the first round).
- **Fallback-first driver, one shared node pool.** Pass 0 writes a ≤22-move solution for every cube immediately (safety net). Improvement rounds then spend a single 32M-node pool across the set, one view per cube per round, keeping only strictly shorter verified solutions. Budgets are node counts, never the clock — two runs are byte-identical.

## Measured results (kit scorer, local)

| version | change | practice | wall |
|---|---|---|---|
| v1 | pass 0 + views, pool 20M, cap 600k | 682,736 | 7.4 s |
| v2 | drop conjInvR6 (0 wins) | 682,736 | 6.8 s |
| v3 | per-view caps by measured cost, pool 27M | 693,027 | 8.8 s |
| v4 | cap expensive views as cheap lotteries | 700,906 | 9.0 s |
| v5 | drop conjR6 + conjR2 (0 wins), pool 32M | **700,906** | 10.5 s |
| v5 shipped | pool trimmed 32M→28M (same score, wall margin) | **700,906** | 10.3 s |
| v6 | k2=4 (deeper phase-2 per leaf) | 692,488 | 9.2 s |

v5 is the shipped version. v6 was reverted (k2=4 costs more nodes per leaf, so fewer leaves are explored within the caps and improvements are missed). Further views (the other 18 rotations) and deeper probes (10M nodes) found nothing more on the stuck cubes — the search has plateaued at this node budget.

Harder self-made sets (same driver): setA 679,153 (8.5 s), setB 718,971 (8.8 s), hard18 (all L18) 759,092 (9.1 s). All 10 cubes answered on every set; the wall does not blow up on all-L18.

For comparison: house baseline 585,405; v3 entry 696,556; board #50 652,707 (dev board, 6 Dec 2026).

## Run

```sh
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
```

Reads `<input>/<id>/cube.txt` for each id, writes `<output>/<id>/solution.txt` (space-separated moves, one line). No network, no clock reads, no randomness — deterministic.

## License

MIT — see [LICENSE](LICENSE).
