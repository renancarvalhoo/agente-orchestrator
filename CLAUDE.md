# CLAUDE.md — Agente Orchestrator

## Project Overview

Agente Orchestrator is a hierarchical AI agent orchestration system built for Claude Code. It simulates a real software development team with a CTO at the top, managers in the middle, and specialists at the bottom. Each agent is a separate Claude instance with its own role, system prompt, and tool access.

## Tech Stack

- **Language**: TypeScript (ESM modules)
- **Runtime**: Node.js >= 20
- **Agent SDK**: `@anthropic-ai/claude-agent-sdk` for spawning Claude agents
- **CLI**: Commander.js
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
├── ui/
│   ├── tree-view.ts               # Terminal tree rendering with chalk
│   └── dashboard.ts               # Live dashboard with auto-refresh
└── integration/
    ├── claude-code-plugin.ts      # Generates .claude/agents/ markdown files
    └── sdk-bridge.ts              # Programmatic API for use with Claude Agent SDK
```

## Commands

```bash
npm run dev          # Run with tsx (development)
npm run build        # Build with tsup
npm run typecheck    # TypeScript type checking
npm run test         # Run tests with Vitest
npm run lint         # Lint with ESLint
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

## Key Conventions

- All imports use `.js` extensions (ESM requirement)
- Types are in `src/types.ts` — imported with `type` keyword when possible
- Event bus is a singleton (`eventBus`) — import from `orchestrator/event-bus.ts`
- Agent configs are created via `createAgentConfig()` factory in `config/roles.ts`
- The orchestration flow is: CTO plans → TaskManager loads plan → Engine executes DAG → CTO synthesizes

## Configuration

Default config in `agente.config.yaml`. Team presets defined in `src/index.ts`.

## Integration Points

1. **CLI** (`agente run "objective"`) — standalone execution
2. **Claude Code Plugin** (`agente install`) — generates `.claude/agents/` files
3. **SDK Bridge** (`import { createTeamAgents }`) — programmatic use with Claude Agent SDK
4. **CLI Flag** (`claude --agents "$(agente agents-json)"`) — pass agents to Claude CLI
