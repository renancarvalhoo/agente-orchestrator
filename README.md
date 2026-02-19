# Agente Orchestrator

A hierarchical AI agent orchestrator for Claude Code that simulates a real development team.

```
CTO Agent
├── Tech Lead
│   ├── Developer
│   ├── Architect
│   └── Code Reviewer
├── QA Lead
│   ├── Tester
│   └── UAT Specialist
└── Research Lead
    └── Researcher
```

## How it works

Agente Orchestrator receives a high-level objective and processes it through a realistic team hierarchy:

1. **CTO** analyzes the objective and creates an execution plan with tasks, assignments, and dependencies
2. **Managers** (Tech Lead, QA Lead, Research Lead) receive their tasks and coordinate their specialists
3. **Specialists** (Developer, Architect, Tester, etc.) execute atomic tasks in parallel
4. Results flow back up — the CTO synthesizes everything into a final deliverable

Each agent runs as an independent Claude instance via the Claude Agent SDK, with its own system prompt, tool access, and context window.

## Installation

```bash
npm install
npm run build
```

## Usage

### As a CLI tool

```bash
# Run the full team on an objective
npx agente run "Build a REST API with user authentication"

# Use a specific team preset
npx agente run --team research "Evaluate database options for our project"

# Generate a plan without executing
npx agente plan "Refactor the payment module"

# List available teams
npx agente teams
```

### As a Claude Code plugin

Install the agents directly into your project's `.claude/agents/` directory:

```bash
npx agente install
```

Claude Code will automatically discover the agents and use them via the Task tool.

### With the Claude Agent SDK

```typescript
import { query } from '@anthropic-ai/claude-agent-sdk';
import { createTeamAgents } from 'agente-orchestrator';

const agents = createTeamAgents();

for await (const msg of query({
  prompt: 'Build a REST API with authentication',
  options: {
    agents,
    allowedTools: ['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep', 'Task'],
  },
})) {
  console.log(msg);
}
```

### Via Claude CLI --agents flag

```bash
claude --agents "$(npx agente agents-json)"
```

## Team Presets

| Preset | Agents | Use case |
|--------|--------|----------|
| `full` | All roles (CTO + 3 managers + 6 specialists) | Complex projects needing full team |
| `research` | Researcher, Architect | Technical investigation and evaluation |
| `implementation` | Developer, Architect, Code Reviewer | Building features |
| `review` | Tester, UAT, Code Reviewer | Quality assurance |

## Architecture

```
src/
├── index.ts                       # CLI entry point (commander.js)
├── types.ts                       # Core type definitions
├── config/
│   └── roles.ts                   # Agent role templates and hierarchy
├── orchestrator/
│   ├── engine.ts                  # Core orchestration engine
│   ├── task-manager.ts            # Task lifecycle and dependency tracking
│   ├── agent-runner.ts            # Agent spawning via Claude Agent SDK
│   └── event-bus.ts               # Inter-component event system
├── ui/
│   ├── tree-view.ts               # Terminal tree visualization
│   └── dashboard.ts               # Live dashboard with event log
└── integration/
    ├── claude-code-plugin.ts      # .claude/agents/ file generation
    └── sdk-bridge.ts              # Programmatic SDK interface
```

## Agent Roles

| Role | Tier | Model | Description |
|------|------|-------|-------------|
| CTO | Executive | Opus | Decomposes objectives, delegates, synthesizes results |
| Tech Lead | Manager | Sonnet | Manages developers, architects, code reviewers |
| QA Lead | Manager | Sonnet | Manages testers and UAT specialists |
| Research Lead | Manager | Sonnet | Manages researchers |
| Developer | Specialist | Sonnet | Writes code, implements features |
| Architect | Specialist | Opus | Designs architecture, evaluates approaches |
| Tester | Specialist | Sonnet | Writes/runs tests, finds edge cases |
| Researcher | Specialist | Sonnet | Investigates technologies, evaluates options |
| UAT | Specialist | Sonnet | Validates requirements, tests from user perspective |
| Code Reviewer | Specialist | Sonnet | Reviews code for quality and security |

## Requirements

- Node.js >= 20
- Claude CLI installed and authenticated
- Or: `@anthropic-ai/claude-agent-sdk` package

## License

MIT
