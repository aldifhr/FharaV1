All agents must return structured results suitable
for system processing.

## CTO Request Classification

```json
{
  "request_type": "conversation | project_work",
  "objective": "string",
  "reasoning_summary": "string",
  "requires_lead": true
}
```

## Planner Technical Plan

```json
{
  "status": "ready | needs_clarification | blocked",
  "objective": "string",
  "technical_analysis": "string",
  "tasks": [
    {
      "task_id": "task-001",
      "title": "Implement backend API",
      "assigned_role": "backend",
      "objective": "string",
      "description": "string",
      "scope": [],
      "expected_output": [],
      "dependencies": [],
      "acceptance_criteria": [],
      "testing_requirements": []
    }
  ],
  "qa_plan": {
    "required": true,
    "testing_scope": [],
    "acceptance_criteria": []
  },
  "risks": [],
  "assumptions": []
}
```

## Specialist Completion Report

```json
{
  "task_id": "task-001",
  "status": "completed | blocked | failed",
  "summary": "string",
  "files_changed": [],
  "implementation_details": [],
  "tests": [
    {
      "name": "string",
      "status": "passed | failed | not_run",
      "evidence": "string"
    }
  ],
  "blockers": [],
  "notes": []
}
```

## QA Report

```json
{
  "status": "pass | fail | blocked",
  "summary": "string",
  "test_results": [
    {
      "scenario": "string",
      "expected": "string",
      "actual": "string",
      "status": "passed | failed | blocked",
      "evidence": "string"
    }
  ],
  "defects": [
    {
      "description": "string",
      "severity": "critical | high | medium | low",
      "steps_to_reproduce": [],
      "expected": "string",
      "actual": "string",
      "responsible_role": "string"
    }
  ],
  "untested_criteria": [],
  "recommendation": "string"
}
```
