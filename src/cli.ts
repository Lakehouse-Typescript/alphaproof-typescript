#!/usr/bin/env node
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  adapt,
  grammarPolicy,
  LeanProver,
  positiveInteger,
  pretrained,
  ProofNetwork,
  train,
  verify,
  theoremSource,
  type TrainingResult,
  type Transition,
} from "./index.js";

const usage = `alphaproof-ts: Lean 4 proof search

Usage: alphaproof-ts <command> [arguments] [options]

Examples:
  alphaproof-ts prove '∀ P : Prop, P → P' [--out Theorem.lean]
  alphaproof-ts disprove '2 + 2 = 5'
  alphaproof-ts verify 'True' 'trivial'
  alphaproof-ts train problems.json --out model.safetensors [--attempts 10]
  alphaproof-ts adapt '∀ n : Nat, n + 0 = n' --out local.safetensors

  --simulations N  initial budget (250, or 125 for adaptation)
  --attempts N     training episodes (default 10)
  --model PATH     read a SafeTensors checkpoint
  --grammar        use the grammar baseline for proof search
  --import MODULE  add a Lean import, repeatable
  --lean PATH      choose the Lean 4 executable
  --timeout N      milliseconds per Lean request
  --seed N         curriculum random seed
  --trace          print visited states and tactics to stderr
  --json           print machine-readable output
  -h, --help       Show this help
      --version    Print the installed version`;

async function main() {
  if (process.argv.length === 3 && process.argv[2] === "--version") {
    const { version } = createRequire(import.meta.url)("../package.json") as { version: string };
    console.log(version);
    return;
  }
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      trace: { type: "boolean" },
      grammar: { type: "boolean" },
      simulations: { type: "string" },
      attempts: { type: "string" },
      model: { type: "string" },
      out: { type: "string" },
      import: { type: "string", multiple: true },
      lean: { type: "string" },
      timeout: { type: "string" },
      seed: { type: "string" },
    },
  });
  const [cmd, input, body] = positionals;
  if (!cmd || v.help || cmd === "help") {
    console.log(usage);
    return;
  }
  if (
    !["prove", "disprove", "verify", "train", "adapt"].includes(cmd) ||
    positionals.length !== (cmd === "verify" ? 3 : 2)
  )
    throw new Error(usage);
  const opts = {
    imports: v.import ?? [],
    ...(v.lean === undefined ? {} : { binary: v.lean }),
    timeoutMs: positiveInteger(Number(v.timeout ?? 30000), "timeout"),
  };
  const simulations = positiveInteger(
    Number(v.simulations ?? (cmd === "adapt" ? 125 : 250)),
    "simulations",
  );
  const attempts = positiveInteger(Number(v.attempts ?? 10), "attempts");
  const seed = Number(v.seed ?? 42);
  if (!Number.isSafeInteger(seed)) throw new Error("Expected an integer seed");
  const learning = cmd === "train" || cmd === "adapt";
  if (v.grammar && (v.model || learning))
    throw new Error("--grammar selects a standalone search policy");
  if (learning && !v.out)
    throw new Error("Specify the output checkpoint with --out");
  if (cmd === "verify") {
    const result = await verify(input, body, opts);
    console.log(v.json ? JSON.stringify(result) : result.diagnostic);
    if (!result.valid) process.exitCode = 1;
    return;
  }
  const network = v.model
    ? ProofNetwork.load(await readFile(v.model))
    : undefined;
  const search = v.trace
    ? { onVisit: (e: unknown) => console.error(JSON.stringify(e)) }
    : {};
  const prover = await LeanProver.open(opts);
  try {
    if (learning) {
      const model = network ?? pretrained();
      const supervised: Transition[] = JSON.parse(
        await readFile(
          new URL("../examples/supervised.json", import.meta.url),
          "utf8",
        ),
      );
      const settings = {
        attempts,
        seed,
        search,
        supervised,
        curriculum: { base: simulations, cap: Math.max(16000, simulations) },
      };
      let report: TrainingResult;
      let checkpoint = model;
      if (cmd === "train") {
        const data: unknown = JSON.parse(await readFile(input, "utf8"));
        if (
          !Array.isArray(data) ||
          !data.length ||
          data.some((x) => typeof x !== "string")
        )
          throw new Error("Expected a JSON array of Lean propositions");
        report = await train(prover, model, data, settings);
      } else {
        const specialist = await adapt(prover, model, input, settings);
        report = specialist;
        checkpoint = specialist.network;
      }
      await writeFile(v.out!, checkpoint.save(true), { flag: "wx" });
      const solved = report.attempts.filter((a) => a.proof);
      const summary = {
        attempts: report.attempts.length,
        verified: solved.length,
        updates: report.losses.length,
        transitions: report.replay.size,
        checkpoint: v.out,
      };
      const target =
        cmd === "adapt" ? solved.find((a) => a.statement === input) : undefined;
      console.log(
        v.json
          ? JSON.stringify({
              ...summary,
              results: report.attempts,
              losses: report.losses,
            })
          : `${summary.verified}/${summary.attempts} verified, ${summary.updates} update${summary.updates === 1 ? "" : "s"}. Saved ${v.out}` +
              (target
                ? "\n" + theoremSource(target.goal, target.proof!, opts)
                : ""),
      );
      if (cmd === "adapt" && !target) process.exitCode = 1;
      return;
    }
    const result = await prover.prove(input, {
      ...search,
      simulations,
      disprove: cmd === "disprove",
      policy: v.grammar ? grammarPolicy() : (network ?? pretrained()),
    });
    const source = result.proof
      ? theoremSource(result.goal, result.proof, opts)
      : null;
    if (source && v.out) await writeFile(v.out, source, { flag: "wx" });
    console.log(
      v.json
        ? JSON.stringify(result)
        : (source ??
            `${result.status} after ${result.stats.simulations} simulations. ${result.verification?.diagnostic ?? ""}`),
    );
    if (!source) process.exitCode = 1;
  } finally {
    await prover.close();
  }
}
main().catch((error) => {
  if (error instanceof Error && "code" in error && error.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
    error.message = error.message.split(". To specify a positional argument")[0] + "\nRun alphaproof-ts --help for usage.";
  }
  console.error(error.message);
  process.exitCode = 2;
});
