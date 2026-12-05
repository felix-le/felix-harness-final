-- 120 events.team_id (twist 1, J16): optional team of an event; NULL = no team.
ALTER TABLE events ADD COLUMN team_id text NULL,
  ADD CONSTRAINT events_team_fk FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE RESTRICT;
CREATE INDEX events_team_idx ON events (team_id);
