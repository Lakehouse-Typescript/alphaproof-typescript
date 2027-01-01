# Implementation guide

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI](README.md#command-line) · [Guide](GUIDE.md)

[From a proposition to a proof](#from-a-proposition-to-a-proof) · [Search settings](#search-settings) · [Model and learning](#model-and-learning) · [Translation and extension points](#translation-and-extension-points)

[Hubert et al.](https://doi.org/10.1038/s41586-025-09833-y) describe a large theorem prover trained through interaction with Lean. This implementation uses their search equations and training objectives in a local learning loop. The [paper and supplementary material](https://pmc.ncbi.nlm.nih.gov/articles/PMC12999475/) give the scientific reference.

## From a proposition to a proof

1. [The Lean session](lean/Session.lean) parses the proposition as a term of type `Prop`. It saves tactic states in the Lean process. Each request restores its parent state, elaborates a tactic, checks the partial expression and returns the remaining goals. Moves must fit within the recursion and heartbeat limits. Starting a new proposition releases the previous state handles.
2. [The policy](src/policy.ts) constructs a finite vocabulary of Lean moves using the current hypotheses and goal. [The network](src/network.ts) scores each sequence, including its end token, with a causal decoder. Each expansion takes the highest-ranked fresh candidates. Pass a custom `Candidates` function to change the grammar, or implement the asynchronous `Policy` interface to supply an independent generator.
3. [The search](src/search.ts) maintains one tree across simulations. An OR node selects a tactic. A tactic with independent subgoals creates an AND node. All of its goals must close. The session keeps potentially dependent goals together when their types or contexts contain expression metavariables.
4. [The prover](src/prover.ts) assembles a tactic script in the original goal order. It sends the completed theorem to a fresh Lean process and [audits the axioms](src/lean.ts). The accepted set is `propext`, `Classical.choice` and `Quot.sound`. A disproof uses the negation of the entire input as its theorem.
5. Successful proof trees produce a transition at every real tactic. Each tactic costs one step. An AND node takes the longest branch. A split into proofs of lengths two and four gives the splitting tactic a value target of −5.

## Search settings

`paperSearch` exposes Supplementary Table 3 and the dead-end value from the accompanying pseudocode. Each setting is individually configurable.

| Parameter | Value |
| --- | ---: |
| Tactics per evaluation | 6 |
| Progressive sampling coefficient / exponent | 0.01 / 0.6 |
| Value discount | 0.99 |
| Prior temperature | 200 |
| Exploration initial value / base | 0.001 / 3200 |
| AND prior multiplier | 64 |
| Unvisited value penalty | 32 |
| Dead end | −40 |

The exploitation score is `discount ** (-1 - value)`. OR selection uses this score and AND selection uses its complement, prioritizing difficult open branches. Priors are normalized across available edges after each new batch. Search merges repeated successor displays after removing case labels and prunes cycles on the current path. An empty batch with more candidates triggers another evaluation. The published methods supply the unvisited penalty and AND multiplier where the illustrative pseudocode simplifies the selection rule.

## Model and learning

| Component | Local configuration |
| --- | --- |
| Encoder and decoder | One block each, width 16, two attention heads, feed-forward width 96 |
| Context | 64 tokens including a start token, keeping the end of long observations |
| Vocabulary | 512 entries, fixed Lean tokens plus hashed identifiers |
| Tactic scoring | Up to 31 lexical tokens and an end token, mean log probability |
| Value head | 64 categorical depth bins, expected negative depth |
| Optimization | Adam, clipped gradients, token cross-entropy plus 0.001 times depth cross-entropy |
| Replay | 10,000 transitions by default, configurable bounded ring buffer |
| Sampling | Seeded task and replay sampling, 10% supervised in main training and 25% in adaptation when supplied |

The model uses a compact grammar and CPU tensors. The published system uses a three-billion-parameter transformer, a much larger corpus and distributed training. The bundled checkpoint comes from local proof traces. The package exposes the architecture and learning process at a scale suitable for inspecting each transition.

[The matchmaker](src/training.ts) tracks recent outcomes. Main training starts at 250 simulations and increases by a factor of 1.17 per recent failure up to 16,000. It retires disproved statements and downweights consistently solved or consistently open problems. Adaptation starts at 125 simulations and doubles the budget after a failure. It uses a separate copy of the model, type-checks and deduplicates variants, and stops on a verified target result.

## Translation and extension points

[Formalization screening](src/formalize.ts) takes a caller-supplied `Translator`. Its three functions propose Lean binders and a conclusion, verbalize a proposed statement and compare the round trip with the original text. The library counts votes, checks elaboration, tests simple proofs and disproofs, checks for contradictory assumptions and runs a small search for counterexamples. Selection identifies a candidate for human review. The final Lean proof certifies the chosen formal statement.

`adapt` accepts a custom variant generator for domain-specific lemmas or model-generated suggestions. The built-in generator changes small numerals and logical or arithmetic operators. With a custom tactic vocabulary, supply the same vocabulary when reloading the weights. SafeTensors stores model data and optional optimizer state. The calling program supplies executable callbacks.
