-- Whether an incoming message finished storing its attachments.
-- NULL = complete, 'storing' = in progress (a redelivery resumes it),
-- 'attachments_missing' = some attachments could not be stored.
ALTER TABLE emails ADD COLUMN ingest_state TEXT;
