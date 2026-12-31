'use strict';
const $ = id => document.getElementById(id);
const KEY = 'mes-cartes-v1';
const COLORS = ['#1f5b43', '#174a7c', '#a92e22', '#d9791a', '#f2c230', '#6b3a78', '#c94f7c', '#23282b'];
const FORMATS = { auto: 'Automatique', EAN13: 'EAN-13', EAN8: 'EAN-8', UPCA: 'UPC-A', Code128: 'Code 128', Code39: 'Code 39', ITF: 'ITF (2 parmi 5)', Codabar: 'Codabar', QRCode: 'QR code', DataMatrix: 'Data Matrix', Aztec: 'Aztec', PDF417: 'PDF417' };
const CATEGORIES = { fidelite: 'Fidélité', membre: 'Membre', spectacle: 'Spectacle', visite: 'Visite' };
const CONTACT = { first: 40, last: 40, job: 60, company: 60, address: 150, phone: 30, email: 80 }; // longueurs maximales
const contactField = k => $('c' + k[0].toUpperCase() + k.slice(1));
const TICKET = { date: 10, time: 5, admission: 40, section: 10, row: 10, seat: 10, venue: 80 }; // longueurs maximales
const field = k => $('t' + k[0].toUpperCase() + k.slice(1));
const NEAR = 200; // mètres
const SQUARE = ['QRCode', 'DataMatrix', 'Aztec'];

ZXingWASM.prepareZXingModule({ overrides: { locateFile: (p, prefix) => p.endsWith('.wasm') ? new URL('vendor/' + p, document.baseURI).href : prefix + p } });

/* ---------- Données ---------- */
let cards = [];
let readFailed = false;
try { cards = (JSON.parse(localStorage.getItem(KEY)) || []).map(clean).filter(Boolean); }
catch {
  readFailed = true;
  // Copie de secours, pour que le prochain enregistrement n'écrase pas des cartes illisibles.
  try { if (!localStorage.getItem(KEY + '-secours')) localStorage.setItem(KEY + '-secours', localStorage.getItem(KEY)); } catch { /* espace plein */ }
}

function clean(c) {
  const visit = c?.category === 'visite', contact = visit ? cleanContact(c.contact) : null;
  if (visit) c = { ...c, name: fullName(contact), code: '' };
  if (!c || typeof c.name !== 'string' || typeof c.code !== 'string' || !c.name.trim() || (!c.code && c.category !== 'spectacle' && !visit)) return null;
  const show = c.category === 'spectacle';
  return {
    id: typeof c.id === 'string' && c.id ? c.id : newId(),
    name: c.name.slice(0, 60), code: c.code.slice(0, 1500),
    format: c.format !== 'auto' && Object.hasOwn(FORMATS, c.format) ? c.format : guess(c.code),
    color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : COLORS[0],
    logo: /^data:image\/(png|jpeg);base64,[a-z0-9+/=]+$/i.test(c.logo) ? c.logo : '',
    note: typeof c.note === 'string' ? c.note.slice(0, 200) : '',
    // Les cartes créées avant les catégories vont dans Fidélité.
    category: Object.hasOwn(CATEGORIES, c.category) ? c.category : 'fidelite',
    order: Number.isInteger(c.order) && c.order >= 0 ? c.order : null, // place choisie à la main dans la catégorie
    ticket: show ? cleanTicket(c.ticket) : null,
    contact,
    photo: (show || visit) && typeof c.photo === 'string' && c.photo.length < 400000 && /^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(c.photo) ? c.photo : '',
    places: (Array.isArray(c.places) ? c.places : []).filter(p => p && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && typeof p.lat === 'number' && typeof p.lng === 'number').slice(0, 20).map(p => ({ lat: p.lat, lng: p.lng }))
  };
}
function fullName(c) { return [c.first, c.last].filter(Boolean).join(' '); }
function cleanContact(t) {
  return Object.fromEntries(Object.entries(CONTACT).map(([k, n]) => [k, typeof t?.[k] === 'string' ? t[k].replace(/\s+/g, ' ').trim().slice(0, n) : '']));
}
// Fiche contact standard (vCard 3.0).
function vcard(c) {
  const e = s => s.replace(/[\\;,]/g, '\\$&');
  return ['BEGIN:VCARD', 'VERSION:3.0', `N:${e(c.last)};${e(c.first)};;;`, 'FN:' + e(fullName(c)),
    c.company && 'ORG:' + e(c.company), c.job && 'TITLE:' + e(c.job), c.phone && 'TEL;TYPE=CELL:' + e(c.phone),
    c.email && 'EMAIL:' + e(c.email), c.address && `ADR;TYPE=WORK:;;${e(c.address)};;;;`, 'END:VCARD', ''].filter((l, i, a) => l || i === a.length - 1).join('\r\n');
}
function cleanTicket(t) {
  const o = Object.fromEntries(Object.entries(TICKET).map(([k, n]) => [k, typeof t?.[k] === 'string' ? t[k].trim().slice(0, n) : '']));
  if (!/^\d{4}-\d\d-\d\d$/.test(o.date)) o.date = '';
  if (!/^\d\d:\d\d$/.test(o.time)) o.time = '';
  return o;
}
function newId() { return Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''); }
function save(next) {
  try { localStorage.setItem(KEY, JSON.stringify(next)); }
  catch { return false; }
  cards = next; render(); return true;
}

/* ---------- Codes ---------- */
function checksumOk(s) {
  const d = [...s].map(Number), last = d.pop();
  return (10 - d.reverse().reduce((t, n, i) => t + n * (i % 2 ? 1 : 3), 0) % 10) % 10 === last;
}
function guess(code) {
  if (/^\d+$/.test(code)) {
    const f = { 13: 'EAN13', 12: 'UPCA', 8: 'EAN8' }[code.length];
    if (f && checksumOk(code)) return f;
  }
  return /^[\x20-\x7e]{1,40}$/.test(code) ? 'Code128' : 'QRCode';
}
// La bibliothèque complète les numéros trop courts par des zéros : on les refuse avant.
function fits(code, format) {
  const len = { EAN13: 13, UPCA: 12, EAN8: 8 }[format];
  if (len) return /^\d+$/.test(code) && code.length === len && checksumOk(code);
  return format !== 'ITF' || (/^\d+$/.test(code) && code.length % 2 === 0);
}
const UTF8 = 'eci=UTF-8'; // sans cette option, les accents des contacts seraient mal lus
async function codeImage(code, format, options = '') {
  if (!fits(code, format)) throw new Error('code invalide');
  const r = await ZXingWASM.writeBarcode(code, { format, scale: 4, options });
  if (r.error || !r.svg) throw new Error(r.error || 'code invalide');
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(r.svg);
  img.alt = 'Code ' + FORMATS[format];
  img.className = SQUARE.includes(format) ? 'square' : format === 'PDF417' ? '' : 'line';
  await img.decode();
  return img;
}
async function decode(source, thorough) {
  const found = await ZXingWASM.readBarcodes(source, { tryHarder: thorough, maxNumberOfSymbols: 1 });
  const r = found.find(x => x.isValid !== false && x.text);
  if (!r) return null;
  let format = String(r.format).replace(/[^a-z0-9]/gi, ''), code = r.text;
  if (!Object.hasOwn(FORMATS, format)) format = guess(code);
  return { code, format };
}

/* ---------- Liste ---------- */
function ink(hex) {
  const [r, g, b] = [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
  return .2126 * r + .7152 * g + .0722 * b > .2 ? '#111' : '#fff';
}
function fillLogo(el, name, logo, face) {
  el.className = 'logo' + (face ? ' face' : ''); el.setAttribute('aria-hidden', 'true');
  if (logo) { const i = new Image(); i.src = logo; i.alt = ''; el.replaceChildren(i); }
  else el.textContent = ([...name.trim()][0] || '?').toUpperCase();
}
const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
let tab = '', drag = null;
for (const [v, t] of [['', 'Toutes'], ...Object.entries(CATEGORIES)]) {
  const b = document.createElement('button'); b.textContent = t; b.dataset.tab = v;
  b.onclick = () => { tab = v; render(); }; $('tabs').append(b);
  if (v && v !== 'visite') $('fCategory').add(new Option(t, v));
}
// Prochains spectacles d'abord, puis ceux sans date, puis les passés.
function byDate(a, b) {
  const n = new Date(), today = [n.getFullYear(), n.getMonth() + 1, n.getDate()].map(x => String(x).padStart(2, '0')).join('-');
  const rank = c => !c.ticket?.date ? 1 : c.ticket.date >= today ? 0 : 2, when = c => (c.ticket?.date || '') + (c.ticket?.time || '');
  return rank(a) - rank(b) || (rank(a) === 2 ? when(b).localeCompare(when(a)) : when(a).localeCompare(when(b)));
}
// L'ordre choisi à la main passe avant l'ordre automatique ; les nouvelles cartes viennent à la suite.
function compare(a, b) {
  if (a.category === b.category && a.order !== b.order) return a.order === null ? 1 : b.order === null ? -1 : a.order - b.order;
  return (a.category === 'spectacle' && b.category === 'spectacle' && byDate(a, b)) || a.name.localeCompare(b.name, 'fr');
}
function day(date) {
  const [y, m, d] = date.split('-').map(Number), x = new Date(y, m - 1, d);
  return x.toLocaleDateString('fr', { day: 'numeric', month: 'short', ...(y !== new Date().getFullYear() && { year: 'numeric' }) });
}
function render() {
  if (drag) return; // la liste est redessinée à la fin du déplacement
  const q = fold($('search').value.trim());
  // Les cartes de visite ne se mélangent jamais aux autres.
  const visit = tab === 'visite', scope = cards.filter(c => (c.category === 'visite') === visit);
  const near = tab || q ? [] : nearby();
  const shown = scope.filter(c => (!tab || c.category === tab) && !near.includes(c) && fold([c.name, c.note, ...Object.values(c.contact || {})].join(' ')).includes(q)).sort(compare);
  // Dans Toutes, une section par catégorie, dans l'ordre des onglets.
  const row = q ? item : movable;
  $('list').replaceChildren(...(tab ? shown.map(row) : Object.keys(CATEGORIES).flatMap(k => {
    const group = shown.filter(c => c.category === k);
    return group.length ? [heading(CATEGORIES[k]), ...group.map(row)] : [];
  })));
  $('nearList').replaceChildren(...near.map(item));
  const custom = scope.some(c => c.order !== null);
  $('autoOrder').hidden = !custom || !!q;
  $('moveHint').hidden = custom || !!q || !Object.keys(CATEGORIES).some(k => shown.filter(c => c.category === k).length > 1);
  $('near').hidden = !near.length;
  $('tabs').hidden = false;
  $('add').textContent = visit ? 'Ajouter une carte de visite' : 'Ajouter une carte';
  $('emptyTitle').textContent = visit ? 'Aucune carte de visite' : "Aucune carte pour l'instant";
  $('emptyText').textContent = visit ? 'Créez votre carte : son QR code permettra de vous ajouter aux contacts.' : "Scannez le code d'une carte de fidélité, ou saisissez son numéro.";
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.dataset.tab === tab);
  $('empty').hidden = scope.length > 0;
  $('search').hidden = scope.length < 5 && !q;
  $('noResult').hidden = !scope.length || shown.length + near.length > 0;
  $('noResult').textContent = q ? 'Aucune carte ne correspond à cette recherche.' : 'Aucune carte dans cette catégorie.';
}
function heading(text) {
  const li = document.createElement('li'), h = document.createElement('h2');
  li.className = 'group'; h.textContent = text; li.append(h); return li;
}
function item(c) {
  const li = document.createElement('li'), b = document.createElement('button'), l = document.createElement('span'), n = document.createElement('span');
  b.className = 'card'; b.style.background = c.color; b.style.color = ink(c.color);
  fillLogo(l, c.name, c.contact ? c.photo : c.logo, !!c.contact); n.textContent = c.name;
  const info = c.contact ? [c.contact.job, c.contact.company].filter(Boolean).join(' · ') : c.ticket && [c.ticket.date && day(c.ticket.date), c.ticket.time, c.ticket.venue].filter(Boolean).join(' · ');
  if (info) n.append(Object.assign(document.createElement('small'), { textContent: info }));
  b.append(l, n); b.onclick = () => show(c); li.append(b); return li;
}
$('search').oninput = render;

/* ---------- Déplacement par appui long ---------- */
function movable(c) {
  const li = item(c); li.dataset.id = c.id;
  let timer = null, x0 = 0, y0 = 0;
  const stop = () => { clearTimeout(timer); timer = null; };
  li.addEventListener('touchstart', e => {
    stop();
    if (drag) return;
    if (e.touches.length > 1) return;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
    timer = setTimeout(() => { timer = null; lift(li, c, y0); }, 450);
  }, { passive: true });
  li.addEventListener('touchmove', e => {
    const t = e.touches[0];
    if (drag?.li === li) { e.preventDefault(); drag.y = t.clientY; follow(); }
    else if (Math.hypot(t.clientX - x0, t.clientY - y0) > 10) stop(); // c'est un défilement
  }, { passive: false });
  li.addEventListener('touchend', e => { stop(); if (drag?.li === li) { e.preventDefault(); drop(true); } });
  li.addEventListener('touchcancel', () => { stop(); if (drag?.li === li) drop(false); });
  li.addEventListener('contextmenu', e => e.preventDefault());
  return li;
}
function lift(li, c, y) {
  if (!li.isConnected || document.querySelector('dialog[open]')) return;
  drag = { li, category: c.category, y, from: y, grab: y - li.getBoundingClientRect().top };
  li.classList.add('drag');
  const tick = () => {
    if (drag?.li !== li) return;
    // Près du haut ou du bas de l'écran, la liste défile toute seule.
    const { y, from } = drag, step = y < 130 && y < from - 10 ? -7 : y > innerHeight - 130 && y > from + 10 ? 7 : 0;
    if (step) { scrollBy(0, step); follow(); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
function follow() {
  const { li, y, grab } = drag, top = y - grab;
  li.style.transform = '';
  const h = li.offsetHeight, mid = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
  // On déplace les voisines, jamais la carte tenue : iOS perdrait le doigt.
  for (let p; (p = li.previousElementSibling)?.dataset.id && top < mid(p);) li.after(p);
  for (let n; (n = li.nextElementSibling)?.dataset.id && top + h > mid(n);) li.before(n);
  li.style.transform = `translateY(${top - li.getBoundingClientRect().top}px) scale(1.03)`;
}
function drop(keep) {
  const { category } = drag, all = cards.filter(c => c.category === category).sort(compare);
  const ids = [...$('list').querySelectorAll('[data-id]')].map(l => l.dataset.id).filter(id => all.some(c => c.id === id));
  drag = null;
  // Les cartes « À proximité » ne sont pas dans la liste : elles gardent leur place.
  const shown = new Set(ids), moved = all.map(c => shown.has(c.id) ? ids.shift() : c.id);
  const changed = moved.some((id, i) => id !== all[i].id);
  if (!keep || !changed || !save(cards.map(c => c.category === category ? { ...c, order: moved.indexOf(c.id) } : c))) render();
}
$('autoOrder').onclick = () => save(cards.map(c => (c.category === 'visite') === (tab === 'visite') ? { ...c, order: null } : c));

/* ---------- Lieux ---------- */
let here = null;
function distance(a, b) {
  const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(x)));
}
function nearby() {
  if (!here) return [];
  const d = c => Math.min(...c.places.map(p => distance(p, here)));
  return cards.filter(c => d(c) <= NEAR + Math.min(here.accuracy, 100)).sort((a, b) => d(a) - d(b));
}
const locate = maximumAge => new Promise((ok, no) => navigator.geolocation.getCurrentPosition(
  p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }), no, { enableHighAccuracy: true, timeout: 15000, maximumAge }));
// La position n'est demandée que si au moins un lieu est enregistré.
async function refreshNearby() {
  if (!cards.some(c => c.places.length)) return;
  try { const p = await locate(60000); here = p.accuracy <= 1000 ? p : null; } catch { here = null; }
  render();
}
$('savePlace').onclick = async () => {
  const id = current.id, msg = $('placeMsg'), say = t => { if (current?.id === id) msg.textContent = t; };
  $('savePlace').disabled = true; say('Recherche de votre position…');
  try {
    const p = await locate(0), card = cards.find(c => c.id === id);
    if (!card) return;
    if (p.accuracy > 150) return say("La position est trop imprécise. Réessayez près de l'entrée, et vérifiez que « Position exacte » est activée dans les réglages de l'iPhone.");
    here = p;
    if (card.places.some(q => distance(p, q) < 100)) { render(); return say('Ce lieu est déjà enregistré pour cette carte.'); }
    if (card.places.length >= 20) return say('Cette carte a déjà 20 lieux, le maximum.');
    const next = { ...card, places: [...card.places, { lat: p.lat, lng: p.lng }] };
    if (!save(cards.map(c => c.id === id ? next : c))) return say("Le lieu n'a pas pu être enregistré : l'espace de stockage est plein.");
    if (current?.id === id) current = next;
    say("Lieu enregistré. La carte s'affichera en premier quand vous ouvrirez l'app ici.");
  } catch (e) {
    say(e.code === 1 ? "L'accès à votre position est refusé. Autorisez-le dans les réglages de l'iPhone." : "Votre position n'a pas pu être trouvée. Réessayez dans un instant.");
  } finally { $('savePlace').disabled = false; }
};

/* ---------- Affichage d'une carte ---------- */
let current = null, lock = null;
async function keepAwake() { try { lock = await navigator.wakeLock.request('screen'); if (!$('view').open) lock.release(); } catch { /* non disponible */ } }
async function show(c) {
  current = c;
  const v = $('viewCard'), t = c.ticket, p = c.contact, bg = t && c.photo;
  v.className = (t ? 'ticket' : p ? 'visit' : '') + (bg ? ' photo' : '');
  v.style.background = bg ? `linear-gradient(#0009,#0003 30%,#0003 55%,#000b),url("${c.photo}")` : c.color;
  v.style.color = bg ? '#fff' : ink(c.color);
  $('viewDate').textContent = t ? [t.date && day(t.date), t.time].filter(Boolean).join('\n') : '';
  $('viewVenue').textContent = t?.venue || '';
  $('seats').replaceChildren(...(t ? [['Admission', t.admission], ['Section', t.section], ['Rangée', t.row], ['Siège', t.seat]] : []).filter(x => x[1]).map(([k, val]) => {
    const d = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
    if (k === 'Admission') d.className = 'wide';
    dt.textContent = k; dd.textContent = val; d.append(dt, dd); return d;
  }));
  $('viewJob').textContent = p ? [p.job, p.company].filter(Boolean).join('\n') : '';
  $('viewContact').replaceChildren(...(p ? [[p.phone, 'tel:' + p.phone.replace(/[^\d+*#]/g, '')], [p.email, 'mailto:' + encodeURIComponent(p.email).replace('%40', '@')], [p.address]] : []).filter(x => x[0]).map(([text, href]) => {
    const el = document.createElement(href ? 'a' : 'p'); el.textContent = text; if (href) el.href = href; return el;
  }));
  $('savePlace').hidden = !!p; $('number').hidden = !!p;
  $('viewHint').textContent = p ? "Faites scanner ce code avec l'appareil photo d'un téléphone pour ajouter le contact." : "Si le code est difficile à lire en caisse, augmentez la luminosité de l'écran.";
  $('codeBox').hidden = !c.code && !p;
  $('viewName').textContent = c.name; $('number').textContent = c.code; $('viewNote').textContent = c.note; $('placeMsg').textContent = '';
  fillLogo($('viewLogo'), c.name, p ? c.photo : c.logo, !!p); $('code').replaceChildren();
  if (!$('view').open) $('view').showModal();
  keepAwake();
  if (!c.code && !p) return;
  try { const img = await (p ? codeImage(vcard(p), 'QRCode', UTF8) : codeImage(c.code, c.format)); if (current === c) $('code').replaceChildren(img); }
  catch { if (current === c) $('code').textContent = p ? 'Le QR code ne peut pas être affiché.' : 'Le code ne peut pas être affiché. Donnez ce numéro en caisse :'; }
}
$('view').addEventListener('close', () => { if ($('view').open) return; current = null; lock?.release(); lock = null; });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if ($('scanner').open) $('scanner').close(); }
  else { if ($('view').open) keepAwake(); refreshNearby(); }
});
$('edit').onclick = () => { const c = current; $('view').close(); openForm(c); };

/* ---------- Formulaire ---------- */
let editing = null, visitForm = false, places = [], photo = '', color = COLORS[0], logo = '', previewRun = 0;
for (const [v, t] of Object.entries(FORMATS)) $('fFormat').add(new Option(t, v));
const custom = Object.assign(document.createElement('input'), { type: 'color' });
custom.setAttribute('aria-label', 'Autre couleur');
custom.oninput = () => setColor(custom.value);
$('colors').append(...COLORS.map((c, i) => {
  const b = document.createElement('button'); b.type = 'button'; b.style.background = c; b.dataset.color = c;
  b.setAttribute('aria-label', 'Couleur ' + (i + 1)); b.onclick = () => setColor(c); return b;
}), custom);
function setColor(c) {
  color = c; custom.value = c;
  document.querySelectorAll('#colors button').forEach(b => b.setAttribute('aria-pressed', b.dataset.color === c));
  custom.setAttribute('aria-pressed', !COLORS.includes(c));
}
function setLogo(v) { logo = v; fillLogo($('logoPreview'), $('fName').value, v); $('logoDel').hidden = !v; }
function setPhoto(v) {
  photo = v;
  for (const id of ['photoPreview', 'facePreview']) $(id).style.backgroundImage = v ? `url("${v}")` : '';
  $('bgDel').hidden = $('faceDel').hidden = !v;
}
function showTicket() {
  const on = $('fCategory').value === 'spectacle';
  $('ticket').hidden = !on; $('nameLabel').textContent = on ? "Nom de l'évènement" : 'Nom du magasin';
}
$('fCategory').onchange = showTicket;
$('bg').onclick = $('face').onclick = () => $('bgFile').click();
$('bgDel').onclick = $('faceDel').onclick = () => setPhoto('');
$('bgFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    // Réduite à 120 Ko environ, pour garder de la place aux autres cartes.
    let v;
    if (visitForm) return setPhoto(square(await toCanvas(f, 1000)).toDataURL('image/jpeg', .8));
    for (const size of [1000, 700, 450]) {
      const c = await toCanvas(f, size);
      for (const q of [.8, .7, .6, .5]) { v = c.toDataURL('image/jpeg', q); if (v.length <= 160000) return setPhoto(v); }
    }
    setPhoto(v);
  } catch { $('formError').textContent = "Cette photo n'a pas pu être ouverte."; }
};
function setPlaces(v) {
  places = v; $('placesRow').hidden = !v.length;
  $('placesCount').textContent = v.length > 1 ? v.length + ' lieux enregistrés' : '1 lieu enregistré';
}
$('placesDel').onclick = () => setPlaces([]);
function resetDelete() { $('del').textContent = 'Supprimer la carte'; delete $('del').dataset.sure; }
function openForm(c) {
  editing = c; visitForm = c ? c.category === 'visite' : tab === 'visite';
  $('formTitle').textContent = c ? 'Modifier' : visitForm ? 'Nouvelle carte de visite' : 'Nouvelle carte';
  $('form').querySelector('form').classList.toggle('visit', visitForm);
  for (const k in CONTACT) contactField(k).value = c?.contact?.[k] || '';
  $('fName').value = c?.name || ''; $('fCode').value = c?.code || ''; $('fFormat').value = c?.format || 'auto'; $('fNote').value = c?.note || '';
  setColor(c?.color || COLORS[cards.length % COLORS.length]); setLogo(c?.logo || '');
  $('fCategory').value = visitForm ? 'fidelite' : c?.category || tab || 'fidelite'; setPlaces(c?.places || []);
  for (const k in TICKET) field(k).value = c?.ticket?.[k] || '';
  setPhoto(c?.photo || ''); showTicket();
  $('formError').textContent = ''; $('del').hidden = !c; resetDelete();
  $('form').showModal(); $('form').scrollTop = 0; preview();
}
const chosen = () => { const code = $('fCode').value.trim(); return { code, format: $('fFormat').value === 'auto' ? guess(code) : $('fFormat').value }; };
const BAD_CODE = 'Ce numéro ne correspond pas au type de code choisi.';
const typedContact = () => cleanContact(Object.fromEntries(Object.keys(CONTACT).map(k => [k, contactField(k).value])));
async function preview() {
  const run = ++previewRun, p = visitForm && typedContact();
  const { code, format } = p ? { code: fullName(p) && vcard(p), format: 'QRCode' } : chosen();
  if (!code) return $('preview').replaceChildren();
  try { const img = await codeImage(code, format, p ? UTF8 : ''); if (run === previewRun) { $('preview').replaceChildren(img); if ($('formError').textContent === BAD_CODE) $('formError').textContent = ''; } }
  catch { if (run === previewRun) { $('preview').replaceChildren(); $('formError').textContent = p ? 'Le QR code ne peut pas être créé.' : BAD_CODE; } }
}
$('add').onclick = () => openForm(null);
$('fCode').oninput = $('fFormat').onchange = preview;
for (const k in CONTACT) contactField(k).oninput = preview;
$('fName').oninput = () => { if (!logo) setLogo(''); };
$('form').querySelector('form').onsubmit = async e => {
  e.preventDefault();
  const name = $('fName').value.trim(), { code, format } = chosen(), err = $('formError');
  const fail = (m, el) => { err.textContent = m; el?.focus(); err.scrollIntoView({ block: 'center' }); };
  if (visitForm) {
    const contact = typedContact(), id = editing?.id || newId();
    if (!fullName(contact)) return fail('Indiquez au moins un prénom ou un nom.', $('cFirst'));
    if (contact.email && !/^\S+@\S+\.\S+$/.test(contact.email)) return fail("L'adresse mail semble incomplète.", $('cEmail'));
    const card = clean({ id, category: 'visite', contact, color, photo, order: editing ? editing.order : null });
    if (!save([...cards.filter(c => c.id !== id), card])) return fail("La carte n'a pas pu être enregistrée : l'espace de stockage est plein ou bloqué.");
    navigator.storage?.persist?.().catch(() => {});
    $('form').close(); return show(card);
  }
  const category = $('fCategory').value, isTicket = category === 'spectacle';
  if (!name) return fail(isTicket ? "Indiquez le nom de l'évènement." : 'Indiquez le nom du magasin.', $('fName'));
  if (!code && !isTicket) return fail('Scannez le code ou saisissez son numéro.', $('fCode'));
  try { if (code) await codeImage(code, format); } catch { return fail(BAD_CODE, $('fFormat')); }
  if (!$('form').open) return;
  const card = { id: editing?.id || newId(), name, code, format, color, logo, note: $('fNote').value.trim(), category, places,
    order: editing?.category === category ? editing.order : null,
    ticket: isTicket ? cleanTicket(Object.fromEntries(Object.keys(TICKET).map(k => [k, field(k).value]))) : null, photo: isTicket ? photo : '' };
  if (!save([...cards.filter(c => c.id !== card.id), card])) return fail("La carte n'a pas pu être enregistrée : l'espace de stockage est plein ou bloqué.");
  navigator.storage?.persist?.().catch(() => {});
  $('form').close(); show(card);
};
$('del').onclick = () => {
  if (!$('del').dataset.sure) { $('del').dataset.sure = '1'; $('del').textContent = 'Toucher encore pour supprimer définitivement'; return; }
  if (save(cards.filter(c => c.id !== editing.id))) $('form').close();
};
$('logo').onclick = () => $('logoFile').click();
$('logoDel').onclick = () => setLogo('');
$('logoFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const c = await toCanvas(f, 200); setLogo(c.toDataURL('image/png'));
  } catch { $('formError').textContent = "Cette image n'a pas pu être ouverte."; }
};
// Portrait carré, un peu décalé vers le haut pour garder le visage.
function square(src) {
  const n = Math.min(src.width, src.height), c = document.createElement('canvas'); c.width = c.height = Math.min(n, 360);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.width);
  x.drawImage(src, (src.width - n) / 2, (src.height - n) * .25, n, n, 0, 0, c.width, c.width); return c;
}
async function toCanvas(file, max) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url; await img.decode();
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c;
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- Scan ---------- */
let stream = null, scanRun = 0;
function useCode(r) { $('fCode').value = r.code; $('fFormat').value = r.format; preview(); if (!$('fName').value) $('fName').focus(); }
$('photo').onclick = () => $('photoFile').click();
$('photoFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const c = await toCanvas(f, 2000), r = await decode(c.getContext('2d').getImageData(0, 0, c.width, c.height), true);
    if (r) useCode(r); else $('formError').textContent = 'Aucun code trouvé sur cette photo. Essayez de plus près, bien à plat.';
  } catch { $('formError').textContent = "Cette photo n'a pas pu être lue."; }
};
$('scan').onclick = async () => {
  const run = ++scanRun, v = $('video'), msg = $('scanMsg');
  msg.textContent = "Ouverture de l'appareil photo…"; $('scanner').showModal();
  try {
    if (!navigator.mediaDevices) throw Object.assign(new Error(), { name: 'Insecure' });
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (run !== scanRun) return s.getTracks().forEach(t => t.stop());
    stream = s; v.srcObject = s; await v.play();
    msg.textContent = 'Placez le code dans le cadre.';
    const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    let last = '';
    while (run === scanRun) {
      if (v.videoWidth) {
        const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
        c.width = v.videoWidth * k; c.height = v.videoHeight * k; x.drawImage(v, 0, 0, c.width, c.height);
        const r = await decode(x.getImageData(0, 0, c.width, c.height), true);
        if (run !== scanRun) return;
        // Deux lectures identiques de suite, pour écarter les erreurs.
        if (r && last === r.format + r.code) { $('scanner').close(); return useCode(r); }
        last = r ? r.format + r.code : '';
      }
      await new Promise(ok => setTimeout(ok, 120));
    }
  } catch (e) {
    if (run !== scanRun) return;
    msg.textContent = e.name === 'NotAllowedError' ? "L'accès à l'appareil photo est refusé. Autorisez-le dans les réglages, ou saisissez le numéro."
      : e.name === 'Insecure' ? "L'appareil photo demande une adresse sécurisée (https). Utilisez une photo ou saisissez le numéro."
      : "L'appareil photo n'est pas disponible. Utilisez une photo ou saisissez le numéro.";
  }
};
$('scanner').addEventListener('close', () => { scanRun++; stream?.getTracks().forEach(t => t.stop()); stream = null; $('video').srcObject = null; });

/* ---------- Sauvegarde ---------- */
const EXPORTED = KEY + '-export'; // date et empreinte des cartes au dernier export
// Empreinte du contenu des cartes. L'ordre d'affichage ne compte pas.
function fingerprint() {
  const text = JSON.stringify(cards.map(clean).filter(Boolean).map(c => ({ ...c, order: null })).sort((a, b) => a.id < b.id ? -1 : 1));
  let a = 5381, b = 52711;
  for (let i = 0; i < text.length; i++) { const n = text.charCodeAt(i); a = Math.imul(a, 33) ^ n; b = Math.imul(b, 31) + n | 0; }
  return `${text.length}.${a >>> 0}.${b >>> 0}`;
}
function exportStatus() {
  let last = null;
  try { last = JSON.parse(localStorage.getItem(EXPORTED)); } catch { /* illisible : comme si aucun export n'était noté */ }
  const known = Number.isFinite(last?.at);
  $('lastExport').textContent = known ? 'Dernier export : ' + new Date(last.at).toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : "Aucun export noté pour l'instant.";
  $('exportDue').hidden = !known || last.sum === fingerprint();
}
$('openMenu').onclick = () => { $('menuMsg').textContent = ''; $('export').disabled = !cards.length; exportStatus(); $('menu').showModal(); };
$('export').onclick = async () => {
  const now = new Date(), sum = fingerprint(), day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  const file = new File([JSON.stringify({ app: 'mes-cartes', version: 1, cards }, null, 1)], `mes-cartes-${day}.json`, { type: 'application/json' });
  const done = text => {
    try { localStorage.setItem(EXPORTED, JSON.stringify({ at: now.getTime(), sum })); } catch { /* espace plein : la date ne sera pas notée */ }
    exportStatus(); $('menuMsg').textContent = text;
  };
  $('menuMsg').textContent = '';
  if (navigator.maxTouchPoints && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return done("Export terminé. Vérifiez que le fichier est bien à l'endroit choisi."); }
    catch (e) { if (e.name === 'AbortError') { $('menuMsg').textContent = "Export annulé : aucun fichier n'a été enregistré."; return; } }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  done('Fichier envoyé dans les téléchargements. Vérifiez qu\'il y est bien.');
};
$('import').onclick = () => $('importFile').click();
$('importFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const incoming = JSON.parse(await f.text()).cards.map(clean).filter(Boolean);
    if (!incoming.length) throw 0;
    const all = new Map(cards.map(c => [c.id, c])); incoming.forEach(c => all.set(c.id, c));
    const ok = save([...all.values()]); $('export').disabled = !cards.length; exportStatus();
    $('menuMsg').textContent = ok ? `Cartes importées : ${incoming.length}.` : "Import impossible : l'espace de stockage est plein.";
  } catch { $('menuMsg').textContent = "Ce fichier n'est pas une sauvegarde de Mes cartes."; }
};

/* ---------- Démarrage ---------- */
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
$('install').hidden = !(/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone);
render(); refreshNearby();
if (readFailed) { $('noResult').hidden = false; $('noResult').textContent = "Vos cartes enregistrées n'ont pas pu être lues. Importez votre dernière sauvegarde."; }
// iOS garde l'app ouverte en arrière-plan : on cherche une mise à jour à chaque retour, et on propose de l'afficher.
if ('serviceWorker' in navigator) {
  const sw = navigator.serviceWorker, had = !!sw.controller;
  sw.register('sw.js').then(r => document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => {}); })).catch(() => {});
  sw.addEventListener('controllerchange', () => { $('update').hidden = !had; });
  $('update').onclick = () => location.reload();
}
