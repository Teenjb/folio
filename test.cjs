const test = require("node:test"),
  assert = require("node:assert/strict"),
  { PDFDocument } = require("pdf-lib"),
  fs = require("node:fs"),
  Zip = require("jszip"),
  { createCanvas } = require("@napi-rs/canvas");
const { convert } = require("./engine.cjs"),
  book = require("./export.cjs");
const temp = (t) => {
  let d = fs.mkdtempSync("/tmp/folio-test-");
  t.after(() => fs.rmSync(d, { recursive: true }));
  return d;
};
test("selectable PDF, paragraph joining, cover, navigation and resume", async (t) => {
  const dir = temp(t),
    pdf = await PDFDocument.create();
  pdf.addPage([500, 700]).drawText("COVER");
  let page = pdf.addPage([500, 700]);
  page.drawText("This is a test", { x: 70, y: 600, size: 14 });
  page.drawText("on two lines.", { x: 50, y: 582, size: 14 });
  fs.writeFileSync(dir + "/source.pdf", await pdf.save());
  const data = [];
  await convert(dir, { done: [1] }, (x) => data.push(x));
  assert.equal(data.length, 2);
  assert.equal(data[1].blocks[0].text, "This is a test on two lines.");
  const all = [];
  await convert(dir, {}, (x) => all.push(x));
  const file = dir + "/test.epub";
  await book(
    dir,
    {
      id: crypto.randomUUID(),
      title: "A & B",
      total: 2,
      toc: [{ title: "Read", n: 2 }],
    },
    all.slice(1),
    file,
  );
  const zip = await Zip.loadAsync(fs.readFileSync(file));
  assert.equal(
    await zip.file("mimetype").async("text"),
    "application/epub+zip",
  );
  assert.match(await zip.file("nav.xhtml").async("text"), /s2.xhtml#p2/);
  assert.match(await zip.file("book.opf").async("text"), /A &amp; B/);
});
for (const [lang, text] of [
  ["eng", "This is a simple reading test"],
  ["ind", "Saya suka membaca buku setiap hari"],
]) {
  test("local OCR " + lang, async (t) => {
    const dir = temp(t),
      pdf = await PDFDocument.create(),
      c = createCanvas(1000, 1400),
      ctx = c.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 1000, 1400);
    ctx.fillStyle = "black";
    ctx.font = "40px Arial";
    for (let y = 100; y < 700; y += 70) ctx.fillText(text, 60, y);
    ctx.fillRect(100, 900, 550, 200);
    pdf
      .addPage([500, 700])
      .drawImage(await pdf.embedPng(c.toBuffer("image/png")), {
        x: 0,
        y: 0,
        width: 500,
        height: 700,
      });
    fs.writeFileSync(dir + "/source.pdf", await pdf.save());
    let result;
    await convert(dir, { lang }, (p) => (result = p));
    assert.ok(
      result.blocks.some((b) => b.text?.includes(text)),
      JSON.stringify(result.blocks).slice(0, 500),
    );
    assert.ok(result.blocks.some((b) => b.type === "image"));
  });
}
test("incomplete jobs cannot replace an existing export", async (t) => {
  const dir = temp(t),
    file = dir + "/saved.epub";
  fs.writeFileSync(file, "prior");
  await assert.rejects(book(dir, { total: 2 }, [], file));
  assert.equal(fs.readFileSync(file, "utf8"), "prior");
});
test("deleting source pages changes the cover, removes navigation and keeps stable page numbers", async (t) => {
  const dir = temp(t),
    file = dir + "/book.epub";
  for (const n of [1, 2, 3])
    fs.writeFileSync(dir + "/" + n + ".jpg", String(n));
  const pages = [1, 2, 3].map((n) => ({
    n,
    deleted: n !== 2,
    blocks: [{ type: "text", text: "source " + n, box: [0, 0, 1, 1] }],
    links: [{ n: 3, x: 0, y: 0 }],
  }));
  const spec = {
    id: crypto.randomUUID(),
    title: "Test",
    keep: true,
    cover: 1,
    total: 3,
    toc: [{ title: "Removed", n: 3 }],
  };
  await book(dir, spec, pages, file);
  const zip = await Zip.loadAsync(fs.readFileSync(file));
  assert.equal(await zip.file("cover.jpg").async("string"), "2");
  const html = await zip.file("s2.xhtml").async("string");
  assert.match(html, /source 2/);
  assert.doesNotMatch(html, /source [13]|#p3/);
  const nav = await zip.file("nav.xhtml").async("string");
  assert.match(nav, /s2.xhtml#p2/);
  assert.doesNotMatch(nav, /Removed/);
  pages[1].deleted = true;
  await assert.rejects(book(dir, spec, pages, file), /Restore/);
});
