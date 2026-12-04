// Writes a 300-page test PDF with text and vector shapes.
import { writeFileSync } from 'node:fs';
const N = 300, objs = [];
const add = (s) => (objs.push(s), objs.length);
const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
const kids = [];
const pagesId = N * 2 + 2 + 1; // reserved below
for (let i = 0; i < N; i++) {
  let c = `0.9 0.95 1 rg 40 700 515 100 re f BT /F1 36 Tf 0 0 0 rg 60 740 Td (Page ${i + 1}) Tj ET\n`;
  for (let l = 0; l < 40; l++) c += `BT /F1 10 Tf 60 ${680 - l * 15} Td (Line ${l + 1}: The quick brown fox jumps over the lazy dog. ${i}-${l}) Tj ET\n`;
  for (let k = 0; k < 30; k++) c += `${(k * 37 % 100) / 100} ${(k * 53 % 100) / 100} 0.6 RG ${300 + k * 8} ${100 + (k * 13 % 80)} m ${560 - k * 4} ${60 + k * 6} l S\n`;
  const content = add(`<< /Length ${c.length} >>\nstream\n${c}endstream`);
  kids.push(add(`<< /Type /Page /Parent PAGES /MediaBox [0 0 612 792] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`));
}
const pages = add(`<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${N} >>`);
const catalog = add(`<< /Type /Catalog /Pages ${pages} 0 R >>`);
let out = '%PDF-1.4\n'; const offs = [];
objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o.replace('PAGES', pages + ' 0 R')}\nendobj\n`; });
const x = out.length;
out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${x}\n%%EOF\n`;
writeFileSync(process.argv[2], out, 'latin1');
