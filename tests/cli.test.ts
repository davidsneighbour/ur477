import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

for (const outcome of ["missing", "failure", "success"] as const) {
  test("handles " + outcome + " FFmpeg without losing existing output", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "ur477-test-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const bin = join(directory, "bin");
    const output = join(directory, "output");
    mkdirSync(bin);
    mkdirSync(output);
    const target = join(output, "test.mp4");
    writeFileSync(target, "original video");
    const config = join(directory, "clips.json");
    writeFileSync(config, JSON.stringify({
      defaults: { width: 64, height: 64, fps: 10, duration: 1 },
      clips: [{ name: "test", from: "#ff0000", to: "#0000ff" }],
    }));
    if (outcome !== "missing") {
      const executable = join(bin, "ffmpeg");
      writeFileSync(executable, `#!${process.execPath}\n` +
        'const fs = require("node:fs");\n' +
        'fs.writeFileSync(process.argv.at(-1), "new video");\n' +
        `process.exit(${outcome === "success" ? 0 : 1});\n`);
      chmodSync(executable, 0o755);
    }
    const result = spawnSync(process.execPath, [cli, "--config", config, "--output", output], {
      env: { ...process.env, PATH: bin },
      encoding: "utf8",
    });
    assert.equal(result.status, outcome === "success" ? 0 : 1, result.stderr);
    assert.equal(readFileSync(target, "utf8"), outcome === "success" ? "new video" : "original video");
    assert.deepEqual(readdirSync(output), ["test.mp4"]);
    if (outcome !== "success") assert.match(result.stderr, /FFmpeg failed/);
  });
}
