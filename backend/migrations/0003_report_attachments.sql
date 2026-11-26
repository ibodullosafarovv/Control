-- Split screenshots into chunks below D1's per-row limit.
CREATE TABLE report_attachment_chunks (
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (report_id, chunk_index)
) STRICT;
