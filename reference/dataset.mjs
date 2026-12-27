import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const sha = "f0a20e14c1eeccd859d51bb4c2b3ee487889c303";
const url =
  "https://raw.githubusercontent.com/google-deepmind/miniF2F/" +
  sha +
  "/MiniF2F/Test.lean";
const response = await fetch(url);
if (!response.ok) throw new Error(response.statusText);
const source = await response.text();
assert.equal(
  createHash("sha256").update(source).digest("hex"),
  "8e135204947654a6f5234ee3da830ea7b72337f33dc29229fd8be6c69ac1c0b7",
);
const data = JSON.parse(
  await readFile(new URL("../examples/minif2f.json", import.meta.url), "utf8"),
);
const original = new Map();
for (const [, id, text] of source.matchAll(
  /^theorem\s+(\w+)\s*([\s\S]*?)\s*:= by/gm,
)) {
  const t = text
    .trim()
    .replace(/\s+/g, " ")
    .replaceAll("ℕ", "Nat")
    .replaceAll("ℤ", "Int");
  const end = t.lastIndexOf(") : ");
  const statement = t.startsWith(": ")
    ? t.slice(2)
    : "∀ " + t.slice(0, end + 1) + ", " + t.slice(end + 4);
  original.set(id, statement);
}
for (const { id, statement } of data)
  assert.equal(statement, original.get(id), id);
console.log("Matched", data.length, "adapted statements to", sha);
