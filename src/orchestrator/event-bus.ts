/**
 * Event bus for inter-agent communication and UI updates.
 * Uses EventEmitter3 for typed, high-performance event handling.
 */

import EventEmitter from 'eventemitter3';
import type { OrchestratorEvent, AgentMessage } from '../types.js';

interface EventMap {
  event: (event: OrchestratorEvent) => void;
  message: (message: AgentMessage) => void;
  shutdown: () => void;
}

class EventBus extends EventEmitter<EventMap> {
  emitAgentEvent(
    type: OrchestratorEvent['type'],
    agentId?: string,
    data?: unknown,
    taskId?: string,
  ): void {
    this.emit('event', {
      type,
      agentId,
      taskId,
      data,
      timestamp: new Date(),
    });
  }

  emitMessage(message: Omit<AgentMessage, 'timestamp'>): void {
    this.emit('message', {
      ...message,
      timestamp: new Date(),
    });
  }
}

export const eventBus = new EventBus();
