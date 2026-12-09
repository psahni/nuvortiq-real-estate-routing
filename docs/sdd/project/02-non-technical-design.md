# Project Non-Technical Design (Stage 2)

- **Project Name**: `<Project Name>`
- **Spec Reference**: [`01-project-spec.md`](./01-project-spec.md)
- **Status**: `Draft` | `In Review` | `Approved`
- **Last Updated**: `YYYY-MM-DD`
- **Approved By**: `<Name / Date>`

---

## 1. Plain-Language System Overview
> Explain how the product works in plain business language without technical jargon.

---

## 2. Core User Journeys
### Journey 1: `<Journey Name>` (`FR-01`)
1. **Trigger**: ...
2. **User Action**: ...
3. **System Response**: ...
4. **Outcome**: ...
5. **Exception / Fallback Path**: ...

### Journey 2: `<Journey Name>` (`FR-02`)
1. ...

---

## 3. Business & Stakeholder Workflows
> Describe how work moves across users, operators, reviewers, and downstream business systems (queues, approvals, SLAs, notifications).

---

## 4. Role Interactions & Permissions Matrix
| Role / Persona | View | Create / Trigger | Approve / Override | Configure / Admin | Audit Access |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `<End User>` | Own | Yes | No | No | No |
| `<Operator / Reviewer>` | Assigned | Yes | Yes | No | Read |
| `<Admin>` | All | Yes | Yes | Yes | Full |

---

## 5. Human-in-the-Loop (HITL) Boundaries
- **Automated Decisions**: What the system is permitted to execute autonomously.
- **Mandatory Human Review Triggers**: Confidence thresholds, high-risk actions, policy conflicts, or exception states that must pause for human review.
- **Escalation & SLA**: Who is notified, expected turnaround time, and timeout behavior if no human responds.
- **Override & Feedback Capture**: How human corrections are recorded for audit and future improvement.

---

## 6. Decision & Routing Rules
| Rule ID | Condition (Plain Language) | Route / Action | Fallback if Uncertain | Mapped `FR-*` |
| :--- | :--- | :--- | :--- | :--- |
| `DR-01` | ... | ... | ... | `FR-01` |
| `DR-02` | ... | ... | ... | `FR-02` |
