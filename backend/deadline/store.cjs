const { DatabaseSync } = require('node:sqlite')

// One service instance (and one series) per database. The service serializes
// the read/check/write that reserves liquidity across different quotes.
function openQuoteStore(path) {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS deadline_quotes (
      id TEXT PRIMARY KEY NOT NULL,
      payload TEXT NOT NULL
    ) STRICT;
  `)
  const get = db.prepare('SELECT payload FROM deadline_quotes WHERE id = ?')
  const all = db.prepare('SELECT payload FROM deadline_quotes')
  const save = db.prepare(`
    INSERT INTO deadline_quotes (id, payload) VALUES (?, ?)
    ON CONFLICT (id) DO UPDATE SET payload = excluded.payload
  `)
  return {
    get: id => {
      const row = get.get(id)
      return row && JSON.parse(row.payload)
    },
    all: () => all.all().map(row => JSON.parse(row.payload)),
    save: record => save.run(record.quote.quoteId, JSON.stringify(record)),
    close: () => db.close(),
  }
}

module.exports = { openQuoteStore }
