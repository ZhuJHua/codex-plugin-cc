import "./environment.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildEnv, installFakeCodex } from "./fake-codex-fixture.mjs";
import { initGitRepo, makeTempDir, run } from "./helpers.mjs";
import { validateReviewResultShape } from "../plugins/codex/scripts/lib/review-output.mjs";

const runner = fileURLToPath(new URL("../plugins/codex/scripts/codex-companion.mjs", import.meta.url));

function fixture(behavior) {
  const cwd = makeTempDir(), bin = makeTempDir();
  initGitRepo(cwd);
  installFakeCodex(bin, behavior);
  const env = buildEnv(bin);
  const cli = (...args) => run(process.execPath, [runner, ...args, "--json"], { cwd, env });
  const state = () => JSON.parse(fs.readFileSync(path.join(bin, "fake-codex-state.json"), "utf8"));
  const task = (...args) => run(process.execPath, [runner, "task", "--json", "--model", "gpt-6.3-astra", ...args], { cwd, env });
  return { cwd, cli, state, task };
}

test("replay only the rejected input, preserving the fresh template or follow-up verbatim", async t => {
  for (const resumed of [false, true]) await t.test(resumed ? "follow-up" : "fresh", () => {
    const { task, state } = fixture(resumed ? "capacity-rpc-followup" : "capacity-rpc-once");
    const flags = resumed ? ["--thread", JSON.parse(task("First task").stdout).threadId] : [];
    const input = "Check only $& and {{TASK_REQUEST}}.";
    const result = task(...flags, "--effort", "high", input);
    assert.equal(result.status, 0, result.stderr);
    const [first, retry] = state().turnHistory.slice(-2);
    assert.equal(first.threadId, retry.threadId);
    assert.equal(first.prompt, retry.prompt);
    assert.equal(retry.effort, "high");
    if (resumed) assert.equal(retry.prompt, input);
    else {
      assert.ok(retry.prompt.endsWith(input));
      assert.match(retry.prompt, /Check assumptions against evidence/);
    }
  });
});

test("exhausted rejections never suggest continuing an empty thread", () => {
  const { task, state } = fixture("capacity-rpc-always");
  const result = task("Inspect");
  assert.equal(result.status, 1, result.stderr);
  const { meta } = JSON.parse(result.stdout);
  assert.equal(meta.recoveryCommand, null);
  assert.match(meta.error, /Resubmit the original request/);
  const attempts = state().turnHistory;
  assert.equal(attempts.length, 3);
  assert.ok(attempts.every(turn => turn.prompt === attempts[0].prompt));
});

test("turn activity before rejection leaves an uncertain outcome and suppresses replay", () => {
  const { task, state } = fixture("capacity-ambiguous");
  const result = task("Inspect");
  assert.equal(result.status, 1);
  assert.equal(state().turnHistory.length, 1);
});

test("an accepted task resumes with a continuation after a capacity failure", () => {
  const { task, state } = fixture("capacity-once");
  const result = task("--write", "Make a unique edit.");
  assert.equal(result.status, 0, result.stderr);
  const [first, retry] = state().turnHistory;
  assert.equal(first.threadId, retry.threadId);
  assert.match(retry.prompt, /Inspect already applied changes/);
  assert.doesNotMatch(retry.prompt, /unique edit/);
});

test("adversarial review distinguishes invalid output, evidence gaps and actual findings", async t => {
  for (const [behavior, outcome, status] of [
    ["invalid-json", "invalid-output", 1],
    ["invalid-verdict", "invalid-output", 1],
    ["inconclusive", "inconclusive", 0],
    ["review-ok", "needs-attention", 0],
    ["adversarial-clean", "approve", 0],
    ["terminal-error", "unavailable", 1]
  ]) await t.test(behavior, () => {
    const { cwd, cli } = fixture(behavior);
    fs.writeFileSync(path.join(cwd, "change.txt"), "review target");
    const launch = cli("adversarial-review", "--scope", "working-tree", "--background");
    assert.equal(launch.status, 0, launch.stderr);
    const result = cli("await", JSON.parse(launch.stdout).jobId);
    const output = JSON.parse(result.stdout);
    assert.equal(result.status, status, result.stderr);
    assert.equal(output.meta.jobStatus, status ? "failed" : "completed");
    assert.equal(output.reviewOutcome, outcome);
    if (status) {
      assert.equal(output.result, null);
      assert.match(output.meta.recoveryCommand, /adversarial-review/);
      if (outcome === "invalid-output") {
        assert.ok(output.parseError);
        assert.ok(output.rawOutput);
      }
    } else assert.equal(output.result.verdict, outcome);
  });
});

test("reject contradictory verdicts and malformed findings before reporting success", () => {
  const finding = { severity: "high", title: "Title", body: "Trigger", file: "a.js",
    line_start: 2, line_end: 3, confidence: 0.7, recommendation: "Fix" };
  const review = { verdict: "needs-attention", summary: "Bug", findings: [finding], next_steps: [] };
  assert.equal(validateReviewResultShape(review), null);
  for (const verdict of ["approve", "inconclusive", "other"]) {
    assert.ok(validateReviewResultShape({ ...review, verdict }));
  }
  for (const patch of [{ line_end: 1 }, { file: "" }, { severity: "fatal" }, { confidence: 1.1 }]) {
    assert.ok(validateReviewResultShape({ ...review, findings: [{ ...finding, ...patch }] }));
  }
});

test("parallel cross-review collects two distinct read-only jobs on a stable tree", () => {
  const { cli, cwd } = fixture("interruptible-slow-task");
  function git(...args) {
    const result = run("git", args, { cwd });
    assert.equal(result.status, 0, result.stderr);
  }
  const file = path.join(cwd, "source.txt");
  fs.writeFileSync(file, "base");
  git("add", ".");
  git("commit", "-m", "base");
  git("checkout", "-b", "feature");
  fs.writeFileSync(file, "branch");
  git("commit", "-am", "branch");
  fs.writeFileSync(file, "local");

  const launch = (...scope) => {
    const result = cli("adversarial-review", "--background", ...scope);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).jobId;
  };
  const branch = launch("--base", "main");
  const local = launch("--scope", "working-tree");
  assert.notEqual(branch, local);
  const collect = job => {
    const result = cli("await", job);
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.meta.jobId, job);
    assert.equal(output.meta.resolved.sandbox.type, "readOnly");
    return output;
  };
  const first = collect(branch), second = collect(local);
  assert.equal(first.target.mode, "branch");
  assert.equal(second.target.mode, "working-tree");
  assert.equal(fs.readFileSync(file, "utf8"), "local");
});
