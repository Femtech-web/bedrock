# ADR 0002: Either root alone has bounded power; both together have full power

Status: accepted, 2026-12-01

## Context

Two roots raise two questions. Which root may do what, and what happens when the owner is away while one root is compromised? A time delay alone is not enough: if nobody is watching, a thief simply waits it out.

## Decision

- Value committed by one root (payouts, obligations, delegations) is charged to that root's own budget: `periodLimit` per window and a hard `cap` until both roots sign a checkpoint.
- Both roots together are unbounded. Only both together may loosen policy, reset caps, or rotate the recovery key while the primary is healthy.
- Either root may tighten the active policy. An incident restores the base policy, so tightening cannot starve the recovery root.
- Only the recovery root may declare an incident.

## Consequences

- The worst case for an absent owner is the cap, not the treasury (`test_longOwnerAbsenceIsBoundedByCap`).
- Each recovery signature uses an LMS leaf, so a normal-mode checkpoint costs one leaf. A cap sized to a few weeks of expected spending keeps leaf use to a few per month.
