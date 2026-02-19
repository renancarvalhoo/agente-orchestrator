/**
 * REST API for the Agente Orchestrator server.
 * Provides endpoints for querying state and controlling the orchestrator.
 */

import type { IncomingMessage, ServerResponse } from 'http';
import type { ServerState } from './index.js';

export function handleApiRequest(
  _req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  state: ServerState,
): void {
  const path = url.pathname.replace('/api/', '');

  switch (path) {
    case 'status':
      handleStatus(res, state);
      break;
    case 'agents':
      handleAgents(res, state);
      break;
    case 'agents/detail':
      handleAgentDetail(res, url, state);
      break;
    case 'tasks':
      handleTasks(res, state);
      break;
    case 'events':
      handleEvents(res, state);
      break;
    case 'health':
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }));
      break;
    default:
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
  }
}

function handleStatus(res: ServerResponse, state: ServerState): void {
  const data: Record<string, unknown> = {
    isRunning: state.isRunning,
    phase: state.phase,
    startTime: state.startTime?.toISOString() ?? null,
    teamConfig: state.teamConfig ? {
      name: state.teamConfig.name,
      objective: state.teamConfig.objective,
    } : null,
  };

  if (state.engine) {
    data.taskSummary = state.engine.getTaskManager().getSummary();
    data.agentStats = state.engine.getAgentRunner().getStats();
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function handleAgents(res: ServerResponse, state: ServerState): void {
  if (!state.engine) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([]));
    return;
  }

  const agents = state.engine.getAgentRunner().getAllAgents().map((a) => ({
    id: a.config.id,
    role: a.config.role,
    name: a.config.name,
    label: a.config.label,
    tier: a.config.tier,
    model: a.config.model,
    status: a.status,
    parentId: a.config.parentId ?? null,
    currentTask: a.currentTask ? { id: a.currentTask.id, title: a.currentTask.title } : null,
    tokensUsed: a.tokensUsed,
    turnsUsed: a.turnsUsed,
    toolCalls: a.toolCalls,
    startedAt: a.startedAt?.toISOString() ?? null,
    completedAt: a.completedAt?.toISOString() ?? null,
    error: a.error ?? null,
  }));

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(agents));
}

function handleAgentDetail(res: ServerResponse, url: URL, state: ServerState): void {
  const agentId = url.searchParams.get('id');
  if (!agentId || !state.engine) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Agent not found' }));
    return;
  }

  const agent = state.engine.getAgentRunner().getAgent(agentId);
  if (!agent) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Agent not found' }));
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    id: agent.config.id,
    role: agent.config.role,
    name: agent.config.name,
    label: agent.config.label,
    tier: agent.config.tier,
    model: agent.config.model,
    description: agent.config.description,
    status: agent.status,
    output: agent.output,
    currentTask: agent.currentTask,
    tokensUsed: agent.tokensUsed,
    inputTokens: agent.inputTokens,
    outputTokens: agent.outputTokens,
    turnsUsed: agent.turnsUsed,
    toolCalls: agent.toolCalls,
    filesModified: agent.filesModified,
    startedAt: agent.startedAt?.toISOString() ?? null,
    completedAt: agent.completedAt?.toISOString() ?? null,
    error: agent.error ?? null,
  }));
}

function handleTasks(res: ServerResponse, state: ServerState): void {
  if (!state.engine) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([]));
    return;
  }

  const tasks = state.engine.getTaskManager().getAllTasks().map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    assignedTo: t.assignedTo ?? null,
    blockedBy: t.blockedBy,
    result: t.result ? t.result.slice(0, 1000) : null,
    createdAt: t.createdAt.toISOString(),
    startedAt: t.startedAt?.toISOString() ?? null,
    completedAt: t.completedAt?.toISOString() ?? null,
  }));

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(tasks));
}

function handleEvents(res: ServerResponse, state: ServerState): void {
  const limit = 50;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(state.eventLog.slice(-limit)));
}
