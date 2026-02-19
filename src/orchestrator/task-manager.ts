/**
 * Task Manager — handles task lifecycle, decomposition, and dependency tracking.
 * Tasks form a DAG (directed acyclic graph) with blockedBy relationships.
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
    };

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

    return true;
  }

  isUnblocked(taskId: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;

    return task.blockedBy.every((depId) => {
      const dep = this.tasks.get(depId);
      return dep?.status === 'completed';
    });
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

  getNextAvailableTask(agentId: string): Task | undefined {
    return Array.from(this.tasks.values()).find(
      (t) =>
        t.status === 'pending' &&
        !t.assignedTo &&
        this.isUnblocked(t.id) &&
        (t.createdBy === agentId || !t.createdBy),
    );
  }

  getReadyTasks(): Task[] {
    return Array.from(this.tasks.values()).filter(
      (t) => t.status === 'pending' && this.isUnblocked(t.id),
    );
  }

  getAllTasks(): Task[] {
    return Array.from(this.tasks.values());
  }

  loadPlan(plan: ExecutionPlan, createdBy: string): Task[] {
    const idMap = new Map<string, string>();
    const createdTasks: Task[] = [];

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
      task.blockedBy = node.dependencies
        .map((depId) => idMap.get(depId))
        .filter((id): id is string => id !== undefined);
    }

    return createdTasks;
  }

  getSummary(): {
    total: number;
    pending: number;
    inProgress: number;
    completed: number;
    failed: number;
    blocked: number;
  } {
    const tasks = Array.from(this.tasks.values());
    return {
      total: tasks.length,
      pending: tasks.filter((t) => t.status === 'pending' && this.isUnblocked(t.id)).length,
      inProgress: tasks.filter((t) => t.status === 'in_progress').length,
      completed: tasks.filter((t) => t.status === 'completed').length,
      failed: tasks.filter((t) => t.status === 'failed').length,
      blocked: tasks.filter((t) => t.status === 'pending' && !this.isUnblocked(t.id)).length,
    };
  }
}
