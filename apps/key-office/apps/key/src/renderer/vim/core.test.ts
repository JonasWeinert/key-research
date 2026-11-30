import { describe, expect, it } from "vitest";
import { motionTarget, objectRange, VimMachine } from "./core";
import { setVimRegister, vimRegister } from "./session";
import { LinesEditor } from "./testing";

const ed = (text: string) => { setVimRegister(null); return new LinesEditor(text); };

describe("motions", () => {
  it("moves by characters, lines and counts, keeping the column", () => {
    expect(ed("|abc\ndefgh").type("l").text).toBe("a|bc\ndefgh");
    expect(ed("|abc\ndefgh").type("5l").text).toBe("ab|c\ndefgh");
    expect(ed("ab|c\ndefgh").type("j").text).toBe("abc\nde|fgh");
    expect(ed("abc\ndefg|h").type("k").text).toBe("ab|c\ndefgh");
    expect(ed("a\nb\nc\n|d").type("2k").text).toBe("a\n|b\nc\nd");
    expect(ed("|abc").type("h").text).toBe("|abc");
  });
  it("moves by words (w b e, W B E) across lines and punctuation", () => {
    expect(ed("|foo bar.baz qux").type("w").text).toBe("foo |bar.baz qux");
    expect(ed("|foo bar.baz qux").type("2w").text).toBe("foo bar|.baz qux");
    expect(ed("|foo bar.baz qux").type("2W").text).toBe("foo bar.baz |qux");
    expect(ed("foo |bar\nbaz").type("w").text).toBe("foo bar\n|baz");
    expect(ed("|foo bar").type("e").text).toBe("fo|o bar");
    expect(ed("fo|o bar").type("e").text).toBe("foo ba|r");
    expect(ed("foo bar.baz |qux").type("b").text).toBe("foo bar.|baz qux");
    expect(ed("foo bar.baz |qux").type("B").text).toBe("foo |bar.baz qux");
    expect(ed("one\n|two").type("b").text).toBe("|one\ntwo");
    expect(ed("|a.b c").type("E").text).toBe("a.|b c");
  });
  it("moves to line ends, first non-blank, document edges and line numbers", () => {
    expect(ed("  ab|cd").type("0").text).toBe("|  abcd");
    expect(ed("  ab|cd").type("^").text).toBe("  |abcd");
    expect(ed("|  abcd").type("$").text).toBe("  abc|d");
    expect(ed("a\nb\n|c").type("gg").text).toBe("|a\nb\nc");
    expect(ed("|a\nb\n  c").type("G").text).toBe("a\nb\n  |c");
    expect(ed("|a\nb\nc").type("2G").text).toBe("a\n|b\nc");
    expect(ed("|a\nb\nc").type("3gg").text).toBe("a\nb\n|c");
  });
  it("moves by paragraphs between blank lines", () => {
    expect(ed("|a\nb\n\nc\nd").type("}").text).toBe("a\nb\n|\nc\nd");
    expect(ed("a\nb\n\nc\n|d").type("{").text).toBe("a\nb\n|\nc\nd");
  });
  it("finds characters with f F t T and repeats with ; and ,", () => {
    expect(ed("|a,b,c,d").type("f,").text).toBe("a|,b,c,d");
    expect(ed("|a,b,c,d").type("2f,").text).toBe("a,b|,c,d");
    expect(ed("|a,b,c,d").type("t,").text).toBe("|a,b,c,d");
    expect(ed("|ab,c").type("t,").text).toBe("a|b,c");
    expect(ed("a,b,c,|d").type("F,").text).toBe("a,b,c|,d");
    expect(ed("a,b,c,|d").type("T,").text).toBe("a,b,c,|d");
    expect(ed("|a,b,c,d").type("f,;").text).toBe("a,b|,c,d");
    expect(ed("|a,b,c,d").type("f,;,").text).toBe("a|,b,c,d");
    expect(ed("|ab,c,d").type("t,;").text).toBe("ab,|c,d");
    expect(ed("|abc").type("fz").text).toBe("|abc");
  });
  it("gives operators an inclusive or exclusive end", () => {
    expect(motionTarget(["foo bar"], { line: 0, ch: 0 }, { kind: "wordEnd" })).toMatchObject({ to: { ch: 2 }, inclusive: true });
    expect(motionTarget(["foo"], { line: 0, ch: 0 }, { kind: "wordStart" }, 1, { register: null }, true)).toMatchObject({ to: { ch: 3 }, inclusive: false });
  });
});

describe("text objects", () => {
  const at = (line: string, ch: number) => ({ line: 0, ch });
  it("selects words with and without their blanks", () => {
    expect(objectRange(["foo bar baz"], at("", 5), { kind: "word", inner: true })).toEqual({ from: { line: 0, ch: 4 }, to: { line: 0, ch: 7 }, linewise: false });
    expect(objectRange(["foo bar baz"], at("", 5), { kind: "word", inner: false })).toEqual({ from: { line: 0, ch: 4 }, to: { line: 0, ch: 8 }, linewise: false });
    expect(objectRange(["foo bar"], at("", 5), { kind: "word", inner: false })).toEqual({ from: { line: 0, ch: 3 }, to: { line: 0, ch: 7 }, linewise: false });
  });
  it("selects quotes and nested brackets across lines", () => {
    expect(objectRange(['say "hi there" now'], at("", 6), { kind: "quote", inner: true, open: '"', close: '"' })).toMatchObject({ from: { ch: 5 }, to: { ch: 13 } });
    expect(objectRange(['say "hi" now'], at("", 0), { kind: "quote", inner: false, open: '"', close: '"' })).toMatchObject({ from: { ch: 4 }, to: { ch: 9 } });
    expect(objectRange(["f(a, (b), c)"], at("", 4), { kind: "bracket", inner: true, open: "(", close: ")" })).toMatchObject({ from: { ch: 2 }, to: { ch: 11 } });
    expect(objectRange(["f(a, (b), c)"], at("", 6), { kind: "bracket", inner: false, open: "(", close: ")" })).toMatchObject({ from: { ch: 5 }, to: { ch: 8 } });
    expect(objectRange(["{", "  x", "}"], { line: 1, ch: 2 }, { kind: "bracket", inner: true, open: "{", close: "}" })).toEqual({ from: { line: 0, ch: 1 }, to: { line: 2, ch: 0 }, linewise: false });
    expect(objectRange(["none"], at("", 1), { kind: "bracket", inner: true, open: "(", close: ")" })).toBeNull();
  });
  it("selects paragraphs as whole lines", () => {
    expect(objectRange(["a", "b", "", "c"], { line: 1, ch: 0 }, { kind: "paragraph", inner: true })).toMatchObject({ from: { line: 0 }, to: { line: 1 }, linewise: true });
    expect(objectRange(["a", "b", "", "c"], { line: 1, ch: 0 }, { kind: "paragraph", inner: false })).toMatchObject({ from: { line: 0 }, to: { line: 2 }, linewise: true });
  });
});

describe("operators", () => {
  it("deletes, changes and yanks with motions", () => {
    expect(ed("|foo bar baz").type("dw").text).toBe("|bar baz");
    expect(ed("|foo bar baz").type("d2w").text).toBe("|baz");
    expect(ed("|foo bar baz").type("2dw").text).toBe("|baz");
    expect(ed("foo |bar").type("dw").text).toBe("foo| ");
    expect(ed("|foo bar").type("de").text).toBe("| bar");
    expect(ed("ab|cdef").type("d$").text).toBe("a|b");
    expect(ed("ab|cdef").type("D").text).toBe("a|b");
    expect(ed("abc|def").type("d0").text).toBe("|def");
    expect(ed("|a,b,c").type("dt,").text).toBe("|,b,c");
    expect(ed("|a,b,c").type("df,").text).toBe("|b,c");
    expect(ed("|foo bar").type("cwxy<Esc>").text).toBe("x|y bar");
    expect(ed("|foo bar").type("yw").text).toBe("|foo bar");
    expect(vimRegister()).toMatchObject({ text: "foo ", linewise: false });
  });
  it("works on whole lines with dd, cc, yy and linewise motions", () => {
    expect(ed("a\n|b\nc").type("dd").text).toBe("a\n|c");
    expect(vimRegister()).toEqual({ text: "b\n", linewise: true });
    expect(ed("a\n|b\nc\nd").type("2dd").text).toBe("a\n|d");
    expect(ed("a\nb\n|c").type("dd").text).toBe("a\n|b");
    expect(ed("|only").type("dd").text).toBe("|");
    expect(ed("a\n|b\nc").type("dj").text).toBe("|a");
    expect(ed("a\nb\n|c").type("dgg").text).toBe("|");
    expect(ed("a\n  |b c\nd").type("ccx<Esc>").text).toBe("a\n|x\nd");
    expect(ed("a\n|b\nc").type("yyjp").text).toBe("a\nb\nc\n|b");
    expect(ed("a\n|b").type("yyP").text).toBe("a\n|b\nb");
  });
  it("uses text objects", () => {
    expect(ed("foo b|ar baz").type("diw").text).toBe("foo | baz");
    expect(ed("foo b|ar baz").type("daw").text).toBe("foo |baz");
    expect(ed('say "h|i there" now').type('di"').text).toBe('say "|" now');
    expect(ed('say "h|i there" now').type('ci"yo<Esc>').text).toBe('say "y|o" now');
    expect(ed("f(a, |b)").type("da(").text).toBe("|f");
    expect(ed("f(a, |b)").type("dib").text).toBe("f(|)");
    expect(ed("x [1, |2]").type("yi[").text).toBe("x [|1, 2]");
    expect(vimRegister()?.text).toBe("1, 2");
    expect(ed("a\n|b\n\nc").type("dap").text).toBe("|c");
  });
  it("deletes characters with x and X, replaces with r", () => {
    expect(ed("a|bcd").type("x").text).toBe("a|cd");
    expect(ed("a|bcd").type("2x").text).toBe("a|d");
    expect(ed("abc|d").type("x").text).toBe("ab|c");
    expect(ed("ab|cd").type("X").text).toBe("a|cd");
    expect(ed("a|bcd").type("rx").text).toBe("a|xcd");
    expect(ed("a|bcd").type("2rx").text).toBe("ax|xd");
  });
  it("pastes after and before, charwise and with counts", () => {
    expect(ed("|abc").type("xp").text).toBe("b|ac");
    expect(ed("a|bc").type("xP").text).toBe("a|bc");
    expect(ed("|ab").type("yl3p").text).toBe("aaa|ab");
  });
});

describe("modes", () => {
  it("enters insert mode with i a I A o O and leaves it with Escape", () => {
    expect(ed("a|bc").type("ix<Esc>").text).toBe("a|xbc");
    expect(ed("a|bc").type("ax<Esc>").text).toBe("ab|xc");
    expect(ed("  a|bc").type("Ix<Esc>").text).toBe("  |xabc");
    expect(ed("a|bc").type("Ax<Esc>").text).toBe("abc|x");
    expect(ed("a|bc\nd").type("ox<Esc>").text).toBe("abc\n|x\nd");
    expect(ed("abc\n|d").type("Ox<Esc>").text).toBe("abc\n|x\nd");
    const e = ed("a|bc"); e.type("i");
    expect(e.session.mode).toBe("insert");
    e.type("<Esc>");
    expect(e.session.mode).toBe("normal");
    expect(e.text).toBe("|abc");
  });
  it("selects in visual and visual line mode and operates on the selection", () => {
    expect(ed("a|bcd").type("vl").text).toBe("a[bc]d");
    expect(ed("a|bcd").type("vld").text).toBe("a|d");
    expect(ed("ab|cd").type("vh").text).toBe("a[bc]d");
    expect(ed("a|bcd").type("vly").text).toBe("a|bcd");
    expect(vimRegister()?.text).toBe("bc");
    expect(ed("a|bcd").type("vlcX<Esc>").text).toBe("a|Xd");
    expect(ed("a\n|b\nc\nd").type("Vj").text).toBe("a\n[b\nc]\nd");
    expect(ed("a\n|b\nc\nd").type("Vjd").text).toBe("a\n|d");
    expect(ed("a|bcd").type("v<Esc>").text).toBe("a|bcd");
    expect(ed("a|bcd").type("vv").text).toBe("a|bcd");
    expect(ed("a|bc\nd").type("vV").text).toBe("[abc]\nd");
    expect(ed("|xy ab").type("ylwvlp").text).toBe("xy |x");
  });
  it("counts the grammar's pending keys and drops an unfinished command on Escape", () => {
    const m = new VimMachine();
    m.feed("2"); m.feed("d");
    expect(m.pending).toBe("2d");
    expect(m.feed("Escape")).toMatchObject({ consumed: true });
    expect(m.pending).toBe("");
    expect(m.feed("Escape").consumed).toBe(false);
    m.feed("d"); m.feed("i");
    expect(m.wantsChar).toBe(true);
  });
  it("swallows unknown printable keys in normal mode but not in insert mode", () => {
    const m = new VimMachine();
    expect(m.feed("Q")).toEqual({ consumed: true });
    m.feed("i");
    expect(m.feed("Q")).toEqual({ consumed: false });
  });
});

describe("undo, redo and repeat", () => {
  it("makes each command one undo step", () => {
    const e = ed("|one two three");
    e.type("dwdw");
    expect(e.text).toBe("|three");
    e.type("u");
    expect(e.text).toBe("|two three");
    e.type("<C-r>");
    expect(e.text).toBe("|three");
    e.type("2u");
    expect(e.text).toBe("|one two three");
  });
  it("repeats the last change with . including what was typed", () => {
    expect(ed("|a b c d").type("dw.").text).toBe("|c d");
    expect(ed("|a b c d").type("dw2.").text).toBe("|d");
    expect(ed("|foo bar").type("cwX<Esc>w.").text).toBe("X |X");
    expect(ed("|a\nb").type("Ahi<Esc>j.").text).toBe("ahi\nbh|i");
    expect(ed("|a\nb").type("ox<Esc>.").text).toBe("a\nx\n|x\nb");
    const e = ed("|a b c"); e.type("dw.u");
    expect(e.text).toBe("|b c");
  });
});
