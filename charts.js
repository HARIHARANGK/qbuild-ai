/* Dependency-free inline SVG charts (string builders). */
(function () {
  const QB = (window.QB = window.QB || {});
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const PALETTE = ['#2b7de9', '#e8833a', '#2fa36b', '#9b59b6', '#d9534f', '#16a2b8', '#7f8c8d'];

  function scatter(points, width = 560, height = 330) {
    const L = 52, R = 18, T = 18, B = 44, pw = width - L - R, ph = height - T - B;
    const xmax = Math.max(110, Math.max(0, ...points.map((p) => p.x)) + 5), sx = (v) => L + (v / xmax) * pw, sy = (v) => T + (1 - v / 100) * ph;
    let o = `<svg viewBox="0 0 ${width} ${height}" class="chart" role="img" aria-label="Score versus token usage">`;
    o += `<rect x="${sx(0)}" y="${sy(100)}" width="${sx(60) - sx(0)}" height="${sy(70) - sy(100)}" fill="#2fa36b" opacity=".10"/>`;
    for (let v = 0; v <= 100; v += 20) o += `<line x1="${L}" x2="${width - R}" y1="${sy(v)}" y2="${sy(v)}" stroke="#d6dbe1"/><text x="${L - 8}" y="${sy(v) + 4}" text-anchor="end" class="ax">${v}</text>`;
    for (let v = 0; v <= xmax; v += 20) o += `<text x="${sx(v)}" y="${height - B + 18}" text-anchor="middle" class="ax">${v}%</text>`;
    o += `<line x1="${sx(100)}" x2="${sx(100)}" y1="${T}" y2="${T + ph}" stroke="#d9534f" stroke-dasharray="4 4"/><text x="${sx(100) - 4}" y="${T + 12}" text-anchor="end" class="ax" fill="#d9534f">budget</text>`;
    o += `<text x="${L + pw / 2}" y="${height - 6}" text-anchor="middle" class="axl">Token budget used</text><text transform="rotate(-90 14 ${T + ph / 2})" x="14" y="${T + ph / 2}" text-anchor="middle" class="axl">Score / 100</text>`;
    o += `<text x="${sx(59)}" y="${sy(72) - 4}" text-anchor="end" class="ax" fill="#2fa36b">efficient-expert zone</text>`;
    points.forEach((p, i) => { o += `<circle cx="${sx(p.x)}" cy="${sy(p.y)}" r="7" fill="${PALETTE[i % PALETTE.length]}" stroke="#fff" stroke-width="2"><title>${esc(p.label)}: ${p.y.toFixed(0)} pts, ${p.x.toFixed(0)}% of budget</title></circle><text x="${sx(p.x) + 10}" y="${sy(p.y) + 4}" class="pl">${esc(p.label.split(' ')[0])}</text>`; });
    return o + '</svg>';
  }

  function hbars(rows, maxv, width = 560, barH = 22, gap = 10) {
    maxv = maxv || Math.max(1, ...rows.map((r) => r.a + r.b));
    const L = 110, R = 70, pw = width - L - R, h = rows.length * (barH + gap) + 10;
    let o = `<svg viewBox="0 0 ${width} ${h}" class="chart" role="img" aria-label="Token usage by candidate">`;
    rows.forEach((r, i) => {
      const y = 6 + i * (barH + gap), wa = (r.a / maxv) * pw, wb = (r.b / maxv) * pw;
      o += `<text x="${L - 8}" y="${y + barH - 7}" text-anchor="end" class="pl">${esc(r.label)}</text><rect x="${L}" y="${y}" width="${wa.toFixed(1)}" height="${barH}" fill="#2b7de9" rx="3"/><rect x="${(L + wa).toFixed(1)}" y="${y}" width="${wb.toFixed(1)}" height="${barH}" fill="#e8833a" rx="3"/><text x="${(L + wa + wb + 6).toFixed(1)}" y="${y + barH - 7}" class="ax">${esc(r.text)}</text>`;
      if (r.budget) { const bx = L + (r.budget / maxv) * pw; o += `<line x1="${bx.toFixed(1)}" x2="${bx.toFixed(1)}" y1="${y - 3}" y2="${y + barH + 3}" stroke="#d9534f" stroke-width="2"/>`; }
    });
    return o + '</svg>';
  }

  function sparkline(values, width = 260, height = 54, budget) {
    if (!values.length) return '';
    const peak = Math.max(1, ...values), step = width / Math.max(values.length, 6);
    let o = `<svg viewBox="0 0 ${width} ${height}" class="spark">`;
    values.forEach((v, i) => { const h = Math.max(3, (v / peak) * (height - 8)); o += `<rect x="${(i * step + 3).toFixed(1)}" y="${(height - h).toFixed(1)}" width="${Math.max(6, step - 6).toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${budget && v > 0.25 * budget ? '#d9534f' : '#2b7de9'}"><title>Call ${i + 1}: ${v} tokens</title></rect>`; });
    return o + '</svg>';
  }
  QB.charts = { scatter, hbars, sparkline };
})();
