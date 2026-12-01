# ADR 0003: An incident voids pending authority by bumping an epoch

Status: accepted, 2026-12-01

## Context

At the moment of an incident, some authority-created state is legitimate and some may be the attacker's. Deleting records one by one is unbounded work and easy to get wrong. Keeping everything lets the attacker's queued actions land.

## Decision

Every authority grant (obligations, delegations) is stamped with the current epoch. An incident records when the epoch ended and starts a new one. A commitment is binding iff it matured before its epoch ended, or its epoch is current and it has matured. Delegations are valid only in their own epoch. Signatures bind the epoch too, so outstanding signatures die with it.

User-owned state (balances, withdrawal requests) carries no epoch and no authority path.

## Consequences

- Invalidation is O(1) and needs no list of what to cancel.
- A legitimate obligation still inside its delay at the time of an incident is voided too. The authority re-issues it under the surviving root. This is the price of not trusting anything the compromised root may have created.
