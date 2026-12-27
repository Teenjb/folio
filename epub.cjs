const fs = require("node:fs"),
  path = require("node:path"),
  Zip = require("jszip");
const { DOMParser } = require("@xmldom/xmldom");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const all = (node, tag) => Array.from(node.getElementsByTagNameNS("*", tag));
const first = (node, tag) => all(node, tag)[0];
const attr = (node, k) => node?.getAttribute(k) || "";
const children = (node) => Array.from(node.childNodes);
const value = (node) => node?.textContent?.trim() || "";
const ignored = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "audio",
  "video",
  "noscript",
]);
const marks = new Set([
  "strong",
  "em",
  "b",
  "i",
  "s",
  "u",
  "sub",
  "sup",
  "small",
  "code",
  "mark",
  "cite",
  "del",
  "ins",
  "kbd",
]);
function resolve(file, href) {
  if (!href || /^(?:[a-z]+:|\/\/)/i.test(href)) return "";
  const ref = decodeURIComponent(href.split(/[?#]/)[0]);
  return ref
    ? path.posix.resolve("/", path.posix.dirname(file), ref).slice(1)
    : file;
}
// Convert supported elements to plain text and mark offsets. Never render book HTML.
function inline(node) {
  const result = { text: "", marks: [] };
  function walk(x) {
    if (x.nodeType === 3 || x.nodeType === 4) {
      result.text += x.data.replace(/\s+/g, " ");
      return;
    }
    const tag = x.localName;
    if (ignored.has(tag) || ["ul", "ol", "footer"].includes(tag)) return;
    if (tag === "br" || (tag === "p" && result.text.trim()))
      result.text += "\n";
    const start = result.text.length;
    for (const c of children(x)) walk(c);
    if (marks.has(tag) && result.text.length > start)
      result.marks.push({ type: tag, start, end: result.text.length });
  }
  walk(node);
  const offset = result.text.length - result.text.trimStart().length;
  result.text = result.text.trim();
  for (const m of result.marks) {
    m.start = Math.max(0, m.start - offset);
    m.end = Math.min(result.text.length, m.end - offset);
  }
  return result;
}
function blocksFor(body, file, assets, warnings) {
  const blocks = [];
  function add(b) {
    blocks.push({ ...b, box: [0, 0, 1, 1] });
  }
  function picture(x) {
    const src = resolve(
      file,
      attr(x, "src") || attr(x, "href") || attr(x, "xlink:href"),
    );
    const asset = assets.get(src);
    if (!asset) {
      warnings.add("Unsupported or missing image");
      return;
    }
    add({
      type: "image",
      asset,
      alt: attr(x, "alt"),
      caption:
        x.parentNode.localName === "figure"
          ? value(first(x.parentNode, "figcaption"))
          : "",
    });
  }
  function walk(x) {
    const tag = x.localName;
    if (ignored.has(tag)) return;
    if (tag === "img" || tag === "image") return picture(x);
    if (tag === "hr") return add({ type: "separator" });
    if (
      tag === "figcaption" &&
      x.parentNode.localName === "figure" &&
      first(x.parentNode, "img")
    )
      return;
    if (tag === "table") {
      const rows = all(x, "tr")
        .map((r) =>
          children(r)
            .filter((c) => ["td", "th"].includes(c.localName))
            .map(inline),
        )
        .filter((r) => r.length);
      if (rows.length)
        add({
          type: "table",
          caption: value(first(x, "caption")),
          header: !!first(first(x, "tr"), "th"),
          rows: rows.map((r) => r.map((c) => c.text)),
          cellMarks: rows.map((r) => r.map((c) => c.marks)),
        });
    } else if (tag === "ul" || tag === "ol") {
      const list = {
        type: "list",
        ordered: tag === "ol",
        start: Number(attr(x, "start")) || 1,
        items: [],
        levels: [],
        itemMarks: [],
      };
      function collect(parent, d) {
        for (const li of children(parent).filter((c) => c.localName === "li")) {
          const item = inline(li);
          list.items.push(item.text);
          list.itemMarks.push(item.marks);
          list.levels.push(d);
          for (const sub of children(li))
            if (["ul", "ol"].includes(sub.localName)) collect(sub, d + 1);
        }
      }
      collect(x, 0);
      if (list.items.length) add(list);
    } else if (/^(h[1-6]|p|blockquote|pre|aside|figcaption|dt|dd)$/.test(tag)) {
      const b = inline(x);
      if (tag === "pre") {
        b.text = x.textContent;
        b.marks = [];
      }
      if (b.text) {
        const type =
          {
            blockquote: "quote",
            pre: "code",
            aside: "note",
            figcaption: "caption",
          }[tag] ||
          (["caption", "verse"].includes(attr(x, "class"))
            ? attr(x, "class")
            : "text");
        if (/^h/.test(tag))
          add({ ...b, type: "heading", level: Number(tag[1]) });
        else
          add({
            ...b,
            type,
            ...(type === "quote" ? { cite: value(first(x, "footer")) } : {}),
          });
      }
    } else {
      for (const child of children(x)) {
        if (child.nodeType === 1) walk(child);
        else if (child.nodeType === 3 && child.data.trim())
          add({ type: "text", text: child.data.trim() });
      }
      return;
    }
    for (const img of [...all(x, "img"), ...all(x, "image")]) picture(img);
  }
  walk(body);
  return blocks;
}
async function importBook(dir) {
  const source = path.join(dir, "source.epub");
  if (fs.statSync(source).size > 256 * 1024 * 1024)
    throw Error("EPUB exceeds the 256 MB import limit.");
  const zip = await Zip.loadAsync(await fs.promises.readFile(source));
  if (zip.file("META-INF/encryption.xml"))
    throw Error("Encrypted EPUB resources are not supported.");
  let size = 0;
  async function read(name, limit) {
    const entry = zip.file(name);
    if (!entry) throw Error("Missing EPUB file: " + name);
    const chunks = [];
    let bytes = 0;
    return new Promise((ok, fail) => {
      const stream = entry.nodeStream();
      stream
        .on("data", (chunk) => {
          bytes += chunk.length;
          size += chunk.length;
          if (bytes > limit || size > 384 * 1024 * 1024)
            stream.destroy(Error("EPUB expands beyond the import limit."));
          else chunks.push(chunk);
        })
        .on("end", () => ok(Buffer.concat(chunks)))
        .on("error", fail);
    });
  }
  async function xml(name) {
    const text = (await read(name, 12 * 1024 * 1024)).toString("utf8");
    if (/<!ENTITY/i.test(text))
      throw Error("Unsupported XML entity declaration.");
    return new DOMParser({
      onError: (level, message) => {
        if (level === "fatalError") throw Error(message);
      },
    }).parseFromString(text, "application/xml");
  }
  const container = await xml("META-INF/container.xml");
  const opf = attr(first(container, "rootfile"), "full-path"),
    doc = await xml(opf);
  const metadata = first(doc, "metadata"),
    manifest = new Map(),
    assets = new Map();
  if (!metadata || !first(doc, "spine"))
    throw Error("Incomplete EPUB package.");
  const title = value(first(metadata, "title")) || "Untitled";
  let coverId = attr(
      all(metadata, "meta").find((x) => attr(x, "name") === "cover"),
      "content",
    ),
    nav,
    ncx;
  for (const x of all(doc, "item")) {
    const id = attr(x, "id"),
      file = resolve(opf, attr(x, "href")),
      type = attr(x, "media-type"),
      props = attr(x, "properties").split(/\s+/);
    manifest.set(id, { file, type });
    if (props.includes("cover-image")) coverId = id;
    if (props.includes("nav")) nav = file;
    if (type === "application/x-dtbncx+xml") ncx = file;
    if (
      /^image\/(jpeg|png|webp|gif)$/.test(type) &&
      file &&
      zip.file(file) &&
      !assets.has(file)
    ) {
      const buffer = await read(file, 32 * 1024 * 1024);
      if (
        !/^(ffd8ff|89504e47|47494638|52494646)/.test(
          buffer.subarray(0, 4).toString("hex"),
        )
      )
        continue;
      const image = await loadImage(buffer);
      if (!image.width || image.width * image.height > 40000000)
        throw Error("Image exceeds the supported dimensions.");
      const c = createCanvas(image.width, image.height),
        ctx = c.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(image, 0, 0);
      const key = "asset" + assets.size;
      fs.writeFileSync(
        path.join(dir, key + ".jpg"),
        c.toBuffer("image/jpeg", 94),
      );
      assets.set(file, key);
    }
  }
  let cover = assets.get(manifest.get(coverId)?.file);
  const pages = [],
    numbers = new Map(),
    toc = [];
  for (const item of all(doc, "itemref")) {
    const entry = manifest.get(attr(item, "idref"));
    if (!entry) throw Error("Missing EPUB reading order entry.");
    const { file } = entry;
    if (file === nav) continue;
    const chapter = await xml(file),
      body = first(chapter, "body");
    if (!body) throw Error("Only XHTML reading sections are supported.");
    const warnings = new Set();
    const blocks = blocksFor(body, file, assets, warnings);
    if (!blocks.length) {
      if (warnings.size)
        throw Error("An image-only section could not be read.");
      continue;
    }
    if (
      !pages.length &&
      blocks.length === 1 &&
      blocks[0].type === "image" &&
      (blocks[0].asset === cover || /cover/i.test(file))
    ) {
      cover = blocks[0].asset;
      continue;
    }
    const n = pages.length + 1;
    numbers.set(file, n);
    pages.push({
      n,
      blocks,
      links: [],
      warnings: [...warnings],
      fixed: false,
      auto: false,
      width: 1,
      height: 1,
    });
  }
  if (!pages.length) throw Error("No editable sections found.");
  const contents = nav || ncx;
  if (contents) {
    const tree = await xml(contents);
    const root = nav
      ? all(tree, "nav").find((x) =>
          attr(x, "epub:type").split(" ").includes("toc"),
        ) || first(tree, "nav")
      : first(tree, "navMap");
    if (root)
      for (const x of all(root, nav ? "a" : "navPoint")) {
        const target = nav ? attr(x, "href") : attr(first(x, "content"), "src");
        const n = numbers.get(resolve(contents, target)),
          title = value(nav ? x : first(x, "navLabel"));
        let depth = nav ? -1 : 0;
        for (
          let parent = x.parentNode;
          parent && parent !== root;
          parent = parent.parentNode
        )
          if (parent.localName === (nav ? "ol" : "navPoint")) depth++;
        if (n && title)
          toc.push({ title, n, depth: Math.max(0, Math.min(5, depth)) });
      }
  }
  if (!toc.length)
    for (const page of pages) {
      const heading = page.blocks.find((b) => b.type === "heading");
      toc.push({
        title: heading?.text || "Section " + page.n,
        n: page.n,
        depth: (heading?.level || 1) - 1,
      });
    }
  const dest = path.join(dir, "1.jpg");
  if (cover) fs.copyFileSync(path.join(dir, cover + ".jpg"), dest);
  else {
    const c = createCanvas(600, 900),
      ctx = c.getContext("2d");
    ctx.fillStyle = "#10241e";
    ctx.fillRect(0, 0, 600, 900);
    ctx.fillStyle = "#9ee4be";
    ctx.font = "bold 34px sans-serif";
    ctx.fillText("EPUB", 45, 95);
    ctx.fillStyle = "white";
    ctx.font = "bold 44px sans-serif";
    (title.match(/.{1,19}(?:\s|$)|.{1,19}/gu) || [])
      .slice(0, 10)
      .forEach((line, i) => ctx.fillText(line, 45, 215 + i * 58, 510));
    fs.writeFileSync(dest, c.toBuffer("image/jpeg", 90));
  }
  return {
    pages,
    metadata: {
      format: "epub",
      title,
      author: all(metadata, "creator").map(value).join(", "),
      language: value(first(metadata, "language")) || "en",
      cover: 1,
      keep: true,
      toc,
      total: pages.length,
      count: pages.length,
      flags: pages.filter((p) => p.warnings.length).map((p) => p.n),
    },
  };
}
module.exports = importBook;
