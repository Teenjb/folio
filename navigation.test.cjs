const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { version } = require("./package.json");

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-navigation-"));
  console.log(dir);
  const sample = path.join(dir, "input.pdf");
  execFileSync(process.execPath, ["rich.test.cjs", "--fixture", sample]);
  const args = ["--user-data-dir=" + dir];
  const app = await electron.launch(
    process.argv.includes("--packaged")
      ? {
          executablePath: path.resolve(
            "dist",
            version,
            "Folio-darwin-arm64/Folio.app/Contents/MacOS/Folio",
          ),
          args,
        }
      : { args: [...args, "."] },
  );
  try {
    const w = await app.firstWindow();
    w.setDefaultTimeout(7500);
    const errors = [];
    w.on("pageerror", (error) => errors.push(error.message));
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialogSync = () => [file];
    }, sample);
    const rows = w.locator("#navList button");
    const heading = (text) => rows.filter({ hasText: text });
    async function jump(page) {
      await w.fill("#number", String(page));
      await w.press("#number", "Enter");
    }
    await w.waitForSelector(".importTile");
    await w.keyboard.press("Meta+/");
    await w.waitForSelector("#shortcuts[open]");
    await w.keyboard.press("Escape");
    await w.keyboard.press("Meta+f");
    assert.equal(await w.evaluate(() => document.activeElement.id), "search");
    await w.keyboard.press("Meta+o");
    await w.waitForSelector("#export:enabled");
    assert.equal(await w.isVisible("#new"), false);
    await w.waitForSelector("#sidebar");
    await w.click("#outlineTab");
    await heading("Morning observations").click();
    await w.waitForSelector(".block.quote");
    assert.equal(await w.inputValue("#number"), "2");

    const current = heading("Morning observations");
    assert.equal(
      await current.evaluate((b) => getComputedStyle(b).outlineStyle),
      "none",
    );
    await w.keyboard.press("ArrowDown");
    await w.waitForSelector(".block.list");
    await w.keyboard.press("ArrowUp");
    await w.waitForSelector(".block.quote");
    assert.match(
      await current.evaluate((b) => getComputedStyle(b).boxShadow),
      /inset/,
    );
    await w
      .locator("#sidebar")
      .screenshot({ path: dir + "/sidebar.png", scale: "css" });
    await w.click("#settings");
    const entry = w.locator("#toc .entry input").first();
    await entry.click();
    assert.equal(
      await entry.evaluate((b) => getComputedStyle(b).outlineOffset),
      "-2px",
    );
    await w
      .locator("#metadata")
      .screenshot({ path: dir + "/fields.png", scale: "css" });
    await w.click("#close");
    const title = w.locator(".block.heading .ProseMirror").first();
    await title.fill("Dawn observations");
    await heading("Dawn observations").waitFor();
    await w.click("#next");
    await w.waitForSelector(".block.list");
    assert.equal(await w.inputValue("#number"), "3");
    await w.click("#prev");
    await w.waitForSelector(".block.quote");
    assert.equal(await title.innerText(), "Dawn observations");

    await title.press("ArrowLeft");
    await title.press("ArrowRight");
    await title.press("PageDown");
    assert.equal(await w.inputValue("#number"), "2");
    await w.keyboard.press("Meta+g");
    assert.equal(await w.evaluate(() => document.activeElement.id), "number");
    await w.fill("#number", "5");
    await w.keyboard.press("Escape");
    assert.equal(await w.inputValue("#number"), "2");
    await w.keyboard.press("PageDown");
    await w.waitForSelector(".block.list");
    await w.keyboard.press("PageUp");
    await w.waitForSelector(".block.quote");
    await w.keyboard.press("ArrowRight");
    await w.waitForSelector(".block.list");
    await w.keyboard.press("ArrowLeft");
    await w.waitForSelector(".block.quote");
    await w.keyboard.press("Meta+1");
    await w.keyboard.press("ArrowDown");
    await w.waitForSelector(".block.list");
    await w.keyboard.press("ArrowUp");
    await w.waitForSelector(".block.quote");
    await w.keyboard.press("Meta+d");
    await w.waitForSelector("#metadata[open]");
    await w.keyboard.press("ArrowRight");
    assert.equal(await w.inputValue("#number"), "2");
    await w.keyboard.press("Escape");
    await w.keyboard.press("Meta+/");
    await w.waitForSelector("#shortcuts[open]");
    await w.screenshot({ path: dir + "/keys.png", scale: "css" });
    await w.keyboard.press("Escape");
    await jump(5);
    await w.waitForSelector("#blocks .ProseMirror em");
    assert.equal(await w.inputValue("#number"), "5");
    await w.click("#flagsTab");
    await rows.first().click();
    await w.waitForSelector("#blocks table");
    assert.equal(await w.inputValue("#number"), "4");
    await w.click("#deletePage");
    await w.click("#confirmRemove");
    await w.waitForSelector('#blocks h2:text("Page 4 deleted")');
    assert.equal(await rows.count(), 0);
    await w.click("#outlineTab");
    assert.equal(await heading("Garden counts").count(), 0);
    await heading("Dawn observations").click();
    await w.waitForSelector(".block.quote");
    await w.click("#deletedTab");
    await rows.first().click();
    await w.waitForSelector('#blocks h2:text("Page 4 deleted")');
    await w.click("#deletePage");
    await w.waitForSelector("#blocks table");
    assert.equal(await rows.count(), 0);
    await w.click("#outlineTab");
    await heading("Garden counts").waitFor();
    await w.click("#flagsTab");
    await rows.first().waitFor();
    await w.getByRole("button", { name: "Mark reviewed" }).click();
    await rows.first().waitFor({ state: "detached" });
    await w.click("#back");
    await w.waitForSelector("#new");
    await w.waitForSelector(".shelfItem");
    await w.click("#pick");
    await w.waitForSelector("#blocks table");
    await w.click("#outlineTab");
    await heading("Dawn observations").waitFor();
    assert.equal(await w.inputValue("#number"), "4");
    await w.setViewportSize({ width: 820, height: 640 });
    assert.equal(
      await w.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await w.waitForSelector("#sidebar", { state: "hidden" });
    await w.click("#toggleSidebar");
    await heading("Dawn observations").click();
    await w.waitForSelector(".block.quote");
    await w.waitForSelector("#sidebar", { state: "hidden" });
    await jump(1);
    await w.waitForSelector("#prev:disabled");
    await jump(6);
    await w.waitForSelector("#next:disabled");
    assert.deepEqual(errors, []);
    console.log("Editor navigation passed");
  } finally {
    await app.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
