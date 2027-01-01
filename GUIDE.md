# Lean proof search and training guide

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI](README.md#command-line) · [Features](FEATURES.md)

[Library](#use-the-library) · [Training](#train-and-adapt) · [Evaluation](#local-evaluation) · [Development](#development)

## Prove a statement

Give the CLI a single-line Lean proposition with explicit binders. A successful search prints a complete Lean file. Use a fresh output path to save it.

```sh
node dist/cli.js prove '∀ n : Nat, n + 4 ≤ 2 * n + 5' --out bound.lean
node dist/cli.js disprove '17 * 19 = 321' --json
node dist/cli.js verify '∀ P : Prop, P → P' 'intro P h; exact h'
node dist/cli.js prove '∀ P Q : Prop, P ∧ Q → Q ∧ P' --grammar --trace
```

Use `--simulations` to set the budget and `--timeout` for the wall-clock limit per Lean request in milliseconds. The defaults for proof search are 250 simulations and 30,000 ms. The trace goes to stderr. Exit code 0 confirms success. For code 1, review the search status or verification diagnostic. For code 2, check the input and runtime diagnostics.

The default import is Lean's `Init`. To use a trusted Lake project, run the CLI under `lake env`, set `LEAN_BIN` to that project's Lean executable and pass each additional module with `--import`. For example, use `--import Mathlib` in a project with a compatible Mathlib build. Lean elaboration can execute code with your operating system permissions. Use trusted inputs, imports, tactics and model callbacks. Run externally supplied code in an isolated environment.

## Use the library

```ts
import { prove, theoremSource } from "alphaproof-typescript";

const result = await prove("∀ x y : Nat, x + y ≤ 8 → 2 * x + y ≤ 16");
if (result.proof) {
  console.log(theoremSource(result.goal, result.proof));
  console.log(result.verification.axioms, result.stats);
}
```

Use `LeanProver.open()` to share the parser and imports across consecutive proofs. Each search starts with a fresh set of saved states.

```js
import { LeanProver, grammarPolicy } from "alphaproof-typescript";

const prover = await LeanProver.open();
try {
  const policy = grammarPolicy(() => ["rfl"]);
  for (const goal of ["1 + 1 = 2", "3 * 4 = 12"]) {
    const result = await prover.prove(goal, { policy, simulations: 1 });
    console.log(goal, result.status); // proved for both goals
  }
} finally {
  await prover.close();
}
```

Pass an `AbortSignal` as `signal` to cancel a search. The prover checks cancellation between requests and when each pending step returns. Use `timeoutMs` to bound individual Lean requests.

| Status | Meaning |
| --- | --- |
| `proved` | Lean accepted the statement and the axiom audit passed. |
| `disproved` | Lean accepted the negation of the statement and the axiom audit passed. |
| `exhausted` | The statement remains open. Try a larger search budget or a wider tactic vocabulary. |
| `rejected` | Inspect `verification.diagnostic` for the independent checker's feedback. |

Verified outcomes carry a proof and training transitions. For inspection or custom policies, use `search` directly with an `Environment` and a `Policy`. Its `proof` field holds the candidate tree when the search finds one. Use `verify` on the rendered proof to certify it.

## Train and adapt

The example curriculum is a JSON array of Lean propositions. `train` schedules attempts to prove or disprove them. A successful search contributes state, tactic and remaining proof depth to bounded replay. `adapt` copies the general model and trains the copy on a target and Lean-checked variants.

```sh
node dist/cli.js train examples/problems.json --attempts 6 --seed 7 --simulations 12 --out run.safetensors
node dist/cli.js prove '∀ x : Nat, x < x + 3' --model run.safetensors
node dist/cli.js adapt '∀ x : Nat, x + 2 > x' --attempts 4 --model run.safetensors --out local.safetensors
```

The CLI saves the weights and Adam state. `ProofNetwork.load(bytes)` resumes the optimizer. The replay buffer and curriculum history live in memory. Choose `network.save()` to export weights for inference.

[The training example](examples/train.ts) includes supervised mixing, variant generation and a separate specialist. Run it with `node examples/train.ts` on Node.js 24 after building. [The bootstrap script](scripts/bootstrap.mjs) regenerates the included 28,800-parameter checkpoint and 77 supervised transitions from 28 small verified examples.

## Local evaluation

Both policies used a budget of 48 simulations per problem. The baseline uses a fixed tactic order. The transformer scores the same candidates and predicts remaining depth.

| Set | Transformer | Grammar baseline | Tactics tried, transformer / baseline |
| --- | ---: | ---: | ---: |
| Held-out logic and arithmetic, including two disproofs | 8/8 | 8/8 | 205 / 336 |
| Selected miniF2F test problems | 12/15 | 12/15 | 419 / 460 |

The model tried 21.6% fewer tactics across these 23 problems. This measures search effort on a small, hand-selected set. Many successes use Lean's built-in automation. The [evaluation notes](reference/README.md) explain the selection, three open problems and reproduction commands.

## Development

```sh
npm run typecheck
npm test
npm run test:lean
npm run reference:package
npm pack
```

Use the generated tarball with `npm install /path/to/alphaproof-typescript-0.1.0.tgz`. It includes ES modules, types, the `alphaproof-ts` command, the Lean session source, examples and reference results.
