-- Cross-family totals only. Never persist an event stream, user ID or session.
CREATE TABLE shopping_private.usage_totals (
  day date NOT NULL,
  event text NOT NULL CHECK (event ~ '^[a-z_]{1,32}$'),
  total bigint NOT NULL CHECK (total > 0),
  PRIMARY KEY (day, event)
);
REVOKE ALL ON shopping_private.usage_totals FROM PUBLIC, anon, authenticated;
