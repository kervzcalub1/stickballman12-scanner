// A minimal .xlsx writer — one sheet, a bold frozen header, columns sized to their text.
//
// Why not a CSV: a CSV is plain text and has nowhere to keep a column width, so every
// app that opens one picks its own and the long columns arrive squashed. Why not a
// library: the xlsx packages are 300 KB+ for what is six small XML files in a zip, and
// fflate (the zip) is already here. Runs in the browser AND on the server, so the file
// a person downloads and the one sent on Telegram are byte-for-byte the same builder.
//
// `columns`: [{ label, type: 'text' | 'money' | 'int' | 'dec', maxWidth?, tone? }]
//            `dec` = one decimal (6.5). `tone(row)` → 'bad' | 'warn' | 'good' | 'info' | 'muted'
//            colours that TEXT cell (a status) — a file made to be read on a phone, not sorted
//            through, says "Sold out" in red.
//            `wrap: true` on a text column wraps long text inside its `maxWidth` and makes the
//            row tall enough for it (an explanation, not a value).
// `rows`:    [[value, …], …] in column order. null / '' / NaN → an empty cell.
// `header: 'fill'` on a sheet gives the header a dark band with white text (a report that is
//            sent to someone); without it the header is plain bold, as it always was.
// `layout: 'report'` on a sheet (2026-12-24, the Stadium Goods check — "make it a formatted
//            Excel file"): a file made to be READ and printed, not only filtered. It gives
//            thin borders on every cell of the table, a header that wraps and is centred,
//            whole numbers centred, text aligned to the top, landscape printing that fits the
//            page width, and — all optional — `title` (large, above the table), `subtitle`
//            (lines under it), `rowTone(row)` → 'bad' | 'warn' for a light tint across that
//            whole row. A workbook with no report sheet is byte-for-byte what it was before.
import { zipSync, strToU8 } from 'fflate';

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // XML 1.0 forbids most control characters; a stray one makes Excel call the file corrupt.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

// A1-style column letters: 0 → A, 25 → Z, 26 → AA.
const colName = (i) => {
  let n = i + 1; let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
};

// Style ids in styles.xml below: 0 plain · 1 bold header · 2 money (0.00) · 3 whole number ·
// 4 one decimal · 5 filled header · 6–10 the tones · 11 wrapped text.
const STYLE = { text: 0, money: 2, int: 3, dec: 4 };
const HEADER_FILL = 5;
const TONE = { bad: 6, warn: 7, good: 8, info: 9, muted: 10 };
const WRAP = 11;
// The report layout's styles (styles.xml REPORT_XFS below), all with a thin border.
const R = { text: 12, int: 13, wrap: 14, tone: { bad: 15, warn: 16, good: 17, info: 18, muted: 19 },
  tint: { bad: { text: 20, int: 21, wrap: 22 }, warn: { text: 23, int: 24, wrap: 25 } }, header: 26, title: 27, subtitle: 28 };

const isBlank = (v) => v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v));
const shown = (v, type) => (isBlank(v) ? '' : type === 'money' ? Number(v).toFixed(2) : type === 'dec' && Number.isFinite(Number(v)) ? Number(v).toFixed(1) : String(v));

// One sheet's XML, plus the name and filter range the workbook needs for it.
function sheetXml({ sheetName = 'Sheet1', columns, rows, header, layout, title, subtitle, rowTone }) {
  const cols = columns.map((c) => ({ type: 'text', maxWidth: 60, ...c }));
  const report = layout === 'report';
  // The table's first row: under the title, its lines and one empty row, when there is a title.
  const subs = report ? [].concat(subtitle || []).filter((x) => !isBlank(x)) : [];
  const top = report && title ? subs.length + 3 : 1;
  // A wrapped header needs room for its longest word, not for the whole label.
  const headLen = (label) => (report ? Math.min(String(label).length, Math.max(10, ...String(label).split(/\s+/).map((w) => w.length))) : String(label).length);
  // Width in Excel's "characters": the longest thing in the column (header included),
  // plus a little air, never narrower than 6 and capped so one long cell (a VIN list)
  // can't push everything else off screen — that cell still holds all its text.
  const widths = cols.map((c, i) => {
    const longest = Math.max(headLen(c.label), ...rows.map((r) => shown(r[i], c.type).length));
    return Math.min(c.maxWidth, Math.max(6, longest + 2));
  });
  // A row with wrapped text is given its height: not every viewer (a phone's preview) works it out.
  const wrapped = cols.map((c, i) => (c.wrap ? i : -1)).filter((i) => i >= 0);
  const rowHeight = (r) => {
    // Words do not break mid-word, so a wrapped line holds fewer characters than the column is wide: allow 15 % more.
    const lines = Math.max(1, ...wrapped.map((i) => { const n = shown(r[i], 'text').length; const per = Math.max(1, widths[i] - 2); return n <= per ? 1 : Math.ceil((n * 1.15) / per); }));
    return lines > 1 ? ` ht="${lines * 15}" customHeight="1"` : '';
  };

  const cell = (ref, v, type, style) => {
    if (isBlank(v)) return style ? `<c r="${ref}" s="${style}"/>` : '';
    if ((type === 'money' || type === 'int' || type === 'dec') && Number.isFinite(Number(v))) {
      // Rounded to the cent: 75.99 − 87.18 is -11.189999999999998 in floating point, and
      // that is what a cell would show when someone widens it or sums it.
      const n = type === 'money' ? Math.round(Number(v) * 100) / 100 : type === 'dec' ? Math.round(Number(v) * 10) / 10 : Number(v);
      return `<c r="${ref}" s="${style}"><v>${n}</v></c>`;
    }
    return `<c r="${ref}"${style ? ` s="${style}"` : ''} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  };

  // The report layout: a bordered style for every cell; a toned cell keeps its own colour, and a
  // tinted row (`rowTone`) colours the rest of it. Money and one-decimal cells keep their plain style.
  const styleOf = (c, r) => {
    const toned = c.type === 'text' && c.tone && c.tone(r);
    if (!report) return (toned && TONE[toned]) || (c.wrap ? WRAP : STYLE[c.type]);
    if (toned && R.tone[toned]) return R.tone[toned];
    const kind = c.wrap ? 'wrap' : c.type === 'int' ? 'int' : c.type === 'text' ? 'text' : null;
    if (!kind) return STYLE[c.type];
    const tint = rowTone && R.tint[rowTone(r)];
    return tint ? tint[kind] : R[kind];
  };
  const headLines = report ? Math.max(1, ...cols.map((c, i) => Math.ceil(String(c.label).length / Math.max(1, widths[i] - 1)))) : 1;
  const titleRows = top === 1 ? '' : [
    `<row r="1" ht="24" customHeight="1">${cell('A1', title, 'text', R.title)}</row>`,
    ...subs.map((t, i) => `<row r="${i + 2}">${cell(`A${i + 2}`, t, 'text', R.subtitle)}</row>`),
  ].join('');
  const head = `<row r="${top}"${headLines > 1 ? ` ht="${headLines * 15 + 4}" customHeight="1"` : ''}>${cols.map((c, i) => cell(`${colName(i)}${top}`, c.label, 'text', report ? R.header : header === 'fill' ? HEADER_FILL : 1)).join('')}</row>`;
  const body = rows.map((r, ri) => {
    const n = ri + top + 1;
    return `<row r="${n}"${wrapped.length ? rowHeight(r) : ''}>${cols.map((c, i) => cell(`${colName(i)}${n}`, r[i], c.type, styleOf(c, r))).join('')}</row>`;
  }).join('');
  const last = `${colName(cols.length - 1)}${rows.length + top}`;
  const end = colName(cols.length - 1);
  const merges = top === 1 || cols.length < 2 ? '' : `<mergeCells count="${subs.length + 1}">${Array.from({ length: subs.length + 1 }, (_, i) => `<mergeCell ref="A${i + 1}:${end}${i + 1}"/>`).join('')}</mergeCells>`;

  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
${report ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>\n' : ''}<sheetViews><sheetView workbookViewId="0"><pane ySplit="${top}" topLeftCell="A${top + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${titleRows}${head}${body}</sheetData>
<autoFilter ref="A${top}:${last}"/>${merges}${report ? '\n<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>\n<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>' : ''}
</worksheet>`;
  const name = esc(String(sheetName).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1');
  return { xml, name, report, filter: `'${name}'!$A$${top}:$${colName(cols.length - 1)}$${rows.length + top}` };
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0"/></numFmts>
<fonts count="8"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF9C0006"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF7F4F00"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF1E6B34"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF1F3F8F"/><name val="Calibri"/></font>
<font><sz val="11"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts>
<fills count="8"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1F2A44"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFC7CE"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFE9B8"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFD5F0DC"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDCE6FF"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="12">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="5" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="6" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="7" fillId="7" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

// The report layout's styles: the same sheet with one more font (the title), two light row
// tints, a thin grey border, and the bordered cell styles 12–28 (`R` above). Used ONLY by a
// workbook that holds a report sheet, so every other file keeps the styles it always had.
const REPORT_STYLES = STYLES
  .replace('<fonts count="8">', '<fonts count="9">').replace('</fonts>', '\n<font><b/><sz val="16"/><name val="Calibri"/></font></fonts>')
  .replace('<fills count="8">', '<fills count="10">').replace('</fills>', '\n<fill><patternFill patternType="solid"><fgColor rgb="FFFDECEE"/><bgColor indexed="64"/></patternFill></fill>\n<fill><patternFill patternType="solid"><fgColor rgb="FFFFF6DF"/><bgColor indexed="64"/></patternFill></fill></fills>')
  .replace('<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>',
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFB8BCC6"/></left><right style="thin"><color rgb="FFB8BCC6"/></right><top style="thin"><color rgb="FFB8BCC6"/></top><bottom style="thin"><color rgb="FFB8BCC6"/></bottom><diagonal/></border></borders>')
  .replace('<cellXfs count="12">', '<cellXfs count="29">')
  .replace('</cellXfs>', [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>',
    '<xf numFmtId="1" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>',
    ...[3, 4, 5, 6, 7].map((n) => `<xf numFmtId="0" fontId="${n}" fillId="${n}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>`),
    ...[8, 9].flatMap((f) => [
      `<xf numFmtId="0" fontId="0" fillId="${f}" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>`,
      `<xf numFmtId="1" fontId="0" fillId="${f}" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>`,
      `<xf numFmtId="0" fontId="0" fillId="${f}" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>`,
    ]),
    '<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>',
    '<xf numFmtId="0" fontId="8" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="7" fillId="0" borderId="0" xfId="0" applyFont="1"/>',
    '</cellXfs>'].join('\n'));

/**
 * Several sheets in one workbook (the Lost Package Tracker's Summary + Lost + Delivered + …):
 * `sheets` = [{ sheetName, columns, rows, header? }, …], each laid out exactly as `buildXlsx` lays out
 * its one. Sheet names must differ (Excel refuses a duplicate) — the caller's job.
 */
export function buildXlsxBook(sheets) {
  const built = sheets.map(sheetXml);
  const files = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${built.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${built.map((b, i) => `<sheet name="${b.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
<definedNames>${built.map((b, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${b.filter}</definedName>`).join('')}</definedNames>
</workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${built.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${built.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
  };
  // Sheets, THEN styles: the zip keeps insertion order, and a one-sheet file must come out
  // byte-for-byte as it did before this function existed (the same file is sent on Telegram).
  built.forEach((b, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(b.xml); });
  files['xl/styles.xml'] = strToU8(built.some((b) => b.report) ? REPORT_STYLES : STYLES);
  return zipSync(files);
}

export function buildXlsx({ sheetName = 'Sheet1', columns, rows, header }) {
  return buildXlsxBook([{ sheetName, columns, rows, header }]);
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
