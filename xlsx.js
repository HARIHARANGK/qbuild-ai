/* Dependency-free .xlsx export: a minimal ZIP ("stored", no compression) + SpreadsheetML writer, then the scorecard workbook. */
(function () {
  const QB = (window.QB = window.QB || {});
  const enc = new TextEncoder();

  // ------------------------------------------------------------------ zip
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

  function zip(files) {
    const chunks = [], central = []; let offset = 0;
    const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, time, true); lh.setUint16(12, date, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      chunks.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((a, c) => a + c.length, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    const all = [...chunks, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((a, c) => a + c.length, 0));
    let p = 0; for (const c of all) { out.set(c, p); p += c.length; }
    return out;
  }

  // ------------------------------------------------------------------ spreadsheetml
  const esc = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  const STYLE = { header: 1, wrap: 2, num1: 3, title: 4 };

  function sheetXml(sh) {
    let x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
    if (sh.freeze) x += `<sheetViews><sheetView workbookViewId="0"><pane ${sh.freeze.col ? `xSplit="${sh.freeze.col}" ` : ''}ySplit="${sh.freeze.row}" topLeftCell="${colName(sh.freeze.col || 0)}${sh.freeze.row + 1}" activePane="${sh.freeze.col ? 'bottomRight' : 'bottomLeft'}" state="frozen"/></sheetView></sheetViews>`;
    if (sh.widths) x += '<cols>' + sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>';
    x += '<sheetData>';
    sh.rows.forEach((row, r) => {
      x += `<row r="${r + 1}"${row.height ? ` ht="${row.height}" customHeight="1"` : ''}>`;
      row.forEach((cell, c) => {
        if (cell === null || cell === undefined || cell === '') return;
        const ref = colName(c) + (r + 1), obj = typeof cell === 'object' ? cell : { v: cell }, style = obj.s ? ` s="${STYLE[obj.s]}"` : '';
        if (typeof obj.v === 'number' && isFinite(obj.v)) x += `<c r="${ref}"${style}><v>${obj.v}</v></c>`;
        else x += `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(obj.v)}</t></is></c>`;
      });
      x += '</row>';
    });
    return x + '</sheetData></worksheet>';
  }

  function build(sheets) {
    const files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2C3E50"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
      ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
    ];
    return zip(files);
  }

  function download(name, bytes) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // ------------------------------------------------------------------ scorecard workbook
  const H = (v) => ({ v, s: 'header' }), W = (v) => ({ v, s: 'wrap' }), N = (v) => ({ v, s: 'num1' });
  const fmtDt = (ts) => (ts ? new Date(ts * 1000).toLocaleString() : '');

  function buildScorecardWorkbook(rows) {
    const wf = QB.workflow, settings = QB.settings.get(), sheets = [];
    // Scorecards
    const cols = ['Rank', 'Candidate', 'Challenge', 'Total /100', 'Prompt Quality /40', 'Prompt Improvement /10', 'Test Cases /30', 'Debug Test Cases /20', 'Evaluator adjusted', 'Tokens used', 'Token budget', '% budget used', 'AI calls', 'Tokens saved by optimizer', 'Saved %', 'Est. cost (USD)', 'Cost without optimizer (USD)', 'Score per 1K tokens', 'Tokens to first green', 'Efficiency class', 'End reason', 'Minutes'];
    const sc = [[{ v: 'AI-Assisted Coding Assessment - Scorecards', s: 'title' }], [`Generated ${new Date().toLocaleString()}. Cost uses illustrative prices: $${settings.priceIn}/1K input, $${settings.priceOut}/1K output tokens.`], [], cols.map(H)];
    sc[3].height = 42;
    for (const r of rows) { const m = r.metrics, e = r.effective_buckets;
      sc.push([r.rank, r.candidate_name, r.challenge_title, N(r.effective_total), N(e.prompt_quality), N(e.prompt_improvement), N(e.test_cases), N(e.debug_test_cases), r.adjusted ? 'Yes' : 'No', m.used, m.budget, N(m.pct), m.calls, m.saved, N(m.saved_pct), m.cost, m.cost_naive, N(m.score_per_1k || 0), m.tokens_to_green, m.quadrant, r.end_reason, m.minutes]); }
    sheets.push({ name: 'Scorecards', rows: sc, widths: [6, 22, 22, ...Array(19).fill(14)], freeze: { row: 4, col: 2 } });
    // Score explanation
    const ex = [['Candidate', 'Bucket', 'Criterion', 'Points', 'Max', 'Evidence'].map(H)];
    for (const r of rows) {
      for (const b of Object.values(r.scores.buckets)) for (const c of b.criteria) ex.push([r.candidate_name, b.label, c.label, N(c.points), c.max, W(c.evidence)]);
      for (const [k, v] of Object.entries((r.review || {}).adjustments || {})) if (v) ex.push([r.candidate_name, 'Evaluator adjustment', k, N(v), '', W(r.review.notes || '')]);
    }
    sheets.push({ name: 'Score Explanation', rows: ex, widths: [22, 24, 34, 8, 8, 110], freeze: { row: 1 } });
    // Token analytics
    const ta = [['Candidate', 'Call #', 'Phase', 'Your prompt tokens', 'Tokens sent (optimized)', 'Tokens if naive', 'Reply tokens', 'Total billed', 'Saved', 'Cumulative used', '% budget', 'High consumption', 'Techniques applied', 'Provider'].map(H)];
    const ph = [['Candidate', 'Call #', 'Phase', 'Time', 'Prompt (as typed)', 'Sent to model (optimized)', 'Pass rate after reply %'].map(H)];
    for (const r of rows) { let cum = 0;
      wf.callsOf(r.id).forEach((c, i) => { const total = (c.tokens_in_sent || 0) + (c.tokens_out || 0); cum += total;
        ta.push([r.candidate_name, i + 1, c.phase, c.tokens_in_raw, c.tokens_in_sent, c.tokens_naive, c.tokens_out, total, Math.max(0, (c.tokens_naive || 0) - (c.tokens_in_sent || 0)), cum, N(Math.round((cum / r.token_budget) * 1000) / 10), (c.flags || {}).high_consumption ? 'YES' : '', (c.techniques || []).map((t) => `${t.label} (-${t.saved})`).join('; '), c.provider]);
        ph.push([r.candidate_name, i + 1, c.phase, fmtDt(c.ts), W(c.user_prompt), W(c.sent_prompt), c.pass_after == null ? '' : Math.round(c.pass_after * 100)]); }); }
    sheets.push({ name: 'Token Analytics', rows: ta, widths: [20, 8, 10, 14, 14, 14, 12, 12, 10, 14, 10, 14, 90, 18], freeze: { row: 1, col: 1 } });
    sheets.push({ name: 'Prompt History', rows: ph, widths: [20, 8, 10, 20, 70, 70, 14], freeze: { row: 1 } });
    // Integrity
    const ig = [['Candidate', 'Pastes', 'Large pastes', 'Tab leaves', 'Seconds away', 'Findings'].map(H)];
    for (const r of rows) { const s = wf.integritySummary(wf.eventsOf(r.id)); ig.push([r.candidate_name, s.pastes, s.large_pastes, s.tab_leaves, s.away_seconds, s.flags.map((f) => f.text).join(' | ')]); }
    sheets.push({ name: 'Integrity', rows: ig, widths: [20, 10, 12, 10, 12, 110] });
    // Technique savings
    const totals = {}; for (const r of rows) for (const [k, v] of Object.entries(r.metrics.techniques)) totals[k] = (totals[k] || 0) + v;
    const ts = [['Technique', 'Tokens saved (all candidates)'].map(H), ...Object.entries(totals).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v])];
    sheets.push({ name: 'Technique Savings', rows: ts, widths: [60, 28] });
    return build(sheets);
  }

  QB.xlsx = { build, zip, crc32, download, buildScorecardWorkbook };
})();
