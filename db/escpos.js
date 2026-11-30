'use strict';

// Minimal ESC/POS builder for thermal receipt printers such as the SUNMI NT311 (80 mm = 48 columns, 58 mm = 32 columns).
// Text is written as UTF-8 and the printer decides how it draws non-Latin characters (Arabic / Chinese): see the
// README section "SUNMI NT311 cloud printer". Besides the bytes, the builder keeps a plain-text copy of what it prints,
// so the admin page can show the same bill on screen.

const ESC = 0x1b;
const GS = 0x1d;

// Width of a character in printer columns: CJK characters take two, combining / direction marks take none.
function charWidth(cp) {
  if (
    (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x064b && cp <= 0x065f) || cp === 0x0670
    || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || cp === 0xfe0f
  ) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3)
    || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60)
    || (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x20000 && cp <= 0x3fffd)
  ) return 2;
  return 1;
}

function textWidth(text) {
  let width = 0;
  for (const ch of String(text == null ? '' : text)) width += charWidth(ch.codePointAt(0));
  return width;
}

// Break text into lines no wider than `width` columns. Lines after the first are indented by `indent` spaces.
// Words longer than a whole line are cut. Explicit line breaks in the text are kept.
function wrapText(input, width, indent = 0) {
  const out = [];
  const safeWidth = Math.max(1, width);
  const safeIndent = Math.min(Math.max(0, indent), safeWidth - 1);
  const paragraphs = String(input == null ? '' : input).replace(/\r/g, '').split('\n');

  for (const paragraph of paragraphs) {
    let line = '';
    let first = true;   // the first line of each paragraph starts at column 0
    const limit = () => (first ? safeWidth : safeWidth - safeIndent);
    const flush = () => {
      out.push((first ? '' : ' '.repeat(safeIndent)) + line);
      first = false;
      line = '';
    };

    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (textWidth(word) > limit()) {
        if (line) flush();
        let chunk = '';
        let chunkWidth = 0;
        for (const ch of word) {
          const w = textWidth(ch);
          if (chunkWidth + w > limit() && chunk) {
            line = chunk;
            flush();
            chunk = '';
            chunkWidth = 0;
          }
          chunk += ch;
          chunkWidth += w;
        }
        line = chunk;
        continue;
      }
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate) > limit()) {
        flush();
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line || !paragraph.trim()) flush();
  }
  return out;
}

class EscPos {
  constructor({ columns = 48 } = {}) {
    this.columns = columns;
    this.scale = 1;          // character width multiplier set by size()
    this.alignment = 'left';
    this.chunks = [];
    this.plain = [];
  }

  raw(...bytes) {
    this.chunks.push(Buffer.from(bytes));
    return this;
  }

  // Usable columns at the current character size.
  get width() {
    return Math.max(1, Math.floor(this.columns / this.scale));
  }

  init() { return this.raw(ESC, 0x40); }                       // ESC @

  align(mode) {                                                // ESC a n
    const value = { left: 0, center: 1, right: 2 }[mode];
    this.alignment = value === undefined ? 'left' : mode;
    return this.raw(ESC, 0x61, value === undefined ? 0 : value);
  }

  bold(on = true) { return this.raw(ESC, 0x45, on ? 1 : 0); }  // ESC E n

  size(width = 1, height = width) {                            // GS ! n
    const w = Math.min(Math.max(1, Math.trunc(width)), 4);
    const h = Math.min(Math.max(1, Math.trunc(height)), 4);
    this.scale = w;
    return this.raw(GS, 0x21, ((w - 1) << 4) | (h - 1));
  }

  // One printed line (text is UTF-8, a line feed is added).
  line(text = '') {
    const value = String(text == null ? '' : text).replace(/[\r\n]+/g, ' ');
    this.chunks.push(Buffer.from(`${value}\n`, 'utf8'));
    const shown = textWidth(value) * this.scale;
    let pad = 0;
    if (this.alignment === 'center') pad = Math.max(0, Math.floor((this.columns - shown) / 2));
    if (this.alignment === 'right') pad = Math.max(0, this.columns - shown);
    this.plain.push(' '.repeat(pad) + value);
    return this;
  }

  // Text that may be longer than a line: wrapped to the current width.
  paragraph(text, indent = 0) {
    for (const part of wrapText(text, this.width, indent)) this.line(part);
    return this;
  }

  rule(char = '-') { return this.line(char.repeat(this.width)); }

  // "left ........ right": the left text wraps if needed, the right text stays on the last line.
  row(left, right, indent = 3) {
    const rightText = String(right == null ? '' : right);
    const rightWidth = textWidth(rightText);
    const lines = wrapText(left, Math.max(1, this.width - rightWidth - 1), indent);
    lines.forEach((text, index) => {
      if (index < lines.length - 1) return this.line(text);
      const gap = Math.max(1, this.width - textWidth(text) - rightWidth);
      return this.line(text + ' '.repeat(gap) + rightText);
    });
    return this;
  }

  feed(lines = 3) { return this.raw(ESC, 0x64, Math.min(Math.max(0, lines), 255)); }   // ESC d n

  cut() { return this.raw(GS, 0x56, 0x42, 0x00); }             // GS V 66 0: feed to the cutter and partial-cut

  toBuffer() { return Buffer.concat(this.chunks); }
  toHex() { return this.toBuffer().toString('hex'); }
  toText() { return this.plain.join('\n'); }
}

module.exports = { EscPos, textWidth, wrapText };
