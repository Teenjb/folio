const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict"),
  Zip = require("jszip");
async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-epub-ui-"));
  console.log(dir);
  const file = path.join(dir, "source.epub"),
    dest = path.join(dir, "edited.epub");
  await require("./epub.test.cjs")(file);
  const original = fs.readFileSync(file);
  const app = await require("playwright-core")._electron.launch({
    executablePath: path.resolve(
      "dist",
      require("./package.json").version,
      "Folio-darwin-arm64/Folio.app/Contents/MacOS/Folio",
    ),
    args: ["--user-data-dir=" + dir],
  });
  try {
    const w = await app.firstWindow();
    w.setDefaultTimeout(5500);
    await app.evaluate(
      ({ dialog, shell }, [file, dest]) => {
        dialog.showOpenDialogSync = () => [file];
        dialog.showSaveDialogSync = () => dest;
        shell.showItemInFolder = () => {};
      },
      [file, dest],
    );
    await w.waitForSelector(".importTile");
    assert.equal(await w.textContent("#status"), "");
    await w.click("#preferences");
    assert.equal(await w.locator('#lang option[value*="+"]').count(), 0);
    await w.keyboard.press("Escape");
    await w.click("#new");
    await w.waitForSelector(".block.heading");
    assert.equal(await w.isVisible("#mode"), false);
    assert.equal(await w.isVisible(".paper"), false);
    const heading = w.locator(".block.heading .ProseMirror").first();
    await heading.fill("Evening walks");
    await w.waitForSelector('#navList button:has-text("Evening walks")');
    await w.screenshot({ path: dir + "/editor.png", scale: "css" });
    await w.click("#next");
    await w.waitForSelector(".block.image img");
    await w.click("#back");
    await w.waitForSelector(".shelfItem");
    await w.click("#pick");
    await w.waitForSelector(".block.table");
    await w.click("#prev");
    await w.waitForSelector(".block.heading");
    assert.equal(await heading.innerText(), "Evening walks");
    await w.click("#export");
    await w.waitForFunction(() =>
      document.querySelector("#status").textContent.includes("Saved ·"),
    );
    const z = await Zip.loadAsync(fs.readFileSync(dest));
    assert.match(await z.file("s1.xhtml").async("string"), /Evening walks/);
    assert.deepEqual(fs.readFileSync(file), original);
    console.log("EPUB round trip passed");
  } finally {
    await app.close();
  }
}
run().catch((e) => {
  console.error(e.message.slice(0, 500));
  process.exitCode = 1;
});
