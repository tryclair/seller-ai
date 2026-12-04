-- One row while the owner has paused scheduled syncs from the Data page. The cron starts no
-- scheduled work while it exists; Sync now still runs. Deleting the row resumes the schedule.
CREATE TABLE control_schedule_pause (
 id INTEGER PRIMARY KEY CHECK(id = 1),
 paused_at TEXT NOT NULL
);
