import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { goalFor, theoremSource } from "alphaproof-typescript";

const read = (name) => readFile(new URL("../" + name, import.meta.url));
const load = async (name) => JSON.parse((await read(name)).toString());
const checkpoint = createHash("sha256")
  .update(await read("examples/prover.safetensors"))
  .digest("hex");
const neural = await load("artifacts/neural.json"),
  grammar = await load("artifacts/grammar.json");
assert.equal(neural.simulations, grammar.simulations);
const proofs = [];
const results = [];
const stats = (row) => ({
  status: row.status,
  simulations: row.stats.simulations,
  tactics: row.stats.attempted,
});
for (const [index, row] of neural.results.entries()) {
  const other = grammar.results[index];
  for (const key of ["statement", "disprove", "id", "dataset"])
    assert.equal(other[key], row[key]);
  results.push({
    dataset: row.dataset,
    id: row.id,
    neural: stats(row),
    grammar: stats(other),
  });
  if (!row.proof) continue;
  assert.equal(row.status, row.disprove ? "disproved" : "proved");
  const name = "checked_" + row.id.replaceAll("-", "_");
  const source = theoremSource(
    goalFor(row.statement, row.disprove),
    row.proof,
  ).replaceAll("alphaProofResult", name);
  proofs.push(
    proofs.length ? source.slice(source.indexOf("theorem ")) : source,
  );
}
const outputs = {
  "Proofs.lean": proofs.join("\n"),
  "results.json":
    JSON.stringify(
      { checkpoint, simulations: neural.simulations, results },
      null,
      2,
    ) + "\n",
};
for (const [name, data] of Object.entries(outputs)) {
  if (process.argv.includes("--record"))
    await writeFile(new URL(name, import.meta.url), data);
  else assert.equal((await read("reference/" + name)).toString(), data);
}
for (const dataset of new Set(results.map((r) => r.dataset))) {
  const rows = results.filter((r) => r.dataset === dataset);
  for (const policy of ["neural", "grammar"]) {
    const solved = rows.filter((r) =>
      ["proved", "disproved"].includes(r[policy].status),
    ).length;
    const sum = (key) => rows.reduce((n, r) => n + r[policy][key], 0);
    console.log(
      dataset,
      policy,
      solved + "/" + rows.length,
      sum("simulations"),
      "simulations",
      sum("tactics"),
      "tactics",
    );
  }
}
