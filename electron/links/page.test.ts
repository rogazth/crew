import { expect, test } from "vitest";
import { lettersOf, saysOf } from "./page";

const AT = new URL("https://site.com/a/b");
const says = (head: string) => saysOf(`<!doctype html><html><head>${head}</head><body>`, AT);

test("Open Graph first, then Twitter, then the page's own title", () => {
  const own = `<title>Own</title><meta name="description" content="Own words">`;
  const twitter = `<meta name="twitter:title" content="T"><meta name=twitter:description content=Words><meta name="twitter:image" content="//cdn.com/t.png">`;
  const og = `<meta content='O' property='og:title'/><META PROPERTY="OG:DESCRIPTION" CONTENT="O words"><meta property="og:image" content="../o.png?a=1&amp;b=2">`;
  expect(says(own)).toEqual({ title: "Own", description: "Own words", image: null });
  expect(says(own + twitter)).toEqual({ title: "T", description: "Words", image: "https://cdn.com/t.png" });
  expect(says(own + twitter + og)).toEqual({ title: "O", description: "O words", image: "https://site.com/o.png?a=1&b=2" });
});

test("a page with no title says nothing", () => {
  for (const head of ["", "<title> </title>", `<meta property="og:title" content="">`, `<meta property="og:description" content="Words">`, "<title>never ends"]) expect(says(head), head).toBeNull();
});

test("what it says is letters: no tag is made of it, and none turns how the others read", () => {
  expect(says(`<title>&lt;img src=x onerror=alert(1)&gt; &amp;amp;</title>`)?.title).toBe("<img src=x onerror=alert(1)> &amp;");
  expect(says(`<title><b>a</b></title>`)?.title).toBe("<b>a</b>");
  expect(says(`<title>pay\u202egnp.exe &#x202e;&#8203;a\n\n\t b&#0;&#7;</title>`)?.title).toBe("paygnp.exe a b&#0;");
  expect(says(`<title>Caf&eacute; &constructor;</title>`)?.title).toBe("Café &constructor;");
});

test("nothing is read from a comment, a script, a drawing or the body", () => {
  const not = `<meta property="og:title" content="No">`;
  expect(says(`<!-- ${not} --><script>"${not}"</script><style>${not}</style><svg><title>No</title></svg><title>Yes</title>`)?.title).toBe("Yes");
  expect(saysOf(`<body>${not}`, AT)).toBeNull();
  expect(says(`<meta name="x" content="a > ${"b"}"><title>Yes</title>`)?.title).toBe("Yes");
});

test("long ones are cut by whole letters", () => {
  const said = says(`<title>${"😀".repeat(900)}</title><meta name="description" content="${"a".repeat(9000)}">`)!;
  expect([...said.title]).toHaveLength(201);
  expect(said.title.endsWith("😀…")).toBe(true);
  expect(said.description).toHaveLength(401);
});

test("one written to be slow is not", () => {
  const start = performance.now();
  for (const piece of ["<", "<a ", "<!--", "<meta ", "<title", "<meta content=\"", "<script>", "</", "<a =", "&#", "<svg><title>"]) saysOf(piece.repeat(1_000_000 / piece.length), AT);
  expect(performance.now() - start).toBeLessThan(4000);
});

test("its letters are in the writing it says", () => {
  const latin = Buffer.from("<title>Café</title>", "latin1");
  expect(lettersOf(latin, "text/html; charset=ISO-8859-1")).toContain("Café");
  expect(lettersOf(Buffer.concat([Buffer.from("<meta charset='windows-1252'>"), latin]), "text/html")).toContain("Café");
  expect(lettersOf(Buffer.from("Café"), "text/html; charset=nonsense")).toBe("Café");
});
