// The phone's copy, in one encrypted file. The key is made on the phone and kept in the
// iPhone's Keychain or Android's Keystore, so the file is no use anywhere else.

import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import type { Change } from "./changes";
import { type Saved, type Shelf, memoryShelf } from "./shelf";

const FILE = "pots.db";
const KEY = "pots.copyKey";

/** Readable after the first unlock, so the app can refresh in the background. */
export const KEPT: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

function makeKey(): string {
  const key = [...Crypto.getRandomBytes(32)].map((b) => b.toString(16).padStart(2, "0")).join("");
  SecureStore.setItem(KEY, key, KEPT);
  return key;
}

function openFile(key: string): SQLite.SQLiteDatabase {
  const db = SQLite.openDatabaseSync(FILE);
  db.execSync(`PRAGMA key = "x'${key}'"`);
  // Fails here if the key is wrong
  db.execSync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS answers (path TEXT PRIMARY KEY, body TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS waiting (id INTEGER PRIMARY KEY AUTOINCREMENT, change TEXT NOT NULL);
  `);
  return db;
}

function throwAway(): void {
  try {
    SQLite.deleteDatabaseSync(FILE);
  } catch {
    // there wasn't one
  }
}

function startAgain(): SQLite.SQLiteDatabase {
  throwAway();
  return openFile(makeKey());
}

export function openShelf(): Shelf {
  let db: SQLite.SQLiteDatabase;
  try {
    const key = SecureStore.getItem(KEY, KEPT);
    try {
      db = key ? openFile(key) : startAgain();
    } catch {
      // The copy can't be read: it's only a copy, so start a new one.
      db = startAgain();
    }
  } catch {
    return memoryShelf();
  }
  return {
    answers: () => db.getAllSync<Saved>("SELECT path, body, at FROM answers"),
    keep: ({ path, body, at }) => {
      db.runSync(
        "INSERT INTO answers (path, body, at) VALUES (?, ?, ?) ON CONFLICT (path) DO UPDATE SET body = excluded.body, at = excluded.at",
        path, body, at
      );
    },
    forget: (paths) => {
      for (const path of paths) db.runSync("DELETE FROM answers WHERE path = ?", path);
    },
    waiting: () =>
      db
        .getAllSync<{ id: number; change: string }>("SELECT id, change FROM waiting ORDER BY id")
        .map((r) => ({ id: r.id, change: JSON.parse(r.change) as Change })),
    add: (change) => ({ id: db.runSync("INSERT INTO waiting (change) VALUES (?)", JSON.stringify(change)).lastInsertRowId, change }),
    done: (id) => void db.runSync("DELETE FROM waiting WHERE id = ?", id),
    empty: () => {
      // A new key first: whatever is left of the old file can never be read again.
      makeKey();
      db.closeSync();
      throwAway();
    },
  };
}
