const channel = {
  postMessage: (m) => process.send(m),
  on: (e, f) => process.on(e, f),
};
async function run({ epub, dir, options, crop, models, box, lang }) {
  if (epub) {
    try {
      channel.postMessage(await require("./epub.cjs")(epub));
    } catch (error) {
      channel.postMessage({ error: error.message });
    }
    return;
  }
  if (crop) {
    try {
      const { loadImage, createCanvas } = require("@napi-rs/canvas"),
        im = await loadImage(crop);
      const [x, y, w, h] = box.map((v, i) =>
        Math.max(
          0,
          Math.round(Math.min(1, v) * (i % 2 ? im.height : im.width)),
        ),
      );
      const c = createCanvas(w, h);
      c.getContext("2d").drawImage(im, x, y, w, h, 0, 0, w, h);
      const ocr = await require("tesseract.js").createWorker(lang, 1, {
        langPath: models,
        gzip: false,
        cacheMethod: "none",
      });
      const { data } = await ocr.recognize(c.toBuffer("image/png"));
      channel.postMessage({ text: data.text.trim() });
    } catch (e) {
      channel.postMessage({ error: e.message });
    }
    return;
  }
  try {
    await require("./engine.cjs").convert(dir, options, (p) =>
      channel.postMessage(p),
    );
    channel.postMessage({ finished: true });
  } catch (e) {
    channel.postMessage({ error: e.message || String(e) });
  }
}
channel.on("message", (msg) => run(msg));
