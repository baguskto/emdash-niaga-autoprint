-- Print station tables (emdash-niaga-autoprint), prefix niaga_print_. Ported from FaRaQueen migration 0006 print_jobs.
-- Recorded in niaga_migrations as "autoprint:0001_print"; every statement is re-runnable.

-- One row per packing computer (a browser profile) that runs the Auto-print station page. The id lives in that
-- browser; name, paper, slips and pause are kept here so every admin sees which station does what.
CREATE TABLE IF NOT EXISTS niaga_print_stations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  paper TEXT NOT NULL DEFAULT '100x150mm',
  include_slips INTEGER NOT NULL DEFAULT 0 CHECK (include_slips IN (0, 1)),
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
  -- Only documents that became printable at or after this instant print on their own (no surprise stack).
  since TEXT NOT NULL,
  last_seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Documents waiting for the auto print, written by the event subscriber from core's outbox. doc_key is the dedupe key
-- for at-least-once delivery: a redelivered order.paid or shipment.booked finds its row and changes nothing.
--   'label:<shipment id>'  shipping label; printable once the waybill is known and before pickup
--   'slip:<order id>'      packing slip of a paid order; only for stations that opted in, and only while no label exists
CREATE TABLE IF NOT EXISTS niaga_print_queue (
  doc_key TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('shipping_label', 'packing_slip')),
  order_id TEXT NOT NULL,
  order_code TEXT NOT NULL,
  shipment_id TEXT,
  provider TEXT,
  waybill TEXT,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'cancelled', 'picked_up')),
  event_id TEXT NOT NULL,
  -- When it became printable: paid (slip) or waybill known (label). NULL while a label waits for its waybill.
  ready_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_niaga_print_queue_ready ON niaga_print_queue(state, kind, ready_at);
CREATE INDEX IF NOT EXISTS idx_niaga_print_queue_order ON niaga_print_queue(order_id);

-- One row per document sent (or attempted) to a printer. job_key is the claim and is UNIQUE, so two stations (or two
-- tabs) polling at the same moment can never both print the same document:
--   'label:<shipment id>:<n>'   every print of a shipping label (auto, by hand, reprint), n = label jobs before it;
--                               the auto print only ever claims ':0', so a label printed by hand never auto prints
--   'slip:<order id>'           the auto packing slip
--   '<source>:<kind>:<id>'      everything else printed by hand or reprinted (slips, invoices, lists, test sheets)
-- A claimed job is never handed out again, also when printing fails: a sticker printed twice is worse than one the
-- packer is asked to check.
CREATE TABLE IF NOT EXISTS niaga_print_jobs (
  id INTEGER PRIMARY KEY,
  job_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('shipping_label', 'packing_slip', 'invoice', 'packing_list', 'test_sheet')),
  source TEXT NOT NULL DEFAULT 'auto' CHECK (source IN ('auto', 'manual', 'reprint')),
  order_id TEXT,
  order_code TEXT,
  shipment_id TEXT,
  waybill TEXT,
  station TEXT NOT NULL,
  station_id TEXT,
  paper TEXT,
  -- 1 for the first print of this document, 2 for the first reprint, and so on (labels only).
  copy INTEGER NOT NULL DEFAULT 1,
  reprint_of INTEGER REFERENCES niaga_print_jobs(id),
  status TEXT NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'printed', 'failed')),
  error TEXT,
  claimed_by TEXT,
  claimed_at TEXT NOT NULL,
  printed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_niaga_print_jobs_claimed ON niaga_print_jobs(claimed_at);
CREATE INDEX IF NOT EXISTS idx_niaga_print_jobs_shipment ON niaga_print_jobs(shipment_id, kind, status);
CREATE INDEX IF NOT EXISTS idx_niaga_print_jobs_order ON niaga_print_jobs(order_id, kind);
