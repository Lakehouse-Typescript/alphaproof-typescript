/// <reference lib="esnext.disposable" preserve="true" />
import { readFileSync } from "node:fs";
import {
  goalFor,
  InvalidProposition,
  LeanSession,
  verify,
  type LeanOptions,
  type Verification,
} from "./lean.js";
import { ProofNetwork } from "./network.js";
import {
  extractTransitions,
  renderProof,
  search,
} from "./search.js";
import type {
  Policy,
  SearchOptions,
  SearchStats,
  Transition,
} from "./search-model.js";

export function pretrained(): ProofNetwork {
  return ProofNetwork.load(
    readFileSync(new URL("../examples/prover.safetensors", import.meta.url)),
  );
}

export interface ProveOptions extends SearchOptions {
  policy?: Policy;
  disprove?: boolean;
}

interface AttemptBase {
  statement: string;
  goal: string;
  stats: SearchStats;
}
export type Attempt = AttemptBase &
  (
    | {
        status: "proved" | "disproved";
        proof: string;
        verification: Verification;
        transitions: Transition[];
      }
    | {
        status: "exhausted" | "rejected";
        proof: null;
        verification: Verification | null;
        transitions: [];
      }
  );

/** Reuse one parser and its imports across consecutive problems. */
export class LeanProver {
  private defaultPolicy?: ProofNetwork;
  private busy = false;
  private constructor(
    private session: LeanSession,
    private options: LeanOptions,
  ) {}

  static async open(options: LeanOptions = {}) {
    return new LeanProver(await LeanSession.open(options), options);
  }

  async accepts(statement: string): Promise<boolean> {
    if (this.busy) throw new Error("A search is already in progress");
    try {
      await this.session.start(statement);
      return true;
    } catch (e) {
      if (e instanceof InvalidProposition) return false;
      throw e;
    }
  }

  async prove(statement: string, options: ProveOptions = {}): Promise<Attempt> {
    if (this.busy) throw new Error("Use one prover per concurrent search");
    this.busy = true;
    try {
      options.signal?.throwIfAborted();
      const goal = goalFor(statement, options.disprove);
      const root = await this.session.start(goal);
      options.signal?.throwIfAborted();
      const policy = options.policy ?? (this.defaultPolicy ??= pretrained());
      const { proof: tree, stats } = await search(
        this.session,
        root,
        policy,
        options,
      );
      const info = { statement, goal, stats };
      if (!tree)
        return {
          ...info,
          status: "exhausted",
          proof: null,
          verification: null,
          transitions: [],
        };
      const proof = renderProof(tree);
      const verification = await verify(goal, proof, this.options);
      options.signal?.throwIfAborted();
      if (!verification.valid)
        return {
          ...info,
          status: "rejected",
          proof: null,
          verification,
          transitions: [],
        };
      return {
        ...info,
        status: options.disprove ? "disproved" : "proved",
        proof,
        verification,
        transitions: extractTransitions(tree),
      };
    } finally {
      this.busy = false;
    }
  }

  close() {
    return this.session.close();
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
}

export async function prove(
  statement: string,
  options: ProveOptions & LeanOptions = {},
) {
  options.signal?.throwIfAborted();
  const prover = await LeanProver.open(options);
  try {
    return await prover.prove(statement, options);
  } finally {
    await prover.close();
  }
}
