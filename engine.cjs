const fs = require("node:fs"),
  path = require("node:path"),
  { createCanvas } = require("@napi-rs/canvas");
const { pathBox, recognize, paragraphs } = require("./structure.cjs");
const jpeg = (c) => c.toBuffer("image/jpeg", 91);
async function convert(dir, options, emit) {
  const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const root = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const task = pdf.getDocument({
    url: path.join(dir, "source.pdf"),
    password: options.password,
    standardFontDataUrl: root + "/standard_fonts/",
    cMapUrl: root + "/cmaps/",
    cMapPacked: true,
    wasmUrl: root + "/wasm/",
    fontExtraProperties: true,
    useSystemFonts: true,
  });
  const doc = await task.promise;
  let ocr;
  async function target(dest) {
    try {
      if (typeof dest === "string") dest = await doc.getDestination(dest);
      return Number.isInteger(dest[0])
        ? dest[0] + 1
        : 1 + (await doc.getPageIndex(dest[0]));
    } catch {
      return null;
    }
  }
  const toc = [];
  async function walk(items, depth = 0) {
    for (const i of items || []) {
      let n = await target(i.dest);
      if (n) toc.push({ title: i.title, n, depth });
      await walk(i.items, depth + 1);
    }
  }
  try {
    await walk(await doc.getOutline());
    const { info } = await doc.getMetadata();
    emit({ total: doc.numPages, title: info.Title, author: info.Author, toc });
    const headings = await require("./headings.cjs").profile(
      doc,
      toc,
      options.force,
    );
    for (let n = 1; n <= doc.numPages; n++) {
      if (options.done?.includes(n)) continue;
      const page = await doc.getPage(n),
        v = page.getViewport({ scale: 1 }),
        scale = Math.min(3, Math.sqrt(6500000 / (v.width * v.height)));
      const canvas = createCanvas(
          Math.ceil(v.width * scale),
          Math.ceil(v.height * scale),
        ),
        ctx = canvas.getContext("2d");
      await page.render({
        canvasContext: ctx,
        viewport: page.getViewport({ scale }),
      }).promise;
      const file = path.join(dir, n + ".jpg");
      fs.writeFileSync(file, jpeg(canvas));
      const W = canvas.width,
        H = canvas.height;
      let blocks = [],
        warnings = [],
        lines = [],
        links = [];
      const text = (await page.getTextContent()).items.filter((i) =>
        i.str?.trim(),
      );
      const rect = (x, y, w, h) => [x / W, y / H, w / W, h / H];
      const addImage = (box) => blocks.push({ type: "image", box });
      const ops = await page.getOperatorList(),
        stack = [],
        paths = [];
      let m = v.transform,
        full = false;
      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i],
          a = ops.argsArray[i];
        if (fn === pdf.OPS.constructPath) {
          const box = pathBox(a, m, v);
          if (box) paths.push(box);
        }
        if (fn === pdf.OPS.save) stack.push(m);
        if (fn === pdf.OPS.restore) m = stack.pop() || v.transform;
        if (fn === pdf.OPS.transform) m = pdf.Util.transform(m, a);
        if (
          [
            pdf.OPS.paintImageXObject,
            pdf.OPS.paintInlineImageXObject,
            pdf.OPS.paintImageMaskXObject,
          ].includes(fn)
        ) {
          const x = m[4] + Math.min(0, m[0]) + Math.min(0, m[2]),
            y = m[5] + Math.min(0, m[1]) + Math.min(0, m[3]),
            X = x + Math.abs(m[0]) + Math.abs(m[2]),
            Y = y + Math.abs(m[1]) + Math.abs(m[3]);
          const b = rect(
            x * scale,
            y * scale,
            (X - x) * scale,
            (Y - y) * scale,
          );
          if (b[2] * b[3] > 0.76) full = true;
          else if (b[2] > 0.025 && b[3] > 0.009) addImage(b);
        }
      }
      const scanned = !text.length || options.force;
      if (scanned) {
        blocks = [];
        try {
          if (!ocr) {
            ocr = await require("tesseract.js").createWorker(
              options.lang || "eng",
              1,
              {
                langPath: options.models || path.join(__dirname, "models"),
                gzip: false,
                cacheMethod: "none",
                errorHandler: () => {},
              },
            );
            await ocr.setParameters({ tessedit_pageseg_mode: "3" });
          }
          const data = (
            await ocr.recognize(fs.readFileSync(file), {}, { blocks: true })
          ).data;
          for (const b of data.blocks || [])
            for (const p of b.paragraphs || [])
              for (const l of p.lines || []) {
                const { x0, y0, x1, y1 } = l.bbox,
                  box = rect(x0, y0, x1 - x0, y1 - y0);
                if (l.confidence < 65 || !l.text.trim()) {
                  addImage(box);
                  warnings.push("Uncertain line kept as image");
                } else if (l.words?.length > 1) {
                  for (const word of l.words) {
                    const { x0, y0, x1, y1 } = word.bbox;
                    lines.push({
                      text: word.text,
                      box: rect(x0, y0, x1 - x0, y1 - y0),
                      h: y1 - y0,
                    });
                  }
                } else lines.push({ text: l.text.trim(), box, h: y1 - y0 });
              }
          // Find remaining bands of artwork after masking recognized lines.
          const pixels = ctx.getImageData(0, 0, W, H).data;
          let start = -1,
            last = -1;
          for (let y = 0; y <= H; y += 2) {
            let ink = 0;
            for (let x = 0; x < W; x += 4)
              if (pixels[(y * W + x) * 4] < 170) ink++;
            if (ink > W / 400) {
              if (start < 0) start = y;
              last = y;
            }
            if (start >= 0 && (y - last > 14 || y >= H - 1)) {
              if (last - start > 6) {
                let lo = Math.max(0, start - 4),
                  hi = Math.min(H, last + 6);
                const within = lines.filter(
                  (l) => l.box[1] * H < hi && (l.box[1] + l.box[3]) * H > lo,
                );
                if (
                  !within.length ||
                  (hi - lo > Math.max(...within.map((l) => l.h)) * 2.5 &&
                    within.length < 3)
                ) {
                  lines = lines.filter((l) => !within.includes(l));
                  blocks = blocks.filter(
                    (b) => b.box[1] * H < lo || b.box[1] * H > hi,
                  );
                  addImage(rect(0, lo, W, hi - lo));
                  warnings.push("Artwork or unreadable area");
                }
              }
              start = -1;
            }
          }
        } catch (error) {
          warnings.push("OCR unavailable. Original preserved.");
          lines = [];
          blocks = [];
        }
      } else {
        for (const t of text) {
          const [x, y] = v.convertToViewportPoint(
              t.transform[4],
              t.transform[5],
            ),
            h = t.height * scale;
          const box = rect(x * scale, y * scale - h, t.width * scale, h);
          lines.push({
            text: t.str,
            box,
            h,
            bold: require("./rich.cjs").fontTypes(page, t).includes("strong"),
          });
        }
      }
      blocks.push(
        ...recognize(
          lines,
          paths,
          blocks,
          warnings,
          headings(n, scale, scanned),
        ),
      );
      blocks.sort((a, b) => a.box[1] - b.box[1]);
      const columns = blocks.filter(
        (b) => b.text && b.box[0] > 0.47 && b.box[2] < 0.48,
      );
      if (
        columns.length > 3 &&
        // Right-aligned attributions often look like a second column.
        columns.filter((r) =>
          blocks.some(
            (l) =>
              l.text &&
              l.box[0] + l.box[2] < r.box[0] &&
              Math.abs(l.box[1] - r.box[1]) < 0.009,
          ),
        ).length >= 3 &&
        blocks.filter((b) => b.text && b.box[2] > 0.55).length < 3 &&
        blocks.filter((b) => b.text && b.box[0] + b.box[2] < 0.53).length > 3
      ) {
        warnings.push("Check column order");
        const top = Math.min(...columns.map((b) => b.box[1]));
        const col = (b) =>
          b.box[1] < top - 0.018 ? 0 : b.box[0] < 0.47 ? 1 : 2;
        blocks.sort((a, b) => col(a) - col(b) || a.box[1] - b.box[1]);
      }
      require("./headings.cjs").combineTitles(
        blocks,
        toc.filter((t) => t.n === n),
        require("./structure.cjs").bounds,
      );
      const out = paragraphs(blocks);
      if (!scanned)
        require("./rich.cjs").decorate(out, text, page, v, ops, pdf.OPS);
      for (const a of await page.getAnnotations())
        if (a.dest) {
          const dest = await target(a.dest);
          if (dest) {
            const [x, y] = v.convertToViewportPoint(a.rect[0], a.rect[3]);
            links.push({ n: dest, x: x / v.width, y: y / v.height });
          }
        }
      let fixed =
        (scanned && n === 1 && full && blocks.length > 1) ||
        !out.length ||
        !out.some((b) => b.text || b.rows || b.items) ||
        (full && !scanned) ||
        (scanned && lines.length < 5 && blocks.length > 1) ||
        out.filter((b) => b.type === "image").length > 5;
      if (out.some((b) => b.items || b.rows) && (!full || (scanned && n !== 1)))
        fixed = false;
      if (!scanned && text.some((t) => t.str.includes("\0"))) {
        fixed = true;
        warnings.push("Unknown font encoding");
      }
      if (fixed) warnings.push("Original page preserved");
      if (scanned) warnings.push("Check scanned layout");
      emit({
        n,
        blocks: out,
        links,
        fixed,
        warnings: [...new Set(warnings)],
        width: W,
        height: H,
      });
      page.cleanup();
    }
  } finally {
    await ocr?.terminate();
    await task.destroy();
  }
}
module.exports = { convert };
