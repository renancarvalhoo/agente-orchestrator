/**
 * Orchestration Engine — the core coordinator that manages the agent hierarchy.
 * Implements the recursive orchestrator-worker pattern:
 *   CTO → Managers → Specialists
 *
 * The engine:
 * 1. Receives a high-level objective
 * 2. Spawns the CTO to decompose it into a plan
 * 3. Spawns managers to further decompose and delegate
 * 4. Spawns specialists to execute atomic tasks
 * 5. Aggregates results back up the hierarchy
 */

import type {
  AgentConfig,
  AgentRole,
  TeamConfig,
  ExecutionPlan,
  PlanNode,
  Task,
} from '../types.js';
import { createAgentConfig } from '../config/roles.js';
import { TaskManager } from './task-manager.js';
import { AgentRunner } from './agent-runner.js';
import { eventBus } from './event-bus.js';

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

Available roles: cto, tech-lead, qa-lead, research-lead, developer, architect, tester, researcher, uat, code-reviewer

Create a realistic plan that leverages the team hierarchy effectively.
Tasks assigned to managers (tech-lead, qa-lead, research-lead) will be further decomposed by them.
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

  private extractPlan(ctoResponse: string, objective: string): ExecutionPlan {
    // Try to find JSON in the response
    const jsonMatch = ctoResponse.match(/\{[\s\S]*"tasks"[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]) as ExecutionPlan;
        if (parsed.tasks && Array.isArray(parsed.tasks)) {
          return parsed;
        }
      } catch {
        // JSON parsing failed, fall through to default
      }
    }

    return this.createDefaultPlan(objective);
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

      if (readyTasks.length === 0 && summary.inProgress === 0) {
        break; // All done or deadlocked
      }

      if (readyTasks.length === 0) {
        // Wait for in-progress tasks
        await this.sleep(1000);
        continue;
      }

      // Run ready tasks in parallel (up to concurrency limit)
      const promises = readyTasks.map(async (task) => {
        const node = taskNodeMap.get(task.id);
        if (!node) return;

        // Spawn the appropriate agent for this task
        const agent = this.spawnAgent(node.assignTo as AgentRole, this.getCTOId());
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
          this.taskManager.failTask(task.id, errMsg);
          results.set(task.id, `FAILED: ${errMsg}`);
        }
      });

      await Promise.all(promises);
    }

    return results;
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
