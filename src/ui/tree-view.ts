/**
 * Rich terminal tree visualization for the agent hierarchy.
 *
 * Renders a live visual tree mimicking a real org-chart with:
 * - Colored agent cards with box-drawing borders
 * - Animated spinner for running agents
 * - Per-agent progress bars and token counters
 * - Elapsed time tracking
 * - Current task inline
 *
 * Example:
 *
 *  ╔══════════════════════════════════════════════════════════════════╗
 *  ║  AGENTE ORCHESTRATOR                       v0.1.0              ║
 *  ║  Objective: Build a REST API with authentication               ║
 *  ╚══════════════════════════════════════════════════════════════════╝
 *
 *  Phase 2/4: Executing tasks
 *
 *  ┌──────────────────────────────────────────────────────────────┐
 *  │  ◈ CTO Agent                  opus    ● RUNNING   12s       │
 *  │    Task: Create execution plan                               │
 *  └──────────────────────────────────────────────────────────────┘
 *       │
 *       ├──────────────────────────────────────────────────────────
 *       │  ┌────────────────────────────────────────────────────┐
 *       │  │  ◇ Tech Lead              sonnet  ● RUNNING   8s  │
 *       │  │    Task: Decompose implementation work             │
 *       │  └────────────────────────────────────────────────────┘
 *       │       │
 *       │       ├── ◆ Developer        sonnet  ⠋ RUNNING  5s   │
 *       │       │   └─ Implementing auth module                 │
 *       │       ├── ◆ Architect        opus    ✓ DONE     23s  │
 *       │       └── ◆ Code Reviewer    sonnet  ○ IDLE          │
 *       │
 *       ├── ◇ QA Lead                 sonnet  ◌ WAITING        │
 *       │   ├── ◆ Tester              sonnet  ○ IDLE           │
 *       │   └── ◆ UAT Specialist      sonnet  ○ IDLE           │
 *       │
 *       └── ◇ Research Lead           sonnet  ✓ DONE     15s  │
 *           └── ◆ Researcher          sonnet  ✓ DONE     14s  │
 */

import chalk from 'chalk';
import type { AgentState, AgentStatus, AgentTier, PhaseInfo } from '../types.js';
import type { AgentRunner } from '../orchestrator/agent-runner.js';

// Spinner frames for animated running indicator
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
let spinnerIndex = 0;

export function advanceSpinner(): void {
  spinnerIndex = (spinnerIndex + 1) % SPINNER_FRAMES.length;
}

const TIER_ICONS: Record<AgentTier, string> = {
  executive: '◈',
  manager: '◇',
  specialist: '◆',
};

const STATUS_DISPLAY: Record<AgentStatus, { icon: (frame: number) => string; color: (s: string) => string; label: string }> = {
  idle: { icon: () => '○', color: chalk.gray, label: 'IDLE' },
  running: { icon: (f) => SPINNER_FRAMES[f % SPINNER_FRAMES.length]!, color: chalk.cyanBright, label: 'RUNNING' },
  completed: { icon: () => '✓', color: chalk.greenBright, label: 'DONE' },
  failed: { icon: () => '✗', color: chalk.redBright, label: 'FAILED' },
  waiting: { icon: () => '◌', color: chalk.yellowBright, label: 'WAITING' },
};

const TIER_NAME_COLOR: Record<AgentTier, (s: string) => string> = {
  executive: chalk.bold.magentaBright,
  manager: chalk.bold.blueBright,
  specialist: chalk.bold.white,
};

const MODEL_COLOR: Record<string, (s: string) => string> = {
  opus: chalk.magenta,
  sonnet: chalk.blue,
  haiku: chalk.cyan,
};

// ─── Main render functions ───────────────────────────────────────────

export function renderHeader(objective: string, teamName: string): string {
  const w = 68;
  const lines: string[] = [];

  lines.push('');
  lines.push(chalk.bold.cyanBright(`  ╔${'═'.repeat(w)}╗`));
  lines.push(chalk.bold.cyanBright(`  ║`) + chalk.bold.white(pad('  AGENTE ORCHESTRATOR', w - 18)) + chalk.gray(pad('v0.1.0', 18)) + chalk.bold.cyanBright('║'));
  lines.push(chalk.bold.cyanBright(`  ║`) + chalk.white(pad(`  ${truncate(objective, w - 2)}`, w)) + chalk.bold.cyanBright('║'));
  lines.push(chalk.bold.cyanBright(`  ║`) + chalk.gray(pad(`  Team: ${teamName}`, w)) + chalk.bold.cyanBright('║'));
  lines.push(chalk.bold.cyanBright(`  ╚${'═'.repeat(w)}╝`));

  return lines.join('\n');
}

export function renderPhaseIndicator(phase: PhaseInfo | null): string {
  if (!phase) return '';
  const phases = Array.from({ length: phase.total }, (_, i) => {
    if (i < phase.number - 1) return chalk.greenBright('●');
    if (i === phase.number - 1) return chalk.cyanBright('●');
    return chalk.gray('○');
  }).join(' ');

  return `\n  ${phases}  ${chalk.bold.white(`Phase ${phase.number}/${phase.total}:`)} ${chalk.white(phase.name)}\n  ${chalk.gray(phase.description)}`;
}

export function renderAgentTree(
  agentRunner: AgentRunner,
  hierarchy: Map<string, string[]>,
): string {
  const agents = agentRunner.getAllAgents();
  if (agents.length === 0) return chalk.gray('\n  Waiting for agents to spawn...\n');

  const rootAgent = agents.find((a) => !a.config.parentId);
  if (!rootAgent) return chalk.gray('\n  No root agent found.\n');

  const lines: string[] = [];
  lines.push('');

  // Root agent gets a bordered card
  renderRootCard(rootAgent, lines);

  // Children
  const childIds = hierarchy.get(rootAgent.config.id) ?? [];
  const children = childIds
    .map((id) => agentRunner.getAgent(id))
    .filter((a): a is AgentState => a !== undefined);

  for (let i = 0; i < children.length; i++) {
    const isLast = i === children.length - 1;
    const child = children[i]!;

    lines.push(chalk.gray(`  ${isLast ? '  ' : '  '}    │`));
    renderManagerBranch(child, agentRunner, hierarchy, lines, isLast);
  }

  lines.push('');
  return lines.join('\n');
}

function renderRootCard(agent: AgentState, lines: string[]): void {
  const w = 62;
  const status = STATUS_DISPLAY[agent.status];
  const icon = status.icon(spinnerIndex);

  const namePart = `${TIER_ICONS.executive} ${agent.config.name}`;
  const modelPart = agent.config.model;
  const statusPart = `${icon} ${status.label}`;
  const timePart = agent.startedAt ? formatElapsed(agent.startedAt, agent.completedAt) : '';

  lines.push(chalk.gray(`  ┌${'─'.repeat(w)}┐`));
  lines.push(
    chalk.gray('  │ ') +
    TIER_NAME_COLOR.executive(padRight(namePart, 28)) +
    (MODEL_COLOR[agent.config.model] ?? chalk.white)(padRight(modelPart, 10)) +
    status.color(padRight(statusPart, 14)) +
    chalk.gray(padRight(timePart, w - 28 - 10 - 14 - 2)) +
    chalk.gray(' │'),
  );

  if (agent.currentTask && agent.status === 'running') {
    lines.push(
      chalk.gray('  │ ') +
      chalk.gray(`  Task: ${truncate(agent.currentTask.title, w - 10)}`) +
      chalk.gray(padRight('', Math.max(0, w - 10 - agent.currentTask.title.length))) +
      chalk.gray(' │'),
    );
  }

  // Token stats line
  if (agent.tokensUsed > 0 || agent.turnsUsed > 0) {
    const statsStr = `  Tokens: ${fmtNum(agent.tokensUsed)} | Turns: ${agent.turnsUsed} | Tools: ${agent.toolCalls}`;
    lines.push(
      chalk.gray('  │ ') +
      chalk.gray(padRight(statsStr, w - 2)) +
      chalk.gray(' │'),
    );
  }

  lines.push(chalk.gray(`  └${'─'.repeat(w)}┘`));
}

function renderManagerBranch(
  agent: AgentState,
  runner: AgentRunner,
  hierarchy: Map<string, string[]>,
  lines: string[],
  isLastManager: boolean,
): void {
  const connector = isLastManager ? '└──' : '├──';
  const childContinue = isLastManager ? '   ' : '│  ';
  const status = STATUS_DISPLAY[agent.status];
  const icon = status.icon(spinnerIndex);

  // Manager card (bordered)
  const w = 54;
  lines.push(chalk.gray(`       ${connector} ┌${'─'.repeat(w)}┐`));

  const namePart = `${TIER_ICONS.manager} ${agent.config.name}`;
  const modelPart = agent.config.model;
  const statusPart = `${icon} ${status.label}`;
  const timePart = agent.startedAt ? formatElapsed(agent.startedAt, agent.completedAt) : '';

  lines.push(
    chalk.gray(`       ${childContinue} │ `) +
    TIER_NAME_COLOR.manager(padRight(namePart, 24)) +
    (MODEL_COLOR[agent.config.model] ?? chalk.white)(padRight(modelPart, 10)) +
    status.color(padRight(statusPart, 12)) +
    chalk.gray(padRight(timePart, w - 24 - 10 - 12 - 2)) +
    chalk.gray(' │'),
  );

  if (agent.currentTask && agent.status === 'running') {
    lines.push(
      chalk.gray(`       ${childContinue} │ `) +
      chalk.gray(`  Task: ${truncate(agent.currentTask.title, w - 10)}`) +
      padSpaces(Math.max(0, w - 10 - agent.currentTask.title.length)) +
      chalk.gray(' │'),
    );
  }

  lines.push(chalk.gray(`       ${childContinue} └${'─'.repeat(w)}┘`));

  // Specialists under this manager
  const childIds = hierarchy.get(agent.config.id) ?? [];
  const children = childIds
    .map((id) => runner.getAgent(id))
    .filter((a): a is AgentState => a !== undefined);

  for (let i = 0; i < children.length; i++) {
    const isLast = i === children.length - 1;
    const child = children[i]!;
    const specConnector = isLast ? '└── ' : '├── ';
    const specContinue = isLast ? '    ' : '│   ';
    const specStatus = STATUS_DISPLAY[child.status];
    const specIcon = specStatus.icon(spinnerIndex);

    lines.push(chalk.gray(`       ${childContinue}      │`));

    // Specialist line
    const specNamePart = `${TIER_ICONS.specialist} ${child.config.label}`;
    const specModelPart = child.config.model;
    const specStatusPart = `${specIcon} ${specStatus.label}`;
    const specTimePart = child.startedAt ? formatElapsed(child.startedAt, child.completedAt) : '';

    lines.push(
      chalk.gray(`       ${childContinue}      ${specConnector}`) +
      TIER_NAME_COLOR.specialist(padRight(specNamePart, 22)) +
      (MODEL_COLOR[child.config.model] ?? chalk.white)(padRight(specModelPart, 10)) +
      specStatus.color(padRight(specStatusPart, 12)) +
      chalk.gray(specTimePart),
    );

    // Show task or last output for running specialists
    if (child.currentTask && child.status === 'running') {
      lines.push(
        chalk.gray(`       ${childContinue}      ${specContinue}`) +
        chalk.gray(`└─ ${truncate(child.currentTask.title, 50)}`),
      );
    }

    // Show error for failed agents
    if (child.status === 'failed' && child.error) {
      lines.push(
        chalk.gray(`       ${childContinue}      ${specContinue}`) +
        chalk.red(`└─ Error: ${truncate(child.error, 45)}`),
      );
    }
  }
}

// ─── Task Summary Panel ──────────────────────────────────────────────

export function renderTaskSummary(summary: {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  failed: number;
  blocked: number;
}): string {
  const lines: string[] = [];
  const w = 68;

  lines.push(chalk.gray(`  ┌${'─'.repeat(w)}┐`));
  lines.push(chalk.gray('  │ ') + chalk.bold.white(padRight('TASKS', w - 2)) + chalk.gray(' │'));
  lines.push(chalk.gray(`  ├${'─'.repeat(w)}┤`));

  // Status counts with colored indicators
  const statusLine =
    `${chalk.cyanBright('●')} Running ${chalk.bold.white(String(summary.inProgress))}  ` +
    `${chalk.yellowBright('◌')} Pending ${chalk.bold.white(String(summary.pending))}  ` +
    `${chalk.greenBright('✓')} Done ${chalk.bold.white(String(summary.completed))}  ` +
    `${chalk.redBright('✗')} Failed ${chalk.bold.white(String(summary.failed))}  ` +
    `${chalk.gray('⊘')} Blocked ${chalk.bold.white(String(summary.blocked))}`;

  lines.push(chalk.gray('  │ ') + padRight(statusLine, w + 68) + chalk.gray(' │')); // extra width accounts for ANSI codes

  // Progress bar
  if (summary.total > 0) {
    const pct = Math.round((summary.completed / summary.total) * 100);
    const barWidth = w - 12;
    const completedW = Math.round((summary.completed / summary.total) * barWidth);
    const runningW = Math.round((summary.inProgress / summary.total) * barWidth);
    const remaining = barWidth - completedW - runningW;

    const bar =
      chalk.greenBright('█'.repeat(completedW)) +
      chalk.cyanBright('▓'.repeat(runningW)) +
      chalk.gray('░'.repeat(Math.max(0, remaining)));

    lines.push(chalk.gray('  │ ') + `  ${bar} ${chalk.bold.white(`${pct}%`)}  ` + chalk.gray(' │'));
  }

  lines.push(chalk.gray(`  └${'─'.repeat(w)}┘`));
  return lines.join('\n');
}

// ─── Agent Output Panels ─────────────────────────────────────────────

export function renderAgentOutputPanel(agent: AgentState, maxLines = 6): string {
  const lines: string[] = [];
  const w = 68;
  const tierColor = TIER_NAME_COLOR[agent.config.tier];
  const status = STATUS_DISPLAY[agent.status];

  // Panel header with agent info
  const title = ` ${agent.config.name} ─ ${status.color(status.label)} `;
  const headerPad = Math.max(0, w - stripAnsi(title).length - 2);

  lines.push(
    chalk.gray('  ┌─') +
    tierColor(title) +
    chalk.gray('─'.repeat(headerPad) + '┐'),
  );

  // Output lines
  const recentOutput = agent.output.slice(-maxLines);
  if (recentOutput.length === 0) {
    lines.push(chalk.gray('  │ ') + chalk.gray(padRight('(waiting for output...)', w - 2)) + chalk.gray(' │'));
  } else {
    for (const outputLine of recentOutput) {
      const cleanLine = outputLine.replace(/\n/g, ' ');
      const truncated = truncate(cleanLine, w - 4);
      lines.push(chalk.gray('  │ ') + chalk.white(padRight(truncated, w - 2)) + chalk.gray(' │'));
    }
  }

  // Stats footer
  if (agent.tokensUsed > 0 || agent.toolCalls > 0) {
    lines.push(chalk.gray(`  ├${'─'.repeat(w)}┤`));
    const stats = `Tokens: ${fmtNum(agent.tokensUsed)} | Turns: ${agent.turnsUsed} | Tools: ${agent.toolCalls}`;
    lines.push(chalk.gray('  │ ') + chalk.gray(padRight(stats, w - 2)) + chalk.gray(' │'));
  }

  lines.push(chalk.gray(`  └${'─'.repeat(w)}┘`));
  return lines.join('\n');
}

// ─── Event Log Panel ─────────────────────────────────────────────────

export function renderEventLogPanel(events: string[]): string {
  const lines: string[] = [];
  const w = 68;

  lines.push(chalk.gray(`  ┌${'─'.repeat(w)}┐`));
  lines.push(chalk.gray('  │ ') + chalk.bold.white(padRight('EVENT LOG', w - 2)) + chalk.gray(' │'));
  lines.push(chalk.gray(`  ├${'─'.repeat(w)}┤`));

  if (events.length === 0) {
    lines.push(chalk.gray('  │ ') + chalk.gray(padRight('Waiting for events...', w - 2)) + chalk.gray(' │'));
  } else {
    for (const event of events.slice(-12)) {
      const cleaned = truncate(stripAnsi(event), w - 4);
      // Re-apply color based on prefix
      let colored = chalk.gray(cleaned);
      if (cleaned.includes('✓')) colored = chalk.greenBright(cleaned);
      else if (cleaned.includes('✗') || cleaned.includes('⚠')) colored = chalk.redBright(cleaned);
      else if (cleaned.includes('▶')) colored = chalk.cyanBright(cleaned);
      else if (cleaned.includes('+')) colored = chalk.yellowBright(cleaned);
      else if (cleaned.includes('→')) colored = chalk.blueBright(cleaned);
      else if (cleaned.includes('ℹ')) colored = chalk.white(cleaned);

      lines.push(chalk.gray('  │ ') + padRight(colored, w + 16) + chalk.gray(' │'));
    }
  }

  lines.push(chalk.gray(`  └${'─'.repeat(w)}┘`));
  return lines.join('\n');
}

// ─── Stats Footer ────────────────────────────────────────────────────

export function renderStatsFooter(
  stats: { total: number; active: number; completed: number; failed: number; idle: number },
  teamName: string,
  startTime?: Date,
): string {
  const elapsed = startTime ? formatElapsed(startTime) : '0s';
  const w = 68;

  const leftPart = `Agents: ${stats.total} total, ${stats.active} active, ${stats.completed} done`;
  const rightPart = `Elapsed: ${elapsed}`;

  return chalk.gray(`  ${'─'.repeat(w + 2)}\n`) +
    chalk.gray(`  ${leftPart}${' '.repeat(Math.max(1, w + 2 - leftPart.length - rightPart.length))}${rightPart}\n`) +
    chalk.gray(`  Team: ${teamName}  |  Press Ctrl+C to stop`);
}

// ─── Helpers ─────────────────────────────────────────────────────────

function formatElapsed(start: Date, end?: Date): string {
  const ms = (end ?? new Date()).getTime() - start.getTime();
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return `${minutes}m${remainingSeconds}s`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h${remainingMinutes}m`;
}

function fmtNum(n: number): string {
  return n.toLocaleString();
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 3) + '...';
}

function pad(s: string, width: number): string {
  const len = stripAnsi(s).length;
  if (len >= width) return s;
  return s + ' '.repeat(width - len);
}

function padRight(s: string, width: number): string {
  const len = stripAnsi(s).length;
  if (len >= width) return s;
  return s + ' '.repeat(width - len);
}

function padSpaces(n: number): string {
  return ' '.repeat(Math.max(0, n));
}

function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1B\[[0-9;]*m/g, '');
}
