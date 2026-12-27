const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  utilityProcess,
} = require("electron");
const fs = require("node:fs"),
  path = require("node:path"),
  { DatabaseSync } = require("node:sqlite");
let trash, win, db, root, models, job;
const get = (id) =>
  JSON.parse(
    db.prepare("select data from projects where id=?").get(id)?.data || "null",
  );
const save = (p) =>
  db
    .prepare("insert or replace into projects values(?,?)")
    .run(p.id, JSON.stringify(p));
const page = (id, n) =>
  JSON.parse(
    db.prepare("select data from pages where id=? and n=?").get(id, n)?.data ||
      "null",
  );
const notify = (id, msg) => {
  if (win && !win.isDestroyed()) win.webContents.send("progress", { id, msg });
};
function start(p, dir, password) {
  if (job) throw Error("Pause the running project first.");
  const w = require("node:child_process").fork(
    path.join(__dirname, "worker.cjs"),
    [],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
  );
  job = { id: p.id, w };
  function stop(msg) {
    if (job?.w !== w) return;
    job = null;
    w.kill();
    notify(p.id, msg);
  }
  w.on("exit", () => {
    if (job?.w === w) {
      job = null;
      notify(p.id, "Conversion stopped. Resume to retry.");
    }
  });
  w.on("message", (a) => {
    if (job?.w !== w) return;
    try {
      if (a.error || a.finished) return stop(a.error || "Ready to export");
      const q = get(p.id);
      if (a.total) {
        if (!q.total) {
          q.total = a.total;
          q.title = (a.title || q.title) + (q.newCopy ? " · New analysis" : "");
          q.author = a.author || "";
          q.toc = a.toc;
          q.auto = !q.toc.length;
          save(q);
        }
      } else {
        a.auto = a.fixed;
        if (a.n === 1) q.keep = !a.fixed || q.total === 1;
        if (q.auto) {
          const h = !a.fixed && a.blocks.find((b) => b.type === "heading");
          if (h) q.toc.push({ n: a.n, title: h.text, depth: h.level - 1 });
        }
        q.count = a.n;
        if (a.warnings.length) q.flags.push(a.n);
        db.exec("BEGIN");
        try {
          db.prepare("insert or replace into pages values(?,?,?)").run(
            p.id,
            a.n,
            JSON.stringify(a),
          );
          save(q);
          db.exec("COMMIT");
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      }
      notify(p.id, "");
    } catch (e) {
      stop(e.message);
    }
  });
  w.send({
    dir,
    options: {
      password,
      models,
      lang: p.lang?.split("+")[0] || "eng",
      force: p.force,
      done: Array.from({ length: p.count }, (_, i) => i + 1),
    },
  });
}
// Acknowledge only after SQLite commits. The caller can safely unload after
// this returns, even when the edit was made immediately before window close.
function commit({ id, page: edited, settings }) {
  const p = get(id);
  if (!p || trash.contains(id)) throw Error("Project unavailable");
  const previous = JSON.stringify(p);
  let pageData;
  if (edited) {
    const original = Number.isInteger(edited.n) && page(id, edited.n);
    if (!original) throw Error("Unknown page");
    const deleted = new Set(p.deleted || []);
    if (edited.deleted) deleted.add(edited.n);
    else deleted.delete(edited.n);
    if (deleted.size >= p.total) throw Error("Keep at least one page.");
    if (!!edited.deleted !== !!p.deleted?.includes(edited.n))
      p.deleted = [...deleted];
    if (!require("node:util").isDeepStrictEqual(edited, original))
      pageData = JSON.stringify(edited);
  }
  for (const key of ["title", "author", "language", "toc", "keep"]) {
    if (
      Object.hasOwn(settings, key) &&
      JSON.stringify(settings[key]) !== JSON.stringify(p[key])
    ) {
      p[key] = settings[key];
      if (key === "toc") p.auto = false;
    }
  }
  const projectChanged = previous !== JSON.stringify(p);
  if (!pageData && !projectChanged) return;
  db.exec("BEGIN");
  try {
    if (pageData)
      db.prepare("update pages set data=? where id=? and n=?").run(
        pageData,
        id,
        edited.n,
      );
    if (projectChanged) save(p);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
async function call(op, id, a = {}) {
  if (op === "list")
    return {
      items: db
        .prepare(
          "select data from projects where id not in (select id from trash) order by rowid desc",
        )
        .all()
        .map((x) => JSON.parse(x.data)),
      trash: trash.list(),
      running: job?.id,
      langs: fs
        .readdirSync(models)
        .filter((x) => x.endsWith(".traineddata"))
        .map((x) => x.split(".")[0]),
    };
  if (op === "pack") {
    if (!/^[a-z]{3}(_sim)?$/.test(a.code))
      throw Error("Use a three-letter model code");
    const url =
      "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/" +
      a.code +
      ".traineddata";
    const response = await fetch(url);
    if (!response.ok) throw Error("Language pack unavailable");
    const data = Buffer.from(await response.arrayBuffer());
    if (
      data.length < 10000 ||
      data.length > 50000000 ||
      data.readInt32LE(0) !== 24
    )
      throw Error("Invalid language pack");
    const file = path.join(models, a.code + ".traineddata");
    fs.writeFileSync(file + ".part", data);
    fs.renameSync(file + ".part", file);
    return;
  }
  if (op === "new") {
    if (job) throw Error("Pause the running conversion first.");
    const file =
      a.file ||
      dialog.showOpenDialogSync(win, {
        filters: [{ name: "PDF or EPUB", extensions: ["pdf", "epub"] }],
      })?.[0];
    if (!file) return;
    if (!/\.(pdf|epub)$/i.test(file) || !fs.statSync(file).isFile())
      throw Error("Choose a PDF or EPUB");
    id = crypto.randomUUID();
    const dir = path.join(root, id);
    fs.mkdirSync(dir);
    if (/\.epub$/i.test(file)) {
      try {
        await fs.promises.copyFile(file, path.join(dir, "source.epub"));
        const { metadata, pages } = await new Promise((resolve, reject) => {
          const worker = require("node:child_process").fork(
            path.join(__dirname, "worker.cjs"),
            [],
            { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
          );
          const timer = setTimeout(() => worker.kill(), 120000);
          worker.once("exit", () => {
            clearTimeout(timer);
            reject(Error("EPUB processing stopped."));
          });
          worker.once("error", reject);
          worker.once("message", (message) => {
            worker.kill();
            if (message.error) reject(Error(message.error));
            else resolve(message);
          });
          worker.send({ epub: dir });
        });
        db.exec("BEGIN");
        try {
          save({ id, ...metadata, originalPath: fs.realpathSync(file) });
          const insert = db.prepare("insert into pages values(?,?,?)");
          for (const page of pages)
            insert.run(id, page.n, JSON.stringify(page));
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
        return id;
      } catch (error) {
        fs.rmSync(dir, { recursive: true, force: true });
        throw Error("Could not import EPUB. " + error.message);
      }
    }
    await fs.promises.copyFile(file, path.join(dir, "source.pdf"));
    const p = {
      id,
      title: a.copyTitle || path.basename(file).replace(/\.pdf$/i, ""),
      language: "en",
      author: "",
      lang: a.lang?.split("+")[0] || "eng",
      force: a.force,
      newCopy: !!a.copyTitle,
      flags: [],
      count: 0,
      toc: [],
    };
    save(p);
    start(p, dir);
    return id;
  }
  const p = get(id);
  if (!p) throw Error("Unknown project");
  const dir = path.join(root, id);
  if (op === "restore") return trash.restore(id);
  if (op === "purge") {
    if (a.confirmed !== true) throw Error("Confirm permanent deletion first.");
    return trash.purge(id, a.moved);
  }
  if (trash.contains(id) && op !== "thumbnail")
    throw Error("Restore this project from Trash first.");
  if (op === "trash") {
    if (job?.id === id) throw Error("Pause before moving to Trash.");
    return trash.move(id);
  }
  if (op === "reanalyze") {
    if (job) throw Error("Pause the running conversion first.");
    if (
      dialog.showMessageBoxSync(win, {
        message: "Analyze a new copy?",
        detail:
          "This runs the latest formatting detection on the original PDF. Your edits stay in the existing project.",
        buttons: ["Cancel", "Analyze copy"],
        cancelId: 0,
      }) !== 1
    )
      return;
    return call("new", null, {
      file: path.join(dir, "source.pdf"),
      lang: p.lang?.split("+")[0] || "eng",
      force: p.force,
      copyTitle: p.title,
    });
  }
  if (op === "preview")
    return a.map((b) =>
      b.type === "image" ? null : require("./markup.cjs")(b),
    );
  if (op === "get") return { ...p, running: job?.id === id };
  if (op === "outline") {
    // Read saved blocks directly so older projects and manual edits work
    // without a migration. During import callers can request only new pages.
    const after = Number.isInteger(a.after) ? a.after : 0;
    const deleted = new Set(p.deleted);
    const rows = db
      .prepare("select n,data from pages where id=? and n>? order by n")
      .iterate(id, after);
    const headings = [];
    for (const { n, data } of rows) {
      if (deleted.has(n)) continue;
      const pageData = JSON.parse(data);
      if (pageData.deleted || pageData.fixed) continue;
      pageData.blocks.forEach((block, index) => {
        if (block.type !== "heading") return;
        const text = block.text?.trim();
        if (!text) return;
        const level = [1, 2, 3, 4, 5, 6].includes(block.level)
          ? block.level
          : 2;
        headings.push({ n, level, text, index });
      });
    }
    return headings;
  }
  if (op === "resume") return start(p, dir, a.password);
  if (op === "pause" && job?.id === id) {
    job.w.kill();
    job = null;
    return;
  }
  if (op === "page") {
    const data = page(id, a.n);
    if (!data) return null;
    if (p.format === "epub") {
      const images = {};
      for (const { asset } of data.blocks)
        if (/^asset[0-9]+$/.test(asset))
          images[asset] =
            "data:image/jpeg;base64," +
            fs.readFileSync(path.join(dir, asset + ".jpg"), "base64");
      return { data, images };
    }
    return {
      data,
      image:
        "data:image/jpeg;base64," +
        fs.readFileSync(path.join(dir, data.n + ".jpg"), "base64"),
    };
  }
  if (op === "resolve") {
    if (!page(id, a.n)) throw Error("Unknown page");
    p.flags = p.flags.filter((i) => i !== a.n);
    save(p);
    return;
  }
  if (op === "retry") {
    if (
      !page(id, a.n) ||
      !Number.isInteger(a.n) ||
      !fs.readdirSync(models).includes(a.lang + ".traineddata")
    )
      throw Error("Invalid page or language");
    const worker = require("node:child_process").fork(
      path.join(__dirname, "worker.cjs"),
      [],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
    );
    return new Promise((resolve, reject) => {
      worker.once("message", (m) => {
        worker.kill();
        if (m.error) reject(Error(m.error));
        else resolve(m.text);
      });
      worker.once("exit", () => reject(Error("OCR stopped")));
      worker.send({
        crop: path.join(dir, a.n + ".jpg"),
        models,
        box: a.box,
        lang: a.lang?.split("+")[0] || "eng",
      });
    });
  }
  if (op === "settings") {
    for (const k of ["title", "author", "language", "toc", "keep", "cover"])
      if (k in a) p[k] = a[k];
    if (a.toc) p.auto = false;
    if (
      p.cover !== "custom" &&
      (!Number.isInteger(p.cover) || p.cover < 1 || p.cover > p.count)
    )
      p.cover = 1;
    save(p);
    return;
  }
  if (op === "cover") {
    const file = dialog.showOpenDialogSync(win, {
      filters: [{ name: "Image", extensions: ["jpg", "jpeg", "png"] }],
    })?.[0];
    if (!file) return;
    const image = require("electron").nativeImage.createFromPath(file);
    if (image.isEmpty()) throw Error("Could not open image");
    fs.writeFileSync(path.join(dir, "custom.jpg"), image.toJPEG(94));
    p.cover = "custom";
    save(p);
    return;
  }
  if (op === "thumb" || op === "thumbnail") {
    let cover = p.cover || 1;
    if (p.format !== "epub" && p.deleted?.includes(cover)) {
      cover = 1;
      while (p.deleted.includes(cover)) cover++;
    }
    if (cover !== "custom" && cover > p.count) return "";
    if (op === "thumbnail") {
      const file = path.join(dir, cover + ".jpg");
      const image =
        await require("electron").nativeImage.createThumbnailFromPath(file, {
          width: 320,
          height: 420,
        });
      return image.isEmpty()
        ? ""
        : "data:image/jpeg;base64," + image.toJPEG(88).toString("base64");
    }
    return (
      "data:image/jpeg;base64," +
      fs.readFileSync(path.join(dir, cover + ".jpg"), "base64")
    );
  }
  if (op === "export") {
    const file = dialog.showSaveDialogSync(win, {
      defaultPath: p.title.replace(/[/\\:]/g, "-") + ".epub",
      filters: [{ name: "EPUB", extensions: ["epub"] }],
    });
    if (!file) return;
    if (
      p.originalPath &&
      fs.existsSync(file) &&
      fs.realpathSync(file) === p.originalPath
    )
      throw Error("Choose a new filename to preserve your original EPUB.");
    if (!file.endsWith(".epub") || file.startsWith(root + "/"))
      throw Error("Save an .epub outside the project library");
    const pages = db
      .prepare("select data from pages where id=? order by n")
      .all(id)
      .map((r) => JSON.parse(r.data));
    await require("./export.cjs")(dir, p, pages, file);
    require("electron").shell.showItemInFolder(file);
    return file;
  }
}
// Let the renderer paint the launch screen before preparing the library.
let libraryReady;
async function prepareLibrary() {
  root = path.join(app.getPath("userData"), "Library");
  models = path.join(root, "models");
  fs.mkdirSync(models, { recursive: true });
  await fs.promises.cp(path.join(__dirname, "models"), models, {
    recursive: true,
    force: false,
  });
  db = new DatabaseSync(path.join(root, "library.sqlite"));
  db.exec(
    "create table if not exists projects(id text primary key,data text);create table if not exists pages(id text,n integer,data text,primary key(id,n))",
  );
  trash = require("./trash.cjs")(db, root);
  trash.expire();
  setInterval(() => {
    if (trash.expire()) notify(null, "Trash updated");
  }, 3600000).unref();
}
app.whenReady().then(() => {
  if (!app.isPackaged)
    app.dock?.setIcon(path.join(__dirname, "assets", "Folio.png"));
  win = new BrowserWindow({
    titleBarStyle: "hidden",
    trafficLightPosition: { x: 16, y: 21 },
    backgroundColor: "#f5f7f4",
    width: 1250,
    height: 840,
    minWidth: 820,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  ipcMain.on("commit", (e, batch) => {
    try {
      if (e.senderFrame !== win.webContents.mainFrame)
        throw Error("Invalid sender");
      commit(batch);
      e.returnValue = null;
    } catch (error) {
      e.returnValue = error.message || "Could not save changes";
    }
  });
  ipcMain.handle("call", async (e, ...args) => {
    if (e.senderFrame !== win.webContents.mainFrame)
      throw Error("Invalid sender");
    libraryReady ??= prepareLibrary().catch((error) => {
      libraryReady = undefined;
      db?.close();
      db = undefined;
      throw error;
    });
    await libraryReady;
    return call(...args);
  });
  win.loadFile("index.html");
});
app.on("window-all-closed", () => {
  job?.w.kill();
  app.quit();
});
