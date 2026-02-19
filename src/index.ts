#!/usr/bin/env node

/**
 * Agente Orchestrator — CLI entry point.
 *
 * A hierarchical AI agent orchestrator that simulates a real development team.
 * Integrates with Claude Code via the Claude Agent SDK.
 *
 * Usage:
 *   agente run "Build a REST API with authentication"
 *   agente run --team research "Evaluate database options for our project"
 *   agente plan "Refactor the payment module"
 *   agente status
 */

import { Command } from 'commander';
import chalk from 'chalk';
import { OrchestratorEngine } from './orchestrator/engine.js';
import { Dashboard } from './ui/dashboard.js';
import { eventBus } from './orchestrator/event-bus.js';
import { installAgents, uninstallAgents, generateAgentsJSON } from './integration/claude-code-plugin.js';
import type { TeamConfig } from './types.js';

const TEAM_PRESETS: Record<string, Omit<TeamConfig, 'objective' | 'workingDirectory'>> = {
  full: {
    name: 'Full Development Team',
    agents: [],
    maxConcurrentAgents: 5,
  },
  research: {
    name: 'Research Team',
    agents: [],
    maxConcurrentAgents: 3,
  },
  implementation: {
    name: 'Implementation Team',
    agents: [],
    maxConcurrentAgents: 4,
  },
  review: {
    name: 'Review & QA Team',
    agents: [],
    maxConcurrentAgents: 3,
  },
};

function createProgram(): Command {
  const program = new Command();

  program
    .name('agente')
    .description(
      'Hierarchical AI agent orchestrator for Claude Code — simulates a real development team',
    )
    .version('0.1.0');

  program
    .command('run')
    .description('Run the agent team on an objective')
    .argument('<objective>', 'The objective for the team to accomplish')
    .option('-t, --team <preset>', 'Team preset (full, research, implementation, review)', 'full')
    .option('-d, --dir <directory>', 'Working directory', process.cwd())
    .option('-c, --concurrency <number>', 'Max concurrent agents', '5')
    .option('--budget <usd>', 'Maximum budget in USD')
    .option('--no-dashboard', 'Disable live dashboard')
    .action(async (objective: string, options: {
      team: string;
      dir: string;
      concurrency: string;
      budget?: string;
      dashboard: boolean;
    }) => {
      const preset = TEAM_PRESETS[options.team];
      if (!preset) {
        console.error(chalk.red(`Unknown team preset: ${options.team}`));
        console.error(chalk.gray(`Available: ${Object.keys(TEAM_PRESETS).join(', ')}`));
        process.exit(1);
      }

      const teamConfig: TeamConfig = {
        ...preset,
        objective,
        workingDirectory: options.dir,
        maxConcurrentAgents: parseInt(options.concurrency, 10),
        maxBudgetUsd: options.budget ? parseFloat(options.budget) : undefined,
      };

      console.log(chalk.bold.white('\n  Agente Orchestrator v0.1.0'));
      console.log(chalk.gray(`  Team: ${teamConfig.name}`));
      console.log(chalk.gray(`  Working directory: ${teamConfig.workingDirectory}`));
      console.log(chalk.gray(`  Max concurrent agents: ${teamConfig.maxConcurrentAgents}`));
      console.log(chalk.white(`\n  Objective: ${objective}\n`));

      const engine = new OrchestratorEngine(teamConfig);
      const dashboard = new Dashboard(engine);

      if (options.dashboard) {
        dashboard.start();
      }

      // Handle graceful shutdown
      const shutdown = () => {
        console.log(chalk.yellow('\n  Shutting down...'));
        dashboard.stop();
        eventBus.emit('shutdown');
        process.exit(0);
      };

      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);

      try {
        const result = await engine.execute(objective);

        dashboard.stop();
        dashboard.renderFinalReport();

        console.log(chalk.bold.white('\n  ── Final Result ──\n'));
        console.log(result);
        console.log('');
      } catch (error) {
        dashboard.stop();
        console.error(chalk.red(`\n  Error: ${error instanceof Error ? error.message : error}`));
        process.exit(1);
      }
    });

  program
    .command('plan')
    .description('Generate an execution plan without running it')
    .argument('<objective>', 'The objective to plan for')
    .option('-d, --dir <directory>', 'Working directory', process.cwd())
    .action(async (objective: string, options: { dir: string }) => {
      console.log(chalk.bold.white('\n  Agente Orchestrator — Plan Mode'));
      console.log(chalk.white(`\n  Objective: ${objective}\n`));

      const teamConfig: TeamConfig = {
        name: 'Planning Team',
        objective,
        workingDirectory: options.dir,
        agents: [],
        maxConcurrentAgents: 1,
      };

      const engine = new OrchestratorEngine(teamConfig);

      try {
        // Only run the CTO planning phase
        const result = await engine.execute(objective);
        console.log(chalk.bold.white('\n  ── Execution Plan ──\n'));
        console.log(result);
      } catch (error) {
        console.error(chalk.red(`\n  Error: ${error instanceof Error ? error.message : error}`));
        process.exit(1);
      }
    });

  program
    .command('teams')
    .description('List available team presets')
    .action(() => {
      console.log(chalk.bold.white('\n  Available Team Presets\n'));
      for (const [name, preset] of Object.entries(TEAM_PRESETS)) {
        console.log(chalk.cyan(`  ${name}`));
        console.log(chalk.gray(`    ${preset.name}`));
        console.log(chalk.gray(`    Max concurrent: ${preset.maxConcurrentAgents}\n`));
      }
    });

  program
    .command('install')
    .description('Install agents into .claude/agents/ for Claude Code integration')
    .option('-d, --dir <directory>', 'Project directory', process.cwd())
    .action((options: { dir: string }) => {
      console.log(chalk.bold.white('\n  Installing Agente Orchestrator agents...\n'));

      const files = installAgents(options.dir);
      for (const file of files) {
        console.log(chalk.green(`  ✓ ${file}`));
      }

      console.log(chalk.gray(`\n  ${files.length} agents installed.`));
      console.log(chalk.gray('  Claude Code will automatically discover them via the Task tool.\n'));
    });

  program
    .command('uninstall')
    .description('Remove agente agents from .claude/agents/')
    .option('-d, --dir <directory>', 'Project directory', process.cwd())
    .action((options: { dir: string }) => {
      const files = uninstallAgents(options.dir);
      if (files.length === 0) {
        console.log(chalk.gray('\n  No agents found to remove.\n'));
      } else {
        for (const file of files) {
          console.log(chalk.yellow(`  ✗ Removed: ${file}`));
        }
        console.log(chalk.gray(`\n  ${files.length} agents removed.\n`));
      }
    });

  program
    .command('agents-json')
    .description('Output agents JSON for the --agents CLI flag')
    .action(() => {
      console.log(generateAgentsJSON());
    });

  return program;
}

const program = createProgram();
program.parse();
