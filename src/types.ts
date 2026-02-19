/**
 * Core type definitions for the Agente Orchestrator.
 */

export type AgentStatus = 'idle' | 'running' | 'completed' | 'failed' | 'waiting';

export type AgentRole =
  | 'cto'
  | 'tech-lead'
  | 'qa-lead'
  | 'research-lead'
  | 'developer'
  | 'architect'
  | 'tester'
  | 'researcher'
  | 'uat'
  | 'code-reviewer';

export type AgentTier = 'executive' | 'manager' | 'specialist';

export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'blocked';

export type TaskPriority = 'critical' | 'high' | 'medium' | 'low';

/** Maps short model names to full Claude model IDs */
export const MODEL_IDS: Record<string, string> = {
  opus: 'claude-opus-4-6',
  sonnet: 'claude-sonnet-4-5-20250929',
  haiku: 'claude-haiku-4-5-20251001',
};

export interface AgentConfig {
  id: string;
  role: AgentRole;
  tier: AgentTier;
  name: string;
  label: string;
  description: string;
  systemPrompt: string;
  tools: string[];
  model: 'opus' | 'sonnet' | 'haiku';
  parentId?: string;
  maxTurns?: number;
}

export interface AgentState {
  config: AgentConfig;
  status: AgentStatus;
  currentTask?: Task;
  output: string[];
  startedAt?: Date;
  completedAt?: Date;
  tokensUsed: number;
  inputTokens: number;
  outputTokens: number;
  turnsUsed: number;
  toolCalls: number;
  filesModified: string[];
  error?: string;
  /** Reference to spawned child process for cleanup */
  childProcess?: import('child_process').ChildProcess;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignedTo?: string;
  createdBy: string;
  blockedBy: string[];
  subtasks: string[];
  result?: string;
  createdAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  /** Number of retry attempts so far */
  retryCount?: number;
}

export interface TeamConfig {
  name: string;
  objective: string;
  workingDirectory: string;
  agents: AgentConfig[];
  maxConcurrentAgents: number;
  maxBudgetUsd?: number;
  /** Max retries per task for transient failures (default 2) */
  maxRetries?: number;
}

export interface OrchestratorEvent {
  type:
    | 'agent:spawn'
    | 'agent:status'
    | 'agent:output'
    | 'agent:complete'
    | 'agent:error'
    | 'agent:tool'
    | 'task:created'
    | 'task:assigned'
    | 'task:completed'
    | 'task:failed'
    | 'system:info'
    | 'system:error'
    | 'system:phase';
  agentId?: string;
  taskId?: string;
  data: unknown;
  timestamp: Date;
}

export interface AgentMessage {
  from: string;
  to: string;
  content: string;
  type: 'task' | 'result' | 'feedback' | 'question' | 'status';
  timestamp: Date;
}

export interface PlanNode {
  taskId: string;
  title: string;
  assignTo: string; // validated at runtime against VALID_ROLES
  dependencies: string[];
  priority: TaskPriority;
  description: string;
}

export interface ExecutionPlan {
  objective: string;
  tasks: PlanNode[];
  estimatedAgents: number;
}

export interface PhaseInfo {
  name: string;
  description: string;
  number: number;
  total: number;
}

/** All valid agent role strings for runtime validation */
export const VALID_ROLES: ReadonlySet<string> = new Set<string>([
  'cto', 'tech-lead', 'qa-lead', 'research-lead',
  'developer', 'architect', 'tester', 'researcher', 'uat', 'code-reviewer',
]);
