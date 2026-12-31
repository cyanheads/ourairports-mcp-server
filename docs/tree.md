# ourairports-mcp-server - Directory Structure

Generated on: 2026-12-31 10:26:47

```text
ourairports-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-export/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-provider/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   ├── tool-defs-analysis/
│   │   └── SKILL.md
│   └── README.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build-data-files.ts
│   ├── build-data.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── ourairports-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── mcp-server/
│   │   ├── resources/
│   │   │   └── definitions/
│   │   │       ├── airport.resource.ts
│   │   │       └── index.ts
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── _schemas.ts
│   │       │   ├── airport-frequency.ts
│   │       │   ├── field-elevation.ts
│   │       │   ├── find-airports.tool.ts
│   │       │   ├── find-navaids.tool.ts
│   │       │   ├── get-airport.tool.ts
│   │       │   ├── index.ts
│   │       │   ├── list-countries.tool.ts
│   │       │   ├── place-filter.ts
│   │       │   ├── search-airports.tool.ts
│   │       │   ├── search-origin.ts
│   │       │   ├── search-runways.tool.ts
│   │       │   └── type-filter.ts
│   │       └── page-limit.ts
│   ├── services/
│   │   └── airport-data/
│   │       ├── airport-data-service.ts
│   │       ├── airport-facets.ts
│   │       ├── airport-rank.ts
│   │       ├── airport-search-text.ts
│   │       ├── airport-search.ts
│   │       ├── airport-words.ts
│   │       ├── csv.ts
│   │       ├── data-dir.ts
│   │       ├── decompose.ts
│   │       ├── facet-codes.ts
│   │       ├── geo.ts
│   │       ├── likely-frequency.ts
│   │       ├── navaid-type-words.ts
│   │       ├── place-suffixes.ts
│   │       ├── ranked-page.ts
│   │       ├── runway-surface.ts
│   │       ├── snapshot.ts
│   │       └── types.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   └── server-config.test.ts
│   ├── fixtures/
│   │   ├── data/
│   │   │   ├── airport-edits.csv
│   │   │   ├── airport-frequencies.csv
│   │   │   ├── airports.csv
│   │   │   ├── countries.csv
│   │   │   ├── navaids.csv
│   │   │   ├── regions.csv
│   │   │   ├── runways.csv
│   │   │   └── snapshot.json
│   │   └── load.ts
│   ├── fuzz/
│   │   ├── airport-facets.fuzz.test.ts
│   │   └── find-navaids-tool.fuzz.test.ts
│   ├── integration/
│   │   ├── airport-facets-contract.int.test.ts
│   │   ├── airport-frequencies-contract.int.test.ts
│   │   ├── airport-origins-contract.int.test.ts
│   │   ├── catalogue.int.test.ts
│   │   └── find-navaids-contract.int.test.ts
│   ├── prompts/
│   ├── resources/
│   │   └── airport.resource.test.ts
│   ├── services/
│   │   ├── airport-data-service.test.ts
│   │   ├── airport-search.test.ts
│   │   ├── bounded-search.test.ts
│   │   ├── build-data.test.ts
│   │   ├── csv-contract.test.ts
│   │   ├── data-dir.test.ts
│   │   ├── facet-codes.test.ts
│   │   ├── likely-frequency.test.ts
│   │   ├── navaid-type-words.test.ts
│   │   ├── query-cost.test.ts
│   │   ├── runway-measurements.test.ts
│   │   ├── runway-surface.test.ts
│   │   └── snapshot.test.ts
│   ├── smoke/
│   │   └── definitions.smoke.test.ts
│   └── tools/
│       ├── data-as-of.test.ts
│       ├── find-airports.tool.test.ts
│       ├── find-navaids.tool.test.ts
│       ├── get-airport.tool.test.ts
│       ├── list-countries.tool.test.ts
│       ├── markdown-escape.test.ts
│       ├── navaid-runway-paging.test.ts
│       ├── page-limit.test.ts
│       ├── search-airports.tool.test.ts
│       └── search-runways.tool.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
