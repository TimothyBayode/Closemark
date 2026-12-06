const { DatabaseSync } = require('node:sqlite')

// One service instance (and one series) per database. The service serializes
// the read/check/write that reserves liquidity across different quotes.
function openQuoteStore(path, { binding } = {}) {
  if (binding && (!path || path === ':memory:')) throw new TypeError('An execution store must be persistent')
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA synchronous = FULL')
    if (binding) {
      // With exclusive locking mode, COMMIT retains the file lock until
      // close. A second process cannot reserve against the same balances.
      db.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE')
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS deadline_quotes (
        id TEXT PRIMARY KEY NOT NULL,
        payload TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS deadline_terms (binding TEXT PRIMARY KEY NOT NULL) STRICT;
    `)
    const row = db.prepare('SELECT binding FROM deadline_terms').get()
    if (binding) {
      if (row ? row.binding !== binding : db.prepare('SELECT 1 FROM deadline_quotes LIMIT 1').get()) {
        throw new Error('The quote database was created for different or unbound terms')
      }
      if (!row) db.prepare('INSERT INTO deadline_terms VALUES (?)').run(binding)
      db.exec('COMMIT')
    } else if (row) {
      throw new Error('A bound quote database requires approved terms')
    }
  } catch (error) {
    db.close()
    throw error
  }
  const get = db.prepare('SELECT payload FROM deadline_quotes WHERE id = ?')
  const all = db.prepare('SELECT payload FROM deadline_quotes')
  const save = db.prepare(`
    INSERT INTO deadline_quotes (id, payload) VALUES (?, ?)
    ON CONFLICT (id) DO UPDATE SET payload = excluded.payload
  `)
  return {
    binding,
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
