// Writes a test PDF with text, vector shapes, bookmarks and links.
// Usage: node samples/make-test-pdf.mjs out.pdf [pages=300] [password-free]
import { writeFileSync } from 'node:fs';

const N = Number(process.argv[3] ?? 300);
const CHAPTER = 10; // a bookmark every 10 pages
const objs = [];
const add = (s) => (objs.push(s), objs.length);
const ref = (n) => `${n} 0 R`;

// Reserve ids that other objects point to before they exist.
const reserve = () => add(null);
const catalogId = reserve();
const pagesId = reserve();
const outlinesId = reserve();
const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

const pageIds = [];
for (let i = 0; i < N; i++) pageIds.push(reserve());

for (let i = 0; i < N; i++) {
  let c = `0.9 0.95 1 rg 40 700 515 100 re f BT /F1 36 Tf 0 0 0 rg 60 740 Td (Page ${i + 1}) Tj ET\n`;
  if (i % CHAPTER === 0) c += `BT /F1 14 Tf 0.2 0.3 0.6 rg 60 712 Td (Chapter ${i / CHAPTER + 1}) Tj ET\n`;
  for (let l = 0; l < 40; l++) c += `BT /F1 10 Tf 0 0 0 rg 60 ${680 - l * 15} Td (Line ${l + 1}: The quick brown fox jumps over the lazy dog. ${i}-${l}) Tj ET\n`;
  if (i === 0) {
    c += 'BT /F1 11 Tf 0 0 0.8 rg 360 742 Td (Go to page 50) Tj ET\n';
    c += 'BT /F1 11 Tf 0 0 0.8 rg 360 726 Td (https://example.com) Tj ET\n';
  }
  for (let k = 0; k < 30; k++) c += `${(k * 37 % 100) / 100} ${(k * 53 % 100) / 100} 0.6 RG ${300 + k * 8} ${100 + (k * 13 % 80)} m ${560 - k * 4} ${60 + k * 6} l S\n`;
  const content = add(`<< /Length ${c.length} >>\nstream\n${c}endstream`);
  let annots = '';
  if (i === 0 && N >= 50) {
    const internal = add(`<< /Type /Annot /Subtype /Link /Rect [358 738 450 754] /Border [0 0 0] /Dest [${ref(pageIds[49])} /XYZ 0 792 null] >>`);
    const external = add(`<< /Type /Annot /Subtype /Link /Rect [358 722 470 738] /Border [0 0 0] /A << /S /URI /URI (https://example.com) >> >>`);
    annots = ` /Annots [${ref(internal)} ${ref(external)}]`;
  }
  objs[pageIds[i] - 1] =
    `<< /Type /Page /Parent ${ref(pagesId)} /MediaBox [0 0 612 792] /Contents ${ref(content)} /Resources << /Font << /F1 ${ref(font)} >> >>${annots} >>`;
}

// Bookmarks: one per chapter, each with two children.
const chapters = Math.ceil(N / CHAPTER);
const chapterIds = [];
for (let c = 0; c < chapters; c++) chapterIds.push(reserve());
chapterIds.forEach((id, c) => {
  const p = c * CHAPTER;
  const kids = [p + 2, p + 5].filter((x) => x < N).map((x, k) => ({ id: reserve(), page: x, title: `Section ${c + 1}.${k + 1}` }));
  kids.forEach((k, j) => {
    const prev = j ? ` /Prev ${ref(kids[j - 1].id)}` : '';
    const next = j < kids.length - 1 ? ` /Next ${ref(kids[j + 1].id)}` : '';
    objs[k.id - 1] = `<< /Title (${k.title}) /Parent ${ref(id)} /Dest [${ref(pageIds[k.page])} /XYZ 0 700 null]${prev}${next} >>`;
  });
  const prev = c ? ` /Prev ${ref(chapterIds[c - 1])}` : '';
  const next = c < chapters - 1 ? ` /Next ${ref(chapterIds[c + 1])}` : '';
  const children = kids.length ? ` /First ${ref(kids[0].id)} /Last ${ref(kids.at(-1).id)} /Count -${kids.length}` : '';
  objs[id - 1] = `<< /Title (Chapter ${c + 1}) /Parent ${ref(outlinesId)} /Dest [${ref(pageIds[p])} /XYZ 0 792 null]${prev}${next}${children} >>`;
});
objs[outlinesId - 1] = `<< /Type /Outlines /First ${ref(chapterIds[0])} /Last ${ref(chapterIds.at(-1))} /Count ${chapters} >>`;
objs[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(ref).join(' ')}] /Count ${N} >>`;
objs[catalogId - 1] = `<< /Type /Catalog /Pages ${ref(pagesId)} /Outlines ${ref(outlinesId)} /PageMode /UseOutlines >>`;

let out = '%PDF-1.4\n';
const offs = [];
objs.forEach((o, i) => {
  offs.push(out.length);
  out += `${i + 1} 0 obj\n${o}\nendobj\n`;
});
const x = out.length;
out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
out += `trailer\n<< /Size ${objs.length + 1} /Root ${ref(catalogId)} >>\nstartxref\n${x}\n%%EOF\n`;
writeFileSync(process.argv[2], out, 'latin1');
console.log(`Wrote ${N} pages to ${process.argv[2]}`);
