const { _electron: electron } = require("playwright-core");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const dir = fs.mkdtempSync("/tmp/folio-launch-");
console.log(dir);
async function run() {
  const app = await electron.launch({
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
    await w.waitForSelector("#splash", { state: "detached" });
    await w.waitForSelector(".importTile");
    await w.emulateMedia({ reducedMotion: "no-preference" });
    await w.addInitScript(() => {
      const original = window.requestAnimationFrame;
      // Hold the startup paint gate to simulate a late first frame.
      let first = true;
      window.requestAnimationFrame = (cb) => {
        if (!first) return original.call(window, cb);
        first = false;
        window.release = () => original.call(window, cb);
      };
    });
    await w.reload();
    await w.waitForSelector("#splash");
    await w.waitForFunction(() => !!window.release);
    await w.waitForTimeout(1450);
    assert.equal(await w.isVisible("#library"), false);
    await w.screenshot({ path: dir + "/Splash.png", scale: "css" });
    await w.evaluate(() => window.release());
    await w.waitForSelector("#splash", { state: "detached" });
    await w.waitForSelector(".importTile");
    await w.emulateMedia({ reducedMotion: "reduce" });
    await w.reload();
    await w.waitForFunction(() => !!window.release);
    assert.equal(
      await w
        .locator("#splash")
        .evaluate((s) => s.getAnimations({ subtree: true }).length),
      0,
    );
    await w.evaluate(() => window.release());
    await w.waitForSelector(".importTile");
    console.log("Normal launch, delayed readiness and reduced motion passed");
  } finally {
    await app.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
