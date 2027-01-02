import { nn, optim, torch, type Tensor } from "pytorch-typescript";
import { leanTactics, rankedTactics, type Candidates } from "./policy.js";
import { positiveInteger } from "./validation.js";
import type { Policy, SampleRequest, Transition } from "./search-model.js";

const WIDTH = 16,
  HEADS = 2,
  MAX_STATE = 64,
  MAX_ACTION = 32;
const VOCAB = 512,
  BINS = 64,
  PAD = 0,
  START = 1,
  END = 2;

// Preserve common Lean words exactly and feature-hash open vocabulary identifiers.
const words = (
  "⊢ ∀ → ↔ ∧ ∨ ∃ ¬ = + - * ≤ ≥ < > : , ( ) [ ] . 0 1 2 Nat Int Prop True False " +
  "assumption rfl intro constructor left right apply exact cases rcases with exists trivial " +
  "omega decide simp simp_all solve_by_elim grind contradiction rw symm congr funext linarith ring norm_num aesop"
).split(" ");
const dictionary = new Map(words.map((word, i) => [word, i + 3]));
function tokens(text: string): number[] {
  return (text.match(/[\p{L}\p{N}_']+|[^\s]/gu) ?? []).map((word) => {
    const known = dictionary.get(word);
    if (known !== undefined) return known;
    let hash = 2166136261;
    for (const c of word) hash = Math.imul(hash ^ c.codePointAt(0)!, 16777619);
    return 128 + ((hash >>> 0) % (VOCAB - 128));
  });
}

function ids(rows: number[][]) {
  const length = Math.max(...rows.map((r) => r.length));
  return torch.tensor(
    rows.map((row) => [...row, ...Array(length - row.length).fill(PAD)]),
    { dtype: "int32" },
  );
}
function states(texts: string[]) {
  // Keep the target at the end of a long Lean context.
  return ids(texts.map((s) => [START, ...tokens(s).slice(1 - MAX_STATE)]));
}
function actions(tactics: string[]) {
  const rows = tactics.map((s) => tokens(s));
  if (rows.some((r) => !r.length || r.length >= MAX_ACTION))
    throw new RangeError(`Expected 1 to ${MAX_ACTION - 1} tactic tokens`);
  return {
    input: ids(rows.map((r) => [START, ...r])),
    target: ids(rows.map((r) => [...r, END])),
  };
}

/** A one-block encoder and causal decoder with cross-attention and a categorical depth head. */
class Transformer extends nn.Module {
  embedding = new nn.Embedding(VOCAB, WIDTH, { paddingIdx: PAD });
  positions = new nn.Embedding(MAX_STATE, WIDTH);
  encoder = new nn.TransformerEncoderLayer(WIDTH, HEADS, {
    dimFeedforward: WIDTH * 6,
    batchFirst: true,
    dropout: 0,
    activation: "geluTanh",
  });
  self = new nn.MultiheadAttention(WIDTH, HEADS, { batchFirst: true });
  cross = new nn.MultiheadAttention(WIDTH, HEADS, { batchFirst: true });
  feed = new nn.Sequential(
    new nn.Linear(WIDTH, WIDTH * 6),
    new nn.GELU(),
    new nn.Linear(WIDTH * 6, WIDTH),
  );
  norm1 = new nn.LayerNorm(WIDTH);
  norm2 = new nn.LayerNorm(WIDTH);
  norm3 = new nn.LayerNorm(WIDTH);
  policy = new nn.Linear(WIDTH, VOCAB);
  value = new nn.Linear(WIDTH, BINS);

  embed(input: Tensor) {
    const positions = torch.arange(input.size(1)).to("int32");
    return this.embedding.forward(input).add(this.positions.forward(positions));
  }

  forward(input: Tensor) {
    return this.encoder.forward(this.embed(input), undefined, input.eq(PAD));
  }

  decode(context: Tensor, input: Tensor, memoryMask?: Tensor) {
    const length = input.size(1);
    const t = torch.arange(length);
    const causal = t.unsqueeze(0).gt(t.unsqueeze(1));
    const x = this.embed(input);
    const h = this.norm1.forward(x.add(this.self.forward(x, x, x, causal)));
    const y = this.norm2.forward(
      h.add(this.cross.forward(h, context, context, undefined, memoryMask)),
    );
    return this.policy.forward(this.norm3.forward(y.add(this.feed.forward(y))));
  }
}

export interface NetworkOptions {
  seed?: number;
  learningRate?: number;
  valueWeight?: number;
  candidates?: Candidates;
}
export interface Losses {
  policy: number;
  value: number;
  loss: number;
}

export class ProofNetwork implements Policy {
  private readonly model: Transformer;
  private readonly optimizer: optim.Adam;
  private readonly candidates: Candidates;
  readonly valueWeight: number;

  constructor(options: NetworkOptions = {}) {
    this.candidates = options.candidates ?? leanTactics;
    this.valueWeight = options.valueWeight ?? 0.001;
    if (!Number.isFinite(this.valueWeight) || this.valueWeight < 0)
      throw new RangeError("Invalid valueWeight");
    const saved = torch.getRngState();
    try {
      torch.manualSeed(options.seed ?? 42);
      this.model = new Transformer();
    } finally {
      torch.setRngState(saved);
    }
    this.optimizer = new optim.Adam(this.model.parameters(), {
      lr: options.learningRate ?? 0.003,
    });
  }

  get parameterCount() {
    return this.model.parameters().reduce((n, p) => n + p.numel(), 0);
  }

  /** Score complete grammar productions by the autoregressive probability of their tokens. */
  predict(observation: string, candidates = this.candidates(observation)) {
    return torch.noGrad(() => {
      this.model.eval();
      const memory = this.model.forward(states([observation]));
      const distribution = Array.from(
        this.model.value.forward(memory.select(1, 0)).softmax(-1).data,
      );
      const value = -distribution.reduce((sum, p, i) => sum + (i + 1) * p, 0);
      const scores = new Map<string, number>();
      const all = [...new Set(candidates)];
      if (all.length) {
        const { input, target } = actions(all);
        const contexts = memory.expand([all.length, memory.size(1), WIDTH]);
        const logits = this.model.decode(contexts, input).logSoftmax(-1);
        const logp = logits.gather(-1, target.unsqueeze(-1)).squeeze(-1).data;
        const labels = target.data,
          length = target.size(1);
        for (const [i, tactic] of all.entries()) {
          let sum = 0,
            count = 0;
          for (
            let j = i * length;
            j < (i + 1) * length && labels[j] !== PAD;
            j++
          ) {
            sum += logp[j];
            count++;
          }
          // Length normalization keeps multi-token tactics competitive.
          scores.set(tactic, sum / count);
        }
      }
      return { scores, value, distribution };
    });
  }

  sample(observation: string, request: SampleRequest) {
    const { scores, value } = this.predict(observation);
    return rankedTactics(scores, request, value);
  }

  private objective(batch: readonly Transition[]) {
    positiveInteger(batch.length, "batch size");
    const src = states(batch.map((x) => x.observation));
    const { input, target } = actions(batch.map((x) => x.tactic));
    const depth = torch.tensor(
      batch.map((x) => {
        positiveInteger(-x.value, "proof depth");
        return Math.min(BINS, -x.value) - 1;
      }),
      { dtype: "int32" },
    );
    const memory = this.model.forward(src);
    const logits = this.model.decode(memory, input, src.eq(PAD));
    const policy = nn.functional.crossEntropy(
      logits.reshape(-1, VOCAB),
      target.flatten(),
      { ignoreIndex: PAD },
    );
    const value = nn.functional.crossEntropy(
      this.model.value.forward(memory.select(1, 0)),
      depth,
    );
    return { policy, value, loss: policy.add(value.mul(this.valueWeight)) };
  }

  evaluate(batch: readonly Transition[]): Losses {
    return torch.noGrad(() => {
      this.model.eval();
      const { policy, value, loss } = this.objective(batch);
      return { policy: policy.item(), value: value.item(), loss: loss.item() };
    });
  }

  update(batch: readonly Transition[]): Losses {
    this.model.train();
    this.optimizer.zeroGrad();
    const { policy, value, loss } = this.objective(batch);
    if (!Number.isFinite(loss.item()))
      throw new Error("Non-finite training loss");
    loss.backward();
    optim.clipGradNorm_(this.model.parameters(), 1);
    this.optimizer.step();
    return { policy: policy.item(), value: value.item(), loss: loss.item() };
  }

  /** Save a portable model. Include Adam moments when resuming training. */
  save(resume = false): Uint8Array {
    const state = this.model.stateDict();
    if (resume)
      for (const [k, v] of Object.entries(this.optimizer.stateDict()))
        state["adam." + k] = v;
    state["config"] = torch.tensor([1, this.optimizer.lr, this.valueWeight], {
      dtype: "float64",
    });
    return torch.saveSafeTensors(state);
  }

  static load(bytes: Uint8Array, options: NetworkOptions = {}) {
    const state = torch.loadSafeTensors(bytes);
    const config = state.config?.data;
    if (config?.length !== 3 || config[0] !== 1)
      throw new Error("Invalid AlphaProof checkpoint");
    delete state.config;
    const net = new ProofNetwork({
      learningRate: config[1],
      valueWeight: config[2],
      ...options,
    });
    const adam: nn.StateDict = {};
    for (const k of Object.keys(state)) {
      if (!state[k].data.every(Number.isFinite))
        throw new Error("Non-finite checkpoint weights");
      if (k.startsWith("adam.")) {
        adam[k.slice(5)] = state[k];
        delete state[k];
      }
    }
    net.model.loadStateDict(state);
    net.optimizer.loadStateDict(adam);
    return net;
  }

  specialize() {
    return ProofNetwork.load(this.save(), { candidates: this.candidates });
  }
}
