# State machines

All four machines are defined as data in `packages/contracts/src/state-machines.ts`. The API validates every transition against them; generated tests check every state pair for each role.

## Booking

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> awaiting_payment: customer/system
  draft --> quote_requested: customer, quote service
  draft --> cancelled_by_customer: reason
  quote_requested --> awaiting_payment: system, quote accepted
  quote_requested --> quote_declined
  quote_requested --> cancelled_by_customer
  awaiting_payment --> confirmed: verified payment
  awaiting_payment --> payment_failed
  awaiting_payment --> draft: intent + hold cancelled
  awaiting_payment --> cancelled_by_customer
  awaiting_payment --> cancelled_by_company
  confirmed --> assigned: dispatcher assigns crew
  confirmed --> cancelled_by_customer
  confirmed --> cancelled_by_company
  confirmed --> issue_reported
  assigned --> confirmed: reschedule with new hold
  assigned --> en_route: staff
  assigned --> cancelled_by_customer
  assigned --> cancelled_by_company
  assigned --> issue_reported
  en_route --> arrived: staff
  en_route --> issue_reported
  arrived --> in_progress: photos + checklist
  arrived --> issue_reported
  in_progress --> completed: completion guards
  in_progress --> issue_reported
  issue_reported --> assigned: resolved
  issue_reported --> cancelled_by_company
  issue_reported --> refund_pending: finance
  cancelled_by_company --> refund_pending
  cancelled_by_customer --> refund_pending
  payment_failed --> refund_pending: late capture
  completed --> refund_pending: refund matrix
  refund_pending --> refunded
  refund_pending --> completed: partial refund settled
```

Guards that are enforced in services, not only in the machine:

- `assigned → en_route`: staff must be assigned and the job window/checklist rules apply.
- `arrived → in_progress`: a before photo must exist where the checklist requires it.
- `in_progress → completed`: after photo, all checklist items, and the customer completion code are required.
- `confirmed → assigned`: crew must be active, in the same zone, with required skills, and no overlapping assignment.

## Quote

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> sent: dispatcher/administrator
  draft --> withdrawn
  sent --> accepted: customer, not expired
  sent --> declined: customer, reason
  sent --> expired: system
  sent --> withdrawn: reason
```

## Payment intent

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> requires_action
  pending --> captured: verified matching webhook
  pending --> failed
  pending --> expired
  pending --> cancelled
  pending --> review_required: mismatch
  requires_action --> captured
  requires_action --> failed
  requires_action --> expired
  requires_action --> cancelled
  requires_action --> review_required
```

Out-of-order webhooks are handled with a state rank so a late `failed` cannot regress a `captured` intent. Amount/currency/state mismatches go to `review_required` rather than being accepted.

## Refund

```mermaid
stateDiagram-v2
  [*] --> requested
  requested --> approved: second approver or below threshold
  requested --> rejected: reason
  requested --> cancelled
  approved --> processing
  approved --> cancelled: reason
  processing --> completed: provider confirmation
  processing --> failed: reason
  failed --> processing: retry budget
```

Rules enforced in the API:

- Nobody approves their own refund (`REFUND_SELF_APPROVAL`).
- At or above the configured threshold, an administrator is required as the second approver.
- Creating or approving a refund requires a recent step-up token.
- Refundable amount = captured − (requested + approved + processing + completed) refunds.
- Completion posts a negative ledger entry and issues a credit note.
