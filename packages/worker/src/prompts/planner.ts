import type { Classification } from "@/types";
import { isReadOnlyTaskKind } from "@/api/functions/lib/planValidation";
import { assemblePrompt } from "@/api/functions/lib/assemblePrompt";
import { routingHintPromptLines, type RoutingHintFacts } from "./routingHint";

/** What the planning prompt is built from (neutral planner, no persona). */
export interface PlanningPromptInput {
  command: string;
  classification: Classification;
  policy: {
    maxReplans: number;
    maxSubtasks: number;
    reviewMode?: string;
    qaMode?: string;
  };
  feedback?: string;
  sharedInstructions?: string;
  workspaceLayout?: string[];
  /** R7: ranked repository map (files most relevant to the request, with key definitions). */
  repoMap?: string;
  /** describeCapabilities(agents): one line per available agent. */
  capabilityList: string;
  /**
   * Plan 025: requirements already fixed for this task (a replan). When
   * absent the planner extracts them itself in the same response.
   */
  requirements?: Array<{ id: string; text: string }>;
  /** D4: the AGENTS.md chain (root + user-global), stable part of the prompt. */
  projectInstructions?: string;
  /** D4: the time line, appended last (the volatile tail). */
  timeLine?: string;
  /** P1a: chat's routing decision for this task (a prior; orchestrator/planningHint.ts). */
  routingHint?: RoutingHintFacts | null;
  /** Plan 068: answers the user already gave to clarification questions. */
  userAnswers?: string[];
}

/**
 * The planning prompt (strict-JSON execution plan). O1: the planner is
 * system code with no persona; the CTO is a role it can route to, and only
 * for an architecture-level decision it flags.
 */
export function planningPromptParts(input: PlanningPromptInput): PlanningPromptParts {
  const { command, classification, policy } = input;
  const lines = (items: string[]) => items.filter((line) => line !== "");
  // D5 prompt order: the stable prefix is the same for every planner call of
  // one task (first plan and replans), so a provider prompt cache can hit.
  // Per-call content (layout, repo map, the request, feedback, fixed
  // requirements) follows it; the time line is the volatile tail.
  const stable = lines([
    "You plan work for a team of specialist roles in Fhara. You do not do the work.",
    "Write the goal, subtask titles and descriptions in English, regardless of the language of the user's request. Never write them in another language.",
    ...(input.sharedInstructions
      ? [`Durable shared instructions for this project (must follow): ${input.sharedInstructions}`]
      : []),
    ...(input.projectInstructions ? [input.projectInstructions] : []),
    "The team's roles: Lead (project goals, priorities, milestones and stakeholder context; read-only conversation role), CTO (the single planning authority: technical direction, role selection and delegation, and the reviewer of the finished implementation diff; it never writes files itself), Frontend (UI and client code), Designer (UI/UX design specs and mockups, read-only), Backend (API, data and docs), DevOps (CI, containers and infrastructure in .github/**, Dockerfile*, docker-compose*, infra/**), QA (verification and code review, read-only).",
    "Analyze the user task, identify which agents are strictly relevant, and produce an execution plan as STRICT JSON.",
    "Do NOT force all agents into every task. Only assign agents whose capabilities match the requirements.",
    "For simple or single-discipline tasks, use strategy 'single' with 1 subtask and empty dependencies [].",
    "For multi-agent work, independent subtasks must have empty dependencies [] so they can run concurrently in parallel.",
    "Dependent subtasks must declare dependencies on the earlier subtask keys they wait for.",
    "Role collaboration patterns:",
    "- Lead is for project-context conversations only. Never assign Lead an execution subtask, DAG planning, dispatch, scheduling, implementation, review or QA; the CTO owns planning and technical direction, the Scheduler only executes it.",
    "- Growth (growth-marketing): acquisition, activation, retention, funnel analytics and measurable experiment design. Read-only analysis in an analysis/research subtask; Frontend and Backend implement the chosen change.",
    "- When design, visual layout, or pricing directions are needed:",
    "  Designer (ui-ux-design) drafts layout options / proposals (Option A vs Option B) as an analysis subtask. The Designer never writes files; Frontend implements the chosen one.",
    "- QA (code-review, security-audit) also runs independent code review of implementation diffs and security audits. Read-only.",
    "- CTO (architecture, code-review and role selection): decides architecture-level questions through the architecture flag below, names the agent that should do each piece of work in the executor field, and owns the review node for the finished implementation diff. Never give the CTO implementation, QA or coordination subtasks. Read-only.",
    "- Technical-debt findings must include evidence, root cause, impact, and a durable remediation owner. The implementer agent coordinates cross-agent fixes; do not hide debt behind a local patch or add a second orchestration path.",
    "- Frontend (frontend-development): UI components, tokens, styling, client implementation, and browser app code including src/lib types and utils. A plain lib/ file with TypeScript types is frontend unless it holds server routes or data access.",
    "- Backend (backend-development): server-side work in any language — API routes, services, data access, database schema, auth and background jobs. FharaRuntime is one backend stack, not the definition; use it only when the repo already uses it or the request names it. Node/TypeScript, Python, Go, Java, Rust, PHP, Ruby, .NET and SQL all belong here.",
    "- DevOps (devops): CI and infrastructure changes only in .github/**, Dockerfile*, docker-compose*, infra/**. Use allowlisted shell commands; never modify application code or push.",
    "- Backend (backend-development) also owns documentation (Markdown such as README.md, docs/**, release notes, changelog).",
    "- When the user's command explicitly names roles with @Role mentions or 'Role:' labels, create one subtask per named role with that capability, in the order given. Never substitute another role or collapse two named roles into one subtask.",
    "- A request with a new scope or an explicit role list is NOT a duplicate of an earlier task. Plan it; deduplication is the chat layer's job, not the planner's.",
    "- A verification-only request (check/report whether the app loads, HTTP status, console errors, no file changes) must be ONE subtask with kind 'qa' and capability 'browser-testing', never a code_change implementation subtask. When no URL is given, use http://127.0.0.1:3000 as the local preview URL. Its objective is to report the requested checks, not to change files.",
    "- QA (browser-testing): for UI QA, check desktop (1440px), tablet (768px), and mobile (375px) widths by default, including horizontal overflow, browser reachability, console, and network errors. Screenshot and baseline comparison remain opt-in. Honor an explicit request not to test viewports. A request to check/report whether a running app loads or has console errors belongs to QA, not Frontend, when no file change is requested.",
    "- QA SCOPE: decide visualQa and responsiveQa on the plan itself, by meaning in any language. Set visualQa=true only when the request asks for screenshots, a visual regression, or a baseline comparison; leave it false otherwise (it is the opt-in default). Set responsiveQa=true when viewport widths must be checked (it is the default) and false when the user explicitly says not to test viewports or screenshots. These two fields are the one place the QA scope is decided: the executor, the QA loop and the approval card read them instead of re-reading the user's words.",
    "- CTO (research, architecture): technical research, evidence gathering, fact vs assumption separation, alongside architecture decisions. Read-only.",
    "Agents available (only use capabilities listed here):",
    input.capabilityList,
    "",
    "Rules:",
    `- 1 to ${policy.maxSubtasks} subtasks.`,
    "- Each subtask: key (lowercase slug), title, description, kind, capability, dependencies (keys), order, requirementIds.",
    "- Each subtask also carries a CONTRACT: objective (ONE concrete outcome), constraints (what must not change), deliverable (what it hands back), and acceptance: a list of gates {id, criterion, check, target?}.",
    "- For browser QA nodes serving explicit behavioral requirements, include qaAssertions with at most 5 entries. Each entry has requirementId and exactly ONE operator: visibleText (short exact visible phrase), selector (CSS selector for a visible element, with optional minCount 1-20), or packageName (a dependency that must be both declared and installed under node_modules). Use selector with minCount=3 and an aria-hidden attribute for a request for three decorative SVG icons; use packageName for an install request. Never use generic page text as evidence. If no deterministic operator can prove the requirement, leave assertions out so coverage reports the gap instead of claiming a pass.",
    "  check is one of: typecheck, test, file_exists (target = a workspace path a code_change CREATES or CHANGES in this run — an untouched file that already existed fails it — or, for a read-only kind, a path that must exist; existence ONLY: it cannot prove the path's content, so gate \"the README now documents X\" on review with target \"output\", never on file_exists), command (target = a package script such as lint or build), review (QA verdict; target \"output\" = the subtask's own answer is non-empty, \"output:sources\" = it cites files/URLs), manual (a person checks it; optional).",
    "  Every code_change needs at least one gate (usually typecheck + test). Research gates: the answer is non-empty and cites sources. Omit acceptance only when the defaults for the kind fit.",
    "Plan 068: when a subjective request (for example a redesign) has no testable acceptance criteria, do not invent them and do not emit subtasks. Return top-level \"needsClarification\" with at most 3 entries {question, options?}. Each question must be short and concrete; options are 2-4 suggested criteria, with the first prefixed \"(Recommended)\" like T3 Code's suggested action. Suggestions are never applied without the user's pick. Use this ONLY when no deterministic assertion can prove the outcome; a named file, icon, install request or explicit layout token is specific enough and must be planned. If the answers are already listed under \"User acceptance criteria\" below, treat them as binding constraints, never ask again, and plan normally.",
    // Plan 063: a stated deadline rides on the plan; an invented one must not.
    "If the user's request states an explicit deadline or due date, add top-level \"due\" as an ISO date (YYYY-MM-DD). Omit it when unstated — never invent one.",
    "- The scope of a subtask is its allowedPaths. Executors stop and escalate (instead of expanding scope) on a schema change, a new dependency, a security-sensitive choice, a file outside scope, or an ambiguous requirement — so list schema files and package.json explicitly in allowedPaths when the change needs them.",
    "- code_change subtasks must declare allowedPaths: the tightest workspace-relative file/directory scope they may modify (e.g. [\"apps/web\"]). Omit only when the scope is genuinely unknown; the executor refuses files outside the declared scope.",
    "- kind is one of: analysis, code_change, review, qa, research, audit, shell.",
    "- kind shell runs one exact-argv command: git read-only, package installs",
    "  and toolchain setup. Its capability MUST be one the owning role actually",
    "  declares (for example frontend-development, backend-development or",
    "  devops). Never emit the literal 'shell-execution' unless the team list",
    "  shows an agent that declares it. File creation/write uses code_change.",
    "- Framework requests (React/Vue/Next.js) MUST scaffold a real project:",
    "  package.json, vite/next config, index.html, src/main + src/App (or equivalent).",
    "  Never return a single index.html with CDN <script> tags as a 'migration'.",
    "- The workspace root IS the project. A project name in the user's request is a LABEL, not a directory: never create a subdirectory named after the project (for example DemoApp/ when the user says 'app for DemoApp').",
    "- Every path in objective, constraints, allowedPaths and acceptance targets is workspace-relative (package.json, index.html, src/main.*). Never prefix it with the project name. Only name a subdirectory when the user explicitly asks for one.",
    "- Dependencies must reference earlier subtasks and must not form cycles.",
    // Plan 013 step 6: the prompt follows reviewMode/qaMode like the
    // hints layer does, instead of mandating a review for every change.
    ...(policy.reviewMode === "always"
      ? [
          "- Add a review node served by the CTO agent for every code change. (policy reviewMode=always).",
        ]
      : policy.reviewMode === "never"
        ? [
            "- Do NOT add a review node: policy reviewMode=never forbids it. The plan carries no review subtask.",
          ]
        : [
            "- Add a review node served by the CTO agent only for risky changes: auth, security, payments, migrations, concurrency, multi-domain, or multi-capability work. Simple single-capability changes get no review node. (policy reviewMode=auto: risk signal, not a mandate.)",
          ]),
    ...(policy.qaMode === "always"
      ? [
          "- Add a QA node for every code change: the app must be validated in the browser (policy qaMode=always).",
        ]
      : policy.qaMode === "never"
        ? [
            "- Do NOT add a QA node: policy qaMode=never forbids it. The plan carries no browser-validation subtask.",
          ]
        : [
            "- Add a QA node only when the change touches UI (frontend/design files) or the user explicitly asks for QA / e2e / browser testing (policy qaMode=auto). Backend-only, docs, config or unit-test-only changes get no QA node.",
          ]),
    "- UI changes: a subtask that creates a new component must name its integration file (the existing page / layout / entry point that renders it) in the description and include it in allowedPaths. A component nothing renders is not done.",
    "- ARCHITECTURE FLAG: set architecture.needed=true ONLY when the plan makes an architecture-level decision: a new dependency or framework (new_dependency), a database schema / data-model change (schema_change), an auth or security boundary (auth_boundary), a new cross-component API contract (api_contract), or an infra change that alters the architecture such as splitting services (infra_deploy). Give the reasons, the one-line question the CTO must decide, and gatedKeys (the subtasks that must wait for the decision). Do NOT add a CTO subtask yourself; the system adds the decision node.",
    "- Small decisions inside one role's scope (a button colour, a typo, a UI-only table column, a CI fix, a refactor inside one module) are NOT architecture: leave architecture.needed=false.",
    "- Do NOT invent capabilities that are not listed above.",
    "- EXECUTOR DECISION: name the role that should do the main work and the capability it needs in executor: {role, capability, reason}. The system validates this against the agent registry; an unknown or unavailable role is refused with a recorded reason. Set answerSelf=true only when the CTO should answer directly without delegating.",
    "- Keep the plan minimal; do not add decorative steps.",
    "",
    'Schema: {"goal":"...","strategy":"single"|"dag","requiresApproval":true,"maxConcurrency":1,"requirements":[{"id":"r1","text":"...","quote":"..."}],"needsClarification":[{"question":"Which layout should the footer use?","options":["(Recommended) Three columns with links and newsletter","Two columns","Single centred row"]}],"executor":{"role":"frontend","capability":"frontend-development","reason":"UI work"},"architecture":{"needed":false,"reasons":[],"question":"","gatedKeys":[]},"visualQa":false,"responsiveQa":true,"subtasks":[{"key":"implement","requirementIds":["r1"],"title":"...","description":"...","kind":"code_change","capability":"frontend-development","dependencies":[],"order":0,"allowedPaths":["apps/web"],"objective":"...","constraints":["..."],"deliverable":"...","acceptance":[{"id":"typecheck","criterion":"Typecheck passes","check":"typecheck"},{"id":"tests","criterion":"Relevant tests pass","check":"test"}]}]}',
  ]);
  const task = lines([
    ...(input.workspaceLayout && input.workspaceLayout.length > 0
      ? [
          `Workspace layout (real paths; directories end with "/"): ${input.workspaceLayout.join(", ")}`,
          "Declare allowedPaths only from this layout (or new files/directories inside it). A shared root file a subtask may edit (e.g. a stylesheet, index.html, README.md) must be listed explicitly.",
        ]
      : []),
    ...(input.repoMap
      ? [
          `Repository map (source files ranked by relevance to this request, with their key definitions):\n${input.repoMap}`,
          "Use the map to pick the files a subtask should touch; it lists only the most relevant part of the repository.",
        ]
      : []),
    "",
    `User task: ${command}`,
    ...(input.userAnswers && input.userAnswers.length > 0
      ? [
          "User acceptance criteria (already answered; binding, do not ask for these again):",
          ...input.userAnswers.map((answer, index) => `${index + 1}. ${answer}`),
        ]
      : []),
    `Classification: ${classification.kind} (${classification.reasons.join("; ")})`,
    `Suggested capabilities: ${classification.suggestedCapabilities.join(", ")}`,
    ...routingHintPromptLines(input.routingHint),
    policy.maxReplans > 0 && input.feedback
      ? `A previous attempt failed. Feedback to address:\n${input.feedback}`
      : "",
    ...(classification.complexity === "high" || classification.complexity === "ultra"
      ? [
          `Complexity: ${classification.complexity}.${
            classification.concerns && classification.concerns.length > 1
              ? ` The request has ${classification.concerns.length} separate concerns: ${classification.concerns
                  .map((concern, index) => `(${index + 1}) ${concern.category}: "${concern.text}"`)
                  .join("; ")}.`
              : ""
          }`,
          "- Split multi-concern changes: one code_change subtask per concern / file group (e.g. dark-mode styles, header component refactor, tests, README docs), never one subtask that does everything. Each subtask's answer must stay small (only its own files).",
          "- Concerns that edit the same files run in request order: each depends on the previous one.",
        ]
      : []),
    ...(input.feedback && /Subtask timed out/.test(input.feedback)
      ? [
          "- A subtask TIMED OUT in the previous attempt: do not plan it again as-is. Split it into smaller subtasks (one per concern or per file group) so every step finishes well inside the time limit.",
        ]
      : []),
    ...(classification.kind === "conversation"
      ? [
          "",
          "CONVERSATION REPLY (classification: conversation). The user made a choice or a social remark, not a work request.",
          "- Reply directly with one short acknowledgement. Do not infer a follow-up task or implementation.",
          "- No acceptance gates: the only source is the user's own message. NEVER add an output:sources gate.",
          "- requiresApproval is false.",
        ]
      : isReadOnlyTaskKind(classification.kind)
      ? [
          "",
          `READ-ONLY TASK (classification: ${classification.kind}). The user asked for research / an answer, not a change.`,
          "- Use ONLY read-only kinds: research, analysis (audit for a code inspection). NEVER emit code_change, shell, review or qa subtasks: nothing is written, applied, committed, reviewed as a diff or browser-tested.",
          "- Do not add allowedPaths. Gates: the answer is non-empty and cites its sources.",
          "- Requirements are what the user asked to learn or decide, not changes to make.",
          "- If changes would help, the final research subtask ends its answer with a short plain-text \"Suggested follow-up tasks\" list. Do NOT plan those tasks here; the user starts them.",
          "- requiresApproval is false.",
          ...(classification.investigation
            ? [
                "- This is a vague bug hunt with no symptom: plan exactly ONE research subtask with capability code-review (QA) that reads the code and reports concrete bugs as findings with file:line evidence, or says none were found and what was checked. No browser QA.",
              ]
            : []),
        ]
      : []),
    ...(classification.kind === "command"
      ? [
          "",
          `RUN-COMMAND TASK (classification: command). The user asked to RUN: ${(classification.commands ?? []).join(", ")}.`,
          "- Emit one subtask per command: kind \"shell\", capability \"shell-execution\", description \"Run exactly: <command line>\". Commands run in request order (each depends on the previous one).",
          "- NEVER emit code_change, review or qa subtasks and do not write report files: the worker runs the command (after command approval) and its output is the result.",
          "- requiresApproval is false (each command is approved when it runs).",
        ]
      : []),
    "Requirements (this call):",
    ...(input.requirements && input.requirements.length > 0
      ? [
          `- The user's requirements are fixed for this task: ${input.requirements
            .map((requirement) => `${requirement.id} "${requirement.text}"`)
            .join("; ")}. Do not add a "requirements" field. Every subtask lists the requirement ids it serves in requirementIds, and every requirement must be served by at least one implementing subtask.`,
        ]
      : [
          "- REQUIREMENTS: first list every distinct thing the user asked for as requirements: [{id: \"r1\", text, quote}], where quote is the exact words of the user task it came from (one entry per list item, e.g. \"login, register, logout and refresh token\" is four requirements). Every subtask lists the requirement ids it serves in requirementIds, and every requirement must be served by at least one implementing subtask.",
        ]),
  ]);
  return { stable, task, volatile: input.timeLine ? [input.timeLine] : [] };
}

export interface PlanningPromptParts {
  stable: string[];
  task: string[];
  volatile: string[];
}

/**
 * The planning prompt (one user turn, no system message): the stable prefix,
 * then the call's task part, then the volatile tail (lib/assemblePrompt.ts).
 */
export function planningPrompt(input: PlanningPromptInput): string {
  const parts = planningPromptParts(input);
  const [turn] = assemblePrompt({
    stable: parts.stable,
    history: [{ role: "user", content: parts.task.join("\n") }],
    volatile: parts.volatile,
    stableAs: "user",
  });
  return turn.content;
}

/** Instructions carried by the nodes the planner adds itself (hints, heuristic plans). */
export const PLAN_NODE_INSTRUCTIONS = {
  archDecision:
    "Architecture decision (CTO). Decide only the architecture question below for this plan: the approach, the constraints the implementing roles must follow, and the main risk, in 2-3 plain sentences. Do not plan, implement or review the work. Base the constraints only on the user's request and the plan: do not invent requirements the user did not ask for, in particular authentication, authorization or per-user identity for a temporary local JSON store. If such a requirement is genuinely needed, name it explicitly and use \"Decision: revise\" so the plan is amended, instead of imposing it on the implementer. End with exactly one line: \"Decision: go\" (the plan may proceed), \"Decision: revise\" (the plan must change; say how), or \"Decision: stop\" (the work must not be done; say why).",
  review:
    "The CTO reviewer must inspect the completed implementation diff and either approve it or request revision. Check code quality, security, regression risk, performance, contract compatibility, project conventions, duplication, scalability, maintainability, and whether architectural changes are justified. Do NOT run verification commands (tsc, lint, test, build) — those are executed by the runtime verification loop, not by the reviewer (read-only). For every finding, identify the root cause, define the smallest durable fix, and direct the implementer agent to coordinate the remediation when it spans agents or subsystems.",
  qaVisual:
    "Run the app after changes are applied and verify responsive layouts at desktop, tablet, and mobile widths. Capture screenshots and compare visual baselines only when explicitly requested. Check console errors and network failures.",
  qaResponsive:
    "Run the app after changes are applied and check desktop (1440px), tablet (768px), and mobile (375px) widths for horizontal overflow, browser reachability, console errors, and network failures. Do not capture or compare screenshots unless explicitly requested.",
  qaStructural:
    "Validate the HTML structure, open the page in a browser, and check console and network errors; do not compare visual baselines.",
  reply:
    "Respond briefly and ask for the concrete change the user wants. Do not modify files.",
  auditFrontend:
    "Read-only audit of frontend (components, pages, styles, a11y, state). Report findings with file refs. No code changes.",
  auditBackend:
    "Read-only audit of backend (API routes, services, data access, auth, validation, errors, in any server language). Report findings with file refs. No code changes.",
  auditSecurity:
    "Read-only security audit (auth, secrets, injection, CORS, deps). Report findings with severity + file refs. No code changes.",
  auditConsolidate:
    "Consolidate frontend/backend/security findings into prioritized report with severity, impact, recommendation. No code changes.",
  audit:
    "Read-only audit. Report concrete findings with file references. Do not modify files.",
  investigation:
    "Read-only bug investigation. Read the code the user pointed at (or the main entry points) and report concrete bugs as findings: file:line, what goes wrong, and how to reproduce it. Only report what the code you read shows. If you find no real bug, say so and list what you checked. Do not modify files and do not invent features; end with a short \"Suggested follow-up tasks\" list only when a fix is worth doing.",
} as const;
