/**
 * Claude Code Plugin Integration.
 *
 * Generates the .claude/agents/ directory structure so that the Agente Orchestrator
 * can be used directly from within Claude Code via the Task tool.
 *
 * When installed as a plugin, Claude Code will automatically discover these agents
 * and use them via the Task tool when appropriate.
 */

import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { join } from 'path';
import { ROLE_TEMPLATES } from '../config/roles.js';
import type { AgentRole } from '../types.js';

const AGENT_DIR = '.claude/agents';

interface AgentManifest {
  name: string;
  role: AgentRole;
  filename: string;
  description: string;
  model: string;
  tools: string[];
  systemPrompt: string;
}

function generateAgentMarkdown(manifest: AgentManifest): string {
  return `---
name: ${manifest.name}
model: ${manifest.model}
tools:
${manifest.tools.map((t) => `  - ${t}`).join('\n')}
---

# ${manifest.name}

${manifest.description}

${manifest.systemPrompt}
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

    const manifest: AgentManifest = {
      name: `Agente ${template.name}`,
      role: role as AgentRole,
      filename,
      description: template.description,
      model: template.model,
      tools: template.tools,
      systemPrompt: template.systemPrompt,
    };

    const content = generateAgentMarkdown(manifest);
    writeFileSync(filepath, content, 'utf-8');
    installedFiles.push(filepath);
  }

  return installedFiles;
}

export function uninstallAgents(projectDir: string): string[] {
  const { unlinkSync } = require('fs') as typeof import('fs');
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
 * Generate the --agents JSON flag value for the Claude CLI.
 * This allows running the full team via a single claude invocation:
 *
 *   claude --agents "$(agente agents-json)"
 */
export function generateAgentsJSON(): string {
  const agents: Record<string, {
    description: string;
    prompt: string;
    tools: string[];
    model: string;
  }> = {};

  for (const [role, template] of Object.entries(ROLE_TEMPLATES)) {
    agents[`agente-${role}`] = {
      description: `${template.description} Use proactively for ${role} tasks.`,
      prompt: template.systemPrompt,
      tools: template.tools,
      model: template.model,
    };
  }

  return JSON.stringify(agents, null, 2);
}
