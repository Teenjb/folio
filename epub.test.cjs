const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict"),
  Zip = require("jszip");
const { createCanvas } = require("@napi-rs/canvas");
async function fixture(file) {
  const z = new Zip();
  z.file("mimetype", "application/epub+zip");
  z.file(
    "META-INF/container.xml",
    '<container><rootfiles><rootfile full-path="Books/content.opf"/></rootfiles></container>',
  );
  z.file(
    "Books/content.opf",
    `<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>City gardens</dc:title><dc:creator>River Lane</dc:creator><dc:language>en</dc:language></metadata><manifest>
<item id="c" href="Text/second.xhtml" media-type="application/xhtml+xml"/>
<item id="b" href="Text/first.xhtml" media-type="application/xhtml+xml"/>
<item id="a" href="garden%20art.png" media-type="image/png" properties="cover-image"/>
<item id="n" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
</manifest><spine><itemref idref="b"/><itemref idref="c"/></spine></package>`,
  );
  const c = createCanvas(220, 300),
    ctx = c.getContext("2d");
  ctx.fillStyle = "#157950";
  ctx.fillRect(0, 0, 220, 300);
  z.file("Books/garden art.png", c.toBuffer("image/png"));
  z.file(
    "Books/nav.xhtml",
    '<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="Text/first.xhtml">First</a><ol><li><a href="Text/second.xhtml#beds">Second</a></li></ol></li></ol></nav></body></html>',
  );
  z.file(
    "Books/Text/first.xhtml",
    '<html><body><h1>Morning walks</h1><p>We planted <strong>basil</strong> and <em>mint</em>.</p><blockquote>Start small.</blockquote><ul><li>Sunshine</li><li>Water</li></ul><script>throw Error("unsafe")</script></body></html>',
  );
  z.file(
    "Books/Text/second.xhtml",
    '<html><body><h2 id="beds">Raised beds</h2><table><tr><th>Plant</th></tr><tr><td>Mint</td></tr></table><img src="../garden%20art.png" alt="garden"/></body></html>',
  );
  fs.writeFileSync(file, await z.generateAsync({ type: "nodebuffer" }));
}
module.exports = fixture;
if (require.main === module) {
  const test = require("node:test");
  test("EPUB spine, nested navigation, rich blocks, images and safe re-export", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "folio-epub-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const source = path.join(dir, "source.epub");
    await fixture(source);
    const { metadata, pages } = await require("./epub.cjs")(dir);
    assert.deepEqual(
      metadata.toc.map((x) => [x.n, x.depth]),
      [
        [1, 0],
        [2, 1],
      ],
    );
    assert.deepEqual(
      pages[0].blocks.map((b) => b.type),
      ["heading", "text", "quote", "list"],
    );
    assert.deepEqual(
      pages[1].blocks.map((b) => b.type),
      ["heading", "table", "image"],
    );
    assert.equal(metadata.title, "City gardens");
    assert.equal(metadata.author, "River Lane");
    const dest = path.join(dir, "export.epub");
    await require("./export.cjs")(
      dir,
      { ...metadata, id: crypto.randomUUID() },
      pages,
      dest,
    );
    const out = await Zip.loadAsync(fs.readFileSync(dest));
    assert.match(
      await out.file("s1.xhtml").async("string"),
      /<strong>basil<\/strong> and <em>mint<\/em>/,
    );
    assert.match(await out.file("s2.xhtml").async("string"), /alt="garden"/);
    const encrypted = await Zip.loadAsync(fs.readFileSync(source));
    encrypted.file("META-INF/encryption.xml", "<encryption/>");
    fs.writeFileSync(
      source,
      await encrypted.generateAsync({ type: "nodebuffer" }),
    );
    await assert.rejects(require("./epub.cjs")(dir), /Encrypted/);
  });
}
