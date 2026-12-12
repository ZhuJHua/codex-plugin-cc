import "./environment.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildEnv, installFakeCodex } from "./fake-codex-fixture.mjs";
import { initGitRepo, makeTempDir, run } from "./helpers.mjs";

const companion = fileURLToPath(new URL("../plugins/codex/scripts/codex-companion.mjs", import.meta.url));

test("resolved Astra guidance, opt-in persistent effort and catalog rejection", () => {
  const cwd = makeTempDir();
  const bin = makeTempDir();
  initGitRepo(cwd);
  installFakeCodex(bin, "astra-default");
  const env = buildEnv(bin);
  const task = (...args) => run(process.execPath, [companion, "task", "--json", ...args], { cwd, env });
  const state = () => JSON.parse(fs.readFileSync(path.join(bin, "fake-codex-state.json"), "utf8"));

  const rejected = task("--model", "known-model", "--effort", "persistent", "Inspect");
  assert.equal(rejected.status, 1);
  assert.match(JSON.parse(rejected.stdout).meta.error, /does not support effort persistent/);
  assert.equal(state().lastTurnStart, undefined);

  const initial = task("Inspect");
  assert.equal(initial.status, 0, initial.stderr);
  const first = state().lastTurnStart;
  assert.equal(first.model, null);
  assert.equal(first.effort, null);
  assert.match(first.prompt, /Check assumptions against evidence/);

  const followUp = task("--thread", first.threadId, "--model", "gpt-6.3-astra", "--effort", "persistent", "Check again");
  assert.equal(followUp.status, 0, followUp.stderr);
  const resumed = state().lastTurnStart;
  assert.equal(resumed.model, "gpt-6.3-astra");
  assert.equal(resumed.effort, "persistent");
  assert.equal(resumed.prompt, "Check again");
});
