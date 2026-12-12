# Changelog

## 1.1.6

- Preserve rejected task input during capacity retries and report decisions that need host input.
- Fail invalid adversarial review results and distinguish `inconclusive` from approval and defects.
- Support background review during an agreed parallel cross-review. Standalone commands still wait by default.
- Tailor fresh GPT-6.3 Astra tasks to verify outcomes and report only relevant details. Resumed tasks still send just the follow-up.
- Accept `--effort persistent` for tasks and adversarial reviews on supported models. Existing model and effort defaults are unchanged.

## 1.1.5

- Tailor fresh task prompts to GPT-6 / GPT-6.1 and GPT-6.2 while preserving the user's model and reasoning-effort selections.

## 1.0.0

- Initial version of the Codex plugin for Claude Code
