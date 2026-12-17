import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

for (const outcome of ["missing", "probe-failure", "no-encoder", "failure", "signal", "success"] as const) {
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
        'if (process.argv.includes("-encoders")) {\n' +
        (outcome === "probe-failure"
          ? 'console.error("encoder query failed"); process.exit(2);\n'
          : `console.log(${JSON.stringify(outcome === "no-encoder" ? " V..... mpeg4 MPEG-4" : " V....D libx264 H.264 encoder")}); process.exit(0);\n`) +
        '}\n' +
        'fs.writeFileSync(process.argv.at(-1), "new video");\n' +
        (outcome === "signal" ? 'process.kill(process.pid, "SIGTERM");\n' : '') +
        (outcome === "failure" ? 'console.error("encoding failed: sample diagnostic");\n' : '') +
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
    if (outcome === "missing") {
      assert.match(result.stderr, /FFmpeg was not found on PATH/);
      assert.match(result.stderr, /sudo apt install ffmpeg/);
      assert.doesNotMatch(result.stderr, /exit null/);
    }
    if (outcome === "probe-failure") {
      assert.match(result.stderr, /checking available encoders \(exit 2\)/);
      assert.match(result.stderr, /encoder query failed/);
    }
    if (outcome === "no-encoder") assert.match(result.stderr, /libx264 H\.264 encoder is missing/);
    if (["missing", "probe-failure", "no-encoder"].includes(outcome)) assert.doesNotMatch(result.stdout, /Rendering/);
    if (outcome === "failure" || outcome === "signal") {
      assert.match(result.stderr, /rendering "test"/);
      assert.ok(result.stderr.includes(target));
      assert.match(result.stderr, outcome === "signal" ? /signal SIGTERM/ : /exit 1/);
    }
    if (outcome === "failure") assert.match(result.stderr, /encoding failed: sample diagnostic/);
  });
}

test("help works without FFmpeg", () => {
  const result = spawnSync(process.execPath, [cli, "--help"], {
    env: { ...process.env, PATH: "" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Usage:/);
});
