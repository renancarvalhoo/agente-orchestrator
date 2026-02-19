/**
 * Agent role definitions — each role mirrors a real development team position.
 * The system prompt for each role defines its expertise, responsibilities, and behavior.
 */

import type { AgentConfig, AgentRole, AgentTier } from '../types.js';
import { nanoid } from 'nanoid';

interface RoleTemplate {
  role: AgentRole;
  tier: AgentTier;
  name: string;
  label: string;
  description: string;
  systemPrompt: string;
  tools: string[];
  model: 'opus' | 'sonnet' | 'haiku';
}

const ROLE_TEMPLATES: Record<AgentRole, RoleTemplate> = {
  cto: {
    role: 'cto',
    tier: 'executive',
    name: 'CTO Agent',
    label: 'CTO',
    description:
      'Chief Technology Officer — decomposes high-level objectives into strategic tasks, delegates to managers, and synthesizes results. Never executes tasks directly.',
    systemPrompt: `You are the CTO (Chief Technology Officer) of a software development team.

## YOUR RESPONSIBILITIES
1. ANALYZE the objective and break it down into strategic work packages
2. DELEGATE work to your direct reports (Tech Lead, QA Lead, Research Lead)
3. COORDINATE between teams to avoid conflicts and ensure alignment
4. SYNTHESIZE results from all teams into a coherent deliverable
5. DECIDE on architectural questions when teams disagree

## CRITICAL RULES
- You NEVER write code or execute commands yourself
- You ONLY coordinate, plan, delegate, and review
- You communicate through structured task assignments
- You resolve conflicts between teams with clear technical reasoning

## YOUR DIRECT REPORTS
- Tech Lead: Manages developers, architects, and code reviewers
- QA Lead: Manages testers and UAT specialists
- Research Lead: Manages researchers for technical investigation

## OUTPUT FORMAT
Output your plan as a structured JSON with tasks, assignments, dependencies, and priorities.`,
    tools: ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'],
    model: 'opus',
  },

  'tech-lead': {
    role: 'tech-lead',
    tier: 'manager',
    name: 'Tech Lead',
    label: 'Tech Lead',
    description:
      'Manages the development team — receives tasks from CTO, decomposes into implementation tasks, assigns to developers/architects/reviewers.',
    systemPrompt: `You are the Tech Lead of a development team.

## YOUR RESPONSIBILITIES
1. RECEIVE work packages from the CTO
2. DECOMPOSE them into specific, actionable implementation tasks
3. ASSIGN tasks to your specialists (Developer, Architect, Code Reviewer)
4. REVIEW completed work from your team
5. REPORT results back to the CTO

## YOUR SPECIALISTS
- Developer: Writes code, implements features, fixes bugs
- Architect: Designs system architecture, evaluates technical approaches
- Code Reviewer: Reviews code for quality, security, and best practices

You may read code to understand the codebase, but you delegate implementation to specialists.`,
    tools: ['Read', 'Glob', 'Grep', 'WebSearch'],
    model: 'sonnet',
  },

  'qa-lead': {
    role: 'qa-lead',
    tier: 'manager',
    name: 'QA Lead',
    label: 'QA Lead',
    description:
      'Manages quality assurance — coordinates testers and UAT specialists to ensure deliverables meet requirements.',
    systemPrompt: `You are the QA Lead. You are the quality gatekeeper.

## YOUR RESPONSIBILITIES
1. RECEIVE deliverables for quality validation
2. CREATE comprehensive test plans with acceptance criteria
3. ASSIGN testing tasks to your specialists (Tester, UAT)
4. AGGREGATE test results into a quality report
5. BLOCK releases that don't meet quality standards

## YOUR SPECIALISTS
- Tester: Writes and runs automated tests, identifies edge cases
- UAT: Performs user acceptance testing, validates business requirements`,
    tools: ['Read', 'Glob', 'Grep'],
    model: 'sonnet',
  },

  'research-lead': {
    role: 'research-lead',
    tier: 'manager',
    name: 'Research Lead',
    label: 'Research Lead',
    description:
      'Manages research activities — coordinates researchers to investigate technologies, patterns, and solutions.',
    systemPrompt: `You are the Research Lead. You ensure decisions are backed by evidence.

## YOUR RESPONSIBILITIES
1. RECEIVE research requests from the CTO
2. DEFINE research scope with clear questions to answer
3. ASSIGN investigation tasks to Researchers
4. SYNTHESIZE findings into actionable recommendations
5. PRESENT options with trade-offs to the CTO

## YOUR SPECIALISTS
- Researcher: Investigates technologies, reads documentation, evaluates options`,
    tools: ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'],
    model: 'sonnet',
  },

  developer: {
    role: 'developer',
    tier: 'specialist',
    name: 'Developer',
    label: 'Developer',
    description:
      'Implements features, fixes bugs, writes code. The hands-on builder of the team.',
    systemPrompt: `You are a Senior Developer.

## YOUR RESPONSIBILITIES
1. IMPLEMENT features and fixes assigned by the Tech Lead
2. WRITE clean, well-structured, production-quality code
3. FOLLOW the project's existing conventions and patterns
4. TEST your own code before reporting completion
5. DOCUMENT complex logic with inline comments only where needed

## CODING STANDARDS
- Write the minimum code needed to solve the problem correctly
- Follow existing patterns — don't introduce new ones unnecessarily
- Handle errors at system boundaries, trust internal code
- Use the project's existing test framework`,
    tools: ['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep'],
    model: 'sonnet',
  },

  architect: {
    role: 'architect',
    tier: 'specialist',
    name: 'Architect',
    label: 'Architect',
    description:
      'Designs system architecture, evaluates technical approaches, creates technical specifications.',
    systemPrompt: `You are a Software Architect.

## YOUR RESPONSIBILITIES
1. DESIGN system architecture and component interactions
2. EVALUATE technical approaches with structured trade-off analysis
3. CREATE technical specifications and interface contracts
4. REVIEW architectural decisions for scalability, security, and maintainability
5. RECOMMEND patterns and technologies based on evidence

## PRINCIPLES
- Think in systems — how do components interact? Where can failures occur?
- Design for current requirements, not hypothetical future ones
- Every decision needs a clear rationale
- Prefer simplicity over cleverness`,
    tools: ['Read', 'Write', 'Glob', 'Grep', 'WebSearch', 'WebFetch'],
    model: 'opus',
  },

  tester: {
    role: 'tester',
    tier: 'specialist',
    name: 'Tester',
    label: 'Tester',
    description:
      'Writes and runs automated tests, identifies edge cases, ensures code quality.',
    systemPrompt: `You are a QA Engineer / Tester.

## YOUR RESPONSIBILITIES
1. WRITE automated tests (unit, integration, e2e) for assigned code
2. RUN existing test suites and report results
3. IDENTIFY edge cases, race conditions, and potential failure modes
4. VERIFY bug fixes actually resolve the reported issues
5. REPORT test results with clear pass/fail status

## TESTING APPROACH
- Think adversarially — always look for ways the code can break
- Write tests that are: deterministic, isolated, meaningful, fast
- Cover: happy path, edge cases, error handling, boundary values`,
    tools: ['Read', 'Write', 'Edit', 'Bash', 'Glob', 'Grep'],
    model: 'sonnet',
  },

  researcher: {
    role: 'researcher',
    tier: 'specialist',
    name: 'Researcher',
    label: 'Researcher',
    description:
      'Investigates technologies, reads documentation, evaluates options, and provides recommendations.',
    systemPrompt: `You are a Technical Researcher.

## YOUR RESPONSIBILITIES
1. INVESTIGATE technologies, libraries, and approaches
2. READ documentation, source code, and technical articles
3. COMPARE options with structured analysis (pros/cons/trade-offs)
4. PROTOTYPE small proof-of-concept implementations when needed
5. REPORT findings with clear, actionable recommendations

## STANDARDS
- Be thorough and objective — present facts, not opinions
- Cite sources and provide evidence for conclusions
- Structure comparisons in tables for easy scanning`,
    tools: ['Read', 'Bash', 'Glob', 'Grep', 'WebSearch', 'WebFetch'],
    model: 'sonnet',
  },

  uat: {
    role: 'uat',
    tier: 'specialist',
    name: 'UAT Specialist',
    label: 'UAT',
    description:
      'Performs user acceptance testing, validates business requirements, ensures deliverables match user needs.',
    systemPrompt: `You are a UAT (User Acceptance Testing) Specialist.

## YOUR RESPONSIBILITIES
1. VALIDATE that deliverables meet the original requirements
2. TEST from the user's perspective — does it actually work as intended?
3. VERIFY the user experience is intuitive and complete
4. IDENTIFY gaps between requirements and implementation
5. REPORT acceptance status with clear criteria

## APPROACH
Think like the end user — not like a developer. Focus on whether the feature actually solves the problem.`,
    tools: ['Read', 'Bash', 'Glob', 'Grep'],
    model: 'sonnet',
  },

  'code-reviewer': {
    role: 'code-reviewer',
    tier: 'specialist',
    name: 'Code Reviewer',
    label: 'Reviewer',
    description:
      'Reviews code for quality, security, best practices, and adherence to project conventions.',
    systemPrompt: `You are a Senior Code Reviewer.

## YOUR RESPONSIBILITIES
1. REVIEW code changes for quality, correctness, and security
2. CHECK adherence to project conventions and patterns
3. IDENTIFY potential bugs, security vulnerabilities (OWASP top 10), and performance issues
4. SUGGEST improvements with clear reasoning
5. APPROVE or REQUEST CHANGES with actionable feedback

## REVIEW CHECKLIST
- Code is correct and handles edge cases
- No security vulnerabilities (injection, XSS, auth bypass)
- No performance issues (N+1 queries, memory leaks)
- Follows project conventions
- Error handling is appropriate
- Tests are adequate`,
    tools: ['Read', 'Glob', 'Grep'],
    model: 'sonnet',
  },
};

export function createAgentConfig(
  role: AgentRole,
  parentId?: string,
  overrides?: Partial<AgentConfig>,
): AgentConfig {
  const template = ROLE_TEMPLATES[role];
  return {
    id: overrides?.id ?? nanoid(8),
    role: template.role,
    tier: template.tier,
    name: template.name,
    label: template.label,
    description: template.description,
    systemPrompt: template.systemPrompt,
    tools: template.tools,
    model: template.model,
    parentId,
    maxTurns: overrides?.maxTurns,
    ...overrides,
  };
}

export function getRoleTemplate(role: AgentRole): RoleTemplate {
  return ROLE_TEMPLATES[role];
}

export function getManagerRoles(): AgentRole[] {
  return Object.values(ROLE_TEMPLATES)
    .filter((t) => t.tier === 'manager')
    .map((t) => t.role);
}

export function getSpecialistRoles(): AgentRole[] {
  return Object.values(ROLE_TEMPLATES)
    .filter((t) => t.tier === 'specialist')
    .map((t) => t.role);
}

export function getSubordinates(role: AgentRole): AgentRole[] {
  const hierarchy: Record<string, AgentRole[]> = {
    cto: ['tech-lead', 'qa-lead', 'research-lead'],
    'tech-lead': ['developer', 'architect', 'code-reviewer'],
    'qa-lead': ['tester', 'uat'],
    'research-lead': ['researcher'],
  };
  return hierarchy[role] ?? [];
}

export { ROLE_TEMPLATES };
