-- Who made a journaled change: NULL for the person, "agent:<threadId>" for an agent thread
-- (stamped on the action call by main, kept on the thread while the command runs).
ALTER TABLE journal ADD COLUMN actor TEXT;
CREATE INDEX IF NOT EXISTS journal_actor ON journal(actor) WHERE actor IS NOT NULL;
