const { _electron: electron } = require("playwright-core");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const dir = fs.mkdtempSync("/tmp/folio-ui-rich-");
console.log(dir);
const sample = path.join(dir, "input.pdf");
require("node:child_process").execFileSync(process.execPath, [
  "rich.test.cjs",
  "--fixture",
  sample,
]);
async function test() {
  const app = await electron.launch(
    process.argv.includes("--packaged")
      ? {
          executablePath: path.resolve(
            "dist/1.9.3/Folio-darwin-arm64/Folio.app/Contents/MacOS/Folio",
          ),
          args: ["--user-data-dir=" + dir],
        }
      : { args: ["--user-data-dir=" + dir, "."] },
  );
  try {
    const w = await app.firstWindow();
    const errors = [];
    w.setDefaultTimeout(7500);
    w.on("pageerror", (e) => errors.push(e.message));
    await app.evaluate(
      ({ dialog, shell }, [sample, dir]) => {
        dialog.showOpenDialogSync = () => [sample];
        dialog.showSaveDialogSync = () => dir + "/rich.epub";
        shell.showItemInFolder = () => {};
      },
      [sample, dir],
    );
    await w.click("#pick");
    await w.waitForFunction(
      () =>
        !document.querySelector("#export").disabled &&
        document.querySelector("#count").textContent.length > 0,
    );
    await w.click("#preview");
    for (const [sel, count] of [
      ["blockquote", 1],
      ["li", 6],
      ["th", 3],
      ["em", 1],
    ]) {
      await w.click("#next");
      await w.waitForSelector("#blocks " + sel);
      assert.equal(await w.locator("#blocks " + sel).count(), count);
    }
    await w.click("#prev");
    await w.waitForSelector("#blocks table");
    await w.screenshot({ path: dir + "/table.png" });
    await w.click("#preview");
    const field = w.getByLabel("Row 2 column 2");
    await field.click();
    await w.waitForSelector(".cellbar button:enabled");
    assert.equal(await w.textContent(".cellbar span"), "Row 2 · Col 2");
    await field.fill("Swallow");
    await field.press("Meta+a");
    await w.click('[data-format="strong"]');
    await field.locator("strong").waitFor();
    await field.press("Meta+i");
    await field.locator("em").waitFor();
    await w.screenshot({ path: dir + "/edit.png" });
    await w.getByLabel("Insert text after block 1", { exact: true }).click();
    const added = w.locator(".block").nth(1).locator(".ProseMirror");
    await added.pressSequentially("A new paragraph");
    await added.press("Meta+a");
    await added.press("Meta+b");
    await added.locator("strong").waitFor();
    await w.click("#next");
    await w.waitForSelector(".ProseMirror em");
    await w.waitForSelector(".ProseMirror strong");
    await w.click("#next");
    await w.waitForSelector("#blocks li");
    await w.click("#deletePage");
    await w.click("#confirmRemove");
    await w.waitForSelector('#blocks h2:text("Page 6 deleted")');
    await w.click("#undo");
    await w.waitForSelector("#blocks li");
    await w.click("#redo");
    await w.waitForSelector('#blocks h2:text("Page 6 deleted")');
    await w.click("#prev");
    await w.waitForSelector(".ProseMirror em");
    await w.click("#prev");
    await field.locator("strong").waitFor();
    await field.locator("em").waitFor();
    await added.locator("strong").waitFor();
    await w.setViewportSize({ width: 820, height: 620 });
    await w.screenshot({ path: dir + "/narrow.png" });
    assert.equal(
      await w.evaluate(() => document.body.scrollWidth <= innerWidth),
      true,
    );

    await w.click("#preview");
    await w.waitForSelector('td strong em:text("Swallow")');
    await w.click("#export");
    await w.waitForFunction(() =>
      document.querySelector("#status").textContent.includes("Saved ·"),
    );
    const zip = await require("jszip").loadAsync(
      fs.readFileSync(dir + "/rich.epub"),
    );
    const xhtml = (
      await Promise.all(
        zip.file(/\.xhtml$/).map((entry) => entry.async("text")),
      )
    ).join("");
    assert.match(xhtml, /<strong>A new paragraph<\/strong>/);
    assert.match(xhtml, /<strong><em>Swallow<\/em><\/strong>/);
    assert.doesNotMatch(xhtml, /id="p6"|#p6"/);
    assert.deepEqual(errors, []);
    console.log("Packaged UI preview and edited export passed");
  } finally {
    await app.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
