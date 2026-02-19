/**
 * Agent Runner — spawns and manages Claude Agent SDK instances.
 * Each agent runs as an independent subprocess via the SDK's query() function.
 *
 * Key improvements:
 * - Semaphore-based concurrency (queues instead of throwing)
 * - Proper SDK options (model IDs, permissionMode, tools)
 * - CLI fallback with correct flags and system prompt
 * - AbortController support for cancellation
 * - Separate handling of SDK import errors vs runtime errors
 */

import type { AgentConfig, AgentState, Task } from '../types.js';
import { MODEL_IDS } from '../types.js';
import { eventBus } from './event-bus.js';

export class AgentRunner {
  private agents = new Map<string, AgentState>();
  private maxConcurrent: number;
  private abortController: AbortController | null = null;

  // Semaphore for concurrency control
  private activeCount = 0;
  private waitQueue: Array<{ resolve: () => void }> = [];

  constructor(maxConcurrent = 5) {
    this.maxConcurrent = maxConcurrent;
    this.abortController = new AbortController();
  }

  registerAgent(config: AgentConfig): void {
    this.agents.set(config.id, {
      config,
      status: 'idle',
      output: [],
      tokensUsed: 0,
      inputTokens: 0,
      outputTokens: 0,
      turnsUsed: 0,
      toolCalls: 0,
      filesModified: [],
    });
  }

  getAgent(agentId: string): AgentState | undefined {
    return this.agents.get(agentId);
  }

  getAllAgents(): AgentState[] {
    return Array.from(this.agents.values());
  }

  getAgentsByParent(parentId: string): AgentState[] {
    return Array.from(this.agents.values()).filter(
      (a) => a.config.parentId === parentId,
    );
  }

  /** Acquire a concurrency slot, waiting if all slots are taken */
  private async acquireSlot(): Promise<void> {
    if (this.activeCount < this.maxConcurrent) {
      this.activeCount++;
      return;
    }
    // Wait for a slot to open
    return new Promise<void>((resolve) => {
      this.waitQueue.push({ resolve });
    });
  }

  /** Release a concurrency slot and wake the next waiter */
  private releaseSlot(): void {
    const next = this.waitQueue.shift();
    if (next) {
      // Hand the slot directly to the next waiter (activeCount stays the same)
      next.resolve();
    } else {
      this.activeCount--;
    }
  }

  async runAgent(agentId: string, task: Task, workingDirectory: string): Promise<string> {
    const state = this.agents.get(agentId);
    if (!state) throw new Error(`Agent ${agentId} not found`);

    // Wait for a concurrency slot
    await this.acquireSlot();

    // Check abort after waiting
    if (this.abortController?.signal.aborted) {
      this.releaseSlot();
      throw new Error('Orchestration was aborted');
    }

    state.status = 'running';
    state.currentTask = task;
    state.startedAt = new Date();
    state.output = [];
    state.turnsUsed = 0;
    state.toolCalls = 0;
    state.filesModified = [];

    eventBus.emitAgentEvent('agent:status', agentId, {
      role: state.config.role,
      name: state.config.name,
      task: task.title,
      status: 'running',
    });

    try {
      const result = await this.executeWithSDK(state, task, workingDirectory);

      state.status = 'completed';
      state.completedAt = new Date();

      eventBus.emitAgentEvent('agent:complete', agentId, {
        role: state.config.role,
        result: result.slice(0, 500),
      });

      return result;
    } catch (error) {
      state.status = 'failed';
      state.error = error instanceof Error ? error.message : String(error);
      state.completedAt = new Date();

      eventBus.emitAgentEvent('agent:error', agentId, {
        role: state.config.role,
        error: state.error,
      });

      throw error;
    } finally {
      this.releaseSlot();
    }
  }

  private async executeWithSDK(
    state: AgentState,
    task: Task,
    workingDirectory: string,
  ): Promise<string> {
    const prompt = this.buildPrompt(state.config, task);
    const outputChunks: string[] = [];

    try {
      // Dynamic import to handle cases where SDK is not installed
      const { query } = await import('@anthropic-ai/claude-agent-sdk');

      for await (const message of query({
        prompt,
        options: {
          // Use 'tools' to restrict available tools (not allowedTools which only controls prompts)
          allowedTools: state.config.tools,
          model: state.config.model,
          maxTurns: state.config.maxTurns ?? 50,
          systemPrompt: state.config.systemPrompt,
          cwd: workingDirectory,
          permissionMode: 'acceptEdits',
        },
      })) {
        // Check abort
        if (this.abortController?.signal.aborted) {
          throw new Error('Orchestration was aborted');
        }

        const msg = message as Record<string, unknown>;
        if (msg.type === 'assistant' && msg.message) {
          const assistantMsg = msg.message as Record<string, unknown>;
          if (Array.isArray(assistantMsg.content)) {
            for (const block of assistantMsg.content) {
              const b = block as Record<string, unknown>;
              if (b.type === 'text' && typeof b.text === 'string') {
                outputChunks.push(b.text);
                state.output.push(b.text);
                eventBus.emitAgentEvent('agent:output', state.config.id, {
                  text: b.text.slice(0, 200),
                });
              }
              if (b.type === 'tool_use') {
                state.toolCalls++;
                const toolName = b.name as string;
                eventBus.emitAgentEvent('agent:tool', state.config.id, {
                  tool: toolName,
                });

                // Track file modifications
                if (['Write', 'Edit'].includes(toolName) && typeof b.input === 'object' && b.input !== null) {
                  const input = b.input as Record<string, unknown>;
                  const filePath = input.file_path as string | undefined;
                  if (filePath && !state.filesModified.includes(filePath)) {
                    state.filesModified.push(filePath);
                  }
                }
              }
            }
          }
          state.turnsUsed++;
        }

        // Track token usage from result message
        if (msg.type === 'result') {
          if (typeof msg.usage === 'object' && msg.usage !== null) {
            const usage = msg.usage as Record<string, number>;
            state.inputTokens = usage.input_tokens ?? 0;
            state.outputTokens = usage.output_tokens ?? 0;
            state.tokensUsed = state.inputTokens + state.outputTokens;
          }
          // Use SDK's turn count if available
          if (typeof msg.num_turns === 'number') {
            state.turnsUsed = msg.num_turns;
          }
          // Check for SDK-level errors
          if (typeof msg.subtype === 'string' && msg.subtype.startsWith('error_')) {
            const errMsg = `SDK error: ${msg.subtype}`;
            eventBus.emitAgentEvent('agent:error', state.config.id, { error: errMsg });
          }
        }
      }
    } catch (err: unknown) {
      // Only fall back to CLI for MODULE_NOT_FOUND (SDK not installed)
      // Propagate all other errors (auth, rate limit, budget, etc.)
      const error = err as { code?: string; message?: string };
      if (error.code === 'ERR_MODULE_NOT_FOUND' || error.code === 'MODULE_NOT_FOUND' ||
          (error.message && error.message.includes('Cannot find package'))) {
        eventBus.emitAgentEvent('system:info', state.config.id, {
          message: `SDK not available, falling back to CLI for ${state.config.role}`,
        });
        // Reset tracking state before CLI fallback
        state.output = [];
        state.turnsUsed = 0;
        state.toolCalls = 0;
        state.filesModified = [];
        const result = await this.executeWithCLI(state, task, workingDirectory);
        return result;
      }
      throw err;
    }

    return outputChunks.join('\n');
  }

  private async executeWithCLI(
    state: AgentState,
    task: Task,
    workingDirectory: string,
  ): Promise<string> {
    const { spawn } = await import('child_process');
    const prompt = this.buildPrompt(state.config, task);
    const modelId = MODEL_IDS[state.config.model] ?? state.config.model;

    return new Promise((resolve, reject) => {
      const args = [
        '-p', prompt,
        '--output-format', 'text',
        '--model', modelId,
        '--verbose',
      ];

      // Pass system prompt
      if (state.config.systemPrompt) {
        args.push('--system-prompt', state.config.systemPrompt);
      }

      // Pass allowed tools
      if (state.config.tools.length > 0) {
        args.push('--allowedTools', state.config.tools.join(','));
      }

      if (state.config.maxTurns) {
        args.push('--max-turns', String(state.config.maxTurns));
      }

      const proc = spawn('claude', args, {
        cwd: workingDirectory,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env },
      });

      // Store process reference for cleanup
      state.childProcess = proc;

      const chunks: string[] = [];

      // Timeout: kill process after 10 minutes
      const timeout = setTimeout(() => {
        proc.kill('SIGTERM');
        reject(new Error(`Agent ${state.config.role} timed out after 10 minutes`));
      }, 10 * 60 * 1000);

      // Handle abort
      const onAbort = () => {
        proc.kill('SIGTERM');
        reject(new Error('Orchestration was aborted'));
      };
      this.abortController?.signal.addEventListener('abort', onAbort, { once: true });

      proc.stdout?.on('data', (data: Buffer) => {
        const text = data.toString();
        chunks.push(text);
        state.output.push(text);
        // Don't increment turnsUsed on every chunk — it's meaningless for stream data
        eventBus.emitAgentEvent('agent:output', state.config.id, {
          text: text.slice(0, 200),
        });
      });

      proc.stderr?.on('data', (data: Buffer) => {
        const text = data.toString();
        eventBus.emitAgentEvent('agent:output', state.config.id, {
          text: `[stderr] ${text.slice(0, 200)}`,
        });
      });

      proc.on('close', (code) => {
        clearTimeout(timeout);
        this.abortController?.signal.removeEventListener('abort', onAbort);
        state.childProcess = undefined;

        if (code === 0) {
          // Set turnsUsed to 1 for CLI mode (we can't accurately count turns from stream chunks)
          state.turnsUsed = 1;
          resolve(chunks.join(''));
        } else {
          reject(new Error(`Claude CLI exited with code ${code}`));
        }
      });

      proc.on('error', (err) => {
        clearTimeout(timeout);
        this.abortController?.signal.removeEventListener('abort', onAbort);
        state.childProcess = undefined;
        reject(new Error(`Failed to spawn claude CLI: ${err.message}`));
      });
    });
  }

  private buildPrompt(config: AgentConfig, task: Task): string {
    return `# Task: ${task.title}

## Priority: ${task.priority}

## Description
${task.description}

## Your Role
You are the ${config.name} (${config.role}).
${config.description}

## Instructions
Complete the task described above. Be thorough but concise.
When you are done, provide a clear summary of what you accomplished.`;
  }

  /** Abort all running agents and clean up child processes */
  abort(): void {
    this.abortController?.abort();
    // Kill all active child processes
    for (const state of this.agents.values()) {
      if (state.childProcess) {
        state.childProcess.kill('SIGTERM');
        state.childProcess = undefined;
      }
    }
    // Reject all waiting tasks
    for (const waiter of this.waitQueue) {
      waiter.resolve(); // they'll check abort signal
    }
    this.waitQueue = [];
  }

  getActiveCount(): number {
    return this.activeCount;
  }

  getStats(): {
    total: number;
    active: number;
    completed: number;
    failed: number;
    idle: number;
    totalTokens: number;
  } {
    const agents = Array.from(this.agents.values());
    return {
      total: agents.length,
      active: agents.filter((a) => a.status === 'running').length,
      completed: agents.filter((a) => a.status === 'completed').length,
      failed: agents.filter((a) => a.status === 'failed').length,
      idle: agents.filter((a) => a.status === 'idle').length,
      totalTokens: agents.reduce((sum, a) => sum + a.tokensUsed, 0),
    };
  }
}
