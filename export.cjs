const fs = require("node:fs"),
  path = require("node:path"),
  Zip = require("jszip"),
  { createCanvas, loadImage } = require("@napi-rs/canvas");
const esc = (s) =>
  String(s ?? "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const richBlock = require("./markup.cjs");
async function book(dir, p, pages, file) {
  if (pages.length !== p.total) throw Error("Finish processing before export");
  const retained = pages.filter((page) => !page.deleted);
  if (!retained.length)
    throw Error("Restore at least one page before exporting.");
  const available = new Set(retained.map((page) => page.n));
  const cover =
    p.cover === "custom"
      ? "custom"
      : p.format === "epub"
        ? 1
        : available.has(p.cover)
          ? p.cover
          : retained[0].n;
  const z = new Zip(),
    title = esc(p.title || "Untitled"),
    lang = esc(p.language || "en");
  z.file("mimetype", "application/epub+zip", { compression: "STORE" });
  z.file(
    "META-INF/container.xml",
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  let manifest = "",
    spine = "",
    idx = 0;
  function add(name, data, mime, props = "") {
    const id = "r" + ++idx;
    manifest +=
      '<item id="' +
      id +
      '" href="' +
      name +
      '" media-type="' +
      mime +
      '" ' +
      props +
      "/>";
    z.file(name, data);
    return id;
  }
  const img = (name, alt = "") =>
    '<img src="' + name + '" alt="' + esc(alt) + '"/>';
  const html = (s, v = "") =>
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' +
    lang +
    '"><head><title>' +
    title +
    "</title>" +
    v +
    "<style>body{line-height:1.45}img{max-width:100%;height:auto;max-height:96vh}figure{text-align:center;margin:1em 0}p{margin:.45em 0}a{color:inherit}small{font-size:.8em}table{border-collapse:collapse;width:100%;margin:1em 0}th,td{border:1px solid currentColor;padding:.35em;text-align:start;vertical-align:top;overflow-wrap:anywhere}th,caption{font-weight:bold}tr,blockquote,li{break-inside:avoid}blockquote{margin:1em 5%;padding-left:1em;border-left:.15em solid currentColor}blockquote footer{text-align:end;font-style:italic}ul,ol{padding-left:1.6em;margin:.6em 0}ul{list-style-type:disc}ol{list-style-type:decimal}li{margin:.25em 0}pre,.verse{white-space:pre-wrap;overflow-wrap:anywhere}.caption,figcaption{font-style:italic;font-size:.9em}aside{font-size:.9em}h1,h2,h3,h4,h5,h6{break-after:avoid}</style></head><body>" +
    s +
    "</body></html>";
  const xhtml = "application/xhtml+xml";
  function chapter(name, s, fixed) {
    const v = fixed
      ? '<meta name="viewport" content="width=' +
        fixed.width +
        ", height=" +
        fixed.height +
        '"/>'
      : "";
    const id = add(name, html(s, v), xhtml);
    spine +=
      '<itemref idref="' +
      id +
      '" ' +
      (fixed ? 'properties="rendition:layout-pre-paginated"' : "") +
      "/>";
  }
  const source = (n) => path.join(dir, n + ".jpg");
  add(
    "cover.jpg",
    fs.readFileSync(source(cover)),
    "image/jpeg",
    'properties="cover-image"',
  );
  chapter("cover.xhtml", "<figure>" + img("cover.jpg", p.title) + "</figure>");
  const toc = p.toc.filter((t) => available.has(Number(t.n))),
    starts = new Set(toc.map((t) => +t.n)),
    targets = available.has(1) ? ["", "cover.xhtml"] : [];
  let group = 0,
    wasFixed = true;
  for (const a of retained) {
    if (a.n === 1 && !p.keep) continue;
    if (a.fixed || wasFixed || starts.has(a.n)) group = a.n;
    targets[a.n] = "s" + group + ".xhtml#p" + a.n;
    wasFixed = a.fixed;
  }
  let body = "",
    name = "";
  function flush() {
    if (body) chapter(name, body);
    body = "";
  }
  for (const a of retained) {
    const n = a.n;
    if (n === 1 && !p.keep) continue;
    const next = targets[n].split("#")[0];
    if (next !== name) {
      flush();
      name = next;
    }
    const links = a.links.filter((l) => targets[l.n]);
    const ref = (l) => '<a href="' + targets[l.n] + '">' + l.n + "</a>";
    if (a.fixed) {
      add(n + ".jpg", fs.readFileSync(source(n)), "image/jpeg");
      chapter(
        name,
        '<div id="p' +
          n +
          '" style="position:absolute;inset:0">' +
          img(n + ".jpg", "Page " + n) +
          links
            .map(
              (l) =>
                '<a style="position:absolute;left:' +
                Math.round(l.x * 100) +
                "%;top:" +
                Math.round(l.y * 100) +
                '%" href="' +
                targets[l.n] +
                '">&#8203;</a>',
            )
            .join("") +
          "</div>",
        a,
      );
      continue;
    }
    body += '<div id="p' + n + '">';
    let pageImage;
    const blocks = a.blocks.map((b) => ({ ...b, refs: [] }));
    for (const l of links) {
      const near = blocks.reduce(
        (best, b) =>
          !best || Math.abs(b.box[1] - l.y) < Math.abs(best.box[1] - l.y)
            ? b
            : best,
        null,
      );
      near?.refs.push(l);
    }
    for (const [i, b] of blocks.entries()) {
      const refs = b.refs.length
        ? " <small>[" + b.refs.map(ref).join(", ") + "]</small>"
        : "";
      if (b.type === "image") {
        const asset = n + "-" + i + ".jpg";
        if (p.format === "epub") {
          if (!/^asset[0-9]+$/.test(b.asset))
            throw Error("Missing EPUB image.");
          add(asset, fs.readFileSync(source(b.asset)), "image/jpeg");
        } else {
          pageImage ??= await loadImage(source(n));
          const [x, y, w, h] = b.box.map((v, i) =>
            Math.round(v * (i % 2 ? a.height : a.width)),
          );
          const c = createCanvas(Math.max(1, w), Math.max(1, h));
          c.getContext("2d").drawImage(pageImage, x, y, w, h, 0, 0, w, h);

          add(asset, c.toBuffer("image/jpeg", 93), "image/jpeg");
        }
        body +=
          "<figure>" +
          img(asset, b.alt || "Illustration on page " + n) +
          refs +
          (b.caption ? "<figcaption>" + esc(b.caption) + "</figcaption>" : "") +
          "</figure>";
      } else {
        body += richBlock(b, refs);
      }
    }
    body += "</div>";
  }
  flush();
  const tree = [],
    parents = [tree];
  for (const t of toc) {
    const d = Math.max(0, Math.min(t.depth || 0, parents.length - 1));
    const item = { ...t, children: [] };
    parents[d].push(item);
    parents.length = d + 1;
    parents.push(item.children);
  }
  function list(items) {
    return (
      "<ol>" +
      items
        .map(
          (t) =>
            '<li><a href="' +
            targets[t.n] +
            '">' +
            esc(t.title || "Section") +
            "</a>" +
            (t.children.length ? list(t.children) : "") +
            "</li>",
        )
        .join("") +
      "</ol>"
    );
  }
  add(
    "nav.xhtml",
    html(
      '<nav epub:type="toc"><h1>Contents</h1>' +
        list(
          tree.length
            ? tree
            : [{ n: retained[0].n, title: p.title || "Start", children: [] }],
        ) +
        "</nav>",
    ),
    xhtml,
    'properties="nav"',
  );
  z.file(
    "book.opf",
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:' +
      p.id +
      "</dc:identifier><dc:title>" +
      title +
      "</dc:title><dc:language>" +
      lang +
      "</dc:language>" +
      (p.author?.trim()
        ? "<dc:creator>" + esc(p.author) + "</dc:creator>"
        : "") +
      '<meta property="dcterms:modified">' +
      new Date().toISOString().slice(0, 19) +
      "Z</meta></metadata><manifest>" +
      manifest +
      "</manifest><spine>" +
      spine +
      "</spine></package>",
  );
  const tmp = file + "." + crypto.randomUUID() + ".tmp";
  try {
    await require("node:stream/promises").pipeline(
      z.generateNodeStream({ compression: "DEFLATE" }),
      fs.createWriteStream(tmp, { flags: "wx" }),
    );
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
module.exports = book;
