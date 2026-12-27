import { readFile, writeFile, mkdir } from "node:fs/promises";
import { LeanProver, pretrained, grammarPolicy } from "alphaproof-typescript";

const data = async (name) =>
  JSON.parse(
    await readFile(
      new URL("../examples/" + name + ".json", import.meta.url),
      "utf8",
    ),
  );
const train = new Set(await data("problems"));
const policyName = process.argv.includes("--grammar") ? "grammar" : "neural";
const policy = policyName === "grammar" ? grammarPolicy() : pretrained();
const prover = await LeanProver.open();
const simulations = 48;
const results = [];
try {
  for (const name of ["held-out", "minif2f"]) {
    let solved = 0;
    const cases = await data(name);
    for (const { id, statement, disprove = false } of cases) {
      if (train.has(statement))
        throw new Error("Overlapping training problem " + id);
      const { status, proof, stats, verification } = await prover.prove(
        statement,
        { policy, simulations, disprove },
      );
      if (proof) solved++;
      console.log(
        id,
        status,
        stats.simulations,
        stats.attempted,
        proof?.replaceAll("\n", "; ") ?? verification?.diagnostic ?? "",
      );
      results.push({
        dataset: name,
        id,
        statement,
        disprove,
        status,
        stats,
        proof,
        axioms: verification?.axioms,
      });
    }
    console.log(name, solved + "/" + cases.length);
  }
} finally {
  await prover.close();
}
await mkdir("artifacts", { recursive: true });
await writeFile(
  "artifacts/" + policyName + ".json",
  JSON.stringify({ policy: policyName, simulations, results }, null, 2) + "\n",
);
