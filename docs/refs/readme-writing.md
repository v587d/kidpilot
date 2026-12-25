# README writing rules

Use these rules for the root README and package README files.

## Language

- Keep `README.md` in English by default.
- Add `README.zh-CN.md` when a Chinese version materially helps Chinese-speaking
  users. Link both language versions near the top.
- Keep product names, package names, commands, environment variables, API paths,
  tool names, and code identifiers unchanged.
- Use Chinese only for UI labels or domain terms that lose meaning in a direct
  English translation. Explain the term briefly on first use when needed.

## Content

- Start with one sentence that identifies the project or package and its main
  use.
- Put the fastest working path near the top. Include prerequisites, install or
  run commands, and the first verification step.
- Describe the main user-visible capabilities in a short list.
- Keep configuration to the fields and variables users commonly need. Link to
  detailed configuration docs instead of listing every default or internal
  option.
- State important scope limits, external services, data handling, and license
  constraints where users make the relevant decision.
- End with links to package-specific docs, related packages, development
  commands, and license information.

## Structure

- The root README is the project entry point. It explains what the repository
  provides and directs readers to package documentation.
- A package README explains how to use that package independently. It may
  document package-specific tools, routes, configuration, and development
  commands.
- Keep implementation history, design rationale, exhaustive API references, and
  audit notes in `docs/`, source JSDoc, or generated API documentation.
- Give each fact one home. Link to the canonical section instead of repeating
  the same explanation across README files.

## Style

- Prefer short sections, tables, and bullets over long narrative paragraphs.
- Use concrete verbs and current tense.
- Remove details that do not help a user install, use, configure, debug, or
  contribute to the package.
- Avoid promotional claims, unexplained abbreviations, sensitive or ambiguous
  curriculum labels, and wording that suggests broader data coverage than the
  package provides.
- Keep examples runnable and use placeholders for credentials or machine paths.
- Check every relative link and command after editing.
