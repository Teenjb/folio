const { _electron: electron } = require("playwright-core");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const dir = fs.mkdtempSync("/tmp/folio-library-");
console.log(dir);
const sample = path.join(dir, "input.pdf");
require("node:child_process").execFileSync(process.execPath, [
  "rich.test.cjs",
  "--fixture",
  sample,
]);
async function run() {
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
    w.setDefaultTimeout(6000);
    w.on("pageerror", (e) => errors.push(e.message));
    const shot = async (name) => {
      await w.waitForTimeout(240);
      await w.screenshot({ path: path.join(dir, name + ".png"), scale: "css" });
    };
    await app.evaluate(({ dialog }, sample) => {
      dialog.showOpenDialogSync = () => [sample];
    }, sample);
    await w.waitForSelector(".importTile");
    assert.equal(await w.innerText("#new"), "Import");
    assert.match(await w.innerText(".importTile"), /PDF or EPUB/);
    await shot("empty");
    await w.click("#preferences");
    await w.waitForSelector("#prefs[open]");
    await shot("settings");
    if (process.argv.includes("--download")) {
      await w.getByLabel("Download French").click();
      await w.waitForFunction(
        () =>
          document.getElementById("packStatus").textContent ===
          "French installed",
        null,
        { timeout: 30000 },
      );
      assert.equal(await w.locator("#lang option[value=fra]").count(), 1);
    }
    await w.click("#lang");
    await w.waitForSelector("#lang:open");
    await shot("languages");
    await w.click("#lang option[value=eng]");
    assert.equal(await w.inputValue("#lang"), "eng");
    await w.keyboard.press("Escape");
    await w.click("#pick");
    await w.waitForFunction(
      () => document.querySelector("#count").textContent === "6 / 6",
    );
    await w.click("#next");
    await w.waitForSelector(".block.quote");
    await w.locator(".block.heading select").last().click();
    await w.waitForSelector(".block.heading select:open");
    await shot("levels");
    await w.keyboard.press("Escape");
    await w.waitForSelector("select:open", { state: "detached" });
    await w.click("#back");
    await w.waitForSelector(".coverStage img");
    await shot("one");
    const first = await w.getAttribute(".coverStage img", "src");
    await w.click("#pick");
    await w.waitForSelector(".block.quote");
    assert.equal(await w.inputValue("#number"), "2");
    await w.click("#settings");
    await w.click("#add");
    await w.fill("#toc .bar:last-child .entry input", "Sample chapter");
    await w.click("#add");
    await w.locator(".tocMore").last().click();
    await w.click("#toc :popover-open button:text-is('Indent')");
    await w.locator(".tocMore").last().click();
    await w.click("#toc :popover-open button:text-is('Remove entry')");
    assert.equal(
      await w.locator("#toc .bar:last-child .entry input").inputValue(),
      "Sample chapter",
    );
    await shot("details");
    await w.click("#current");
    await w.waitForTimeout(200);
    await w.click("#close");
    await w.click("#back");
    await w.waitForSelector(".coverStage img");
    assert.notEqual(await w.getAttribute(".coverStage img", "src"), first);
    await w.click(".more");
    await w.waitForSelector(".projectMenu:popover-open");
    await w.keyboard.press("Escape");
    await w.click("#preferences");
    assert.equal(await w.inputValue("#lang"), "eng");
    await w.keyboard.press("Escape");
    for (let i = 0; i < 4; i++) {
      await w.click("#new");
      await w.waitForSelector("#editor:not([hidden])");
      await w.waitForFunction(
        () =>
          document.querySelector("#count").textContent === "6 / 6" &&
          !document.querySelector("#export").disabled,
      );
      await w.click("#settings");
      await w.fill(
        "#bookTitle",
        ["Field notes", "Northern lights", "In the garden", "Notes on reading"][
          i
        ],
      );
      await w.fill("#author", "Author " + i);
      await w.click("#close");
      await w.click("#back");
      await w.waitForFunction(
        (count) => document.querySelectorAll(".shelfItem").length === count,
        i + 2,
      );
    }
    await w.click("#sort");
    await w.waitForSelector("#sort:open");
    await shot("sort");
    await w.keyboard.press("ArrowDown");
    await w.keyboard.press("Enter");
    assert.equal(await w.inputValue("#sort"), "title");
    await w.waitForSelector(".coverStage img");
    await shot("many");
    await w.fill("#search", "Author 3");
    assert.equal(await w.locator(".shelfItem").count(), 1);
    await w.fill("#search", "absent");
    await w.click(".empty button");
    await w.setViewportSize({ width: 820, height: 640 });
    await shot("narrow");
    await w.click("#list");
    await shot("list");
    assert.equal(
      await w.evaluate(() => document.body.scrollWidth <= innerWidth),
      true,
    );
    const project = w.locator(".shelfItem").first();
    const title = await project.locator(".openBook").getAttribute("aria-label");
    for (const action of ["Escape", "Cancel", "Delete"]) {
      await project.locator(".more").click();
      await w.getByText("Move to Trash", { exact: true }).first().click();
      await w.waitForSelector("#removeDialog[open]");
      assert.ok((await w.textContent("#removeTitle")).includes(title.slice(5)));
      assert.equal(
        await w.evaluate(() => document.activeElement.value),
        "cancel",
      );
      if (action === "Escape") {
        await shot("delete");
        await w.keyboard.press("Escape");
      } else if (action === "Cancel")
        await w.click("#removeDialog [value=cancel]");
      else await w.click("#confirmRemove");
      await w.waitForSelector("#removeDialog", { state: "hidden" });
      if (action === "Delete")
        await w.waitForFunction(
          () => document.querySelectorAll(".shelfItem").length === 4,
        );
      else assert.equal(await w.locator(".shelfItem").count(), 5);
    }
    await w.keyboard.press("Meta+z");
    await w.waitForFunction(
      () => document.querySelectorAll(".shelfItem").length === 5,
    );
    await project.locator(".more").click();
    await w.getByText("Move to Trash", { exact: true }).first().click();
    await w.click("#confirmRemove");
    await w.waitForFunction(
      () => document.querySelectorAll(".shelfItem").length === 4,
    );
    await w.click("#openTrash");
    await shot("trash");
    await w.click(".trashRow button:last-child");
    await w.keyboard.press("Escape");
    await w.click(".trashRow button:last-child");
    await w.click("#confirmRemove");
    await w.waitForSelector(".trashRow", { state: "detached" });
    assert.ok(fs.existsSync(sample));
    assert.deepEqual(errors, []);
    console.log("Library passed");
  } finally {
    await app.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
