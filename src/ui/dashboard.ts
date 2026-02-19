/**
 * Live terminal dashboard — renders the full orchestrator view.
 * Updates in real-time as agents spawn, execute, and complete tasks.
 */

import chalk from 'chalk';
import type { OrchestratorEngine } from '../orchestrator/engine.js';
import type { OrchestratorEvent } from '../types.js';
import { eventBus } from '../orchestrator/event-bus.js';
import { renderAgentTree, renderTaskSummary, renderAgentOutputPanel } from './tree-view.js';

export class Dashboard {
  private engine: OrchestratorEngine;
  private eventLog: string[] = [];
  private maxLogLines = 15;
  private refreshInterval: ReturnType<typeof setInterval> | null = null;
  private isRunning = false;

  constructor(engine: OrchestratorEngine) {
    this.engine = engine;
  }

  start(): void {
    this.isRunning = true;

    // Subscribe to events
    eventBus.on('event', (event: OrchestratorEvent) => {
      this.handleEvent(event);
    });

    // Refresh display periodically
    this.refreshInterval = setInterval(() => {
      if (this.isRunning) {
        this.render();
      }
    }, 2000);

    this.render();
  }

  stop(): void {
    this.isRunning = false;
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
      this.refreshInterval = null;
    }
  }

  private handleEvent(event: OrchestratorEvent): void {
    const timestamp = event.timestamp.toLocaleTimeString();
    const data = event.data as Record<string, unknown>;

    let logLine = '';

    switch (event.type) {
      case 'agent:spawn':
        logLine = chalk.cyan(`[${timestamp}] ▶ ${data.name} spawned (${data.role})`);
        break;
      case 'agent:complete':
        logLine = chalk.green(`[${timestamp}] ✓ ${data.role} completed`);
        break;
      case 'agent:error':
        logLine = chalk.red(`[${timestamp}] ✗ ${data.role} failed: ${data.error}`);
        break;
      case 'agent:output':
        logLine = chalk.gray(
          `[${timestamp}] │ ${event.agentId?.slice(0, 6)}… ${String(data.text).slice(0, 80)}`,
        );
        break;
      case 'task:created':
        logLine = chalk.yellow(`[${timestamp}] + Task: ${data.title}`);
        break;
      case 'task:assigned':
        logLine = chalk.blue(`[${timestamp}] → ${data.title} assigned`);
        break;
      case 'task:completed':
        logLine = chalk.green(`[${timestamp}] ✓ Task done: ${data.title}`);
        break;
      case 'task:failed':
        logLine = chalk.red(`[${timestamp}] ✗ Task failed: ${data.title}`);
        break;
      case 'system:info':
        logLine = chalk.white(`[${timestamp}] ℹ ${data.message}`);
        break;
      case 'system:error':
        logLine = chalk.red(`[${timestamp}] ⚠ ${data.message}`);
        break;
    }

    if (logLine) {
      this.eventLog.push(logLine);
      if (this.eventLog.length > this.maxLogLines) {
        this.eventLog.shift();
      }
    }
  }

  private render(): void {
    const runner = this.engine.getAgentRunner();
    const hierarchy = this.engine.getHierarchy();
    const taskManager = this.engine.getTaskManager();

    // Clear screen
    process.stdout.write('\x1B[2J\x1B[0f');

    const sections: string[] = [];

    // Header
    sections.push(chalk.bold.white('\n  ╔═══════════════════════════════════════════╗'));
    sections.push(chalk.bold.white('  ║     AGENTE ORCHESTRATOR v0.1.0            ║'));
    sections.push(chalk.bold.white('  ╚═══════════════════════════════════════════╝'));

    // Agent tree
    sections.push(renderAgentTree(runner, hierarchy));

    // Task summary
    sections.push(renderTaskSummary(taskManager.getSummary()));
    sections.push('');

    // Active agent outputs
    const activeAgents = runner.getAllAgents().filter((a) => a.status === 'running');
    if (activeAgents.length > 0) {
      sections.push(chalk.bold.white('  Live Agents'));
      for (const agent of activeAgents.slice(0, 3)) {
        sections.push(renderAgentOutputPanel(agent));
      }
      sections.push('');
    }

    // Event log
    sections.push(chalk.bold.white('  Event Log'));
    if (this.eventLog.length === 0) {
      sections.push(chalk.gray('  Waiting for events...'));
    } else {
      for (const line of this.eventLog) {
        sections.push(`  ${line}`);
      }
    }

    // Stats
    const stats = runner.getStats();
    sections.push('');
    sections.push(
      chalk.gray(
        `  Agents: ${stats.total} total, ${stats.active} active | ` +
        `Team: ${this.engine.getTeamConfig().name}`,
      ),
    );

    console.log(sections.join('\n'));
  }

  renderFinalReport(): void {
    const runner = this.engine.getAgentRunner();
    const hierarchy = this.engine.getHierarchy();
    const taskManager = this.engine.getTaskManager();

    console.log('\n');
    console.log(chalk.bold.white('  ╔═══════════════════════════════════════════╗'));
    console.log(chalk.bold.white('  ║     FINAL REPORT                         ║'));
    console.log(chalk.bold.white('  ╚═══════════════════════════════════════════╝'));

    console.log(renderAgentTree(runner, hierarchy));
    console.log(renderTaskSummary(taskManager.getSummary()));

    // All task results
    const tasks = taskManager.getAllTasks();
    console.log('\n' + chalk.bold.white('  Task Results'));
    for (const task of tasks) {
      const statusIcon = task.status === 'completed' ? chalk.green('✓') : chalk.red('✗');
      console.log(`  ${statusIcon} ${task.title} [${task.status}]`);
      if (task.result) {
        const preview = task.result.slice(0, 150).replace(/\n/g, ' ');
        console.log(chalk.gray(`    ${preview}${task.result.length > 150 ? '...' : ''}`));
      }
    }

    // Token usage
    const agents = runner.getAllAgents();
    const totalTokens = agents.reduce((sum, a) => sum + a.tokensUsed, 0);
    if (totalTokens > 0) {
      console.log('\n' + chalk.gray(`  Total tokens used: ${totalTokens.toLocaleString()}`));
    }

    console.log('');
  }
}
