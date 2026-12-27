const test = require("node:test"),
  assert = require("node:assert/strict");
const render = require("./markup.cjs");
test("nested lists, numbering and escaped labels", () => {
  assert.equal(
    render({
      type: "list",
      ordered: true,
      start: 3,
      items: ["First", "Child", "Next & last"],
      levels: [0, 1, 0],
    }),
    '<ol start="3"><li>First<ol><li>Child</li></ol></li><li>Next &amp; last</li></ol>',
  );
});
test("table pads absent cells and keeps emphasis and caption", () => {
  const xml = render({
    type: "table",
    rows: [["A", "B"], ["x"]],
    caption: "<data>",
    header: true,
    cellMarks: [[], [[{ type: "em", start: 0, end: 1 }]]],
  });
  assert.match(xml, /<caption>&lt;data&gt;<\/caption>/);
  assert.match(xml, /<td><em>x<\/em><\/td><td><\/td>/);
});
test("quotes and overlapping formats remain safe", () => {
  assert.equal(
    render({
      type: "quote",
      text: "<abc>",
      cite: "A & B",
      marks: [
        { type: "strong", start: 1, end: 3 },
        { type: "em", start: 2, end: 4 },
      ],
    }),
    "<blockquote><p>&lt;<strong>a<em>b</em></strong><em>c</em>&gt;</p><footer>A &amp; B</footer></blockquote>",
  );
});
test("inline quotations and em dash continuations stay in body text", () => {
  const { paragraphs } = require("./structure.cjs");
  const parts = [
    "“Ready?” she asked, before we left",
    "—a reasonable question.",
  ].map((text, i) => ({
    type: "text",
    text,
    box: [0.1, 0.2 + i * 0.025, 0.7, 0.02],
  }));
  const out = paragraphs(parts);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, "text");
});
test("separate list semantics inside table cells", () => {
  const xml = render({
    type: "table",
    rows: [
      ["A", "B"],
      ["• One\n• Two", "• Three"],
    ],
    header: true,
  });
  assert.match(xml, /<td><ul><li>One<\/li><li>Two<\/li><\/ul><\/td>/);
});
