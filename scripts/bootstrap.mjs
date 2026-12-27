import { readFile, writeFile } from "node:fs/promises";
import {
  grammarPolicy,
  LeanProver,
  ProofNetwork,
  seededRandom,
} from "alphaproof-typescript";
const problems = JSON.parse(
  await readFile(new URL("../examples/problems.json", import.meta.url), "utf8"),
);
const prover = await LeanProver.open();
const rows = [];
try {
  for (const s of problems) {
    const disprove = ["False", "9 = 4", "1 < 0"].includes(s);
    const a = await prover.prove(s, {
      policy: grammarPolicy(),
      simulations: 64,
      disprove,
    });
    console.log(
      a.status,
      s,
      a.stats.simulations,
      a.proof?.replaceAll("\n", "; ") ?? a.verification?.diagnostic,
    );
    if (!a.proof) throw new Error("Missing seed proof for " + s);
    rows.push(...a.transitions);
  }
} finally {
  await prover.close();
}
await writeFile(
  new URL("../examples/supervised.json", import.meta.url),
  JSON.stringify(rows, null, 2) + "\n",
);
const random = seededRandom(17);
const net = new ProofNetwork({ seed: 42, learningRate: 0.005 });
const score = () => net.evaluate(rows);
console.log(
  "examples",
  rows.length,
  "parameters",
  net.parameterCount,
  "initial",
  score(),
);
for (let i = 1; i <= 240; i++) {
  net.update(
    Array.from({ length: 12 }, () => rows[Math.floor(random() * rows.length)]),
  );
  if (i % 60 === 0) console.log(i, score());
}
await writeFile(
  new URL("../examples/prover.safetensors", import.meta.url),
  net.save(),
);
