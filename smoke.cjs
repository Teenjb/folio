const { _electron: electron } = require("playwright-core"),
  fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const sample = process.argv[2];
if (!sample) throw Error("Provide the sample PDF as a command argument");
const dir = fs.mkdtempSync("/tmp/folio-check-app-");
console.log(dir);
(async () => {
  const app = await electron.launch({
    executablePath: path.resolve(
      "dist/1.9.3/Folio-darwin-arm64/Folio.app/Contents/MacOS/Folio",
    ),
    args: ["--user-data-dir=" + dir],
  });
  try {
    const w = await app.firstWindow();
    w.on("pageerror", (e) => console.error(e.message));
    await app.evaluate(
      ({ dialog, shell }, [sample, dir]) => {
        dialog.showOpenDialogSync = () => [sample];
        dialog.showSaveDialogSync = () => dir + "/book.epub";
        shell.showItemInFolder = () => {};
      },
      [sample, dir],
    );
    await w.click("#pick");
    await w
      .waitForFunction(
        () => document.querySelector("#count").textContent.startsWith("3 /"),
        null,
        { timeout: 12000 },
      )
      .catch(() => {});
    console.log(await w.textContent("#status"), await w.textContent("#count"));
    if (await w.isVisible("#pause")) {
      await w.click("#pause");
      await w.waitForTimeout(400);
      await w.click("#pause");
    }
    await w.waitForFunction(
      () => document.querySelector("#count").textContent === "294 / 294",
      null,
      { timeout: 60000 },
    );
    await w.fill("#number", "29");
    await w.press("#number", "Enter");
    await w.press("#number", "Tab");
    await w.waitForSelector("#blocks canvas");
    console.log("blocks", await w.locator(".block").count());
    await w.waitForSelector("#navList button[data-page='29'][aria-current]");
    assert.equal(await w.textContent("#pageTotal"), "of 294");
    assert.equal(await w.locator('#navList button[data-page="1"]').count(), 0);
    await w.locator("#next").blur();
    await w.screenshot({ path: dir + "/editor.png", scale: "css" });
    await w.click("#flagsTab");
    await w.screenshot({ path: dir + "/flagged.png", scale: "css" });
    await w.click("#outlineTab");
    const area = w.locator(".block .ProseMirror").first();
    const before = await area.innerText();
    await area.fill("Sample edit");
    await w.click("#undo");
    assert.equal(await area.innerText(), before);
    await w.click("#settings");
    await w.waitForSelector("#metadata[open]");
    assert.equal(await w.locator("#toc .bar").count(), 32);
    await w.screenshot({ path: dir + "/details.png", scale: "css" });
    await w.locator(".tocMore").first().click();
    await w.waitForSelector("#toc .projectMenu:popover-open");
    await w.screenshot({ path: dir + "/actions.png", scale: "css" });
    await w.keyboard.press("Escape");
    await w.click("#close");
    await w.click("#export");
    await w.waitForFunction(() =>
      document.querySelector("#status").textContent.includes("Saved ·"),
    );
    await w.click("#back");
    await w.waitForSelector(".coverStage img");
    await w.waitForSelector("#featuredArt img");
    await w.screenshot({ path: dir + "/library.png", scale: "css" });
    await w.click("#pick");
    await w.waitForSelector("#blocks canvas");
    assert.equal(await w.inputValue("#number"), "29");
    console.log("passed", dir);
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
