const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { DatabaseSync } = require("node:sqlite"),
  store = require("./trash.cjs");
test("Trash survives restart, restores unchanged data and expires only after 30 days", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-trash-"));
  const file = path.join(dir, "library.sqlite");
  let db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  db.exec(
    "create table projects(id text primary key,data text);create table pages(id text,n integer,data text,primary key(id,n))",
  );
  let trash = store(db, dir);
  const ids = Array.from({ length: 3 }, () => crypto.randomUUID());
  const [old, recent, active] = ids;
  const page = JSON.stringify({
    blocks: [
      {
        type: "heading",
        level: 4,
        text: "Edited heading",
        marks: [{ type: "bold" }],
      },
    ],
    deleted: true,
  });
  for (const id of ids) {
    fs.mkdirSync(path.join(dir, id));
    fs.writeFileSync(path.join(dir, id, "custom.jpg"), "cover");
    db.prepare("insert into projects values(?,?)").run(
      id,
      JSON.stringify({
        id,
        title: "Edited",
        cover: "custom",
        deleted: [1],
        toc: [{ n: 2, title: "Chapter" }],
      }),
    );
    db.prepare("insert into pages values(?,1,?)").run(id, page);
  }
  trash.move(old);
  trash.move(recent);
  db.close();
  db = new DatabaseSync(file);
  trash = store(db, dir);
  assert.equal(trash.list().length, 2);
  const day = 86400000;
  db.prepare("update trash set moved=? where id=?").run(
    Date.now() - 30 * day,
    old,
  );
  db.prepare("update trash set moved=? where id=?").run(
    Date.now() - 29 * day,
    recent,
  );
  assert.equal(trash.expire(), 1);
  assert.equal(fs.existsSync(path.join(dir, old)), false);
  assert.equal(
    db.prepare("select * from pages where id=?").get(old),
    undefined,
  );
  assert.equal(
    db.prepare("select * from projects where id=?").get(old),
    undefined,
  );
  const entry = trash.list()[0];
  trash.restore(recent);
  assert.throws(() => trash.purge(recent, entry.moved));
  assert.throws(() => trash.purge(active, entry.moved));
  for (const id of [recent, active]) {
    assert.equal(
      db.prepare("select data from pages where id=?").get(id).data,
      page,
    );
    assert.equal(
      fs.readFileSync(path.join(dir, id, "custom.jpg"), "utf8"),
      "cover",
    );
  }
});
