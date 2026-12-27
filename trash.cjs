const fs = require("node:fs");
const path = require("node:path");
const retention = 30 * 86400000;

// Keep the project and every page untouched until permanent removal.
module.exports = function trashStore(db, root) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS trash(id TEXT PRIMARY KEY, moved INTEGER NOT NULL)",
  );
  function list() {
    return db
      .prepare(
        "SELECT projects.data,trash.moved FROM projects JOIN trash USING(id) ORDER BY moved DESC",
      )
      .all()
      .map(({ data, moved }) => {
        const { id, title, count } = JSON.parse(data);
        return { id, title, count, moved, expires: moved + retention };
      });
  }
  function contains(id) {
    return !!db.prepare("SELECT 1 FROM trash WHERE id=?").get(id);
  }
  function move(id) {
    db.prepare(
      "INSERT INTO trash(id,moved) SELECT id,? FROM projects WHERE id=?",
    ).run(Date.now(), id);
  }
  function restore(id) {
    if (!db.prepare("DELETE FROM trash WHERE id=?").run(id).changes)
      throw Error("Project is no longer in Trash.");
  }
  function purge(id, moved) {
    db.exec("BEGIN IMMEDIATE");
    try {
      if (
        !db.prepare("DELETE FROM trash WHERE id=? AND moved=?").run(id, moved)
          .changes
      )
        throw Error("Trash entry has changed. Refresh Trash and try again.");
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw Error("Invalid project ID");
      db.prepare("DELETE FROM pages WHERE id=?").run(id);
      db.prepare("DELETE FROM projects WHERE id=?").run(id);
      fs.rmSync(path.join(root, id), { recursive: true, force: true });
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  function expire() {
    const expired = db
      .prepare("SELECT id,moved FROM trash WHERE moved<=?")
      .all(Date.now() - retention);
    for (const item of expired) {
      try {
        purge(item.id, item.moved);
      } catch (error) {
        console.error("Trash cleanup failed", error);
      }
    }
    return expired.length;
  }
  return { list, contains, move, restore, purge, expire };
};
