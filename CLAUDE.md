# CLAUDE.md — Agente Orchestrator

## Project Overview

Agente Orchestrator is a hierarchical AI agent orchestration system built for Claude Code. It simulates a real software development team with a CTO at the top, managers in the middle, and specialists at the bottom. Each agent is a separate Claude instance with its own role, system prompt, and tool access.

The system provides a **web-based dashboard** (browser UI) for real-time monitoring and management of the agent hierarchy, plus a terminal mode for headless operation.

## Tech Stack

- **Language**: TypeScript (ESM modules)
- **Runtime**: Node.js >= 20
- **Agent SDK**: `@anthropic-ai/claude-agent-sdk` for spawning Claude agents
- **CLI**: Commander.js
- **Server**: Native Node.js HTTP + WebSocket (`ws`)
- **Frontend**: Vanilla HTML/CSS/JS (dark terminal theme)
- **Build**: tsup (bundler), tsx (dev runner)
- **Test**: Vitest
- **Lint**: ESLint

## Project Structure

```
src/
├── index.ts                       # CLI entry point (commander.js)
├── types.ts                       # All type definitions (AgentConfig, Task, etc.)
├── config/
│   └── roles.ts                   # Agent role templates, hierarchy, and prompts
├── orchestrator/
│   ├── engine.ts                  # Core orchestration engine (plan → execute → synthesize)
│   ├── task-manager.ts            # Task CRUD, dependency DAG, status tracking
│   ├── agent-runner.ts            # Spawns agents via SDK or CLI subprocess
│   └── event-bus.ts               # EventEmitter3-based typed event system
├── server/
│   ├── index.ts                   # HTTP + WebSocket server for web dashboard
│   └── api.ts                     # REST API endpoints (/api/status, /api/agents, etc.)
├── web/
│   ├── index.html                 # Dashboard HTML
│   ├── app.css                    # Dark terminal-inspired theme
│   └── app.js                     # Client-side JS with WebSocket connection
├── ui/
│   ├── tree-view.ts               # Terminal tree rendering with chalk (for CLI mode)
│   └── dashboard.ts               # Live terminal dashboard with auto-refresh
└── integration/
    ├── claude-code-plugin.ts      # Generates .claude/agents/ markdown files
    └── sdk-bridge.ts              # Programmatic API for use with Claude Agent SDK
```

## Commands

```bash
npm run dev          # Run with tsx (development)
npm run build        # Build with tsup + copy web assets
npm run typecheck    # TypeScript type checking
npm run test         # Run tests with Vitest
npm run lint         # Lint with ESLint
```

## CLI Commands

```bash
agente serve                       # Start web dashboard server (http://localhost:3000)
agente serve "Build a REST API"    # Start server + run objective immediately
agente serve --port 8080 --open    # Custom port + auto-open browser
agente run "objective"             # Terminal-only mode (no web server)
agente install                     # Install agents into .claude/agents/
agente teams                       # List available team presets
agente agents-json                 # Output agents JSON for --agents flag
```

## Agent Hierarchy

```
CTO (opus) — decomposes, delegates, never executes
├── Tech Lead (sonnet) — manages implementation team
│   ├── Developer (sonnet) — writes code
│   ├── Architect (opus) — designs systems
│   └── Code Reviewer (sonnet) — reviews code
├── QA Lead (sonnet) — manages quality team
│   ├── Tester (sonnet) — writes/runs tests
│   └── UAT (sonnet) — validates requirements
└── Research Lead (sonnet) — manages research
    └── Researcher (sonnet) — investigates options
```

## Architecture Patterns

- **Hub-and-spoke**: Each manager communicates only with its parent (CTO) and children (specialists). No cross-team communication.
- **Task dependency DAG**: Tasks have `blockedBy` relationships. The engine executes ready tasks in parallel and waits for blocked ones.
- **Artifact-based results**: Agents return text results that flow up the hierarchy. Dependency results are injected into child task descriptions.
- **Dual execution mode**: Tries Claude Agent SDK first, falls back to `claude -p` CLI subprocess.
- **Real-time web dashboard**: HTTP server + WebSocket push full state updates to connected browsers.

## Key Conventions

- All imports use `.js` extensions (ESM requirement)
- Types are in `src/types.ts` — imported with `type` keyword when possible
- Event bus is a singleton (`eventBus`) — import from `orchestrator/event-bus.ts`
- Agent configs are created via `createAgentConfig()` factory in `config/roles.ts`
- The orchestration flow is: CTO plans → TaskManager loads plan → Engine executes DAG → CTO synthesizes
- Web files are in `src/web/` and copied to `dist/web/` during build

## Server Architecture

- **HTTP server** serves the web UI and REST API
- **WebSocket** pushes real-time state updates to all connected browsers
- **REST API** endpoints: `/api/status`, `/api/agents`, `/api/agents/detail?id=X`, `/api/tasks`, `/api/events`, `/api/health`
- **State broadcasting** is throttled to 2 updates/second to avoid flooding

## Configuration

Default config in `agente.config.yaml`. Team presets defined in `src/index.ts`.

## Integration Points

1. **Web Dashboard** (`agente serve`) — browser-based monitoring and management
2. **CLI** (`agente run "objective"`) — terminal-only execution
3. **Claude Code Plugin** (`agente install`) — generates `.claude/agents/` files
4. **SDK Bridge** (`import { createTeamAgents }`) — programmatic use with Claude Agent SDK
5. **CLI Flag** (`claude --agents "$(agente agents-json)"`) — pass agents to Claude CLI
