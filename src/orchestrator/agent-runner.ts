/**
 * Agent Runner — spawns and manages Claude Agent SDK instances.
 * Each agent runs as an independent subprocess via the SDK's query() function.
 */

import type { AgentConfig, AgentState, Task } from '../types.js';
import { eventBus } from './event-bus.js';

export class AgentRunner {
  private agents = new Map<string, AgentState>();
  private activeCount = 0;
  private maxConcurrent: number;

  constructor(maxConcurrent = 5) {
    this.maxConcurrent = maxConcurrent;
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

  async runAgent(agentId: string, task: Task, workingDirectory: string): Promise<string> {
    const state = this.agents.get(agentId);
    if (!state) throw new Error(`Agent ${agentId} not found`);
    if (this.activeCount >= this.maxConcurrent) {
      throw new Error(
        `Max concurrent agents (${this.maxConcurrent}) reached. Wait for an agent to finish.`,
      );
    }

    state.status = 'running';
    state.currentTask = task;
    state.startedAt = new Date();
    state.output = [];
    state.turnsUsed = 0;
    state.toolCalls = 0;
    state.filesModified = [];
    this.activeCount++;

    eventBus.emitAgentEvent('agent:spawn', agentId, {
      role: state.config.role,
      name: state.config.name,
      task: task.title,
    });

    try {
      const result = await this.executeWithSDK(state, task, workingDirectory);

      state.status = 'completed';
      state.completedAt = new Date();
      this.activeCount--;

      eventBus.emitAgentEvent('agent:complete', agentId, {
        role: state.config.role,
        result: result.slice(0, 500),
      });

      return result;
    } catch (error) {
      state.status = 'failed';
      state.error = error instanceof Error ? error.message : String(error);
      state.completedAt = new Date();
      this.activeCount--;

      eventBus.emitAgentEvent('agent:error', agentId, {
        role: state.config.role,
        error: state.error,
      });

      throw error;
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
          allowedTools: state.config.tools,
          model: state.config.model,
          maxTurns: state.config.maxTurns ?? 50,
          systemPrompt: state.config.systemPrompt,
          cwd: workingDirectory,
        },
      })) {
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

        // Track token usage
        if (msg.type === 'result' && typeof msg.usage === 'object' && msg.usage !== null) {
          const usage = msg.usage as Record<string, number>;
          state.tokensUsed = (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0);
          state.inputTokens = usage.input_tokens ?? 0;
          state.outputTokens = usage.output_tokens ?? 0;
        }
      }
    } catch {
      // Fallback: use claude CLI directly via subprocess
      const result = await this.executeWithCLI(state, task, workingDirectory);
      return result;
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

    return new Promise((resolve, reject) => {
      const args = [
        '-p', prompt,
        '--output-format', 'text',
        '--model', state.config.model,
        '--allowedTools', state.config.tools.join(','),
      ];

      if (state.config.maxTurns) {
        args.push('--max-turns', String(state.config.maxTurns));
      }

      const proc = spawn('claude', args, {
        cwd: workingDirectory,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env },
      });

      const chunks: string[] = [];

      proc.stdout?.on('data', (data: Buffer) => {
        const text = data.toString();
        chunks.push(text);
        state.output.push(text);
        state.turnsUsed++;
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
        if (code === 0) {
          resolve(chunks.join(''));
        } else {
          reject(new Error(`Claude CLI exited with code ${code}`));
        }
      });

      proc.on('error', (err) => {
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

  getActiveCount(): number {
    return this.activeCount;
  }

  getStats(): {
    total: number;
    active: number;
    completed: number;
    failed: number;
    idle: number;
  } {
    const agents = Array.from(this.agents.values());
    return {
      total: agents.length,
      active: agents.filter((a) => a.status === 'running').length,
      completed: agents.filter((a) => a.status === 'completed').length,
      failed: agents.filter((a) => a.status === 'failed').length,
      idle: agents.filter((a) => a.status === 'idle').length,
    };
  }
}
