// Optional, user-local toolchain for Linux x64. Existing Lean installations also work.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream } from "node:fs";
import { access, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

if (process.platform !== "linux" || process.arch !== "x64")
  throw new Error(
    "Install Lean 4 with elan or set LEAN_BIN to a Lean 4 executable.",
  );
const name = "lean-4.37.1-linux";
const root = join(homedir(), ".cache", "alphaproof");
const bin = join(root, name, "bin", "lean");
await mkdir(root, { recursive: true });
if (
  !(await access(bin).then(
    () => true,
    () => false,
  ))
) {
  const dir = await mkdtemp(join(root, "install-"));
  try {
    const file = join(dir, name + ".tar.zst");
    execFileSync(
      "curl",
      [
        "--fail",
        "-L",
        "--retry",
        "2",
        "-o",
        file,
        "https://github.com/leanprover/lean4/releases/download/v4.37.1/" +
          name +
          ".tar.zst",
      ],
      { stdio: "inherit" },
    );
    const hash = createHash("sha256");
    for await (const bytes of createReadStream(file)) hash.update(bytes);
    if (
      hash.digest("hex") !==
      "dd354d8f12414de3ca9c53290c70c38f4272bd6d6c9b659da24fd3438873bea1"
    )
      throw new Error("Lean download checksum mismatch");
    execFileSync("tar", ["--zstd", "-xf", file, "-C", dir]);
    await rename(join(dir, name), join(root, name));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
execFileSync(bin, ["--version"], { stdio: "inherit" });
