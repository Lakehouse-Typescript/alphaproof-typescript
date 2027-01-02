# AlphaProof TypeScript - Find and verify Lean 4 proofs with neural search

This independent TypeScript implementation of [AlphaProof](https://doi.org/10.1038/s41586-025-09833-y) uses a neural policy to search for proofs on your CPU. A fresh Lean 4 process verifies each proof it finds.

Node.js 20+ · [Quick start](#quick-start) · [Install from source](#install-from-source) · [CLI](#command-line) · [Features](https://github.com/Lakehouse-Typescript/alphaproof-typescript/blob/main/FEATURES.md) · [Guide](https://github.com/Lakehouse-Typescript/alphaproof-typescript/blob/main/GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE) · [Notice](NOTICE)

## Quick start

Run the [proof examples](examples/prove.mjs) from the repository root. If Lean 4 is on your `PATH`, go straight from `npm ci` to `npm run demo`.

On Linux x64, `setup:lean` installs Lean 4.37.1 in your user cache. You’ll need `curl`, `tar`, `zstd` and about 4 GB of free space.

```sh
npm ci
npm run setup:lean  # Linux x64, only if you need Lean
npm run demo
```

The first proof starts with `P` and `Q` and proves `Q ∧ P`. The `constructor` tactic splits the goal in two. Each `assumption` supplies one of the propositions.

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

## Command line

After `npm run build`, use `node dist/cli.js --help` for options or `node dist/cli.js --version` to check the version. The installed command is `alphaproof-ts`.

With Lean on your path, try `node dist/cli.js prove '∀ P : Prop, P → P'`. The implication uses its hypothesis directly. Compare the proof with the [verified examples](reference/Proofs.lean).

[Library and CLI](GUIDE.md) · [Training](GUIDE.md#train-and-adapt) · [Evaluation](reference/README.md) · [Verified proofs](reference/Proofs.lean)

## Install from source

### Run the local CLI

After `npm install` and `npm run build` in the repository root, use these commands to see the options and version for `alphaproof-ts`.

```sh
npm run --silent cli -- --help
npm run --silent cli -- --version
```

### Test the npm archive

Pack the checkout and install the archive in a temporary project. The final command prints the version of `alphaproof-ts` from that project.

```sh
npm install
app=$(mktemp -d)
npm pack --silent --pack-destination "$app"
npm --prefix "$app" install "$app"/*.tgz
"$app/node_modules/.bin/alphaproof-ts" --version
```
