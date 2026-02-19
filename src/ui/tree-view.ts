/**
 * Terminal tree visualization for the agent hierarchy.
 * Renders a live tree showing all agents, their status, and current tasks.
 *
 * Example output:
 * ┌─────────────────────────────────────────────┐
 * │  🏢 Agente Orchestrator — Development Team  │
 * └─────────────────────────────────────────────┘
 *
 * CTO Agent [cto] ● RUNNING
 * ├── Tech Lead [tech-lead] ● RUNNING
 * │   ├── Developer [developer] ● RUNNING — Implementing auth module
 * │   ├── Architect [architect] ✓ COMPLETED
 * │   └── Code Reviewer [code-reviewer] ○ IDLE
 * ├── QA Lead [qa-lead] ○ IDLE
 * │   ├── Tester [tester] ○ IDLE
 * │   └── UAT Specialist [uat] ○ IDLE
 * └── Research Lead [research-lead] ✓ COMPLETED
 *     └── Researcher [researcher] ✓ COMPLETED
 */

import chalk from 'chalk';
import type { AgentState, AgentStatus } from '../types.js';
import type { AgentRunner } from '../orchestrator/agent-runner.js';

const STATUS_ICONS: Record<AgentStatus, string> = {
  idle: '○',
  running: '●',
  completed: '✓',
  failed: '✗',
  waiting: '◌',
};

const STATUS_COLORS: Record<AgentStatus, (text: string) => string> = {
  idle: chalk.gray,
  running: chalk.cyan,
  completed: chalk.green,
  failed: chalk.red,
  waiting: chalk.yellow,
};

const TIER_COLORS = {
  executive: chalk.magentaBright,
  manager: chalk.blueBright,
  specialist: chalk.white,
};

export function renderAgentTree(
  agentRunner: AgentRunner,
  hierarchy: Map<string, string[]>,
): string {
  const agents = agentRunner.getAllAgents();
  if (agents.length === 0) return chalk.gray('  No agents spawned yet.');

  // Find root agent (CTO — no parent)
  const rootAgent = agents.find((a) => !a.config.parentId);
  if (!rootAgent) return chalk.gray('  No root agent found.');

  const lines: string[] = [];
  lines.push('');
  lines.push(renderHeader());
  lines.push('');
  renderNode(rootAgent, agentRunner, hierarchy, lines, '', true);
  lines.push('');

  return lines.join('\n');
}

function renderHeader(): string {
  const title = ' Agente Orchestrator — Development Team ';
  const border = '─'.repeat(title.length);
  return [
    chalk.gray(`  ┌${border}┐`),
    chalk.gray('  │') + chalk.bold.white(title) + chalk.gray('│'),
    chalk.gray(`  └${border}┘`),
  ].join('\n');
}

function renderNode(
  agent: AgentState,
  runner: AgentRunner,
  hierarchy: Map<string, string[]>,
  lines: string[],
  prefix: string,
  isLast: boolean,
): void {
  const connector = isLast ? '└── ' : '├── ';
  const childPrefix = isLast ? '    ' : '│   ';

  const statusIcon = STATUS_ICONS[agent.status];
  const statusColor = STATUS_COLORS[agent.status];
  const tierColor = TIER_COLORS[agent.config.tier];

  let line = `  ${prefix}${connector}`;
  line += tierColor(agent.config.name);
  line += chalk.gray(` [${agent.config.role}] `);
  line += statusColor(`${statusIcon} ${agent.status.toUpperCase()}`);

  // Show current task if running
  if (agent.status === 'running' && agent.currentTask) {
    line += chalk.gray(` — ${agent.currentTask.title}`);
  }

  // Show elapsed time
  if (agent.startedAt) {
    const elapsed = formatElapsed(agent.startedAt, agent.completedAt);
    line += chalk.gray(` (${elapsed})`);
  }

  lines.push(line);

  // Render children
  const childIds = hierarchy.get(agent.config.id) ?? [];
  const children = childIds
    .map((id) => runner.getAgent(id))
    .filter((a): a is AgentState => a !== undefined);

  for (let i = 0; i < children.length; i++) {
    renderNode(
      children[i]!,
      runner,
      hierarchy,
      lines,
      prefix + childPrefix,
      i === children.length - 1,
    );
  }
}

function formatElapsed(start: Date, end?: Date): string {
  const ms = (end ?? new Date()).getTime() - start.getTime();
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}m${remainingSeconds}s`;
}

export function renderTaskSummary(summary: {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  failed: number;
  blocked: number;
}): string {
  const lines: string[] = [];
  lines.push(chalk.bold.white('  Task Summary'));
  lines.push(
    `  ${chalk.gray('Total:')} ${summary.total}  ` +
    `${chalk.cyan('Running:')} ${summary.inProgress}  ` +
    `${chalk.yellow('Pending:')} ${summary.pending}  ` +
    `${chalk.green('Done:')} ${summary.completed}  ` +
    `${chalk.red('Failed:')} ${summary.failed}  ` +
    `${chalk.gray('Blocked:')} ${summary.blocked}`,
  );

  // Progress bar
  if (summary.total > 0) {
    const pct = Math.round((summary.completed / summary.total) * 100);
    const barWidth = 30;
    const filled = Math.round((summary.completed / summary.total) * barWidth);
    const bar =
      chalk.green('█'.repeat(filled)) +
      chalk.gray('░'.repeat(barWidth - filled));
    lines.push(`  ${bar} ${pct}%`);
  }

  return lines.join('\n');
}

export function renderAgentOutput(agent: AgentState, maxLines = 5): string {
  const lines: string[] = [];
  const tierColor = TIER_COLORS[agent.config.tier];

  lines.push(tierColor(`  ── ${agent.config.name} output ──`));

  const recentOutput = agent.output.slice(-maxLines);
  for (const line of recentOutput) {
    const truncated = line.length > 100 ? line.slice(0, 97) + '...' : line;
    lines.push(chalk.gray(`  │ ${truncated}`));
  }

  if (agent.output.length === 0) {
    lines.push(chalk.gray('  │ (no output yet)'));
  }

  return lines.join('\n');
}
