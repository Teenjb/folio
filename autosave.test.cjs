const { _electron: electron } = require("playwright-core"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-save-")),
  sample = path.join(dir, "input.pdf");
require("node:child_process").execFileSync(process.execPath, [
  "rich.test.cjs",
  "--fixture",
  sample,
]);
async function run() {
  let app;
  async function launch() {
    app = await electron.launch({
      executablePath: path.resolve(
        "dist",
        process.argv[2]?.match(/^\d+\.\d+\.\d+$/)?.[0] ||
          require("./package.json").version,
        "Folio-darwin-arm64/Folio.app/Contents/MacOS/Folio",
      ),
      args: ["--user-data-dir=" + dir],
    });
    const w = await app.firstWindow();
    w.setDefaultTimeout(8000);
    await app.evaluate(
      ({ dialog }, file) => (dialog.showOpenDialogSync = () => [file]),
      sample,
    );
    await w.waitForSelector(".importTile");
    return w;
  }
  const db = path.join(dir, "Library/library.sqlite");
  function stats() {
    const commits = fs.readFileSync(db).readUInt32BE(24);
    const bytes = +require("node:child_process").execFileSync("python3", [
      "-c",
      `
import ctypes
usage=(ctypes.c_uint64*21)()
assert ctypes.CDLL(None).proc_pid_rusage(${app.process().pid},2,usage)==0
print(usage[19])`,
    ]);
    return { commits, bytes };
  }
  try {
    let w = await launch();
    await w.click("#pick");
    await w.waitForSelector("#export:enabled");
    await w.click("#next");
    await w.waitForSelector(".block.quote");
    const heading = () => w.locator(".block.heading .ProseMirror").first();
    await heading().click();
    await w.keyboard.press("End");
    await w.waitForTimeout(800);
    const before = stats();
    await w.keyboard.type("abcde".repeat(20), { delay: 35 });
    await w.waitForFunction(
      () => document.querySelector("#status").textContent === "Saved",
    );
    await w.waitForTimeout(800);
    const after = stats();
    console.log(
      "100 keys",
      before,
      after,
      "delta",
      after.commits - before.commits,
      after.bytes - before.bytes,
    );
    if (process.argv[2] === "1.8.1") return;
    assert.equal(after.commits - before.commits, 1);
    const counter = () => fs.readFileSync(db).readUInt32BE(24);
    await heading().fill("Undo test");
    await w.click("#undo");
    await w.waitForFunction(
      () => document.querySelector("#status").textContent === "Saved",
    );
    assert.equal(counter(), after.commits, "undo to original must not commit");
    if (process.argv.includes("--checkpoint")) {
      const start = Date.now();
      for (let i = 0; Date.now() - start < 31500; i++) {
        await heading().fill("Continuous edit " + i);
        await w.waitForTimeout(900);
      }
      assert.equal(
        counter(),
        after.commits + 1,
        "checkpoint during continuous editing",
      );
      console.log("30 second checkpoint passed");
    }
    const database = new (require("node:sqlite").DatabaseSync)(db);
    database.exec(
      "CREATE TRIGGER failSave BEFORE UPDATE ON pages BEGIN SELECT RAISE(ABORT,'test failure'); END",
    );
    await heading().fill("Retained after failure");
    await w.click("#next");
    await w.waitForSelector("#saveFailure");
    assert.equal(await w.inputValue("#number"), "2");
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].close();
    });
    await w.waitForTimeout(300);
    assert.equal(await heading().innerText(), "Retained after failure");
    database.exec("DROP TRIGGER failSave");
    database.close();
    await w.click("#saveFailure");
    await w.waitForSelector("#saveFailure", { state: "hidden" });
    console.log("No-op, failed save, close veto and retry passed");
    await heading().fill("Before switching pages");
    await w.click("#next");
    await w.waitForSelector(".block.list");
    await w.click("#prev");
    await w.waitForSelector(".block.quote");
    assert.equal(await heading().innerText(), "Before switching pages");
    await heading().fill("Close immediately");
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].close(),
    );
    await app.close().catch(() => {});
    app = null;
    w = await launch();
    await w.click("#pick");
    await w.waitForSelector(".block.quote");
    assert.equal(await heading().innerText(), "Close immediately");
    await w.click("#settings");
    await w.fill("#bookTitle", "New title");
    await w.fill("#author", "New author");
    await w.locator("#toc .entry input").first().fill("New chapter");
    await app.close();
    app = null;
    w = await launch();
    await w.click("#pick");
    await w.waitForSelector(".block.quote");
    await w.click("#settings");
    assert.equal(await w.inputValue("#bookTitle"), "New title");
    assert.equal(await w.inputValue("#author"), "New author");
    assert.equal(
      await w.locator("#toc .entry input").first().inputValue(),
      "New chapter",
    );
    console.log("Page switch, window close and quit passed");
  } finally {
    await app?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
