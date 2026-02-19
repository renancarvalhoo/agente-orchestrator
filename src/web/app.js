/**
 * Agente Orchestrator — Web Dashboard Client
 * Connects via WebSocket for real-time updates.
 * Shows the agent hierarchy, tasks, and live output.
 *
 * Security: all dynamic values are escaped via escapeHtml() or textContent.
 * UX: scroll preservation, reconnect backoff, disconnect banner, tab title updates.
 */

// ─── State ───────────────────────────────────────────────────────────

let ws = null;
let state = {
  isRunning: false,
  phase: null,
  agents: [],
  tasks: [],
  hierarchy: {},
  taskSummary: { total: 0, pending: 0, inProgress: 0, completed: 0, failed: 0, blocked: 0 },
  agentStats: { total: 0, active: 0, completed: 0, failed: 0, idle: 0 },
  eventLog: [],
  teamConfig: null,
  startTime: null,
};

let selectedAgentId = null;
let startTimeDate = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_DELAY = 30000;

// ─── WebSocket Connection ────────────────────────────────────────────

function connect() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${location.host}`);

  ws.onopen = () => {
    reconnectAttempts = 0;
    document.getElementById('footerWs').textContent = 'connected';
    document.getElementById('footerWs').style.color = 'var(--success)';
    hideDisconnectBanner();
  };

  ws.onclose = () => {
    document.getElementById('footerWs').textContent = 'disconnected';
    document.getElementById('footerWs').style.color = 'var(--danger)';
    showDisconnectBanner();

    // Exponential backoff: 2s, 4s, 8s, 16s, cap at 30s
    reconnectAttempts++;
    const delay = Math.min(Math.pow(2, reconnectAttempts) * 1000, MAX_RECONNECT_DELAY);
    setTimeout(connect, delay);
  };

  ws.onerror = () => {
    ws.close();
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      handleMessage(msg);
    } catch (e) {
      console.error('Failed to parse message:', e);
    }
  };
}

function showDisconnectBanner() {
  let banner = document.getElementById('disconnectBanner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'disconnectBanner';
    banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:1000;padding:8px 16px;background:#d29922;color:#0d1117;text-align:center;font-weight:700;font-size:12px;letter-spacing:1px;';
    banner.textContent = 'CONNECTION LOST — Reconnecting...';
    document.body.prepend(banner);
  }
}

function hideDisconnectBanner() {
  const banner = document.getElementById('disconnectBanner');
  if (banner) banner.remove();
}

function handleMessage(msg) {
  switch (msg.type) {
    case 'init':
    case 'state':
      state = { ...state, ...msg.data };
      if (state.startTime) startTimeDate = new Date(state.startTime);
      render();
      updateTabTitle();
      break;

    case 'event':
      state.eventLog.push(msg.data);
      if (state.eventLog.length > 200) state.eventLog = state.eventLog.slice(-200);
      renderEventLog();
      break;

    case 'agentDetail':
      renderAgentDetail(msg.data);
      break;
  }
}

function updateTabTitle() {
  const s = state.agentStats || {};
  if (state.isRunning) {
    document.title = `[RUNNING] Agente Orchestrator (${s.active || 0} active)`;
  } else if (s.completed > 0) {
    document.title = `[DONE] Agente Orchestrator`;
  } else {
    document.title = 'Agente Orchestrator';
  }
}

// ─── Rendering ───────────────────────────────────────────────────────

function render() {
  renderHeader();
  renderPhaseBar();
  renderAgentTree();
  renderTaskPanel();
  renderEventLog();
  renderFooter();

  // Refresh selected agent if open
  if (selectedAgentId) {
    requestAgentDetail(selectedAgentId);
  }
}

function renderHeader() {
  const obj = state.teamConfig?.objective ?? 'Waiting for objective...';
  const team = state.teamConfig?.name ?? 'No team active';

  document.getElementById('objective').textContent = obj;
  document.getElementById('teamInfo').textContent = `Team: ${team} | Max agents: ${state.teamConfig?.maxConcurrentAgents ?? 0}`;

  const badge = document.getElementById('statusBadge');
  badge.textContent = state.isRunning ? 'RUNNING' : (state.agentStats.completed > 0 ? 'COMPLETED' : 'OFFLINE');
  badge.className = 'status-badge' + (state.isRunning ? ' running' : (state.agentStats.completed > 0 ? ' completed' : ''));
}

function renderPhaseBar() {
  const phase = state.phase;
  const dotsEl = document.getElementById('phaseDots');
  const labelEl = document.getElementById('phaseLabel');

  if (!phase) {
    dotsEl.innerHTML = '';
    labelEl.textContent = state.isRunning ? 'Initializing...' : 'Waiting to start';
    return;
  }

  let dots = '';
  for (let i = 0; i < phase.total; i++) {
    let cls = 'phase-dot';
    if (i < phase.number - 1) cls += ' completed';
    else if (i === phase.number - 1) cls += ' active';
    dots += `<div class="${cls}"></div>`;
  }
  dotsEl.innerHTML = dots;
  labelEl.textContent = `Phase ${phase.number}/${phase.total}: ${phase.name} — ${phase.description}`;
}

function renderAgentTree() {
  const container = document.getElementById('agentTree');
  const countEl = document.getElementById('agentCount');

  if (!state.agents || state.agents.length === 0) {
    container.innerHTML = '<div class="empty-state">Waiting for agents to spawn...</div>';
    countEl.textContent = '0 agents';
    return;
  }

  countEl.textContent = `${state.agents.length} agents`;

  // Find root (no parent)
  const root = state.agents.find(a => !a.parentId);
  if (!root) {
    container.innerHTML = '<div class="empty-state">No root agent found</div>';
    return;
  }

  container.innerHTML = renderAgentNode(root);

  // Bind click handlers via event delegation (no inline onclick — prevents XSS)
  container.querySelectorAll('.agent-node[data-agent-id]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      selectAgent(el.dataset.agentId);
    });
  });
}

function renderAgentNode(agent) {
  const statusIcons = {
    idle: '○', running: '⟳', completed: '✓', failed: '✗', waiting: '◌'
  };

  const tierIcons = { executive: '◈', manager: '◇', specialist: '◆' };

  const icon = statusIcons[agent.status] || '○';
  const tierIcon = tierIcons[agent.tier] || '◆';
  const isSelected = selectedAgentId === agent.id;
  const elapsed = agent.startedAt ? formatElapsed(new Date(agent.startedAt), agent.completedAt ? new Date(agent.completedAt) : null) : '';
  const spinnerClass = agent.status === 'running' ? ' spinner' : '';

  let html = `<div class="agent-node tier-${escapeAttr(agent.tier)}${isSelected ? ' selected' : ''}" data-agent-id="${escapeAttr(agent.id)}">`;
  html += `<div class="agent-node-header">`;
  html += `<span class="agent-tier-icon">${tierIcon}</span>`;
  html += `<span class="agent-name">${escapeHtml(agent.name)}</span>`;
  html += `<span class="agent-model ${escapeAttr(agent.model)}">${escapeHtml(agent.model)}</span>`;
  html += `<span class="agent-status status-${escapeAttr(agent.status)}"><span class="${spinnerClass}">${icon}</span> ${escapeHtml(agent.status.toUpperCase())}</span>`;
  if (elapsed) html += `<span class="agent-time">${escapeHtml(elapsed)}</span>`;
  html += `</div>`;

  if (agent.currentTask) {
    html += `<div class="agent-task-info">↳ ${escapeHtml(agent.currentTask.title)}</div>`;
  }

  html += `</div>`;

  // Render children
  const childIds = state.hierarchy[agent.id] || [];
  if (childIds.length > 0) {
    html += `<div class="agent-children">`;
    for (const childId of childIds) {
      const child = state.agents.find(a => a.id === childId);
      if (child) html += renderAgentNode(child);
    }
    html += `</div>`;
  }

  return html;
}

function renderTaskPanel() {
  const s = state.taskSummary || { total: 0, pending: 0, inProgress: 0, completed: 0, failed: 0, blocked: 0 };

  document.getElementById('taskCount').textContent = `${s.total} tasks`;

  // Progress bar
  const pct = s.total > 0 ? Math.round((s.completed / s.total) * 100) : 0;
  document.getElementById('progressFill').style.width = `${pct}%`;
  document.getElementById('progressLabel').textContent = `${pct}%`;

  // Stats
  document.getElementById('taskStats').innerHTML = `
    <div class="task-stat"><span class="dot running"></span> Running ${s.inProgress}</div>
    <div class="task-stat"><span class="dot pending"></span> Pending ${s.pending}</div>
    <div class="task-stat"><span class="dot completed"></span> Done ${s.completed}</div>
    <div class="task-stat"><span class="dot failed"></span> Failed ${s.failed}</div>
    <div class="task-stat"><span class="dot blocked"></span> Blocked ${s.blocked}</div>
  `;

  // Task list
  const listEl = document.getElementById('taskList');
  if (!state.tasks || state.tasks.length === 0) {
    listEl.innerHTML = '<div class="empty-state">No tasks yet</div>';
    return;
  }

  const statusIcons = {
    pending: '○', in_progress: '●', completed: '✓', failed: '✗', blocked: '⊘'
  };

  const statusColors = {
    pending: 'status-waiting', in_progress: 'status-running', completed: 'status-completed', failed: 'status-failed', blocked: 'status-idle'
  };

  listEl.innerHTML = state.tasks.map(t => {
    const icon = statusIcons[t.status] || '○';
    const colorCls = statusColors[t.status] || '';
    const assignee = t.assignedTo ? state.agents.find(a => a.id === t.assignedTo) : null;
    const assigneeName = assignee ? assignee.label || assignee.name : '';

    return `<div class="task-item">
      <span class="task-status-icon ${escapeAttr(colorCls)}">${icon}</span>
      <span class="task-title" title="${escapeAttr(t.description)}">${escapeHtml(t.title)}</span>
      <span class="task-priority priority-${escapeAttr(t.priority)}">${escapeHtml(t.priority)}</span>
      ${assigneeName ? `<span class="task-assignee">${escapeHtml(assigneeName)}</span>` : ''}
    </div>`;
  }).join('');
}

function renderEventLog() {
  const container = document.getElementById('eventLog');
  const countEl = document.getElementById('eventCount');

  const events = state.eventLog || [];
  countEl.textContent = `${events.length} events`;

  if (events.length === 0) {
    container.innerHTML = '<div class="empty-state">Waiting for events...</div>';
    return;
  }

  // Check if user is scrolled near the bottom before re-rendering
  const isAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 50;

  const typeIcons = {
    'agent:spawn': '▶', 'agent:complete': '✓', 'agent:error': '✗', 'agent:output': '│',
    'agent:tool': '⚙', 'task:created': '+', 'task:assigned': '→', 'task:completed': '✓',
    'task:failed': '✗', 'system:info': 'ℹ', 'system:error': '⚠', 'system:phase': '●'
  };

  const typeClasses = {
    'agent:spawn': 'type-spawn', 'agent:complete': 'type-complete', 'agent:error': 'type-error',
    'agent:output': 'type-info', 'agent:tool': 'type-info', 'task:created': 'type-task',
    'task:assigned': 'type-spawn', 'task:completed': 'type-complete', 'task:failed': 'type-error',
    'system:info': 'type-info', 'system:error': 'type-error', 'system:phase': 'type-spawn'
  };

  // Show last 30 events
  const recent = events.slice(-30);
  container.innerHTML = recent.map(e => {
    const time = new Date(e.timestamp).toLocaleTimeString();
    const icon = typeIcons[e.type] || '·';
    const cls = typeClasses[e.type] || '';
    const data = e.data || {};
    let message = '';

    switch (e.type) {
      case 'agent:spawn': message = `${data.name || data.role} spawned`; break;
      case 'agent:complete': message = `${data.role} completed`; break;
      case 'agent:error': message = `${data.role} failed: ${data.error}`; break;
      case 'agent:output': message = `${(e.agentId || '').slice(0, 6)}… ${String(data.text || '').slice(0, 60)}`; break;
      case 'task:created': message = `Task: ${data.title}`; break;
      case 'task:assigned': message = `${data.title} assigned`; break;
      case 'task:completed': message = `Task done: ${data.title}`; break;
      case 'task:failed': message = `Task failed: ${data.title}`; break;
      case 'system:info': message = data.message || ''; break;
      case 'system:error': message = data.message || ''; break;
      case 'system:phase': message = data.name || ''; break;
      default: message = JSON.stringify(data).slice(0, 80);
    }

    return `<div class="event-item ${escapeAttr(cls)}">
      <span class="event-time">${escapeHtml(time)}</span>
      <span class="event-icon">${icon}</span>
      <span class="event-message">${escapeHtml(message)}</span>
    </div>`;
  }).join('');

  // Only auto-scroll if user was already at the bottom
  if (isAtBottom) {
    container.scrollTop = container.scrollHeight;
  }
}

function renderFooter() {
  const s = state.agentStats || {};
  document.getElementById('footerAgents').textContent = s.total || 0;
  document.getElementById('footerActive').textContent = s.active || 0;
  document.getElementById('footerDone').textContent = s.completed || 0;
  document.getElementById('footerFailed').textContent = s.failed || 0;

  // Total tokens across all agents
  const totalTokens = (state.agents || []).reduce((sum, a) => sum + (a.tokensUsed || 0), 0);
  document.getElementById('footerTokens').textContent = totalTokens.toLocaleString();
}

// ─── Agent Detail ────────────────────────────────────────────────────

function selectAgent(agentId) {
  selectedAgentId = agentId;
  requestAgentDetail(agentId);

  // Update selected state in tree
  document.querySelectorAll('.agent-node').forEach(el => {
    el.classList.toggle('selected', el.dataset.agentId === agentId);
  });

  document.getElementById('agentDetailPanel').style.display = '';
}

function requestAgentDetail(agentId) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ action: 'getAgentOutput', payload: { agentId } }));
  }
}

function renderAgentDetail(agent) {
  document.getElementById('detailAgentName').textContent = `${agent.name} — ${agent.role}`;

  // Meta badges
  const meta = document.getElementById('detailMeta');
  meta.innerHTML = `
    <span class="detail-badge" style="color: var(--tier-${escapeAttr(agent.tier)}); border-color: var(--tier-${escapeAttr(agent.tier)});">
      ${escapeHtml(agent.tier.toUpperCase())}
    </span>
    <span class="detail-badge agent-model ${escapeAttr(agent.model)}">${escapeHtml(agent.model)}</span>
    <span class="detail-badge status-${escapeAttr(agent.status)}">${escapeHtml(agent.status.toUpperCase())}</span>
    ${agent.startedAt ? `<span class="detail-badge">${escapeHtml(formatElapsed(new Date(agent.startedAt), agent.completedAt ? new Date(agent.completedAt) : null))}</span>` : ''}
  `;

  // Current task
  const taskEl = document.getElementById('detailTask');
  if (agent.currentTask) {
    taskEl.style.display = '';
    taskEl.innerHTML = `
      <strong>Current Task:</strong> ${escapeHtml(agent.currentTask.title)}<br>
      <span style="color: var(--text-muted)">${escapeHtml((agent.currentTask.description || '').slice(0, 200))}</span>
    `;
  } else {
    taskEl.style.display = 'none';
  }

  // Stats
  document.getElementById('detailStats').innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Tokens Used</div>
      <div class="stat-value">${(agent.tokensUsed || 0).toLocaleString()}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Input Tokens</div>
      <div class="stat-value">${(agent.inputTokens || 0).toLocaleString()}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Output Tokens</div>
      <div class="stat-value">${(agent.outputTokens || 0).toLocaleString()}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Turns</div>
      <div class="stat-value">${agent.turnsUsed || 0}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Tool Calls</div>
      <div class="stat-value">${agent.toolCalls || 0}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Files Modified</div>
      <div class="stat-value">${(agent.filesModified || []).length}</div>
    </div>
  `;

  // Terminal output
  const termBody = document.getElementById('terminalBody');
  const output = agent.output || [];
  if (output.length === 0) {
    termBody.textContent = '(no output yet)';
  } else {
    termBody.textContent = output.join('\n');
  }
  termBody.scrollTop = termBody.scrollHeight;

  // Files modified
  const filesEl = document.getElementById('detailFiles');
  const files = agent.filesModified || [];
  if (files.length > 0) {
    filesEl.innerHTML = '<div style="font-size:11px;color:var(--text-muted);margin-bottom:4px">FILES MODIFIED</div>' +
      files.map(f => `<div class="file-item">${escapeHtml(f)}</div>`).join('');
  } else {
    filesEl.innerHTML = '';
  }

  // Error — use dedicated container to prevent accumulation
  const errorContainer = document.getElementById('detailError');
  if (agent.error) {
    errorContainer.style.display = '';
    errorContainer.textContent = `Error: ${agent.error}`;
  } else {
    errorContainer.style.display = 'none';
    errorContainer.textContent = '';
  }
}

// Close detail panel
document.getElementById('closeDetailBtn').addEventListener('click', () => {
  selectedAgentId = null;
  document.getElementById('agentDetailPanel').style.display = 'none';
  document.querySelectorAll('.agent-node').forEach(el => el.classList.remove('selected'));
});

// ─── Helpers ─────────────────────────────────────────────────────────

function formatElapsed(start, end) {
  const ms = ((end || new Date()) - start);
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return `${minutes}m${remainingSeconds}s`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h${remainingMinutes}m`;
}

function escapeHtml(s) {
  if (!s) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function escapeAttr(s) {
  if (!s) return '';
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ─── Elapsed Timer ───────────────────────────────────────────────────

setInterval(() => {
  if (startTimeDate && state.isRunning) {
    document.getElementById('elapsed').textContent = formatElapsed(startTimeDate, null);
  }
}, 1000);

// ─── Init ────────────────────────────────────────────────────────────

connect();
