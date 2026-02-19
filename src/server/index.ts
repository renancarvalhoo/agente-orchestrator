/**
 * HTTP + WebSocket server for the Agente Orchestrator web dashboard.
 *
 * Serves the web UI and provides real-time updates via WebSocket.
 * Claude Code communicates with this server to orchestrate agents.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { OrchestratorEngine } from '../orchestrator/engine.js';
import { eventBus } from '../orchestrator/event-bus.js';
import type { OrchestratorEvent, TeamConfig, PhaseInfo } from '../types.js';
import { handleApiRequest } from './api.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export interface ServerState {
  engine: OrchestratorEngine | null;
  teamConfig: TeamConfig | null;
  phase: PhaseInfo | null;
  startTime: Date | null;
  isRunning: boolean;
  eventLog: Array<{ type: string; data: unknown; timestamp: string }>;
}

export class OrchestratorServer {
  private httpServer: ReturnType<typeof createServer>;
  private wss: WebSocketServer;
  private clients = new Set<WebSocket>();
  private state: ServerState;
  private port: number;

  constructor(port = 3000) {
    this.port = port;
    this.state = {
      engine: null,
      teamConfig: null,
      phase: null,
      startTime: null,
      isRunning: false,
      eventLog: [],
    };

    this.httpServer = createServer((req, res) => this.handleHttp(req, res));
    this.wss = new WebSocketServer({ server: this.httpServer });

    this.wss.on('connection', (ws) => {
      this.clients.add(ws);

      // Send current full state on connect
      ws.send(JSON.stringify({
        type: 'init',
        data: this.getFullState(),
      }));

      ws.on('message', (data) => {
        try {
          const msg = JSON.parse(data.toString()) as { action: string; payload?: unknown };
          this.handleWsMessage(ws, msg);
        } catch {
          // ignore malformed messages
        }
      });

      ws.on('close', () => {
        this.clients.delete(ws);
      });
    });

    // Subscribe to orchestrator events and forward to all clients
    eventBus.on('event', (event: OrchestratorEvent) => {
      const entry = {
        type: event.type,
        data: event.data,
        agentId: event.agentId,
        taskId: event.taskId,
        timestamp: event.timestamp.toISOString(),
      };

      this.state.eventLog.push(entry);
      if (this.state.eventLog.length > 200) {
        this.state.eventLog = this.state.eventLog.slice(-200);
      }

      this.broadcast({
        type: 'event',
        data: entry,
      });

      // Also broadcast updated state periodically
      this.broadcastState();
    });
  }

  async start(): Promise<void> {
    return new Promise((resolve) => {
      this.httpServer.listen(this.port, () => {
        console.log(`\n  Agente Orchestrator server running at:`);
        console.log(`  http://localhost:${this.port}\n`);
        resolve();
      });
    });
  }

  stop(): void {
    this.wss.close();
    this.httpServer.close();
  }

  getState(): ServerState {
    return this.state;
  }

  setEngine(engine: OrchestratorEngine, teamConfig: TeamConfig): void {
    this.state.engine = engine;
    this.state.teamConfig = teamConfig;
    this.state.startTime = new Date();
    this.state.isRunning = true;
    this.broadcastState();
  }

  setPhase(phase: PhaseInfo): void {
    this.state.phase = phase;
    this.broadcastState();
  }

  setRunning(running: boolean): void {
    this.state.isRunning = running;
    this.broadcastState();
  }

  private handleHttp(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? '/', `http://localhost:${this.port}`);

    // CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(200);
      res.end();
      return;
    }

    // API routes
    if (url.pathname.startsWith('/api/')) {
      handleApiRequest(req, res, url, this.state);
      return;
    }

    // Serve static web files
    if (url.pathname === '/' || url.pathname === '/index.html') {
      this.serveFile(res, 'index.html', 'text/html');
    } else if (url.pathname === '/app.css') {
      this.serveFile(res, 'app.css', 'text/css');
    } else if (url.pathname === '/app.js') {
      this.serveFile(res, 'app.js', 'application/javascript');
    } else {
      res.writeHead(404);
      res.end('Not found');
    }
  }

  private serveFile(res: ServerResponse, filename: string, contentType: string): void {
    try {
      const filePath = join(__dirname, '..', 'web', filename);
      const content = readFileSync(filePath, 'utf-8');
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end('File not found');
    }
  }

  private handleWsMessage(ws: WebSocket, msg: { action: string; payload?: unknown }): void {
    switch (msg.action) {
      case 'getState':
        ws.send(JSON.stringify({
          type: 'state',
          data: this.getFullState(),
        }));
        break;

      case 'getAgentOutput': {
        const agentId = (msg.payload as { agentId: string })?.agentId;
        if (agentId && this.state.engine) {
          const agent = this.state.engine.getAgentRunner().getAgent(agentId);
          if (agent) {
            ws.send(JSON.stringify({
              type: 'agentDetail',
              data: {
                id: agent.config.id,
                role: agent.config.role,
                name: agent.config.name,
                label: agent.config.label,
                tier: agent.config.tier,
                model: agent.config.model,
                status: agent.status,
                output: agent.output,
                currentTask: agent.currentTask ? {
                  id: agent.currentTask.id,
                  title: agent.currentTask.title,
                  description: agent.currentTask.description,
                  status: agent.currentTask.status,
                  priority: agent.currentTask.priority,
                } : null,
                tokensUsed: agent.tokensUsed,
                inputTokens: agent.inputTokens,
                outputTokens: agent.outputTokens,
                turnsUsed: agent.turnsUsed,
                toolCalls: agent.toolCalls,
                filesModified: agent.filesModified,
                startedAt: agent.startedAt?.toISOString() ?? null,
                completedAt: agent.completedAt?.toISOString() ?? null,
                error: agent.error ?? null,
              },
            }));
          }
        }
        break;
      }

      case 'run': {
        // Start orchestration from the web UI
        const payload = msg.payload as { objective: string } | undefined;
        if (payload?.objective && !this.state.isRunning) {
          ws.send(JSON.stringify({ type: 'ack', data: { action: 'run', status: 'accepted' } }));
          // The actual run is handled by the CLI/API layer
        }
        break;
      }
    }
  }

  private getFullState(): Record<string, unknown> {
    if (!this.state.engine) {
      return {
        isRunning: false,
        phase: null,
        agents: [],
        tasks: [],
        hierarchy: {},
        eventLog: this.state.eventLog.slice(-50),
        teamConfig: null,
        startTime: null,
      };
    }

    const runner = this.state.engine.getAgentRunner();
    const taskManager = this.state.engine.getTaskManager();
    const hierarchy = this.state.engine.getHierarchy();

    const agents = runner.getAllAgents().map((a) => ({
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
      inputTokens: a.inputTokens,
      outputTokens: a.outputTokens,
      turnsUsed: a.turnsUsed,
      toolCalls: a.toolCalls,
      filesModified: a.filesModified,
      startedAt: a.startedAt?.toISOString() ?? null,
      completedAt: a.completedAt?.toISOString() ?? null,
      error: a.error ?? null,
      outputPreview: a.output.slice(-3),
    }));

    const tasks = taskManager.getAllTasks().map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      status: t.status,
      priority: t.priority,
      assignedTo: t.assignedTo ?? null,
      blockedBy: t.blockedBy,
      result: t.result ? t.result.slice(0, 500) : null,
      createdAt: t.createdAt.toISOString(),
      startedAt: t.startedAt?.toISOString() ?? null,
      completedAt: t.completedAt?.toISOString() ?? null,
    }));

    const hierarchyObj: Record<string, string[]> = {};
    for (const [key, value] of hierarchy.entries()) {
      hierarchyObj[key] = value;
    }

    return {
      isRunning: this.state.isRunning,
      phase: this.state.phase,
      agents,
      tasks,
      hierarchy: hierarchyObj,
      taskSummary: taskManager.getSummary(),
      agentStats: runner.getStats(),
      eventLog: this.state.eventLog.slice(-50),
      teamConfig: this.state.teamConfig ? {
        name: this.state.teamConfig.name,
        objective: this.state.teamConfig.objective,
        maxConcurrentAgents: this.state.teamConfig.maxConcurrentAgents,
      } : null,
      startTime: this.state.startTime?.toISOString() ?? null,
    };
  }

  private broadcast(msg: unknown): void {
    const data = JSON.stringify(msg);
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    }
  }

  private lastBroadcast = 0;
  private broadcastState(): void {
    const now = Date.now();
    if (now - this.lastBroadcast < 500) return; // Throttle to 2 updates/sec
    this.lastBroadcast = now;

    this.broadcast({
      type: 'state',
      data: this.getFullState(),
    });
  }
}
