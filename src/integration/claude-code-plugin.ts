/**
 * Claude Code Plugin Integration.
 *
 * Generates the .claude/agents/ directory structure so that the Agente Orchestrator
 * agents can be used from within Claude Code via the Task tool.
 *
 * Claude Code expects .md files in .claude/agents/ where the file content
 * IS the agent's system prompt (no YAML frontmatter).
 */

import { writeFileSync, mkdirSync, existsSync, unlinkSync } from 'fs';
import { join } from 'path';
import { ROLE_TEMPLATES } from '../config/roles.js';

const AGENT_DIR = '.claude/agents';

/**
 * Generate the agent markdown file content.
 * Claude Code reads the entire file as the agent prompt.
 * The filename becomes the agent name.
 */
function generateAgentMarkdown(
  name: string,
  description: string,
  systemPrompt: string,
): string {
  return `# ${name}

${description}

${systemPrompt}
`;
}

export function installAgents(projectDir: string): string[] {
  const agentDir = join(projectDir, AGENT_DIR);

  if (!existsSync(agentDir)) {
    mkdirSync(agentDir, { recursive: true });
  }

  const installedFiles: string[] = [];

  for (const [role, template] of Object.entries(ROLE_TEMPLATES)) {
    const filename = `agente-${role}.md`;
    const filepath = join(agentDir, filename);

    const content = generateAgentMarkdown(
      `Agente ${template.name}`,
      template.description,
      template.systemPrompt,
    );

    writeFileSync(filepath, content, 'utf-8');
    installedFiles.push(filepath);
  }

  return installedFiles;
}

export function uninstallAgents(projectDir: string): string[] {
  const agentDir = join(projectDir, AGENT_DIR);
  const removedFiles: string[] = [];

  if (!existsSync(agentDir)) return removedFiles;

  for (const role of Object.keys(ROLE_TEMPLATES)) {
    const filename = `agente-${role}.md`;
    const filepath = join(agentDir, filename);

    if (existsSync(filepath)) {
      unlinkSync(filepath);
      removedFiles.push(filepath);
    }
  }

  return removedFiles;
}

/**
 * Generate agents JSON for programmatic use with the Claude Agent SDK.
 *
 * Usage with SDK:
 *   import { query } from '@anthropic-ai/claude-agent-sdk';
 *   const agents = JSON.parse(agentsJson);
 *   for await (const msg of query({ prompt: '...', options: { agents } })) { ... }
 */
export function generateAgentsJSON(): string {
  const agents: Record<string, {
    description: string;
    prompt: string;
    model: string;
  }> = {};

  for (const [role, template] of Object.entries(ROLE_TEMPLATES)) {
    agents[`agente-${role}`] = {
      description: `${template.description} Use proactively for ${role} tasks.`,
      prompt: template.systemPrompt,
      model: template.model,
    };
  }

  return JSON.stringify(agents, null, 2);
}
