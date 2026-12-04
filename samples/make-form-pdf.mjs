// Writes a two-page AcroForm for testing form filling: text (single line, multiline,
// read-only), a checkbox, a radio group, a combo box, a list box and one field with a
// widget on each page. No widget text appearances, so /NeedAppearances is set.
// Usage: node samples/make-form-pdf.mjs out.pdf
import { writeFileSync } from 'node:fs';

const objs = [];
const add = (s) => (objs.push(s), objs.length);
const ref = (n) => `${n} 0 R`;
const stream = (dict, body) => add(`<< ${dict} /Length ${body.length} >>\nstream\n${body}\nendstream`);

const catalog = add(null);
const pages = add(null);
const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
const pageIds = [add(null), add(null)];
const annots = [[], []];
const fields = [];

const form = (body) => stream('/Type /XObject /Subtype /Form /BBox [0 0 16 16]', body);
const frame = '0.5 w 0 0 0 RG 0.5 0.5 15 15 re S';
const off = form(frame);
const on = form(`${frame} 2 w 3 8 m 7 4 l 13 12 l S`);

const widget = (page, rect, extra) => {
  const id = add(`<< /Type /Annot /Subtype /Widget /F 4 /Rect [${rect}] /P ${ref(pageIds[page])} /MK << /BC [0 0 0] >> ${extra} >>`);
  annots[page].push(id);
  return id;
};
const field = (page, rect, extra) => fields.push(widget(page, rect, extra));
const DA = '/DA (/Helv 12 Tf 0 g)';

field(0, '150 700 400 720', `/FT /Tx /T (name) ${DA}`);
field(0, '150 620 400 680', `/FT /Tx /T (notes) /Ff 4096 ${DA}`);
field(0, '150 580 400 600', `/FT /Tx /T (locked) /Ff 1 /V (Cannot change) ${DA}`);
field(0, '150 540 166 556', `/FT /Btn /T (agree) /V /Off /AS /Off /AP << /N << /Yes ${ref(on)} /Off ${ref(off)} >> >>`);

const radio = add(null);
const kids = ['small', 'medium', 'large'].map((name, i) =>
  widget(0, `${150 + i * 40} 500 ${166 + i * 40} 516`, `/Parent ${ref(radio)} /AS /Off /AP << /N << /${name} ${ref(on)} /Off ${ref(off)} >> >>`),
);
objs[radio - 1] = `<< /FT /Btn /Ff 32768 /T (size) /V /Off /Kids [${kids.map(ref).join(' ')}] >>`;
fields.push(radio);

// Stored values differ from the labels, as in many real forms.
field(0, '150 460 300 480', `/FT /Ch /Ff 131072 /T (colour) /Opt [[(r) (Red)] [(g) (Green)] [(b) (Blue)]] ${DA}`);
field(0, '150 380 300 440', `/FT /Ch /T (fruit) /Opt [(Apple) (Banana) (Cherry)] ${DA}`);

const shared = add(null);
const sharedKids = [widget(0, '150 340 400 360', `/Parent ${ref(shared)}`), widget(1, '150 700 400 720', `/Parent ${ref(shared)}`)];
objs[shared - 1] = `<< /FT /Tx /T (initials) ${DA} /Kids [${sharedKids.map(ref).join(' ')}] >>`;
fields.push(shared);

const labels = [
  [['Name', 705], ['Notes', 665], ['Read only', 585], ['I agree', 543], ['Size', 503], ['Colour', 465], ['Fruit', 425], ['Initials', 345]],
  [['Initials again', 705]],
];
labels.forEach((list, i) => {
  const content = stream('', list.map(([text, y]) => `BT /F1 12 Tf 60 ${y} Td (${text}) Tj ET`).join('\n'));
  objs[pageIds[i] - 1] = `<< /Type /Page /Parent ${ref(pages)} /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${ref(font)} >> >> /Contents ${ref(content)} /Annots [${annots[i].map(ref).join(' ')}] >>`;
});

objs[pages - 1] = `<< /Type /Pages /Kids [${pageIds.map(ref).join(' ')}] /Count 2 >>`;
objs[catalog - 1] = `<< /Type /Catalog /Pages ${ref(pages)} /AcroForm << /Fields [${fields.map(ref).join(' ')}] /NeedAppearances true /DR << /Font << /Helv ${ref(font)} >> >> ${DA} >> >>`;

let out = '%PDF-1.7\n';
const offsets = objs.map((body, i) => {
  const at = out.length;
  out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  return at;
});
const xref = out.length;
out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
out += `trailer\n<< /Size ${objs.length + 1} /Root ${ref(catalog)} >>\nstartxref\n${xref}\n%%EOF\n`;
writeFileSync(process.argv[2] ?? 'form.pdf', out, 'latin1');
console.log(`Wrote a test form to ${process.argv[2] ?? 'form.pdf'}`);
