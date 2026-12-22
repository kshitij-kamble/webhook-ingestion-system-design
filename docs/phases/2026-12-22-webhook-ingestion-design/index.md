---
topic: webhook-ingestion-design
started: 2026-12-22
updated: 2026-12-22
backlog:
issue: 1
status: brainstorm
---

# webhook-ingestion-design

Receive 1 TB of webhook events a day from third-party providers, never lose an event we have acknowledged, and give each event its effect once even when providers deliver it repeatedly. Intake must keep working while downstream services are down, and the backlog must drain when they return.
