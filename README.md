# AlphaProof TypeScript — Lean 4 proof search and verification

Search for a proof with a neural policy, then verify it in a fresh Lean 4 process. This independent implementation of [AlphaProof](https://doi.org/10.1038/s41586-025-09833-y) runs locally on a CPU.

Node.js 20+ · [Quick start](#quick-start) · [Features](https://github.com/Lakehouse-Typescript/alphaproof-typescript/blob/main/FEATURES.md) · [Guide](https://github.com/Lakehouse-Typescript/alphaproof-typescript/blob/main/GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE) · [Notice](NOTICE)

## Quick start

Run the [proof examples](examples/prove.mjs) from the checkout. If Lean is on your `PATH`, skip the setup command. On Linux x64, setup downloads Lean 4.37.1 into the user cache and uses curl, tar, zstd and about 4 GB of free space.

```sh
npm ci
npm run setup:lean
npm run demo
```

The first proof reverses the order of two propositions in a conjunction. The two bullets solve the goals created by `constructor`.

```lean
theorem alphaProofResult : (∀ P Q : Prop, P → Q → Q ∧ P) := by
  intro
  intro
  intro
  intro
  constructor
  · assumption
  · assumption
```

The next examples use the bundled transformer to prove an inequality and show that two numbers differ.

To search for your own proof, run `node dist/cli.js prove '∀ n : Nat, n + 4 ≤ 2 * n + 5'`. A successful search prints a complete Lean file.

Lean elaboration runs with your operating system permissions. Use trusted inputs, imports and tactics. Isolate externally supplied code.

[Library and CLI](GUIDE.md) · [Training](GUIDE.md#train-and-adapt) · [Evaluation](reference/README.md) · [Verified proofs](reference/Proofs.lean)
