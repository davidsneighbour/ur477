#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { renderFrames, validateConfig } from "./core.ts";

function usage(): string {
  return [
    "ur477 — generate uniform RGB transition videos",
    "",
    "Usage: node src/cli.ts --config <file> [--output <directory>]",
    "",
    "Options:",
    "  --config   JSON configuration file (default: examples/clips.json)",
    "  --output   Output directory (default: output)",
    "  --help     Show this help",
  ].join("\n");
}

function args(argv: string[]): { config: string; output: string; help: boolean } {
  let config = "examples/clips.json";
  let output = "output";
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const option = argv[i];
    if (option === "--help") { help = true; continue; }
    if (option === "--config" || option === "--output") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error("missing value for " + option);
      if (option === "--config") config = value;
      else output = value;
      continue;
    }
    throw new Error("unknown option: " + option + " (use --help)");
  }
  return { config, output, help };
}

function ffmpegFailure(context: string, result: SpawnSyncReturns<string>): Error {
  const code = (result.error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT") {
    return new Error('FFmpeg was not found on PATH. Install FFmpeg, or add its executable directory to PATH.\nOn Ubuntu/Debian, run: sudo apt install ffmpeg\nThen retry: npm run generate', { cause: result.error });
  }
  if (code === "EACCES") {
    return new Error("FFmpeg cannot be executed. Check the executable permissions of ffmpeg on PATH.", { cause: result.error });
  }
  const status = result.signal ? "signal " + result.signal : result.status === null ? "could not start or complete" : "exit " + result.status;
  const details = [result.error?.message, result.stderr?.trim()].filter(Boolean).join("\n");
  return new Error("FFmpeg failed while " + context + " (" + status + ").\n" + (details || "FFmpeg returned no diagnostic output."), { cause: result.error });
}

function checkFFmpeg(): void {
  const result = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], {
    encoding: "utf8",
    timeout: 10_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw ffmpegFailure("checking available encoders", result);
  if (!/^\s*V\S*\s+libx264\s/m.test(result.stdout)) {
    throw new Error("FFmpeg is available, but the required libx264 H.264 encoder is missing. Install an FFmpeg build with libx264 support.\nCheck available encoders with: ffmpeg -hide_banner -encoders");
  }
}

function main(): void {
  const options = args(process.argv.slice(2));
  if (options.help) { console.log(usage()); return; }
  let json: unknown;
  const configFile = resolve(options.config);
  try {
    json = JSON.parse(readFileSync(configFile, "utf8")) as unknown;
  } catch (error) {
    throw new Error("cannot read configuration " + configFile + ": " + String(error), { cause: error });
  }
  const settings = validateConfig(json);
  checkFFmpeg();
  const directory = resolve(options.output);
  mkdirSync(directory, { recursive: true });
  for (const clip of settings.clips) {
    const target = join(directory, clip.name + ".mp4");
    const frames = renderFrames(clip, settings.fps);
    const command = [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "rawvideo", "-pixel_format", "rgb24",
      "-video_size", "1x1", "-framerate", String(settings.fps),
      "-i", "pipe:0",
      "-vf", "scale=" + settings.width + ":" + settings.height + ":flags=neighbor,format=yuv420p",
      "-frames:v", String(frames.length / 3),
      "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
      "-movflags", "+faststart", target,
    ];
    console.log("Rendering " + clip.name + " (" + clip.duration + "s, " + settings.width + "x" + settings.height + ")");
    const temporaryDirectory = mkdtempSync(join(directory, ".ur477-"));
    const temporaryTarget = join(temporaryDirectory, clip.name + ".mp4");
    command[command.length - 1] = temporaryTarget;
    try {
      const result = spawnSync("ffmpeg", command, {
        input: frames,
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
      });
      if (result.error || result.status !== 0) {
        throw ffmpegFailure('rendering "' + clip.name + '" to ' + target, result);
      }
      renameSync(temporaryTarget, target);
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
    console.log("Created " + target);
  }
}

try {
  main();
} catch (error) {
  console.error("ur477:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
