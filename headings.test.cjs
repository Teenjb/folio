const test = require("node:test"),
  assert = require("node:assert/strict");
const { PDFDocument, StandardFonts } = require("pdf-lib");
const { convert } = require("./engine.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const markup = require("./markup.cjs");
test("document typography yields H1–H6 without promoting quotes or bold prose", async (t) => {
  const doc = await PDFDocument.create();
  const strong = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const size of [26, 24, 22, 20, 18, 16]) {
    for (let i = 0; i < 2; i++) {
      const page = doc.addPage();
      page.drawText("Section title", { size, font: strong, x: 50, y: 740 });
      page.drawText("“A large quotation”", { size: 24, x: 50, y: 650 });
      page.drawText("An emphasized paragraph that continues", {
        size: 16,
        font: strong,
        x: 50,
        y: 550,
      });
      page.drawText("on a second line without punctuation", {
        size: 16,
        font: strong,
        x: 50,
        y: 531,
      });
      page.drawText("Bold body copy", {
        size: 12,
        font: strong,
        x: 50,
        y: 450,
      });
      for (let j = 0; j < 6; j++)
        page.drawText("This is ordinary text that establishes the body size.", {
          size: 12,
          x: 50,
          y: 400 - j * 18,
        });
    }
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-levels-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "source.pdf"), await doc.save());
  await convert(dir, {}, (p) => {
    if (!p.n) return;
    const level = Math.ceil(p.n / 2);
    const titles = p.blocks.filter((b) => b.type === "heading");
    assert.deepEqual(
      titles.map((b) => [b.text, b.level]),
      [["Section title", level]],
    );
    assert.match(markup(titles[0]), new RegExp("^<h" + level + ">"));
  });
});
