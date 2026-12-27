const { _electron: electron } = require("playwright-core"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-restore-")),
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
  try {
    let w = await launch();
    await w.click("#pick");
    await w.waitForSelector("#export:enabled");
    await w.click("#next");
    await w.waitForSelector(".block.quote");
    await w
      .locator(".block.heading .ProseMirror")
      .first()
      .fill("An edited section");
    await w.click("#settings");
    await w.fill("#bookTitle", "Saved manuscript");
    await w.fill("#author", "Edited author");
    await w.click("#current");
    await w.waitForTimeout(200);
    await w.click("#close");
    await w.click("#back");
    const snapshot = () =>
      w.evaluate(async () => {
        const project = (await api.call("list")).items[0];
        const pages = [];
        for (let n = 1; n <= project.count; n++)
          pages.push((await api.call("page", project.id, { n })).data);
        return { project, pages, cover: await api.call("thumb", project.id) };
      });
    const before = await snapshot();
    assert.equal(before.project.cover, 2);
    assert.equal(before.project.title, "Saved manuscript");
    assert.ok(
      before.pages[1].blocks.some((b) => b.text === "An edited section"),
    );
    await w.click(".more");
    await w.click(".projectMenu:popover-open button:last-child");
    await w.click("#confirmRemove");
    await w.waitForSelector(".shelfItem", { state: "detached" });
    await app.close();
    app = null;
    w = await launch();
    await w.click("#openTrash");
    await w.click(".trashRow button:first-of-type");
    await w.waitForSelector(".shelfItem", { state: "attached" });
    assert.deepEqual(await snapshot(), before);
    await w.click("#trash form button");
    await w.click("#pick");
    await w.waitForSelector(".block.quote");
    assert.equal(await w.inputValue("#number"), "2");
    console.log("Restart and restore passed");
  } finally {
    await app?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e.message.slice(0, 450));
  process.exitCode = 1;
});
