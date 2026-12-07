// Printbare factuur (A4). In de browser: Ctrl/Cmd+P -> Opslaan als PDF.
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (n) => new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(n);
const dat = (d) => new Date(d + 'T12:00:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });

module.exports = function factuurHtml(f) {
  const perTarief = {};
  for (const r of f.regels) perTarief[r.btw_tarief] = (perTarief[r.btw_tarief] || 0) + r.aantal * r.prijs;
  return `<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><title>Factuur ${esc(f.nummer)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
@page{size:A4;margin:18mm}
body{font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#1b1418;max-width:800px;margin:40px auto;padding:0 20px}
header{display:flex;justify-content:space-between;gap:24px;border-bottom:3px solid #6d1a36;padding-bottom:16px}
h1{font-size:28px;margin:0;color:#6d1a36}
.meta{text-align:right}.klein{color:#6b5e64;font-size:13px}
.adres{margin:28px 0;display:grid;grid-template-columns:1fr 1fr;gap:24px}
table{width:100%;border-collapse:collapse;margin-top:12px}
th{text-align:left;font-size:12px;color:#6b5e64;border-bottom:1px solid #d8cfd3;padding:6px 4px}
td{padding:8px 4px;border-bottom:1px solid #efe9ec}
.r{text-align:right;white-space:nowrap}
.tot{margin-left:auto;width:300px;margin-top:16px}.tot td{border:0;padding:3px 4px}.tot .eind td{font-weight:700;font-size:16px;border-top:2px solid #1b1418;padding-top:8px}
footer{margin-top:40px;font-size:13px;color:#6b5e64}
@media print{body{margin:0}}
</style></head><body>
<header>
  <div><h1>${esc(f.bedrijf_naam)}</h1><div class="klein">${esc(f.bedrijf_adres).replace(/\n/g, '<br>')}</div></div>
  <div class="meta"><strong>${f.soort === 'intercompany' ? 'Doorbelasting' : 'Factuur'} ${esc(f.nummer)}</strong><br>
    Datum: ${dat(f.datum)}<br>Vervaldatum: ${dat(f.vervaldatum)}${f.referentie ? `<br>Referentie: ${esc(f.referentie)}` : ''}</div>
</header>
<div class="adres">
  <div><div class="klein">Aan</div><strong>${esc(f.klant_naam)}</strong><br>${esc(f.klant_adres).replace(/\n/g, '<br>')}
    ${f.klant_btw ? `<br>Btw-nr: ${esc(f.klant_btw)}` : ''}</div>
  <div class="klein">KvK: ${esc(f.kvk)}<br>Btw-nr: ${esc(f.btw_nummer)}<br>IBAN: ${esc(f.iban)}</div>
</div>
<table><thead><tr><th>Omschrijving</th><th class="r">Aantal</th><th class="r">Prijs</th><th class="r">Btw</th><th class="r">Bedrag</th></tr></thead><tbody>
${f.regels.map((r) => `<tr><td>${esc(r.omschrijving)}</td><td class="r">${r.aantal}</td><td class="r">${eur(r.prijs)}</td><td class="r">${r.btw_tarief}%</td><td class="r">${eur(r.aantal * r.prijs)}</td></tr>`).join('')}
</tbody></table>
<table class="tot">
  <tr><td>Totaal excl. btw</td><td class="r">${eur(f.totaal_excl)}</td></tr>
  ${Object.entries(perTarief).map(([t, b]) => `<tr><td>Btw ${t}% over ${eur(b)}</td><td class="r">${eur(b * t / 100)}</td></tr>`).join('')}
  <tr class="eind"><td>Te betalen</td><td class="r">${eur(f.totaal_incl)}</td></tr>
</table>
<footer>Graag betalen vóór ${dat(f.vervaldatum)} op ${esc(f.iban)} t.n.v. ${esc(f.bedrijf_naam)}, onder vermelding van ${esc(f.nummer)}.</footer>
</body></html>`;
};
