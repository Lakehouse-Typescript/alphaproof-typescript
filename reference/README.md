# Reproduce the results

[Project overview](../README.md) · [Quick start](../README.md#quick-start) · [CLI](../README.md#command-line) · [Features](../FEATURES.md) · [Guide](../GUIDE.md)

The local evaluation uses Node.js 24.16.0, Lean 4.37.1 and pytorch-typescript 0.2.1 on Linux x64. Run the commands from the project root. The complete evaluation is a local, opt-in check.

```sh
npm ci
npm run setup:lean
npm run reference:dataset
npm run reference:evaluation
npm run reference:package
```

- `reference:dataset` fetches the [pinned miniF2F test file](https://github.com/google-deepmind/miniF2F/blob/f0a20e14c1eeccd859d51bb4c2b3ee487889c303/MiniF2F/Test.lean), checks its SHA-256 and compares all 15 [selected statements](../examples/minif2f.json). The adaptation replaces ℕ and ℤ with Nat and Int, moves declaration parameters into universal quantifiers and folds line breaks.
- `reference:evaluation` runs the neural and grammar policies with identical budgets and compares each result against [the recorded counts](results.json) and [the assembled proof file](Proofs.lean). It writes detailed results to `artifacts/neural.json` and `artifacts/grammar.json`.
- `reference:package` installs a packed tarball in a temporary project, checks a TypeScript consumer and exercises the installed CLI, checkpoint and verifier.
- `npm run bootstrap` regenerates the supervised examples and model weights. The recorded checkpoint SHA-256 is `55457e5d282ef81665dbd80c0c17751d90c320d1b23722415ff6b321400245cc`.

## Data and scoring

The [training curriculum](../examples/problems.json) contains 28 logic and arithmetic statements. Three are used for disproof. The fixed grammar discovered 77 verified tactic steps. The bundled model trained for 240 Adam updates on batches of 12 transitions sampled with replacement. The combined training loss changed from 6.2264 to 0.1208. This measures fit to the examples.

The [eight held-out statements](../examples/held-out.json) exercise basic logic, arithmetic, equality, existence and negation. The miniF2F selection uses problems expressible with the core Lean library, emphasizing integer and natural-number arithmetic. It includes four closed computations and eleven quantified problems. The evaluation checks exact statement separation from the training list. Coverage and difficulty reflect this selection. The full miniF2F benchmark and the paper's Olympiad evaluation have a broader scope.

Each problem gets one search with up to 48 simulations. Each simulation follows a path through a single tree, then evaluates at most six fresh tactics. The measure of success is a completed proof or disproof that passes independent verification. Tactic counts include unsuccessful moves. Training data stays fixed during evaluation.

| Policy | Verified | Simulations | Tactics tried |
| --- | ---: | ---: | ---: |
| Transformer | 20 / 23 | 127 | 624 |
| Grammar | 20 / 23 | 151 | 796 |

Both policies left `induction_12dvd4expnp1p20`, `imo_1959_p1` and `mathd_numbertheory_5` open. Many solved cases use `omega`, `trivial` or `grind` directly. Tactic counts measure search effort. End-to-end runtime also includes neural inference, Lean startup and the cost of each tactic.

## Review the proofs

Open [Proofs.lean](Proofs.lean) to inspect each successful result and its axiom report. The two disproofs are stated as negations. With Lean on your path, run `lean reference/Proofs.lean`. For the cached toolchain on Linux, use the following command.

```sh
"$HOME/.cache/alphaproof/lean-4.37.1-linux/bin/lean" reference/Proofs.lean
```

The [paper](https://doi.org/10.1038/s41586-025-09833-y), [supplementary tables](https://pmc-oa-opendata.s3.amazonaws.com/PMC12999475.1/41586_2025_9833_MOESM1_ESM.pdf) and [pseudocode archive](https://pmc-oa-opendata.s3.amazonaws.com/PMC12999475.1/41586_2025_9833_MOESM2_ESM.zip) describe the reference algorithm. [Implementation details](../FEATURES.md) document the choices for local execution.
