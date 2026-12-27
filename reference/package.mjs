import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const cwd = await mkdtemp(join(tmpdir(), "proof-consumer-"));
const run = (program, args) =>
  execFileSync(program, args, { cwd, encoding: "utf8", timeout: 120000 });
try {
  execFileSync("npm", ["pack", "--silent", "--pack-destination", cwd], {
    cwd: root,
  });
  const tarball = (await readdir(cwd)).find((f) => f.endsWith(".tgz"));
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  run("npm", [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "./" + tarball,
  ]);
  await writeFile(
    join(cwd, "consumer.ts"),
    `
    import {pretrained, type Policy, type Attempt, prove} from "alphaproof-typescript";
    const policy: Policy = pretrained();
    const result: Promise<Attempt> = prove("True", {policy});
  `,
  );
  run(join(root, "node_modules/.bin/tsc"), [
    "--strict",
    "--noEmit",
    "--module",
    "NodeNext",
    "--target",
    "ES2022",
    "--typeRoots",
    join(root, "node_modules/@types"),
    "--types",
    "node",
    "consumer.ts",
  ]);
  const cli = join(cwd, "node_modules/.bin/alphaproof-ts");
  const result = JSON.parse(
    run(cli, [
      "prove",
      "∀ n : Nat, n + 1 > n",
      "--json",
      "--out",
      "result.lean",
    ]),
  );
  assert.equal(result.status, "proved");
  assert.equal(result.verification.valid, true);
  assert.match(
    await readFile(join(cwd, "result.lean"), "utf8"),
    /#print axioms/,
  );
  const report = JSON.parse(
    run(cli, ["verify", result.goal, result.proof, "--json"]),
  );
  assert.equal(report.valid, true);
  console.log(
    tarball,
    "installed. TypeScript, checkpoint, CLI search and replay passed.",
  );
} finally {
  await rm(cwd, { recursive: true, force: true });
}
