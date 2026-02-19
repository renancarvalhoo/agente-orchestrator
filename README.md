# Agente Orchestrator

A hierarchical AI agent orchestrator for Claude Code that simulates a real development team with a web-based dashboard.

```
CTO Agent (opus)
├── Tech Lead (sonnet)
│   ├── Developer (sonnet)
│   ├── Architect (opus)
│   └── Code Reviewer (sonnet)
├── QA Lead (sonnet)
│   ├── Tester (sonnet)
│   └── UAT Specialist (sonnet)
└── Research Lead (sonnet)
    └── Researcher (sonnet)
```

## How it works

Agente Orchestrator receives a high-level objective and processes it through a realistic team hierarchy:

1. **CTO** analyzes the objective and creates an execution plan with tasks, assignments, and dependencies
2. **Managers** (Tech Lead, QA Lead, Research Lead) receive their tasks and coordinate their specialists
3. **Specialists** (Developer, Architect, Tester, etc.) execute atomic tasks in parallel
4. Results flow back up — the CTO synthesizes everything into a final deliverable
5. **Web Dashboard** shows all of this in real-time in your browser

Each agent runs as an independent Claude instance via the Claude Agent SDK, with its own system prompt, tool access, and context window.

## Quick Start

```bash
npm install
npm run build

# Start the web dashboard
npx agente serve "Build a REST API with authentication" --open

# Open http://localhost:3000 in your browser
```

## Web Dashboard

The dashboard provides a real-time view of the orchestration:

- **Agent Hierarchy** — Interactive tree showing all agents, their status, model, and current task. Click any agent to see its full output.
- **Agent Detail** — When you click an agent, see its terminal output, token usage, tool calls, files modified, and current task.
- **Task Panel** — Progress bar and list of all tasks with status, priority, and assignee.
- **Event Log** — Live stream of all orchestration events.
- **Real-time Updates** — WebSocket connection pushes updates as they happen.

### Running the Dashboard

```bash
# Start server (dashboard at http://localhost:3000)
npx agente serve

# Start with an objective
npx agente serve "Refactor the payment module"

# Custom port + auto-open browser
npx agente serve --port 8080 --open

# Use a specific team preset
npx agente serve --team research "Evaluate database options"
```

## Terminal Mode

For headless / CI environments:

```bash
npx agente run "Build a REST API with user authentication"
npx agente run --team research "Evaluate database options"
```

## Claude Code Integration

### As a Claude Code Plugin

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
| `full` | All roles (CTO + 3 managers + 6 specialists) | Complex projects |
| `research` | Researcher, Architect | Technical investigation |
| `implementation` | Developer, Architect, Code Reviewer | Building features |
| `review` | Tester, UAT, Code Reviewer | Quality assurance |

## API Endpoints

When running `agente serve`, the following REST endpoints are available:

| Endpoint | Description |
|----------|-------------|
| `GET /api/health` | Health check |
| `GET /api/status` | Current orchestration status, phase, task summary |
| `GET /api/agents` | List all agents with status |
| `GET /api/agents/detail?id=X` | Full detail for a specific agent (output, stats) |
| `GET /api/tasks` | List all tasks with status |
| `GET /api/events` | Recent event log |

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
├── server/
│   ├── index.ts                   # HTTP + WebSocket server
│   └── api.ts                     # REST API endpoints
├── web/
│   ├── index.html                 # Dashboard HTML
│   ├── app.css                    # Dark terminal theme
│   └── app.js                     # Client JS with WebSocket
├── ui/
│   ├── tree-view.ts               # Terminal tree visualization
│   └── dashboard.ts               # Terminal dashboard (for CLI mode)
└── integration/
    ├── claude-code-plugin.ts      # .claude/agents/ file generation
    └── sdk-bridge.ts              # Programmatic SDK interface
```

## Requirements

- Node.js >= 20
- Claude CLI installed and authenticated
- Or: `@anthropic-ai/claude-agent-sdk` package

## License

MIT
