import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const version = "0.13.2";
const expected = "0547bd8c7db99af35a56113ca3b01c333780ea6fb982c53d86af73dcbd64568c";
const patch = fileURLToPath(new URL("./tiberius-cp850.patch", import.meta.url));
const vendor = fileURLToPath(new URL("../src-tauri/vendor/tiberius-ng", import.meta.url));
const stamp = join(vendor, "sqlstudio-patch-sha256");
const revision = createHash("sha256").update(expected).update(readFileSync(patch)).digest("hex");

if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== revision) {
  const work = mkdtempSync(join(tmpdir(), "sqlstudio-driver-"));
  try {
    const archivePath = join(work, "driver.crate");
    execFileSync("curl", [
      "--fail", "--silent", "--show-error", "--location", "--retry", "2",
      "--output", archivePath,
      `https://static.crates.io/crates/tiberius-ng/tiberius-ng-${version}.crate`,
    ]);
    const actual = createHash("sha256").update(readFileSync(archivePath)).digest("hex");
    if (actual !== expected) throw new Error("Unexpected tiberius-ng archive checksum");
    execFileSync("tar", ["-xf", archivePath, "-C", work]);
    const source = join(work, `tiberius-ng-${version}`);
    execFileSync("git", ["-c", "core.autocrlf=false", "apply", "-"], {
      cwd: source,
      input: readFileSync(patch, "utf8").replaceAll("\r\n", "\n"),
      stdio: ["pipe", "inherit", "inherit"],
    });
    cpSync(source, vendor, { recursive: true, force: true });
    writeFileSync(stamp, revision);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
