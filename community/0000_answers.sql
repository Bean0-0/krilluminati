CREATE TABLE answers (
  id INTEGER PRIMARY KEY,
  prompt TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('sheet','puffer')),
  answer TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('krillion','deepcut','rare','schooler','tooclever','plankton')),
  UNIQUE (prompt, source, answer)
);
--> statement-breakpoint
CREATE TABLE permits (token TEXT PRIMARY KEY, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
