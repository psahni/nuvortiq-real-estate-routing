# Non-Technical Design (Stage 2) — 001-grounded-real-estate-routing: Grounded Real Estate Routing

- **Feature ID**: `001-grounded-real-estate-routing`
- **Spec Reference**: [`01-spec.md`](./01-spec.md)
- **Status**: `Draft`
- **Created**: `2026-12-09`
- **Approved By**: `<Pending>`

---

## 1. Plain-Language Summary
> Describe how `Grounded Real Estate Routing` works from a user and business perspective without technical jargon.

---

## 2. User Journeys
### Happy Path (`FR-01`)
1. **Trigger**: ...
2. **User Action**: ...
3. **System Response**: ...
4. **Visible Outcome**: ...

### Exception / Escalation Path (`EC-02`)
1. ...

---

## 3. Business & Stakeholder Workflows
> Explain handoffs across roles, notifications, queues, and status visibility.

---

## 4. Role Interactions & Permissions
| Role | Can View | Can Trigger | Can Approve / Override | Notes |
| :--- | :---: | :---: | :---: | :--- |
| `<Role 1>` | ... | ... | ... | ... |
| `<Role 2>` | ... | ... | ... | ... |

---

## 5. Human-in-the-Loop (HITL) Boundaries
- **Automated Scope**: Actions the system executes automatically.
- **Human Review Triggers**: Exact conditions requiring human sign-off or intervention.
- **SLA & Fallback**: What happens if a human reviewer does not respond in time.
- **Override Handling**: How human decisions supersede automated outputs and get recorded.

---

## 6. Decision & Routing Rules
| Rule ID | Condition (Plain Language) | Resulting Action / Route | Fallback | Mapped `FR-*` |
| :--- | :--- | :--- | :--- | :--- |
| `DR-01` | ... | ... | ... | `FR-01` |
| `DR-02` | ... | ... | ... | `FR-02` |
