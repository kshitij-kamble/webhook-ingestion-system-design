-- Progress, fence and lock: one row per consumer and log partition (ADR 0006).
CREATE TABLE IF NOT EXISTS consumer_partition (
  consumer      text   NOT NULL,
  partition     int    NOT NULL,
  next_offset   bigint NOT NULL,
  appended_upto timestamptz,
  PRIMARY KEY (consumer, partition)
);

-- One row per event that took effect. Daily partitions are created by src/ops.
CREATE TABLE IF NOT EXISTS inbox (
  consumer  text  NOT NULL,
  event_key bytea NOT NULL,
  day       date  NOT NULL,
  PRIMARY KEY (consumer, event_key, day)
) PARTITION BY RANGE (day);

-- Retry queue and dead-letter store.
CREATE TABLE IF NOT EXISTS failed_event (
  consumer        text  NOT NULL,
  event_key       bytea NOT NULL,
  partition       int   NOT NULL,
  headers         jsonb NOT NULL,
  body            bytea,
  state           text  NOT NULL CHECK (state IN ('retrying', 'dead', 'resolved')),
  attempts        int   NOT NULL,
  next_attempt_at timestamptz,
  last_error      text  NOT NULL,
  first_failed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_key)
);
CREATE INDEX IF NOT EXISTS failed_event_due ON failed_event (next_attempt_at) WHERE state = 'retrying';

-- Demo effect. It has no unique key on purpose: a repeated effect must show up
-- as a second row, not be hidden by the table.
CREATE TABLE IF NOT EXISTS ledger (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_key  bytea NOT NULL,
  source     text  NOT NULL,
  event_id   text  NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
