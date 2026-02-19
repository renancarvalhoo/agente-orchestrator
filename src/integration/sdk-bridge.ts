/**
 * SDK Bridge — programmatic interface for using Agente Orchestrator
 * from within other tools, scripts, or the Claude Agent SDK.
 *
 * Example usage with the Claude Agent SDK:
 *
 * ```typescript
 * import { query } from '@anthropic-ai/claude-agent-sdk';
 * import { createTeamAgents } from 'agente-orchestrator';
 *
 * const agents = createTeamAgents();
 *
 * for await (const msg of query({
 *   prompt: 'Build a REST API with authentication',
 *   options: {
 *     agents,
 *     allowedTools: ['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep', 'Task'],
 *   },
 * })) {
 *   console.log(msg);
 * }
 * ```
 */

import { ROLE_TEMPLATES } from '../config/roles.js';

interface AgentDefinition {
  description: string;
  prompt: string;
  tools: string[];
  model: 'opus' | 'sonnet' | 'haiku';
}

/**
 * Creates agent definitions compatible with the Claude Agent SDK's `agents` option.
 * These can be passed directly to query() or ClaudeSDKClient.
 */
export function createTeamAgents(options?: {
  roles?: string[];
  modelOverride?: 'opus' | 'sonnet' | 'haiku';
}): Record<string, AgentDefinition> {
  const agents: Record<string, AgentDefinition> = {};
  const selectedRoles = options?.roles ?? Object.keys(ROLE_TEMPLATES);

  for (const role of selectedRoles) {
    const template = ROLE_TEMPLATES[role as keyof typeof ROLE_TEMPLATES];
    if (!template) continue;

    agents[`agente-${role}`] = {
      description: template.description,
      prompt: template.systemPrompt,
      tools: template.tools,
      model: options?.modelOverride ?? template.model,
    };
  }

  return agents;
}

/**
 * Creates a minimal team with just the essential roles.
 * Useful for smaller tasks that don't need the full team.
 */
export function createMinimalTeam(): Record<string, AgentDefinition> {
  return createTeamAgents({
    roles: ['developer', 'architect', 'code-reviewer'],
  });
}

/**
 * Creates a research-focused team.
 */
export function createResearchTeam(): Record<string, AgentDefinition> {
  return createTeamAgents({
    roles: ['researcher', 'architect'],
  });
}

/**
 * Creates a QA-focused team.
 */
export function createQATeam(): Record<string, AgentDefinition> {
  return createTeamAgents({
    roles: ['tester', 'uat', 'code-reviewer'],
  });
}
