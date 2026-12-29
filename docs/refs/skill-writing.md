# SKILL.md writing rules

This is the canonical writing guide for skills bundled by KidPilot. Apply it to
every `apps/dsh-plugin/skills/*/SKILL.md` change.

## Sources

- [Agent Skills specification](https://agentskills.io/specification) — living
  specification, consulted 2026-12-26. It defines the file layout, frontmatter,
  naming constraints, resource directories, progressive disclosure, and
  validation guidance.
- [Anthropic skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
  — living guidance, consulted 2026-12-26. It covers concise instructions,
  descriptions, calibrated specificity, workflows, and evaluation.
- [Agent Skills best practices](https://github.com/agentskills/agentskills/blob/main/docs/skill-creation/best-practices.mdx)
  — living guidance, consulted 2026-12-26. It emphasizes reusable procedures,
  defaults, gotchas, templates, validation loops, and real-task refinement.

## Required structure

- Store each skill in its own directory with a `SKILL.md`; put reusable scripts
  in `scripts/`, on-demand material in `references/`, and static templates or
  inputs in `assets/`.
- Start with YAML frontmatter. `name` is required, must match the directory,
  use lowercase letters, numbers, and single hyphens, and stay within 64
  characters. `description` is required, non-empty, and at most 1,024
  characters.
- Write `description` in third person and include both the capability and the
  situations that should trigger it. Use concrete domain keywords. Keep
  implementation details in the body.
- Use only standard frontmatter fields (`name`, `description`, `license`,
  `compatibility`, `metadata`, and, where supported, `allowed-tools`). Put
  project-specific metadata under `metadata` instead of inventing top-level
  fields.

## Body rules

- Keep `SKILL.md` focused on the core procedure. Stay below 500 lines and
  approximately 5,000 tokens; split optional detail into directly linked,
  one-level-deep reference files.
- Add only information the agent is likely to get wrong without this skill:
  project conventions, non-obvious constraints, failure modes, tool contracts,
  and output requirements. Remove generic explanations the model already knows.
- Prefer reusable procedures over answers for one specific input. Examples are
  optional illustrations, not the rule itself: use placeholders or varied
  examples when an example improves clarity, and never let one grade, subject,
  number set, or scenario stand in for a multi-domain policy.
- Use consistent terminology and current-tense, imperative instructions. Explain
  the reason when judgment is required; use strict wording only for invariants,
  safety boundaries, schemas, and fragile sequences.
- When several approaches are valid, choose a default and give a short escape
  condition. Do not present a long menu of equivalent options.

## Workflow and verification

- Organize multi-step skills as: understand inputs and constraints, choose a
  plan or default, perform the work, validate the result, and deliver through
  the declared output path.
- State the exact output contract: allowed files, required fields, formats,
  size/range limits, and what must not be emitted. For KidPilot AI features,
  preserve the feature's existing tool names, run-directory rules, and
  `result.json` contract.
- Add a short checklist or an explicit validation loop when an omitted step can
  produce a wrong, unsafe, or unusable result. Fix validation failures before
  delivery.
- Keep deterministic or repetitive transformations in bundled scripts. Document
  dependencies, expected arguments, helpful errors, and side effects; never
  make an agent recreate a script that belongs in the skill.
- Link each reference from `SKILL.md` at the point where it is needed. Keep
  references focused and avoid chains where one reference points to another.

## KidPilot conventions

- Keep the skill's scope coherent and composable. Separate tutoring, variant
  generation, and document typesetting concerns rather than combining them.
- Treat curriculum, grade, term, subject, question format, and source fidelity
  as runtime inputs. Do not encode one concrete exercise as a universal rule.
  When the requested method or curriculum fact is uncertain, ask or query the
  project curriculum tool instead of inventing a convention.
- Preserve student safety and privacy: do not expose answers before the feature
  unlocks them, do not fabricate student work or praise, do not leak secrets or
  unintended personal data, and record uncertainty where the product contract
  requires it.
- Keep model-visible instructions and output schemas explicit. Use the
  project's canonical tool names and IDs; do not invent IDs, paths, or fields.
- Review changes against representative tasks across grades, subjects, input
  shapes, and failure states. A skill is ready when its description triggers on
  the intended requests, its procedure generalizes beyond the examples, and its
  output passes the declared checks.

## Review checklist

- [ ] Frontmatter is valid; `name` matches the directory; description says what
      the skill does and when to use it.
- [ ] The body contains a reusable procedure rather than a single solved case.
- [ ] Concrete examples are clearly illustrative and do not narrow a general
      rule.
- [ ] Instructions, tools, paths, schemas, and failure handling match the
      current KidPilot implementation.
- [ ] Optional details are split into directly linked resources; no unnecessary
      repetition or deep reference chain remains.
- [ ] Output validation and privacy/safety boundaries are explicit.
- [ ] Representative cross-context tasks have been reviewed after meaningful
      changes.
