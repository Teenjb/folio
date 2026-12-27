// Generate the same small, original PDF for manual reading checks with
// node rich.test.cjs --fixture /tmp/folio-rich.pdf
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const assert = require("node:assert/strict");
const { PDFDocument, StandardFonts } = require("pdf-lib");
const Zip = require("jszip");

async function fixture() {
  const pdf = await PDFDocument.create();
  pdf.setTitle("A field notebook");
  pdf.setAuthor("Folio tests");
  const body = await pdf.embedFont(StandardFonts.Helvetica);
  const strong = await pdf.embedFont(StandardFonts.HelveticaBold);
  const em = await pdf.embedFont(StandardFonts.HelveticaOblique);
  let page;
  function draw(text, x, y, size = 13, font = body) {
    page.drawText(text, { x, y, size, font });
    return x + font.widthOfTextAtSize(text, size);
  }
  function start(title) {
    page = pdf.addPage([540, 720]);
    draw(title, 50, 650, 24, strong);
  }
  start("A field notebook");
  draw("Observations from the city garden", 50, 600, 16);
  start("Morning observations");
  draw("The rain stopped at six. Our guide opened the gate.", 50, 598);
  draw("“Listen to the silence", 78, 533, 22, em);
  draw("before the birds return.”", 78, 505, 22, em);
  draw("— A field guide", 280, 475, 12);
  draw("We counted the sparrows on the nearest fence.", 50, 422);
  draw("At noon we repeated the count in the shade.", 50, 389);
  draw("After sunset, another team checked the results.", 50, 356);
  start("Packing list");
  draw("Bring the following equipment.", 50, 595);
  draw("•", 63, 538);
  draw("Pencils & paper", 87, 538);
  draw("• A pocket lens", 63, 511);
  draw("• A raincoat", 63, 484);
  draw("Do these tasks in order.", 50, 417);
  draw("1.", 63, 367);
  draw("Count the birds.", 87, 367);
  draw("2. Record the weather.", 63, 340);
  draw("3. Check the feeders.", 63, 313);
  draw("Review the notes at the end of each day.", 50, 250);
  start("Garden counts");
  draw("Three sites were checked before noon.", 50, 595);
  for (const [i, row] of [
    ["Site", "Species", "Count"],
    ["West & East", "Robin", "12"],
    ["North", "Thrush", "< 5"],
    ["South", "Starling", "20"],
  ].entries()) {
    row.forEach((s, j) =>
      draw(s, [54, 219, 377][j], 530 - i * 33, 13, i === 0 ? strong : body),
    );
  }
  draw("Only birds seen in the garden are included.", 50, 345);
  start("In the margin");
  let x = draw("The ", 50, 595);
  x = draw("bold", x, 595, 13, strong);
  x = draw(" mark means ", x, 595);
  x = draw("unusual", x, 595, 13, em);
  draw(" activity.", x, 595);
  draw("Plain text resumes here.", 50, 556);
  draw("Keep <tags> & symbols as literal text.", 50, 520);
  start("Drawn markers");
  draw("Inspect all three sites.", 50, 595);
  for (const [index, label] of ["Orchard", "Pond", "Stream"].entries()) {
    const y = 550 - index * 32;
    page.drawCircle({ x: 69, y: y + 4, size: 2.3 });
    draw(label, 81, y);
  }
  draw("End of the visit.", 50, 370);
  return pdf.save();
}

if (process.argv[2] === "--fixture") {
  fixture().then((bytes) => fs.writeFileSync(process.argv[3], bytes));
} else {
  const { test, before, after } = require("node:test");
  const { convert } = require("./engine.cjs");
  const book = require("./export.cjs");
  let dir, zip;
  const pages = [];
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-rich-"));
    fs.writeFileSync(path.join(dir, "source.pdf"), await fixture());
    await convert(dir, {}, (page) => {
      if (page.n) pages.push(page);
    });
    const file = path.join(dir, "book.epub");
    await book(
      dir,
      {
        id: randomUUID(),
        title: "A field notebook",
        total: pages.length,
        toc: pages.slice(1).map((p) => ({ title: "Chapter " + p.n, n: p.n })),
      },
      pages,
      file,
    );
    zip = await Zip.loadAsync(fs.readFileSync(file));
  });
  after(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });
  const blocks = (n, type) =>
    pages[n - 1].blocks.filter((b) => b.type === type);
  const chapter = (n) => zip.file("s" + n + ".xhtml").async("string");
  test("large quotation stays out of headings while a genuine heading survives", async () => {
    const html = await chapter(2);
    assert.ok(
      blocks(2, "quote").some((b) => b.text.includes("Listen to the silence")),
    );
    assert.deepEqual(
      blocks(2, "heading").map((b) => b.text),
      ["Morning observations"],
    );
    assert.match(
      html,
      /<blockquote\b[^>]*>[\s\S]*Listen to the silence[\s\S]*before the birds return[\s\S]*<\/blockquote>/,
    );
    assert.doesNotMatch(html, /<h[1-6]\b[^>]*>[^<]*“Listen/);
    assert.match(html, /<h[1-6]\b[^>]*>.*Morning observations/);
  });
  test("bullet and numbered lists keep item boundaries and omit duplicate markers", async () => {
    const lists = blocks(3, "list");
    assert.equal(lists.length, 2);
    assert.ok(!lists[0].ordered);
    assert.deepEqual(lists[0].items, [
      "Pencils & paper",
      "A pocket lens",
      "A raincoat",
    ]);
    assert.ok(lists[1].ordered);
    assert.deepEqual(lists[1].items, [
      "Count the birds.",
      "Record the weather.",
      "Check the feeders.",
    ]);
    const html = await chapter(3);
    assert.match(html, /<ul\b[^>]*>[\s\S]*Pencils &amp; paper[\s\S]*<\/ul>/);
    assert.match(html, /<ol\b[^>]*>[\s\S]*Check the feeders\.[\s\S]*<\/ol>/);
    assert.equal(html.match(/<li\b/g)?.length, 6);
    assert.doesNotMatch(html, /<li[^>]*>\s*(?:•|\d+\.\s)/);
  });
  test("borderless data table retains cell order and semantic headers", async () => {
    const tables = blocks(4, "table");
    assert.equal(tables.length, 1);
    assert.ok(tables[0].header);
    assert.deepEqual(tables[0].rows, [
      ["Site", "Species", "Count"],
      ["West & East", "Robin", "12"],
      ["North", "Thrush", "< 5"],
      ["South", "Starling", "20"],
    ]);
    const html = await chapter(4);
    assert.equal(html.match(/<tr\b/g)?.length, 4);
    assert.equal(html.match(/<th\b/g)?.length, 3);
    assert.equal(html.match(/<td\b/g)?.length, 9);
    assert.match(
      html,
      /<table\b[\s\S]*West &amp; East[\s\S]*&lt; 5[\s\S]*<\/table>/,
    );
    assert.equal(html.match(/Thrush/g)?.length, 1);
  });
  test("inline bold and italic survive PDF extraction without enabling markup injection", async () => {
    const html = await chapter(5);
    assert.match(html, /<(strong|b)\b[^>]*>\s*bold\s*<\/\1>/);
    assert.match(html, /<(em|i)\b[^>]*>\s*unusual\s*<\/\1>/);
    assert.match(html, /&lt;tags&gt; &amp; symbols/);
    assert.doesNotMatch(html, /<tags>/);
  });

  test("vector bullets become a semantic list", async () => {
    const lists = blocks(6, "list");
    assert.equal(lists.length, 1);
    assert.deepEqual(lists[0].items, ["Orchard", "Pond", "Stream"]);
    const html = await chapter(6);
    assert.match(html, /<ul\b/);
    assert.equal(html.match(/<li\b/g)?.length, 3);
  });
  test("inline ranges escape markup, balance overlapping marks and preserve emoji", () => {
    const { inline } = require("./rich.cjs");
    assert.equal(
      inline("a&<b", [
        { type: "strong", start: 0, end: 3 },
        { type: "em", start: 2, end: 4 },
      ]),
      "<strong>a&amp;<em>&lt;</em></strong><em>b</em>",
    );
    assert.equal(
      inline("a🐦b", [{ type: "u", start: 1, end: 2 }]),
      "a<u>🐦</u>b",
    );
    assert.equal(inline("b", [{ type: "script", start: 0, end: 1 }]), "b");
  });

  test("an unknown author does not generate an invalid empty EPUB creator", async () => {
    const opf = await zip.file("book.opf").async("string");
    assert.doesNotMatch(
      opf,
      /<dc:creator\b[^>]*>\s*<\/dc:creator>|<dc:creator\s*\/>/,
    );
  });
  // Optional private regression. Keep the original book outside the repository.
  if (process.env.FOLIO_TINY_PDF) {
    test("Tiny Experiments sample: actual layouts, missing text and page boundaries", async (t) => {
      const source = fs.mkdtempSync(path.join(os.tmpdir(), "folio-real-"));
      t.after(() => fs.rmSync(source, { recursive: true, force: true }));
      fs.copyFileSync(
        process.env.FOLIO_TINY_PDF,
        path.join(source, "source.pdf"),
      );
      const expected = [
        2, 10, 13, 19, 20, 22, 26, 29, 39, 44, 57, 75, 77, 90, 101, 112, 113,
        196, 200,
      ];
      const results = new Map();
      const done = Array.from({ length: 294 }, (_, i) => i + 1).filter(
        (i) => !expected.includes(i),
      );
      await convert(source, { done }, (p) => {
        if (p.n) results.set(p.n, p);
      });
      const of = (n, type) =>
        results.get(n).blocks.filter((b) => b.type === type);
      assert.ok(of(2, "quote").length >= 7);
      assert.ok(of(10, "quote")[0].text.length > 50);
      for (const n of [2, 10]) assert.equal(of(n, "heading").length, 0);
      for (const [n, level] of [
        [13, 2],
        [19, 1],
        [20, 2],
        [22, 3],
        [26, 3],
        [29, 3],
      ]) {
        assert.deepEqual(
          of(n, "heading").map((b) => b.level),
          [level],
          "page " + n,
        );
      }
      assert.equal(of(39, "list").length, 0);
      for (const [n, rows] of [
        [44, 6],
        [57, 5],
        [75, 4],
        [90, 3],
        [113, 2],
      ]) {
        const table = of(n, "table")[0];
        assert.ok(table, "Missing table on page " + n);
        assert.equal(table.rows.length, rows, "Wrong row count on page " + n);
        assert.ok(table.rows.every((row) => row.length === 3));
      }
      assert.ok(of(77, "quote").length >= 4);
      for (const [n, count] of [
        [75, 3],
        [101, 3],
        [112, 3],
        [196, 7],
      ]) {
        const list = of(n, "list")[0];
        assert.equal(
          list.items.length,
          count,
          "Wrong list length on page " + n,
        );
        assert.equal(!!list.ordered, n === 101 || n === 196);
      }
      assert.ok(
        results.get(200).fixed,
        "Glossary has broken text mapping and must remain readable",
      );
    });
  }
}
