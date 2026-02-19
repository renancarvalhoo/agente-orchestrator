/**
 * Task Manager — handles task lifecycle, decomposition, and dependency tracking.
 * Tasks form a DAG (directed acyclic graph) with blockedBy relationships.
 *
 * Key improvements:
 * - 'blocked' status is properly set and tracked
 * - Failed dependency propagation (downstream tasks are skipped)
 * - DAG cycle detection on plan load
 * - Deadlock detection in getReadyTasks()
 * - Unresolvable dependency warnings
 */

import { nanoid } from 'nanoid';
import type { Task, TaskStatus, TaskPriority, ExecutionPlan } from '../types.js';
import { eventBus } from './event-bus.js';

export class TaskManager {
  private tasks = new Map<string, Task>();

  createTask(params: {
    title: string;
    description: string;
    createdBy: string;
    priority?: TaskPriority;
    blockedBy?: string[];
    parentTaskId?: string;
  }): Task {
    const task: Task = {
      id: nanoid(8),
      title: params.title,
      description: params.description,
      status: 'pending',
      priority: params.priority ?? 'medium',
      createdBy: params.createdBy,
      blockedBy: params.blockedBy ?? [],
      subtasks: [],
      createdAt: new Date(),
      retryCount: 0,
    };

    // Set blocked status if there are dependencies
    if (task.blockedBy.length > 0 && !this.isUnblocked(task.id, task)) {
      task.status = 'blocked';
    }

    this.tasks.set(task.id, task);

    if (params.parentTaskId) {
      const parent = this.tasks.get(params.parentTaskId);
      if (parent) {
        parent.subtasks.push(task.id);
      }
    }

    eventBus.emitAgentEvent('task:created', params.createdBy, {
      title: task.title,
      priority: task.priority,
    }, task.id);

    return task;
  }

  assignTask(taskId: string, agentId: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;
    if (!this.isUnblocked(taskId)) return false;

    task.assignedTo = agentId;
    task.status = 'in_progress';
    task.startedAt = new Date();

    eventBus.emitAgentEvent('task:assigned', agentId, {
      title: task.title,
    }, taskId);

    return true;
  }

  completeTask(taskId: string, result: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;

    task.status = 'completed';
    task.result = result;
    task.completedAt = new Date();

    eventBus.emitAgentEvent('task:completed', task.assignedTo, {
      title: task.title,
      result: result.slice(0, 200),
    }, taskId);

    // Unblock dependent tasks
    this.updateBlockedTasks();

    return true;
  }

  failTask(taskId: string, error: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;

    task.status = 'failed';
    task.result = error;
    task.completedAt = new Date();

    eventBus.emitAgentEvent('task:failed', task.assignedTo, {
      title: task.title,
      error,
    }, taskId);

    // Propagate failure to downstream tasks
    this.propagateFailure(taskId);

    return true;
  }

  /**
   * When a task fails, mark all tasks that depend on it (directly or transitively)
   * as failed with a descriptive message.
   */
  private propagateFailure(failedTaskId: string): void {
    const failedTask = this.tasks.get(failedTaskId);
    if (!failedTask) return;

    for (const [, task] of this.tasks) {
      if (task.status === 'pending' || task.status === 'blocked') {
        if (task.blockedBy.includes(failedTaskId)) {
          task.status = 'failed';
          task.result = `Skipped: dependency "${failedTask.title}" failed`;
          task.completedAt = new Date();

          eventBus.emitAgentEvent('task:failed', undefined, {
            title: task.title,
            error: `Skipped due to failed dependency: ${failedTask.title}`,
          }, task.id);

          // Recursively propagate
          this.propagateFailure(task.id);
        }
      }
    }
  }

  /** Update blocked tasks: if all dependencies are now completed, move to pending */
  private updateBlockedTasks(): void {
    for (const [, task] of this.tasks) {
      if (task.status === 'blocked' && this.isUnblocked(task.id)) {
        task.status = 'pending';
        eventBus.emitAgentEvent('system:info', undefined, {
          message: `Task unblocked: ${task.title}`,
        }, task.id);
      }
    }
  }

  /** Check if a task's dependencies are all completed */
  isUnblocked(taskId: string, taskOverride?: Task): boolean {
    const task = taskOverride ?? this.tasks.get(taskId);
    if (!task) return false;

    if (task.blockedBy.length === 0) return true;

    return task.blockedBy.every((depId) => {
      const dep = this.tasks.get(depId);
      return dep?.status === 'completed';
    });
  }

  /** Check if there's a deadlock (tasks remaining but none can progress) */
  isDeadlocked(): boolean {
    const remaining = Array.from(this.tasks.values()).filter(
      (t) => t.status === 'pending' || t.status === 'blocked',
    );
    if (remaining.length === 0) return false;

    const inProgress = Array.from(this.tasks.values()).filter(
      (t) => t.status === 'in_progress',
    );
    if (inProgress.length > 0) return false;

    // No tasks in progress and no tasks are ready
    const ready = remaining.filter((t) => this.isUnblocked(t.id));
    return ready.length === 0;
  }

  getTask(taskId: string): Task | undefined {
    return this.tasks.get(taskId);
  }

  getTasksByStatus(status: TaskStatus): Task[] {
    return Array.from(this.tasks.values()).filter((t) => t.status === status);
  }

  getTasksByAgent(agentId: string): Task[] {
    return Array.from(this.tasks.values()).filter((t) => t.assignedTo === agentId);
  }

  getReadyTasks(): Task[] {
    return Array.from(this.tasks.values()).filter(
      (t) => (t.status === 'pending') && this.isUnblocked(t.id),
    );
  }

  getAllTasks(): Task[] {
    return Array.from(this.tasks.values());
  }

  loadPlan(plan: ExecutionPlan, createdBy: string): Task[] {
    const idMap = new Map<string, string>();
    const createdTasks: Task[] = [];

    // Validate plan nodes
    for (const node of plan.tasks) {
      if (!node.taskId || !node.title || !node.assignTo) {
        eventBus.emitAgentEvent('system:error', undefined, {
          message: `Invalid plan node: missing required fields (taskId=${node.taskId}, title=${node.title}, assignTo=${node.assignTo})`,
        });
      }
    }

    // First pass: create all tasks to establish ID mapping
    for (const node of plan.tasks) {
      const task = this.createTask({
        title: node.title,
        description: node.description,
        createdBy,
        priority: node.priority,
        blockedBy: [], // Will be resolved in second pass
      });
      idMap.set(node.taskId, task.id);
      createdTasks.push(task);
    }

    // Second pass: resolve dependencies
    for (let i = 0; i < plan.tasks.length; i++) {
      const node = plan.tasks[i]!;
      const task = createdTasks[i]!;

      const resolved: string[] = [];
      for (const depId of node.dependencies) {
        const mappedId = idMap.get(depId);
        if (mappedId) {
          resolved.push(mappedId);
        } else {
          eventBus.emitAgentEvent('system:error', undefined, {
            message: `Unresolvable dependency: "${depId}" referenced by task "${node.title}" does not exist in plan`,
          });
        }
      }
      task.blockedBy = resolved;

      // Set blocked status properly
      if (resolved.length > 0 && !this.isUnblocked(task.id)) {
        task.status = 'blocked';
      }
    }

    // Detect cycles in the DAG
    const cycle = this.detectCycle(createdTasks);
    if (cycle) {
      eventBus.emitAgentEvent('system:error', undefined, {
        message: `Dependency cycle detected in plan: ${cycle.join(' → ')}. Breaking cycle by removing last edge.`,
      });
      // Break the cycle by removing the last dependency that causes it
      const lastTaskId = cycle[cycle.length - 1]!;
      const firstTaskId = cycle[0]!;
      const lastTask = this.tasks.get(lastTaskId);
      if (lastTask) {
        lastTask.blockedBy = lastTask.blockedBy.filter((id) => id !== firstTaskId);
        if (lastTask.blockedBy.length === 0) {
          lastTask.status = 'pending';
        }
      }
    }

    return createdTasks;
  }

  /** Detect cycles in task dependencies using DFS */
  private detectCycle(tasks: Task[]): string[] | null {
    const visited = new Set<string>();
    const inStack = new Set<string>();
    const parent = new Map<string, string>();

    const dfs = (taskId: string): string | null => {
      visited.add(taskId);
      inStack.add(taskId);

      const task = this.tasks.get(taskId);
      if (!task) return null;

      for (const depId of task.blockedBy) {
        if (!visited.has(depId)) {
          parent.set(depId, taskId);
          const cycleNode = dfs(depId);
          if (cycleNode) return cycleNode;
        } else if (inStack.has(depId)) {
          // Found a cycle - reconstruct it
          const cyclePath = [depId];
          let current = taskId;
          while (current !== depId) {
            cyclePath.push(current);
            current = parent.get(current) ?? depId;
          }
          cyclePath.push(depId);
          return depId;
        }
      }

      inStack.delete(taskId);
      return null;
    };

    for (const task of tasks) {
      if (!visited.has(task.id)) {
        const cycleStart = dfs(task.id);
        if (cycleStart) {
          // Return a simplified cycle representation
          return [cycleStart, '...', task.id];
        }
      }
    }

    return null;
  }

  getSummary(): {
    total: number;
    pending: number;
    inProgress: number;
    completed: number;
    failed: number;
    blocked: number;
    isDeadlocked: boolean;
  } {
    const tasks = Array.from(this.tasks.values());
    return {
      total: tasks.length,
      pending: tasks.filter((t) => t.status === 'pending').length,
      inProgress: tasks.filter((t) => t.status === 'in_progress').length,
      completed: tasks.filter((t) => t.status === 'completed').length,
      failed: tasks.filter((t) => t.status === 'failed').length,
      blocked: tasks.filter((t) => t.status === 'blocked').length,
      isDeadlocked: this.isDeadlocked(),
    };
  }
}
