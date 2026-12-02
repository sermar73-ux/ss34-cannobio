// Controllore automatico: legge il calendario della S.S. 34 dal sito del Comune di Verbania,
// lo confronta con l'ultima lettura salvata in dati/stato.json e, se qualcosa cambia,
// manda una notifica push sul telefono tramite ntfy.sh.
// Gira su GitHub Actions ogni 30 minuti (vedi .github/workflows/controlla.yml).

import { readFile, writeFile, mkdir } from 'node:fs/promises';

const URL_COMUNE = 'https://www.comune.verbania.it/Novita/Comunicati/S.S.-34-a-Cannobio-il-calendario-delle-aperture-e-delle-chiusure-notturne';
const URL_APP = 'https://sermar73-ux.github.io/ss34-cannobio/';
const TOPIC = process.env.NTFY_TOPIC || 'ss34-cannobio-y8krbe67t';
const FILE_STATO = 'dati/stato.json';
const MESI = { gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8, settembre: 9, ottobre: 10, novembre: 11, dicembre: 12 };
const ENTITA = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', agrave: 'à', egrave: 'è', eacute: 'é', igrave: 'ì', ograve: 'ò', ugrave: 'ù', laquo: '«', raquo: '»', ndash: '–', rsquo: '’' };

const pad = n => String(n).padStart(2, '0');
const chiave = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

function testoPulito(html) {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&([a-z]+);/gi, (t, n) => ENTITA[n.toLowerCase()] ?? t)
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// stessa regola della webapp: a parole (CHIUSA / APERTA) o con i simboli (✅ aperta, ❌ chiusa)
const RE_CHIUSA = /CHIUS|❌|✖|✗|✘/;
const RE_APERTA = /APERT|✅|✔|✓|☑/;
function classifica(testo) {
  const t = testo.toUpperCase();
  const chiusa = RE_CHIUSA.test(t), aperta = RE_APERTA.test(t);
  if (chiusa && !aperta) return 'chiusa';
  if (aperta && !chiusa) return 'aperta';
  return 'altro';
}
// celle ancora da compilare (es. "_"): il giorno non è ancora indicato
const segnaposto = testo => /^[\s_\-–—.?]*$/.test(testo);
const etichetta = testo => { const s = classifica(testo); return s === 'chiusa' ? 'CHIUSA' : s === 'aperta' ? 'APERTA' : `«${testo}»`; };

function leggiCalendario(html) {
  const giorni = {};
  for (const pezzo of html.split(/<table\b/i).slice(1)) {
    const corpo = pezzo.split(/<\/table>/i)[0];
    const th = corpo.match(/<th\b[^>]*>([\s\S]*?)<\/th>/i);
    if (!th) continue;
    const m = testoPulito(th[1]).toLowerCase().match(/([a-z]+)\s+(\d{4})/);
    if (!m || !MESI[m[1]]) continue;
    const mese = MESI[m[1]], anno = +m[2];
    for (const td of corpo.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)) {
      const tutto = testoPulito(td[1]);
      const num = tutto.match(/^(\d{1,2})\b/);
      if (!num) continue;
      const testo = tutto.slice(num[0].length).trim();
      if (segnaposto(testo)) continue;
      giorni[chiave(anno, mese, +num[1])] = { stato: classifica(testo), testo };
    }
  }
  const agg = (html.match(/Ultimo aggiornamento:?\s*(?:<[^>]+>\s*)*([0-9/]+\s+[0-9:]+)/i) || [])[1] || '';
  return { giorni, agg };
}

function oggiRoma(delta = 0) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const v = t => +p.find(x => x.type === t).value;
  // prima delle 5 di mattina la "notte in corso" è quella iniziata ieri sera
  const base = new Date(Date.UTC(v('year'), v('month') - 1, v('day') + delta - (v('hour') < 5 ? 1 : 0)));
  return chiave(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate());
}
const nomeGiorno = k => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
};

async function notifica({ titolo, testo, priorita = 3, tag = 'construction' }) {
  const r = await fetch(`https://ntfy.sh/${TOPIC}`, {
    method: 'POST',
    body: testo,
    headers: {
      // le intestazioni HTTP accettano solo ASCII: il titolo va codificato
      'Title': `=?UTF-8?B?${Buffer.from(titolo).toString('base64')}?=`,
      'Priority': String(priorita),
      'Tags': tag,
      'Click': URL_APP
    }
  });
  if (!r.ok) throw new Error('ntfy ha risposto ' + r.status);
}

async function leggiStato() {
  let s;
  try { s = JSON.parse(await readFile(FILE_STATO, 'utf8')); } catch { return null; }
  // riclassifico i giorni già salvati con la regola attuale e tolgo le celle vuote
  for (const [k, g] of Object.entries(s.calendario || {})) {
    if (!g || typeof g.testo !== 'string' || segnaposto(g.testo)) delete s.calendario[k];
    else g.stato = classifica(g.testo);
  }
  return s;
}
async function salvaStato(s) {
  await mkdir('dati', { recursive: true });
  await writeFile(FILE_STATO, JSON.stringify(s, null, 1) + '\n');
}

const vecchio = await leggiStato();
let html;
try {
  const r = await fetch(URL_COMUNE, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ss34-avvisi)', 'Cache-Control': 'no-cache' } });
  if (!r.ok) throw new Error('risposta ' + r.status);
  html = await r.text();
} catch (e) {
  // problema di rete passeggero: riprovo al giro successivo senza toccare niente
  console.log('Sito del Comune non raggiungibile:', e.message);
  process.exit(0);
}

const { giorni, agg } = leggiCalendario(html);
const ora = new Date().toISOString();

if (!Object.keys(giorni).length) {
  // la pagina c'è ma il calendario non si trova più: avviso una volta sola
  console.log('Calendario non trovato nella pagina');
  if (vecchio && !vecchio.erroreAvvisato) {
    await notifica({ titolo: 'SS34: non trovo più il calendario', testo: 'La pagina del Comune è cambiata e non riesco a leggere il calendario. Controlla a mano sul sito del Comune.', priorita: 4, tag: 'warning' });
    await salvaStato({ ...vecchio, erroreAvvisato: true });
  }
  process.exit(0);
}

if (!vecchio) {
  await salvaStato({ calendario: giorni, agg, aggiornatoIl: ora, cambiamenti: [] });
  await notifica({ titolo: 'SS34 Cannobio: avvisi attivi', testo: 'Da adesso ti avviso qui ogni volta che il Comune cambia il calendario delle chiusure notturne.', priorita: 2, tag: 'white_check_mark' });
  console.log('Prima lettura salvata:', Object.keys(giorni).length, 'giorni');
  process.exit(0);
}

const cambi = [];
const nuovi = [];
for (const [k, g] of Object.entries(giorni)) {
  const v = vecchio.calendario[k];
  if (!v) nuovi.push(k);
  // conta lo stato, non il modo di scriverlo: "APERTA" → "✅" non è un cambiamento
  else if (v.stato !== g.stato || (g.stato === 'altro' && v.testo !== g.testo)) cambi.push({ giorno: k, prima: v.testo, dopo: g.testo, quando: ora });
}
nuovi.sort();
cambi.sort((a, b) => a.giorno.localeCompare(b.giorno));

// avviso solo per le notti da stanotte in poi: i cambi sul passato non servono
const stanotte = oggiRoma(0), domani = oggiRoma(1);
const cambiUtili = cambi.filter(c => c.giorno >= stanotte);

if (cambiUtili.length) {
  const righe = cambiUtili.map(c => {
    const quando = c.giorno === stanotte ? `STANOTTE (${nomeGiorno(c.giorno)})`
      : c.giorno === domani ? `DOMANI (${nomeGiorno(c.giorno)})` : nomeGiorno(c.giorno);
    return `${quando}: ora ${etichetta(c.dopo)} (era ${etichetta(c.prima).toLowerCase()})`;
  });
  const urgente = cambiUtili.some(c => c.giorno === stanotte || c.giorno === domani);
  const primo = cambiUtili[0];
  const titolo = primo.giorno === stanotte ? `SS34 stanotte: ${etichetta(primo.dopo)}` : 'SS34 Cannobio: calendario cambiato';
  await notifica({ titolo, testo: righe.join('\n'), priorita: urgente ? 5 : 4, tag: 'rotating_light' });
}
if (nuovi.length) {
  await notifica({
    titolo: 'SS34 Cannobio: nuovi giorni nel calendario',
    testo: nuovi.length === 1 ? `Aggiunto ${nomeGiorno(nuovi[0])}` : `Aggiunti ${nuovi.length} giorni, fino a ${nomeGiorno(nuovi[nuovi.length - 1])}`,
    priorita: 3, tag: 'calendar'
  });
}

if (cambi.length || nuovi.length || agg !== vecchio.agg || vecchio.erroreAvvisato) {
  await salvaStato({
    calendario: { ...vecchio.calendario, ...giorni },
    agg,
    aggiornatoIl: ora,
    cambiamenti: (vecchio.cambiamenti || []).concat(cambi).slice(-100)
  });
}
console.log(`Controllo fatto: ${Object.keys(giorni).length} giorni, ${cambi.length} cambiati, ${nuovi.length} nuovi, aggiornamento Comune ${agg}`);
