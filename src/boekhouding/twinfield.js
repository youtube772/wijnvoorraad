// Twinfield (The Beverage Company): boekingen via de XML-webservice ProcessXml.
// Benodigd (omgevingsvariabelen, nooit in de database):
//   TWINFIELD_CLIENT_ID, TWINFIELD_CLIENT_SECRET  - OAuth-app van het Twinfield developer portal
//   TWINFIELD_REFRESH_TOKEN                       - eenmalig verkregen via de OAuth-login (offline_access)
//
// LET OP: opgebouwd volgens de Twinfield XML-transactiestructuur, maar nog niet getest tegen een echte
// administratie. Controleer eerst met het voorbeeld-endpoint en test met één factuur.
// Twinfield berekent de btw-regels zelf op basis van de btw-code op elke detailregel.
const LOGIN = process.env.TWINFIELD_LOGIN_URL || 'https://login.twinfield.com/auth/authentication/connect';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const datum = (d) => d.replace(/-/g, '');            // 2026-12-07 -> 20261207
const bedrag = (n) => Math.abs(n).toFixed(2);

function maakVerzoek(post, cfg) {
  if (!cfg.office) throw new Error('Twinfield office (administratiecode) is niet ingesteld');
  const verkoop = post.richting === 'verkoop';
  const relatieCode = verkoop
    ? post.relatie.code || cfg.debiteur_codes?.[post.relatie.bedrijf_code] || cfg.debiteur_codes?.[post.relatie.naam]
    : cfg.crediteur_codes?.[post.relatie.bedrijf_code] || cfg.crediteur_codes?.[post.relatie.naam];
  if (!relatieCode) throw new Error(`Geen ${verkoop ? 'debiteur' : 'crediteur'}code voor "${post.relatie.naam}" (geef klant_code mee of stel ${verkoop ? 'debiteur_codes' : 'crediteur_codes'} in)`);
  const gb = verkoop ? cfg.omzet_grootboek : cfg.inkoop_grootboek;
  const btw = verkoop ? cfg.btw_verkoop : cfg.btw_inkoop;
  // Verkoop: debiteur debet, omzet credit. Inkoop: crediteur credit, kosten debet.
  const [totaalKant, detailKant] = verkoop ? ['debit', 'credit'] : ['credit', 'debit'];
  const xml = `<transaction destiny="final">
  <header>
    <office>${esc(cfg.office)}</office>
    <code>${esc(verkoop ? cfg.dagboek_verkoop : cfg.dagboek_inkoop)}</code>
    <currency>EUR</currency>
    <date>${datum(post.datum)}</date>
    <invoicenumber>${esc(post.factuurnummer)}</invoicenumber>
    <duedate>${datum(post.vervaldatum)}</duedate>
  </header>
  <lines>
    <line type="total">
      <dim1>${esc(verkoop ? cfg.debiteuren : cfg.crediteuren)}</dim1>
      <dim2>${esc(relatieCode)}</dim2>
      <debitcredit>${totaalKant}</debitcredit>
      <value>${bedrag(post.totaal_incl)}</value>
      <description>${esc(post.omschrijving)}</description>
    </line>
${post.regels.map((r) => {
    if (!gb?.[r.btw_tarief]) throw new Error(`Geen grootboekrekening ingesteld voor ${r.btw_tarief}% btw`);
    return `    <line type="detail">
      <dim1>${esc(gb[r.btw_tarief])}</dim1>
      <debitcredit>${detailKant}</debitcredit>
      <value>${bedrag(r.netto)}</value>
      <vatcode>${esc(btw[r.btw_tarief])}</vatcode>
      <description>${esc(r.omschrijving.slice(0, 40))}</description>
    </line>`;
  }).join('\n')}
  </lines>
</transaction>`;
  return { methode: 'SOAP ProcessXmlString', xml };
}

let sessie = null;
async function haalSessie() {
  if (sessie && sessie.geldigTot > Date.now() + 60_000) return sessie;
  const { TWINFIELD_CLIENT_ID, TWINFIELD_CLIENT_SECRET, TWINFIELD_REFRESH_TOKEN } = process.env;
  if (!TWINFIELD_CLIENT_ID || !TWINFIELD_CLIENT_SECRET || !TWINFIELD_REFRESH_TOKEN) throw new Error('Twinfield-sleutels ontbreken (TWINFIELD_CLIENT_ID, _SECRET, _REFRESH_TOKEN)');
  const r = await fetch(`${LOGIN}/token`, { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(`${TWINFIELD_CLIENT_ID}:${TWINFIELD_CLIENT_SECRET}`).toString('base64') },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: TWINFIELD_REFRESH_TOKEN }) });
  if (!r.ok) throw new Error(`Twinfield-token geweigerd (${r.status})`);
  const j = await r.json();
  // De cluster (server) waarop de administratie staat, staat in de tokenvalidatie
  const v = await (await fetch(`${LOGIN}/accesstokenvalidation?token=${encodeURIComponent(j.access_token)}`)).json();
  if (!v['twf.clusterUrl']) throw new Error('Twinfield gaf geen cluster-URL terug');
  sessie = { token: j.access_token, cluster: v['twf.clusterUrl'], geldigTot: Date.now() + (j.expires_in || 3600) * 1000 };
  return sessie;
}

async function verstuur(post, cfg) {
  const { xml } = maakVerzoek(post, cfg);
  const { token, cluster } = await haalSessie();
  const soap = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:twf="http://www.twinfield.com/">
  <soap:Header><twf:Header><twf:AccessToken>${esc(token)}</twf:AccessToken><twf:CompanyCode>${esc(cfg.office)}</twf:CompanyCode></twf:Header></soap:Header>
  <soap:Body><twf:ProcessXmlString><twf:xmlRequest>${esc(xml)}</twf:xmlRequest></twf:ProcessXmlString></soap:Body>
</soap:Envelope>`;
  const r = await fetch(`${cluster}/webservices/processxml.asmx`, { method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: 'http://www.twinfield.com/ProcessXmlString' }, body: soap });
  const tekst = await r.text();
  if (!r.ok) throw new Error(`Twinfield ${r.status}: ${tekst.slice(0, 500)}`);
  // Het antwoord is ge-escapete XML; result="1" betekent geslaagd, anders staan er msgtype="error"-meldingen in
  const antwoord = tekst.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const fouten = [...antwoord.matchAll(/msgtype="error"[^>]*msg="([^"]*)"/g)].map((m) => m[1]);
  if (fouten.length || !/<transaction[^>]*result="1"/.test(antwoord)) {
    throw new Error(`Twinfield weigerde de boeking: ${fouten.join('; ') || antwoord.slice(0, 500)}`);
  }
  return antwoord.match(/<number>([^<]+)<\/number>/)?.[1] ?? post.factuurnummer;
}

module.exports = { maakVerzoek, verstuur };
