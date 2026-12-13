// Tiny JSON persistence layer. One process, synchronous writes, atomic rename.
const fs = require('fs');
const path = require('path');
const seed = require('./seed');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

let db = null;

function fresh() {
  return {
    version: 1,
    counters: { conversation: 1000, ticket: 2000, event: 1 },
    conversations: [],
    tickets: [],
    knowledge: seed.knowledge,
    audit: [],
  };
}

function load() {
  if (db) return db;
  try {
    db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  } catch {
    db = fresh();
    save();
  }
  return db;
}

function save() {
  if (!db) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_PATH);
}

function nextId(kind) {
  const d = load();
  d.counters[kind] = (d.counters[kind] || 0) + 1;
  if (kind === 'conversation') return 'CONV-' + d.counters[kind];
  if (kind === 'ticket') return 'TKT-' + d.counters[kind];
  return d.counters[kind];
}

function reset() {
  db = fresh();
  save();
}

module.exports = { load, save, nextId, reset };
