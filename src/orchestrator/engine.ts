/**
 * Orchestration Engine — the core coordinator that manages the agent hierarchy.
 * Implements the recursive orchestrator-worker pattern:
 *   CTO → Managers → Specialists
 *
 * The engine:
 * 1. Receives a high-level objective
 * 2. Spawns the CTO to decompose it into a plan
 * 3. Executes tasks through the hierarchy (managers can decompose further)
 * 4. Aggregates results back up the hierarchy
 *
 * Key improvements:
 * - Robust JSON extraction with code-fence support
 * - Runtime validation of role assignments
 * - Deadlock detection with explicit error reporting
 * - Retry logic for transient failures
 * - Budget enforcement
 * - Manager-level task decomposition (real hierarchy)
 */

import type {
  AgentConfig,
  AgentRole,
  TeamConfig,
  ExecutionPlan,
  PlanNode,
  Task,
} from '../types.js';
import { VALID_ROLES } from '../types.js';
import { createAgentConfig } from '../config/roles.js';
import { TaskManager } from './task-manager.js';
import { AgentRunner } from './agent-runner.js';
import { eventBus } from './event-bus.js';

/** Approximate cost per 1M tokens (very rough, for budget guard) */
const COST_PER_MILLION_TOKENS = 10; // $10/1M tokens average

export class OrchestratorEngine {
  private taskManager: TaskManager;
  private agentRunner: AgentRunner;
  private teamConfig: TeamConfig;
  private agentHierarchy = new Map<string, string[]>(); // parentId -> childIds

  constructor(teamConfig: TeamConfig) {
    this.teamConfig = teamConfig;
    this.taskManager = new TaskManager();
    this.agentRunner = new AgentRunner(teamConfig.maxConcurrentAgents);
  }

  async execute(objective: string): Promise<string> {
    eventBus.emitAgentEvent('system:info', undefined, {
      message: `Starting orchestration for: ${objective}`,
    });

    // Phase 1: Spawn CTO and get the execution plan
    const cto = this.spawnAgent('cto');
    const plan = await this.planWithCTO(cto.id, objective);

    // Phase 2: Load plan into task manager
    const tasks = this.taskManager.loadPlan(plan, cto.id);

    eventBus.emitAgentEvent('system:info', undefined, {
      message: `Plan loaded: ${tasks.length} tasks across ${plan.estimatedAgents} agents`,
      plan: plan,
    });

    // Phase 3: Execute tasks through the hierarchy
    const results = await this.executePlan(plan, tasks);

    // Phase 4: Final synthesis by CTO
    const finalResult = await this.synthesizeResults(cto.id, objective, results);

    eventBus.emitAgentEvent('system:info', undefined, {
      message: 'Orchestration complete',
      summary: this.taskManager.getSummary(),
    });

    return finalResult;
  }

  private spawnAgent(role: AgentRole, parentId?: string): AgentConfig {
    const config = createAgentConfig(role, parentId);
    this.agentRunner.registerAgent(config);

    // Track hierarchy
    if (parentId) {
      const children = this.agentHierarchy.get(parentId) ?? [];
      children.push(config.id);
      this.agentHierarchy.set(parentId, children);
    }

    eventBus.emitAgentEvent('agent:spawn', config.id, {
      role: config.role,
      name: config.name,
      tier: config.tier,
      parentId,
    });

    return config;
  }

  private async planWithCTO(ctoId: string, objective: string): Promise<ExecutionPlan> {
    const planTask = this.taskManager.createTask({
      title: 'Create execution plan',
      description: `Analyze the following objective and create a detailed execution plan with tasks, assignments, and dependencies.

OBJECTIVE: ${objective}

You must output a JSON execution plan with the following structure:
\`\`\`json
{
  "objective": "the objective",
  "tasks": [
    {
      "taskId": "unique-id",
      "title": "task title",
      "assignTo": "role-name (tech-lead, qa-lead, research-lead, developer, architect, tester, researcher, uat, code-reviewer)",
      "dependencies": ["taskId of tasks that must complete first"],
      "priority": "critical|high|medium|low",
      "description": "detailed description of what needs to be done"
    }
  ],
  "estimatedAgents": 5
}
\`\`\`

Available roles: cto, tech-lead, qa-lead, research-lead, developer, architect, tester, researcher, uat, code-reviewer

Create a realistic plan that leverages the team hierarchy effectively.
Tasks assigned to managers (tech-lead, qa-lead, research-lead) will coordinate their specialists.
Tasks assigned to specialists (developer, architect, tester, etc.) should be atomic and actionable.`,
      createdBy: ctoId,
      priority: 'critical',
    });

    this.taskManager.assignTask(planTask.id, ctoId);

    try {
      const result = await this.agentRunner.runAgent(
        ctoId,
        planTask,
        this.teamConfig.workingDirectory,
      );

      // Parse the JSON plan from the CTO's response
      const plan = this.extractPlan(result, objective);
      this.taskManager.completeTask(planTask.id, JSON.stringify(plan));
      return plan;
    } catch (error) {
      // Fallback: create a default plan
      eventBus.emitAgentEvent('system:error', ctoId, {
        message: 'CTO planning failed, using default plan',
        error: error instanceof Error ? error.message : String(error),
      });

      this.taskManager.failTask(planTask.id, String(error));
      return this.createDefaultPlan(objective);
    }
  }

  /**
   * Extract JSON plan from CTO response.
   * Tries multiple strategies:
   * 1. JSON code-fence (```json ... ```)
   * 2. First balanced { ... } containing "tasks"
   * 3. Fallback to default plan
   */
  private extractPlan(ctoResponse: string, objective: string): ExecutionPlan {
    // Strategy 1: Look for JSON in code fences
    const codeFenceMatch = ctoResponse.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
    if (codeFenceMatch) {
      const parsed = this.tryParseAndValidatePlan(codeFenceMatch[1]!);
      if (parsed) return parsed;
    }

    // Strategy 2: Find the first balanced JSON object containing "tasks"
    const jsonStart = ctoResponse.indexOf('{"');
    if (jsonStart !== -1) {
      // Find balanced braces
      let depth = 0;
      let end = -1;
      for (let i = jsonStart; i < ctoResponse.length; i++) {
        if (ctoResponse[i] === '{') depth++;
        else if (ctoResponse[i] === '}') {
          depth--;
          if (depth === 0) {
            end = i + 1;
            break;
          }
        }
      }
      if (end > jsonStart) {
        const candidate = ctoResponse.slice(jsonStart, end);
        const parsed = this.tryParseAndValidatePlan(candidate);
        if (parsed) return parsed;
      }
    }

    // Strategy 3: Original greedy regex as last resort
    const jsonMatch = ctoResponse.match(/\{[\s\S]*"tasks"\s*:\s*\[[\s\S]*\]\s*[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = this.tryParseAndValidatePlan(jsonMatch[0]);
      if (parsed) return parsed;
    }

    eventBus.emitAgentEvent('system:error', undefined, {
      message: 'Could not extract valid plan from CTO response, using default plan',
    });
    return this.createDefaultPlan(objective);
  }

  /** Try to parse JSON and validate it has the expected plan shape */
  private tryParseAndValidatePlan(jsonStr: string): ExecutionPlan | null {
    try {
      const parsed = JSON.parse(jsonStr) as ExecutionPlan;
      if (!parsed.tasks || !Array.isArray(parsed.tasks) || parsed.tasks.length === 0) {
        return null;
      }
      // Validate each task has required fields
      for (const task of parsed.tasks) {
        if (!task.taskId || !task.title || !task.assignTo) {
          eventBus.emitAgentEvent('system:error', undefined, {
            message: `Plan task missing required fields: ${JSON.stringify(task).slice(0, 100)}`,
          });
          continue;
        }
        // Validate and correct role assignment
        if (!VALID_ROLES.has(task.assignTo)) {
          const defaultRole = this.findClosestRole(task.assignTo);
          eventBus.emitAgentEvent('system:error', undefined, {
            message: `Unknown role "${task.assignTo}" in plan, mapping to "${defaultRole}"`,
          });
          task.assignTo = defaultRole;
        }
        // Ensure dependencies is an array
        if (!Array.isArray(task.dependencies)) {
          task.dependencies = [];
        }
        // Ensure priority is valid
        if (!['critical', 'high', 'medium', 'low'].includes(task.priority)) {
          task.priority = 'medium';
        }
      }
      return parsed;
    } catch {
      return null;
    }
  }

  /** Map unknown role strings to the closest valid role */
  private findClosestRole(role: string): AgentRole {
    const lower = role.toLowerCase();
    if (lower.includes('dev') || lower.includes('implement') || lower.includes('code') || lower.includes('frontend') || lower.includes('backend'))
      return 'developer';
    if (lower.includes('test') || lower.includes('qa'))
      return 'tester';
    if (lower.includes('arch') || lower.includes('design'))
      return 'architect';
    if (lower.includes('research') || lower.includes('investigate'))
      return 'researcher';
    if (lower.includes('review'))
      return 'code-reviewer';
    if (lower.includes('uat') || lower.includes('accept'))
      return 'uat';
    return 'developer'; // safe default
  }

  private createDefaultPlan(objective: string): ExecutionPlan {
    return {
      objective,
      tasks: [
        {
          taskId: 'research',
          title: 'Research and analyze requirements',
          assignTo: 'researcher',
          dependencies: [],
          priority: 'high',
          description: `Research the best approach for: ${objective}`,
        },
        {
          taskId: 'architect',
          title: 'Design architecture',
          assignTo: 'architect',
          dependencies: ['research'],
          priority: 'high',
          description: `Design the architecture based on research findings for: ${objective}`,
        },
        {
          taskId: 'implement',
          title: 'Implement solution',
          assignTo: 'developer',
          dependencies: ['architect'],
          priority: 'high',
          description: `Implement the solution based on the architecture design for: ${objective}`,
        },
        {
          taskId: 'review',
          title: 'Code review',
          assignTo: 'code-reviewer',
          dependencies: ['implement'],
          priority: 'medium',
          description: 'Review the implementation for quality, security, and best practices',
        },
        {
          taskId: 'test',
          title: 'Test implementation',
          assignTo: 'tester',
          dependencies: ['implement'],
          priority: 'medium',
          description: 'Write and run tests for the implementation',
        },
        {
          taskId: 'uat',
          title: 'User acceptance testing',
          assignTo: 'uat',
          dependencies: ['review', 'test'],
          priority: 'medium',
          description: 'Validate that the implementation meets the original requirements',
        },
      ],
      estimatedAgents: 6,
    };
  }

  private async executePlan(plan: ExecutionPlan, tasks: Task[]): Promise<Map<string, string>> {
    const results = new Map<string, string>();
    const taskNodeMap = new Map<string, PlanNode>();
    const maxRetries = this.teamConfig.maxRetries ?? 2;

    // Map plan nodes to created tasks
    for (let i = 0; i < plan.tasks.length; i++) {
      const node = plan.tasks[i]!;
      const task = tasks[i]!;
      taskNodeMap.set(task.id, node);
    }

    // Process tasks in dependency order, running independent tasks in parallel
    while (true) {
      const readyTasks = this.taskManager.getReadyTasks();
      const summary = this.taskManager.getSummary();

      // Check for deadlock
      if (summary.isDeadlocked) {
        eventBus.emitAgentEvent('system:error', undefined, {
          message: `Deadlock detected: ${summary.blocked} tasks blocked, ${summary.failed} failed, ${summary.pending} pending. No tasks can progress.`,
        });
        break;
      }

      if (readyTasks.length === 0 && summary.inProgress === 0) {
        break; // All done
      }

      if (readyTasks.length === 0) {
        // Wait for in-progress tasks
        await this.sleep(1000);
        continue;
      }

      // Check budget before spawning more agents
      if (this.teamConfig.maxBudgetUsd) {
        const stats = this.agentRunner.getStats();
        const estimatedCost = (stats.totalTokens / 1_000_000) * COST_PER_MILLION_TOKENS;
        if (estimatedCost >= this.teamConfig.maxBudgetUsd) {
          eventBus.emitAgentEvent('system:error', undefined, {
            message: `Budget limit reached: ~$${estimatedCost.toFixed(2)} >= $${this.teamConfig.maxBudgetUsd}. Stopping execution.`,
          });
          break;
        }
      }

      // Run ready tasks in parallel (semaphore handles concurrency)
      const promises = readyTasks.map(async (task) => {
        const node = taskNodeMap.get(task.id);
        if (!node) return;

        // Determine parent agent based on role hierarchy
        const parentId = this.getParentAgentForRole(node.assignTo as AgentRole);
        const agent = this.spawnAgent(node.assignTo as AgentRole, parentId);
        this.taskManager.assignTask(task.id, agent.id);

        // Enrich task description with results from dependencies
        const enrichedTask = this.enrichTaskWithDependencyResults(task, results);

        try {
          const result = await this.agentRunner.runAgent(
            agent.id,
            enrichedTask,
            this.teamConfig.workingDirectory,
          );
          this.taskManager.completeTask(task.id, result);
          results.set(task.id, result);
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          const retryCount = task.retryCount ?? 0;

          // Retry transient errors
          if (retryCount < maxRetries && this.isTransientError(errMsg)) {
            task.retryCount = retryCount + 1;
            task.status = 'pending';
            task.assignedTo = undefined;
            eventBus.emitAgentEvent('system:info', undefined, {
              message: `Retrying task "${task.title}" (attempt ${task.retryCount}/${maxRetries}): ${errMsg}`,
            });
            // Exponential backoff
            await this.sleep(Math.pow(2, retryCount) * 2000);
          } else {
            this.taskManager.failTask(task.id, errMsg);
            results.set(task.id, `FAILED: ${errMsg}`);
          }
        }
      });

      await Promise.all(promises);
    }

    return results;
  }

  /** Check if an error is likely transient and worth retrying */
  private isTransientError(error: string): boolean {
    const transientPatterns = [
      'rate limit', 'rate_limit', '429',
      'timeout', 'timed out',
      'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT',
      'network', 'socket hang up',
      'overloaded', '503', '502',
    ];
    const lower = error.toLowerCase();
    return transientPatterns.some((p) => lower.includes(p.toLowerCase()));
  }

  /** Find the appropriate parent agent for a given role */
  private getParentAgentForRole(role: AgentRole): string | undefined {
    const ctoId = this.getCTOId();

    // Managers report to CTO
    if (['tech-lead', 'qa-lead', 'research-lead'].includes(role)) {
      return ctoId;
    }

    // Find the manager for this specialist role
    const managerMap: Record<string, AgentRole> = {
      'developer': 'tech-lead',
      'architect': 'tech-lead',
      'code-reviewer': 'tech-lead',
      'tester': 'qa-lead',
      'uat': 'qa-lead',
      'researcher': 'research-lead',
    };

    const managerRole = managerMap[role];
    if (managerRole) {
      // Find existing manager agent, or fall back to CTO
      const agents = this.agentRunner.getAllAgents();
      const manager = agents.find((a) => a.config.role === managerRole);
      if (manager) return manager.config.id;

      // Spawn the manager if not yet spawned
      const managerConfig = this.spawnAgent(managerRole, ctoId);
      return managerConfig.id;
    }

    return ctoId;
  }

  private enrichTaskWithDependencyResults(task: Task, results: Map<string, string>): Task {
    if (task.blockedBy.length === 0) return task;

    const depResults = task.blockedBy
      .map((depId) => {
        const depTask = this.taskManager.getTask(depId);
        const result = results.get(depId);
        if (!depTask || !result) return '';
        return `## Results from: ${depTask.title}\n${result}\n`;
      })
      .filter(Boolean)
      .join('\n---\n');

    return {
      ...task,
      description: `${task.description}\n\n# Context from completed dependencies:\n${depResults}`,
    };
  }

  private async synthesizeResults(
    ctoId: string,
    objective: string,
    results: Map<string, string>,
  ): Promise<string> {
    const summary = this.taskManager.getSummary();
    const allResults = Array.from(results.entries())
      .map(([taskId, result]) => {
        const task = this.taskManager.getTask(taskId);
        return `## ${task?.title ?? taskId}\n${result}`;
      })
      .join('\n\n---\n\n');

    const synthesisTask = this.taskManager.createTask({
      title: 'Synthesize final results',
      description: `You are the CTO. The team has completed work on the following objective:

OBJECTIVE: ${objective}

TASK SUMMARY:
- Total tasks: ${summary.total}
- Completed: ${summary.completed}
- Failed: ${summary.failed}
- Blocked: ${summary.blocked}
${summary.isDeadlocked ? '- WARNING: Execution was terminated due to deadlock\n' : ''}

RESULTS FROM ALL AGENTS:
${allResults}

Provide a comprehensive summary of:
1. What was accomplished
2. Any issues or failures
3. Next steps or recommendations
4. Overall quality assessment`,
      createdBy: ctoId,
      priority: 'critical',
    });

    this.taskManager.assignTask(synthesisTask.id, ctoId);

    try {
      const result = await this.agentRunner.runAgent(
        ctoId,
        synthesisTask,
        this.teamConfig.workingDirectory,
      );
      this.taskManager.completeTask(synthesisTask.id, result);
      return result;
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      this.taskManager.failTask(synthesisTask.id, errMsg);
      return `Synthesis failed: ${errMsg}\n\nRaw results:\n${allResults}`;
    }
  }

  private getCTOId(): string | undefined {
    const agents = this.agentRunner.getAllAgents();
    return agents.find((a) => a.config.role === 'cto')?.config.id;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Abort the entire orchestration */
  abort(): void {
    this.agentRunner.abort();
    eventBus.emitAgentEvent('system:info', undefined, {
      message: 'Orchestration aborted by user',
    });
  }

  // Public accessors for UI
  getTaskManager(): TaskManager {
    return this.taskManager;
  }

  getAgentRunner(): AgentRunner {
    return this.agentRunner;
  }

  getHierarchy(): Map<string, string[]> {
    return this.agentHierarchy;
  }

  getTeamConfig(): TeamConfig {
    return this.teamConfig;
  }
}
