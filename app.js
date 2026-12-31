'use strict';
const $ = id => document.getElementById(id);
const KEY = 'mes-cartes-v1';
const COLORS = ['#1f5b43', '#174a7c', '#a92e22', '#d9791a', '#f2c230', '#6b3a78', '#c94f7c', '#23282b'];
const FORMATS = { auto: 'Automatique', EAN13: 'EAN-13', EAN8: 'EAN-8', UPCA: 'UPC-A', Code128: 'Code 128', Code39: 'Code 39', ITF: 'ITF (2 parmi 5)', Codabar: 'Codabar', QRCode: 'QR code', DataMatrix: 'Data Matrix', Aztec: 'Aztec', PDF417: 'PDF417' };
const CATEGORIES = { fidelite: 'Fidélité', membre: 'Membre', spectacle: 'Spectacle' };
const NEAR = 200; // mètres
const SQUARE = ['QRCode', 'DataMatrix', 'Aztec'];

ZXingWASM.prepareZXingModule({ overrides: { locateFile: (p, prefix) => p.endsWith('.wasm') ? new URL('vendor/' + p, document.baseURI).href : prefix + p } });

/* ---------- Données ---------- */
let cards = [];
let readFailed = false;
try { cards = (JSON.parse(localStorage.getItem(KEY)) || []).map(clean).filter(Boolean); }
catch { readFailed = true; }

function clean(c) {
  if (!c || typeof c.name !== 'string' || typeof c.code !== 'string' || !c.name.trim() || !c.code) return null;
  return {
    id: typeof c.id === 'string' && c.id ? c.id : newId(),
    name: c.name.slice(0, 60), code: c.code.slice(0, 1500),
    format: c.format !== 'auto' && Object.hasOwn(FORMATS, c.format) ? c.format : guess(c.code),
    color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : COLORS[0],
    logo: /^data:image\/(png|jpeg);base64,[a-z0-9+/=]+$/i.test(c.logo) ? c.logo : '',
    note: typeof c.note === 'string' ? c.note.slice(0, 200) : '',
    // Les cartes créées avant les catégories vont dans Fidélité.
    category: Object.hasOwn(CATEGORIES, c.category) ? c.category : 'fidelite',
    places: (Array.isArray(c.places) ? c.places : []).filter(p => p && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && typeof p.lat === 'number' && typeof p.lng === 'number').slice(0, 20).map(p => ({ lat: p.lat, lng: p.lng }))
  };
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
async function codeImage(code, format) {
  if (!fits(code, format)) throw new Error('code invalide');
  const r = await ZXingWASM.writeBarcode(code, { format, scale: 4 });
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
function fillLogo(el, name, logo) {
  el.className = 'logo'; el.setAttribute('aria-hidden', 'true');
  if (logo) { const i = new Image(); i.src = logo; i.alt = ''; el.replaceChildren(i); }
  else el.textContent = ([...name.trim()][0] || '?').toUpperCase();
}
const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
let tab = '';
for (const [v, t] of [['', 'Toutes'], ...Object.entries(CATEGORIES)]) {
  const b = document.createElement('button'); b.textContent = t; b.dataset.tab = v;
  b.onclick = () => { tab = v; render(); }; $('tabs').append(b);
  if (v) $('fCategory').add(new Option(t, v));
}
function render() {
  const q = fold($('search').value.trim());
  const near = tab || q ? [] : nearby();
  const shown = cards.filter(c => (!tab || c.category === tab) && !near.includes(c) && fold(c.name + ' ' + c.note).includes(q)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  $('list').replaceChildren(...shown.map(item));
  $('nearList').replaceChildren(...near.map(item));
  $('near').hidden = !near.length; $('near').lastElementChild.hidden = !shown.length;
  $('tabs').hidden = !cards.length;
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.dataset.tab === tab);
  $('empty').hidden = cards.length > 0;
  $('search').hidden = cards.length < 5 && !q;
  $('noResult').hidden = !cards.length || shown.length + near.length > 0;
  $('noResult').textContent = q ? 'Aucune carte ne correspond à cette recherche.' : 'Aucune carte dans cette catégorie.';
}
function item(c) {
  const li = document.createElement('li'), b = document.createElement('button'), l = document.createElement('span'), n = document.createElement('span');
  b.className = 'card'; b.style.background = c.color; b.style.color = ink(c.color);
  fillLogo(l, c.name, c.logo); n.textContent = c.name; b.append(l, n); b.onclick = () => show(c); li.append(b); return li;
}
$('search').oninput = render;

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
  $('viewCard').style.background = c.color; $('viewCard').style.color = ink(c.color);
  $('viewName').textContent = c.name; $('number').textContent = c.code; $('viewNote').textContent = c.note; $('placeMsg').textContent = '';
  fillLogo($('viewLogo'), c.name, c.logo); $('code').replaceChildren();
  if (!$('view').open) $('view').showModal();
  keepAwake();
  try { const img = await codeImage(c.code, c.format); if (current === c) $('code').replaceChildren(img); }
  catch { if (current === c) $('code').textContent = 'Le code ne peut pas être affiché. Donnez ce numéro en caisse :'; }
}
$('view').addEventListener('close', () => { if ($('view').open) return; current = null; lock?.release(); lock = null; });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if ($('scanner').open) $('scanner').close(); }
  else { if ($('view').open) keepAwake(); refreshNearby(); }
});
$('edit').onclick = () => { const c = current; $('view').close(); openForm(c); };

/* ---------- Formulaire ---------- */
let editing = null, places = [], color = COLORS[0], logo = '', previewRun = 0;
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
function setPlaces(v) {
  places = v; $('placesRow').hidden = !v.length;
  $('placesCount').textContent = v.length > 1 ? v.length + ' lieux enregistrés' : '1 lieu enregistré';
}
$('placesDel').onclick = () => setPlaces([]);
function resetDelete() { $('del').textContent = 'Supprimer la carte'; delete $('del').dataset.sure; }
function openForm(c) {
  editing = c; $('formTitle').textContent = c ? 'Modifier' : 'Nouvelle carte';
  $('fName').value = c?.name || ''; $('fCode').value = c?.code || ''; $('fFormat').value = c?.format || 'auto'; $('fNote').value = c?.note || '';
  setColor(c?.color || COLORS[cards.length % COLORS.length]); setLogo(c?.logo || '');
  $('fCategory').value = c?.category || tab || 'fidelite'; setPlaces(c?.places || []);
  $('formError').textContent = ''; $('del').hidden = !c; resetDelete();
  $('form').showModal(); $('form').scrollTop = 0; preview();
}
const chosen = () => { const code = $('fCode').value.trim(); return { code, format: $('fFormat').value === 'auto' ? guess(code) : $('fFormat').value }; };
async function preview() {
  const run = ++previewRun, { code, format } = chosen();
  if (!code) return $('preview').replaceChildren();
  try { const img = await codeImage(code, format); if (run === previewRun) { $('preview').replaceChildren(img); $('formError').textContent = ''; } }
  catch { if (run === previewRun) { $('preview').replaceChildren(); $('formError').textContent = 'Ce numéro ne correspond pas au type de code choisi.'; } }
}
$('add').onclick = () => openForm(null);
$('fCode').oninput = $('fFormat').onchange = preview;
$('fName').oninput = () => { if (!logo) setLogo(''); };
$('form').querySelector('form').onsubmit = async e => {
  e.preventDefault();
  const name = $('fName').value.trim(), { code, format } = chosen(), err = $('formError');
  const fail = (m, el) => { err.textContent = m; el?.focus(); err.scrollIntoView({ block: 'center' }); };
  if (!name) return fail('Indiquez le nom du magasin.', $('fName'));
  if (!code) return fail('Scannez le code ou saisissez son numéro.', $('fCode'));
  try { await codeImage(code, format); } catch { return fail('Ce numéro ne correspond pas au type de code choisi.', $('fFormat')); }
  if (!$('form').open) return;
  const card = { id: editing?.id || newId(), name, code, format, color, logo, note: $('fNote').value.trim(), category: $('fCategory').value, places };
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
$('openMenu').onclick = () => { $('menuMsg').textContent = ''; $('export').disabled = !cards.length; $('menu').showModal(); };
$('export').onclick = async () => {
  const file = new File([JSON.stringify({ app: 'mes-cartes', version: 1, cards }, null, 1)], `mes-cartes-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' });
  if (navigator.maxTouchPoints && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
$('import').onclick = () => $('importFile').click();
$('importFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const incoming = JSON.parse(await f.text()).cards.map(clean).filter(Boolean);
    if (!incoming.length) throw 0;
    const all = new Map(cards.map(c => [c.id, c])); incoming.forEach(c => all.set(c.id, c));
    $('menuMsg').textContent = save([...all.values()]) ? `Cartes importées : ${incoming.length}.` : "Import impossible : l'espace de stockage est plein.";
  } catch { $('menuMsg').textContent = "Ce fichier n'est pas une sauvegarde de Mes cartes."; }
};

/* ---------- Démarrage ---------- */
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
$('install').hidden = !(/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone);
render(); refreshNearby();
if (readFailed) { $('noResult').hidden = false; $('noResult').textContent = "Vos cartes enregistrées n'ont pas pu être lues. Importez votre dernière sauvegarde."; }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
