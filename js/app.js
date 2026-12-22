import { simulated } from './clock.js';
import { MASCOTS, mascotImg, avatarHTML as avatarOf, shrinkPhoto } from './avatars.js'; // en premier : l'heure simulée de l'admin
import { CONFIG } from './config.js';
import { UI } from './i18n.js';
import { SHIFTS, AREAS, TV_CHANNELS, MANUAL_VERSION, PRIORITY_ORDER, TECHNIQUES, WEEKLY_Q1, WEEKLY_Q2, WALL_TECHNIQUE, FLOOR, GUIDE, guideKey, WEEKDAYS, ZONES } from './manual.js';
import { METHOD } from './method.js';
import { UPDATES } from './updates.js';
import { holidayOf, holidayBetween } from './holidays.js';
import { buildPlan, detectShift, dayInfo, fmt, fmtDuration, toMin } from './planner.js';
import { SKIP_REASONS, decodeReport, REVIEW, reportLabels } from './report.js';
import { putPhoto, getPhoto, deletePhoto, clearPhotos, shrink } from './photos.js';
import { CATEGORIES, ALL_CATEGORIES as FLAG_CATEGORIES, MAX_PROBLEM_PHOTOS } from './problem-shape.js';
import { mountGlass, playFinish, fxSound, clickTap, setVolume } from './fx.js';
import { hapticTrigger } from '../vendor/ios-haptics/index.js';
import autoAnimate from '../vendor/auto-animate/index.js';
import { session, accounts, isBoss, isAdmin, isVisitor, ns, startVisitor, initAuth, publicCodes, signIn, signOut, listTeam, listRoster, teamAction, alertRecipients, setAlerts, request, authEvents, updateMe, isRealAdmin, viewAs, setViewAs, FICTIVE } from './auth.js';
import { FICTIVE_PEOPLE, enterFictive, exitFictive, fictiveProgress } from './fictive.js';
import { createProblem, listProblems, getProblem, setProblemStatus, photoSrc, undoProblem, listMyProblems } from './problems.js';
import { illustration, zoneMap, tvDiagram } from './illustrations.js';
import { mountPool } from './pool.js';
import { mountCtaBunny } from './cta-bunny.js';
import { puzzleHTML } from './puzzle.js';
import { spring, boing, flip, bubbles, mountCaustics, flipbookPunch, paperPlane, mountPrint } from './motion.js';
import { publishShift, flushQueue, loadWeek, loadRecent, keepReport, deleteShift } from './board.js';
import { key as shiftKey } from './board-shape.js';
import { introDue, playIntro } from './intro.js';

const KEY = 'gym-shift-v2';
const PREFS = 'gym-shift-prefs';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
const reducedMotion = () => Boolean(prefs?.calm) || matchMedia('(prefers-reduced-motion: reduce)').matches; // le mode calme aussi

// ---------- Persistance (un rechargement de Safari ne perd rien) ----------
function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(ns(key))) ?? fallback; } catch { return fallback; }
}
function write(key, value) {
  try { value == null ? localStorage.removeItem(ns(key)) : localStorage.setItem(ns(key), JSON.stringify(value)); } catch { /* mode privé */ }
}

// prefs : langue, dernier nom, dernier superviseur, langue de rapport par superviseur.
const prefs = { lang: CONFIG.defaultLang, name: '', supervisor: '', supervisorLang: {}, lastTimes: {}, swipeSeen: false, ...read(PREFS, {}) };
const savePrefs = () => write(PREFS, prefs);
let state = read(KEY, null);
const save = () => {
  if (state) state.updatedAt = new Date().toISOString();
  write(KEY, state);
  if (state) queueDraft();
};
let plan = null;
// Le plan du quart en cours, avec le pointage en premier : coché tout seul en commençant (jamais à zéro).
function shiftPlan(st) {
  const p = planOf({ ...st, lang: lang(), who: myEmail() });
  const S = p.items[0]?.start ?? 0;
  p.forKey = `${st.date}|${st.start}|${st.end}`;
  p.items.unshift({ id: 'pointage', kind: 'task', auto: true, minutes: 0, start: S, end: S, area: 'gym', reminders: [], steps: [], tips: [], title: t('punchTitle'), summary: t('punchSub') });
  return p;
}
const ensurePlan = () => { if (state && !plan) plan = shiftPlan(state); };

const lang = () => (prefs.lang === 'en' ? 'en' : 'fr');
// Un superviseur ne fait pas le ménage : il lit le rapport de son équipe,
// sauf s'il coche « Travailler comme employé·e » (ou l'admin qui fait un quart au nom de quelqu'un).
function bossWatching() { return isBoss() && !prefs.workAsEmp && !(isRealAdmin() && !viewAs() && prefs.actAs?.trim()); }
const t = (key, ...args) => {
  const d = UI[lang()];
  // Un patron qui regarde un quart lit les tâches de son équipe, pas les siennes.
  const v = bossWatching() && d[key + 'Boss'] !== undefined ? d[key + 'Boss'] : d[key];
  return typeof v === 'function' ? v(...args) : v;
};
const f = (min) => fmt(min, lang());
const locale = () => (lang() === 'en' ? 'en-CA' : 'fr-CA');
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : '');

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// « 21 oct. » (pas « 21/10 » : à côté de « 11/11 tâches », ça ressemblait à un score — propriétaire).
const dayMonth = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(prefs?.lang === 'en' ? 'en-CA' : 'fr-CA', { day: 'numeric', month: 'short' });
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const dateOf = (iso) => new Date(`${iso}T12:00:00`);

// ---------- Écrans ----------
// Changement d'écran : glissement doux (View Transitions quand Safari les
// offre), vers la droite pour avancer, vers la gauche pour revenir.
let current = null;
const RANK = { poster: 6, auth: 0, setup: 0, checklist: 1, finish: 2, sent: 3, apercu: 4, history: 5, boss: 5, problem: 6, review: 7 };
// ---------- Retour : iPhone (glisser), Android, flèche de Safari ----------
// Chaque changement d'écran entre dans l'historique du navigateur : « retour » ramène à
// l'écran d'avant au lieu de quitter le site. Une feuille ouverte se ferme d'abord.
let navRestoring = false;
let navPopAt = 0;
const NAV_HASH = { history: '#historique', apercu: '#apercu', boss: '#patron', poster: '#affiche', prefs: '#preferences' };
function navRecord(id) {
  if (navRestoring) return;
  const url = location.pathname + (NAV_HASH[id] ?? (['review', 'problem'].includes(id) ? location.hash : ''));
  // d : combien de pages de l'app il y a derrière (pour le bouton « Retour », propriétaire 25 oct.).
  const d = history.state?.d || 0;
  try {
    // Entrée toute neuve : au chargement, d = 0; un lien « #… » ouvert dans l'app (ex. l'onglet
    // Signalements) laisse une page derrière, donc le « Retour » y ramène.
    if (!history.state?.scr) history.replaceState({ scr: id, d: navSeen ? (navSeen.d || 0) + 1 : 0 }, '', url);
    else if (history.state.scr !== id) history.pushState({ scr: id, d: d + 1 }, '', url);
    else if (location.pathname + location.hash !== url) history.replaceState({ scr: id, d }, '', url);
  } catch { /* ignore */ }
  navSeen = history.state;
}
let navSeen = null; // le dernier état d'historique connu de l'app (null avant le premier écran)
window.addEventListener('popstate', (e) => {
  // Un lien « #… » (ex. Rapports) déclenche aussi popstate, sans état : ce n'est pas un retour.
  // On laisse hashchange ouvrir l'écran, qui s'inscrit normalement dans l'historique.
  if (e.state == null && $('#sheet').hidden) return;
  navPopAt = Date.now();
  // Une feuille ouverte : « retour » la ferme, et on reste sur l'écran.
  if (!$('#sheet').hidden && $('#sheet').classList.contains('open')) {
    navRestoring = true;
    try { closeSheet(); } finally { navRestoring = false; }
    if (e.state?.scr === current) return;
    try { history.pushState({ scr: current }, '', location.pathname + (NAV_HASH[current] ?? '')); } catch { /* ignore */ }
    return;
  }
  navSeen = e.state;
  const scr = e.state?.scr;
  // Le même écran deux fois de suite (laissé par une feuille fermée) : on saute ce pas en silence.
  if (scr && scr === current && !e.state?.sheet) { history.back(); return; }
  navPopAt = Date.now();
  navRestoring = true;
  try {
    if (scr === 'auth' && session.user) goFront();
    else if (scr === 'review' && lastReview) openReview(...lastReview);
    else if (scr === 'checklist' && state) openChecklist();
    else route();
  } finally { navRestoring = false; }
});

let navOverride = ''; // une transition spéciale pour le prochain changement d'écran (ex. « rush » après l'envoi)
// Au démarrage, l'app passe par un écran vide avant le plancher : pas de fondu entre les deux
// (il montrait un rectangle bleu, le rail de côté figé). Les fondus commencent au premier geste.
let userActed = false;
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { userActed = true; }, { once: true, capture: true });
function show(id) {
  paintAdminTools();
  const prev = current;
  current = id;
  navRecord(id);
  if (id !== 'checklist' && $('#momentAllDone')?.classList.contains('on')) hideAllDone(); // jamais par-dessus un autre écran
  ensurePlan();
  paintShiftPill();
  const target = document.getElementById(id);
  if (id === 'auth') pool().start(); else poolCtl?.stop();
  if (id !== 'auth') ctaCtl?.stop();
  const introNow = id === 'auth' && !location.hash && introDue() && !reducedMotion();
  if (id === 'auth' && prev !== 'auth' && !introNow && !session.user) ctaBunny().start(900); // le lapin frotte la tache sur « Commencer »
  // L'intro : la vidéo du lapin au gym, la première fois qu'on arrive sur la page d'accueil (pas par un lien).
  if (introNow) {
    const auth = $('#auth');
    document.documentElement.classList.remove('intro'); // l'entrée lente du plancher cède la place à la vidéo (elle revient aux visites suivantes)
    auth.classList.add('pre'); // le titre et les boutons attendent la fin de la vidéo
    playIntro().then(() => arriveFront(auth));
  }
  document.documentElement.classList.toggle('on-floor', id === 'auth'); // la page du plancher ne défile pas
  if (id !== 'auth') document.documentElement.classList.remove('boot-floor', 'intro'); // l'entrée lente : seulement la première fois
  if (id === 'auth') requestAnimationFrame(() => { window.scrollTo(0, 0); fitGymName(); });
  placeQuickBar(id);
  paintTabBar();
  if (id === 'hub') { const hb = $('#hubBack'); hb.hidden = !canGoBack(); hb.querySelector('span').textContent = t('goBack'); }
  if (!target.hidden) return;
  const swap = () => {
    for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
    window.scrollTo(0, 0);
    target.classList.remove('enter');
    void target.offsetWidth; // relance l'entrée
    target.classList.add('enter');
    clearTimeout(target.enterTimer);
    target.enterTimer = setTimeout(() => target.classList.remove('enter'), 800); // pas de reprise à chaque mise à jour
  };
  if (prev && userActed && document.startViewTransition && !reducedMotion() && !document.hidden) {
    // Propriétaire : glisser quand on va plus loin, fondu entre les onglets de la barre du bas.
    const tabs = tabOf(prev) && tabOf(id) && tabOf(prev) !== tabOf(id) && TAB_ROOTS.has(id) && TAB_ROOTS.has(prev);
    document.documentElement.dataset.nav = navOverride || (tabs ? 'tab' : (RANK[id] ?? 0) < (RANK[prev] ?? 0) ? 'back' : 'fwd');
    navOverride = '';
    document.startViewTransition(swap);
  } else swap();
}
if (document.startViewTransition) document.documentElement.classList.add('vt');

// « Mes tâches » : pendant un quart, un toucher ramène à la liste, de n'importe où.
const PILL_HIDDEN = new Set(['checklist', 'finish', 'sent', 'auth', 'hub']); // le tableau de bord a sa grande carte
function paintShiftPill() {
  const pill = $('#shiftPill');
  const on = Boolean(state && plan && !PILL_HIDDEN.has(current) && !tabBarOn() && !(current === 'history' && !bossWatching())); // la barre du bas a « Mon quart »
  pill.hidden = !on;
  document.documentElement.classList.toggle('has-pill', on);
  if (!on) return;
  const tasks = plan.items.filter((it) => it.kind === 'task');
  const done = tasks.filter((x) => state.tasks[x.id]?.done).length;
  pill.style.setProperty('--p', tasks.length ? done / tasks.length : 0);
  pill.querySelector('b').textContent = `${done}/${tasks.length}`;
}
$('#shiftPill').addEventListener('click', () => {
  if (!$('#sheet').hidden) closeSheet();
  window.history.replaceState(history.state, '', location.pathname);
  openChecklist();
});

// Message bref en bas de l'écran; avec onUndo, un bouton « Annuler » reste
// quelques secondes de plus (un toucher de trop se répare tout de suite).
function toast(msg, tone = 'ok', onUndo = null) {
  const el = $('#toast');
  if (tone !== 'muted') sfx('notify'); // chaque message a son petit son (pas de doublon s'il suit un autre son)
  el.innerHTML = `<span>${esc(msg)}</span>${onUndo ? `<button type="button">${esc(t('undo'))}</button>` : ''}`;
  el.dataset.tone = tone;
  el.classList.toggle('has-undo', Boolean(onUndo));
  el.hidden = false;
  el.classList.remove('in');
  void el.offsetWidth;
  el.classList.add('in');
  if (onUndo) el.querySelector('button').onclick = () => { el.hidden = true; onUndo(); };
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, toastMs(msg, onUndo));
}
// Assez longtemps pour lire (personnel plus âgé) : selon la longueur du message, de 1,9 à 6 secondes.
function toastMs(msg, undo = false) { return Math.max(undo ? 4500 : 1900, Math.min(6000, 900 + String(msg).length * 55)); }
// Un message qui n'est pas urgent attend qu'un « Annuler » à l'écran soit parti (3 essais au plus).
function toastWhenFree(fn, tries = 3) {
  const el = $('#toast');
  if (tries > 0 && el && !el.hidden && el.classList.contains('has-undo')) setTimeout(() => toastWhenFree(fn, tries - 1), 1500);
  else fn();
}

// Petite fête quand tout est coché (rien si « réduire les animations »).
// La foule qui crie « yay » : 3 fois par semaine au plus (propriétaire), pour qu'elle reste spéciale.
function cheerAllowed() {
  const wkKey = mondayOf(todayISO());
  const c = prefs.cheers?.week === wkKey ? prefs.cheers : { week: wkKey, n: 0 };
  if (c.n >= 3) return false;
  prefs.cheers = { week: wkKey, n: c.n + 1 }; savePrefs();
  return true;
}
function celebrate() {
  if (reducedMotion()) return;
  const box = $('#burst');
  const colors = ['var(--aqua)', 'var(--coral)', 'var(--sun)', 'var(--brand)'];
  box.innerHTML = Array.from({ length: 18 }, (_, i) => {
    const a = (i / 18) * Math.PI * 2;
    const r = 70 + (i % 3) * 26;
    return `<i style="--x:${Math.cos(a) * r}px;--y:${Math.sin(a) * r}px;--c:${colors[i % 4]};--d:${(i % 5) * 30}ms"></i>`;
  }).join('');
  box.classList.remove('go');
  void box.offsetWidth;
  box.classList.add('go');
  setTimeout(() => { box.innerHTML = ''; box.classList.remove('go'); }, 1300);
}

// Les chiffres comptent jusqu'à leur valeur (rien si « réduire les animations »).
function countUp(scope) {
  if (reducedMotion()) return;
  for (const el of scope.querySelectorAll('[data-count]')) {
    const m = el.textContent.match(/^(\d+)(.*)$/);
    if (!m || !+m[1]) continue;
    const end = +m[1];
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 700);
      el.textContent = `${Math.round(end * (1 - (1 - p) ** 3))}${m[2]}`;
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

// ---------- Identité et textes fixes ----------
// Icônes dessinées (pas d'emoji dans l'interface).
const ICON = {
  flag: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
  clock: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/></svg>',
  info: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  bulb: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/></svg>',
  clip: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4L15 7"/></svg>',
  mail: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5l8.5 6.5 8.5-6.5"/></svg>',
};
const logoImgs = (light, dark, cls, alt = '') =>
  `<img class="${cls} only-light" src="${esc(light)}" alt="${esc(alt)}"><img class="${cls} only-dark" src="${esc(dark)}" alt="" aria-hidden="true">`;

function renderBrand() {
  const floor = `<span class="brand-floor">${esc(t('floor'))}</span>`;
  for (const el of document.querySelectorAll('[data-mark]')) {
    el.innerHTML = CONFIG.logo ? logoImgs(CONFIG.logo.mark, CONFIG.logo.markDark, 'mark-img') : '';
    el.hidden = !CONFIG.logo;
  }
  const html = CONFIG.logo ? `${logoImgs(CONFIG.logo.full, CONFIG.logo.fullDark, 'brand-logo', CONFIG.gymName)}${floor}`
    : CONFIG.gymName ? `<span class="wordmark">${esc(CONFIG.gymName)}</span>${floor}`
      : `<span class="wordmark">${esc(t('floor'))}</span>`;
  for (const el of document.querySelectorAll('#brand, [data-brand]')) el.innerHTML = html;
}

// Le nom du gym ne doit jamais être coupé (propriétaire : le « e » manquait sur un grand écran
// d'ordinateur). On mesure le vrai texte, dans la vraie police, et on rapetisse s'il dépasse.
function fitGymName() {
  const gym = $('#poolGym'), word = gym?.querySelector('[aria-hidden]');
  if (!word || gym.hidden) return;
  word.style.fontSize = '';
  // Les deux en pixels d'écran (le zoom des grands écrans change les autres mesures).
  const room = gym.getBoundingClientRect().width, need = word.getBoundingClientRect().width;
  if (!room || !need) return; // écran caché : on refera la mesure quand il paraît
  // Quelques passes : la largeur ne suit pas tout à fait la taille (espaces entre les lettres, police variable).
  let k = 1, w = need;
  for (let n = 0; n < 4 && w > room * 0.96; n++) {
    k *= (room * 0.95) / w;
    word.style.fontSize = `${k.toFixed(4)}em`;
    w = word.getBoundingClientRect().width;
  }
}
if ($('#poolGym')) {
  new ResizeObserver(() => fitGymName()).observe($('#poolGym'));
  document.fonts?.ready.then(fitGymName);
  document.fonts?.addEventListener?.('loadingdone', () => fitGymName()); // la vraie police arrive après la première mesure
}

function paintStatic() {
  document.documentElement.lang = lang() === 'en' ? 'en-CA' : 'fr-CA';
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(roleKey(el.dataset.t));
  for (const el of document.querySelectorAll('[data-ph]')) el.placeholder = t(el.dataset.ph);
  for (const el of document.querySelectorAll('[data-label]')) { el.setAttribute('aria-label', t(el.dataset.label)); el.title = t(el.dataset.label); }
  for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang()));
  for (const b of document.querySelectorAll('[data-large]')) b.setAttribute('aria-pressed', String(Boolean(prefs.large)));
  for (const b of document.querySelectorAll('[data-sound]')) { b.setAttribute('aria-pressed', String(prefs.sound !== false)); b.classList.toggle('off', prefs.sound === false); }
  paintThemeButtons();
  if ($('#poolStartLabel')) paintFront();
  const gym = $('#poolGym');
  if (gym && gym.dataset.txt !== (CONFIG.gymName || '')) {
    // Le nom du gym lettre par lettre : elles tombent en place, puis font la vague de temps en temps.
    const name = CONFIG.gymName || '';
    gym.dataset.txt = name;
    gym.innerHTML = `<span class="sr-only">${esc(name)}</span><span aria-hidden="true">${[...name].map((c, i) => `<i style="--i:${i}">${esc(c)}</i>`).join('')}</span>`;
    gym.hidden = !name;
    fitGymName();
  }
  const lines = t('dailyLines'), day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
  if ($('#poolCheer') && Array.isArray(lines)) {
    const [top, sub] = lines[day % lines.length];
    $('#poolThanks').textContent = top;
    $('#poolCheer').textContent = sub;
  }
  $('#manualVersion').textContent = [CONFIG.gymName && CONFIG.since ? `${CONFIG.gymName} · ${t('since', CONFIG.since)}` : '', t('manual', MANUAL_VERSION)].filter(Boolean).join(' · ');
  renderBrand();
  paintCrew();
}

// La mascotte (le lapin) : son seau se remplit avec les tâches faites aujourd'hui.

function todayProgress() {
  const count = (st) => {
    try {
      const p = planOf({ shift: st.shift, date: st.date, start: st.start, end: st.end, special: st.special, lang: lang() });
      const tasks = p.items.filter((it) => it.kind === 'task');
      return { done: tasks.filter((it) => st.tasks?.[it.id]?.done).length, total: tasks.length };
    } catch { return null; }
  };
  if (state && state.date === todayISO()) return count(state);
  const last = editableShift();
  return last ? count(last) : null;
}
function paintCrew() {
  const d = new Date();
  if ($('#homeDate')) $('#homeDate').textContent = d.toLocaleDateString(lang() === 'en' ? 'en-CA' : 'fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
  const pr = todayProgress();
  const lvl = pr && pr.total ? Math.max(0.16, pr.done / pr.total) : 0.16;
  // 0 = seau vide (y 196), 1 = plein (y 8).
  const lv = $('#bucketLevel');
  if (lv) lv.style.transform = `translateY(${196 - 188 * lvl}px)`;
  if ($('#bucketNum')) {
    $('#bucketNum').textContent = pr ? `${pr.done}/${pr.total}` : '';
    $('#bucketNum').hidden = !pr;
    $('#bucketLbl').textContent = t(pr ? (pr.done === pr.total ? 'bucketFull' : 'bucketTasks') : 'bucketReady');
    $('#bucketArt').setAttribute('aria-label', pr ? t('barLabel', pr.done, pr.total) : t('bucketReady'));
  }
  const sent = $('#sentCrew');
  if (sent && !sent.firstChild) sent.innerHTML = '<img class="mascot-img rest" src="icons/rabbit-rest.svg" loading="lazy" alt="" draggable="false">';
}
// Toucher la mascotte : il saute et dit un mot d'encouragement.
let sayTimer = 0;
$('#mascotHome')?.addEventListener('click', () => {
  const btn = $('#mascotHome');
  btn.classList.remove('hop'); void btn.offsetWidth; btn.classList.add('hop');
  const say = $('#mascotSay');
  const lines = t('mascotLines');
  say.textContent = lines[Math.floor(Math.random() * lines.length)];
  say.hidden = false;
  say.classList.remove('pop'); void say.offsetWidth; say.classList.add('pop');
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { say.hidden = true; }, 2600);
  try { navigator.vibrate?.(10); } catch { /* iPhone */ }
});

// ---------- Thème : suit le téléphone, ou clair / sombre au choix ----------
// Un toucher sur le soleil / la lune bascule; le Menu offre aussi « Auto ».
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
// Clair par défaut (plus lumineux, plus encourageant); « Auto » seulement si on le choisit.
const themePref = () => (prefs.theme === 'dark' || prefs.theme === 'auto' ? prefs.theme : 'light');
const resolvedTheme = () => (themePref() === 'auto' ? (darkMQ.matches ? 'dark' : 'light') : themePref());
function paintThemeButtons() {
  const dark = resolvedTheme() === 'dark';
  for (const b of document.querySelectorAll('[data-theme-btn]')) {
    b.setAttribute('aria-pressed', String(dark));
    b.setAttribute('aria-label', t(dark ? 'toLight' : 'toDark'));
    b.title = t(dark ? 'toLight' : 'toDark');
  }
}
function applyTheme() {
  const th = resolvedTheme();
  document.documentElement.dataset.theme = th;
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = th === 'dark' ? '#050708' : '#f4f6fb';
  paintThemeButtons();
}
// La nouvelle couleur s'ouvre en cercle depuis le bouton touché.
function setTheme(next, from) {
  const before = resolvedTheme();
  prefs.theme = next;
  savePrefs();
  const run = () => {
    applyTheme();
    if (current === 'apercu') renderApercu({ animate: false }); // la 3D reprend ses couleurs
  };
  if (resolvedTheme() === before || !document.startViewTransition || reducedMotion() || document.hidden) { run(); return; }
  const r = from?.getBoundingClientRect?.();
  const x = r ? r.left + r.width / 2 : innerWidth / 2;
  const y = r ? r.top + r.height / 2 : 0;
  const root = document.documentElement.style;
  root.setProperty('--vt-x', `${x}px`);
  root.setProperty('--vt-y', `${y}px`);
  root.setProperty('--vt-r', `${Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))}px`);
  document.documentElement.dataset.nav = 'theme';
  document.startViewTransition(run).finished.catch(() => {}).finally(() => { delete document.documentElement.dataset.nav; });
}
darkMQ.addEventListener?.('change', () => { if (themePref() === 'auto') applyTheme(); });
for (const b of document.querySelectorAll('[data-theme-btn]')) {
  b.addEventListener('click', () => setTheme(resolvedTheme() === 'dark' ? 'light' : 'dark', b));
}
applyTheme();

function setLang(l) {
  prefs.lang = l;
  savePrefs();
  paintStatic();
  if (current === 'setup') { renderPresets(); updatePreview(); }
  if (state && plan) plan = shiftPlan(state);
  if (current === 'checklist') renderChecklist();
  if (current === 'finish') openFinish();
  if (current === 'apercu') { refCache.clear(); renderApercu({ animate: false }); }
  if (current === 'history') renderHistory({ animate: false });
  if (current === 'auth') paintAuth();
  if (current === 'boss') renderBoss({ animate: false });
  if (current === 'problem' && lastProblem) renderProblem(lastProblem);
  if (current === 'review' && lastReview) openReview(...lastReview);
  // Les pages plus récentes se redessinent aussi tout de suite dans la nouvelle langue (sans recharger).
  const redraw = { hub: renderHub, todaygym: renderToday, glance: renderGlance, mine: renderMine, plan: renderPlan, method: renderMethod, teamweek: renderTeamWeek, person: renderPerson, prefs: renderPrefs }[current];
  if (redraw) { try { redraw({ animate: false }); } catch { /* la page se redessinera à la prochaine visite */ } }
  if (current === 'poster') openPoster();
  paintTabBar();
  placeQuickBar(current);
}
for (const b of document.querySelectorAll('[data-lang]')) b.addEventListener('click', () => setLang(b.dataset.lang));

// ---------- 1. Début de quart ----------
let manualShift = null;
let editing = false;

// La langue des courriels suit celui qui les reçoit (réglage de l'équipe).
const supLang = (name) => CONFIG.supervisors.find((s) => s.name === name)?.lang || 'fr';

// Date du quart : « Aujourd'hui » en clair; le champ date n'apparaît que si on veut la changer.
function paintDate() {
  const v = $('#fDate').value;
  const label = v ? cap(dateOf(v).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })) : '';
  $('#dateText').textContent = v === todayISO() ? `${t('today')} · ${label}` : label;
}
$('#dateChange').addEventListener('click', () => {
  const input = $('#fDate');
  input.hidden = false;
  $('#dateChange').hidden = true;
  input.focus();
  try { input.showPicker?.(); } catch { /* Safari : le champ suffit */ }
});
$('#fDate').addEventListener('change', paintDate);

// Les heures exactes restent à portée de main, mais cachées tant qu'un quart habituel convient.
function showHours(on) {
  $('#timeRow').hidden = !on;
  $('#moreHours').textContent = t(on ? 'lessHours' : 'moreHours');
  $('#moreHours').setAttribute('aria-expanded', String(on));
}
$('#moreHours').addEventListener('click', () => showHours($('#timeRow').hidden));

// Quarts habituels : un toucher remplit les heures (toujours modifiables).
const PRESETS = CONFIG.shiftPresets || [];
// ---------- Quarts spéciaux (une personne, un jour de la semaine) ----------
const SPECIALS = CONFIG.specialShifts || [];
const firstName = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().split(/\s+/)[0] || '';
// Le quart spécial de la personne connectée pour cette date, s'il y en a un.
function specialFor(iso) {
  const me = firstName(shiftName());
  const sp = me && SPECIALS.find((x) => x.names?.includes(me) && x.weekday === dowOf(iso));
  const base = sp && presetOf(mySchedule()?.[dowOf(iso)]); // les heures : celles de son horaire ce jour-là
  return base?.start ? { ...base, special: sp.id } : null;
}
// Un plan de quart : celui du manuel, ou, pour un quart spécial, seulement ses tâches
// (un titre chacune, rien d'autre), réparties sur les heures du quart.
function planOf({ special = '', custom = [], who = '', ...args }) {
  const p = withCustom(specialPlan(buildPlan(args), special, args.lang), custom);
  // Les tâches spéciales d'un superviseur, à leur heure (ou au début du quart si pas d'heure).
  const add = who ? assignedFor(args.date, who) : [];
  if (add.length) {
    for (const x of add) {
      let st = x.time ? toMin(x.time) : p.start;
      if (p.end > 1440 && st < p.start) st += 1440;
      p.items.push({ id: `as-${x.id}`, kind: 'task', minutes: x.minutes, start: st, end: st + x.minutes, area: 'gym', assigned: true, by: x.by, reminders: [], steps: [], tips: [], title: x.title, summary: t('assignedBy', x.by) });
    }
    p.items.sort((a, b) => a.start - b.start);
  }
  return p;
}
function specialPlan(p, special, L0) {
  const sp = special && SPECIALS.find((x) => x.id === special);
  if (!sp) return p;
  const L = L0 || lang();
  const n = sp.tasks.length || 1;
  const step = Math.floor((p.end - p.start) / n);
  p.items = sp.tasks.map((x, i) => {
    const start = p.start + i * step;
    const end = i === n - 1 ? p.end : start + step;
    return { id: x.id, kind: 'task', minutes: end - start, start, end, area: 'gym', special: true, reminders: [], steps: [], tips: [], title: x[L] || x.fr, summary: '' };
  });
  p.overflow = [];
  p.deficit = 0;
  p.outOfRange = [];
  p.special = sp.id;
  return p;
}
// Activités personnalisées : chacune prend sa place à ses heures et remplace les tâches
// prévues qui tombent pendant ce temps (les pauses restent). p.replaced : ce qu'elles remplacent.
function withCustom(p, custom) {
  const list = (Array.isArray(custom) ? custom : []).filter((c) => c?.id && c.title && c.start && c.end);
  p.replaced = [];
  if (!list.length) return p;
  const norm = (hm) => { let m = toMin(hm); if (m < p.start && p.end > 1440) m += 1440; return m; };
  const wins = list.map((c) => { const s0 = norm(c.start); let e0 = norm(c.end); if (e0 <= s0) e0 += 1440; return { ...c, s0, e0 }; });
  p.items = p.items.filter((it) => {
    if (it.kind !== 'task' || it.custom) return true;
    const hit = wins.some((w) => it.start < w.e0 && w.s0 < it.end);
    if (hit) p.replaced.push(it.title);
    return !hit;
  });
  for (const w of wins) p.items.push({ id: w.id, kind: 'task', custom: true, special: true, minutes: w.e0 - w.s0, start: w.s0, end: w.e0, area: 'gym', reminders: [], steps: [], tips: [], title: w.title, summary: t('customTag') });
  p.items.sort((a, b) => a.start - b.start);
  return p;
}
function renderPresets() {
  const names = t('presets') || {};
  // Petite barre de 6 h à minuit : on voit d'un coup d'œil où tombe le quart.
  const pos = (hhmm) => Math.max(0, Math.min(100, ((toMin(hhmm) - 360) / 1080) * 100)).toFixed(1);
  $('#presetPick').innerHTML = PRESETS.map((p) => `
    <button type="button" role="radio" data-preset="${p.id}" aria-checked="false">
      <b>${esc(names[p.id] || p.id)}</b>
      <span class="num">${f(toMin(p.start))} – ${f(toMin(p.end))}</span>
      <i class="dayline" aria-hidden="true" style="--s:${pos(p.start)}%;--e:${pos(p.end)}%"></i>
    </button>`).join('');
  for (const b of document.querySelectorAll('[data-preset]')) b.addEventListener('click', () => pickPreset(b.dataset.preset));
  syncPresets();
}
function syncPresets() {
  const s = $('#fStart').value;
  const e = $('#fEnd').value;
  let match = false;
  for (const b of document.querySelectorAll('[data-preset]')) {
    const p = PRESETS.find((x) => x.id === b.dataset.preset);
    const on = p.start === s && p.end === e;
    match ||= on;
    b.setAttribute('aria-checked', String(on));
  }
  if (!match && $('#timeRow').hidden) showHours(true); // heures personnalisées : on les montre
  return match;
}
// ---------- Mon horaire (la semaine type de l'employé) ----------
// Gardé sur le téléphone, par compte. Un jour de travail : un toucher sur
// « Bon retour » part le quart avec les bonnes heures, sans formulaire.
const schedKey = () => session.user?.email || 'local';
const mySchedule = () => (prefs.schedules || {})[schedKey()] || null;
function saveSchedule(sc, { push = true } = {}) {
  prefs.schedules = { ...(prefs.schedules || {}), [schedKey()]: sc };
  savePrefs();
  refreshScheduleStatus();
  if (push && !prefs.simNew && !prefs.simShift) pushSchedule(sc); // aperçu « nouvel employé » : rien ne part au serveur
}
// Recompute every schedule-dependent surface when the local schedule changes.
function refreshScheduleStatus() {
  setupNext = nextShift();
  if (current === 'auth') paintFront();
  if (current === 'history') renderHistory({ animate: false });
  if (current === 'setup') paintSetupSched();
}
// L'horaire suit le compte (serveur) : envoyé un instant après le dernier changement.
// Un serveur pas encore à jour répond « action inconnue » : on garde la copie du téléphone.
function pushSchedule(sc) {
  if (session.mode !== 'accounts' || !session.token) return;
  clearTimeout(pushSchedule.timer);
  pushSchedule.timer = setTimeout(() => request('auth', { method: 'POST', body: { action: 'schedule', schedule: sc } }).catch(() => {}), 900);
}
// Le serveur connaît l'horaire : on le prend. Il ne le connaît pas encore : on lui envoie celui du téléphone.
function adoptSchedule(u) {
  if (!u?.email || prefs.simNew || prefs.simShift) return;
  if (u.schedule && Object.keys(u.schedule).length) {
    if (JSON.stringify(u.schedule) === JSON.stringify(mySchedule())) return;
    saveSchedule(u.schedule, { push: false });
    if (u.scheduleBy && u.scheduleAt && u.scheduleAt !== prefs.schedSeenAt) { prefs.schedSeenAt = u.scheduleAt; savePrefs(); setTimeout(() => toast(t('schedChangedBy', u.scheduleBy)), 900); }
    if (current === 'auth') paintFront();
    if (current === 'history') renderHistory({ animate: false });
  } else if (mySchedule() && Object.keys(mySchedule()).length) pushSchedule(mySchedule());
}
authEvents.user = (u) => { adoptSchedule(u); refreshExtras(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshExtras(); });
const dowOf = (iso) => (dateOf(iso).getDay() + 6) % 7; // 0 = lundi
// Un jour = un quart habituel (id) ou des heures perso { start, end }.
const presetOf = (v) => (v && typeof v === 'object' ? { id: 'custom', start: v.start, end: v.end } : PRESETS.find((p) => p.id === v) || null);
// Propriétaire : un superviseur peut changer un seul jour (heures ou congé) et ajouter des tâches
// à une heure précise. On les garde ici (copie du serveur) pour que tout l'app en tienne compte.
const EXTRAS = 'gym-plan-extras';
let extras = read(EXTRAS, { overrides: {}, tasks: [] });
let teamPlan = { overrides: {}, tasks: [], from: '', to: '' }; // superviseur : les changements de toute l'équipe
const myEmail = () => session.user?.email || '';
function mySched(date) {
  const ov = extras.overrides?.[date];
  if (ov) return ov.off ? null : { id: 'custom', start: ov.start, end: ov.end, by: ov.by || '', changed: true };
  return specialFor(date) || presetOf(mySchedule()?.[dowOf(date)]);
}
async function refreshExtras() {
  if (session.mode !== 'accounts' || !session.token || prefs.simNew || prefs.simShift) return;
  const today = todayISO();
  try {
    const r = await request(`plan?from=${addDays(today, -2)}&to=${addDays(today, 28)}`);
    const next = { overrides: r.overrides?.[myEmail()] || {}, tasks: r.tasks || [], owner: myEmail() };
    loadSwaps();
    // Un autre compte sur ce téléphone : on repart à neuf, sans sonner pour ses vieilles tâches.
    if (extras.owner && extras.owner !== myEmail()) extras = { overrides: {}, tasks: [] };
    const lastCheck = extras.checkedAt || '';
    const checkedAt = new Date().toISOString();
    if (JSON.stringify([next.overrides, next.tasks]) === JSON.stringify([extras.overrides, extras.tasks])) {
      // Plan vide au départ : la première tâche ajoutée sonnera. L'heure de la vérification avance toujours.
      Object.assign(extras, { seen: true, owner: myEmail(), checkedAt }); write(EXTRAS, extras);
      return;
    }
    // Propriétaire (Q48) : l'horaire est toujours en direct; un changement fait par quelqu'un d'autre se dit.
    const meName = session.user?.name || '';
    // (Un quart que je viens d'accepter ne se répète pas; un quart à moi pris par un collègue se dit clairement.)
    const news = Object.entries(next.overrides).filter(([d, v]) => d >= today && v.by && v.by !== meName && !v.self && !(v.swap && !v.off) && JSON.stringify(extras.overrides?.[d]) !== JSON.stringify(v));
    const say = ([d, v]) => t(v.swap ? 'ovSwapTaken' : 'ovChanged', v.by, dayInSentence(d));
    if (news.length && extras.seen) setTimeout(() => toast(news.length === 1 ? say(news[0]) : t('ovChangedN', news.length), 'ok'), 900);
    // Une tâche qu'un superviseur vient de m'ajouter (Q76) : une cloche douce et un message, une seule fois.
    // Par id (une tâche de chaque semaine garde le même id; une tâche remise avec « Annuler » aussi) : jamais deux fois.
    // Et seulement si elle a été ajoutée depuis la dernière vérification (10 min de marge pour l'horloge) : une
    // vieille tâche qui entre dans la fenêtre des 28 jours ne sonne pas. Même titre, même jour (un « Annuler ») non plus.
    const keyOf = (x) => `${x.title}|${x.date}`;
    const had = new Set([...(extras.tasks || []).flatMap((x) => [x.id, keyOf(x)]), ...(extras.rung || [])]);
    const since = lastCheck ? Date.parse(lastCheck) - 600000 : 0;
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const stillToday = (x) => { const s = mySched(x.date); return !s || toMin(s.end) <= toMin(s.start) || nowMin < toMin(s.end); }; // aujourd'hui, quart fini : trop tard
    const eligible = (x) => x.who !== '*' || mySched(x.date); // « tout le monde » : seulement si je travaille ce jour-là
    const added = next.tasks.filter((x) => x.date >= today && x.by && x.by !== meName && !had.has(x.id) && !had.has(keyOf(x)) && eligible(x)
      && Date.parse(x.at || 0) > since && (x.date !== today || stillToday(x)));
    const firstOf = [...new Map(added.map((x) => [x.id, x])).values()];
    next.rung = [...new Set([...had, ...next.tasks.filter(eligible).flatMap((x) => [x.id, keyOf(x)])])].slice(-400);
    const oneBy = new Set(firstOf.map((x) => x.by)).size === 1; // plusieurs superviseurs : on ne prête pas tout au premier
    const ring = () => { sfx('bell'); toast(firstOf.length === 1 ? t('taskNewFor', firstOf[0].by, firstOf[0].title, dayInSentence(firstOf[0].date)) : oneBy ? t('taskNewForN', firstOf[0].by, firstOf.length) : t('taskNewN', firstOf.length), 'ok'); };
    if (firstOf.length && extras.seen) setTimeout(() => toastWhenFree(ring), news.length ? 900 + toastMs(say(news[0])) + 300 : 900);
    next.seen = true; next.checkedAt = checkedAt;
    extras = next; write(EXTRAS, extras);
    refreshScheduleStatus();
    if (state) { plan = shiftPlan(state); if (current === 'checklist') renderChecklist(); }
    if (current === 'hub') renderHub({ animate: false });
    if (current === 'plan') renderPlan({ animate: false });
  } catch { /* serveur pas à jour ou hors ligne : on garde la copie */ }
}
// Les tâches ajoutées par un superviseur, pour une personne et une date (dans son plan, à leur heure).
function assignedFor(date, email) {
  const pool = email && email !== myEmail() ? (teamPlan.tasks || []) : (extras.tasks || []);
  return pool.filter((x) => x.date === date && (x.who === '*' || x.who === email));
}
const todaySched = () => mySched(todayISO());
// Le prochain quart à l'horaire. ready : on peut le partir, de 30 min avant le début jusqu'à la fin.
const EARLY_MIN = 30;
const nb = (x) => String(x).replace(/ /g, '\u00a0'); // « 7 h 30 » ne se coupe pas
// Mode formation (ronde 9) : le prochain quart à l'horaire commence maintenant, pour l'essayer tout de suite
// (tant qu'il n'est pas envoyé). Les vrais comptes ne passent jamais ici.
function nextShift() {
  const nx = plannedShift();
  if (!nx || !training() || bossWatching() || state?.date || (nx.date === todayISO() && nx.ready) || fictiveProgress().send) return nx;
  const now = new Date();
  const dur = (toMin(nx.end) - toMin(nx.start) + 1440) % 1440 || 480;
  const start = Math.floor((now.getHours() * 60 + now.getMinutes()) / 15) * 15;
  const end = start + dur <= 1435 ? start + dur : start + 60 <= 1435 ? 1435 : (start + 60) % 1440; // tard le soir : plus court, jamais déjà fini
  const hh = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return { ...nx, date: todayISO(), start: hh(start), end: hh(end), special: '', changed: false, ready: true };
}
function plannedShift() {
  const sc = mySchedule() || {};
  if (!mySchedule() && !SPECIALS.length) return null;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const today = todayISO();
  for (let i = 0; i < 8; i++) {
    const date = addDays(today, i);
    const p = mySched(date);
    if (!p?.start || !p?.end) continue;
    if (i > 0) return { ...p, date, ready: false };
    const s0 = toMin(p.start);
    const e0 = toMin(p.end) <= s0 ? toMin(p.end) + 1440 : toMin(p.end);
    const submitted = editableShift();
    if ((submitted?.start === p.start && submitted?.end === p.end) || nowMin >= e0) continue; // déjà envoyé ou fini : on regarde plus loin
    return { ...p, date, ready: nowMin >= s0 - EARLY_MIN };
  }
  return null;
}
// « aujourd'hui », « demain (mer. 21 oct.) », « jeudi 22 oct. »
function whenLabel(iso) {
  const today = todayISO();
  const short = dateOf(iso).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
  if (iso === today) return t('today').toLowerCase();
  if (iso === addDays(today, 1)) return `${t('tomorrow').toLowerCase()} (${nb(short)})`;
  return dateOf(iso).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'short' });
}
const presetName = (id) => (id === 'custom' ? t('schedCustom') : (t('presets') || {})[id] || id);
const SCHED_SHORT = { jour: 'J', soir: 'S', 'soir-court': 'SC' };
// La semaine montre l'heure du début (pas des lettres) : « 7:30 », « 18:00 ».
const schedShort = (v) => { const h = hoursOf(v); return h?.start ? f(toMin(h.start)).replace(' h ', 'h').replace(' h', 'h') : SCHED_SHORT[v] || '•'; };
// Éditeur : chaque jour = un interrupteur. Allumé, on voit Début / Fin
// (modifiables), avec les quarts habituels en raccourcis.
const hoursOf = (v) => (v && typeof v === 'object' ? v : presetOf(v));
function schedEditor(sc) {
  const days = WEEKDAYS[lang()];
  return `<div class="sch-edit">${days.map((d, i) => {
    const h = hoursOf(sc[i]);
    return `<div class="sch-row${h ? ' on' : ''}" data-row="${i}">
      <div class="sch-line"><span class="sch-day">${esc(cap(d))}</span>
        <span class="sch-state">${esc(h ? `${f(toMin(h.start))} – ${f(toMin(h.end))}` : t('schedOff'))}</span>
        <button type="button" class="switch" role="switch" data-sw="${i}" aria-checked="${Boolean(h)}" aria-label="${esc(cap(d))}"><i></i></button></div>
      <div class="sch-hours" ${h ? '' : 'hidden'}>
        <div class="sch-times"><label><span>${t('start')}</span><input type="time" data-cstart="${i}" value="${h?.start || ''}"></label>
          <span class="sch-arrow" aria-hidden="true">→</span>
          <label><span>${t('end')}</span><input type="time" data-cend="${i}" value="${h?.end || ''}"></label></div>
        <div class="sch-quick">${PRESETS.map((p) => `<button type="button" data-qday="${i}" data-qp="${p.id}" aria-pressed="${Boolean(h && h.start === p.start && h.end === p.end)}"><b>${esc(presetName(p.id))}</b><small class="num">${f(toMin(p.start))} – ${f(toMin(p.end))}</small></button>`).join('')}</div>
      </div></div>`;
  }).join('')}</div>`;
}
// Pas encore d'horaire : un choix rapide (le quart habituel + les jours, lundi à vendredi déjà cochés).
// L'horaire jour par jour reste à un toucher, mais ce n'est pas le chemin par défaut.
function openQuickSchedule({ first = false, target = null } = {}) {
  // Propriétaire : un toucher par jour. Chaque jour a ses choix : Congé, les quarts habituels
  // (Jour, Soir, Soir court) ou « Autre » pour des heures à soi. Chaque jour peut être différent.
  const days = WEEKDAYS[lang()];
  const old = (target ? target.schedule : mySchedule()) || {};
  const modeOf = (v) => (v?.start ? (PRESETS.find((p) => p.start === v.start && p.end === v.end)?.id || 'custom') : 'off');
  let lastCustom = { start: '15:00', end: '21:00' };
  const pick = Object.fromEntries(days.map((_, i) => {
    const v = presetOf(old[i]);
    const m = modeOf(v);
    if (m === 'custom') lastCustom = { start: v.start, end: v.end };
    return [i, { mode: m, start: v?.start || '', end: v?.end || '' }];
  }));
  const ok = (d) => d.mode === 'off' || (d.start && d.end && d.start !== d.end);
  const hm2 = (x) => nb(f(toMin(x)));
  const opt = (i, id, label, sub) => `<button type="button" class="qs-opt${id === 'off' ? ' off' : ''}" data-qi="${i}" data-qm="${id}" aria-pressed="false"><b>${esc(label)}</b>${sub ? `<small class="num">${sub}</small>` : ''}</button>`;
  const row = (d, i) => `<div class="qs-row2" data-row="${i}">
      <div class="qs-dayname"><b>${esc(cap(d))}</b><span class="qs-sum num"></span></div>
      <div class="qs-opts">
        ${opt(i, 'off', t('qsOff'), '')}
        ${PRESETS.map((p) => opt(i, p.id, presetName(p.id), `${hm2(p.start)}–${hm2(p.end)}`)).join('')}
        ${opt(i, 'custom', t('qsOther'), '')}
      </div>
      <div class="qs-times" hidden><span>${esc(t('qsFromShort'))}</span><input type="time" step="900" data-qt="start" data-i="${i}" aria-label="${esc(`${cap(d)} · ${t('qsFrom')}`)}"><span>${esc(t('qsToShort'))}</span><input type="time" step="900" data-qt="end" data-i="${i}" aria-label="${esc(`${cap(d)} · ${t('qsTo')}`)}"></div>
    </div>`;
  const paint = (root) => {
    for (const [i, d] of Object.entries(pick)) {
      const r = root.querySelector(`[data-row="${i}"]`);
      r.classList.toggle('on', d.mode !== 'off');
      for (const b of r.querySelectorAll('[data-qm]')) b.setAttribute('aria-pressed', String(b.dataset.qm === d.mode));
      const tm = r.querySelector('.qs-times');
      tm.hidden = d.mode !== 'custom';
      for (const inp of r.querySelectorAll('[data-qt]')) if (inp.value !== d[inp.dataset.qt]) inp.value = d[inp.dataset.qt] || '';
      r.querySelector('.qs-sum').textContent = d.mode === 'off' ? t('schedOff') : d.start && d.end ? `${f(toMin(d.start))} – ${f(toMin(d.end))}` : '';
    }
    const on = Object.values(pick).filter((d) => d.mode !== 'off');
    $('#qsSave').disabled = !on.length || !Object.values(pick).every(ok);
    const n = on.length;
    $('#qsSave').textContent = n ? t('qsSaveN', n) : t('qsSave');
  };
  openSheet(`<div class="sheet-head sched-head">${first ? '<img class="sched-mascot" src="icons/rabbit-hello.svg" alt="" draggable="false">' : ''}<p class="eyebrow">${ICON.clock}${t('schedEyebrow')}</p><h2>${esc(target ? t('qsTitleFor', target.name.split(' ')[0]) : t('qsTitle'))}</h2><p class="lede">${esc(target ? t('qsLedeFor') : t('qsLede2'))}</p></div>
    <div class="qs-list2">${days.map(row).join('')}</div>`, (root) => {
    paint(root);
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-qm]');
      if (!b) return;
      const d = pick[b.dataset.qi], m = b.dataset.qm;
      if (m === 'off') { d.mode = 'off'; sfx('toggle'); }
      else if (m === 'custom') {
        d.mode = 'custom';
        if (!d.start || PRESETS.some((p) => p.start === d.start && p.end === d.end)) { d.start = lastCustom.start; d.end = lastCustom.end; }
        sfx('tap');
        paint(root);
        root.querySelector(`[data-row="${b.dataset.qi}"] [data-qt="start"]`).focus({ preventScroll: true });
        return;
      } else { const p = presetOf(m); d.mode = m; d.start = p.start; d.end = p.end; clank('step'); }
      paint(root);
    });
    root.addEventListener('input', (e) => {
      const inp = e.target.closest('[data-qt]');
      if (!inp) return;
      const d = pick[inp.dataset.i];
      d[inp.dataset.qt] = inp.value;
      if (d.start && d.end) lastCustom = { start: d.start, end: d.end };
      paint(root);
    });
    $('#qsSave').onclick = async () => {
      const chosen = Object.fromEntries(Object.entries(pick).filter(([, d]) => d.mode !== 'off').map(([i, d]) => [i, { start: d.start, end: d.end }]));
      if (target) { // un superviseur change l'horaire d'un employé (il est averti)
        const before = JSON.parse(JSON.stringify(target.schedule || {}));
        try { const r = await request('users', { method: 'POST', body: { action: 'schedule', email: target.email, schedule: chosen } }); Object.assign(target, r.user || { schedule: chosen }); }
        catch { toast(t('editServer'), 'muted'); sfx('error'); return; }
        closeSheet(); sfx('save'); rerenderBossViews();
        toast(t('dayEditDone', target.name.split(' ')[0]), 'ok', async () => { // Annuler : l'horaire d'avant revient (sans nouvel avis)
          try { const r = await request('users', { method: 'POST', body: { action: 'schedule', email: target.email, schedule: before, quiet: true } }); Object.assign(target, r.user || { schedule: before }); rerenderBossViews(); toast(t('undone'), 'muted'); } catch { toast(t('editServer'), 'muted'); }
        });
        return;
      }
      const beforeMine = JSON.parse(JSON.stringify(mySchedule() || {}));
      saveSchedule(chosen);
      // Un quart en cours aujourd'hui prend les nouvelles heures du jour (les tâches cochées restent).
      const td = pick[dowOf(todayISO())];
      if (state && state.date === todayISO() && td.mode !== 'off' && (td.start !== state.start || td.end !== state.end)) {
        state.start = td.start; state.end = td.end; state.shift = detectShift(td.start, td.end);
        save(); plan = shiftPlan(state);
        if (current === 'checklist') renderChecklist();
      }
      closeSheet(); setTimeout(() => sfx('save'), 120);
      toast(t('qsSaved'), 'ok', () => { saveSchedule(beforeMine); if (current === 'hub') renderHub({ animate: false }); if (current === 'plan') renderPlan({ animate: false }); if (current === 'auth') paintFront(); toast(t('undone'), 'muted'); });
      if (current === 'auth') paintFront();
      if (current === 'history') renderHistory({ animate: false });
      if (current === 'hub') renderHub({ animate: false });
      if (current === 'plan') renderPlan({ animate: false });
      if (current === 'todaygym') renderToday({ animate: false });
      if (current === 'teamweek') renderTeamWeek({ animate: false });
    };
  }, `<button type="button" class="btn primary" id="qsSave">${esc(t('qsSave'))}</button>`);
}
function openScheduleSheet({ first = false, full = false } = {}) {
  const sc = {};
  for (const [k, v] of Object.entries(mySchedule() || {})) { const h = hoursOf(v); if (h) sc[k] = { start: h.start, end: h.end }; }
  if (!full) { openQuickSchedule({ first }); return; }
  let lastHours = Object.values(sc).at(-1) || { start: PRESETS[0].start, end: PRESETS[0].end };
  openSheet(`<div class="sheet-head sched-head">${first ? '<img class="sched-mascot" src="icons/rabbit-hello.svg" alt="" draggable="false">' : ''}<p class="eyebrow">${ICON.clock}${t('schedEyebrow')}</p><h2>${t(first ? 'schedFirstTitle' : 'schedTitle')}</h2><p class="lede">${t('schedLede')}</p></div>${schedEditor(sc)}`, (root) => {
    const paintRow = (i) => {
      const row = root.querySelector(`[data-row="${i}"]`);
      const h = sc[i];
      row.classList.toggle('on', Boolean(h));
      row.querySelector('.switch').setAttribute('aria-checked', String(Boolean(h)));
      row.querySelector('.sch-hours').hidden = !h;
      row.querySelector('.sch-state').textContent = h && h.start && h.end ? `${f(toMin(h.start))} – ${f(toMin(h.end))}` : t('schedOff');
      for (const q of row.querySelectorAll('[data-qp]')) { const p = presetOf(q.dataset.qp); q.setAttribute('aria-pressed', String(Boolean(h && h.start === p.start && h.end === p.end))); }
      if (h) { row.querySelector('[data-cstart]').value = h.start; row.querySelector('[data-cend]').value = h.end; }
    };
    // Chaque changement est gardé tout de suite : fermer la feuille ne perd rien.
    const commit = () => {
      const clean = {};
      for (const [k, v] of Object.entries(sc)) if (v.start && v.end) clean[k] = { ...v };
      saveSchedule(clean);
      if (current === 'history') renderHistory({ animate: false });
      if (current === 'auth') paintFront();
      if (current === 'setup') {
        paintSetupSched();
        const tp = todaySched(); // aujourd'hui à l'horaire : les heures du formulaire suivent
        if (tp) { $('#fStart').value = tp.start; $('#fEnd').value = tp.end; updatePreview(); }
      }
    };
    for (const sw of root.querySelectorAll('[data-sw]')) {
      sw.onclick = () => {
        const i = Number(sw.dataset.sw);
        if (sc[i]) delete sc[i]; else sc[i] = { ...lastHours }; // un jour allumé reprend les dernières heures
        paintRow(i);
        commit();
        sfx('toggle');
      };
    }
    for (const q of root.querySelectorAll('[data-qp]')) {
      q.onclick = () => {
        const i = Number(q.dataset.qday);
        const p = presetOf(q.dataset.qp);
        sc[i] = { start: p.start, end: p.end };
        lastHours = sc[i];
        paintRow(i);
        commit();
        clank('step');
      };
    }
    for (const inp of root.querySelectorAll('[data-cstart], [data-cend]')) {
      inp.addEventListener('input', () => {
        const i = Number(inp.dataset.cstart ?? inp.dataset.cend);
        sc[i] = { start: root.querySelector(`[data-cstart="${i}"]`).value, end: root.querySelector(`[data-cend="${i}"]`).value };
        if (sc[i].start && sc[i].end) lastHours = sc[i];
        paintRow(i);
        commit();
      });
    }
    $('#schedDone').onclick = () => {
      commit(); closeSheet(); toast(t('schedSaved')); setTimeout(() => sfx('save'), 120);
    };
    $('#schedLater')?.addEventListener('click', () => { closeSheet(); if (first) setTimeout(maybeWelcome, 450); });
    if (first) $('#schedDone').addEventListener('click', () => setTimeout(maybeWelcome, 450));
  }, `<button type="button" class="btn primary" id="schedDone">${t(first ? 'schedDoneFirst' : 'save')}</button>`);
}
// Page « Bon quart » : pas encore d'horaire → on l'invite à l'entrer une fois;
// congé aujourd'hui → une petite ligne pour le modifier.
let setupNext = null; // le prochain quart montré en aperçu sur « Bon quart »
function paintSetupSched() {
  const box = $('#setupSched');
  if (!box) return;
  if (state) { box.hidden = true; return; }
  box.hidden = false;
  const nx = setupNext;
  box.innerHTML = nx && !nx.ready
    ? `<p class="sched-next">${ICON.clock}<span>${esc(t('setupNext', whenLabel(nx.date), nb(f(toMin(nx.start))), nb(f(toMin(nx.end)))))}</span></p>`
    : !mySchedule() || !Object.keys(mySchedule()).length
    ? `<div class="sched-card empty"><div><b>${t('schedTitle')}</b><p>${t('schedEmpty')}</p></div><button type="button" class="btn primary" data-sched>${t('schedSet')}</button></div>`
    : todaySched() ? '' : `<p class="sched-off-line">${esc(t('schedTodayOff'))} · <button type="button" class="link" data-sched>${t('schedEdit')}</button></p>`;
  if (!box.innerHTML) box.hidden = true;
}
// Bienvenue (une fois par compte) : où on en est (jamais à zéro : le compte est déjà fait)
// et les trois endroits à connaître.
function maybeWelcome() {
  const key = session.user?.email;
  if (!key || prefs.welcomed?.[key] || $('#tour')) return;
  // Le tutoriel part tout seul une seule fois, à la toute première connexion. L'admin connaît son app :
  // jamais tout seul pour lui (l'aperçu « Nouveau » ou « Revoir le tutoriel » le relancent).
  if (isRealAdmin() && !prefs.simNew) { prefs.welcomed = { ...(prefs.welcomed || {}), [key]: true }; savePrefs(); return; }
  if (!$('#sheet').hidden) { setTimeout(maybeWelcome, 600); return; } // attend qu'un panneau se ferme
  // Ronde 9 (Q97) : la toute première fois, le profil d'abord (langue, photo, confort, rappels), puis la formation conseillée.
  if (current !== 'auth') return;
  if (session.user.visitor) startTour();
  else if (FICTIVE) { if (prefs.onboard) openOnboarding({ after: startTour }); else startTour(); }
  else if (session.user.avatar && Object.keys(mySchedule() || {}).length && !prefs.simNew) { prefs.welcomed = { ...(prefs.welcomed || {}), [key]: true }; savePrefs(); } // compte déjà prêt (nouveau téléphone)
  else openOnboarding({ real: true });
}
// ---------- Mode formation (ronde 9, Q81 / D10) ----------
// L'équipe fictive devient un « Mode formation » : le tutoriel du rôle part à l'arrivée, puis
// quatre exercices sur l'accueil (différents pour l'employé et le superviseur). Ils se cochent
// d'après ce que la personne a vraiment fait depuis son arrivée, jamais une note ni un classement.
const training = () => FICTIVE && Boolean(prefs.training);
const TRAIN = {
  employee: [['start', 'start'], ['check', 'tasks'], ['flag', 'flag'], ['send', 'finish']],
  boss: [['problem', 'problems'], ['reports', 'reports'], ['task', 'teamweek'], ['sched', 'teamweek']],
};
function trainingState() {
  const p = fictiveProgress();
  const live = Boolean(state?.date);
  return {
    start: live || p.send,
    check: p.send || (live && Object.values(state.tasks || {}).some((x) => x.done)),
    flag: p.flag, send: p.send, problem: p.problem, reports: Boolean(prefs.trainSeen?.reports), task: p.task, sched: p.sched,
  };
}
function trainingCard() {
  // Propriétaire (20 déc.) : plus d'exercices — l'équipe a déjà les tâches de son quart. La formation reste
  // (un gym pour faire semblant, la visite guidée), sans liste de choses à faire en plus.
  return '';
  if (!training() || adminHome()) return '';
  const list = TRAIN[bossWatching() ? 'boss' : 'employee'];
  const done = trainingState();
  const n = list.filter(([k]) => done[k]).length;
  const all = n === list.length;
  // Une mission pas encore possible (envoyer avant de commencer) mène à la grande carte.
  const noShift = !bossWatching() && !state?.date && !nextShift();
  const route = (k, hub) => (noShift && ['start', 'tasks', 'finish'].includes(hub) ? 'sched' : !state?.date && (hub === 'tasks' || hub === 'finish') ? 'start' : hub);
  if (all && !prefs.trainCheered) { prefs.trainCheered = true; savePrefs(); setTimeout(() => { celebrate(); sfx('full'); }, 400); }
  return `<section class="hb-train${all ? ' is-done' : ''}" aria-labelledby="trH">
    <div class="tn-head"><h2 id="trH">${hubIco('star')}<span>${esc(t(all ? 'trDoneTitle' : 'trTitle'))}</span></h2><span class="tn-count num">${esc(t('trCount', n, list.length))}</span></div>
    <span class="tn-bar" aria-hidden="true"><i style="width:${Math.round((100 * n) / list.length)}%"></i></span>
    <p class="tn-sub">${esc(t(all ? 'trDoneText' : 'trSub'))}</p>
    <ol class="tn-list">${list.map(([k, hub]) => `<li><button type="button" class="tn-row${done[k] ? ' done' : ''}" data-hub="${route(k, hub)}"${done[k] ? ' data-tap="soft"' : ''}>
      <span class="tn-check" aria-hidden="true">${done[k] ? HUB_ICO.check : ''}</span>
      <span class="tn-txt"><b>${esc(t(`tr_${k}`))}${done[k] ? `<span class="sr-only"> · ${esc(t('trDoneA11y'))}</span>` : ''}</b><small>${esc(t(`tr_${k}Sub`))}</small></span>${CHEV_R}</button></li>`).join('')}</ol>
    ${all ? `<button type="button" class="btn ghost tn-exit" data-train="exit">${esc(t('trExit'))}</button>` : ''}
  </section>`;
}
document.addEventListener('click', (ev) => { if (ev.target.closest('[data-train="exit"]')) $('#fictExit')?.click(); });
// « Mettre ma photo » au clavier : Entrée ou Espace ouvrent le choix de fichier.
document.addEventListener('keydown', (ev) => { const l = ev.target.closest?.('.pic-upload'); if (l && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); l.querySelector('input')?.click(); } });

// ---------- Le premier départ (ronde 9, Q97) ----------
// Une seule fois par compte : la langue (français par défaut), la photo, le confort (taille du texte,
// sons, mode calme), les rappels, puis, pour un vrai compte, la formation fortement conseillée.
// Fermer la feuille compte comme « Passer » : on ne redemande pas.
function openOnboarding({ after = null, real = false } = {}) {
  const key = session.user?.email;
  if (!key || $('#tour')) return;
  const canNotify = !FICTIVE && session.mode === 'accounts' && pushSupported() && !(isIOS() && !standalone()) && Notification.permission !== 'denied';
  const steps = ['lang', 'pic', 'comfort', ...(canNotify ? ['notify'] : []), ...(real ? ['train'] : [])];
  let i = 0, over = false;
  const mark = () => {
    prefs.welcomed = { ...(prefs.welcomed || {}), [key]: true };
    prefs.onboarded = { ...(prefs.onboarded || {}), [key]: true };
    delete prefs.onboard; savePrefs();
  };
  // Fermer la feuille (✕, fond, glisser) = « Plus tard » : on ne redemande pas, mais la visite part quand même.
  // Vrai compte fermé avant d'avoir vu la formation (Retour, fond, glisser) : on la propose une fois, puis c'est fini.
  let reoffered = false;
  const watch = setInterval(() => {
    if (over || !$('#sheet').hidden || $('#sheet').classList.contains('closing')) return;
    if (real && steps[i] !== 'train' && !reoffered) { reoffered = true; i = steps.length - 1; paint(true); return; }
    over = true; clearInterval(watch); mark(); const then = real ? startTour : after; if (then) setTimeout(then, 400);
  }, 700);
  const finish = (then) => { if (over) return; over = true; clearInterval(watch); mark(); closeSheet(); if (then) setTimeout(then, 380); };
  const seg = (name, cur, opts, label) => `<div class="segmented ob-seg" role="radiogroup" aria-label="${esc(label)}">${opts.map(([k, l]) => `<button type="button" role="radio" data-ob="${name}" data-v="${k}" aria-checked="${cur === k}">${esc(l)}</button>`).join('')}</div>`;
  const sw = (id, label, on, sub = '') => `<button type="button" class="pr-row" data-obsw="${id}" role="switch" aria-checked="${Boolean(on)}"><span><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><i class="switch" aria-hidden="true"></i></button>`;
  const first = (shiftName() || session.user.name || '').split(' ')[0];
  const body = (k) => {
    if (k === 'lang') return `<h2>${esc(t('obHello', first))}</h2><p class="lede">${esc(t('obHelloLede'))}</p>
      <p class="block-label">${esc(t('obLang'))}</p>${seg('lang', lang(), [['fr', 'Français'], ['en', 'English']], t('obLang'))}`;
    if (k === 'pic') {
      const cur = (prefs.simNew ? prefs.simNew.avatar : session.user.avatar) || '';
      return `<h2>${esc(t('picTitle'))}</h2><p class="lede">${esc(t('obPicLede'))}</p>
        <div class="pic-grid ob-pics">${Object.entries(MASCOTS).map(([id, m]) => `<button type="button" class="pic-opt${cur === `m:${id}` ? ' on' : ''}" data-pic="m:${id}" aria-pressed="${cur === `m:${id}`}">${mascotImg(id)}<small>${esc(m[lang()] || m.fr)}</small></button>`).join('')}</div>
        <div class="acct-btns pic-more"><label class="btn ghost pic-upload" tabindex="0" role="button">${esc(t('picUpload'))}<input type="file" accept="image/*" id="obFile" hidden></label></div>
        <p class="section-note" id="obMsg" aria-live="polite"></p>`;
    }
    if (k === 'comfort') return `<h2>${esc(t('obComfortT'))}</h2><p class="lede">${esc(t('obComfortLede'))}</p>
      <p class="block-label">${esc(t('prTextSize'))}</p>${seg('text', textSize(), TEXT_SIZES.map(([x]) => [x, t(`prText_${x}`)]), t('prTextSize'))}
      <p class="ob-sample">${esc(t('obTextSample'))}</p>
      <div class="ob-sw">${sw('sound', t('sounds'), prefs.sound !== false && !prefs.calm, t('prSoundSub'))}${sw('calm', t('prCalm'), prefs.calm, t('prCalmSub'))}</div>`;
    if (k === 'notify') return `<h2>${esc(t('obNotifyT'))}</h2><p class="lede">${esc(t('obNotifyLede'))}</p>
      <button type="button" class="btn primary big ob-wide" id="obPush">${HUB_ICO.send}<span>${esc(t('obNotifyGo'))}</span></button><p class="section-note" id="obMsg" aria-live="polite"></p>`;
    return `<img class="tour-cheer ob-cheer" src="icons/rabbit-cheer.svg" alt="" draggable="false"><h2>${esc(t('obTrainT'))}</h2><p class="lede">${esc(t('obTrainLede'))}</p>
      <button type="button" class="btn primary big ob-wide" id="obTrain" data-tap="big"><span>${esc(t('obTrainGo'))}</span>${HUB_ICO.go}</button>`;
  };
  let shown = -1, paintedAt = 0;
  const paint = (focusFirst = false) => {
    const k = steps[i], last = i === steps.length - 1;
    const keep = shown === i ? $('#sheetBody').scrollTop : 0; // même étape (un interrupteur) : on reste où on était
    if (shown !== i) paintedAt = Date.now(); // le garde double toucher ne vaut qu'au changement d'étape
    shown = i;
    openSheet(`<div class="sheet-head ob-head"><p class="eyebrow num">${esc(t('obStep', i + 1, steps.length))}</p>
      <div class="tour-dots ob-dots" aria-hidden="true">${steps.map((_, j) => `<i class="${j <= i ? 'on' : ''}"></i>`).join('')}</div>${body(k)}</div>`, (root) => {
      root.querySelector('.ob-head').addEventListener('click', async (e) => {
        const o = e.target.closest('[data-ob]');
        if (o) {
          for (const b of o.parentElement.querySelectorAll('[data-ob]')) b.setAttribute('aria-checked', String(b === o));
          if (o.dataset.ob === 'lang') { setLang(o.dataset.v); sfx('tap'); paint(); root.querySelector(`[data-ob="lang"][data-v="${o.dataset.v}"]`)?.focus({ preventScroll: true }); }
          else if (o.dataset.ob === 'text') { setTextSize(o.dataset.v); }
          return;
        }
        const w = e.target.closest('[data-obsw]');
        if (w) {
          const on = w.getAttribute('aria-checked') !== 'true';
          if (w.dataset.obsw === 'calm') setCalm(on);
          else { if (prefs.calm && on) setCalm(false); prefs.sound = on; savePrefs(); paintStatic(); if (on) clank('step'); }
          paint(); root.querySelector(`[data-obsw="${w.dataset.obsw}"]`)?.focus({ preventScroll: true });
          return;
        }
        const pic = e.target.closest('[data-pic]');
        if (pic) {
          const v = pic.dataset.pic;
          try { if (prefs.simNew) { prefs.simNew.avatar = v; savePrefs(); } else await updateMe('avatar', { avatar: v }); }
          catch { $('#obMsg').textContent = t('netRetry'); sfx('locked'); return; }
          sfx('save'); buzz('tap'); paintFront();
          for (const b of root.querySelectorAll('.pic-opt')) { const on = b.dataset.pic === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
          const m = MASCOTS[v.slice(2)];
          $('#obMsg').textContent = m ? t('picCheerMascot', m[lang()] || m.fr) : t('picCheer');
          $('#obMsg').classList.add('pic-cheer');
          return;
        }
        if (e.target.closest('#obPush')) {
          const b = e.target.closest('#obPush'); b.disabled = true;
          try { const info = await request('push'); await turnPushOn(info.key); sfx('save'); toast(t('obNotifyOn'), 'ok'); i += 1; if (i >= steps.length) finish(after); else paint(true); }
          catch { b.disabled = false; b.focus({ preventScroll: true }); $('#obMsg').textContent = t('obNotifyNo'); sfx('locked'); }
          return;
        }
        // Directement dans la formation, comme une personne ordinaire de son rôle (pas de 2e premier départ).
        if (e.target.closest('#obTrain')) finish(() => enterFictive(FICTIVE_PEOPLE.find((x) => x.role === (isBoss() ? 'boss' : 'employee') && !x.fresh).email));
      });
      root.querySelector('#obFile')?.addEventListener('change', async (e) => {
        const f = e.target.files?.[0]; if (!f) return;
        try {
          const v = await shrinkPhoto(f);
          if (prefs.simNew) { prefs.simNew.avatar = v; savePrefs(); } else await updateMe('avatar', { avatar: v });
          sfx('save'); paintFront(); $('#obMsg').textContent = t('picCheer'); $('#obMsg').classList.add('pic-cheer');
          for (const b of root.querySelectorAll('.pic-opt')) { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); }
        } catch (err) { $('#obMsg').textContent = t(err?.status !== undefined ? 'netRetry' : 'picBad'); }
      });
      $('#obNext').onclick = () => { if (Date.now() - paintedAt < 450) return; i += 1; if (i >= steps.length) finish(after); else { sfx('step'); paint(true); } }; // un double toucher ne saute pas d'étape
      // Vrai compte : « Passer » mène quand même à la dernière étape, la formation fortement conseillée.
      $('#obSkip').onclick = () => { if (real && steps[i] !== 'train') { i = steps.length - 1; paint(true); } else finish(after); };
      if (focusFirst) requestAnimationFrame(() => root.querySelector('.ob-head h2')?.focus?.({ preventScroll: true }));
    }, k === 'train'
      ? `<button type="button" class="btn ghost" id="obSkip">${esc(t('obLater'))}</button><button type="button" class="btn ghost" id="obNext" hidden></button>`
      : `<button type="button" class="btn ghost" id="obSkip">${esc(t(real && steps.includes('train') ? 'obSkipRest' : 'obSkip'))}</button><button type="button" class="btn primary" id="obNext">${esc(t(last ? 'obDone' : k === 'notify' ? 'obLater' : 'obNext'))}</button>`);
    // « Plus tard » de la formation : la visite de l'accueil, comme avant.
    if (k === 'train') $('#obSkip').onclick = () => finish(startTour);
    const h = $('#sheetBody .ob-head h2'); if (h) h.tabIndex = -1;
    if (keep) $('#sheetBody').scrollTop = keep;
  };
  paint();
}
// Visite guidée de l'accueil : une lumière sur chaque bouton, une phrase, puis un bravo.
function startTour() {
  const key = session.user?.email;
  if (!key || $('#tour')) return;
  // Mode formation, employé : le tutoriel est un quart d'essai complet (propriétaire, 22 déc.).
  if (FICTIVE && !bossWatching() && !isBoss() && !session.user.visitor && !prefs.simNew) { startPractice(); return; }
  if (current !== 'hub') { openHub({ keep: true }); setTimeout(startTour, 450); return; }
  prefs.welcomed = { ...(prefs.welcomed || {}), [key]: true };
  savePrefs();
  // Les étapes de l'accueil, puis on entre dans « Mon compte » pour montrer l'horaire et ce tutoriel.
  // Propriétaire : la visite se fait sur le tableau de bord, une carte à la fois.
  const home = (bossWatching() ? [
    ['#hbMain', 'tourHubProblems'],
    ['#hubBody .hb-today', 'tourHubToday'],
    ['#tabBar [data-tab="reports"]', 'tourHubReports'],
    ['#tabBar [data-tab="team"]', 'tourHubTeam'],
    ['#hubBody .t-method', 'tourHubMethod'],
    ['#hubBody .t-access', 'tourHubAccess'],
  ] : [
    ['#hbMain', 'tourHubMain'],
    ['#hubBody .hb-glance', 'tourHubGlance'],
    ['#hubBody .t-mine', 'tourHubMine'],
    ['#hubBody .t-plan', 'tourHubPlan'],
    ['#hubBody .t-flag', 'tourFlag'],
    ['#hubBody .t-method', 'tourHubMethod'],
  ]).concat([['#hubAccount', 'tourAccount']]).filter(([sel]) => { const el = $(sel); return el && !el.hidden && el.offsetParent; });
  const inside = session.user.visitor ? [] : [
    ...(isBoss() ? [['#acWork', 'tourWork', true]] : []),
    ...(bossWatching() ? [] : [['#acSched', 'tourSched', true]]),
    ['#acPic', 'tourPic', true],
    ['#acTour', 'tourAgain', true],
  ];
  // D10 : au plus 6 étapes. On enlève d'abord ce qui se répète (la photo déjà choisie, « Ton horaire »
  // quand « Mon horaire » est déjà montré), puis le moins utile le premier jour.
  let steps = [...home, ...inside];
  const hasPic = Boolean(prefs.simNew ? prefs.simNew.avatar : session.user.avatar);
  const drop = [...(hasPic ? ['#acPic'] : []), ...(steps.some(([x]) => x === '#hubBody .t-plan') ? ['#acSched'] : []), '#hubBody .t-method', '#hubBody .t-mine', '#hubBody .t-access', '#acWork', '#acSched', '#acPic', '#hubAccount'];
  for (const sel of drop) { if (steps.length <= 6) break; steps = steps.filter(([x]) => x !== sel); }
  const box = document.createElement('div');
  box.id = 'tour';
  box.className = 'tour';
  box.innerHTML = '<div class="tour-hole" aria-hidden="true"></div><div class="tour-tip" role="dialog" aria-modal="true" aria-live="polite" aria-labelledby="tourH"></div>';
  document.body.append(box);
  const hole = box.querySelector('.tour-hole'), tip = box.querySelector('.tour-tip');
  let i = prefs.simNew?.tourStep || 0;
  const sheetOpen = () => !$('#sheet').hidden;
  const end = (then) => {
    if (prefs.simNew && i >= steps.length) { prefs.simNew.tourDone = true; savePrefs(); }
    box.classList.remove('on');
    setTimeout(() => box.remove(), 300);
    removeEventListener('resize', place);
    removeEventListener('scroll', onScroll, true);
    removeEventListener('popstate', leave);
    if (sheetOpen()) closeSheet();
    if (then) setTimeout(then, 380);
  };
  // Retour (Android) ou un lien : on quitte l'accueil, la visite s'arrête (pas de lumière sur un écran vide).
  // Retour sur une étape du compte : la feuille se ferme, la visite aussi (pas de bulle qui pointe dans le vide).
  function leave() { setTimeout(() => { if (box.isConnected && !$('#sheet').classList.contains('open') && (current !== 'hub' || (steps[i]?.[2] && !box.classList.contains('wait')))) end(); }, 80); }
  addEventListener('popstate', leave);
  const hasSched = () => Boolean(mySchedule() && Object.keys(mySchedule()).length);
  const finish = (skipped = false) => {
    if (sheetOpen()) closeSheet();
    { const k = scale(); hole.style.cssText = `left:${k.vw / 2 / k.x}px;top:${k.vh / 2 / k.y}px;width:0;height:0`; } // tout reste sombre derrière le bravo
    tip.className = 'tour-tip done';
    tip.style.cssText = '';
    const need = !hasSched() && !bossWatching();
    const train = false; // plus d'exercices (propriétaire, 20 déc.)
    tip.innerHTML = `<img class="tour-cheer" src="icons/rabbit-cheer.svg" alt="" draggable="false"><h2 id="tourH">${esc(t(skipped ? 'tourSkipTitle' : 'tourDoneTitle'))}</h2><p>${esc(t(need ? 'tourDoneSched' : train ? 'tourDoneTrain' : 'tourDoneText'))}</p>
      <div class="tour-btns"><button type="button" class="btn primary" data-tour="${need ? 'sched' : train ? 'train' : 'end'}">${esc(t(need ? 'tourDoneSchedGo' : train ? 'tourDoneTrainGo' : 'tourDoneGo'))}</button></div>`;
    if (!skipped) { celebrate(); sfx('full'); buzz('plate'); }
    tip.querySelector('[data-tour]').focus({ preventScroll: true });
  };
  // Le texte agrandi zoome toute la page, et Safari et Chrome ne comptent pas ce zoom de la même façon.
  // Au lieu de deviner, on mesure : une boîte cachée de 1000 px dit combien vaut 1 px de « left/top »
  // dans les mesures de l'écran, et une boîte plein écran donne la taille de l'écran dans ces mêmes mesures.
  const probe = document.createElement('div'), full = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:1000px;top:1000px;width:1000px;height:1000px;visibility:hidden;pointer-events:none';
  full.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none';
  box.append(probe, full);
  function scale() {
    const p = probe.getBoundingClientRect(), f = full.getBoundingClientRect();
    return { x: p.left / 1000 || 1, y: p.top / 1000 || 1, w: p.width / 1000 || 1, h: p.height / 1000 || 1, vw: f.width || innerWidth, vh: f.height || innerHeight };
  }
  function place() {
    if (i >= steps.length) return;
    const el = $(steps[i][0]);
    if (!el) return;
    const k = scale();
    const r0 = el.getBoundingClientRect(), pad = 8;
    const r = { left: r0.left / k.x, top: r0.top / k.y, width: r0.width / k.w, height: r0.height / k.h };
    r.bottom = r.top + r.height;
    const innerHeight = k.vh / k.y;
    hole.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px;border-radius:${Math.min(28, r.height / 2 + pad)}px`;
    // La bulle va où il y a de la place (sous la carte, au-dessus, sinon collée en bas de l'écran).
    const th = tip.offsetHeight || 220;
    const roomBelow = innerHeight - r.bottom - pad - 24, roomAbove = r.top - pad - 24;
    const below = th <= roomBelow || (th > roomAbove && roomBelow >= roomAbove);
    const fits = below ? th <= roomBelow : th <= roomAbove;
    // Pas de place (petit écran, gros texte) : on remonte la cible en haut une fois, puis on replace la bulle.
    if (!fits && !place.lifted) { place.lifted = true; el.scrollIntoView({ block: 'start' }); requestAnimationFrame(place); return; }
    tip.style.cssText = !fits ? (roomAbove > roomBelow && r.top > innerHeight / 2 ? `top:${FICTIVE ? 64 : 12}px` : 'bottom:12px') : below ? `top:${r.bottom + pad + 14}px` : `bottom:${innerHeight - r.top + pad + 14}px`;
    tip.dataset.side = !fits ? 'over' : below ? 'below' : 'above';
    const tr0 = tip.getBoundingClientRect(), tr = { left: tr0.left / k.x, width: tr0.width / k.w };
    tip.style.setProperty('--ax', `${Math.min(Math.max(r.left + r.width / 2 - tr.left - 8, 18), tr.width - 34)}px`); // la pointe de la bulle vise le bouton
  }
  const show = () => {
    if (prefs.simNew) { prefs.simNew.tourStep = i; savePrefs(); }
    if (i >= steps.length) { finish(); return; }
    const [sel, k0, inSheet] = steps[i];
    const k = k0 === 'tourHubMain' && $('#hbMain')?.classList.contains('is-empty') ? 'tourHubMainNone' : k0; // pas encore d'horaire
    // Les étapes du compte : la feuille s'ouvre; revenir à l'accueil la referme.
    if (inSheet && !sheetOpen()) { openAccount(); box.classList.add('wait'); setTimeout(() => { box.classList.remove('wait'); show(); }, 480); return; }
    if (!inSheet && sheetOpen()) { closeSheet(); box.classList.add('wait'); setTimeout(() => { box.classList.remove('wait'); show(); }, 400); return; }
    const target = $(sel);
    if (target) { const big = target.offsetHeight > innerHeight * 0.4; target.scrollIntoView({ block: big ? 'start' : 'center' }); if (big) window.scrollBy(0, -70); }
    tip.className = 'tour-tip';
    place.lifted = false;
    tip.innerHTML = `<p class="tour-count">${i + 1} / ${steps.length}</p><h2 id="tourH">${esc(t(`${k}T`))}</h2><p>${esc(t(k))}</p>
      <div class="tour-btns">${k === 'tourPic' // la photo : on la choisit tout de suite, une peluche de préférence
        ? `<button type="button" class="link" data-tour="next">${esc(t('tourLater'))}</button><button type="button" class="btn primary" data-tour="pic">${esc(t('tourPicGo'))}</button>`
        : `<button type="button" class="link" data-tour="skip">${esc(t('tourSkip'))}</button><button type="button" class="btn primary" data-tour="next">${esc(t(i === steps.length - 1 ? 'tourLast' : 'tourNext'))}</button>`}</div>
      <div class="tour-dots">${steps.map((st, j) => `<button type="button" data-tour-go="${j}" class="${j <= i ? 'on' : ''}" aria-label="${esc(t(`${st[1]}T`))}"${j === i ? ' aria-current="step"' : ''}></button>`).join('')}</div>`;
    place();
    // La page peut encore bouger (défilement, barre du bas qui arrive) : on replace la lumière quand ça se calme.
    for (const ms of [120, 350, 700]) setTimeout(() => { if (box.isConnected && !box.classList.contains('wait')) place(); }, ms);
    sfx('step');
    tip.querySelector('.btn[data-tour]').focus({ preventScroll: true });
  };
  box.addEventListener('click', (e) => {
    if (box.classList.contains('wait')) return;
    const go = e.target.closest('[data-tour-go]');
    if (go) { i = Number(go.dataset.tourGo); show(); return; } // sauter directement à une étape
    const b = e.target.closest('[data-tour]');
    const act = b?.dataset.tour || ''; // toucher le fond sombre ne saute plus d'étape
    if (act === 'next') { i += 1; show(); }
    else if (act === 'skip') { i = steps.length; finish(true); }
    else if (act === 'pic') {
      // Le tutoriel s'efface le temps de choisir, puis reprend à l'étape suivante.
      box.classList.add('away');
      let back = false;
      // Retour sans saut : le tutoriel reste caché pendant que « Mon compte » se rouvre, puis réapparaît d'un coup sur l'étape suivante.
      const resume = () => {
        if (back) return; back = true; clearInterval(watch); i += 1;
        const inSheet = steps[i]?.[2];
        setTimeout(() => {
          if (inSheet && !sheetOpen()) openAccount();
          setTimeout(() => { show(); requestAnimationFrame(() => box.classList.remove('away')); }, inSheet ? 520 : 0);
        }, 360);
      };
      closeSheet();
      setTimeout(() => openAvatarPicker({ after: resume }), 320);
      const watch = setInterval(() => { if (!back && !sheetOpen() && !$('#sheet').classList.contains('closing')) resume(); }, 700);
    }
    else if (act === 'end') end();
    else if (act === 'train') end(() => { const c = $('#hubBody .hb-train'); if (c) { c.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' }); c.querySelector('.tn-row:not(.done)')?.focus({ preventScroll: true }); } });
    else if (act === 'sched') end(() => openScheduleSheet({ first: true }));
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') end(); });
  addEventListener('resize', place);
  let scrollRaf = 0;
  const onScroll = () => { if (!scrollRaf) scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; if (box.isConnected) place(); else removeEventListener('scroll', onScroll, true); }); };
  addEventListener('scroll', onScroll, { capture: true, passive: true });
  requestAnimationFrame(() => { box.classList.add('on'); show(); });
}
// ---------- Le quart d'essai (Mode formation, employé) ----------
// Propriétaire (22 déc.) : le tutoriel fait vivre un vrai quart. Au début, quelques bulles montrent
// comment ça marche (ouvrir une tâche, la cocher); ensuite l'employé continue seul, et le lapin
// revient seulement pour 2 « pourquoi » importants (tirés de La méthode). À la fin : Terminer, envoyer,
// puis les autres choses de l'accueil. Rien ne part : c'est le gym pour faire semblant.
const practice = { on: false };
function startPractice() {
  if ($('#tour')) return;
  if (current !== 'hub' && current !== 'checklist') { openHub({ keep: true }); setTimeout(startPractice, 450); return; }
  const key = session.user.email;
  prefs.welcomed = { ...(prefs.welcomed || {}), [key]: true }; savePrefs();
  practice.on = true;
  const box = document.createElement('div');
  box.id = 'tour';
  box.className = 'tour pr-tour';
  box.innerHTML = '<div class="tour-hole" aria-hidden="true"></div><div class="tour-tip pr-tip" role="dialog" aria-live="polite" aria-labelledby="tourH"></div>';
  document.body.append(box);
  const hole = box.querySelector('.tour-hole'), tip = box.querySelector('.tour-tip');
  const probe = document.createElement('div'), full = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:1000px;top:1000px;width:1000px;height:1000px;visibility:hidden;pointer-events:none';
  full.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none';
  box.append(probe, full);
  const scale = () => { const p = probe.getBoundingClientRect(), f = full.getBoundingClientRect(); return { x: p.left / 1000 || 1, y: p.top / 1000 || 1, w: p.width / 1000 || 1, h: p.height / 1000 || 1, vw: f.width || innerWidth, vh: f.height || innerHeight }; };
  const sheetOpen = () => !$('#sheet').hidden;
  const tasks = () => (state?.date ? planTasks() : []);
  const isDone = (it) => Boolean(state?.tasks?.[it.id]?.done || state?.tasks?.[it.id]?.skipped);
  const nextTask = () => tasks().find((it) => !isDone(it));
  const row = (it) => it && $(`#taskList li[data-id="${CSS.escape(it.id)}"]`);
  // 2 conseils au plus (propriétaire, 22 déc. : « simple, droit au but ») : les tâches dont le « pourquoi » compte, après la première (elle sert à apprendre).
  let tipIds = null;
  const pickTips = () => { const list = tasks().filter((it) => it.id !== 'pointage'); tipIds = new Set(list.slice(1).filter((it) => whyOf(it)).slice(0, 2).map((it) => it.id)); };
  const seenTips = new Set();
  let stage = current === 'checklist' && state?.date ? 'punch' : 'hub', target = null, typing = 0, shown = '', opened = false, hubI = 0;
  const HUB = [['#hubBody .t-flag', 'prFlag'], ['#hubBody .t-plan', 'prPlan'], ['#hubBody [data-hub="method"]', 'prMethod'], ['#hubAccount', 'prAcct']];
  function place() {
    if (!target || !target.isConnected) { hole.style.opacity = '0'; return; }
    hole.style.opacity = '';
    const k = scale(), pad = 8, r0 = target.getBoundingClientRect();
    const r = { left: r0.left / k.x, top: r0.top / k.y, width: r0.width / k.w, height: r0.height / k.h }; r.bottom = r.top + r.height;
    const vh = k.vh / k.y;
    hole.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px;border-radius:${Math.min(28, r.height / 2 + pad)}px`;
    const th = tip.offsetHeight || 200, below = vh - r.bottom - pad - 24, above = r.top - pad - 24;
    const side = th <= below ? 'below' : th <= above ? 'above' : 'over';
    tip.style.cssText = side === 'below' ? `top:${r.bottom + pad + 14}px` : side === 'above' ? `bottom:${vh - r.top + pad + 14}px` : (r.top > vh / 2 ? 'top:64px' : 'bottom:12px');
    tip.dataset.side = side;
    const tr0 = tip.getBoundingClientRect(), tr = { left: tr0.left / k.x, width: tr0.width / k.w };
    tip.style.setProperty('--ax', `${Math.min(Math.max(r.left + r.width / 2 - tr.left - 8, 18), tr.width - 34)}px`);
  }
  // Le texte s'écrit comme si le lapin le tapait; un toucher sur la bulle le montre en entier.
  function typeOut(el, text) {
    clearInterval(typing);
    if (reducedMotion()) { el.textContent = text; hush(); return; }
    let n = 0; el.textContent = ''; el.classList.add('typing');
    typing = setInterval(() => { n += text[n] === ' ' ? 2 : 1; el.textContent = text.slice(0, n); if (n >= text.length) { clearInterval(typing); el.classList.remove('typing'); hush(); } }, 22);
  }
  // Le lapin parle pendant que le texte s'écrit, puis finit sa boucle et se tait : chaque boucle finit sur l'image
  // du début, donc rien ne saute. Le ton suit la bulle (propriétaire, 22 déc.) : 1 calme, 2 il explique, 3 joyeux.
  // Pas de vidéo en mouvement réduit ou en économie de données.
  const TONE = { hub: 1, punch: 1, open: 2, check: 1, go: 3, tasks: 2, finish: 3, send: 1, after: 1 };
  const lean = () => reducedMotion() || navigator.connection?.saveData;
  const coach = () => lean() ? '<img src="media/coach.jpg" alt="" draggable="false">'
    : `<video src="media/coach-${TONE[stage] || 1}.mp4" poster="media/coach.jpg" muted playsinline autoplay loop preload="auto" disablepictureinpicture></video>`;
  const hush = () => { const v = tip.querySelector('.pr-bun video'); if (v) v.loop = false; };
  // say(): une bulle. act = 'ok' (bouton Compris), 'next' (Suivant) ou '' (attend un geste sur la page).
  function say(el, kicker, title, text, act = '', extra = '') {
    const sig = `${kicker}|${title}|${text}|${act}`;
    noCue();
    target = el; box.classList.remove('hide'); box.classList.toggle('free', !act);
    if (sig === shown) { place(); return; }
    shown = sig;
    // Le geste demandé doit être à l'écran : on y va avant de le montrer.
    if (el && !act && !sheetOpen()) { const q = el.getBoundingClientRect(); const head = current === 'checklist' && el.closest('#taskList') ? $('#checklist .topbar').getBoundingClientRect().bottom : 60; if (q.top < head + 10 || q.bottom > innerHeight - 90) { el.style.scrollMarginTop = `${head + 14}px`; el.scrollIntoView({ block: head > 60 ? 'start' : 'center' }); } }
    tip.className = 'tour-tip pr-tip';
    tip.innerHTML = `<div class="pr-coach" aria-hidden="true"><span class="pr-bun">${coach()}</span></div>
      <p class="pr-kick">${esc(kicker)}</p><h2 id="tourH">${esc(title)}</h2><p class="pr-say"></p>${extra}
      <div class="tour-btns"><button type="button" class="link" data-pr="skip">${esc(t('prSkip'))}</button>${act ? `<button type="button" class="btn primary" data-pr="${act}">${esc(t(act === 'ok' ? 'prOk' : 'tourNext'))}</button>` : ''}</div>`;
    typeOut(tip.querySelector('.pr-say'), text);
    place(); for (const ms of [120, 350, 700]) setTimeout(() => { if (box.isConnected) place(); }, ms);
    sfx('step');
  }
  const quiet = () => { target = null; shown = ''; box.classList.add('hide'); };
  // La barre-guide (propriétaire, 22 déc. : « très clair quand défiler, et toucher les boutons des étapes »).
  // Une seule consigne à la fois : le prochain geste. S'il est hors de l'écran, elle dit de défiler (et un
  // toucher sur la barre y va). Dans une feuille, elle a sa propre place au-dessus des boutons : rien de caché.
  const cueEl = document.createElement('button');
  cueEl.type = 'button'; cueEl.className = 'pr-cue';
  cueEl.innerHTML = '<i aria-hidden="true"></i><span role="status"></span>';
  let cueTo = null;
  cueEl.addEventListener('click', () => {
    if (!cueTo) return;
    const inList = !sheetOpen(); // dans la liste : juste sous l'en-tête, jamais caché derrière
    if (inList) cueTo.style.scrollMarginTop = `${($('#checklist .topbar')?.getBoundingClientRect().bottom || 0) + 14}px`;
    cueTo.scrollIntoView({ block: inList ? 'start' : 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
  });
  const mark = (el) => { for (const o of document.querySelectorAll('.pr-next')) if (o !== el) o.classList.remove('pr-next'); el?.classList.add('pr-next'); };
  const noCue = () => { cueTo = null; mark(null); cueEl.remove(); };
  function cue(el, inView, below, above) {
    const sheet = sheetOpen(), home = sheet ? $('#sheet') : document.body;
    if (cueEl.parentElement !== home) { if (sheet) home.insertBefore(cueEl, $('#sheetFoot')); else home.append(cueEl); }
    cueEl.classList.toggle('in-sheet', sheet);
    let dir = '';
    if (el) {
      const q = el.getBoundingClientRect();
      const top = sheet ? $('#sheetBody').getBoundingClientRect().top : ($('#checklist .topbar')?.getBoundingClientRect().bottom || 0);
      const bottom = sheet ? $('#sheetBody').getBoundingClientRect().bottom : cueEl.getBoundingClientRect().top;
      const need = Math.min(q.height, (bottom - top) * 0.6); // le bouton doit être vu en entier (ou presque, s'il est très grand)
      dir = q.top + need > bottom + 4 ? 'down' : q.bottom - need < top - 4 ? 'up' : '';
    }
    cueTo = el; mark(el);
    cueEl.dataset.dir = dir;
    const text = dir === 'down' ? below : dir === 'up' ? above : inView, sp = cueEl.querySelector('span');
    if (sp.textContent !== text) sp.textContent = text;
    document.body.style.setProperty('--cue-h', `${cueEl.offsetHeight}px`); // le message « Annuler » se place au-dessus
  }
  function cueSheet() {
    const root = $('#sheetBody'), save = $('#flagSave');
    if (save) { // le formulaire « Signaler »
      const cat = root.querySelector('[data-cat]'), picked = root.querySelector('[data-cat][aria-pressed="true"]');
      if (!picked) return cue(cat, t('prCueCat'), t('prCueCat'), t('prCueCat'));
      return cue(save, ...Array(3).fill(t(save.disabled ? 'prCueText' : 'prCueSave', save.textContent.trim())));
    }
    const steps = [...root.querySelectorAll('[data-step]')], reasons = root.querySelector('.reasons');
    if (reasons) {
      if (reasons.querySelector('[aria-pressed="true"]')) return cue(null, t('prCueClose'));
      return cue(reasons, t('prCueReason'), t('prCueReasonDown'), t('prCueReasonDown'));
    }
    if (!steps.length) return noCue();
    const i = steps.findIndex((b) => b.getAttribute('aria-pressed') !== 'true');
    if (i < 0) { if ($('.fx-stage')) return noCue(); return cue(null, t('prCueClose')); } // la petite scène de fin joue : elle ferme toute seule
    return cue(steps[i], t('prCueStep', i + 1, steps.length), t('prCueStepDown', i + 1), t('prCueStepUp', i + 1));
  }
  const cueList = (nx) => cue(row(nx), t('prCueNext', nx.title), t('prCueNextDown', nx.title), t('prCueNextUp', nx.title));
  const bar = () => { const all = tasks(), n = all.filter(isDone).length; return all.length ? `<div class="pr-bar" aria-hidden="true"><i style="width:${Math.round((100 * n) / all.length)}%"></i></div><p class="pr-count num">${esc(t('prCount', n, all.length))}</p>` : ''; };
  function tick() {
    if (!box.isConnected) return;
    if (!FICTIVE) { end(); return; }
    if (sheetOpen()) { if (stage === 'open') opened = true; quiet(); cueSheet(); return; } // un panneau ouvert : la barre-guide prend le relais
    if ($('#momentAllDone')?.classList.contains('on')) { noCue(); return quiet(); } // le bravo « tout est coché » d'abord
    if (stage === 'hub') {
      if (current === 'checklist' && state?.date) { stage = 'punch'; return tick(); }
      if (current !== 'hub') { noCue(); return quiet(); }
      const el = $('#hbMain [data-hub="start"]') || $('#hbMain');
      return say(el, t('prKickStart'), t('prHubT'), t('prHub'));
    }
    if (['punch', 'open', 'check', 'go', 'tasks'].includes(stage) && current !== 'checklist') { noCue(); return quiet(); } // il est sorti de sa liste : on attend qu'il revienne
    if (!tipIds && state?.date) pickTips();
    const nx = nextTask();
    if (stage === 'punch') {
      const p = tasks().find((it) => it.id === 'pointage');
      if (!p || isDone(p)) { stage = 'open'; return tick(); }
      return say(row(p)?.querySelector('.check'), t('prKickStart'), t('prPunchT'), t('prPunch'));
    }
    if (stage === 'open') {
      if (!nx) { stage = 'finish'; return tick(); }
      if (!opened) check.first = nx.id; // la tâche ouverte, même si ses étapes l'ont déjà cochée
      if (opened) { stage = 'check'; return tick(); }
      return say(row(nx)?.querySelector('.task-main'), t('prKickStart'), t('prOpenT'), t('prOpen', nx.title));
    }
    if (stage === 'check') {
      const first = tasks().find((it) => it.id === check.first) || nx;
      if (!first || isDone(first)) { stage = 'go'; return tick(); }
      return say(row(first)?.querySelector('.check'), t('prKickStart'), t('prCheckT'), t('prCheck'));
    }
    if (stage === 'go') return say(row(nx) || $('#taskList'), t('prKickGo'), t('prGoT'), t('prGo'), 'ok', bar());
    if (stage === 'tasks') {
      if (!nx) { stage = 'finish'; return tick(); }
      if (tipIds.has(nx.id) && !seenTips.has(nx.id)) {
        const el = row(nx); if (el && !el.dataset.prSeen) { el.dataset.prSeen = '1'; el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' }); }
        return say(el, t('prKickWhy'), nx.title, whyOf(nx).replace(/\*\*/g, ''), 'ok', bar());
      }
      quiet(); return cueList(nx);
    }
    if (stage === 'finish') {
      if (current === 'finish') { stage = 'send'; return tick(); }
      if (current !== 'checklist') { noCue(); return quiet(); }
      return say($('#finishBtn'), t('prKickEnd'), t('prFinishT'), t('prFinish', t('finishReady').replace(/^✓\s*/, '')));
    }
    if (stage === 'send') {
      if (current === 'sent' || (current === 'hub' && hist.recent?.length)) { stage = 'after'; return tick(); }
      if (current !== 'finish') { noCue(); return quiet(); }
      return say($('#sendBtn'), t('prKickEnd'), t('prSendT'), t('prSend', t('saveShift')));
    }
    if (stage === 'after') {
      if (current !== 'hub') { noCue(); return quiet(); }
      while (hubI < HUB.length && !($(HUB[hubI][0])?.offsetParent)) hubI += 1;
      if (hubI >= HUB.length) { stage = 'done'; return tick(); }
      const [sel, k] = HUB[hubI];
      const el = $(sel); if (el && !el.dataset.prSeen) { el.dataset.prSeen = '1'; el.scrollIntoView({ block: 'center' }); }
      return say(el, t('prKickMore'), t(`${k}T`), t(k), 'next');
    }
    if (stage === 'done' && !box.classList.contains('fin')) {
      box.classList.add('fin'); box.classList.remove('hide', 'free'); target = null;
      { const k = scale(); hole.style.cssText = `left:${k.vw / 2 / k.x}px;top:${k.vh / 2 / k.y}px;width:0;height:0`; }
      tip.className = 'tour-tip done pr-tip'; tip.style.cssText = '';
      tip.innerHTML = `<img class="tour-cheer" src="icons/rabbit-cheer.svg" alt="" draggable="false"><h2 id="tourH">${esc(t('prDoneT'))}</h2><p>${esc(t('prDone'))}</p>
        <div class="tour-btns"><button type="button" class="btn primary" data-pr="end">${esc(t('tourDoneGo'))}</button></div>`;
      celebrate(); sfx('full'); buzz('plate');
      tip.querySelector('[data-pr]').focus({ preventScroll: true });
    }
  }
  const check = {};
  function end() {
    practice.on = false; noCue(); clearInterval(loop); clearInterval(typing);
    box.classList.remove('on'); setTimeout(() => box.remove(), 300);
    removeEventListener('resize', place); removeEventListener('scroll', onScroll, true);
    for (const el of document.querySelectorAll('[data-pr-seen]')) delete el.dataset.prSeen;
    if (current === 'checklist') renderChecklist();
  }
  box.addEventListener('click', (e) => {
    const say = e.target.closest('.pr-say.typing'); if (say) { clearInterval(typing); say.classList.remove('typing'); say.textContent = shown.split('|')[2]; hush(); return; }
    const b = e.target.closest('[data-pr]'); if (!b) return;
    const act = b.dataset.pr;
    if (act === 'skip' || act === 'end') { end(); return; }
    if (stage === 'go') stage = 'tasks';
    else if (stage === 'tasks') { const nx = nextTask(); if (nx) seenTips.add(nx.id); }
    else if (stage === 'after') hubI += 1;
    shown = ''; tick();
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') end(); });
  let scrollRaf = 0;
  const onScroll = () => { if (!scrollRaf) scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; if (box.isConnected) { place(); if (cueEl.isConnected) tick(); } }); };
  addEventListener('resize', place); addEventListener('scroll', onScroll, { capture: true, passive: true });
  const loop = setInterval(tick, 350);
  requestAnimationFrame(() => { box.classList.add('on'); tick(); });
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-tour-open]')) { closeSheet(); setTimeout(startTour, 360); } });
// Carte « Mon horaire » en haut de Mes shifts.
function schedCard({ bare = false } = {}) {
  const sc = mySchedule();
  const days = WEEKDAYS[lang()];
  const ti = dowOf(todayISO());
  if (!sc || !Object.keys(sc).length) {
    return `<div class="sched-card empty"><div><b>${t('schedTitle')}</b><p>${t('schedEmpty')}</p></div><button type="button" class="btn primary" data-sched>${t('schedSet')}</button></div>`;
  }
  const tp = todaySched();
  return `<div class="sched-card">${bare ? '' : `<div class="sch-top"><b>${t('schedTitle')}</b><button type="button" class="link" data-sched>${t('schedEdit')}</button></div>`}
    <div class="sch-week">${days.map((d, i) => `<span class="sch-pill${i === ti ? ' today' : ''}${sc[i] ? ' on' : ''}"><small>${esc(cap(d).slice(0, 3))}</small><b>${sc[i] ? schedShort(sc[i]) : '–'}</b></span>`).join('')}</div>
    ${bare ? '' : `<p class="sch-today">${tp ? esc(t('schedTodayIs', f(toMin(tp.start)), f(toMin(tp.end)))) : esc(t('schedTodayOff'))}</p>`}</div>`;
}
document.addEventListener('click', (ev) => { if (ev.target.closest('[data-sched]')) openScheduleSheet(); });
// Les deux cartes sous « Mon horaire » : Bons trucs (jaune) et Aperçu du gym (vert).
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-hlink]');
  if (!b) return;
  ap.modeSet = true;
  if (b.dataset.hlink === 'tips') { ap.mode = 'tips'; ap.tab = 'tips'; } else { ap.mode = 'overview'; ap.tab = 'day'; prefs.apTab = 'day'; savePrefs(); }
  openApercu();
});
// Un jour prévu à l'horaire : le quart part tout seul, avec les bonnes heures.
// Un quart d'aujourd'hui où rien n'est coché suit l'horaire : des heures restées d'avant
// (ex. un soir choisi sur l'ancienne page) ne restent pas collées.
function dropStaleShift() {
  if (prefs.simShift || training()) return; // formation : le quart commence « maintenant », pas à l'heure de l'horaire
  const tp = todaySched();
  if (!state || state.date !== todayISO() || !tp?.start) return;
  if (tp.start === state.start && tp.end === state.end && state.name === shiftName()) return;
  // Le pointage seul ne compte pas : avant l'heure, rien n'a vraiment commencé.
  if (Object.entries(state.tasks || {}).some(([id, x]) => x.done && id !== 'pointage') || state.flags?.length) return;
  state = null; save();
}
function startScheduled(p, { simulation = false, quiet = false } = {}) {
  state = {
    name: shiftName(),
    supervisor: '',
    date: p.date || todayISO(),
    simulation,
    start: p.start,
    end: p.end,
    shift: detectShift(p.start, p.end),
    special: p.special || '',
    tasks: {},
    flags: [],
    notes: '',
    view: 'time',
    createdAt: new Date().toISOString(),
  };
  save();
  if (quiet) { paintStatic(); return; }
  window.history.replaceState(history.state, '', location.pathname);
  openChecklist();
}

function pickPreset(id) {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) return;
  $('#fStart').value = p.start;
  $('#fEnd').value = p.end;
  manualShift = null;
  const row = $('#timeRow');
  row.classList.remove('filled');
  void row.offsetWidth; // relance l'animation
  row.classList.add('filled');
  updatePreview();
}

function setupScreen({ next = null } = {}) {
  setupNext = next;
  // Le matin, on propose le quart de jour; l'après-midi, celui du soir.
  // Chaque téléphone retient les dernières heures choisies pour chacun.
  const defShift = new Date().getHours() < 12 ? 1 : 2;
  const last = prefs.lastTimes?.[defShift];
  $('#fName').value = session.user?.name || prefs.name;
  $('#nameField').hidden = Boolean(session.user);
  paintAccount();
  $('#fDate').value = todayISO();
  $('#fDate').hidden = true;
  $('#dateChange').hidden = false;
  const planned = todaySched();
  $('#fStart').value = planned?.start || last?.start || SHIFTS[defShift].start;
  $('#fEnd').value = planned?.end || last?.end || SHIFTS[defShift].end;
  if (next) { $('#fDate').value = next.date; $('#fStart').value = next.start; $('#fEnd').value = next.end; }
  showHours(false);
  renderPresets();
  paintDate();
  paintEditToday();
  $('#editToday').hidden = true; // page « heures » seulement : pas de raccourci vers l'ancien quart
  paintSetupSched();
  manualShift = null;
  setTimeout(paintInstallTip, 0); // après show('setup')
  editing = false;
  paintStatic();
  updatePreview();
  show('setup');
}

function currentShift() {
  const s = $('#fStart').value;
  const e = $('#fEnd').value;
  return manualShift || (s && e ? detectShift(s, e) : 1);
}

// Aperçu du plan : ce qui attend l'employé, sans jargon de règles.
function updatePreview() {
  const s = $('#fStart').value;
  const e = $('#fEnd').value;
  const date = $('#fDate').value;
  const preset = syncPresets();
  paintDate();
  if (!s || !e || !date) { $('#preview').innerHTML = ''; return; }
  const shift = currentShift();
  const p = buildPlan({ shift, date, start: s, end: e, lang: lang() });
  const d = p.day;
  const facts = [
    `<span class="fact"><b>${esc(p.weekdayName)}</b></span>`,
    `<span class="fact num">${esc(fmtDuration(p.totals.presence, lang()))}</span>`,
    `<span class="fact">${t('zoneDeep')} <b>${d.zones[shift]}</b></span>`,
  ];
  if (shift === 2) {
    facts.push(`<span class="fact">${d.surfaces === 'miroirs' ? `${t('mirrorsZone')} <b>${d.zones.third}</b>` : esc(t(d.surfaces === 'tuiles' ? 'tiles' : 'inspection'))}</span>`);
    if (d.walls) facts.push(`<span class="fact">${t('walls')}</span>`);
  }
  facts.push(`<span class="fact"><b>${p.items.filter((i) => i.kind === 'task').length}</b> ${t('tasks')}</span>`);
  // Le choix matin/soir n'est offert que pour des heures inhabituelles.
  const other = SHIFTS[shift === 1 ? 2 : 1][lang()].name;
  $('#preview').innerHTML = `
    <div class="top"><b>${esc(p.shiftName)}</b></div>
    <div class="facts">${facts.join('')}</div>
    ${preset ? '' : `<button type="button" class="link" id="swapShift">${esc(t('switchTo', other))}</button>`}`;
  const sw = $('#swapShift');
  if (sw) sw.onclick = () => { manualShift = shift === 1 ? 2 : 1; updatePreview(); };
}
$('#setupForm').addEventListener('input', (ev) => {
  if (ev.target.id === 'fStart' || ev.target.id === 'fEnd') manualShift = null;
  updatePreview();
});

$('#setupForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const name = session.user ? shiftName() : $('#fName').value.trim();
  if (!name) { $('#fName').focus(); return; }
  if (!$('#fStart').value || !$('#fEnd').value || !$('#fDate').value) return;
  prefs.name = name;
  prefs.lastTimes = { ...prefs.lastTimes, [currentShift()]: { start: $('#fStart').value, end: $('#fEnd').value } };
  savePrefs();
  const keep = editing && state ? { tasks: state.tasks, flags: state.flags, notes: state.notes, view: state.view } : {};
  state = {
    name,
    supervisor: '',
    date: $('#fDate').value,
    start: $('#fStart').value,
    end: $('#fEnd').value,
    shift: currentShift(),
    tasks: {},
    flags: [],
    notes: '',
    view: 'time',
    createdAt: new Date().toISOString(),
    ...keep,
  };
  editing = false;
  save();
  window.history.replaceState(history.state, '', location.pathname);
  openChecklist();
});

// ---------- 2. Checklist ----------
// Le quart a-t-il commencé (l'heure du début est passée)? Le pointage attend ce moment.
// Avant le début (et sans pointage), aucun chiffre de tâches : rien à compter encore.
const counting = () => Boolean(state); // les chiffres se montrent toujours (le quart s'ouvre quand on veut)
const shiftStarted = () => Boolean(state) && Date.now() >= new Date(`${state.date}T${state.start}`).getTime();
// Le mot laissé par le quart d'avant (2 derniers jours), en haut des tâches.
let handoff = null;
async function loadHandoff() {
  if (!state) return;
  const { shifts } = await loadRecent(12).catch(() => ({ shifts: [] }));
  const mine = (s) => s.date === state.date && s.shift === state.shift && (isMine(s) || s.name === state.name);
  const h = shifts.find((s) => s.handoff && !mine(s) && s.date >= addDays(state.date, -2) && s.date <= state.date);
  handoff = h ? { text: h.handoff, by: h.name, date: h.date } : null;
  if (current === 'checklist') renderChecklist();
}
function openChecklist() {
  if (bossWatching()) { openHistory({ team: true }); return; }
  paintStatic();
  loadHandoff();
  // « Avec toi » dans la liste aussi : qui travaille en même temps (chargé une fois).
  if (session.user && accounts() && !boss.teamLoaded) loadTeamView(addDays(mondayOf(todayISO()), -7), addDays(mondayOf(todayISO()), 13)).then(() => { if (current === 'checklist') renderChecklist(); });
  plan = shiftPlan(state);
  setTimeout(() => { // seulement si la tâche est cachée plus bas : sinon le titre « Tes tâches » glisse sous l'en-tête
    const el = document.querySelector('#taskList .task.current, #taskList .task:not(.done)');
    const r = el?.getBoundingClientRect(), top = document.querySelector('#checklist .topbar')?.getBoundingClientRect().bottom || 0;
    if (r && (r.bottom > innerHeight - 110 || r.top < top)) { el.style.scrollMarginTop = `${Math.round(top) + 56}px`; el.style.scrollMarginBottom = '120px'; el.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }); }
  }, current === 'checklist' ? 0 : 450);
  renderChecklist();
  show('checklist');
}

const entry = (id) => state.tasks[id] || (state.tasks[id] = {});
const planTasks = () => plan.items.filter((it) => it.kind === 'task');
const findTask = (id) => [...planTasks(), ...plan.overflow].find((x) => x.id === id);
const allDone = () => planTasks().every((x) => state.tasks[x.id]?.done);

function nowMinutes() {
  if (!state || state.date !== todayISO()) return null;
  const d = new Date();
  let m = d.getHours() * 60 + d.getMinutes();
  if (m < plan.start && plan.end > 1440) m += 1440;
  return m;
}

// Chaque type de tâche a la couleur d'un disque olympique (rouge, bleu, jaune, vert…).
const PLATE = { accueil: 'r', fermeture: 'r', buanderie: 'b', spinning: 'b', dechets: 'y', gym: 'g', zone: 'g', surfaces: 'g', cardio: 'w', muscu: 'w', bureaux: 'k' };
const plateOf = (it) => PLATE[it?.area] || 'k';
const icon = (it) => `<span class="t-icon${state?.tasks?.[it.id]?.done ? '' : ' alive'}" data-plate="${plateOf(it)}" style="--pc:var(--plate-${plateOf(it)})" aria-hidden="true">${it.auto ? illustration('pointage') : illustration(it.photo) || (it.special || it.assigned ? HUB_ICO.misc.replace('<svg ', '<svg class="misc-ico" ') : '')}</span>`;

// Une seule tâche « En cours » à la fois : la tâche du déroulement d'abord, une tâche spéciale seulement si rien d'autre.
function nowTaskId(now) {
  if (now === null) return null;
  const hit = planTasks().filter((x) => x.start <= now && now < x.end);
  return (hit.find((x) => !x.special && !x.assigned) || hit[0])?.id ?? null;
}
function taskRow(it, { extra = false } = {}) {
  const e = state.tasks[it.id] || {};
  const now = nowMinutes();
  const isNow = !extra && it.id === nowTaskId(now);
  const punch = it.id === 'pointage';
  const cls = ['task', e.done && 'done', e.skipped && !e.done && 'skipped', isNow && 'current', punch && 'punch', punch && !e.done && 'alive', punch && justPunched && 'stamp'].filter(Boolean).join(' ');
  const tags = [];
  if (isNow) tags.push(`<span class="tag now">${t('now')}</span>`);
  for (const r of it.reminders || []) tags.push(`<span class="tag time">${f(r.at)} · ${esc(r.label)}</span>`);
  if (e.skipped && !e.done) tags.push(`<span class="tag bad">${t('notDone')}${e.reason ? ` · ${esc(SKIP_REASONS[e.reason]?.[lang()] || e.reason)}` : ''}</span>`);
  if (!e.done && e.steps?.length) tags.push(`<span class="tag note num">${Math.min(e.steps.length, it.steps.length)}/${it.steps.length} ${t('stepsShort')}</span>`);
  if (e.remark) tags.push(`<span class="tag note">${t('remark')}</span>`);
  const time = extra
    ? `<span class="t-time num">+<small>${it.minutes} min</small></span>`
    : `<span class="t-time num">${f(it.start)}<small>${it.auto ? '' : `${it.minutes} min`}</small></span>`;
  return `<li class="${cls}" data-id="${esc(it.id)}">
    <span class="swipe-under" aria-hidden="true">✓</span>
    <div class="task-inner">
      <button class="task-main" data-act="open">
        ${time}
        ${icon(it)}
        <span class="t-body">
          <span class="t-title">${esc(it.title)}</span>
          ${it.summary ? `<span class="t-sum">${esc(it.summary)}</span>` : ''}
          ${tags.length ? `<span class="tags">${tags.join('')}</span>` : ''}
          ${!e.done && !punch && !it.auto ? `<span class="t-more">${esc(t('seeDetails'))}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></span>` : ''}
        </span>
      </button>
      ${`<button class="check" data-act="toggle" aria-pressed="${Boolean(e.done)}" aria-label="${esc(it.title)}"><i>${e.skipped && !e.done ? '✕' : '✓'}</i></button>`}
    </div>
  </li>`;
}

function breakRow(it) {
  if (it.kind === 'slack') {
    return `<li class="break slack" data-key="b-${it.start}"><span class="ico num">${f(it.start)}</span><span><b>${esc(it.title)}</b><br><small>${esc(it.summary)}</small></span><span class="t num">${it.minutes} min</span></li>`;
  }
  const sub = it.kind === 'meal' ? t('unpaidMeal') : t('paidBreak');
  const rem = (it.reminders || []).map((r) => `<br><small>${f(r.at)} · ${esc(r.label)}</small>`).join('');
  return `<li class="break"><span class="ico num">${f(it.start)}</span><span><b>${esc(it.title)}</b> <small>· ${sub}</small>${rem}</span><span class="t num">${it.minutes} min</span></li>`;
}

// La barre : chaque tâche finie charge un disque de sa couleur, à gauche puis à
// droite, comme au gym. Barre pleine = quart fini.
let landId = null; // la tâche qui vient d'être cochée : son disque arrive en glissant
let liftNext = false;
// Les étapes forment un casse-tête : la scène de la tâche, un morceau par étape (remplace l'haltère).
const PZ_TINT = { r: '#1f5cc4', b: '#1f5cc4', y: '#e0a800', g: '#1d8a4a', w: '#6f8396', k: '#4a5a6a' };
const taskPuzzle = (it, done, land = -1) => puzzleHTML({ uid: it.id, art: illustration(it.auto ? 'pointage' : it.photo), n: it.steps.length, done, land, tint: PZ_TINT[plateOf(it)] || '#1f5cc4', label: t('pzLabel', done, it.steps.length) });
const soundOn = () => prefs.sound !== false && !prefs.calm; // le mode calme coupe tous les sons
const sfx = (name, opts) => { if (soundOn()) fxSound(name, opts); };
// Le son d'un toucher suit l'importance du bouton : l'action principale sonne plus riche, un lien ou un onglet à peine.
const TAP_BIG = ':is(.btn.primary, .pool-cta, .gl-cta, .hb-cta, [data-tap="big"]):not([data-close-sheet], .danger)'; // fermer ou effacer : jamais le gros son
const TAP_SOFT = 'a[href], summary, .link, .chip, [role="tab"], .tb-item, [role="switch"], [aria-pressed], .btn.small, .icon-btn, [data-tap="soft"]';
document.addEventListener('click', (ev) => {
  const el = soundOn() && ev.target.closest('button, [role="button"], a[href], summary, [data-act]');
  if (el) clickTap(soundOn, el.matches(TAP_BIG) ? 'tapBig' : el.matches(TAP_SOFT) ? 'tapSoft' : 'tap');
}, true);
// iPhone : par défaut, le bouton silencieux coupe les sons et la musique de l'employé continue.
// « Sons même en silencieux » (Menu) : les sons jouent quand même (la musique peut s'arrêter).
function applyAudioSession() { try { if (navigator.audioSession) navigator.audioSession.type = prefs.soundSilent ? 'playback' : 'ambient'; } catch { /* ignore */ } }
applyAudioSession();
let glass = null;
// Le pointage : un vrai « clac » (tampon doré, éclats, son) et il remplit le verre plus que les autres.
let justPunched = false;
const PUNCH_W = 3; // le pointage vaut trois tâches dans le verre
function punchIn(manual = false) {
  state.tasks.pointage = { done: true, doneAt: new Date().toISOString(), ...(manual ? { manual: true } : {}) };
  save();
  justPunched = true;
  landId = 'pointage';
  renderChecklist();
  justPunched = false;
  flipbookPunch(document.querySelector('#taskList [data-id="pointage"] .t-icon')); // la carte entre dans l'horloge et ressort poinçonnée
  setTimeout(() => { sfx('punch'); buzz('plate'); celebrate(); }, 250);
}
function renderTimeline() {
  const tasks = planTasks();
  const done = tasks.filter((it) => state.tasks[it.id]?.done).length;
  const box = $('#timeline');
  if (!glass || !box.querySelector('.glass')) {
    glass = mountGlass(box);
    box.insertAdjacentHTML('beforeend', '<div class="glass-count"><b class="num"></b><span></span></div>');
  }
  box.querySelector('.glass-count').hidden = !counting();
  box.querySelector('.glass-count b').textContent = `${done}/${tasks.length}`;
  box.querySelector('.glass-count span').textContent = t('tasks');
  const w = (it) => (it.id === 'pointage' ? PUNCH_W : 1);
  const total = tasks.reduce((a, it) => a + w(it), 0);
  glass.set(total ? tasks.filter((it) => state.tasks[it.id]?.done).reduce((a, it) => a + w(it), 0) / total : 0, { pour: Boolean(landId) });
  box.setAttribute('aria-label', t('barLabel', done, tasks.length));
  box.classList.toggle('full', tasks.length > 0 && done === tasks.length);
  if (liftNext && !reducedMotion()) { box.classList.remove('lift'); void box.offsetWidth; box.classList.add('lift'); }
  landId = null;
  liftNext = false;
}

// Le son du disque qui tombe sur la barre (court, discret; coupé dans le Menu).
function clank(kind = 'plate') {
  if (kind === 'step') sfx('step');
  else if (kind === 'lift') sfx('save');
  else sfx('check', { level: 0.15 });
}
function buzz(kind) {
  try { navigator.vibrate?.(kind === 'step' ? 8 : kind === 'lift' ? [20, 40, 20, 40, 60] : [10, 40, 22]); } catch { /* iPhone : pas de vibration */ }
}

// Carte « En cours » : ce qu'il faut faire maintenant, en un toucher.
function renderNow() {
  const now = nowMinutes();
  const box = $('#nowCard');
  if (now === null) { box.innerHTML = ''; return; }
  const quiet = (msg) => `<div class="now-card quiet">${esc(msg)}</div>`;
  if (now < plan.start) { box.innerHTML = quiet(t('startsAt', f(plan.start))); return; }
  if (now >= plan.end) { box.innerHTML = quiet(t('over')); return; }
  const open = (it) => it.kind === 'task' && !state.tasks[it.id]?.done && !state.tasks[it.id]?.skipped;
  // « En cours » = ce qu'on fait vraiment : la première tâche pas encore cochée dont l'heure est arrivée,
  // même en retard. Tout est à jour : ce que l'horaire prévoit maintenant (ou la suivante, si on est en avance).
  const sched = plan.items.find((it) => it.start <= now && now < it.end);
  let cur = plan.items.find((it) => open(it) && it.start <= now);
  if (!cur) {
    if (sched && sched.kind !== 'task') cur = sched; // la pause, à son heure
    else cur = plan.items.find((it) => open(it) && (!sched || it.start >= sched.start)) || plan.items.find(open);
  }
  if (!cur) { box.innerHTML = quiet(t('allDone')); return; }
  const nextIt = plan.items.find((it) => it !== cur && it.start >= cur.start && open(it));
  const next = nextIt ? `<div class="next"><span>${t('next')}</span><b>${esc(nextIt.title)}</b></div>` : '';
  const catchUp = '';
  const late = cur.kind === 'task' && cur.end < now ? now - cur.end : 0;
  const remain = late >= 5 ? `<span class="now-late">${esc(t('nowLate', fmtDuration(late, lang())))}</span>` : '';
  const bar = '';
  if (cur.kind !== 'task') {
    box.innerHTML = `<div class="now-card"><div class="now-head"><span class="live">${t('now')}</span>${remain}</div>
      <h2>${esc(cur.kind === 'slack' ? cur.title : t('breakNow'))}</h2>${bar}${next}${catchUp}</div>`;
    return;
  }
  const e = state.tasks[cur.id] || {};
  const np = plateOf(cur) === 'r' ? 'b' : plateOf(cur); // jamais de grande carte rouge : le rouge veut dire « problème »
  box.innerHTML = `<div class="now-card" data-plate="${np}" style="--pc:var(--plate-${np})"><div class="now-head"><span class="live">${t('now')}</span>${remain}</div>
    <div class="now-main alive">${icon(cur)}<div><h2>${esc(cur.title)}</h2>${cur.summary ? `<p class="sum">${esc(cur.summary)}</p>` : ''}</div></div>
    ${bar}
    <div class="acts" data-id="${esc(cur.id)}">
      <button class="btn ${e.done ? 'ghost' : 'primary'} small" data-act="toggle">${e.done ? '✓ ' : ''}${t('markDone')}</button>
      <button class="btn ghost small" data-act="open">${t('seeDetails')}</button>
    </div>${next}${catchUp}</div>`;
}

function renderChecklist() {
  const lock = shiftLocked();
  // Le pointage se coche seulement à l'heure du début du quart (pas avant, même si le quart est ouvert).
  $('#checklist').classList.toggle('locked', Boolean(lock));
  let note = $('#lockNote');
  if (!note) { note = document.createElement('p'); note.id = 'lockNote'; note.className = 'ov-note lock-note'; $('#taskList').before(note); }
  note.hidden = !lock;
  if (lock) note.textContent = `${t('ovFuture')} ${t('ovLocked', countdown(lock))}.`;
  let hn = $('#handoffNote');
  if (!hn) { hn = document.createElement('div'); hn.id = 'handoffNote'; hn.className = 'handoff-note'; note.after(hn); }
  hn.hidden = !handoff;
  if (handoff) hn.innerHTML = `<small>${esc(t('handoffFrom', handoff.by.split(' ')[0]))}</small><p>${esc(handoff.text)}</p>`;
  let cn = $('#crewNote');
  if (!cn) { cn = document.createElement('div'); cn.id = 'crewNote'; hn.after(cn); }
  const crewHTML = state?.date ? crewLine({ date: state.date, start: state.start, end: state.end }) : '';
  cn.hidden = !crewHTML;
  if (cn.innerHTML !== crewHTML) cn.innerHTML = crewHTML.replace('class="hb-crew"', 'class="hb-crew on-light"');
  const tasks = planTasks();
  const done = tasks.filter((x) => state.tasks[x.id]?.done).length;
  const d = plan.day;

  $('#cEyebrow').textContent = `${SHIFTS[plan.shift][lang()].short} · ${dayMonth(state.date)}`;
  $('#cTitle').textContent = state.name;
  $('#rangeLabel').textContent = `${f(plan.start)} → ${f(plan.end)}`;
  $('#progressLabel').textContent = !counting() ? '' : done === tasks.length && tasks.length ? t('allDone') : t('leftOf', tasks.length - done, done, tasks.length);
  renderTimeline();
  renderNow();

  $('#listCount').textContent = counting() ? `${done}/${tasks.length}` : '';
  paintCustomNote();
  // « Enregistrer » tant qu'il reste des tâches; « Fin du quart » quand tout est coché
  // (ou marqué « Pas pu faire »), ou quand l'heure de fin est passée.
  const ready = canEnd();
  $('#finishBtn').classList.toggle('ready', ready);
  $('#finishBtn').classList.toggle('save-mode', !ready);
  $('#finishBtn').textContent = t(ready ? 'finishReady' : 'saveProgress');
  if (lock) { $('#finishBtn').textContent = t('lockShort', countdown(lock)); $('#finishBtn').disabled = true; } else $('#finishBtn').disabled = false;
  const early = notStarted();
  $('#finishBtn').classList.toggle('send-locked', early);
  if (early) { $('#finishBtn').classList.remove('ready'); $('#finishBtn').textContent = t('sendLocked', sendWhen()); }
  const hint = $('#swipeHint');
  hint.hidden = prefs.swipeSeen || !matchMedia('(pointer: coarse)').matches;
  hint.textContent = t('swipeHint');

  let html = '';
  if (state.view === 'zone') {
    const groups = {};
    for (const it of tasks) (groups[it.area] ||= []).push(it);
    for (const k of Object.keys(groups).sort((a, b) => AREAS[a].order - AREAS[b].order)) {
      const label = k === 'zone' ? `${AREAS.zone[lang()]} — zone ${d.zones[plan.shift]}` : AREAS[k][lang()];
      html += `<li class="group-title" data-key="g-${esc(k)}">${esc(label)}</li>${groups[k].map((it) => taskRow(it)).join('')}`;
    }
  } else {
    html = plan.items.map((it) => (it.kind === 'task' ? taskRow(it) : breakRow(it))).join('');
  }
  morph($('#taskList'), html); // les lignes gardent leur place : AutoAnimate fait glisser ce qui bouge

  // Les tâches qui n'entrent pas dans les heures : on ne les montre plus (demande de l'équipe).
  $('#overflowBlock').innerHTML = '';

  morph($('#flagsBlock'), state.flags.length
    ? `<div class="section-head" data-key="fh"><h2>${t('flags')}</h2><span class="num">${state.flags.length}</span></div>
       ${state.flags.map((fl, i) => `<div class="flag-item${fl.urgent ? ' urgent' : ''}" data-key="f-${esc(fl.at)}-${i}">${catIcon(fl.category)}<div><b>${esc(catName(fl.category))}</b>${fl.location ? ` · ${esc(fl.location)}` : ''}<br>${fl.text ? `${esc(fl.text)}<br>` : ''}<small class="num">${clock(fl.at)}${fl.photos?.length ? ` · ${t('photos')} ${fl.photos.length}` : ''}</small>${flagMailLine(fl, i)}</div><button data-del-flag="${i}">${t('remove')}</button></div>`).join('')}`
    : '');
}

// Mon propre quart, envoyé il y a moins de 12 h : je peux encore corriger ses cases ou l'effacer.
// (Le serveur dit « mine »; un vieux quart sans compte se reconnaît encore par le nom.)
const EDIT_HOURS = CONFIG.editHours || 12;
const isMine = (src) => src?.mine === true || (Boolean(session.user?.uid) && src?.uid === session.user.uid) || (!src?.uid && String(src?.name || '').trim().toLowerCase() === String(session.user?.name || '').trim().toLowerCase() && Boolean(session.user?.name));
function ownFixable(src) {
  const at = new Date(src?.savedAt || src?.submittedAt || 0).getTime();
  return isMine(src) && at > 0 && Date.now() - at < EDIT_HOURS * 3600e3;
}

// Met à jour une liste sans tout recréer : chaque ligne (data-id / data-key) garde son
// élément, seules les différences changent. AutoAnimate peut alors faire glisser les
// lignes qui changent de place, apparaissent ou disparaissent.
function morph(parent, html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const keyOf = (el) => el.dataset?.key || el.dataset?.id || '';
  const old = new Map();
  for (const c of parent.children) { const k = keyOf(c); if (k && !old.has(k)) old.set(k, c); }
  const next = [...tpl.content.children].map((n) => {
    const k = keyOf(n);
    const o = k && old.get(k);
    if (!o || o.tagName !== n.tagName) return n;
    old.delete(k);
    for (const a of [...o.attributes]) if (!n.hasAttribute(a.name)) o.removeAttribute(a.name);
    for (const a of [...n.attributes]) if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value);
    if (o.innerHTML !== n.innerHTML) o.innerHTML = n.innerHTML;
    return o;
  });
  next.forEach((n, i) => { if (parent.children[i] !== n) parent.insertBefore(n, parent.children[i] || null); });
  while (parent.children.length > next.length) parent.lastElementChild.remove();
}
for (const sel of ['#taskList', '#flagsBlock']) { const el = $(sel); if (el) autoAnimate(el, { duration: 280, easing: 'cubic-bezier(.2, .8, .2, 1)' }); }

// iPhone : une vraie vibration (Taptic Engine) sous le doigt, avec ios-haptics.
// Safari n'a pas navigator.vibrate; la bibliothèque passe par l'interrupteur natif (iOS 17.4+).
const HAPTIC = '.check, #finishBtn, #flagBtn, #momentClose, .acts [data-act], .pool-cta, .switch, .segmented button';
function haptics(root = document) {
  if (prefs.haptics === false) return;
  for (const el of root.querySelectorAll(HAPTIC)) { try { hapticTrigger(el); } catch { /* ignore */ } }
}
let hapticQueued = false;
const onIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (onIOS) new MutationObserver(() => { if (hapticQueued) return; hapticQueued = true; requestAnimationFrame(() => { hapticQueued = false; haptics(); }); })
  .observe(document.body, { childList: true, subtree: true });
if (onIOS) haptics();

// Un quart pas encore commencé (plus de 30 min avant) : on le voit, on coche rien.
function shiftLocked() {
  // Propriétaire : plus de verrou. Le quart s'ouvre et se coche quand on veut, même d'avance.
  return 0;
}
function lockedToast() { const l = shiftLocked(); if (l) { toast(t('ovLocked', countdown(l)), 'muted'); sfx('locked'); } return l; }
function toggleDone(id) {
  if (id === 'pointage' && !state.tasks.pointage?.done) { // on pointe soi-même, à n'importe quelle heure
    punchIn(true);
    return;
  }
  // Propriétaire : le pointage se décoche n'importe quand, comme les autres tâches.
  if (lockedToast()) return;
  const wasAll = allDone();
  const e = entry(id);
  const before = JSON.stringify(e);
  const undo = () => { state.tasks[id] = JSON.parse(before); save(); renderChecklist(); };
  e.done = !e.done;
  if (e.done) { e.skipped = false; delete e.reason; e.doneAt = new Date().toISOString(); } else delete e.doneAt;
  save();
  if (e.done) landId = id;
  if (!wasAll && allDone()) liftNext = true;
  renderChecklist();
  // Cocher : le rond rebondit (vrai ressort) et quelques bulles de savon montent (physique).
  if (e.done) {
    const ck = document.querySelector(`#taskList [data-id="${CSS.escape(id)}"] .check`);
    if (ck) { boing(ck); const r = ck.getBoundingClientRect(); bubbles(r.left + r.width / 2, r.top + r.height / 2); }
  }
  // Propriétaire : la grande fête (lapin, confettis, musique) seulement à « Fin du quart ».
  // La dernière tâche : le verre se remplit à ras bord, avec son propre son (pas une note de plus).
  if (e.done && !wasAll && allDone()) { sfx('brim'); buzz('plate'); }
  else if (e.done) { const ts = planTasks(); sfx('check', { level: ts.filter((x) => state.tasks[x.id]?.done).length / (ts.length || 1) }); buzz('plate'); } else sfx('uncheck');
  if (!wasAll && allDone()) setTimeout(() => buzz('lift'), reducedMotion() ? 0 : 650);
  if (e.done) document.querySelector(`#taskList [data-id="${CSS.escape(id)}"], #overflowBlock [data-id="${CSS.escape(id)}"]`)?.classList.add('just');
  const tasks = planTasks();
  const left = tasks.filter((x) => !state.tasks[x.id]?.done).length;
  const half = Math.ceil(tasks.length / 2);
  if (!wasAll && allDone()) toast(t('allDoneEnd'), 'ok', undo);
  else if (e.done && left === 1) toast(t('lastOne'), 'ok', undo);
  else if (e.done && tasks.length - left === half && tasks.length > 3) { celebrate(); toast(t('halfway'), 'ok', undo); }
  else toast(e.done ? pickCheer() : t('unchecked'), e.done ? 'ok' : 'muted', undo);
  bump($('#progressLabel'));
}

// Propriétaire : une vraie pluie de confettis plein écran à « Fin du quart ».
function confettiRain() {
  if (reducedMotion()) return;
  const cv = document.createElement('canvas');
  cv.className = 'confetti-rain';
  document.body.append(cv);
  const dpr = Math.min(2, devicePixelRatio || 1), W = innerWidth, H = innerHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const x = cv.getContext('2d'); x.scale(dpr, dpr);
  const cols = ['#3fd6f0', '#ff8a6b', '#ffd166', '#5cc28e', '#ffffff', '#b98cff', '#ff6fa8'];
  const P = Array.from({ length: Math.round(Math.min(220, W / 4)) }, (_, i) => ({
    x: Math.random() * W, y: -20 - Math.random() * H * 0.9,
    vx: (Math.random() - 0.5) * 1.6, vy: 2 + Math.random() * 3.2,
    r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.25,
    w: 6 + Math.random() * 6, h: 9 + Math.random() * 8, c: cols[i % cols.length],
    sw: Math.random() * Math.PI * 2, round: i % 5 === 0,
  }));
  // Deux canons qui tirent des coins du bas au départ.
  for (let i = 0; i < 70; i++) {
    const left = i % 2 === 0, a = (left ? -1 : -1) * (Math.PI / 2) + (left ? 0.45 : -0.45) + (Math.random() - 0.5) * 0.5, sp = 11 + Math.random() * 8;
    P.push({ x: left ? 0 : W, y: H * 0.85, vx: Math.cos(a) * sp * (left ? 1 : 1), vy: Math.sin(a) * sp, r: Math.random() * 3, vr: (Math.random() - 0.5) * 0.3,
      w: 6 + Math.random() * 5, h: 8 + Math.random() * 7, c: cols[(i * 3) % cols.length], sw: Math.random() * 6, round: i % 6 === 0 });
  }
  const t0 = performance.now(), LIFE = 4200;
  const tick = (now) => {
    const el = now - t0;
    x.clearRect(0, 0, W, H);
    const fade = el > LIFE - 900 ? Math.max(0, (LIFE - el) / 900) : 1;
    x.globalAlpha = fade;
    for (const p of P) {
      p.vy = Math.min(p.vy + 0.18, 5.5); p.vx *= 0.985; p.sw += 0.12;
      p.x += p.vx + Math.sin(p.sw) * 0.8; p.y += p.vy; p.r += p.vr;
      if (p.y > H + 30) continue;
      x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.scale(1, Math.cos(p.sw * 1.6));
      x.fillStyle = p.c;
      if (p.round) { x.beginPath(); x.arc(0, 0, Math.abs(p.w) / 2, 0, Math.PI * 2); x.fill(); } else x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      x.restore();
    }
    if (el < LIFE) requestAnimationFrame(tick); else cv.remove();
  };
  requestAnimationFrame(tick);
}

// Moment spécial : la dernière tâche cochée fait sauter la mascotte de joie.
function showAllDone() {
  const m = $('#momentAllDone');
  m.hidden = false;
  requestAnimationFrame(() => m.classList.add('on'));
  $('#momentClose').focus({ preventScroll: true });
}
function hideAllDone() {
  const m = $('#momentAllDone');
  m.classList.remove('on');
  setTimeout(() => { m.hidden = true; }, 300);
}
$('#momentClose').addEventListener('click', () => { hideAllDone(); setTimeout(openFinish, reducedMotion() ? 0 : 250); });
$('#momentAllDone').addEventListener('click', (e) => { if (e.target.id === 'momentAllDone') hideAllDone(); });

// Un mot différent à chaque tâche cochée (moins robotique).
let cheerAt = -1;
function pickCheer() {
  const list = t('cheers');
  cheerAt = (cheerAt + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
  return list[cheerAt];
}
function bump(el) {
  if (!el || reducedMotion()) return;
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

// Glisser vers la droite pour cocher (le toucher simple marche toujours).
let swipe = null;
let suppressClick = false;
function bindSwipe(list) {
  list.addEventListener('pointerdown', (e) => {
    const li = e.target.closest('.task');
    if (!li || e.pointerType === 'mouse') return;
    swipe = { li, x: e.clientX, y: e.clientY, dx: 0, active: false, id: e.pointerId };
  });
  list.addEventListener('pointermove', (e) => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const dx = e.clientX - swipe.x;
    const dy = e.clientY - swipe.y;
    if (!swipe.active) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { swipe = null; return; }
      if (dx > 12 && dx > Math.abs(dy) * 1.4) {
        swipe.active = true;
        swipe.li.classList.add('swiping');
        try { swipe.li.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      } else return;
    }
    swipe.dx = Math.max(0, Math.min(dx - 12, 150));
    swipe.li.style.setProperty('--sx', `${swipe.dx}px`);
    swipe.li.classList.toggle('armed', swipe.dx > 84);
  });
  const end = () => {
    if (!swipe) return;
    const { li, dx, active } = swipe;
    swipe = null;
    if (!active) return;
    li.classList.remove('swiping', 'armed');
    li.style.removeProperty('--sx');
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 80);
    if (dx > 84) {
      if (!prefs.swipeSeen) { prefs.swipeSeen = true; savePrefs(); }
      toggleDone(li.dataset.id);
    }
  };
  list.addEventListener('pointerup', end);
  list.addEventListener('pointercancel', end);
}

for (const sel of ['#taskList', '#overflowBlock', '#nowCard']) {
  const el = $(sel);
  if (sel !== '#nowCard') bindSwipe(el);
  el.addEventListener('click', (ev) => {
    if (suppressClick) return;
    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('[data-id]').dataset.id;
    if (btn.dataset.act === 'toggle') toggleDone(id);
    else openTask(id);
  });
}

// Retirer un signalement : deux touchers (pas de confirm(), plus doux sur iPhone).
$('#flagsBlock').addEventListener('click', (ev) => {
  const retry = ev.target.closest('[data-retry-flag]');
  if (retry) { const fl = state.flags[+retry.dataset.retryFlag]; if (fl) submitProblem(fl); return; }
  const b = ev.target.closest('[data-del-flag]');
  if (!b) return;
  if (!b.dataset.armed) {
    b.dataset.armed = '1';
    b.textContent = t('confirmRemove');
    setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = t('remove'); } }, 3000);
    return;
  }
  const [gone] = state.flags.splice(+b.dataset.delFlag, 1);
  (gone.photos || []).forEach(deletePhoto);
  if (gone.id) undoProblem(gone.id); // déjà envoyé aux superviseurs : on le retire aussi là-bas
  save();
  renderChecklist();
});

// « En cours » et le couloir avancent toutes les 30 secondes.
setInterval(() => {
  if (current !== 'checklist' || !plan) return;
  if (state && !state.tasks.pointage?.done && shiftStarted() && $('#taskList .check-wait')) { renderChecklist(); return; } // l'heure du début : le rond pour pointer apparaît
  renderTimeline(); renderNow();
}, 30_000);

// ---------- Feuille du bas ----------
let lastFocus = null;
// html : le contenu qui défile; foot : les boutons d'action, toujours visibles en bas.
function openSheet(html, onMount, foot = '') {
  lastFocus = document.activeElement;
  if ($('#sheet').hidden || !$('#sheet').classList.contains('open')) {
    // « Retour » doit pouvoir fermer la feuille : elle prend sa place dans l'historique.
    if (!history.state?.sheet) { try { history.pushState({ ...(history.state || { scr: current }), sheet: true }, '', location.href); } catch { /* ignore */ } }
    sfx('open');
    // Première ouverture : le contenu arrive en cascade (pas aux mises à jour).
    $('#sheet').classList.add('fresh');
    clearTimeout(openSheet.timer);
    openSheet.timer = setTimeout(() => $('#sheet').classList.remove('fresh'), 700);
  }
  $('#sheetBody').innerHTML = html;
  $('#sheetBody').scrollTop = 0;
  // Lecteur d'écran : la feuille porte le nom de son titre.
  const head = $('#sheetBody').querySelector('h1, h2, h3');
  if (head) { head.id = 'sheetTitle'; $('#sheet').setAttribute('aria-labelledby', 'sheetTitle'); $('#sheet').removeAttribute('aria-label'); }
  else { $('#sheet').removeAttribute('aria-labelledby'); $('#sheet').setAttribute('aria-label', t('details')); }
  $('#sheetFoot').innerHTML = foot;
  $('#sheetFoot').hidden = !foot;
  $('#sheet').classList.toggle('has-foot', Boolean(foot));
  $('#backdrop').hidden = false;
  $('#sheet').hidden = false;
  requestAnimationFrame(() => { $('#backdrop').classList.add('open'); $('#sheet').classList.add('open'); });
  onMount?.($('#sheet'));
  $('#sheet').focus({ preventScroll: true });
}
function closeSheet() {
  if (!$('#sheet').hidden && $('#sheet').classList.contains('open')) sfx('close');
  // Fermée au toucher (X, fond, glisser) : son entrée d'historique redevient l'écran lui-même
  // (pas de history.back() : rien ne se croise si on navigue tout de suite après).
  if (history.state?.sheet && !navRestoring) { try { history.replaceState({ scr: history.state.scr || current }, '', location.href); } catch { /* ignore */ } }
  $('#backdrop').classList.remove('open');
  $('#sheet').classList.remove('open');
  setTimeout(() => { $('#backdrop').hidden = true; $('#sheet').hidden = true; }, 300);
  lastFocus?.focus?.({ preventScroll: true });
}
$('#sheet').tabIndex = -1;
$('#backdrop').addEventListener('click', closeSheet);
$('#sheetX').addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });

// Glisser la feuille vers le bas pour la fermer.
(() => {
  // Elle suit le doigt; un petit coup rapide vers le bas suffit (vitesse), et elle résiste un peu vers le haut.
  let y0 = null, last = null;
  const sheet = $('#sheet');
  sheet.addEventListener('touchstart', (e) => { if ($('#sheetBody').scrollTop <= 0 && !e.target.closest('.gym3d')) { y0 = e.touches[0].clientY; last = { y: y0, t: performance.now(), v: 0 }; } }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    const y = e.touches[0].clientY, now = performance.now();
    last.v = last.v * 0.5 + ((y - last.y) / Math.max(8, now - last.t)) * 0.5; last.y = y; last.t = now;
    const dy = y - y0;
    sheet.classList.add('dragging');
    sheet.style.setProperty('--drag', `${dy > 0 ? dy : -Math.sqrt(-dy) * 2}px`);
  }, { passive: true });
  sheet.addEventListener('touchend', (e) => {
    if (y0 === null) return;
    const dy = e.changedTouches[0].clientY - y0, flick = last.v > 0.6 && dy > 24;
    sheet.classList.remove('dragging');
    sheet.style.removeProperty('--drag');
    y0 = null;
    if (dy > 90 || flick) closeSheet();
  });
})();

// ---------- Photos d'un problème (elles vont avec le signalement, dans l'Espace superviseur) ----------

const CAMERA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const photoFieldHtml = () => `<div data-photofield><p class="block-label">${t('photosOpt')}</p><div class="shots" data-shots></div></div>`;

// ids : tableau modifié sur place (au plus 3 photos par signalement).
function mountPhotos(root, ids, onChange) {
  const box = root.querySelector('[data-shots]');
  const urls = [];
  const draw = async () => {
    urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    const thumbs = await Promise.all(ids.map(async (pid) => {
      const blob = await getPhoto(pid);
      if (!blob) return '';
      const u = URL.createObjectURL(blob);
      urls.push(u);
      return `<div class="shot"><img src="${u}" alt=""><button type="button" data-del="${esc(pid)}" aria-label="${t('remove')}">×</button></div>`;
    }));
    const full = ids.length >= MAX_PROBLEM_PHOTOS;
    box.innerHTML = thumbs.join('') + (full
      ? `<p class="shots-full">${t('photosMax', MAX_PROBLEM_PHOTOS)}</p>`
      : `<label class="add-shot"><input type="file" accept="image/*">${CAMERA}${t('addPhoto')}</label>`);
    box.querySelector('input')?.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        const pid = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        await putPhoto(pid, await shrink(file));
        ids.push(pid);
        onChange();
        toast(t('photoAdded'));
      } catch {
        toast(t('photoBad'), 'bad');
      }
      draw();
    });
    for (const b of box.querySelectorAll('[data-del]')) {
      b.onclick = async () => {
        ids.splice(ids.indexOf(b.dataset.del), 1);
        await deletePhoto(b.dataset.del);
        onChange();
        draw();
      };
    }
  };
  draw();
}

// ---------- Plan du gym (interactif) ----------
const MAP_LABELS = {
  fr: { A: 'Cardio', B: 'Bas du corps', C: 'Haut du corps', 1: 'Entrée', 2: 'Évier', 3: 'Vestiaire femmes', 4: 'Studio de spinning', 5: 'Vestiaire hommes', r1: 'Entrée', stretch: 'Étirement', r2: 'Évier', r3: 'Femmes', r4: 'Spinning', r5: 'Hommes' },
  en: { A: 'Cardio', B: 'Lower body', C: 'Upper body', 1: 'Entrance', 2: 'Sink', 3: 'Women’s locker room', 4: 'Spin studio', 5: 'Men’s locker room', r1: 'Entrance', stretch: 'Stretching', r2: 'Sink', r3: 'Women', r4: 'Spin studio', r5: 'Men' },
};

// Ce qui se passe aujourd'hui dans une zone ou une pièce (selon le plan du jour).
function todayIn(area, day) {
  const out = [];
  if (day.zones[1] === area) out.push(`${t('morning')} · ${t('deepClean')}`);
  if (day.zones[2] === area) out.push(`${t('evening')} · ${t('deepClean')}`);
  if (day.surfaces === 'miroirs' && day.zones.third === area) out.push(`${t('evening')} · ${t('mirrorsTask')}`);
  if (area === '3' || area === '5') out.push(t('roomTrash'));
  if (area === '4') out.push(`${t('morning')} · ${t('spinRoom')}`);
  if (area === '2') out.push(t('roomSink'));
  if (area === 'A') out.push(`${t('morning')} · ${t('cardioVac')}`);
  if (area === 'B' || area === 'C') out.push(`${t('morning')} · ${t('blackMats')}`);
  return out;
}

// Monte le plan dans un conteneur : toucher une zone ou une pièce montre ce
// qu'il y a dedans et ce qui est prévu aujourd'hui.
// La 3D pèse ~650 Ko : sur un vieux téléphone ou un réseau lent, on commence
// par le plan (on peut toujours toucher « 3D »), et on ne la charge qu'en vue.
const lowPower = () => {
  const c = navigator.connection;
  return Boolean(c?.saveData || /(^|-)2g|3g/.test(c?.effectiveType || '') || (navigator.deviceMemory && navigator.deviceMemory < 4));
};
const nearView = (el) => new Promise((resolve) => {
  if (!('IntersectionObserver' in window)) return resolve();
  const io = new IntersectionObserver((es) => {
    if (es.some((e) => e.isIntersecting) || !el.isConnected) { io.disconnect(); resolve(); }
  }, { rootMargin: '200px' });
  io.observe(el);
});

function mountMap(box, { highlight = null, mirrors = null, states = {}, date = todayISO(), dayLabel = t('today') } = {}) {
  const day = dayInfo(date);
  // Étiquettes du jour sur les zones : profondeur du matin, du soir, miroirs.
  const tags = {};
  const tag = (z, text, state) => (tags[z] ||= []).push({ text, state });
  // L'heure réelle du nettoyage en profondeur : celle de mon quart s'il est ce
  // jour-là, sinon celle de l'horaire de référence.
  const deepAt = (shift) => {
    const p = plan && plan.shift === shift && state?.date === date ? plan : refPlan(date, shift);
    const it = p.items.find((x) => x.deep);
    return it ? ` · ${f(it.start)}` : '';
  };
  tag(day.zones[1], t('morning') + deepAt(1), states[1] || 'planned');
  tag(day.zones[2], t('evening') + deepAt(2), states[2] || 'planned');
  let selected = highlight || mirrors || null;
  let mode = prefs.mapMode === 'plan' || (!prefs.mapMode && lowPower()) ? 'plan' : '3d'; // la 3D par défaut
  let view3d = null;
  const L = MAP_LABELS[lang()];
  box.innerHTML = `<div class="map-bar"><div class="segmented tiny map-mode" role="tablist">
      <button type="button" role="tab" data-mode="plan" aria-selected="${mode === 'plan'}">${t('mapPlan')}</button>
      <button type="button" role="tab" data-mode="3d" aria-selected="${mode === '3d'}">3D</button></div>
</div>
    <div class="map-wrap"><div class="map-stage"></div><span class="map-tip" ${mode === '3d' ? '' : 'hidden'}>${esc(t('map3dHint'))}</span></div><div class="map-info" aria-live="polite"></div>`;
  const stage = box.querySelector('.map-stage');
  const infoBox = box.querySelector('.map-info');
  const drawInfo = () => {
    const info = selected ? FLOOR[selected][lang()] : null;
    const today = selected ? todayIn(selected, day) : [];
    infoBox.innerHTML = info
      ? `<b>${esc(info.name)}</b><ul>${info.what.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>${today.length ? `<p class="map-today"><span>${esc(dayLabel)}</span>${today.map((x) => `<em>${esc(x)}</em>`).join('')}</p>` : ''}`
      : `<p class="map-hint">${t('mapHint')}</p>`;
    infoBox.classList.remove('swap');
    void infoBox.offsetWidth;
    infoBox.classList.add('swap');
  };
  const drawStage = async () => {
    if (mode === 'plan') {
      view3d?.destroy();
      view3d = null;
      stage.className = 'map-stage';
      stage.innerHTML = zoneMap({ highlight, tags, selected, labels: L });
      return;
    }
    if (view3d) { view3d.setSelected(selected); return; }
    stage.className = 'map-stage is-3d loading';
    stage.innerHTML = '<div class="gym3d"></div>';
    try {
      await nearView(stage);
      if (mode !== '3d' || !stage.isConnected) return;
      const { mountGym3D } = await import('./gym3d.js');
      if (mode !== '3d' || !stage.isConnected) return;
      view3d = mountGym3D(stage.firstElementChild, { highlight, selected, tags, labels: L, onPick: (a) => pick(a) });
      stage.classList.remove('loading');
    } catch {
      mode = 'plan';
      toast(t('map3dFail'), 'bad');
      drawStage();
    }
  };
  const pick = (area) => {
    if (!area) return;
    selected = selected === area && !highlight ? null : area;
    if (mode === 'plan') {
      stage.innerHTML = zoneMap({ highlight, tags, selected, labels: L });
      stage.querySelector(`[data-area="${area}"]`)?.focus({ preventScroll: true });
    } else view3d?.setSelected(selected);
    drawInfo();
  };
  box.addEventListener('click', (e) => {
    const m = e.target.closest('[data-mode]');
    if (m) {
      if (m.dataset.mode === mode) return;
      mode = m.dataset.mode;
      prefs.mapMode = mode;
      savePrefs();
      for (const b of box.querySelectorAll('[data-mode]')) b.setAttribute('aria-selected', String(b === m));
      box.querySelector('.map-tip').hidden = mode !== '3d';
      drawStage();
      return;
    }
    pick(e.target.closest('[data-area]')?.dataset.area);
  });
  box.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-area]')) { e.preventDefault(); pick(e.target.closest('[data-area]').dataset.area); } });
  drawStage();
  drawInfo();
}

// ---------- Ronde 7 : « Pourquoi » (D3) et petit plan du gym (D4) dans les tâches ----------
// Le pourquoi vient de La méthode (même ordre que le plan : it.ref = l'étape); jamais inventé.
function whyOf(it) {
  if (it.noWhy) return '';
  const flat = (x) => String(x).replace(/\*\*/g, '').toLowerCase().replace(/[^a-zà-ÿ0-9]/g, '');
  const sh = Number((/^q([12])-/.exec(it.id || '') || [])[1]);
  const step = sh && Number.isInteger(it.ref) ? METHOD[lang()].flows[sh]?.[it.ref] : null;
  if (!step || step.kind || !step.why) return '';
  return (it.tips || []).some((x) => flat(x).includes(flat(step.why))) ? '' : step.why; // déjà dans les trucs : pas deux fois
}
const whyBox = (it) => { const w = whyOf(it); return w ? `<details class="why-box"><summary>${esc(METHOD[lang()].why)}</summary><p>${md(w)}</p><button type="button" class="link" data-method-link>${esc(t('whyMethod'))}</button></details>` : ''; };
// Où dans le gym : la zone (profondeur, miroirs) ou la pièce, seulement quand c'est sûr.
const TASK_SPOT = { cardio: 'A', spinning: '4' };
const spotOf = (it) => it.zone || TASK_SPOT[it.area] || null;
function miniMap(spot, date, label = t('mmWhere')) {
  const zone = /^[ABC]$/.test(spot);
  const svg = zoneMap({ highlight: zone ? spot : null, selected: zone ? null : spot, tags: {}, labels: MAP_LABELS[lang()] })
    .replace(/ role="button"/g, '').replace(/ tabindex="0"/g, '').replace(/ aria-label="[^"]*"/g, '');
  return `<button type="button" class="mini-map" data-fullmap="${date}"><span class="mm-svg" aria-hidden="true">${svg}</span><span class="mm-text"><small>${esc(label)}</small><b>${esc(FLOOR[spot]?.[lang()].name || '')}</b><em>${esc(t('mmOpen'))}</em></span>${CHEV_R}</button>`;
}
function openFullMap(date) {
  ap.day = date; ap.week = mondayOf(date); ap.tab = 'day'; ap.keepNext = true;
  openApercu({ keep: true });
  // Le focus suit : sur le titre du grand plan (clavier, lecteur d'écran).
  const t0 = performance.now();
  const focusTitle = () => { const h = $('#apTitle'); if (h && !$('#apercu').hidden && h.offsetParent) { h.tabIndex = -1; h.focus({ preventScroll: true }); } else if (performance.now() - t0 < 2000) requestAnimationFrame(focusTitle); };
  requestAnimationFrame(focusTitle);
}
document.addEventListener('click', (e) => {
  const m = e.target.closest('[data-fullmap]');
  if (m) { const d = m.dataset.fullmap; sfx('tap'); if (!$('#sheet').hidden) { closeSheet(); setTimeout(() => openFullMap(d), 320); } else openFullMap(d); return; }
  if (e.target.closest('[data-method-link]')) { closeSheet(); setTimeout(() => { location.hash = 'methode'; }, 320); }
});

// ---------- Détail d'une tâche ----------
function taskVisual(it) {
  if (it.deep || (it.zone && it.photo === 'miroirs')) {
    return `<figure class="visual map-visual"><figcaption class="block-label">${t('zoneMap')}</figcaption><div data-map></div></figure>`;
  }
  const art = illustration(it.auto ? 'pointage' : it.photo, it.title) || (it.special || it.assigned ? HUB_ICO.misc.replace('<svg ', '<svg class="misc-ico big" ') : '');
  return art ? `<figure class="visual alive">${art}</figure>` : ''; // pas de bande vide
}

function openTask(id) {
  const it = findTask(id);
  const e = entry(id);
  if (e.steps) e.steps = e.steps.filter((i) => i < it.steps.length); // étapes d'une ancienne version du manuel
  const extra = plan.overflow.includes(it);
  const pills = [
    extra ? '' : `<span class="pill num">${it.minutes ? `${f(it.start)} – ${f(it.end)}` : f(it.start)}</span>`,
    it.minutes ? `<span class="pill num">${it.minutes} min</span>` : '', // le pointage : une heure, pas « 0 min »
    it.zone ? `<span class="pill">Zone ${it.zone}</span>` : '',
  ].join('');
  const tv = it.tvTable
    ? `<figure class="visual map-visual"><figcaption class="block-label">${t('channels')}</figcaption>${tvDiagram(TV_CHANNELS)}</figure>`
    : '';
  const clockBox = (it.reminders || []).length
    ? `<div class="callout clock"><div class="c-head">${ICON.clock}${t('atTime')}</div>${it.reminders.map((r) => `<p><b class="num">${f(r.at)}</b> · ${esc(r.label)}</p>`).join('')}</div>`
    : '';
  const tips = tipsCallout(it);
  const skipped = e.skipped && !e.done;
  // Le plan ou la 3D de la zone vient à la fin : les étapes d'abord.
  const mapLast = it.deep || (it.zone && it.photo === 'miroirs');

  openSheet(`
    <div class="sheet-hero">
      ${mapLast ? '' : taskVisual(it)}
      <div class="sheet-head">
        ${it.special ? '' : `<p class="eyebrow">${esc(AREAS[it.area]?.[lang()] || '')}</p>`}
        <h2>${esc(it.title)}</h2>
        <div class="meta-row">${pills}</div>
      </div>
    </div>
    ${it.steps.length ? `<div><p class="block-label steps-head">${t('steps')} <span class="steps-count num">${(e.steps || []).length}/${it.steps.length}</span></p>
      <div class="pz-wrap">${taskPuzzle(it, e.done ? it.steps.length : (e.steps || []).length)}</div>
      <ol class="steps">${it.steps.map((s, i) => `<li><button type="button" class="step" data-step="${i}" aria-pressed="${Boolean(e.done || (e.steps || []).includes(i))}"><span class="step-text">${md(s)}</span><i aria-hidden="true">✓</i></button></li>`).join('')}</ol>
      <p class="hint">${t('stepsHint')}</p></div>` : ''}
    ${tv}
    ${clockBox}
    ${tips}
    ${whyBox(it)}
    ${!mapLast && spotOf(it) ? miniMap(spotOf(it), state.date) : ''}
    ${skipped ? `<div><p class="block-label">${t('whyOptional')}</p><div class="reasons">${Object.entries(SKIP_REASONS).map(([k, v]) => `<button type="button" data-reason="${k}" class="${k === 'oublie' ? 'rs-forgot' : ''}" aria-pressed="${e.reason === k}">${k === 'oublie' ? '✓ ' : ''}${esc(v[lang()])}</button>`).join('')}</div></div>` : ''}
    <label class="field"><span>${t('remark')}</span>
      <textarea id="remark" rows="2" placeholder="${esc(t(e.skipped ? 'remarkSkipPh' : 'remarkPh'))}">${esc(e.remark || '')}</textarea>
    </label>
    <button type="button" class="link flag-link" data-flagtask>${ICON.flag}${t('flagThisTask')}</button>
    ${mapLast ? taskVisual(it) : ''}
  `, (root) => {
    const mapBox = root.querySelector('[data-map]');
    if (mapBox) mountMap(mapBox, it.deep ? { highlight: it.zone, date: state.date } : { mirrors: it.zone, date: state.date });
    // Tâche finie depuis la feuille : sa petite scène et son son, puis cochée.
    let finishing = false;
    const finishWithFx = () => {
      if (finishing) return;
      finishing = true;
      playFinish({ ...it, plate: plateOf(it) }, $('#sheet'), { sound: prefs.sound !== false, still: reducedMotion() })
        .then(() => { closeSheet(); toggleDone(id); });
    };
    // Étapes : chaque toucher coche une étape; toutes faites = tâche cochée.
    for (const b of root.querySelectorAll('[data-step]')) {
      b.onclick = () => {
        if (lockedToast()) return;
        const i = Number(b.dataset.step);
        const set = new Set(e.steps || []);
        if (set.has(i)) set.delete(i); else set.add(i);
        e.steps = [...set].sort((x, y) => x - y);
        b.setAttribute('aria-pressed', String(set.has(i)));
        root.querySelector('.steps-count').textContent = `${set.size}/${it.steps.length}`;
        const added = set.has(i);
        root.querySelector('.pz-wrap').innerHTML = taskPuzzle(it, set.size, added ? set.size - 1 : -1);
        if (added) { clank('step'); buzz('step'); }
        save();
        if (set.size === it.steps.length && !e.done) finishWithFx();
        else renderChecklist();
      };
    }
    root.querySelector('#remark').addEventListener('input', (ev) => { e.remark = ev.target.value; save(); renderChecklist(); });
    root.querySelector('[data-flagtask]').onclick = () => openFlag({ where: it.title });
    root.querySelector('[data-status="done"]').onclick = () => {
      if (e.done) { closeSheet(); toggleDone(id); return; }
      finishWithFx();
    };
    root.querySelector('[data-status="skip"]').onclick = () => {
      const on = !(e.skipped && !e.done);
      e.skipped = on;
      if (on) { e.done = false; delete e.doneAt; sfx('womp'); } else delete e.reason;
      save(); renderChecklist(); openTask(id);
    };
    for (const b of root.querySelectorAll('[data-reason]')) {
      b.onclick = () => {
        // « Fait, mais oublié de cocher » : la tâche redevient faite (avec une petite note).
        if (b.dataset.reason === 'oublie') {
          e.skipped = false; delete e.reason; e.done = true; e.doneAt = new Date().toISOString(); e.forgot = true;
          save(); closeSheet(); renderChecklist(); sfx('check', { level: 0.5 }); toast(t('forgotDone'), 'ok', () => { e.done = false; delete e.doneAt; delete e.forgot; e.skipped = true; save(); renderChecklist(); });
          return;
        }
        e.reason = b.dataset.reason === e.reason ? '' : b.dataset.reason; // retoucher : enlève la raison (c'est facultatif)
        for (const o of root.querySelectorAll('[data-reason]')) o.setAttribute('aria-pressed', String(o.dataset.reason === e.reason));
        if (e.reason === 'autre') { const r = root.querySelector('#remark'); r.placeholder = t('otherWhyPh'); r.focus({ preventScroll: false }); }
        save(); renderChecklist();
      };
    }
  }, `<div class="status-row">
      <button class="btn ${skipped ? 'on-skip' : 'ghost'}" data-status="skip">✕ ${t('notDone')}</button>
      <button class="btn ${e.done ? 'on-done' : 'primary'}" data-status="done">✓ ${t(e.done ? 'done' : 'markDone')}</button>
    </div>`);
}

// ---------- Signaler un problème ----------
// Un toucher sur une catégorie suffit (« Autre » demande quelques mots).
// Le signalement va dans l'Espace superviseur, avec ses photos. Urgent : le
// superviseur reçoit aussi un courriel très court avec le lien. Pas urgent :
// pas de courriel.
$('#flagBtn').addEventListener('click', () => openFlag());
$('#flagHome').addEventListener('click', () => openFlag());
// Fin du quart : signaler au superviseur (urgent proposé d'office), puis on revient au résumé à jour.
$('#finishFlag').addEventListener('click', () => {
  state.notes = $('#fNotes').value; state.handoff = $('#fHandoff').value; save(); // rien de tapé ne se perd
  openFlag({ urgentFirst: true, after: () => { if (current === 'finish') openFinish(); } });
});

const CAT_ICON = {
  difficile: '<path d="M4 18c2-6 5-9 8-9s6 3 8 9"/><path d="M12 9V4M9 6l3-2 3 2"/>',
  app: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  machine: '<path d="M15 3.5a4.5 4.5 0 0 0-4.3 5.9l-6.3 6.3a2 2 0 0 0 2.8 2.8l6.3-6.3A4.5 4.5 0 0 0 19.4 7l-2.7 2.7-2.4-.5-.5-2.4L16.5 4a4.5 4.5 0 0 0-1.5-.5z"/>',
  degat: '<path d="M12 3c3 4 5 6.6 5 9.2A5 5 0 0 1 7 12.2C7 9.6 9 7 12 3z"/><path d="M4 20c2-1 4-1 6 0s4 1 6 0 3-1 4 0"/>',
  blessure: '<rect x="4" y="8" width="16" height="10" rx="2"/><path d="M9 8V6h6v2M12 10.5v5M9.5 13h5"/>',
  altercation: '<path d="M4 6h10v7H8l-4 3z"/><path d="M14 9h6v7l-3-2h-5v-1"/>',
  materiel: '<path d="M5 8l7-4 7 4v8l-7 4-7-4z"/><path d="M5 8l7 4 7-4M12 12v8"/>',
  toilettes: '<path d="M7 4h4v7H7zM5 11h14a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6zM10 17v3h4v-3"/>',
  batiment: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  objet: '<path d="M6 8h12l-1 12H7z"/><path d="M9 8a3 3 0 0 1 6 0"/>',
  autre: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4M12 16.6v.2"/>',
};
const catIcon = (k) => `<svg class="ico cat-ico" viewBox="0 0 24 24" aria-hidden="true">${CAT_ICON[k] || CAT_ICON.autre}</svg>`;
const catName = (k, L = lang()) => FLAG_CATEGORIES[k]?.[L] || k;

// Qui reçoit les courriels urgents : Daniel d'office, plus les superviseurs
// qui s'y abonnent (mis à jour depuis le serveur après la connexion).
let alertTo = (CONFIG.supervisors || []).filter((x) => x.alerts).map((x) => ({ name: x.name, email: x.email || '' }));
const listNames = (a) => (a.length < 2 ? a[0] || '' : `${a.slice(0, -1).join(', ')} ${t('and')} ${a.at(-1)}`);
const alertNames = () => listNames([...new Set(alertTo.map((x) => x.name))]) || t('theSupervisor');
async function refreshAlerts() {
  try { alertTo = await alertRecipients(); } catch { /* on garde la liste connue */ }
}

// Hors quart (bouton de l'accueil) : le signalement part seul, sans quart.
const looseCtx = () => ({ name: shiftName(), date: todayISO(), shift: null, loose: true });
const LOOSE = 'gym-loose-flags';
const readLoose = () => read(LOOSE, []);

// Les tâches du jour à proposer (« quelle tâche était difficile? ») : le quart en cours, sinon l'horaire du jour.
function flagTaskItems() {
  if (plan?.items) return plan.items;
  const tp = todaySched() || SHIFTS[1];
  try { return buildPlan({ shift: detectShift(tp.start, tp.end), date: todayISO(), start: tp.start, end: tp.end, lang: lang() }).items; } catch { return []; }
}
function openFlag({ where = '', urgentFirst = false, after = null } = {}) {
  let category = null;
  let urgent = urgentFirst ? true : null; // tant que l'employé n'a pas choisi, suit la catégorie (fin de quart : urgent d'office)
  const sup = alertNames();
  openSheet(`
    <div class="sheet-head">
      <p class="eyebrow danger">${ICON.flag}${t('flag')}</p>
      <h2>${t('flagTitle')}</h2>
    </div>
    <div class="cat-grid">${Object.entries(CATEGORIES).map(([k, v]) => `<button type="button" data-cat="${k}" aria-pressed="false">${catIcon(k)}<span>${esc(k === 'materiel' && suppliesReady() ? t('flagRunLow') : v[lang()])}</span></button>`).join('')}</div>
    <div class="flag-more" hidden>
      <label class="field"><span id="flagWhereLabel">${t('where')}</span>
        <input id="flagWhere" list="areaList" placeholder="${esc(t('wherePh'))}" value="${esc(where)}">
        <datalist id="flagTasks">${flagTaskItems().filter((x) => x.kind === 'task' && !x.auto).map((x) => `<option value="${esc(x.title)}">`).join('')}</datalist>
        <datalist id="areaList">${Object.values(AREAS).map((a) => `<option value="${esc(a[lang()])}">`).join('')}</datalist>
      </label>
      <div class="flag-chips" id="flagChips" hidden>${t('supplyChips').map((c) => `<button type="button" class="chip" data-supply="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <label class="field"><span id="flagWhatLabel">${t('whatOpt')}</span>
        <textarea id="flagText" rows="2" placeholder="${esc(t('whatPh'))}"></textarea>
      </label>
      ${photoFieldHtml()}
      <div class="field"><span id="flagUrgQ">${esc(t('urgentQ', sup))}</span>
        <div class="urgency" role="radiogroup">
          <button type="button" role="radio" data-urg="1" aria-checked="false"><b>${t('urgentYes')}</b><small id="flagUrgSub">${esc(t(mailOn() ? 'urgentYesSub' : 'urgentYesPush', sup))}</small></button>
          <button type="button" role="radio" data-urg="0" aria-checked="false"><b>${t('urgentNo')}</b><small>${esc(t(accounts() ? 'urgentNoSubBoss' : 'urgentNoSub'))}</small></button>
        </div>
      </div>
    </div>
    <div class="callout clock"><p>${t('danger')}</p></div>
  `, (root) => {
    const saveBtn = root.querySelector('#flagSave');
    const text = root.querySelector('#flagText');
    const photos = [];
    const pick = () => (category === 'difficile' ? false : urgent ?? (category ? CATEGORIES[category].urgent : null));
    const paint = () => {
      const u = pick();
      const sup = alertNames(); // la liste peut arriver du serveur après l'ouverture
      root.querySelector('#flagUrgQ').textContent = t('urgentQ', sup);
      root.querySelector('#flagUrgSub').textContent = t(mailOn() ? 'urgentYesSub' : 'urgentYesPush', sup);
      for (const b of root.querySelectorAll('[data-urg]')) b.setAttribute('aria-checked', String(u !== null && (b.dataset.urg === '1') === u));
      const needText = category === 'autre' || category === 'app';
      root.querySelector('#flagWhatLabel').textContent = t(category === 'app' ? 'appWhat' : needText ? 'whatNeeded' : 'whatOpt');
      root.querySelector('#flagChips').hidden = category !== 'materiel';
      // Tâche difficile : quelle tâche, ce qui était dur; jamais urgent.
      const hard = category === 'difficile';
      root.querySelector('#flagWhereLabel').textContent = t(hard ? 'hardWhich' : 'where');
      root.querySelector('#flagWhere').setAttribute('list', hard ? 'flagTasks' : 'areaList');
      if (hard) root.querySelector('#flagWhatLabel').textContent = t('hardWhat');
      root.querySelector('.urgency').closest('.field').hidden = hard;
      saveBtn.textContent = u ? t('flagSend', sup) : t('add');
      saveBtn.disabled = !category || (needText && !text.value.trim());
    };
    mountPhotos(root, photos, () => {});
    refreshAlerts().then(() => { if (root.contains(text)) paint(); });
    for (const b of root.querySelectorAll('[data-cat]')) {
      b.onclick = () => {
        // Propriétaire (22 déc.) : « Il manque un produit » fait partie de Signaler et ouvre la liste des fournitures.
        if (b.dataset.cat === 'materiel' && suppliesReady()) { closeSheet(); setTimeout(openSupplies, 320); return; }
        category = b.dataset.cat;
        for (const o of root.querySelectorAll('[data-cat]')) o.setAttribute('aria-pressed', String(o === b));
        const more = root.querySelector('.flag-more');
        if (more.hidden) { more.hidden = false; more.classList.add('reveal'); }
        paint();
        if (category === 'autre' || category === 'app') text.focus();
      };
    }
    // Matériel manquant : un toucher ajoute l'item (sacs, produit, papier…).
    for (const c of root.querySelectorAll('[data-supply]')) {
      c.onclick = () => {
        const items = text.value.split(',').map((x) => x.trim()).filter(Boolean);
        const on = !items.includes(c.dataset.supply);
        text.value = (on ? [...items, c.dataset.supply] : items.filter((x) => x !== c.dataset.supply)).join(', ');
        c.setAttribute('aria-pressed', String(on));
        paint();
      };
    }
    for (const b of root.querySelectorAll('[data-urg]')) b.onclick = () => { urgent = b.dataset.urg === '1'; paint(); };
    text.addEventListener('input', paint);
    root.querySelector('[data-close]').onclick = () => { photos.forEach(deletePhoto); closeSheet(); };
    let sent = false; // deux touchers rapides pendant que le panneau se ferme : un seul signalement
    saveBtn.onclick = () => {
      if (sent) return;
      sent = true;
      const fl = { category, location: root.querySelector('#flagWhere').value.trim(), text: text.value.trim(), at: new Date().toISOString(), photos, urgent: Boolean(pick()) };
      closeSheet();
      if (state) {
        state.flags.push(fl);
        save(); renderChecklist();
        submitProblem(fl);
      } else submitProblem(fl, looseCtx());
      after?.();
    };
    paint();
  }, `<div class="sheet-actions">
      <button class="btn ghost" data-close>${t('cancel')}</button>
      <button class="btn primary" id="flagSave" disabled>${t('add')}</button>
    </div>`);
}

// Où en est le signalement : envoyé aux superviseurs? courriel parti?
const sending = new Set(); // un Set (pas WeakSet) : la fin du quart garde les photos de ceux en train de partir
const mailOn = () => Boolean(CONFIG.emailAlerts); // propriétaire (22 déc.) : pas de courriels pour l'instant
const flagNeedsWork = (fl) => (accounts() && !fl.id) || (mailOn() && fl.urgent && !fl.emailed && session.mode !== 'demo' && !FICTIVE);
function flagMailLine(fl, i) {
  const sup = alertNames();
  if (sending.has(fl)) return `<span class="mail-line">${ICON.mail}${esc(t('flagSending'))}</span>`;
  if (flagNeedsWork(fl)) {
    return `<span class="mail-line bad">${ICON.mail}${esc(t(accounts() && !fl.id ? 'flagNotSaved' : 'flagMailFail'))} <button type="button" class="link" data-retry-flag="${i}">${t('retryMail')}</button></span>`;
  }
  if (fl.urgent && !mailOn()) return accounts() ? `<span class="mail-line ok">${esc(t('flagInBoss'))}</span>` : '';
  if (fl.urgent) return `<span class="mail-line ok">${ICON.mail}${esc(FICTIVE ? t('flagTrain') : session.mode === 'demo' ? t('flagDemo') : t('flagSent', sup))}</span>`;
  return accounts() ? `<span class="mail-line ok">${esc(t('flagInBoss'))}</span>` : '';
}

async function submitProblem(fl, s = state) {
  if (prefs.simShift || prefs.simNew) { toast(t('simulationLocal')); return; }
  sfx(fl.urgent ? 'urgent' : 'flag');
  if ([...sending].some((x) => x !== fl && x.at === fl.at)) return; // déjà en train de partir (deux « retour du réseau » de suite)
  if (sending.has(fl) || !flagNeedsWork(fl)) {
    if (!sending.has(fl)) toast(t(fl.urgent ? 'flagDemo' : s.loose ? 'flagInBoss' : 'flagNoted'));
    return;
  }
  fl.uid ||= session.user?.uid || ''; // téléphone partagé : il repart seulement avec ce compte
  sending.add(fl);
  if (state === s && current === 'checklist') renderChecklist();
  try {
    if (accounts() && !fl.id) {
      const blobs = (await Promise.all((fl.photos || []).map(getPhoto))).filter(Boolean);
      fl.id = await createProblem({ category: fl.category, location: fl.location, text: fl.text, urgent: fl.urgent, at: fl.at, shiftDate: s.date, shift: s.shift }, blobs);
      if (state === s) save();
    }
    if (mailOn() && fl.urgent && !fl.emailed && session.mode !== 'demo' && !FICTIVE) { // la formation n'envoie jamais de vrai courriel (ronde 9 : ça partait)
      await sendFlagEmail(fl, s);
      fl.emailed = true;
    }
    // Annuler : le signalement disparaît (le courriel urgent déjà parti, lui, ne revient pas).
    toast(fl.urgent && mailOn() ? (FICTIVE ? t('flagTrain') : session.mode === 'demo' ? t('flagDemo') : t('flagSent', alertNames())) : t(s.loose ? 'flagInBoss' : 'flagNoted'), 'ok', fl.id ? () => undoFlag(fl, s) : null);
  } catch {
    toast(t(s.loose ? 'flagLater' : accounts() && !fl.id ? 'flagNotSaved' : 'flagMailFail'), 'bad');
  }
  sending.delete(fl);
  if (state === s) { save(); if (current === 'checklist') renderChecklist(); }
  if (training() && current === 'hub') renderHub({ animate: false }); // l'exercice « Signaler » se coche tout de suite
  if (s.loose) {
    // Pas de réseau : gardé sur le téléphone et renvoyé tout seul plus tard.
    const rest = readLoose().filter((x) => x.fl.at !== fl.at);
    write(LOOSE, flagNeedsWork(fl) ? [...rest, { fl, ctx: s }] : rest);
    if (!flagNeedsWork(fl)) (fl.photos || []).forEach(deletePhoto);
  }
}
const retryLoose = () => {
  const mine = (fl) => !fl.uid || fl.uid === session.user?.uid;
  readLoose().forEach(({ fl, ctx }) => { if (mine(fl)) submitProblem(fl, ctx); });
  // Un signalement fait hors réseau pendant le quart part aussi tout seul, sans attendre la fin du quart.
  if (state) for (const fl of state.flags || []) if (flagNeedsWork(fl) && mine(fl)) submitProblem(fl, state);
};
// Audit (19 déc.) : à la fin du quart, un signalement pas encore parti (pas de réseau) ne se perd plus :
// il passe dans la file des signalements « hors quart » (renvoyée toute seule), avec ses photos.
// Ceux en train de partir s'y rangent eux-mêmes à la fin de l'envoi (s.loose).
function parkFlags(s) {
  if (!s) return;
  s.loose = true;
  const waiting = (s.flags || []).filter((fl) => flagNeedsWork(fl) && !sending.has(fl));
  if (!waiting.length) return;
  const ctx = { name: s.name, date: s.date, shift: s.shift, loose: true };
  write(LOOSE, [...readLoose().filter((x) => !waiting.some((w) => w.at === x.fl.at)), ...waiting.map((fl) => ({ fl, ctx }))]);
}
const keptPhotos = () => [...readLoose().flatMap((x) => x.fl.photos || []), ...[...sending].flatMap((fl) => fl.photos || [])];
async function undoFlag(fl, s = state) {
  const ok = await undoProblem(fl.id);
  if (!ok) { toast(t('undoTooLate'), 'muted'); return; }
  if (s?.flags) { const i = s.flags.indexOf(fl); if (i >= 0) s.flags.splice(i, 1); }
  (fl.photos || []).forEach(deletePhoto);
  if (state === s) { save(); if (current === 'checklist') renderChecklist(); }
  toast(t(fl.urgent && fl.emailed ? 'flagUndoneMail' : 'flagUndone'), 'muted');
}

// Le courriel : une ligne et un lien. Les détails et les photos sont sur le site.
// Période de test (CONFIG.reportTo) : un seul courriel, à l'adresse de test,
// qui dit à qui il serait allé.
const problemLink = (id) => `${location.origin}${location.pathname}${id ? `#probleme=${id}` : ''}`;
async function sendFlagEmail(fl, s) {
  const L = supLang(alertTo[0]?.name) === 'en' ? 'en' : 'fr';
  const T = UI[L];
  const cat = catName(fl.category, L);
  const when = new Date(fl.at).toLocaleTimeString(L === 'en' ? 'en-CA' : 'fr-CA', { hour: '2-digit', minute: '2-digit' });
  const fd = new FormData();
  fd.append('_subject', T.mailSubject(cat, s.name));
  fd.append('_template', 'table');
  fd.append('_captcha', 'false');
  fd.append(T.mailWhat, T.mailLine(cat, fl.location, s.name, when));
  fd.append(T.mailLink, problemLink(fl.id));
  await refreshAlerts();
  const targets = CONFIG.reportTo ? [CONFIG.reportTo] : [...new Set(alertTo.map((x) => x.email).filter(Boolean))];
  if (!targets.length) throw new Error('recipient');
  if (CONFIG.reportTo) fd.append(T.mailFor, listNames(alertTo.map((x) => x.name)));
  for (const to of targets) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const r = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(to)}`, { method: 'POST', body: fd, headers: { Accept: 'application/json' }, signal: ctrl.signal });
      const out = await r.json().catch(() => ({}));
      if (!r.ok || String(out.success) === 'false') throw new Error(out.message || `HTTP ${r.status}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

// ---------- Menu ----------
// Tout ce qui sert moins souvent, en mots clairs (pas d'icône à deviner).
const switchRow = (id, label, on) => `<div class="inline-choice"><span id="${id}-label">${esc(label)}</span>
  <button type="button" class="switch" role="switch" id="${id}" aria-checked="${on}" aria-labelledby="${id}-label"><i></i></button></div>`;
// ---------- Notifications (web-push + ntfy) ----------
// Rappel 10 min avant son quart; problème urgent pour les superviseurs. Rien d'autre :
// jamais de notification pour surveiller quelqu'un (propriétaire : aider, pas surveiller).
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const b64u = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
async function deviceSub() { try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch { return null; } }
async function turnPushOn(key) {
  const perm = await Notification.requestPermission(); // doit suivre un toucher (iPhone)
  if (perm !== 'granted') throw Object.assign(new Error('denied'), { code: 'denied' });
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) });
  await request('push', { method: 'POST', body: { action: 'subscribe', sub: sub.toJSON(), lang: lang() } });
  return sub;
}
async function openNotify() {
  const lead = isBoss() || isRealAdmin();
  const needsHome = isIOS() && !standalone();
  let info = null;
  try { info = await request('push'); } catch { info = null; }
  const sub = pushSupported() && !needsHome ? await deviceSub() : null;
  const on = Boolean(sub) && Notification.permission === 'granted';
  const blocked = pushSupported() && Notification.permission === 'denied';
  openSheet(`
    <div class="sheet-head"><h2>${t('notifyTitle')}</h2></div>
    <p class="muted-line">${esc(t('notifyIntro'))}</p>
    ${!info ? `<p class="notify-note">${esc(t('notifyServer'))}</p>`
    : needsHome ? `<div class="notify-note"><b>${esc(t('notifyHomeTitle'))}</b><br>${esc(t('notifyHome'))}</div>`
    : !pushSupported() ? `<p class="notify-note">${esc(t('notifyNoSupport'))}</p>`
    : `<div class="menu-group">
        ${switchRow('nDevice', t('notifyDevice'), on)}
        ${switchRow('nRemind', t('notifyRemind'), info.remind)}
        ${lead ? switchRow('nUrgent', t('notifyUrgent'), info.urgent) : ''}
      </div>
      ${blocked ? `<p class="notify-note">${esc(t('notifyBlocked'))}</p>` : ''}
      <button class="btn ghost" id="nTest" ${on ? '' : 'disabled'}>${t('notifyTest')}</button>`}
    ${info?.ntfy ? `<div class="ntfy-box">
      <h3>${esc(t('ntfyTitle'))}</h3>
      <p>${esc(t('ntfyHow'))}</p>
      <div class="ntfy-topic"><code id="ntfyTopic">${esc(info.ntfy.topic)}</code><button class="btn ghost small" id="ntfyCopy">${t('copy')}</button></div>
      <div class="menu-group">${switchRow('nNtfy', t('ntfySwitch'), info.ntfy.on)}</div>
      <a class="text-link" href="https://ntfy.sh/${encodeURIComponent(info.ntfy.topic)}" target="_blank" rel="noopener">${esc(t('ntfyOpen'))}</a>
    </div>` : ''}
  `, (root) => {
    const flip = (el, v) => el.setAttribute('aria-checked', String(v));
    const dev = root.querySelector('#nDevice');
    if (dev) dev.onclick = async () => {
      const want = dev.getAttribute('aria-checked') !== 'true';
      dev.disabled = true;
      try {
        if (want) { await turnPushOn(info.key); flip(dev, true); root.querySelector('#nTest').disabled = false; toast(t('notifyOnToast'), 'ok'); }
        else { const s0 = await deviceSub(); if (s0) { await request('push', { method: 'POST', body: { action: 'unsubscribe', endpoint: s0.endpoint } }).catch(() => {}); await s0.unsubscribe(); } flip(dev, false); root.querySelector('#nTest').disabled = true; }
      } catch (e) { toast(e.code === 'denied' ? t('notifyBlocked') : t('notifyFail'), 'muted'); sfx('error'); }
      dev.disabled = false;
    };
    const pref = (id, key) => { const el = root.querySelector(id); if (el) el.onclick = async () => { const v = el.getAttribute('aria-checked') !== 'true'; flip(el, v); sfx('tap'); try { await request('push', { method: 'POST', body: { action: 'prefs', [key]: v, lang: lang() } }); } catch { flip(el, !v); toast(t('notifyFail'), 'muted'); } }; };
    pref('#nRemind', 'remind');
    pref('#nUrgent', 'urgent');
    root.querySelector('#nTest')?.addEventListener('click', async () => { try { const r = await request('push', { method: 'POST', body: { action: 'test' } }); toast(r.sent ? t('notifySentTest') : t('notifyFail'), r.sent ? 'ok' : 'muted'); } catch { toast(t('notifyFail'), 'muted'); } });
    const nt = root.querySelector('#nNtfy');
    if (nt) nt.onclick = async () => { const v = nt.getAttribute('aria-checked') !== 'true'; flip(nt, v); try { await request('push', { method: 'POST', body: { action: 'ntfy', on: v, test: v } }); if (v) toast(t('ntfyOnToast'), 'ok'); } catch { flip(nt, !v); toast(t('notifyFail'), 'muted'); } };
    root.querySelector('#ntfyCopy')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(info.ntfy.topic); toast(t('copied'), 'ok'); } catch { /* ignore */ } });
  });
}
// ---------- Réglages : un seul endroit, la roue dentée, sur chaque écran ----------
$('#menuBtn').addEventListener('click', () => openSettings());
document.addEventListener('click', (ev) => { if (ev.target.closest('[data-settings]')) openSettings(); });
function openSettings() {
  const shift = Boolean(state && plan);
  const signed = Boolean(session.user);
  openSheet(`
    <div class="sheet-head"><h2>${t('settings')}</h2></div>
    <div class="menu-group">
      <div class="inline-choice"><span>${t('language')}</span>
        <div class="segmented tiny" role="radiogroup">
          <button type="button" role="radio" data-mlang="fr" aria-checked="${lang() === 'fr'}">Français</button>
          <button type="button" role="radio" data-mlang="en" aria-checked="${lang() === 'en'}">English</button>
        </div>
      </div>
      <div class="inline-choice"><span>${t('theme')}</span>
        <div class="segmented tiny" role="radiogroup">
          ${['light', 'dark', 'auto'].map((k) => `<button type="button" role="radio" data-mtheme="${k}" aria-checked="${themePref() === k}">${t(`theme_${k}`)}</button>`).join('')}
        </div>
      </div>
      ${switchRow('mLarge', t('largeText'), Boolean(prefs.large))}
      ${switchRow('mSound', t('sounds'), prefs.sound !== false)}
      ${navigator.audioSession ? switchRow('mSilent', t('soundSilent'), Boolean(prefs.soundSilent)) : ''}
      ${shift ? `<div class="inline-choice"><span>${t('listOrder')}</span>
        <div class="segmented tiny" role="radiogroup">
          <button type="button" role="radio" data-mview="time" aria-checked="${state.view !== 'zone'}">${t('byTime')}</button>
          <button type="button" role="radio" data-mview="zone" aria-checked="${state.view === 'zone'}">${t('byZone')}</button>
        </div>
      </div>` : ''}
    </div>
    <div class="menu-list">
      ${signed ? `<button class="btn primary menu-item menu-prefs" id="mPrefs"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/></svg>${t('prefsTitle')}</button>` : ''}
      ${signed ? `<button class="btn ghost menu-item" id="mAccount"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>${t('account')}</button>` : ''}
      ${signed ? `<button class="btn ghost menu-item" id="mNotify"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>${t('notifyTitle')}</button>` : ''}
      ${signed && !bossWatching() ? `<button class="btn ghost menu-item" id="mEdit"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2"/></svg>${t('editHours')}</button>` : ''}
      <button class="btn ghost menu-item" id="mProto"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11M9 8h6M9 11h4"/></svg>${t('protocolMenu')}</button>
      ${isRealAdmin() ? `<button class="btn ghost menu-item" id="mView"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>${t('viewAsTitle')}</button>` : ''}
      ${shift ? `<button class="btn ghost menu-item" id="mRestart"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4"/></svg>${t('restartShort')}</button>
      <button class="btn ghost menu-item danger" id="mReset"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>${t('abandon')}</button>` : ''}
    </div>
  `, (root) => {
    for (const b of root.querySelectorAll('[data-mlang]')) {
      b.onclick = () => { closeSheet(); setLang(b.dataset.mlang); };
    }
    root.querySelector('#mLarge').onclick = (ev) => setLarge(!prefs.large, ev.currentTarget);
    root.querySelector('#mSilent')?.addEventListener('click', (ev) => {
      prefs.soundSilent = !prefs.soundSilent; savePrefs(); applyAudioSession();
      ev.currentTarget.setAttribute('aria-checked', String(prefs.soundSilent));
      sfx('tap');
    });
    root.querySelector('#mSound').onclick = (ev) => {
      prefs.sound = prefs.sound === false;
      savePrefs();
      ev.currentTarget.setAttribute('aria-checked', String(prefs.sound));
      if (prefs.sound) clank('step');
    };
    for (const b of root.querySelectorAll('[data-mtheme]')) {
      b.onclick = () => {
        for (const o of root.querySelectorAll('[data-mtheme]')) o.setAttribute('aria-checked', String(o === b));
        setTheme(b.dataset.mtheme, b);
      };
    }
    for (const b of root.querySelectorAll('[data-mview]')) {
      b.onclick = () => {
        state.view = b.dataset.mview;
        save();
        for (const o of root.querySelectorAll('[data-mview]')) o.setAttribute('aria-checked', String(o === b));
        renderChecklist();
      };
    }
    root.querySelector('#mProto').onclick = () => { closeSheet(); goProtocol(); };
    root.querySelector('#mEdit')?.addEventListener('click', () => { closeSheet(); setTimeout(() => openScheduleSheet(), 340); });
    root.querySelector('#mAccount')?.addEventListener('click', () => { closeSheet(); setTimeout(openAccount, 340); });
    root.querySelector('#mPrefs')?.addEventListener('click', () => { closeSheet(); setTimeout(() => { if (location.hash === '#preferences') openPrefs(); else location.hash = 'preferences'; }, 300); });
    root.querySelector('#mNotify')?.addEventListener('click', () => { closeSheet(); setTimeout(openNotify, 340); });
    root.querySelector('#mView')?.addEventListener('click', () => { closeSheet(); setTimeout(openViewMenu, 340); });
    root.querySelector('#mRestart')?.addEventListener('click', () => { closeSheet(); setTimeout(() => $('#restartBtn').click(), 340); });
    const reset = root.querySelector('#mReset');
    if (reset) reset.onclick = () => {
      if (!reset.dataset.armed) { reset.dataset.armed = '1'; reset.textContent = t('abandonSure'); return; }
      parkFlags(state); state = null; save(); clearPhotos(keptPhotos()); closeSheet(); openHub();
    };
  });
}

// ---------- 3. Fin de quart ----------
$('#finishBtn').addEventListener('click', () => {
  // Propriétaire : on coche quand on veut, mais on n'envoie pas avant l'heure du début du quart.
  if (notStarted()) { queueDraft(); toast(t('sendWait', sendWhen()), 'muted'); sfx('error'); return; }
  if (!canEnd()) { saveDraft({ manual: true }); return; }
  // Tout est coché : « Fin du quart » lance la fête (lapin, confettis, accord), puis le résumé.
  if (allDone()) { showAllDone(); celebrate(); confettiRain(); sfx('celebrate'); if (cheerAllowed()) sfx('cheer'); buzz('lift'); return; }
  openFinish();
});
// Le quart peut se fermer : chaque tâche cochée ou marquée « Pas pu faire », ou l'heure de fin passée.
function canEnd() {
  const tasks = planTasks();
  return tasks.length > 0 && (tasks.every((x) => state.tasks[x.id]?.done || state.tasks[x.id]?.skipped) || shiftOver());
}
$('#backBtn').addEventListener('click', () => { renderChecklist(); show('checklist'); });
$('#fNotes').addEventListener('input', (ev) => { state.notes = ev.target.value; save(); });
$('#fHandoff').addEventListener('input', (ev) => { state.handoff = ev.target.value; save(); });

// Le quart n'a pas encore commencé (ex. mardi 7:30 vu jeudi) : on peut cocher, pas envoyer.
function shiftStartAt(st = state) { const at = dateOf(st.date); at.setHours(0, toMin(st.start), 0, 0); return at; }
function notStarted() { return !practice.on && Boolean(state?.start && state?.date) && Date.now() < shiftStartAt().getTime(); }
function sendWhen() {
  const time = f(toMin(state.start));
  if (state.date === todayISO()) return t('sendAtTime', time);
  const day = dateOf(state.date).toLocaleDateString(locale(), { weekday: 'long' });
  return t('sendAtDay', day, time);
}
function openFinish() {
  if (notStarted()) { toast(t('sendWait', sendWhen()), 'muted'); sfx('error'); return; }
  paintStatic();
  const tasks = planTasks();
  const st = (x) => state.tasks[x.id] || {};
  const done = tasks.filter((x) => st(x).done).length;
  const skipped = tasks.filter((x) => st(x).skipped && !st(x).done).length;
  const open = tasks.filter((x) => !st(x).done && !st(x).skipped);

  $('#finishSummary').innerHTML = `
    <div class="stat-grid">
      <div class="stat ok"><b class="num" data-count>${done}</b><span>${t('statDone', done)}</span></div>
      <div class="stat bad"><b class="num" data-count>${skipped}</b><span>${t('statNot', skipped)}</span></div>
      <div class="stat warn"><b class="num" data-count>${state.flags.length}</b><span>${t('statFlags', state.flags.length)}</span></div>
    </div>
    ${open.length ? `<div class="panel">
      <div class="section-head" style="margin-top:0"><h2>${t('pending')}</h2><span class="num">${open.length}</span></div>
      <p class="section-note">${t('finishHint')}</p>
      ${open.map((x) => `<div class="pending" data-id="${esc(x.id)}">${icon(x)}<div class="t">${esc(x.title)}<small class="num">${f(x.start)} – ${f(x.end)}</small></div>
        <button class="btn small ghost" data-act="done" aria-label="${esc(t('done'))}">✓</button><button class="btn small flag" data-act="skip" aria-label="${esc(t('notDone'))}">✕</button></div>`).join('')}
    </div>` : `<div class="notice ok"><b>${t('allChecked')}</b></div>`}`;
  $('#fNotes').value = state.notes || '';
  $('#fHandoff').value = state.handoff || '';
  $('#sendBtn').textContent = t('saveShift');
  $('#sendBtn').disabled = false;
  if (current !== 'finish') countUp($('#finishSummary'));
  show('finish');
}

$('#finishSummary').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-act]');
  if (!b) return;
  const id = b.closest('[data-id]').dataset.id;
  const e = entry(id);
  if (b.dataset.act === 'done') {
    e.done = true; e.skipped = false; e.doneAt = new Date().toISOString();
    save(); openFinish();
  } else {
    e.skipped = true; e.done = false;
    save();
    openTask(id);
    const back = () => { if ($('#sheet').hidden) openFinish(); else setTimeout(back, 300); };
    setTimeout(back, 400);
  }
});

$('#sendBtn').addEventListener('click', saveShift);

// Le quart tel qu'il va dans l'historique : statuts, remarques, notes et
// problèmes (les photos sont déjà parties avec les courriels urgents).
function boardSummary() {
  return {
    date: state.date,
    shift: state.shift,
    special: state.special || '',
    custom: state.custom || [],
    name: state.name,
    supervisor: state.supervisor || '',
    handoff: (state.handoff || '').trim(),
    done: planTasks().filter((x) => state.tasks[x.id]?.done).length,
    total: planTasks().length,
    start: state.start,
    end: state.end,
    submittedAt: new Date().toISOString(),
    notes: state.notes || '',
    items: [...planTasks(), ...plan.overflow].map((it) => {
      const e = state.tasks[it.id] || {};
      return { id: it.id, status: e.done ? 'done' : e.skipped ? 'notdone' : 'unchecked', doneAt: e.doneAt || '', reason: e.skipped ? e.reason || '' : '', remark: e.remark || '' };
    }),
    flags: state.flags.map((fl) => ({ id: fl.id || '', category: fl.category, location: fl.location, text: fl.text, at: fl.at, urgent: Boolean(fl.urgent), emailed: Boolean(fl.emailed), photos: (fl.photos || []).length })),
  };
}

// ---------- Sauvegarde du quart en cours (propriétaire : « rien ne doit se perdre ») ----------
// Le téléphone garde tout à chaque toucher. En plus, le quart en cours part au serveur
// (marqué « en cours ») quelques secondes après chaque changement, quand l'app passe en
// arrière-plan, et avec le bouton « Enregistrer ». Si le téléphone le perd (Safari vidé,
// autre appareil, autre adresse du site), il revient tout seul depuis le serveur.
var draftTimer = null; // var : save() peut tourner avant cette ligne au démarrage
var lastDraftSig = '';
const hasProgress = (st) => Boolean(st) && (Object.entries(st.tasks || {}).some(([id, x]) => id !== 'pointage' && (x.done || x.skipped || x.remark)) || st.flags?.length > 0 || Boolean(st.notes?.trim()));
function queueDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => saveDraft(), 8000);
}
async function saveDraft({ manual = false } = {}) {
  clearTimeout(draftTimer);
  if (!state?.name || !state?.date) return;
  const offline = prefs.simShift || prefs.simNew || state.simulation; // simulations : rien ne part au serveur
  if (!offline && (manual || hasProgress(state))) {
    if (!plan || plan.forKey !== `${state.date}|${state.start}|${state.end}`) plan = shiftPlan(state);
    const summary = { ...boardSummary(), open: true };
    const sig = JSON.stringify({ ...summary, submittedAt: '' });
    if (manual || sig !== lastDraftSig) {
      const where = await publishShift(summary);
      if (where !== 'queued') lastDraftSig = sig;
      if (manual) { toast(t(where === 'queued' ? 'savedProgressLocal' : 'savedProgress'), 'ok'); sfx('save'); }
      return;
    }
  }
  if (manual) { toast(t('savedProgress'), 'ok'); sfx('save'); }
}
document.addEventListener('visibilitychange', () => { if (document.hidden && state) saveDraft(); });
addEventListener('pagehide', () => { if (state) saveDraft(); });

// Un quart « en cours » sur le serveur, à moi, d'aujourd'hui ou d'hier : on le reprend si
// ce téléphone ne l'a plus (ou en a une copie plus vieille et vide).
async function restoreDraft() {
  if (!session.user || session.mode !== 'accounts' || prefs.simShift || prefs.simNew || bossWatching()) return;
  const me = shiftName().trim().toLowerCase();
  if (!me) return;
  const { live, shifts } = await loadRecent(20).catch(() => ({ live: false, shifts: [] }));
  if (!live) return;
  const today = todayISO();
  const d = shifts.find((x) => x.open && x.name.trim().toLowerCase() === me && x.date >= addDays(today, -1) && x.date <= addDays(today, 7));
  if (!d) return;
  const same = state && state.date === d.date && state.shift === d.shift;
  if (state && !same) return; // un autre quart est ouvert ici : on n'y touche pas
  if (same && hasProgress(state) && (state.updatedAt || '') >= (d.submittedAt || '')) return; // la copie du téléphone est la plus récente
  const tasks = {};
  for (const it of d.items || []) {
    const e = {};
    if (it.status === 'done') { e.done = true; if (it.doneAt) e.doneAt = it.doneAt; }
    if (it.status === 'notdone') { e.skipped = true; if (it.reason) e.reason = it.reason; }
    if (it.remark) e.remark = it.remark;
    if (Object.keys(e).length) tasks[it.id] = it.id === 'pointage' && e.done ? { ...e, manual: true } : e;
  }
  state = {
    name: d.name, supervisor: d.supervisor || '', date: d.date, simulation: false,
    start: d.start, end: d.end, shift: d.shift, special: d.special || '', custom: d.custom || [], tasks,
    flags: (d.flags || []).map((fl) => ({ ...fl, photos: [] })),
    notes: d.notes || '', handoff: d.handoff || '', view: 'time',
    createdAt: d.submittedAt || new Date().toISOString(),
  };
  write(KEY, { ...state, updatedAt: d.submittedAt || new Date().toISOString() });
  state.updatedAt = d.submittedAt || '';
  plan = null;
  if (['auth', 'setup', 'checklist'].includes(current)) openChecklist();
  else paintStatic();
  toast(t('draftRestored'), 'ok');
}

// Fin du quart : il s'ajoute à l'historique. Pas de courriel.
async function saveShift() {
  if (prefs.simShift || prefs.simNew) { toast(t('simulationLocal')); return; }
  clearTimeout(draftTimer); // plus de brouillon : le quart final le remplace
  const btn = $('#sendBtn');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('saving');
  const { name } = state;
  const summary = boardSummary();
  const where = await publishShift(summary);
  // Audit (19 déc.) : le serveur a refusé ce quart (trop tard pour le modifier, ou invalide) : on le garde
  // ouvert sur le téléphone et on le dit, au lieu d'afficher « Enregistré ».
  if (where === 'refused') { btn.disabled = false; btn.textContent = label; toast(t('savedRefused'), 'bad'); sfx('error'); return; }
  sfx('save');
  const prevSave = editableShift();
  const keepAt = prevSave && prevSave.date === state.date && prevSave.shift === state.shift ? prevSave.savedAt : '';
  write(LAST_SHIFT, { ...state, savedAt: keepAt || new Date().toISOString() }); // 36 h après le premier envoi
  parkFlags(state);
  state = null;
  save();
  clearPhotos(keptPhotos());
  hist.loaded = false; // l'historique se recharge avec ce quart
  hist.weekLoaded = '';
  $('#sentText').textContent = t(where === 'queued' ? 'savedQueued' : 'savedText', name);
  $('#sentWin').textContent = winLine(name, summary);
  $('#editShiftBtn').hidden = false;
  // La photo du quart remplace la mascotte ici : elle arrive, on peut la pencher du doigt.
  $('#sentCrew').innerHTML = printHTML(summary, plan);
  paintStatic();
  paperPlane($('#sendBtn')); // le rapport s'envole en suivant une courbe
  show('sent');
  mountPrint($('#sentCrew'), { onTouch: () => { clearTimeout(sentTimer); $('#sentGo').hidden = true; } });
  celebrate();
  confettiRain();
  // Propriétaire : le « Bravo », puis retour tout seul au tableau de bord, avec un élan (flou de
  // mouvement) — sauf si on touche un bouton ici (on reste alors sur cette page).
  sentAutoHome();
}
let sentTimer = 0;
function sentAutoHome() {
  clearTimeout(sentTimer);
  const bar = $('#sentGo');
  bar.hidden = false;
  bar.classList.remove('run'); void bar.offsetWidth; bar.classList.add('run');
  sentTimer = setTimeout(() => {
    if (current !== 'sent') return;
    bar.hidden = true;
    navOverride = 'rush';
    openHub();
    setTimeout(() => { if (current === 'hub') { celebrate(); sfx('brim'); } }, reducedMotion() ? 0 : 520);
  }, reducedMotion() ? 2600 : 5200); // le temps de voir la photo du quart
}
for (const b of document.querySelectorAll('#sent button')) b.addEventListener('click', () => { clearTimeout(sentTimer); $('#sentGo').hidden = true; }, true);

// Une petite victoire à la fin : quart parfait, ou série de quarts complets.
// La « photo » du quart : une petite impression avec les tâches faites en mosaïque (pas le lapin).
function printHTML(summary, p) {
  const done = new Set((summary.items || []).filter((x) => x.status === 'done').map((x) => x.id));
  const tiles = (p?.items || []).filter((it) => it.kind === 'task' && done.has(it.id)).map((it) => (it.auto ? 'pointage' : it.photo)).filter(Boolean);
  const pics = [...new Set(tiles)].slice(0, 6);
  while (pics.length < 6) pics.push(['ouverture', 'desinfection', 'aspirateur', 'tuiles', 'miroirs', 'fermeture'][pics.length]);
  const d = dateOf(summary.date);
  const day = cap(d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }));
  const total = summary.total ?? (summary.items || []).length, nDone = summary.done ?? done.size;
  return `<div class="print-wrap"><div class="print-specks" aria-hidden="true"></div>
    <div class="print" role="img" aria-label="${esc(`${t('printTitle')} · ${day} · ${t('tasksDone', nDone, total)}`)}">
      <div class="print-pic">${pics.map((k, i) => `<span class="pp-tile" style="--i:${i}">${illustration(k)}</span>`).join('')}</div>
      <div class="print-cap"><b>${esc(t('printTitle'))}</b><small class="num">${esc(day)} · ${esc(t('tasksDone', nDone, total))}</small></div>
      <i class="print-glare" aria-hidden="true"></i>
    </div></div>`;
}
function winLine(name, summary) {
  const all = Object.values(read('gym-board-local', {})).flat()
    .filter((x) => x.name?.toLowerCase() === name.toLowerCase())
    .sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));
  let streak = 0;
  for (const x of all) { if (x.total && x.done === x.total) streak += 1; else break; }
  if (streak >= 2) return t('streak', streak);
  return summary.total && summary.done === summary.total ? t('perfect', summary.total) : '';
}

$('#newShiftBtn').addEventListener('click', () => openHub());
$('#editShiftBtn').addEventListener('click', reopenShift);

// Le quart enregistré aujourd'hui sur ce téléphone se modifie jusqu'à minuit
// (même quart, même personne : la nouvelle version remplace l'ancienne).
const LAST_SHIFT = 'gym-last-shift';
function editableShift() {
  const last = read(LAST_SHIFT, null);
  const mine = !session.user || last?.name === shiftName();
  return last && mine && last.savedAt && Date.now() - new Date(last.savedAt).getTime() < EDIT_HOURS * 3600e3 ? last : null; // 12 h pour corriger
}
function paintEditToday() {
  const last = editableShift();
  const box = $('#editToday');
  box.hidden = !last || Boolean(state);
  if (last) box.querySelector('span').textContent = t('editToday', SHIFTS[last.shift][lang()].short.toLowerCase());
}
function reopenShift() {
  const last = editableShift();
  if (!last) { toast(t('editLocked'), 'bad'); openHub(); return; }
  const { savedAt, ...rest } = last;
  state = rest;
  save();
  window.history.replaceState(history.state, '', location.pathname);
  openChecklist();
  toast(t('editing'));
}
$('#editToday').addEventListener('click', reopenShift);

// ---------- 5. Un quart en détail (depuis l'historique, l'Aperçu ou un ancien courriel) ----------
const STATUS_MARK = { done: '✓', notdone: '✕', unchecked: '○' };
const REVIEW_BACK = { apercu: ['apercu-keep', 'overviewShort'], history: ['history-keep', 'history'] };

let lastReview = null;
function openReview(r, opts = {}) {
  const { from = '' } = opts;
  lastReview = [r, opts];
  const back = $('#review .back');
  const [go, label] = (opts.back && REVIEW_BACK[opts.back]) || REVIEW_BACK[from] || ['home', state ? 'myShift' : 'home'];
  back.dataset.go = go;
  back.querySelector('span').dataset.t = label;
  const R = REVIEW[r.lang] || REVIEW.fr;
  const T = reportLabels(r);
  const notDone = r.items.filter((i) => i.status === 'notdone');
  const unchecked = r.items.filter((i) => i.status === 'unchecked');
  const nAttention = r.flags.length + notDone.length + unchecked.length;
  const pct = r.completion.total ? Math.round((100 * r.completion.done) / r.completion.total) : 0;
  const detail = (i) => [
    i.reason ? `<span class="rv-reason">${esc(i.reason)}</span>` : '',
    i.remark ? `<span class="rv-quote">« ${esc(i.remark)} »</span>` : '',
    i.photos?.length ? `<span class="rv-meta">${ICON.clip}${esc(i.photos.join(', '))}</span>` : '',
  ].join('');
  // Admin : « Corriger les tâches » — un toucher change le statut d'une tâche (oubli de cocher).
  const editing = Boolean(opts.edit);
  const row = (i) => editing && i.id
    ? `<li class="rv-row ${i.status} rv-editable"><button type="button" class="rv-editbtn" data-rid="${esc(i.id)}" aria-label="${esc(i.title)} : ${esc(t(`st_${i.status}`))}">
      <span class="rv-mark">${STATUS_MARK[i.status]}</span>
      <span class="rv-main"><span class="rv-title">${esc(i.title)}</span><span class="rv-meta">${esc(t(`st_${i.status}`))}</span></span>
      <span class="rv-time num">${esc(i.time.split('–')[0] || `${i.minutes} min`)}</span></button></li>`
    : `<li class="rv-row ${i.status}">
      <span class="rv-mark">${STATUS_MARK[i.status]}</span>
      <span class="rv-main"><span class="rv-title">${esc(i.title)}</span>${detail(i)}</span>
      <span class="rv-time num">${esc(i.time.split('–')[0] || `${i.minutes} min`)}</span>
    </li>`;
  // Propriétaire : chacun corrige les cases de SON quart pendant 12 h; un superviseur, n'importe quel quart, sans limite; l'admin, tout.
  const canEdit = Boolean(r.src) && opts.from === 'history' && (adminPowers() || isBoss() || ownFixable(r.src));
  const attention = [
    ...r.flags.map((fl) => `<li class="rv-flag"><span class="rv-mark">${ICON.flag}</span><span class="rv-main"><span class="rv-title">${esc(fl.category)}${fl.location ? ` · ${esc(fl.location)}` : ''}</span>${fl.text ? `<span class="rv-quote">« ${esc(fl.text)} »</span>` : ''}${fl.photos?.length ? `<span class="rv-meta">${ICON.clip}${esc(fl.photos.join(', '))}</span>` : ''}${fl.emailed ? `<span class="rv-meta">${ICON.mail}${esc(t('flagEmailed'))}</span>` : fl.urgent ? `<span class="rv-meta">${esc(t(mailOn() ? 'urgentShort' : 'urgentTag'))}</span>` : ''}${fl.id && isBoss() ? `<button type="button" class="link rv-open" data-go="problem" data-id="${esc(fl.id)}">${esc(t('openProblem'))}</button>` : ''}</span><span class="rv-time num">${esc(fl.at)}</span></li>`),
    ...notDone.map(row),
    ...unchecked.map(row),
  ];
  const nPhotos = [...r.items, ...r.flags, ...r.overflow].reduce((n, x) => n + (x.photos?.length || 0), 0);

  $('#reviewBody').innerHTML = `
    <div class="rv-head">
      <p class="eyebrow">${[r.gymName, R.title].filter(Boolean).map(esc).join(' · ')}</p>
      <h1>${esc(r.name)}</h1>
      <p class="rv-sub">${esc(r.shiftName)} · ${esc(r.weekday)} ${esc(dayMonth(r.date))} · <span class="num nowrap">${esc(r.hours)}</span></p>
      ${r.supervisor ? `<p class="rv-sub">${esc(t('supShort'))} : ${esc(r.supervisor)}</p>` : ''}
    </div>
    <div class="rv-verdict ${nAttention ? 'warn' : 'ok'}">
      <div class="rv-ring" style="--p:${pct}"><span class="num">${pct}%</span></div>
      <div>
        <b>${nAttention ? esc(R.toSee(nAttention)) : esc(R.allGood)}</b>
        <span class="num">${r.completion.done}/${r.completion.total} ${esc(T.done)}</span>
      </div>
    </div>
    ${customPanel(r)}
    ${attention.length ? `<div class="section-head"><h2>${esc(R.attention)}</h2><span class="num">${attention.length}</span></div><ul class="rv-list attention">${attention.join('')}</ul>` : ''}
    ${r.notes ? `<div class="section-head"><h2>${esc(T.notes)}</h2></div><div class="panel rv-notes">${esc(r.notes)}</div>` : ''}
    <div class="section-head"><h2>${esc(R.full)}</h2><span class="num">${r.completion.done}/${r.completion.total}</span></div>
    ${r.editedBy ? `<p class="section-note">${esc(t('editedBy', r.editedBy))}</p>` : ''}
    ${canEdit ? (editing
      ? `<div class="rv-editbar"><p>${esc(t('editHint'))}</p><div class="rv-editacts"><button type="button" class="btn ghost small" data-rvedit="cancel">${esc(t('cancel2'))}</button><button type="button" class="btn primary small" data-rvedit="save">${esc(t('editSave'))}</button></div></div>`
      : `<div class="rv-ownacts"><button type="button" class="btn ghost rv-editopen" data-rvedit="open">${esc(t('editTasks'))}</button>${ownFixable(r.src) || adminPowers() ? `<button type="button" class="btn ghost danger rv-del" data-rvdel>${esc(t('delShift'))}</button>` : ''}</div>`) : ''}
    <ul class="rv-list${editing ? ' editing' : ''}">${r.items.map(row).join('')}</ul>
    ${r.overflow.length ? `<div class="section-head"><h2>${esc(T.overflow)}</h2></div><p class="section-note">${esc(T.overflowNote(r.deficit))}</p><ul class="rv-list">${r.overflow.map(row).join('')}</ul>` : ''}
    ${r.outOfRange.length ? `<p class="section-note">${esc(T.fixed)} : ${esc(r.outOfRange.join(', '))}</p>` : ''}
    ${nPhotos ? `<p class="section-note">${esc(R.photos(nPhotos))}</p>` : ''}
    ${from ? '' : `<button class="btn ghost big overview-link" type="button" data-go="history">${esc(t('seeHistory'))}</button>`}`;
  paintStatic();
  show('review');
}
// ---------- Personnaliser mon quart (propriétaire) ----------
// L'employé met ses propres activités, avec leurs heures; elles remplacent les tâches prévues
// à ces heures. Un superviseur doit les valider : l'employé le sait avant d'ajouter, et le
// superviseur le voit dans l'historique (Valider / Refuser).
function paintCustomNote() {
  const box = $('#customNote');
  const n = state?.custom?.length || 0;
  box.hidden = false;
  box.innerHTML = n
    ? `<button type="button" class="custom-banner" data-customize><span><b>${esc(t('customBanner', n))}</b><small>${esc(t('customPending'))}</small></span>${CHEV_R}</button>`
    : `<button type="button" class="btn ghost small custom-open" data-customize>${esc(t('customize'))}</button>`;
}
document.addEventListener('click', (ev) => { if (ev.target.closest('[data-customize]') && state) openCustomize(); });
function openCustomize() {
  const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes() < 30 ? 0 : 30).padStart(2, '0')}`; };
  const draw = (root) => {
    const list = state.custom || [];
    root.querySelector('#cuList').innerHTML = list.length ? list.map((c) => `<li class="cu-row"><span class="num">${esc(f(toMin(c.start)))} – ${esc(f(toMin(c.end)))}</span><b>${esc(c.title)}</b><button type="button" class="btn small ghost" data-cu-del="${esc(c.id)}" aria-label="${esc(t('customRemove'))} ${esc(c.title)}">✕</button></li>`).join('') : '';
    const pv = root.querySelector('#cuPreview');
    const s0 = root.querySelector('#cuStart').value, e0 = root.querySelector('#cuEnd').value;
    if (s0 && e0) {
      const test = withCustom(planOf({ shift: state.shift, date: state.date, start: state.start, end: state.end, special: state.special, custom: list, lang: lang() }), [{ id: 'cpreview', title: 'x', start: s0, end: e0 }]);
      pv.textContent = test.replaced.length ? t('customReplaces', test.replaced.join(', ')) : t('customNone');
    } else pv.textContent = '';
  };
  openSheet(`<div class="sheet-head"><p class="eyebrow">${ICON.clock}${esc(t('customize'))}</p><h2>${esc(t('customTitle'))}</h2></div>
    <div class="notice warn"><b>${esc(t('customWarnTitle'))}</b>${esc(t('customWarn'))}</div>
    <ul class="cu-list" id="cuList"></ul>
    <div class="cu-form">
      <label class="field"><span>${esc(t('customName'))}</span><input id="cuTitle" maxlength="60" autocomplete="off" placeholder="${esc(t('customNamePh'))}"></label>
      <div class="cu-times">
        <label class="field"><span>${esc(t('customFrom'))}</span><input id="cuStart" type="time" value="${esc(nowHM())}"></label>
        <label class="field"><span>${esc(t('customTo'))}</span><input id="cuEnd" type="time"></label>
      </div>
      <p class="section-note" id="cuPreview" aria-live="polite"></p>
      <p class="section-note bad" id="cuMsg" aria-live="polite"></p>
    </div>`, (root) => {
    draw(root);
    root.addEventListener('input', () => { root.querySelector('#cuMsg').textContent = ''; draw(root); });
    root.addEventListener('click', (ev) => {
      const del = ev.target.closest('[data-cu-del]');
      if (!del) return;
      state.custom = (state.custom || []).filter((c) => c.id !== del.dataset.cuDel);
      save(); plan = shiftPlan(state); renderChecklist(); draw(root);
    });
    $('#cuAdd').onclick = () => {
      const title = root.querySelector('#cuTitle').value.trim();
      const start = root.querySelector('#cuStart').value, end = root.querySelector('#cuEnd').value;
      const msg = root.querySelector('#cuMsg');
      if (!title) { msg.textContent = t('customNeedName'); root.querySelector('#cuTitle').focus(); return; }
      if (!start || !end || start === end) { msg.textContent = t('customBadTime'); return; }
      state.custom = [...(state.custom || []), { id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, title, start, end }].slice(0, 8);
      save(); plan = shiftPlan(state); renderChecklist();
      root.querySelector('#cuTitle').value = ''; root.querySelector('#cuEnd').value = '';
      draw(root); sfx('save'); toast(t('customAdded'), 'ok');
    };
    $('#cuDone').onclick = closeSheet;
  }, `<button type="button" class="btn ghost" id="cuDone">${esc(t('close'))}</button><button type="button" class="btn primary" id="cuAdd">${esc(t('customAdd'))}</button>`);
}

// Le panneau « Activités personnalisées » d'un quart : ce que l'employé a mis à la place,
// ce que ça remplace, et la décision du superviseur (Valider / Refuser).
function customPanel(r) {
  const c = r.custom;
  if (!c) return '';
  const status = c.status === 'approved' ? `<span class="tag ok">${esc(t('customApproved', c.by))}</span>` : c.status === 'rejected' ? `<span class="tag bad">${esc(t('customRejected', c.by))}</span>` : `<span class="tag time">${esc(t('customToApprove'))}</span>`;
  const rows = c.list.map((x) => `<li class="rv-row"><span class="rv-mark">${ICON.clock}</span><span class="rv-main"><span class="rv-title">${esc(x.title)}</span></span><span class="rv-time num">${esc(f(toMin(x.start)))} – ${esc(f(toMin(x.end)))}</span></li>`).join('');
  const acts = isBoss() && !r.local ? `<div class="custom-acts"><button type="button" class="btn small ghost" data-custom="rejected">${esc(t('customReject'))}</button><button type="button" class="btn small primary" data-custom="approved">${esc(t('customApprove'))}</button></div>` : '';
  return `<div class="section-head"><h2>${esc(t('customSection'))}</h2>${status}</div>
    <div class="panel custom-panel" data-cdate="${esc(r.date)}" data-cshift="${c.shift}" data-cname="${esc(r.name)}"><ul class="rv-list">${rows}</ul>
    <p class="section-note">${esc(c.replaced.length ? t('customReplaces', c.replaced.join(', ')) : t('customNone'))}</p>${acts}</div>`;
}
$('#reviewBody').addEventListener('click', async (ev) => {
  const [r, opts] = lastReview || [];
  const rid = ev.target.closest('[data-rid]')?.dataset.rid;
  if (rid && opts?.edit) { // non coché → fait → pas pu faire → non coché
    const it = r.items.find((x) => x.id === rid);
    it.status = { unchecked: 'done', done: 'notdone', notdone: 'unchecked' }[it.status] || 'done';
    r.completion = { done: r.items.filter((x) => x.status === 'done').length, total: r.items.length };
    sfx(it.status === 'done' ? 'check' : 'tick', { level: r.completion.done / (r.completion.total || 1) });
    const y = scrollY; openReview(r, opts); scrollTo(0, y);
    return;
  }
  const act = ev.target.closest('[data-rvedit]')?.dataset.rvedit;
  if (act === 'open') { r.backup = JSON.stringify(r.items); openReview(r, { ...opts, edit: true }); return; }
  if (act === 'cancel') { r.items = JSON.parse(r.backup || '[]'); r.completion = { done: r.items.filter((x) => x.status === 'done').length, total: r.items.length }; openReview(r, { ...opts, edit: false }); return; }
  if (act === 'save') {
    const s = r.src;
    const items = r.items.map((x) => ({ id: x.id, status: x.status }));
    try {
      const res = await request('board', { method: 'POST', body: { action: 'edit', date: s.date, shift: s.shift, name: s.name, uid: s.uid || '', items } });
      const saved = res?.shift || { ...s, items: items.map((x) => ({ ...(s.items.find((o) => o.id === x.id) || {}), ...x })), done: r.completion.done, editedBy: session.user?.name || '' };
      keepReport(saved);
      r.src = saved; r.editedBy = saved.editedBy;
      hist.loaded = false; hist.weekLoaded = ''; hist.sig = '';
      sfx('save'); toast(t('editSaved'), 'muted');
      openReview(r, { ...opts, edit: false });
    } catch (e) { toast(t(e.status === 0 ? 'customLater' : e.message === 'locked' ? 'editLocked' : 'editServer'), 'muted'); sfx('error'); }
    return;
  }
});
// Propriétaire : chacun peut effacer son propre quart pendant 12 h (deux touchers).
$('#reviewBody').addEventListener('click', async (ev) => {
  const d = ev.target.closest('[data-rvdel]');
  if (!d || !lastReview) return;
  if (!d.dataset.armed) { d.dataset.armed = '1'; d.textContent = t('delShiftSure'); sfx('error'); setTimeout(() => { if (d.isConnected) { delete d.dataset.armed; d.textContent = t('delShift'); } }, 3500); return; }
  const src = lastReview[0].src;
  const ok = await deleteShift(src);
  if (!ok) { toast(t('histDeleteFail'), 'bad'); return; }
  hist.recent = (hist.recent || []).filter((x) => !(x.date === src.date && x.shift === src.shift && shiftKey(x) === shiftKey(src)));
  hist.loaded = true; hist.sig = '';
  toast(t('histDeleted')); sfx('toggle');
  openMine({ keep: true });
});
$('#reviewBody').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-custom]');
  if (!b) return;
  const box = b.closest('.custom-panel');
  for (const x of box.querySelectorAll('button')) x.disabled = true;
  try {
    await request('board', { method: 'POST', body: { action: 'custom', date: box.dataset.cdate, shift: Number(box.dataset.cshift), name: box.dataset.cname, status: b.dataset.custom } });
    sfx('save');
    const [r, opts] = lastReview;
    r.custom.status = b.dataset.custom;
    r.custom.by = session.user?.name || '';
    hist.loaded = false; hist.weekLoaded = '';
    openReview(r, opts);
  } catch {
    toast(t('customLater'), 'muted');
    for (const x of box.querySelectorAll('button')) x.disabled = false;
  }
});

async function openReviewFromHash() {
  try {
    const code = location.hash.slice(3);
    const r = await decodeReport(code);
    keepReport(reportEntry(r), code); // le rapport s'ajoute au dossier de ce téléphone
    openReview(r);
  } catch {
    $('#reviewBody').innerHTML = `<div class="notice bad"><b>${esc(t('reportBad'))}</b></div>`;
    paintStatic();
    show('review');
  }
}

// ---------- 6. Aperçu du gym : la semaine, le protocole, les trucs ----------
const CHEV_L = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
const CHEV_R = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (iso, n) => { const d = dateOf(iso); d.setDate(d.getDate() + n); return isoOf(d); };
const mondayOf = (iso) => addDays(iso, -((dateOf(iso).getDay() + 6) % 7));
const weekDates = (mon) => Array.from({ length: 7 }, (_, i) => addDays(mon, i));
const longDay = (iso) => cap(dateOf(iso).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }));
function weekRange(mon) {
  const a = dateOf(mon);
  const b = dateOf(addDays(mon, 6));
  const m = (d) => d.toLocaleDateString(locale(), { month: 'short' });
  return a.getMonth() === b.getMonth() ? `${a.getDate()} – ${b.getDate()} ${m(b)}` : `${a.getDate()} ${m(a)} – ${b.getDate()} ${m(b)}`;
}
const hhmm = (s) => (s ? f(toMin(s)) : '');

const AP_TABS = ['day', 'protocol', 'tips'];
const ap = { week: '', day: '', tab: AP_TABS.includes(prefs.apTab) ? prefs.apTab : 'day', tipShift: 0, data: {}, live: false, sig: '', keepNext: false };

// Plans de référence d'un jour (matin et soir), gardés en mémoire.
const refCache = new Map();
function refPlan(date, shift) {
  const k = `${date}|${shift}|${lang()}`;
  if (!refCache.has(k)) refCache.set(k, buildPlan({ shift, date, start: SHIFTS[shift].start, end: SHIFTS[shift].end, lang: lang() }));
  return refCache.get(k);
}

// Les trucs d'une tâche : ceux du bloc, plus les techniques du manuel qui vont avec.
// Pendant le quart : seulement les trucs essentiels de la tâche (3 au plus).
function tipsOf(it) {
  const key = (x) => x.replace(/\*\*/g, '').replace(/^[^:]{2,28}:\s*/, '').toLowerCase().replace(/[^a-zà-ÿ0-9]/g, '');
  const seen = new Set();
  return (it.tips || []).filter((x) => !seen.has(key(x)) && seen.add(key(x))).slice(0, 3);
}
// Onglet « Trucs » : tous les trucs de la tâche (le guide complet).
const guideOf = (it) => GUIDE[lang()][guideKey(it)] || tipsOf(it);
const tipsCallout = (it) => {
  const tips = tipsOf(it);
  return tips.length ? `<div class="callout tip"><div class="c-head">${ICON.bulb}${t('goodToKnow')}<span class="c-note">${t('tipsNote')}</span></div>${tips.map((x) => `<p>${md(x)}</p>`).join('')}</div>` : '';
};

// Statut d'une tâche dans les quarts envoyés : fait l'emporte, puis pas fait.
function statusIn(list, id) {
  let res = null;
  for (const s of list) {
    const it = s.items.find((x) => x.id === id);
    if (!it) continue;
    if (it.status === 'done') return { kind: 'done', by: s.name };
    if (it.status === 'notdone') res = { kind: 'notdone', by: s.name, reason: it.reason };
    else res ||= { kind: 'unchecked', by: s.name };
  }
  return res || { kind: list.length ? 'unchecked' : 'planned' };
}
function stateLine(st) {
  if (st.kind === 'done') return `<span class="st ok">✓ ${esc(t('doneBy', st.by, st.at))}</span>`;
  // Aider, pas surveiller : un collègue voit « Pas fait », jamais le nom de la personne (la raison va aux superviseurs).
  if (st.kind === 'notdone') { const why = SKIP_REASONS[st.reason]?.[lang()] || (bossWatching() ? st.by : ''); return `<span class="st bad">✕ ${esc(why ? t('notDoneBy', why) : t('notDone'))}</span>`; }
  if (st.kind === 'unchecked') return `<span class="st warn">○ ${esc(t('notChecked'))}</span>`;
  return `<span class="st">${esc(t('planned'))}</span>`;
}
// Le même compte partout (carte, rapport, tableau de bord) : les tâches du plan de ce quart,
// sans le pointage. Avant, la carte prenait le compte gardé (pointage inclus) : 12/13 contre 11/11.
const metricsCache = new WeakMap();
function planCount(s) {
  if (metricsCache.has(s)) return metricsCache.get(s);
  let r = null;
  try {
    const own = (s.name || '').trim().toLowerCase() === (shiftName() || '').trim().toLowerCase();
    const p = planOf({ shift: s.shift, date: s.date, start: s.start || SHIFTS[s.shift].start, end: s.end || SHIFTS[s.shift].end, special: s.special, custom: s.custom, lang: lang(), who: own ? myEmail() : '' });
    const st = new Map((s.items || []).map((i) => [i.id, i.status]));
    const ids = p.items.filter((x) => x.kind === 'task').map((x) => x.id);
    if (ids.length) r = { done: ids.filter((id) => st.get(id) === 'done').length, total: ids.length };
  } catch { r = null; }
  metricsCache.set(s, r);
  return r;
}
function metrics(s) {
  const pc = s?.date && SHIFTS[s.shift] ? planCount(s) : null;
  const done = pc ? pc.done : s.done ?? s.items.filter((i) => i.status === 'done').length;
  const total = pc ? pc.total : s.total ?? s.items.length;
  return { done, total, pct: total ? Math.round((100 * done) / total) : 0, notdone: s.items.filter((i) => i.status === 'notdone').length, flags: s.flags.length, urgent: s.flags.filter((fl) => fl.urgent).length };
}
// Rouge : urgent ou pas fait. Ambre : il reste quelque chose à voir. Vert : tout fait, rien à signaler.
const tone = (m) => (m.urgent || m.notdone ? 'bad' : m.flags || m.pct < 100 ? 'warn' : 'ok');

const HERO_ICONS = {
  shifts: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4M8 14h3M8 17h6"/></svg>',
  tips: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/></svg>',
  overview: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="5" rx="2"/><rect x="13" y="10" width="8" height="11" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/></svg>',
};
async function openApercu({ keep = false } = {}) {
  if (!ap.modeSet) ap.mode = 'overview';
  ap.modeSet = false;
  // Pendant un quart, « retour » ramène à la checklist : on le dit.
  $('#apercu .back span').dataset.t = state ? 'myShift' : 'home';
  paintStatic();
  const today = todayISO();
  if (!(keep || ap.keepNext) || !ap.day) { ap.day = today; ap.week = mondayOf(today); }
  ap.keepNext = false;
  renderApercu();
  show('apercu');
  refreshWeek();
}

async function refreshWeek() {
  const wk = ap.week;
  const { live, days } = await loadWeek(weekDates(wk));
  if (current !== 'apercu' || ap.week !== wk) return; // l'utilisateur est parti entre-temps
  const sig = `${wk}|${live}|${JSON.stringify(days)}`;
  if (sig === ap.sig) return; // rien de neuf : on ne redessine pas
  ap.sig = sig;
  ap.live = live;
  ap.data = days;
  renderApercu({ animate: false });
}

function renderApercu({ animate = true, dir = 0 } = {}) {
  const today = todayISO();
  const tipsMode = ap.mode === 'tips';
  $('#apercu').classList.toggle('mode-tips', tipsMode);
  $('#apercu').classList.toggle('mode-overview', !tipsMode);
  $('#apTitle').textContent = t(tipsMode ? 'dashTips' : 'overview');
  $('#apIcon').innerHTML = tipsMode ? HERO_ICONS.tips : HERO_ICONS.overview;
  if (tipsMode) ap.tab = 'tips';
  const dates = weekDates(ap.week);
  $('#apEyebrow').textContent = tipsMode ? [CONFIG.gymName, t('floor')].filter(Boolean).join(' · ') : [CONFIG.gymName, ap.week === mondayOf(today) ? t('thisWeek') : weekRange(ap.week)].filter(Boolean).join(' · ');
  const dayBtn = (d) => {
    const info = dayInfo(d);
    const dt = dateOf(d);
    return `<button type="button" class="wk-day${d === today ? ' today' : ''}" role="tab" aria-selected="${d === ap.day}" data-day="${d}" aria-label="${esc(longDay(d))}">
      <span class="wk-dow">${esc(dt.toLocaleDateString(locale(), { weekday: 'short' }).replace('.', ''))}</span>
      <span class="wk-num num">${dt.getDate()}</span>
      <span class="wk-z"><i class="z${info.zones[1]}">${info.zones[1]}</i><i class="z${info.zones[2]}">${info.zones[2]}</i></span>
      <span class="wk-dots">${(ap.data[d] || []).slice(0, 3).map((s) => `<i class="${tone(metrics(s))}"></i>`).join('')}</span>
    </button>`;
  };
  $('#apercuBody').innerHTML = `
    <div class="ap-weekbar">
      <button type="button" class="icon-btn" data-wk="-1" aria-label="${esc(t('prevWeek'))}">${CHEV_L}</button>
      <div class="ap-weekmid">
        <b class="num">${esc(weekRange(ap.week))}</b>
        ${ap.week !== mondayOf(today)
          ? `<button type="button" class="link" data-wk="0">${esc(t('thisWeek'))}</button>`
          : `<span class="pill ${ap.live ? 'is-live' : ''}">${esc(ap.live ? t('live') : t('thisWeek'))}</span>`}
      </div>
      <button type="button" class="icon-btn" data-wk="1" aria-label="${esc(t('nextWeek'))}">${CHEV_R}</button>
    </div>
    <div class="week" role="tablist" style="--i:${dates.indexOf(ap.day)}">${dates.map(dayBtn).join('')}</div>
    <div class="segmented ap-tabs" role="tablist">
      ${AP_TABS.map((k) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${ap.tab === k}">${esc(t(`tab_${k}`))}</button>`).join('')}
    </div>
    <div class="ap-panel" id="apPanel"></div>
    ${state ? '' : `<button class="btn primary big" type="button" data-go="home">${esc(t('startShift'))}</button>`}`;
  renderPanel({ animate, dir });
}

function renderPanel({ animate = true, dir = 0 } = {}) {
  const box = $('#apPanel');
  box.innerHTML = { tips: tipsPanel, protocol: protocolPanel }[ap.tab]?.() ?? dayPanel();
  if (ap.tab === 'day') {
    const info = dayInfo(ap.day);
    const list = ap.data[ap.day] || [];
    const st = (shift, id) => statusIn(list.filter((s) => s.shift === shift), id).kind;
    mountMap(box.querySelector('[data-map]'), {
      states: { 1: st(1, 'q1-profondeur'), 2: st(2, 'q2-profondeur') },
      mirrors: info.surfaces === 'miroirs' ? info.zones.third : null,
      date: ap.day,
      dayLabel: ap.day === todayISO() ? t('today') : cap(dateOf(ap.day).toLocaleDateString(locale(), { weekday: 'long' })),
    });
  }
  if (animate && !reducedMotion()) {
    countUp(box);
    box.style.setProperty('--dir', dir);
    box.classList.remove('swap');
    void box.offsetWidth;
    box.classList.add('swap');
  }
}

// Le jour : le plan (carte + ce qui change selon le jour) croisé avec les rapports.
function dayPanel() {
  const d = ap.day;
  const today = todayISO();
  const info = dayInfo(d);
  const L = lang();
  const list = ap.data[d] || [];
  const sent = { 1: list.filter((s) => s.shift === 1), 2: list.filter((s) => s.shift === 2) };
  const surf = info.surfaces === 'miroirs' ? `${t('mirrorsOf')} · zone ${info.zones.third}` : cap(t(info.surfaces === 'tuiles' ? 'tiles' : 'inspection'));
  const rows = {
    1: [['q1-profondeur', `${t('deepClean')} · zone ${info.zones[1]}`], ['q1-hebdo', `${t('weekly')} · ${WEEKLY_Q1[info.weekday][L].short}`], ['q1-spinning', t('spinRoom')]],
    2: [
      ['q2-profondeur', `${t('deepClean')} · zone ${info.zones[2]}`],
      ['q2-hebdo', `${t('weekly')} · ${WEEKLY_Q2[info.weekday][L].short.replace(/\*\*/g, '')}${info.walls ? ` + ${t('walls')}` : ''}`],
      ['q2-surfaces', surf],
      ['q2-poubelles', info.weekday === 2 ? t('compostWed') : t('compost')],
    ],
  };
  const sentLine = (shift) => {
    if (sent[shift].length) {
      return sent[shift].map((s) => {
        const m = metrics(s);
        return `<button type="button" class="ap-sent ${tone(m)}" data-rp="${list.indexOf(s)}"><b>${esc(s.name)}</b><span class="num">${m.done}/${m.total}</span>${CHEV_R}</button>`;
      }).join('');
    }
    return `<span class="ap-sent none">${esc(d > today ? t('upcoming') : d < today ? t('noReportDay') : t('notSent'))}</span>`;
  };
  const card = (shift) => {
    const p = refPlan(d, shift);
    return `<div class="panel ap-card">
      <div class="ap-card-head"><b>${esc(SHIFTS[shift][L].name)}</b><span class="num">${f(p.start)} – ${f(p.end)}</span></div>
      <div class="ap-sents">${sentLine(shift)}</div>
      <ul class="ap-tasks">${rows[shift].map(([id, label]) => {
        const it = p.items.find((x) => x.id === id);
        return `<li><button type="button" class="ap-task" ${it ? `data-info="${shift}|${id}"` : 'disabled'}>
          <span class="t-icon" aria-hidden="true">${it ? illustration(it.photo) : ''}</span>
          <span class="ap-what"><b>${esc(label)}</b>${stateLine(statusIn(sent[shift], id))}</span>
          ${it ? CHEV_R : ''}</button></li>`;
      }).join('')}</ul>
    </div>`;
  };

  // Ce qui a été envoyé sans être fait, et les problèmes signalés ce jour-là.
  const left = [];
  for (const shift of [1, 2]) {
    for (const s of sent[shift]) {
      for (const it of s.items) {
        if (it.status === 'done' || statusIn(sent[shift], it.id).kind === 'done' || left.some((l) => l.id === it.id)) continue;
        const ref = [...refPlan(d, shift).items, ...refPlan(d, shift).overflow].find((x) => x.id === it.id);
        left.push({ id: it.id, shift, title: ref?.title || it.id, kind: it.status, reason: it.reason });
      }
    }
  }
  const flags = list.flatMap((s) => s.flags.map((fl) => ({ ...fl, by: s.name })));

  return `
    <div class="panel ap-mapcard">
      <div class="ap-dayhead"><h2>${esc(longDay(d))}</h2>${d === today ? `<span class="pill is-live">${esc(t('today'))}</span>` : ''}</div>
      <div data-map></div>
      <div class="legend">${['done', 'planned', 'unchecked', 'notdone'].map((k) => `<span><i class="sw ${k}"></i>${esc(t('legend')[k])}</span>`).join('')}</div>
    </div>
    <div class="ap-cards">${card(1)}${card(2)}</div>
    ${left.length ? `<div class="panel"><div class="ap-card-head"><h2>${t('stillToDo')}</h2><span class="num">${left.length}</span></div>
      ${left.some((l) => l.kind === 'notdone') ? `<ul class="ap-list">${left.filter((l) => l.kind === 'notdone').map((l) => `<li class="ap-row"><span class="ap-who">${esc(SHIFTS[l.shift][L].short)}</span><span class="ap-what">${esc(l.title)}</span><span class="st bad">✕ ${esc(SKIP_REASONS[l.reason]?.[L] || t('notDone'))}</span></li>`).join('')}</ul>` : ''}
      ${left.some((l) => l.kind !== 'notdone') ? `<p class="block-label left-label">○ ${esc(t('notChecked'))}</p><div class="left-chips">${left.filter((l) => l.kind !== 'notdone').map((l) => `<span>${esc(l.title)}</span>`).join('')}</div>` : ''}</div>` : ''}
    ${flags.length ? `<div class="panel"><h2>${t('flags')}</h2>${flags.map((fl) => `<div class="flag-item">${ICON.flag}<div><b>${esc(FLAG_CATEGORIES[fl.category]?.[L] || fl.category)}</b>${fl.location ? ` · ${esc(fl.location)}` : ''}<br>${esc(fl.text)}<br><small class="num">${esc(fl.by)}${fl.at ? ` · ${clock(fl.at)}` : ''}</small></div></div>`).join('')}</div>` : ''}`;
}

// Le protocole : toute la journée, matin et soir, tel que le manuel le prévoit
// (horaires de référence), avec les règles du roulement et les priorités.
function protocolPanel() {
  const d = ap.day;
  const info = dayInfo(d);
  const L = lang();
  const col = (shift) => {
    const p = refPlan(d, shift);
    return `<div class="panel proto-col">
      <div class="ap-card-head"><b>${esc(SHIFTS[shift][L].name)}</b><span class="num">${f(p.start)} – ${f(p.end)}</span></div>
      <ol class="proto-list">${p.items.map((it) => (it.kind === 'task'
        ? `<li><button type="button" class="proto-row" data-info="${shift}|${it.id}">
            <span class="num proto-t">${f(it.start)}</span>
            <span class="t-icon" aria-hidden="true">${illustration(it.photo)}</span>
            <span class="proto-what"><b>${esc(it.title)}</b>${it.summary ? `<small>${esc(it.summary)}</small>` : ''}</span>
            <span class="num proto-m">${it.minutes} min</span></button></li>`
        : `<li class="proto-break"><span class="num proto-t">${f(it.start)}</span><span>${esc(it.title)} · <span class="num">${it.minutes} min</span></span></li>`)).join('')}</ol>
    </div>`;
  };
  const surf = info.surfaces === 'miroirs' ? `${t('mirrorsOf')} · zone ${info.zones.third}` : cap(t(info.surfaces === 'tuiles' ? 'tiles' : 'inspection'));
  const glance = [
    t('deepShort', t('morning'), info.zones[1]),
    t('deepShort', t('evening'), info.zones[2]),
    `${t('evening')} : ${surf}`,
    ...(info.walls ? [`${t('evening')} : ${t('walls')}`] : []),
    info.weekday === 2 ? t('compostWed') : t('compost'),
  ];
  return `<p class="section-note">${esc(t('protoLede'))}</p>
    <div class="panel proto-glance"><h2>${esc(longDay(d))}</h2><div class="facts">${glance.map((g) => `<span class="fact">${esc(g)}</span>`).join('')}</div></div>
    <div class="ap-cards">${col(1)}${col(2)}</div>
    ${rotationPanel(d)}`;
}
// « Comment ça tourne » (propriétaire : plus beau, et écrit pour les employés) :
// les 6 prochaines zones en profondeur, puis chaque règle avec son image.
function rotationPanel(d) {
  const L = lang();
  const sessions = [];
  for (let i = 0; sessions.length < 6; i++) {
    const day = addDays(d, i), z = dayInfo(day).zones;
    const wd = cap(dateOf(day).toLocaleDateString(locale(), { weekday: 'short' }).replace('.', ''));
    sessions.push({ wd, part: t('morning'), z: z[1], first: i === 0 }, { wd, part: t('evening'), z: z[2], first: false });
  }
  const strip = sessions.slice(0, 6).map((x, i) => `<li class="rot-s z${x.z}${i === 0 ? ' now' : ''}"><small>${esc(x.wd)} · ${esc(x.part)}</small><b>${esc(x.z)}</b></li>`).join('<li class="rot-arrow" aria-hidden="true">›</li>');
  const rules = t('rotRules').map((r) => `<li class="rot-rule"><span class="t-icon" aria-hidden="true">${illustration(r.icon)}</span><span class="rot-txt"><b>${esc(r.title)}</b><span>${esc(r.text)}</span></span></li>`).join('');
  return `<section class="panel proto-rot" aria-labelledby="rotH">
    <h2 id="rotH">${esc(t('protoRules'))}</h2>
    <p class="rot-lede">${esc(t('rotLede'))}</p>
    <ol class="rot-strip">${strip}</ol>
    <ul class="rot-rules">${rules}</ul>
  </section>`;
}

// Les trucs : par tâche du quart choisi, ou les bases du manuel.
function tipsPanel() {
  const shift = ap.tipShift || state?.shift || (new Date().getHours() < 12 ? 1 : 2);
  return `<div class="segmented ap-sub" role="tablist">${[[1, t('morning')], [2, t('evening')], [3, t('basics')]].map(([k, l]) => `<button type="button" role="tab" data-tipshift="${k}" aria-selected="${k === shift}">${esc(l)}</button>`).join('')}</div>
    <div id="tipList">${tipList(shift)}</div>`;
}
function tipList(shift) {
  const L = lang();
  if (shift === 3) {
    return `<div class="callout tip"><div class="c-head">${ICON.info}${t('priorities')}</div>${PRIORITY_ORDER[L].map((p, i) => `<p><b class="num">${i + 1}.</b> ${esc(p)}</p>`).join('')}</div>
      <div class="panel ap-tips"><h2>${t('techniques')}</h2>
        ${[...TECHNIQUES[L], { area: 'bureaux', text: WALL_TECHNIQUE[L] }].filter((x) => x.key !== 'murs').map((tip) => `<div class="tip-row">${illustration(tipIcon(tip.area, tip.key))}<p>${md(tip.text)}</p></div>`).join('')}
      </div>`;
  }
  const p = refPlan(ap.day, shift);
  const seenKey = new Set(); // les guenilles (3 tournées) et les miroirs (2 moitiés) : une seule carte
  const tasks = p.items.filter((x) => x.kind === 'task' && !seenKey.has(guideKey(x) || x.id) && seenKey.add(guideKey(x) || x.id))
    .map((it) => ({ it, tips: guideOf(it) })).filter((x) => x.tips.length);
  return `<p class="section-note">${esc(t('tipsLede'))}</p>
    <div class="tipcards">${tasks.map(({ it, tips }) => `
      <div class="tipcard">
        <button type="button" class="tc-head" aria-expanded="false">
          <span class="t-icon" aria-hidden="true">${illustration(it.photo)}</span>
          <span class="tc-title"><b>${esc(it.title)}</b><small class="num">${f(it.start)} · ${esc(t('nTips', tips.length))}</small></span>
          ${CHEV_R}
        </button>
        <div class="tc-body"><div><ul>${tips.map((x) => `<li>${md(x)}</li>`).join('')}</ul>
          <button type="button" class="link" data-info="${shift}|${it.id}">${esc(t('seeSteps'))}</button></div></div>
      </div>`).join('')}</div>`;
}

const TIP_ICONS = { accueil: 'ouverture', gym: 'points-contact', cardio: 'desinfection', zone: 'inspection', surfaces: 'miroirs', bureaux: 'bureaux', muscu: 'aspirateur', buanderie: 'guenilles', dechets: 'poubelles' };
const tipIcon = (area, key) => (key === 'tuiles' ? 'tuiles' : TIP_ICONS[area] || 'inspection');

// Consignes d'une tâche, en lecture (depuis l'Aperçu).
function openTaskInfo(shift, id) {
  const it = refPlan(ap.day, shift).items.find((x) => x.id === id);
  if (!it) return;
  const L = lang();
  openSheet(`
    <div class="sheet-hero">
      ${taskVisual(it)}
      <div class="sheet-head">
        <p class="eyebrow">${esc(SHIFTS[shift][L].short)} · ${esc(AREAS[it.area]?.[L] || '')}</p>
        <h2>${esc(it.title)}</h2>
        <div class="meta-row"><span class="pill num">${f(it.start)} – ${f(it.end)}</span><span class="pill num">${it.minutes} min</span>${it.zone ? `<span class="pill">Zone ${it.zone}</span>` : ''}</div>
      </div>
    </div>
    <div><p class="block-label">${t('steps')}</p><ol class="steps static">${it.steps.map((s) => `<li><span class="step"><span class="step-text">${md(s)}</span></span></li>`).join('')}</ol></div>
    ${it.tvTable ? `<figure class="visual map-visual"><figcaption class="block-label">${t('channels')}</figcaption>${tvDiagram(TV_CHANNELS)}</figure>` : ''}
    ${tipsCallout(it)}
    ${whyBox(it)}
    ${isBoss() ? `<button type="button" class="link flag-link" data-rtask="${esc(it.title)}">${ICON.flag}${esc(t('rtButton'))}</button>` : ''}
  `, (root) => {
    const mapBox = root.querySelector('[data-map]');
    if (mapBox) mountMap(mapBox, it.deep ? { highlight: it.zone, date: ap.day } : { mirrors: it.zone, date: ap.day });
  });
}
// La fiche d'une tâche dans le quart d'un employé (superviseur) : les étapes, les trucs, et deux
// boutons — signaler la tâche (au coin des superviseurs) ou ouvrir la fiche de la personne.
function openGlanceTask(id) {
  const tg = glanceTarget;
  const it = tg && shiftFacts(tg).items.find((x) => x.id === id);
  if (!it) return;
  openSheet(`
    <div class="sheet-hero">
      ${it.deep || (it.zone && it.photo === 'miroirs') ? '' : taskVisual(it)}
      <div class="sheet-head">
        <p class="eyebrow">${esc(t('glTaskOf', tg.name))}</p>
        <h2>${esc(it.title)}</h2>
        <div class="meta-row"><span class="pill num">${f(it.start)} – ${f(it.end)}</span><span class="pill num">${it.minutes} min</span>${it.zone ? `<span class="pill">Zone ${it.zone}</span>` : ''}</div>
      </div>
    </div>
    ${it.steps?.length ? `<div><p class="block-label">${t('steps')}</p><ol class="steps static">${it.steps.map((s) => `<li><span class="step"><span class="step-text">${md(s)}</span></span></li>`).join('')}</ol></div>` : ''}
    ${tipsCallout(it)}
    ${whyBox(it)}
    ${!(it.deep || (it.zone && it.photo === 'miroirs')) && spotOf(it) ? miniMap(spotOf(it), tg.date) : ''}
    ${it.deep || (it.zone && it.photo === 'miroirs') ? taskVisual(it) : ''}
    <div class="gt-acts"><button type="button" class="btn ghost" data-rtask="${esc(it.title)}">${ICON.flag}<span>${esc(t('rtButton'))}</span></button>
    ${tg.email ? `<button type="button" class="btn ghost" data-pfopen="${esc(tg.email)}" data-close-first>${HUB_ICO.team}<span>${esc(t('glProfile', tg.name))}</span></button>` : ''}</div>
  `, (root) => {
    const mapBox = root.querySelector('[data-map]');
    if (mapBox) mountMap(mapBox, it.deep ? { highlight: it.zone, date: tg.date } : { mirrors: it.zone, date: tg.date });
  });
}
document.addEventListener('click', (ev) => {
  const g = ev.target.closest('[data-gltask]');
  if (g) { openGlanceTask(g.dataset.gltask); return; }
  const r = ev.target.closest('[data-rtask]');
  if (r) { const title = r.dataset.rtask; closeSheet(); setTimeout(() => openReportTask(title), 340); return; }
  if (ev.target.closest('[data-close-first]')) closeSheet();
}, true);

function changeWeek(n) {
  const today = todayISO();
  if (n === 0) { ap.week = mondayOf(today); ap.day = today; } else { ap.week = addDays(ap.week, 7 * n); ap.day = addDays(ap.day, 7 * n); }
  ap.data = {};
  ap.sig = '';
  renderApercu({ dir: n || 0 });
  refreshWeek();
}
function selectDay(d) {
  if (d === ap.day) return;
  const dir = d > ap.day ? 1 : -1;
  if (mondayOf(d) !== ap.week) { ap.day = d; changeWeek(dir); ap.day = d; return; }
  ap.day = d;
  const week = $('#apercuBody .week');
  week.style.setProperty('--i', weekDates(ap.week).indexOf(d));
  for (const b of week.querySelectorAll('[data-day]')) b.setAttribute('aria-selected', String(b.dataset.day === d));
  renderPanel({ dir });
}

function openDayReport(i) {
  const s = (ap.data[ap.day] || [])[Number(i)];
  if (s) openReview(summaryReport(s), { from: 'apercu' });
}

// Un quart de l'historique, présenté en détail dans la langue de celui qui regarde
// (les remarques restent telles qu'écrites).
function summaryReport(s) {
  const L = lang();
  const p = planOf({ shift: s.shift, date: s.date, start: s.start || SHIFTS[s.shift].start, end: s.end || SHIFTS[s.shift].end, special: s.special, custom: s.custom, lang: L });
  const st = new Map(s.items.map((i) => [i.id, i]));
  const line = (it, withTime = true) => {
    const x = st.get(it.id) || {};
    return { id: it.id, time: withTime ? `${f(it.start)}–${f(it.end)}` : '', title: it.title, minutes: it.minutes, status: x.status || 'unchecked', doneAt: clock(x.doneAt), reason: x.reason ? SKIP_REASONS[x.reason]?.[L] || '' : '', remark: x.remark || '', photos: [] };
  };
  const items = p.items.filter((x) => x.kind === 'task').map((it) => line(it));
  return {
    lang: L, gymName: CONFIG.gymName, supervisor: s.supervisor || '', name: s.name, date: s.date, weekday: p.weekdayName, shiftName: p.shiftName, submittedAt: s.submittedAt || '',
    hours: `${f(p.start)} – ${f(p.end)}`, items, overflow: p.overflow.map((it) => line(it, false)).filter((i) => i.status !== 'unchecked'), deficit: fmtDuration(p.deficit, L), outOfRange: [],
    flags: s.flags.map((fl) => ({ category: FLAG_CATEGORIES[fl.category]?.[L] || fl.category, location: fl.location, text: fl.text, at: clock(fl.at), photos: [], urgent: fl.urgent, emailed: fl.emailed, id: fl.id || '' })),
    notes: s.notes || '', completion: { done: items.filter((i) => i.status === 'done').length, total: items.length },
    custom: s.custom?.length ? { list: s.custom, replaced: p.replaced, status: s.customStatus || 'pending', by: s.customBy || '', shift: s.shift } : null,
    src: s, editedBy: s.editedBy || '',
  };
}

// Un rapport ouvert depuis un courriel, rangé dans le dossier de ce téléphone.
function reportEntry(r) {
  const back = (table, label) => Object.keys(table).find((k) => table[k].fr === label || table[k].en === label) || '';
  return {
    date: r.date,
    shift: r.shift || (Object.values(SHIFTS).find((s) => s.fr.name === r.shiftName || s.en.name === r.shiftName)?.id ?? 2),
    name: r.name, supervisor: r.supervisor || '', start: r.start || '', end: r.end || '', submittedAt: r.submittedAt || '',
    done: r.completion?.done, total: r.completion?.total,
    items: [...r.items, ...(r.overflow || [])].filter((i) => i.id).map((i) => ({ id: i.id, status: i.status, doneAt: '', reason: back(SKIP_REASONS, i.reason) })),
    flags: r.flags.map((fl) => ({ category: back(FLAG_CATEGORIES, fl.category) || 'autre', location: fl.location || '', text: fl.text, at: '' })),
  };
}

$('#apercuBody').addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-wk], [data-day], [data-tab], [data-tipshift], [data-rp], [data-info], .tc-head');
  if (!el || el.disabled) return;
  const ds = el.dataset;
  if (ds.wk !== undefined) changeWeek(Number(ds.wk));
  else if (ds.day) selectDay(ds.day);
  else if (ds.tab) {
    if (ds.tab === ap.tab) return;
    const dir = AP_TABS.indexOf(ds.tab) > AP_TABS.indexOf(ap.tab) ? 1 : -1;
    ap.tab = ds.tab;
    prefs.apTab = ap.tab;
    savePrefs();
    for (const b of document.querySelectorAll('#apercuBody [data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === ap.tab));
    renderPanel({ dir });
  } else if (ds.tipshift) {
    ap.tipShift = Number(ds.tipshift);
    for (const b of document.querySelectorAll('#apercuBody [data-tipshift]')) b.setAttribute('aria-selected', String(b === el));
    const list = $('#tipList');
    list.innerHTML = tipList(ap.tipShift);
    list.classList.remove('swap'); void list.offsetWidth; list.classList.add('swap');
  } else if (ds.rp !== undefined) openDayReport(ds.rp);
  else if (ds.info) { const [s, id] = ds.info.split('|'); openTaskInfo(Number(s), id); }
  else if (el.classList.contains('tc-head')) {
    const card = el.closest('.tipcard');
    const open = !card.classList.contains('open');
    card.classList.toggle('open', open);
    card.classList.toggle('alive', open);
    el.setAttribute('aria-expanded', String(open));
  }
});

// Glisser le panneau vers la gauche ou la droite : jour suivant ou précédent.
(() => {
  let g = null;
  const body = $('#apercuBody');
  body.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !e.target.closest('#apPanel') || e.target.closest('.floor, .gym3d')) return;
    g = { x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  body.addEventListener('pointerup', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    g = null;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 45) selectDay(addDays(ap.day, dx < 0 ? 1 : -1));
  });
  body.addEventListener('pointercancel', () => { g = null; });
})();

// ---------- 7. Historique : chaque quart enregistré, le plus récent en haut ----------
// Pas de journées vides ni de « manqué » : seulement ce qui a été enregistré.
// Le superviseur ouvre la page et voit d'un coup d'œil si tout a été fait.
const RECENT_MAX = 1000; // le serveur en donne au plus 1000 (l'année des superviseurs)
const hist = { mode: 'upcoming', period: 'all', who: '', up: '', week: '', recent: [], days: {}, weekLoaded: '', loaded: false, live: false, sig: '', view: [] };

function openHistory({ keep = false, team = false } = {}) {
  $('#history .back span').dataset.t = state ? 'myShift' : 'home';
  paintStatic();
  if (!keep || !hist.week) hist.week = mondayOf(todayISO());
  if (!keep || !hist.up) { hist.up = mondayOf(todayISO()); hist.mode = 'upcoming'; }
  if (team || (!keep && bossWatching())) { hist.mode = 'recent'; hist.period = 'day'; hist.who = ''; } // le patron arrive sur la journée de toute l'équipe
  if (training() && bossWatching() && !prefs.trainSeen?.reports) { prefs.trainSeen = { ...(prefs.trainSeen || {}), reports: true }; savePrefs(); } // un exercice de la formation
  renderHistory({ animate: !keep });
  show('history');
  refreshHistory();
  if (bossWatching()) refreshBossCount();
}

async function refreshHistory() {
  const { mode, week } = hist;
  if (mode === 'upcoming') { // le tableau de bord a besoin des quarts passés pour ses chiffres
    if (hist.loaded || bossWatching()) return;
    const r = await loadRecent(500);
    if (current !== 'history' || hist.mode !== 'upcoming') return;
    hist.recent = r.shifts; hist.loaded = true; hist.live = r.live;
    renderHistory({ animate: false });
    return;
  }
  const res = mode === 'week' ? await loadWeek(weekDates(week)) : await loadRecent(bossWatching() ? RECENT_MAX : 500);
  if (current !== 'history' || hist.mode !== mode || hist.week !== week) return; // parti entre-temps
  const fresh = mode === 'week' ? hist.weekLoaded !== week : !hist.loaded;
  if (mode === 'week') { hist.days = res.days; hist.weekLoaded = week; } else { hist.recent = res.shifts; hist.loaded = true; }
  hist.live = res.live;
  const sig = JSON.stringify([mode, week, res.live, mode === 'week' ? res.days : res.shifts]);
  if (sig === hist.sig && !fresh) return; // rien de neuf : on ne redessine pas
  hist.sig = sig;
  renderHistory({ animate: fresh });
}

const dayTitle = (d) => {
  const today = todayISO();
  return d === today ? `${t('today')} · ${dayMonth(d)}` : d === addDays(today, -1) ? `${t('yesterday')} · ${dayMonth(d)}` : longDay(d);
};

function histCard(s, i) {
  const m = metrics(s);
  const L = lang();
  const { urgent } = m;
  const unchecked = Math.max(0, m.total - m.done - m.notdone);
  const all = m.total && m.done === m.total;
  const tags = [
    s.open ? `<span class="tag now">${esc(t('inProgress'))}</span>` : '',
    s.ghost ? `<span class="tag ghost">${esc(t('ghostTag'))}</span>` : '',
    s.custom?.length ? `<span class="tag ${s.customStatus === 'approved' ? 'ok' : s.customStatus === 'rejected' ? 'bad' : 'time'}">${esc(t(s.customStatus === 'approved' ? 'customTagOk' : s.customStatus === 'rejected' ? 'customTagNo' : 'customTagPending'))}</span>` : '',
    m.flags ? `<span class="tag bad">⚑ ${esc(t('nFlags', m.flags))}${urgent ? ` · ${esc(t('nUrgent', urgent))}` : ''}</span>` : '',
    m.notdone ? `<span class="tag bad">${esc(t('nNotDone', m.notdone))}</span>` : '',
    !all && unchecked && !s.open ? `<span class="tag time">${esc(t('nUnchecked', unchecked))}</span>` : '',
    s.notes || s.items.some((x) => x.remark) ? `<span class="tag note">${esc(t('remarks'))}</span>` : '',
  ].join('');
  return `<button type="button" class="rp-card hi-card ${tone(m)}" data-hi="${i}" data-fk="${esc(`${s.date}|${s.shift}|${s.uid || s.name}`)}" style="--k:${Math.min(i, 8)}">
    <span class="rv-ring small ${all ? 'r-ok' : 'r-warn'}" style="--p:${m.pct}"><span class="num">${m.pct}%</span></span>
    <span class="rp-main">
      <span class="hi-top"><b>${esc(s.name?.trim() || t('employeeUnknown'))}</b><span class="hi-meta num">${esc(SHIFTS[s.shift][L].short)}${s.start ? ` · ${hhmm(s.start)} – ${hhmm(s.end)}` : ''}</span></span>
      <span class="hi-result ${all ? 'ok' : ''}">${all ? '✓ ' : ''}${esc(t('tasksDone', m.done, m.total))}</span>
      ${tags ? `<span class="tags">${tags}</span>` : ''}
    </span>${CHEV_R}</button>`;
}

// Le tableau de bord « Mes shifts » : la carte du quart (la seule pièce forte), deux chiffres,
// la semaine, la liste, les raccourcis.
function heroCard() {
  const live = state?.name && state?.date ? state : null;
  const nx = !live && nextShift();
  if (!live && !nx) {
    return { skip: '', html: `<section class="d-hero empty"><p class="dh-label">${esc(t('schedTitle'))}</p><p class="dh-empty">${esc(t('schedEmpty'))}</p><button type="button" class="dh-btn" data-sched>${esc(t('schedSet'))}</button></section>` };
  }
  const date = live ? live.date : nx.date;
  const start = live ? live.start : nx.start, end = live ? live.end : nx.end;
  const left = Math.ceil((startAt({ date, start }) - Date.now()) / 6e4);
  let side;
  if (live) {
    const tasks = shiftPlan(live).items.filter((x) => x.kind === 'task');
    const done = tasks.filter((x) => live.tasks?.[x.id]?.done).length;
    const pct = tasks.length ? Math.round((100 * done) / tasks.length) : 0;
    side = `<span class="dh-ring" style="--p:${pct}" role="img" aria-label="${esc(`${done}/${tasks.length} ${t('tasks')}`)}"><b class="num">${done}/${tasks.length}</b></span>`;
  } else side = `<span class="dh-chip num">${esc(left > 0 ? countdown(left) : t('nbGo'))}</span>`;
  return { skip: date, html: `<section class="d-hero${live ? ' is-live' : ''}">
    <div class="dh-top"><p class="dh-label">${esc(t(live ? 'nowShiftLabel' : 'nbNext'))}</p>${side}</div>
    <p class="dh-day">${esc(cap(dayWord(date)))}<span>${esc(SHIFTS[detectShift(start, end)][lang()].short)}</span></p>
    <p class="dh-time num">${nb(f(toMin(start)))}<span> – ${nb(f(toMin(end)))}</span></p>
    <button type="button" class="dh-btn" data-hnext>${esc(t(live ? 'ovBack' : 'ovStart'))}</button>
  </section>` };
}
// Deux chiffres : les quarts faits cette semaine (sur ceux prévus) et les tâches faites sur 30 jours.
function myDoneShifts() {
  const me = shiftName().trim().toLowerCase();
  return (hist.recent || []).filter((x) => !x.open && (isMine(x) || (x.name || '').trim().toLowerCase() === me));
}
function dashStats() {
  const today = todayISO(), mon = mondayOf(today);
  const mine = myDoneShifts();
  const sc = mySchedule() || {};
  const planned = [0, 1, 2, 3, 4, 5, 6].filter((i) => mySched(addDays(mon, i))).length;
  const week = new Set(mine.filter((x) => x.date >= mon && x.date <= today).map((x) => x.date)).size;
  const span = mine.filter((x) => x.date >= addDays(today, -29));
  const tot = span.reduce((a, x) => a + metrics(x).total, 0), dn = span.reduce((a, x) => a + metrics(x).done, 0);
  const pct = tot ? Math.round((100 * dn) / tot) : null;
  const wait = !hist.loaded;
  return `<div class="d-stats">
    <div class="d-stat"><p class="ds-label wk">${esc(t('dsWeek'))}</p><p class="ds-num num">${wait ? '–' : week}<small>/${planned}</small></p><p class="ds-sub">${esc(t('dsWeekSub'))}</p></div>
    <div class="d-stat"><p class="ds-label mo">${esc(t('dsMonth'))}</p><p class="ds-num num">${wait || pct === null ? '–' : `${pct}<small>%</small>`}</p><p class="ds-sub">${esc(t('dsMonthSub'))}</p></div>
  </div>`;
}
// Le bas du tableau de bord (propriétaire : « plus ergonomique ») : de grandes rangées à toucher,
// sans flèches de semaine. À venir : les prochains quarts de l'horaire. Derniers quarts : les 3
// derniers enregistrés, « Tout voir » ouvre la liste complète.
const dDate = (d) => `<span class="d-date" aria-hidden="true"><small>${esc(cap(dateOf(d).toLocaleDateString(locale(), { weekday: 'short' }).replace('.', '')))}</small><b class="num">${dateOf(d).getDate()}</b></span>`;
function upcomingShifts(skip, n = 4) {
  const sc = mySchedule() || {};
  const today = todayISO();
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const out = [];
  for (let i = 0; i < 28 && out.length < n; i++) {
    const d = addDays(today, i);
    const p = mySched(d);
    if (!p?.start) continue;
    if (d === today && (editableShift() || nowMin >= toMin(p.end))) continue;
    if (d === skip && state?.date === d) continue; // le quart déjà ouvert vit dans la carte du haut
    out.push({ ...p, date: d });
  }
  return out;
}
function dashUpcoming(skip) {
  const list = upcomingShifts(skip);
  const rows = list.map((p) => {
    const left = Math.ceil((startAt(p) - Date.now()) / 6e4);
    const first = p.date === skip;
    return `<button type="button" class="d-shift${first ? ' is-next' : ''}" data-up="${p.date}">${dDate(p.date)}<span class="d-st"><b class="num">${nb(f(toMin(p.start)))} – ${nb(f(toMin(p.end)))}</b><small>${esc(first ? t('nbNext') : p.date === todayISO() || p.date === addDays(todayISO(), 1) ? cap(dayWord(p.date)) : SHIFTS[detectShift(p.start, p.end)][lang()].short)}</small></span><span class="d-left num">${esc(left > 0 ? countdown(left) : t('nbGo'))}</span>${CHEV_R}</button>`;
  }).join('');
  return `<section class="d-card d-up" aria-labelledby="dUpH"><div class="d-head"><h2 id="dUpH">${esc(t('upcoming'))}</h2></div>
    ${rows || `<p class="d-none">${esc(t(mySchedule() && Object.keys(mySchedule()).length ? 'upNoneSoon' : 'upEmpty'))}</p>`}</section>`;
}
function dashRecent() {
  const mine = myDoneShifts().sort((a, b) => b.date.localeCompare(a.date) || (b.submittedAt || '').localeCompare(a.submittedAt || ''));
  hist.view = mine;
  const row = (x, i) => { const m = metrics(x); const all = m.total && m.done === m.total; return `<button type="button" class="d-shift" data-hi="${i}">${dDate(x.date)}<span class="d-st"><b class="num">${x.start ? `${nb(hhmm(x.start))} – ${nb(hhmm(x.end))}` : esc(SHIFTS[x.shift][lang()].short)}</b><small>${esc(SHIFTS[x.shift][lang()].short)}</small></span><span class="rv-ring small ${all ? 'r-ok' : 'r-warn'}" style="--p:${m.pct}"><span class="num">${m.pct}%</span></span>${CHEV_R}</button>`; };
  const body = !hist.loaded ? '<div class="hi-skel" aria-hidden="true"><i></i><i></i></div>' : mine.length ? mine.slice(0, 3).map(row).join('') : `<p class="d-none">${esc(t('histEmpty'))}</p>`;
  return `<section class="d-card d-past" aria-labelledby="dPastH"><div class="d-head"><h2 id="dPastH">${esc(t('dashRecent'))}</h2>${mine.length > 3 ? `<button type="button" class="link" data-allpast>${esc(t('seeAll'))}</button>` : ''}</div>${body}</section>`;
}
document.addEventListener('click', (ev) => {
  if (!ev.target.closest('[data-allpast]')) return;
  const mine = hist.view;
  openSheet(`<div class="sheet-head"><h2>${esc(t('dashRecent'))}</h2></div><div class="d-sheetlist">${mine.map((x, i) => { const m = metrics(x); const all = m.total && m.done === m.total; return `<button type="button" class="d-shift" data-pastone="${i}">${dDate(x.date)}<span class="d-st"><b class="num">${x.start ? `${nb(hhmm(x.start))} – ${nb(hhmm(x.end))}` : ''}</b><small>${esc(dateOf(x.date).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }))}</small></span><span class="rv-ring small ${all ? 'r-ok' : 'r-warn'}" style="--p:${m.pct}"><span class="num">${m.pct}%</span></span>${CHEV_R}</button>`; }).join('')}</div>`, (root) => {
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pastone]');
      if (!b) return;
      closeSheet();
      openReview(summaryReport(mine[Number(b.dataset.pastone)]), { from: 'history' });
    });
  }, `<button type="button" class="btn primary" data-close-sheet>${esc(t('close'))}</button>`);
});

// La semaine en cours : une colonne par jour, l'heure du début, un crochet quand c'est fait.
function dashWeek() {
  const today = todayISO(), mon = mondayOf(today);
  const sc = mySchedule() || {};
  const doneDays = new Set(myDoneShifts().map((x) => x.date));
  const names = WEEKDAYS[lang()];
  return `<ol class="dw">${[0, 1, 2, 3, 4, 5, 6].map((i) => {
    const d = addDays(mon, i);
    const p = mySched(d);
    const done = doneDays.has(d);
    const off = !p && extras.overrides?.[d]?.conge, hol = holi(d);
    const cls = ['dw-day', d === today && 'today', p && 'on', done && 'done', d < today && 'past', off && 'conge', hol && 'hol'].filter(Boolean).join(' ');
    const label = `${cap(names[i])}${p ? ` ${f(toMin(p.start))} – ${f(toMin(p.end))}` : ` ${t(off ? 'congeShort' : 'schedOff')}`}${done ? ` ✓` : ''}${hol ? ` · ${t('holTitle', hol.name)}` : ''}`;
    return `<li class="${cls}" aria-label="${esc(label)}"><span class="dw-name" aria-hidden="true">${esc(cap(names[i]).slice(0, 3))}</span><span class="dw-dot" aria-hidden="true">${done ? '✓' : new Date(`${d}T12:00:00`).getDate()}</span><span class="dw-time num" aria-hidden="true">${p ? esc(f(toMin(p.start)).replace(/\s/g, '')) : off ? esc(t('congeShort')) : '—'}</span>${hol ? `<span class="dw-hol" aria-hidden="true">${HOL_ICO}</span>` : ''}</li>`;
  }).join('')}</ol>`;
}
document.addEventListener('click', (ev) => {
  if (!ev.target.closest('[data-hnext]')) return;
  if (state?.name && state?.date) { openChecklist(); return; }
  const nx = nextShift();
  if (nx) startScheduled(nx);
});

// À venir : les quarts de l'horaire, semaine par semaine, sans fin.
function upcomingList(skip = '') {
  const sc = mySchedule() || {};
  const mineSpecial = SPECIALS.some((x) => x.names?.includes(firstName(shiftName())));
  if (!Object.keys(sc).length && !mineSpecial) return `<div class="folder-empty alive"><span aria-hidden="true">${illustration('dossier')}</span><p>${esc(t('upEmpty'))}</p></div>`;
  const today = todayISO();
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const rows = weekDates(hist.up).map((d) => {
    const p = mySched(d);
    if (!p?.start || d < today || d === skip) return '';
    if (d === today && (editableShift() || nowMin >= toMin(p.end))) return '';
    const left = Math.ceil((startAt({ date: d, start: p.start }) - Date.now()) / 6e4);
    return `<button type="button" class="up-card" data-up="${d}"><span class="up-day"><b>${esc(dayWord(d))}</b><small>${esc(dateOf(d).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }))}</small></span><span class="up-main"><b class="num">${nb(f(toMin(p.start)))} – ${nb(f(toMin(p.end)))}</b><small>${esc(SHIFTS[detectShift(p.start, p.end)][lang()].short)}</small></span><span class="up-left num">${left > 0 ? esc(countdown(left)) : esc(t('nbGo'))}</span>${CHEV_R}</button>`;
  }).join('');
  return rows || `<p class="section-note">${esc(t('upNoneWeek'))}</p>`;
}

// L'analyse du superviseur : quelques phrases simples sur la période choisie,
// comparées à la période d'avant. Jamais de classement d'employés.
// L'analyse : le % et sa flèche vivent dans les cartes du haut (un seul calcul, jamais deux chiffres
// qui se contredisent); ici, ce qui demande un mot de plus.
function teamAnalysis(span) {
  if (!span.length) return '';
  const lines = [];
  const full = span.filter((x) => { const m = metrics(x); return m.total && m.done === m.total; }).length;
  lines.push(`<li>${esc(t('anFull', full, span.length))}</li>`);
  const count = (arr) => [...arr.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const flags = span.flatMap((x) => x.flags || []);
  const hard = count(flags.filter((f) => f.category === 'difficile').map((f) => f.location || t('anHardAny')));
  if (hard.length) lines.push(`<li>${esc(t('anHard'))} ${hard.map(([k, n]) => `<b>${esc(k)}</b>${n > 1 ? ` ×${n}` : ''}`).join(', ')}</li>`);
  const probs = count(flags.filter((f) => f.category !== 'difficile').map((f) => catName(f.category)));
  lines.push(probs.length ? `<li>${esc(t('anProbs'))} ${probs.map(([k, n]) => `<b>${esc(k)}</b>${n > 1 ? ` ×${n}` : ''}`).join(', ')}</li>` : `<li>${esc(t('anNoProbs'))}</li>`);
  return `<section class="hi-tally an-card"><h2>${esc(t('anTitle'))}</h2><ul class="an-list">${lines.join('')}</ul></section>`;
}

// ---------- Ronde 6 : les rapports des superviseurs ----------
const HF = ['all', 'am', 'pm', 'flags', 'todo'];
const startOf = (x) => x.start || SHIFTS[x.shift]?.start || '12:00';
function passF(x) {
  const f = hist.f || 'all';
  if (f === 'am') return toMin(startOf(x)) < 720;
  if (f === 'pm') return toMin(startOf(x)) >= 720;
  if (f === 'flags') return (x.flags || []).length > 0;
  if (f === 'todo') { const m = metrics(x); return m.total > 0 && m.done < m.total; }
  return true;
}
// Le même calcul partout (tâches faites / tâches prévues de chaque quart) : jamais deux chiffres qui se contredisent.
// Les quarts « fantômes » de l'admin (des essais) ne comptent dans aucun chiffre.
const real = (x) => !x.open && !x.ghost;
function pctOf(list) { let d = 0, n = 0; for (const x of list) { if (x.ghost) continue; const m = metrics(x); d += m.done; n += m.total; } return n ? Math.round((100 * d) / n) : null; }
const prevMonth = (ym = todayISO().slice(0, 7)) => addDays(`${ym}-01`, -1).slice(0, 7);
const monthName = (ym) => new Date(`${ym}-15T12:00:00`).toLocaleDateString(locale(), { month: 'long' });
// Le mois d'un moment, à l'heure du gym (un problème réglé le 31 à 21 h 30 compte pour ce mois-là).
const gymMonth = (at) => { try { return new Date(at).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }).slice(0, 7); } catch { return String(at || '').slice(0, 7); } };
// La période d'avant, de même longueur et jusqu'au même jour (pour la petite flèche du %).
function prevRange() {
  const today = todayISO(), pm = prevMonth(), lastOfPm = addDays(`${today.slice(0, 8)}01`, -1);
  return {
    day: [addDays(today, -3), addDays(today, -2)],
    week: [addDays(mondayOf(today), -7), addDays(today, -7)],
    month: [`${pm}-01`, `${pm}-${today.slice(8, 10)}` <= lastOfPm ? `${pm}-${today.slice(8, 10)}` : lastOfPm],
    year: [`${Number(today.slice(0, 4)) - 1}-01-01`, `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`],
  }[hist.period] || null;
}
function prevShifts() {
  const r = prevRange();
  return r ? hist.recent.filter((x) => real(x) && x.date >= r[0] && x.date <= r[1] && passF(x)) : [];
}
const dayMon = (d) => dateOf(d).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
// Trois chiffres. Une seule flèche, sur le % (un taux) : les nombres de quarts et de signalements d'une
// période pas finie baissent toujours l'après-midi, une flèche rouge y serait trompeuse (équipe UX).
function sumCards(span) {
  const prev = prevShifts();
  span = span.filter((x) => !x.ghost);
  // La flèche seulement avec assez de quarts des deux côtés (une journée ne dit rien).
  const now = pctOf(span), before = prev.length >= 10 && span.length >= 10 ? pctOf(prev) : null;
  const fl = span.reduce((a, x) => a + (x.flags || []).length, 0);
  const r = prevRange();
  const dl = now === null || before === null ? '' : now === before ? `<small class="rc-d same">${esc(t('rcSame'))}</small>`
    : `<small class="rc-d ${now > before ? 'up' : 'down'}">${now > before ? '▲' : '▼'} ${Math.abs(now - before)} ${esc(t('rcPts', Math.abs(now - before)))}</small>`;
  const cut = hist.period === 'year' && hist.recent.length >= RECENT_MAX ? hist.recent.reduce((a, x) => (x.date < a ? x.date : a), todayISO()) : '';
  return `<div class="rc-cards">
    <div class="rc-card main${now === null ? '' : now >= 90 ? ' ok' : now >= 60 ? ' mid' : ' low'}"><span class="rc-l">${esc(t('rcDone'))}</span><b class="num">${now === null ? '–' : `${now}<small>%</small>`}</b>${dl}</div>
    <div class="rc-card"><span class="rc-l">${esc(t('rcShifts'))}</span><b class="num" data-count>${span.length}</b></div>
    <div class="rc-card${fl ? ' bad' : ''}"><span class="rc-l">${esc(t('rcFlags'))}</span><b class="num" data-count>${fl}</b></div>
  </div>${dl && r ? `<p class="rc-vs">${esc(t('rcVs', `${dayMon(r[0])} – ${dayMon(r[1])}`))}</p>` : ''}${cut ? `<p class="rc-vs">${esc(t('rcSince', dayMon(cut)))}</p>` : ''}`;
}
// La courbe : le % du gym jour par jour (ou mois par mois pour l'année). Une seule série, une seule couleur.
function trendBuckets() {
  const today = todayISO(), p = hist.period;
  const all = hist.recent.filter((x) => real(x) && passF(x));
  // Avant le plus vieux quart chargé, on ne sait pas : pas de point « aucun quart ».
  const oldest = hist.recent.length >= RECENT_MAX ? hist.recent.reduce((a, x) => (x.date < a ? x.date : a), today) : '';
  if (p === 'year') {
    const y = today.slice(0, 4), m = Number(today.slice(5, 7));
    return Array.from({ length: m }, (_, i) => { const ym = `${y}-${String(i + 1).padStart(2, '0')}`; const l = all.filter((x) => x.date.startsWith(ym));
      return { key: ym, label: new Date(`${ym}-15T12:00:00`).toLocaleDateString(locale(), { month: 'short' }).replace('.', ''), full: cap(monthName(ym)), pct: pctOf(l), n: l.length, now: i + 1 === m, unknown: Boolean(oldest) && `${ym}-31` < oldest }; });
  }
  const dates = p === 'week' ? weekDates(mondayOf(today)).filter((d) => d <= today) : p === 'month' ? Array.from({ length: Number(today.slice(8, 10)) }, (_, i) => `${today.slice(0, 8)}${String(i + 1).padStart(2, '0')}`) : Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  return dates.map((d) => { const l = all.filter((x) => x.date === d);
    return { key: d, label: p === 'month' ? String(Number(d.slice(8, 10))) : dateOf(d).toLocaleDateString(locale(), { weekday: 'narrow' }), full: longDay(d), pct: pctOf(l), n: l.length, now: d === today, unknown: Boolean(oldest) && d < oldest }; });
}
const TR = { W: 320, H: 140, L: 34, B: 20, T: 10 };
function trendChart() {
  const b = trendBuckets();
  if (!b.some((x) => x.n)) return '';
  const { W, H, L, B, T } = TR;
  const cw = (W - L - 4) / b.length, bw = Math.max(4, Math.min(20, cw - 4));
  const y = (v) => T + (H - B - T) * (1 - v / 100);
  const every = b.length > 12 ? 5 : hist.period === 'year' && b.length > 6 ? 2 : 1;
  const filtered = (hist.f || 'all') !== 'all';
  const tipOf = (x) => `${x.full} · ${x.n ? `${x.pct ?? '–'} % · ${t('nShifts', x.n)}` : t(filtered ? 'rcNoMatch' : 'rcNoShift')}`;
  const showLab = (i) => (b.length - 1 - i) % every === 0; // en partant d'aujourd'hui : il a toujours son étiquette
  const bars = b.map((x, i) => {
    const cx = L + i * cw + cw / 2, x0 = cx - bw / 2, y0 = y(0);
    const lab = showLab(i) ? `<text class="rc-x${x.now ? ' now' : ''}" x="${cx}" y="${H - 5}" text-anchor="middle">${esc(x.label)}</text>` : '';
    const hit = `<rect class="rc-hit" x="${L + i * cw}" y="${T}" width="${cw}" height="${H - B - T}" data-i="${i}" data-tip="${esc(tipOf(x))}"/>`;
    if (x.unknown) return `<g>${lab}${hit}</g>`;
    if (!x.n) return `<g><circle class="rc-empty" cx="${cx}" cy="${y0 - 2}" r="2"/>${lab}${hit}</g>`;
    const yt = Math.min(y(x.pct ?? 0), y0 - 2), h = y0 - yt, r = Math.min(4, bw / 2, h); // au moins 2 px : 0 % n'est pas « aucun quart »
    const d = `M${x0},${y0} V${yt + r} Q${x0},${yt} ${x0 + r},${yt} H${x0 + bw - r} Q${x0 + bw},${yt} ${x0 + bw},${yt + r} V${y0} Z`;
    return `<g><path class="rc-bar${x.now ? ' now' : ''}" d="${d}"/>${lab}${hit}</g>`;
  }).join('');
  const grid = [0, 50, 100].map((v) => `<line class="rc-grid${v ? '' : ' base'}" x1="${L}" x2="${W - 2}" y1="${y(v)}" y2="${y(v)}"/><text class="rc-y" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`).join('');
  const rows = b.filter((x) => !x.unknown).map((x) => `<tr><th scope="row">${esc(x.full)}</th><td class="num">${x.n && x.pct !== null ? `${x.pct} %` : '–'}</td><td class="num">${x.n}</td></tr>`).join('');
  const sub = hist.period === 'year' ? 'rcTrendMonths' : hist.period === 'day' ? 'rcTrend7' : 'rcTrendDays';
  return `<section class="rc-trend"><div class="rc-th"><h2>${esc(t('rcTrend'))}</h2><small>${esc(t(sub))}</small></div>
    <div class="rc-chart" data-n="${b.length}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('rcTrendAria'))}">${grid}${bars}</svg><div class="rc-tip" hidden></div></div>
    <details class="rc-nums"><summary>${esc(t('rcSeeNums'))}</summary><table><caption class="sr-only">${esc(t('rcTrend'))}</caption><thead><tr><th scope="col">${esc(t(hist.period === 'year' ? 'rcMonth' : 'rcDay'))}</th><th scope="col">${esc(t('rcDone'))}</th><th scope="col">${esc(t('rcShifts'))}</th></tr></thead><tbody>${rows}</tbody></table></details></section>`;
}
// L'info-bulle de la courbe : la barre la plus proche du doigt ou de la souris (les jours du mois sont
// étroits). Au doigt, elle reste affichée jusqu'au prochain toucher; on peut glisser d'un jour à l'autre.
function wireTrend() {
  const box = $('#historyBody .rc-chart');
  if (!box) return;
  const tip = box.querySelector('.rc-tip'), svg = box.querySelector('svg'), n = Number(box.dataset.n);
  const hide = () => { tip.hidden = true; for (const g of box.querySelectorAll('.rc-bar.hover')) g.classList.remove('hover'); };
  const showTip = (e) => {
    const sr = svg.getBoundingClientRect();
    const xv = ((e.clientX - sr.left) / sr.width) * TR.W, cw = (TR.W - TR.L - 4) / n;
    const i = Math.floor((xv - TR.L) / cw);
    const hit = box.querySelectorAll('.rc-hit')[i];
    if (!hit || xv < TR.L) { hide(); return; }
    tip.textContent = hit.dataset.tip; tip.hidden = false;
    const r = box.getBoundingClientRect(), hr = hit.getBoundingClientRect();
    tip.style.left = `${Math.max(4, Math.min(r.width - tip.offsetWidth - 4, hr.left - r.left + hr.width / 2 - tip.offsetWidth / 2))}px`;
    for (const g of box.querySelectorAll('.rc-bar.hover')) g.classList.remove('hover');
    hit.parentNode.querySelector('.rc-bar')?.classList.add('hover');
  };
  box.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch' || e.buttons) showTip(e); });
  box.addEventListener('pointerdown', showTip);
  box.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hide(); });
  if (!wireTrend.outside) { // un toucher ailleurs ferme l'info-bulle (une seule fois pour toute l'app)
    wireTrend.outside = true;
    document.addEventListener('pointerdown', (e) => { const c = $('#historyBody .rc-chart'); if (c && !c.contains(e.target)) { const tp = c.querySelector('.rc-tip'); if (tp) tp.hidden = true; for (const g of c.querySelectorAll('.rc-bar.hover')) g.classList.remove('hover'); } });
  }
}
// Le résumé du mois (Q57) : fait tout seul le 1er. Le % du gym, ce qui manque le plus souvent,
// les problèmes réglés et les idées qui ont marché (« si ça marche, ça va dans le rapport »).
function monthRecap(ym) {
  const list = hist.recent.filter((x) => real(x) && x.date.startsWith(ym));
  const by = new Map();
  for (const sh of list) for (const it of summaryReport(sh).items) { const r = by.get(it.title) || by.set(it.title, { title: it.title, done: 0, n: 0 }).get(it.title); r.n++; if (it.status === 'done') r.done++; }
  const missed = [...by.values()].filter((r) => r.n >= 2 && r.done < r.n).sort((a, b) => a.done / a.n - b.done / b.n || b.n - a.n).slice(0, 3);
  // Les problèmes : le serveur n'envoie que les 150 plus récents. Pour un mois plus vieux que ça (ou sans
  // liste chargée), on ne sait pas : on ne montre pas un « 0 » inventé.
  const probs = boss.problems || [];
  const oldestP = probs.length >= 150 ? probs.reduce((a, p) => (p.at && p.at < a ? p.at : a), '9999') : '';
  const fixed = !boss.loaded || (oldestP && ym <= gymMonth(oldestP)) ? null : probs.filter((p) => p.status === 'resolved' && !p.ghost && p.resolvedAt && gymMonth(p.resolvedAt) === ym).length;
  const worked = (coin.ideas || []).filter((i) => i.status === 'worked' && i.statusAt && gymMonth(i.statusAt) === ym);
  return { list, pct: pctOf(list), missed, fixed, worked };
}
// Les mois qu'on peut résumer : ceux qui ont des quarts, avant le mois en cours.
const recapMonths = () => [...new Set(hist.recent.filter(real).map((x) => x.date.slice(0, 7)))].filter((m) => m < todayISO().slice(0, 7)).sort();
function recapHTML(ym) {
  const R = monthRecap(ym);
  if (!R.list.length) return `<p class="hb-quiet">${esc(t('rcRecapEmpty'))}</p>`;
  return `<div class="rc-recap-body">
    <div class="rc-recap-top">${wkRing(R.pct ?? 0, ` big${R.pct >= 90 ? ' ok' : R.pct >= 60 ? ' mid' : ' low'}`)}<div><b>${esc(t('wkGymDone', R.pct ?? 0))}</b><small>${esc(t('rcRecapShifts', R.list.length))}</small></div></div>
    <p class="block-label">${esc(t('rcRecapMissed'))}</p>${R.missed.length ? `<ul class="rc-recap-list">${R.missed.map((r) => `<li><span>${esc(r.title)}</span><small>${esc(t('rcTimes', r.done, r.n))}</small></li>`).join('')}</ul>` : `<p class="hb-quiet">${esc(t('rcRecapNoMiss'))}</p>`}
    ${R.fixed === null ? '' : `<p class="block-label">${esc(t('rcRecapFixed'))}</p><p class="rc-recap-n"><b class="num">${R.fixed}</b> ${esc(t('rcRecapFixedN', R.fixed))}</p>`}
    ${R.worked.length ? `<p class="block-label">${esc(t('rcRecapWorked'))}</p><ul class="rc-recap-list ideas">${R.worked.map((i) => `<li><span>${esc(i.text)}</span><small>${esc(i.by)}</small></li>`).join('')}</ul>` : ''}
  </div>`;
}
async function openRecap(ym) {
  if (!coin.loaded) await loadCoin().catch(() => {}); // les idées qui ont marché
  const ms = recapMonths(), i = ms.indexOf(ym);
  const nav = (m, cls, label) => (m ? `<button type="button" class="rc-mnav ${cls}" data-recapm="${m}" aria-label="${esc(label)}">${CHEV_R}</button>` : '<span class="rc-mnav-sp"></span>');
  openSheet(`<div class="sheet-head"><p class="eyebrow">${esc(t('rcRecapEyebrow'))}</p><div class="rc-mhead">${nav(ms[i - 1], 'prev', t('rcPrevMonth'))}<h2>${esc(t('rcRecapTitle', monthName(ym)))}</h2>${nav(ms[i + 1], 'next', t('rcNextMonth'))}</div></div>${recapHTML(ym)}`, (root) => {
    for (const b of root.querySelectorAll('[data-recapm]')) b.addEventListener('click', () => { sfx('tick'); openRecap(b.dataset.recapm); });
  }, `${monthRecap(ym).list.length ? `<button type="button" class="btn ghost" data-recapcsv>${esc(t('rcExportShort'))}</button>` : ''}<button type="button" class="btn primary" data-close-sheet>${esc(t('close'))}</button>`);
  $('#sheetFoot [data-close-sheet]')?.addEventListener('click', closeSheet);
  $('#sheetFoot [data-recapcsv]')?.addEventListener('click', () => exportMonth(ym));
}
// La première semaine du mois, en haut des rapports : « Le résumé de septembre est prêt ».
function recapBanner() {
  const ym = prevMonth();
  if (Number(todayISO().slice(8, 10)) > 7 || prefs.recapSeen === ym || !hist.recent.some((x) => x.date.startsWith(ym))) return '';
  const R = monthRecap(ym);
  return `<section class="rc-recap-banner"><button type="button" class="rc-rb-main" data-recapopen><span class="rc-rb-ico">${HUB_ICO.week}</span><span><b>${esc(t('rcRecapReady', monthName(ym)))}</b><small>${esc(t('wkGymDone', R.pct ?? 0))}${R.fixed === null ? '' : ` · ${esc(t('rcRecapFixedShort', R.fixed))}`}</small></span>${CHEV_R}</button><button type="button" class="rc-rb-x" data-recapx aria-label="${esc(t('rcRecapHide'))}">✕</button></section>`;
}
// « Exporter le mois » (Q58) : un fichier qu'Excel ouvre (CSV), seulement si on le veut. Tout le mois,
// sans les filtres de l'écran.
function exportMonth(ym = todayISO().slice(0, 7)) {
  const list = hist.recent.filter((x) => real(x) && x.date.startsWith(ym)).sort((a, b) => a.date.localeCompare(b.date) || startOf(a).localeCompare(startOf(b)));
  const sep = lang() === 'fr' ? ';' : ',';
  // Une cellule qui commence par = + - @ deviendrait une formule dans Excel : on la neutralise.
  const cell = (v) => { let x = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(x)) x = `'${x}`; return /[";,\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
  const head = t('rcCsvHead');
  // Qui a travaillé et quand (un registre), jamais une note par personne : le % du ménage est celui
  // du gym, sur la dernière ligne (propriétaire : « on aide, on ne surveille pas »).
  const rows = list.map((x) => [x.date, SHIFTS[x.shift]?.[lang()].short || '', x.start || '', x.end || '', x.name || '', (x.flags || []).length].map(cell).join(sep));
  const pc = pctOf(list);
  const foot = pc === null ? '' : `\n${cell(t('rcCsvTotal', monthName(ym), pc))}`;
  const blob = new Blob([`\ufeff${head.map(cell).join(sep)}\n${rows.join('\n')}${foot}\n`], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `${(CONFIG.gymName || 'gym').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${ym}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  sfx('save'); toast(t('rcExported', list.length), 'ok');
}

function renderHistory({ animate = true } = {}) {
  const isWeek = hist.mode === 'week';
  const isUp = hist.mode === 'upcoming';
  const ready = isUp || (isWeek ? hist.weekLoaded === hist.week : hist.loaded);
  const today = todayISO();
  const since = hist.period === 'year' ? `${today.slice(0, 4)}-01-01` : hist.period === 'day' ? addDays(today, -1) : hist.period === 'week' ? mondayOf(today) : hist.period === 'month' ? `${today.slice(0, 8)}01` : '';
  const me = shiftName().trim().toLowerCase();
  // Un employé voit ses quarts; les superviseurs et l'admin voient ceux de toute l'équipe.
  let shifts = (isWeek ? weekDates(hist.week).flatMap((d) => hist.days[d] || []) : hist.recent.filter((x) => x.date >= since))
    .filter((x) => isBoss() || !me || isMine(x) || (x.name || '').trim().toLowerCase() === me);
  // Le patron voit toute l'équipe par défaut, ou un·e employé·e à la fois.
  // Par employé·e ou par quart (matin, soir). Sans nom connu, on écrit simplement « Employé·e ».
  const keyOf = (x) => (hist.by === 'shift' ? String(x.shift) : (x.name || '').trim() || '?');
  const labelOf = (v) => (hist.by === 'shift' ? SHIFTS[v]?.[lang()].short || v : v === '?' ? t('employeeUnknown') : v);
  const names = isBoss() ? [...new Set(shifts.map(keyOf))].sort((a, b) => a.localeCompare(b)) : [];
  if (hist.who && !names.includes(hist.who)) hist.who = '';
  const whoBar = isBoss() && shifts.length ? `<div class="segmented hi-by" role="tablist">${['who', 'shift'].map((b) => `<button type="button" role="tab" data-hby="${b}" aria-selected="${(hist.by || 'who') === b}">${esc(t(b === 'who' ? 'byEmployee' : 'byShift'))}</button>`).join('')}</div>
    <div class="hi-who">${['', ...names].map((n) => `<button type="button" class="chip" data-hwho="${esc(n)}" aria-pressed="${hist.who === n}">${esc(n ? labelOf(n) : t('teamAll'))}</button>`).join('')}</div>` : '';
  if (hist.who) shifts = shifts.filter((x) => keyOf(x) === hist.who);
  if (bossWatching()) shifts = shifts.filter(passF); // les filtres du superviseur (jamais par personne)
  $('#hiEyebrow').textContent = [CONFIG.gymName, t('floor')].filter(Boolean).join(' · ');

  // Par jour, le plus récent en haut; dans un jour, le dernier enregistré en haut.
  const byDate = new Map();
  for (const s of shifts) (byDate.get(s.date) || byDate.set(s.date, []).get(s.date)).push(s);
  const dates = [...byDate.keys()].sort().reverse();
  hist.view = dates.flatMap((d) => byDate.get(d).sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || '')));

  // Le coup d'œil : les 7 derniers jours (Récents) ou la semaine choisie.
  const span = shifts;
  const ms = span.map(metrics);
  const complete = ms.filter((m) => m.total && m.done === m.total).length;
  const nFlags = ms.reduce((a, m) => a + m.flags, 0);
  const strip = span.length ? `
    <div class="ap-stats hi-stats">
      <div><b class="num" data-count>${span.length}</b><span>${esc(t('statShifts', span.length))}</span></div>
      <div class="${complete === span.length ? 'ok' : ''}"><b class="num">${complete}/${span.length}</b><span>${esc(t('statComplete'))}</span></div>
      <div class="${nFlags ? 'bad' : ''}"><b class="num" data-count>${nFlags}</b><span>${esc(t('statFlags', nFlags))}</span></div>
    </div>` : '';

  // Le rapport simple : chaque tâche, combien de fois faite sur la période (matin et soir ensemble).
  let tally = '';
  if (isBoss() && span.length) {
    const by = new Map();
    for (const s of span) for (const it of summaryReport(s).items) {
      const r = by.get(it.title) || by.set(it.title, { title: it.title, done: 0, n: 0 }).get(it.title);
      r.n++; if (it.status === 'done') r.done++;
    }
    const rows = [...by.values()].sort((a, b) => a.done / a.n - b.done / b.n || a.title.localeCompare(b.title));
    const li = (r) => `<li class="${r.done === r.n ? 'ok' : r.done ? '' : 'bad'}"><span>${esc(r.title)}</span><b class="num">${r.done}/${r.n}</b></li>`;
    // D'abord ce qui demande l'attention; le reste se déplie au besoin.
    const missed = rows.filter((r) => r.done < r.n);
    tally = `<section class="hi-tally"><h2>${esc(t(missed.length ? 'teamWatch' : 'teamAllDone'))}</h2>${missed.length ? `<ul>${missed.slice(0, 6).map(li).join('')}</ul>` : `<p class="section-note">${esc(t('teamAllDoneSub'))}</p>`}
      <details><summary>${esc(t('teamSeeAll', rows.length))}</summary><ul>${rows.map(li).join('')}</ul></details></section>`;
    // Le même calcul que les cartes et l'analyse (tâches faites sur tâches prévues de chaque quart) :
    // un seul pourcentage à l'écran, jamais deux chiffres qui se contredisent.
    const tot = span.reduce((a, s) => a + metrics(s).total, 0), dn = span.reduce((a, s) => a + metrics(s).done, 0);
    hist.pctDone = tot ? Math.round((100 * dn) / tot) : 0;
  }

  let k = 0;
  const dayHead = (d) => { const l = byDate.get(d), pc = pctOf(l), fl = l.reduce((a, x) => a + (x.flags || []).length, 0);
    return bossWatching() ? `<div class="hi-dayhead rc-dayhead">${pc === null ? '' : wkRing(pc, pc >= 90 ? ' ok' : pc >= 60 ? ' mid' : ' low')}<h2>${esc(dayTitle(d))}</h2><span class="num">${esc(t('nShifts', l.length))}${fl ? ` · ⚑ ${fl}` : ''}</span></div>`
      : `<div class="hi-dayhead"><h2>${esc(dayTitle(d))}</h2><span class="num">${esc(t('nShifts', l.length))}</span></div>`; };
  const groups = dates.map((d) => `<section class="hi-day${bossWatching() ? ' rc-day' : ''}">
      ${dayHead(d)}
      ${byDate.get(d).map((s) => { const i = k++; return adminPowers() ? `<div class="hi-row">${histCard(s, i)}<button type="button" class="hi-del" data-hdel="${i}" aria-label="${esc(t('histDelete'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button></div>` : histCard(s, i); }).join('')}
    </section>`).join('');

  $('#history').classList.remove('dash-mode');
  if (bossWatching()) {
    // Propriétaire (D5) : beau, utile, facile. La période, trois chiffres, une seule courbe, des filtres
    // simples (jamais par personne : on aide, on ne note pas), ce qui manque, puis les jours en cartes.
    const per = `<div class="segmented hi-period" role="tablist">${['day', 'week', 'month', 'year'].map((k2) => `<button type="button" role="tab" data-hper="${k2}" aria-selected="${hist.period === k2}">${esc(t(`per_${k2}`))}</button>`).join('')}</div>`;
    const chips = `<div class="hi-who rc-filters" role="group" aria-label="${esc(t('rcFilter'))}">${HF.map((k2) => `<button type="button" class="chip" data-hf="${k2}" aria-pressed="${(hist.f || 'all') === k2}">${esc(t(`rcF_${k2}`))}</button>`).join('')}</div>`;
    // « Ce mois » : le résumé du mois passé et l'export tout de suite sous les chiffres (équipe UX).
    const hasPm = hist.recent.some((x) => real(x) && x.date.startsWith(prevMonth()));
    const hasNow = hist.recent.some((x) => real(x) && x.date.startsWith(today.slice(0, 7)));
    const month = hist.period === 'month' && (hasPm || hasNow) ? `<div class="rc-month-acts">${hasPm ? `<button type="button" class="btn ghost" data-hrecap>${HUB_ICO.week}<span>${esc(t('rcRecapBtn', monthName(prevMonth())))}</span></button>` : ''}${hasNow ? `<button type="button" class="btn ghost" data-hexport>${esc(t('rcExport'))}</button>` : ''}</div>` : '';
    const filtered = (hist.f || 'all') !== 'all';
    const none = filtered ? `<div class="rc-none"><p class="team-sum">${esc(t('rcFilterNone'))}</p><button type="button" class="btn ghost" data-hf="all">${esc(t('rcFilterAll'))}</button></div>` : `<p class="team-sum">${esc(t('teamNone'))}</p>`;
    $('#historyBody').innerHTML = `${urgentBlock()}${recapBanner()}${per}${ready ? `${sumCards(span)}${month}${trendChart()}${chips}${span.length ? `${teamAnalysis(span)}${tally}<div class="hi-list${animate ? ' cascade' : ''}">${groups}</div>` : none}` : '<div class="hi-skel" aria-hidden="true"><i></i><i></i><i></i></div>'}
      <div class="hi-links">
        <button type="button" class="hi-link tips" data-hlink="tips">${HERO_ICONS.tips}<span><b>${esc(t('dashTips'))}</b><small>${esc(t('dashTipsSub'))}</small></span></button>
        <button type="button" class="hi-link overview" data-hlink="overview">${HERO_ICONS.overview}<span><b>${esc(t('dashOverview'))}</b><small>${esc(t('dashOverviewSub'))}</small></span></button>
      </div>`;
    wireTrend();
    // Après un filtre ou une période : le focus reste sur le même bouton, et on annonce le résultat.
    if (hist.refocus) { $(`#historyBody ${hist.refocus}`)?.focus({ preventScroll: true }); hist.refocus = ''; }
    if (ready && hist.announce) {
      let live = $('#hiLive');
      if (!live) { live = document.createElement('p'); live.id = 'hiLive'; live.className = 'sr-only'; live.setAttribute('aria-live', 'polite'); $('#history').append(live); }
      const pc = pctOf(span); live.textContent = `${t('nShifts', span.length)}${pc === null ? '' : `, ${t('wkGymDone', pc)}`}`;
      hist.announce = false;
    }
    if (animate && ready) countUp($('#historyBody'));
    return;
  }

  const dashHero = heroCard();
  $('#history').classList.add('dash-mode');
  $('#hiEyebrow').textContent = cap(dateOf(today).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }));
  // Employé : un tableau de bord (propriétaire : « professionnel, épuré, style Apple »).
  // Mêmes polices que le reste de l'app; seule la mise en page change.
  $('#historyBody').innerHTML = `<div class="dash">
    ${dashHero.html}
    ${dashStats()}
    <section class="d-card d-week" aria-labelledby="dWeekH">
      <div class="d-head"><h2 id="dWeekH">${esc(t('schedTitle'))}</h2><button type="button" class="link" data-sched>${esc(t(mySchedule() && Object.keys(mySchedule()).length ? 'schedEdit' : 'schedSet'))}</button></div>
      ${dashWeek()}
    </section>
    ${dashUpcoming(dashHero.skip)}
    ${dashRecent()}
    <div class="d-tiles">
      <button type="button" class="d-tile" data-hlink="tips"><span class="d-ico tips">${HERO_ICONS.tips}</span><b>${esc(t('dashTips'))}</b><small>${esc(t('dashTipsSub'))}</small></button>
      <button type="button" class="d-tile" data-hlink="overview"><span class="d-ico overview">${HERO_ICONS.overview}</span><b>${esc(t('dashOverview'))}</b><small>${esc(t('dashOverviewSub'))}</small></button>
    </div>
  </div>`;
  if (animate && ready) countUp($('#historyBody'));
}

$('#historyBody').addEventListener('click', (ev) => {
  const pid = ev.target.closest('[data-pid]')?.dataset.pid;
  if (pid) { location.hash = `probleme=${encodeURIComponent(pid)}`; return; }
  if (ev.target.closest('[data-hexport]')) { exportMonth(); return; }
  if (ev.target.closest('[data-hrecap]')) { openRecap(prevMonth()); return; }
  if (ev.target.closest('[data-recapopen]')) { openRecap(prevMonth()); return; }
  if (ev.target.closest('[data-recapx]')) { prefs.recapSeen = prevMonth(); savePrefs(); sfx('toggle'); renderHistory({ animate: false }); return; }
  const hf = ev.target.closest('[data-hf]');
  if (hf) { hist.f = hf.dataset.hf; hist.refocus = `.rc-filters [data-hf="${hist.f}"]`; hist.announce = true; sfx('tab'); flip($('#historyBody'), '.hi-card, .hi-tally, .rc-card', () => renderHistory({ animate: false })); return; }
  const el = ev.target.closest('[data-hmode], [data-hwk], [data-hi], [data-upwk], [data-up], [data-hper], [data-hdel], [data-hwho], [data-hby]');
  if (!el || el.disabled) return;
  const ds = el.dataset;
  if (ds.hdel !== undefined) { // admin seulement : deux touchers pour effacer un quart de l'historique
    const s = hist.view[Number(ds.hdel)];
    if (!s || !adminPowers()) return;
    if (!el.dataset.armed) { el.dataset.armed = '1'; el.classList.add('armed'); el.setAttribute('aria-label', t('histDeleteSure')); sfx('locked'); toast(t('histDeleteSure')); setTimeout(() => { if (el.isConnected) { delete el.dataset.armed; el.classList.remove('armed'); } }, 3000); return; }
    deleteShift(s).then((ok) => {
      if (!ok) { toast(t('histDeleteFail'), 'bad'); return; }
      hist.recent = hist.recent.filter((x) => x !== s);
      for (const d of Object.keys(hist.days || {})) hist.days[d] = hist.days[d].filter((x) => x !== s);
      hist.sig = ''; renderHistory({ animate: false }); toast(t('histDeleted')); sfx('toggle');
    });
    return;
  }
  if (ds.up) { const p = mySched(ds.up); const nx = nextShift(); openNextOverview(nx?.date === ds.up ? nx : { ...p, date: ds.up, ready: false }); return; }
  if (ds.upwk !== undefined) { const n = Number(ds.upwk); hist.up = n ? addDays(hist.up, 7 * n) : mondayOf(todayISO()); renderHistory(); return; }
  if (ds.hper || ds.hmode || ds.upwk !== undefined) sfx('tab');
  // Changer de filtre : les cartes glissent vers leur nouvelle place (FLIP) au lieu de sauter.
  const reflow = () => flip($('#historyBody'), '.hi-card, .hi-tally, .ap-stats > div', () => renderHistory({ animate: false }));
  if (ds.hby) { hist.by = ds.hby; hist.who = ''; sfx('tab'); reflow(); return; }
  if (ds.hwho !== undefined) { hist.who = ds.hwho; sfx('tab'); reflow(); return; }
  if (ds.hper) { hist.period = ds.hper; hist.refocus = `[data-hper="${ds.hper}"]`; hist.announce = true; reflow(); return; }
  if (ds.hmode) {
    if (ds.hmode === hist.mode) return;
    hist.mode = ds.hmode;
    renderHistory();
    refreshHistory();
  } else if (ds.hwk !== undefined) {
    const n = Number(ds.hwk);
    hist.week = n ? addDays(hist.week, 7 * n) : mondayOf(todayISO());
    renderHistory();
    refreshHistory();
  } else if (ds.hi !== undefined) {
    const s = hist.view[Number(ds.hi)];
    if (s) openReview(summaryReport(s), { from: 'history' });
  }
});

// Retour sur la page (téléphone sorti de la poche) : l'historique se met à jour.
document.addEventListener('visibilitychange', () => { if (!document.hidden && current === 'history') refreshHistory(); });

// ---------- 0. Connexion : une fois, le téléphone s'en souvient ----------
const authUI = { tab: 'login', role: 'employee' };
// « Admin » n'apparaît à l'inscription qu'avec un lien admin (…?admin) : les employés ne le voient jamais.
if (!/[?&#]admin\b/.test(location.href)) document.querySelector('[data-role="admin"]')?.remove();
const AUTH_ERRORS = { code: 'errCode', exists: 'errExists', login: 'errLogin', email: 'errEmail', password: 'errPassword', name: 'errName', 'codes-missing': 'errCodesMissing', tries: 'codeTries' };

// Le plancher mouillé de la connexion (créé au premier affichage).
let poolCtl = null;
const pool = () => (poolCtl ||= mountPool($('#pool')));
let ctaCtl = null;
const ctaBunny = () => (ctaCtl ||= mountCtaBunny($('#poolStart'), { reduced: reducedMotion() }));
function openAuth() {
  const fromLink = location.hash.startsWith('#probleme=');
  if (fromLink) authUI.role = 'boss'; // le lien d'un courriel va aux superviseurs
  paintAuth();
  $('#authError').innerHTML = '';
  show('auth');
  if (fromLink) authSheet(true, 'login');
}
// Le formulaire monte par-dessus la piscine, comme une feuille.
function authSheet(open, tab) {
  if (tab) { authUI.tab = tab; paintAuth(); }
  const sheet = $('#authSheet');
  const back = $('#authBackdrop');
  if (open) {
    sheet.hidden = false; back.hidden = false;
    requestAnimationFrame(() => { sheet.classList.add('up'); back.classList.add('up'); });
    setTimeout(() => (authUI.tab === 'signup' ? $('#aName') : $('#aEmail')).focus({ preventScroll: true }), 420);
  } else {
    sheet.classList.remove('up'); back.classList.remove('up');
    setTimeout(() => { if (!sheet.classList.contains('up')) { sheet.hidden = true; back.hidden = true; } }, 380);
  }
}
$('#poolStart').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  if (btn.classList.contains('lifting')) return;
  const go = () => {
    if (!session.user) { authSheet(true, 'signup'); return; }
    window.history.replaceState(history.state, '', location.pathname);
    dropStaleShift();
    openHub(); // propriétaire : le grand bouton ouvre le tableau de bord, tout est là
  };
  sfx('pull'); // propriétaire (19 déc.) : un souffle doux qui « aspire » dans l'appli
  if (reducedMotion()) { go(); return; }
  // Le bouton s'allume, le plancher s'approche (on « entre » dans l'appli), puis on y est.
  btn.classList.add('lifting');
  buzz('plate');
  const auth = $('#auth');
  if (session.user) auth.classList.add('pulling');
  setTimeout(() => { pool().cheer(); }, 200);
  setTimeout(() => { go(); btn.classList.remove('lifting'); setTimeout(() => auth.classList.remove('pulling'), 60); }, 620);
});
// La bande « prochain quart » fait partie de la carte : un seul bouton, une seule action.
$('#poolNext').addEventListener('click', () => {});
$('#poolLogin').addEventListener('click', () => authSheet(true, 'login'));
// Barre rapide : Accueil, Mes tâches, Recommencer, Superviseur, visiteur,
// thème et langue. Un seul élément, déplacé en haut de l'écran affiché
// (dans l'en-tête collant de la checklist, pour qu'il reste visible).
// 17 déc. : la barre colle en haut quand on défile; la bande de verre derrière ne paraît qu'à ce moment-là.
{
  let raf = 0;
  const mark = () => { raf = 0; $('#quickBar').classList.toggle('stuck', window.scrollY > 4); };
  addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(mark); }, { passive: true });
  addEventListener('pageshow', mark);
}
function placeQuickBar(id) {
  const bar = $('#quickBar');
  requestAnimationFrame(() => bar.classList.toggle('stuck', window.scrollY > 4));
  const on = id !== 'auth' && id !== 'hub' && Boolean(session.user || !accounts()); // le tableau de bord a sa propre barre
  bar.hidden = !on;
  if (!on) return;
  const target = document.getElementById(id);
  const head = target.querySelector(':scope > .topbar:not(.plain)');
  if (head) {
    // Checklist : le titre défile, la barre et le support restent collés en haut.
    const row = head.querySelector('.topbar-row');
    if (bar.previousElementSibling !== row) row.after(bar);
  } else if (bar.parentElement !== target) target.prepend(bar);
  $('#restartBtn').hidden = true; // dans Réglages maintenant
  $('#qbTasks').hidden = !state || id === 'checklist';
  $('#qbBoss').hidden = !isBoss() || id === 'boss';
  $('#qbVisit').hidden = !isVisitor();
  $('#qbAccount').hidden = true; // dans Réglages maintenant
  bar.classList.toggle('no-tools', id === 'setup'); // l'accueil a déjà ses boutons
  // Sur une page d'onglet, la barre du bas a déjà Accueil, Mon quart et les signalements.
  // Le bouton Retour reste toujours là (propriétaire); sur une page d'onglet, les autres raccourcis
  // (Mes tâches, Superviseur) sont déjà dans la barre du bas.
  const root = tabBarOn() && TAB_ROOTS.has(id);
  const back = bar.querySelector('[data-front]');
  back.hidden = false;
  back.querySelector('span').textContent = t(canGoBack() ? 'goBack' : 'frontPage');
  if (root) { $('#qbTasks').hidden = true; $('#qbBoss').hidden = true; }
}
$('#qbTasks').addEventListener('click', () => { if (state) openChecklist(); });

// ---------- La barre du bas / le rail (propriétaire, 25 oct.) ----------
// Téléphone : quatre onglets en bas, à portée de pouce. Ordinateur : les mêmes, en rail à gauche.
// Employé : Accueil · Mon quart · Historique · Équipe. Superviseur : Accueil · Signalements · Rapports · Équipe.
// Cachée pendant le quart (la checklist a sa propre barre), à l'envoi et sur la page bleue.
const TAB_HIDDEN = new Set(['auth', 'setup', 'checklist', 'finish', 'sent', 'review', 'poster', 'problem']);
const TAB_ROOTS = new Set(['clean', 'hub', 'mine', 'glance', 'teamweek', 'todaygym', 'boss', 'history', 'plan', 'method', 'apercu', 'prefs', 'person']);
const TAB_ICO = {
  hub: '<path d="M4 11.5 12 4l8 7.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
  shift: '<rect x="5" y="4" width="14" height="17" rx="2.5"/><path d="M9 4.5V3h6v1.5M8.5 11l2 2 4-4M8.5 17h7"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4M12 8v4l3 2"/>',
  team: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="9" r="2.6"/><path d="M15.5 14.2A4.6 4.6 0 0 1 21 18.5"/>',
  problems: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  reports: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
};
const tabsFor = () => (bossWatching() ? ['hub', 'problems', 'reports', 'team'] : ['hub', 'shift', 'history', 'team']);
function tabOf(id) {
  if (id === 'hub') return 'hub';
  if (id === 'checklist' || id === 'glance') return bossWatching() ? 'team' : 'shift';
  if (id === 'mine' || id === 'plan') return 'history';
  if (id === 'history') return bossWatching() ? 'reports' : 'history';
  if (id === 'boss') return 'problems';
  if (id === 'teamweek' || id === 'todaygym' || id === 'apercu') return 'team';
  if (id === 'method' || id === 'prefs' || id === 'clean') return 'hub';
  if (id === 'person') return 'team';
  return '';
}
// La barre vit au niveau de la page (un parent transformé la ferait suivre la colonne du milieu).
document.body.append($('#tabBar'));
const tabBarOn = () => Boolean(session.user) && !adminHome() && !TAB_HIDDEN.has(current) && Boolean(tabOf(current));
function paintTabBar() {
  const bar = $('#tabBar');
  const on = tabBarOn();
  bar.hidden = !on;
  document.documentElement.classList.toggle('has-tabbar', on);
  if (!on) return;
  const tabs = tabsFor(), act = tabOf(current);
  const label = { hub: t('tabHome'), shift: t('tabShift'), history: t('tabHistory'), team: t('tabTeam'), problems: t('tabProblemsShort'), reports: t('tabReports') };
  const urgent = bossWatching() ? urgentOpen().length : 0;
  const live = !bossWatching() && Boolean(state?.date);
  const sig = `${tabs.join()}|${act}|${urgent}|${live}|${lang()}`;
  if (bar.dataset.sig === sig) return;
  bar.dataset.sig = sig;
  bar.style.setProperty('--n', tabs.length);
  // La pastille glisse d'un onglet à l'autre avec un ressort (elle dépasse un peu, puis se pose).
  const iTo = Math.max(0, tabs.indexOf(act)), iFrom = Number(bar.dataset.i ?? iTo);
  bar.dataset.i = iTo;
  spring('tabGlow', iFrom, iTo, (v) => bar.style.setProperty('--i', v.toFixed(3)), { stiffness: 380, damping: 26 });
  bar.innerHTML = `<span class="tb-glow" aria-hidden="true"></span>${tabs.map((k) => `<button type="button" class="tb-item${k === act ? ' on' : ''}" data-tab="${k}"${k === act ? ' aria-current="page"' : ''}>
    <span class="tb-ico"><svg viewBox="0 0 24 24" aria-hidden="true">${TAB_ICO[k]}</svg>${k === 'shift' && live ? '<i class="tb-live" aria-hidden="true"></i>' : ''}${k === 'problems' && urgent ? `<i class="tb-badge num">${urgent}</i>` : ''}</span>
    <span class="tb-label">${esc(label[k])}</span></button>`).join('')}`;
}
$('#tabBar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  const k = b.dataset.tab;
  sfx('tick'); buzz('step');
  if (k === tabOf(current) && TAB_ROOTS.has(current)) { window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' }); if (k !== 'shift' || current !== 'glance') return; }
  if (k === 'hub') openHub();
  else if (k === 'shift') { if (state?.date) openChecklist(); else { const tg = myShiftTarget(); if (tg) openGlance(tg); else openScheduleSheet(); } }
  else if (k === 'history') openMine();
  else if (k === 'team') openTeamWeek();
  else if (k === 'problems') { boss.tab = 'problems'; if (location.hash === '#patron') openBoss(); else location.hash = 'patron'; }
  else if (k === 'reports') { if (location.hash === '#historique') openHistory({ team: true }); else location.hash = 'historique'; }
});
// La hauteur du titre de la checklist (il défile; le reste de l'en-tête colle).
{
  const head = $('#checklist > .topbar'), row = head.querySelector('.topbar-row');
  new ResizeObserver(() => { if (row.offsetHeight) head.style.setProperty('--tb-skip', `${row.offsetHeight + 10}px`); }).observe(row);
}

// Visiteur : essaie l'app sans compte; rien ne part vers l'équipe.
function enterVisitor() { startVisitor(t('visitorName')); location.reload(); }
$('#poolVisit').addEventListener('click', enterVisitor);

// ---------- « Essayer avec une équipe fictive » (bêta) ----------
// Propriétaire : un bouton sur la page bleue pour tout le monde → on choisit employé ou superviseur,
// puis la personne; un gym inventé déjà plein s'ouvre. Un gros bouton en haut à gauche pour quitter.
function fictDays(sc) {
  const ks = Object.keys(sc || {}).map(Number).sort((a, b) => a - b);
  if (!ks.length) return '';
  const dn = (i) => new Date(2026, 9, 19 + i).toLocaleDateString(lang() === 'en' ? 'en-CA' : 'fr-CA', { weekday: 'short' }).replace('.', '');
  const hrs = [...new Set(ks.map((k) => `${hhmm(sc[k].start)}–${hhmm(sc[k].end)}`))];
  return `${ks.map(dn).join(', ')} · ${hrs.length === 1 ? hrs[0] : hrs.slice(0, 2).join(' / ')}`;
}
// Ronde 9 : trois portes. Employé et Superviseur (on choisit une personne), et « Nouveau dans l'équipe » :
// Alex, qui arrive (son profil d'abord, puis la visite et les exercices).
function openFictive(role = '') {
  const count = (r) => FICTIVE_PEOPLE.filter((p) => p.role === r && !p.fresh).length;
  const tile = (r, ico) => `<button type="button" class="fp-role${role === r ? ' on' : ''}" data-fprole="${r}" aria-pressed="${role === r}"><span class="fp-ico" aria-hidden="true">${ico}</span><b>${esc(t(r === 'boss' ? 'fictAsBoss' : 'fictAsEmp'))}</b><small>${esc(t(r === 'boss' ? 'fictAsBossSub' : 'fictAsEmpSub'))}</small><em>${count(r)}</em></button>`;
  const fresh = FICTIVE_PEOPLE.find((p) => p.fresh);
  const people = role ? FICTIVE_PEOPLE.filter((p) => p.role === role && !p.fresh) : [];
  openSheet(`<div class="sheet-head fp-head"><h2>${esc(t('fictTitle'))}</h2><p class="lede">${esc(t('fictLede'))}</p></div>
    ${fresh ? `<button type="button" class="fp-new" data-fpwho="${esc(fresh.email)}"><span class="fp-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="10" cy="8" r="3.5"/><path d="M3.5 20c.7-3.6 3.3-5.5 6.5-5.5 1.6 0 3 .4 4.1 1.3M18 14v6M15 17h6"/></svg></span><span class="fp-txt"><b>${esc(t('fictAsNew'))}</b><small>${esc(t('fictAsNewSub'))}</small></span>${CHEV_R}</button>` : ''}
    <div class="fp-roles">${tile('employee', '<svg viewBox="0 0 24 24"><path d="M7 3h10v4H7zM9 7v14M15 7v14M9 13h6"/></svg>')}${tile('boss', '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>')}</div>
    ${role ? `<p class="block-label fp-label">${esc(t(role === 'boss' ? 'fictPickBoss' : 'fictPickEmp'))}</p>
    <div class="fp-grid${role === 'boss' ? ' gold' : ''}">${people.map((p, i) => `<button type="button" class="fp-person" data-fpwho="${esc(p.email)}" style="--i:${i}"><span class="fp-av">${avatarOf(p, esc(p.name[0]))}</span><span class="fp-txt"><b>${esc(p.name)}</b><small>${esc(fictDays(p.schedule))}</small></span>${CHEV_R}</button>`).join('')}</div>` : ''}
    <p class="section-note fp-note">${esc(t('fictNote'))}</p>`, (root) => {
    root.querySelector('.fp-roles').addEventListener('click', (e) => { const b = e.target.closest('[data-fprole]'); if (b) { sfx('tap'); openFictive(b.dataset.fprole); requestAnimationFrame(() => root.querySelector('.fp-label')?.scrollIntoView({ behavior: 'smooth', block: 'start' })); } });
    const go = (e) => { const b = e.target.closest('[data-fpwho]'); if (!b || b.classList.contains('going')) return; b.classList.add('going'); sfx('tap'); setTimeout(() => enterFictive(b.dataset.fpwho), 260); };
    root.querySelector('.fp-grid')?.addEventListener('click', go);
    root.querySelector('.fp-new')?.addEventListener('click', go);
  });
}
$('#poolFict').addEventListener('click', () => openFictive());
$('#poolFict').hidden = FICTIVE;
if (FICTIVE) {
  document.body.classList.add('fictive');
  $('#fictExit').hidden = false;
  // Ronde 7 : après 5 s, la pastille rouge devient un simple ✕ (elle cachait le haut des écrans);
  // un toucher la fait grandir à nouveau, un deuxième ouvre « Quitter ».
  const fx = $('#fictExit');
  let fxTimer = 0;
  const shrinkSoon = () => { clearTimeout(fxTimer); fxTimer = setTimeout(() => (fx.matches(':focus-visible') ? shrinkSoon() : fx.classList.add('mini')), 5000); }; // focus au clavier : reste grande
  shrinkSoon();
  // Clavier ou lecteur d'écran (detail 0) : pas de petite étape muette, « Quitter » s'ouvre tout de suite.
  fx.addEventListener('click', (e) => {
    if (fx.classList.contains('mini') && e.detail !== 0) { fx.classList.remove('mini'); sfx('tick'); shrinkSoon(); return; }
    fx.classList.remove('mini'); shrinkSoon();
    openSheet(`<div class="sheet-head"><h2>${esc(t('fictExitTitle'))}</h2></div><p class="lede">${esc(t('fictExitBody'))}</p>`, () => {
      $('#fxYes').onclick = () => exitFictive();
      $('#fxNo').onclick = closeSheet;
    }, `<button type="button" class="btn ghost" id="fxNo">${t('cancel2')}</button><button type="button" class="btn primary" id="fxYes">${t('fictExitYes')}</button>`);
  });
}
$('#authVisit').addEventListener('click', enterVisitor);
$('#qbVisit').addEventListener('click', () => {
  openSheet(`<div class="sheet-head"><h2>${t('visitorLeave')}</h2></div><p class="lede">${t('visitorLeaveBody')}</p>`, () => {
    $('#visitYes').onclick = async () => { await signOut(); location.reload(); };
    $('#visitNo').onclick = closeSheet;
  }, `<button type="button" class="btn ghost" id="visitNo">${t('cancel2')}</button><button type="button" class="btn primary" id="visitYes">${t('visitorExit')}</button>`);
});

// La page du plancher : « Commencer » pour les nouveaux; une fois connecté,
// « Bon retour » + le tableau de bord (quarts, trucs, signaler, aperçu).
// Le quart ouvert est terminé (heure de fin passée) mais pas encore envoyé.
function shiftOver() {
  if (!state?.end) return false;
  const end = dateOf(state.date);
  end.setHours(0, toMin(state.end) + (toMin(state.end) <= toMin(state.start) ? 1440 : 0), 0, 0);
  return Date.now() > end.getTime();
}
function paintFront() {
  const inside = Boolean(session.user);
  const first = shiftName().split(' ')[0];
  const label = $('#poolStartLabel');
  if (inside) {
    // Propriétaire : la page d'entrée n'a qu'un bouton. La photo, « Bon retour », le nom, une
    // ligne d'état; un éclair fait le tour (bleu électrique pour l'équipe, or pour les superviseurs).
    ensurePlan(); // au démarrage, le quart gardé sur le téléphone compte tout de suite
    const st = frontStatus();
    label.innerHTML = `<span class="wb-avatar">${avatarHTML(session.user, esc((first[0] || '?').toUpperCase()))}</span><span class="wb-text"><small>${esc(t('wbHello'))}</small><b>${esc(first || '')}</b><em>${esc(st.line)}</em></span><span class="wb-go" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6"/></svg></span>`;
    $('#poolStart').setAttribute('aria-label', `${t('welcomeBackName', first)} ${st.line}`);
    $('#poolStart').classList.toggle('unsent', Boolean(st.alert && !bossWatching()));
    $('#poolStart').classList.toggle('has-urgent', bossWatching() && urgentOpen().length > 0);
    $('#poolStart').classList.toggle('gold', isBoss());
  } else {
    // Propriétaire : « Commencer » au même niveau que la carte « Bon retour » (premium, pas de disques).
    label.innerHTML = `<span class="wb-text gs-text"><b>${esc(t('getStarted'))}</b><em>${esc(t('getStartedSub'))}</em></span><span class="wb-go"><svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6"/></svg></span>`;
    $('#poolStart').setAttribute('aria-label', t('getStarted'));
  }
  paintNextBox(inside);
  $('#poolStart').classList.toggle('fh', inside);
  if (inside) ctaCtl?.stop(); // connecté : la carte « Bon retour », sans le lapin sur le bouton
  if (inside) { $('#poolNext').hidden = true; $('#poolDash').hidden = true; } // tout le reste vit dans le tableau de bord
  if (inside && !prefs.welcomed?.[session.user.email] && !paintFront.welcomeQueued) { paintFront.welcomeQueued = true; setTimeout(() => { paintFront.welcomeQueued = false; if (current === 'auth') maybeWelcome(); }, 1200); }
  $('#poolDash').hidden = true;
  $('#poolAccount').hidden = !inside;
  if (inside) { $('#poolAccount').innerHTML = avatarHTML(session.user, esc((first[0] || '?').toUpperCase())); $('#poolAccount').setAttribute('aria-label', t('account')); }
  $('#dashBoss').hidden = !isBoss() || bossWatching();
  // Le manuel a son livre; Mes shifts garde son horloge.
  const ds = $('#poolDash .dash-shifts svg');
  if (ds) ds.innerHTML = bossWatching() ? '<path d="M4 5a2 2 0 0 1 2-2h5v17H6a2 2 0 0 0-2 2zM20 5a2 2 0 0 0-2-2h-5v17h5a2 2 0 0 1 2 2z"/>' : '<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4M12 8v4l3 2"/>'; // en suivi, l'espace superviseur est dans la grande carte
  $('#poolLogin').hidden = inside;
  $('#poolVisit').hidden = inside;
  $('#auth').classList.toggle('inside', inside);
}
$('#dashFlag').addEventListener('click', () => (bossWatching() ? openBoss() : openFlag())); // le superviseur : les retours de l'équipe
// Le superviseur : la tuile bleue ouvre le manuel du quart (protocole, trucs, aperçu).
$('#poolDash .dash-shifts').addEventListener('click', (e) => { if (bossWatching()) { e.stopImmediatePropagation(); e.preventDefault(); openManual(); } }, true);
function openManual() {
  const row = (id, ico, k) => `<button type="button" class="acct-row" data-man="${id}">${ico}<span>${esc(t(k))}<small>${esc(t(`${k}Sub`))}</small></span>${CHEV_R}</button>`;
  openSheet(`<div class="sheet-head"><h2>${esc(t('dashManual'))}</h2><p class="lede">${esc(t('manLede'))}</p></div>
    <div class="acct-list man-list">
      ${row('proto', '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l3 3v15H6z"/><path d="M9 9h6M9 13h6M9 17h4"/></svg>', 'manProto')}
      ${row('tips', `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${HERO_ICONS.tips.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>`, 'manTips')}
      ${row('overview', `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${HERO_ICONS.overview.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>`, 'manOverview')}
    </div>`, (root) => {
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-man]');
      if (!b) return;
      closeSheet();
      setTimeout(() => {
        if (b.dataset.man === 'proto') { goProtocol(); return; }
        ap.modeSet = true;
        if (b.dataset.man === 'tips') { ap.mode = 'tips'; ap.tab = 'tips'; } else { ap.mode = 'overview'; ap.tab = 'day'; }
        openApercu();
      }, 320);
    });
  });
}
document.addEventListener('click', (ev) => { if (ev.target.closest('[data-account]')) openAccount(); });
// Heure simulée (admin) : un rappel toujours visible, pour ne pas l'oublier.
if (simulated) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'sim-badge'; b.dataset.account = '';
  b.textContent = `🕒 ${new Date().toLocaleString(CONFIG.defaultLang === 'en' ? 'en-CA' : 'fr-CA', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  document.body.append(b);
}
// La boîte du prochain quart, sous « Bon retour » : le jour, les heures et le
// compte à rebours. Un toucher fait la même chose que la carte.
function countdown(min) {
  if (min >= 1440) return t('cdDays', Math.floor(min / 1440), Math.floor((min % 1440) / 60), min % 60);
  if (min >= 60) return t('cdHours', Math.floor(min / 60), String(min % 60).padStart(2, '0'));
  return t('cdMin', Math.max(1, min));
}
// « Aujourd'hui », « Demain », sinon le jour de la semaine.
// Le jour au milieu d'une phrase : « aujourd'hui », « jeudi », « jeudi 5 novembre » (plus d'une semaine);
// en anglais, les jours gardent leur majuscule (« Thursday »).
function dayInSentence(iso) {
  const today = todayISO();
  if (iso === today || iso === addDays(today, 1)) return dayWord(iso).toLowerCase();
  const w = iso <= addDays(today, 6) ? dayWord(iso) : dateOf(iso).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  return lang() === 'fr' ? w.toLowerCase() : w;
}
function dayWord(iso) {
  const today = todayISO();
  if (iso === today) return t('today');
  if (iso === addDays(today, 1)) return t('tomorrow');
  return cap(dateOf(iso).toLocaleDateString(locale(), { weekday: 'long' }));
}
function startAt(nx) { const at = dateOf(nx.date); at.setHours(0, toMin(nx.start), 0, 0); return at; }
function paintNextBox(inside) {
  const box = $('#poolNext');
  if (inside && bossWatching()) { box.hidden = true; return; } // le superviseur ne fait pas de quart : la carte ouvre ses rapports
  box.classList.remove('nb-boss');
  delete box.dataset.boss;
  const nx = inside && nextShift();
  box.hidden = !nx;
  if (!nx) return;
  const at = startAt(nx);
  const left = Math.ceil((at - Date.now()) / 6e4);
  const go = left <= 0;
  box.classList.toggle('ready', nx.ready);
  // Une seule carte : la bande dorée fait partie du bouton « Bon retour » (le lecteur d'écran lit tout).
  $('#poolStart').setAttribute('aria-label', `${t('welcomeBackName', (session.user?.name || '').split(' ')[0])}. ${t(nx.ready ? 'nbNow' : 'nbNext')} : ${whenLabel(nx.date)}, ${f(toMin(nx.start))} – ${f(toMin(nx.end))}. ${go ? t('nbGo') : `${t('nbIn')} ${countdown(left)}`}`);
  box.innerHTML = `<span class="nb-ico" aria-hidden="true">${ICON.clock}</span>
    <span class="nb-text"><small>${esc(t(nx.ready ? 'nbNow' : 'nbNext'))}</small><b>${esc(dayWord(nx.date))}</b><em>${nx.date === todayISO() ? `${nb(f(toMin(nx.start)))} – ${nb(f(toMin(nx.end)))}` : `${nb(dateOf(nx.date).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }))} · ${nb(f(toMin(nx.start)))}`}</em></span>
    <span class="nb-count"><small>${esc(go ? t('nbGo') : t('nbIn'))}</small><b class="num">${esc(go ? t('nbGoBig') : countdown(left))}</b></span>`;
}
// La boîte dorée : l'aperçu du quart en bref, puis « Commencer » ou « Changer l'heure ».
function openNextOverview(pick) {
  const found = pick?.date ? pick : nextShift();
  if (!found) return;
  const nx = found;
  const live = Boolean(state) && state.date === nx.date && state.start === nx.start && state.end === nx.end; // le quart en cours
  const p = planOf({ shift: detectShift(nx.start, nx.end), date: nx.date, start: nx.start, end: nx.end, special: nx.special, lang: lang() });
  // Chaque tâche s'ouvre pour lire ses étapes et ses trucs (rien à cocher ici).
  const rows = p.items.filter((it) => it.kind === 'task' || it.kind === 'break').map((it) => (it.kind === 'task' && (it.steps?.length || it.summary)
    ? `<li class="task"><details><summary><span class="ov-row"><span class="num">${nb(f(it.start))}</span><b>${esc(it.title)}</b>${CHEV_R}</span></summary><div class="ov-more">${it.summary ? `<p>${md(it.summary)}</p>` : ''}${it.steps?.length ? `<ol>${it.steps.map((x) => `<li>${md(x)}</li>`).join('')}</ol>` : ''}${tipsOf(it).length ? `<p class="ov-tips-h">${esc(t('tips'))}</p><ul>${tipsOf(it).map((x) => `<li>${md(x)}</li>`).join('')}</ul>` : ''}</div></details></li>`
    : `<li class="${it.kind}"><span class="num">${nb(f(it.start))}</span><b>${esc(it.title)}</b></li>`)).join('');
  openSheet(`<div class="sheet-head"><p class="eyebrow">${ICON.clock}${esc(t('nbNext'))}</p><h2>${esc(dayWord(nx.date))}${nx.date > addDays(todayISO(), 1) ? ` ${nb(dateOf(nx.date).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }))}` : ''} · ${nb(f(toMin(nx.start)))} – ${nb(f(toMin(nx.end)))}</h2></div>${live || nx.ready ? '' : `<p class="ov-note">${esc(t('ovFuture'))}</p>`}<ol class="ov-list">${rows}</ol>`, () => {
    $('#ovGo').onclick = () => { closeSheet(); if (live) openChecklist(); else if (!state) startScheduled(nx); };
    $('#ovSim')?.addEventListener('click', () => confirmShiftSimulation(nx));
    $('#ovTime').onclick = () => { closeSheet(); setTimeout(() => openScheduleSheet(), 340); }; // les heures se changent dans « Quand travailles-tu? »
  }, `${isRealAdmin() ? `<button type="button" class="btn primary" id="ovSim">${t('simulationStart')}</button>` : ''}<button type="button" class="btn ghost" id="ovTime">${t('ovChangeTime')}</button><button type="button" class="btn primary" id="ovGo"${live || !state ? '' : ' disabled'}>${live ? t('ovBack') : t('ovStart')}</button>`);
}
// Propriétaire : un petit coup de pouce, doux, seulement si le quart est commencé (pointé) et que rien
// n'a bougé depuis 60 minutes. Une fois par période calme, jamais de rouge, jamais d'heure affichée.
const NUDGE_MIN = 60;
function gentleNudge() {
  if (!state?.date || !state.tasks?.pointage?.done || !plan) return;
  const now = nowMinutes();
  if (now === null || now >= plan.end) return;
  const quietSince = Date.parse(state.updatedAt || state.tasks.pointage.doneAt || '') || 0;
  if (!quietSince || Date.now() - quietSince < NUDGE_MIN * 6e4) return;
  if ((prefs.nudgedFor || '') === state.updatedAt) return; // déjà dit pour cette période calme
  prefs.nudgedFor = state.updatedAt; savePrefs();
  const next = plan.items.find((it) => it.kind === 'task' && !state.tasks[it.id]?.done && !state.tasks[it.id]?.skipped);
  if (!next) return;
  toast(t('nudge', next.title), 'muted');
  buzz('step');
}
// Le compte à rebours avance; 30 min avant, la carte passe à « C'est l'heure ».
setInterval(() => {
  if (document.hidden || !session.user) return;
  gentleNudge();
  if (autoStart()) return;
  if (current === 'auth') paintFront();
}, 20000);
// Propriétaire : le jour d'un quart à l'horaire, dès 10 min avant le début, le quart
// s'installe tout seul (les bonnes heures, la liste prête). Rien à toucher.
const AUTO_MIN = 10;
function autoStart() {
  if (FICTIVE || state || !session.user || bossWatching() || prefs.simShift || prefs.simNew || isVisitor()) return false; // l'équipe fictive : on choisit soi-même
  if (location.hash && location.hash !== '#') return false; // un lien précis (rapport, historique) passe d'abord
  const nx = nextShift();
  if (!nx || nx.date !== todayISO()) return false;
  if (Date.now() < startAt(nx).getTime() - AUTO_MIN * 6e4) return false;
  if (!['auth', 'setup', null].includes(current)) { startScheduled(nx, { quiet: true }); return true; } // ailleurs : prêt, la pastille y mène
  startScheduled(nx);
  return true;
}

// « Accueil » : retour à la page du plancher, toujours à portée de pouce.
// Après l'intro : « Sporthèque » tombe, grand, au milieu de l'écran, puis glisse à sa place en haut
// pendant que les boutons montent (propriétaire, 19 déc. : « ça zoome sur Sporthèque, puis le site »).
function arriveFront(auth) {
  const head = auth.querySelector('.pool-head');
  const r = head.getBoundingClientRect();
  head.style.setProperty('--dy', `${Math.round(innerHeight * 0.44 - (r.top + r.height / 2))}px`);
  const room = Math.min(innerWidth * 0.92, (head.parentElement?.clientWidth || innerWidth) * 0.96); // la colonne coupe ce qui dépasse
  head.style.setProperty('--zs', String(Math.max(1, Math.min(1.45, room / Math.max(1, r.width))).toFixed(3)));
  auth.classList.remove('pre');
  pool().relayout(); // la place du lapin, mesurée avec la page à sa vraie place
  void auth.offsetWidth; // relance les animations (les lettres qui tombent)
  auth.classList.add('arrive');
  if (!session.user) ctaBunny().start(1500); // le bouton est arrivé : il voit la tache
  setTimeout(() => { auth.classList.remove('arrive'); pool().start(); }, 2600);
}
function goFront() {
  paintStatic(); // (l'adresse de l'accueil, sans #, est posée par show : un rafraîchissement reste sur l'accueil)
  authSheet(false);
  show('auth');
  if (bossWatching()) refreshBossCount(); // Daniel voit tout de suite s'il y a un problème urgent
}
// « Retour » (propriétaire, 25 oct.) : toujours là, et il ramène à la page d'avant. Sans page d'avant
// (ouvert par un lien), il mène au tableau de bord.
const canGoBack = () => (history.state?.d || 0) > 0;
function goBack() {
  sfx('tick');
  if (canGoBack()) history.back();
  else if (session.user) openHub(); else goFront();
}
for (const b of document.querySelectorAll('[data-front]')) b.addEventListener('click', goBack);
// « Recommencer le quart » : on demande une fois avant de tout décocher.
$('#restartBtn').addEventListener('click', () => {
  openSheet(`<div class="sheet-head"><h2>${t('restartTitle')}</h2></div><p class="lede">${t('restartBody')}</p>`, (root) => {
    $('#restartYes').onclick = () => { state.tasks = {}; save(); closeSheet(); renderChecklist(); toast(t('restartShift'), 'muted'); };
    $('#restartNo').onclick = closeSheet;
  }, `<button type="button" class="btn ghost" id="restartNo">${t('cancel2')}</button><button type="button" class="btn primary danger" id="restartYes">${t('restartYes')}</button>`);
});
$('#authClose').addEventListener('click', () => authSheet(false));
$('#authBackdrop').addEventListener('click', () => authSheet(false));
let publicCodesNow = null;
// Le code superviseur reste demandé même quand l'inscription des employés est ouverte (le serveur le dit).
const signupOpen = () => publicCodesNow?.open === true && !(publicCodesNow.bossCode && authUI.role === 'boss');
$('#aCode').addEventListener('input', (e) => { e.target.dataset.auto = ''; });
function paintAuth() {
  paintStatic();
  const up = authUI.tab === 'signup';
  for (const b of document.querySelectorAll('[data-authtab]')) b.setAttribute('aria-selected', String(b.dataset.authtab === authUI.tab));
  for (const el of document.querySelectorAll('#authForm [data-only="signup"]')) el.hidden = !up;
  for (const b of document.querySelectorAll('[data-role]')) b.setAttribute('aria-checked', String(b.dataset.role === authUI.role));
  $('#aCodeLabel').textContent = t({ boss: 'bossCode', admin: 'adminCode' }[authUI.role] || 'teamCode');
  {
    // Propriétaire (17 déc.) : les codes employé et superviseur sont affichés et déjà remplis, pour l'instant.
    const k = { boss: 'boss', employee: 'team' }[authUI.role], known = k && publicCodesNow?.[k];
    $('#aCodeHint').textContent = known ? t('codePublic', known) : t({ boss: 'bossCodeHint', admin: 'adminCodeHint' }[authUI.role] || 'teamCodeHint');
    const inp = $('#aCode');
    if (known && (!inp.value || inp.dataset.auto === '1')) { inp.value = known; inp.dataset.auto = '1'; }
    else if (!known && inp.dataset.auto === '1') { inp.value = ''; inp.dataset.auto = ''; }
    if (up && !publicCodesNow && !paintAuth.asked) { paintAuth.asked = true; publicCodes().then((c) => { if (c) { publicCodesNow = c; paintAuth(); } }); }
    // 19 déc. : inscription ouverte (le serveur le dit) : pas de champ de code.
    $('#aCodeField').hidden = !up || signupOpen();
  }
  $('#aPass').autocomplete = up ? 'new-password' : 'current-password';
  $('#aShow').textContent = t($('#aPass').type === 'password' ? 'show' : 'hide');
  $('#authSubmit').textContent = t(up ? 'signupBtn' : 'loginBtn');
  $('#authNote').textContent = session.mode === 'demo' ? t('authDemo') : t(up ? 'authNoteUp' : 'authNoteIn');
  $('#authForgot').hidden = up;
  // Arrivé par le lien d'un courriel : on dit pourquoi il faut se connecter.
  const fromLink = location.hash.startsWith('#probleme=');
  $('#authContext').hidden = !fromLink;
  if (fromLink) $('#authContext').textContent = t('authFromLink');
  if (!$('#aName').value && prefs.name) $('#aName').value = prefs.name;
}
for (const b of document.querySelectorAll('[data-authtab]')) {
  b.addEventListener('click', () => { authUI.tab = b.dataset.authtab; $('#authError').innerHTML = ''; paintAuth(); });
}
for (const b of document.querySelectorAll('[data-role]')) b.addEventListener('click', () => { authUI.role = b.dataset.role; paintAuth(); });
$('#aShow').addEventListener('click', () => {
  const pw = $('#aPass');
  pw.type = pw.type === 'password' ? 'text' : 'password';
  $('#aShow').textContent = t(pw.type === 'password' ? 'show' : 'hide');
});
$('#authForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const up = authUI.tab === 'signup';
  const fields = { email: $('#aEmail').value.trim(), password: $('#aPass').value };
  if (up) Object.assign(fields, { name: $('#aName').value.trim(), role: authUI.role, code: $('#aCode').value.trim() });
  const fail = (key, ...a) => { $('#authError').innerHTML = `<div class="notice bad">${esc(t(key, ...a))}</div>`; };
  if (up && !fields.name) return fail('errName');
  if (!/^\S+@\S+\.\S+$/.test(fields.email)) return fail('errEmail');
  if (fields.password.length < 6) return fail('errPassword');
  if (up && !fields.code && session.mode !== 'demo' && !signupOpen()) return fail('errCode');
  const btn = $('#authSubmit');
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const user = await signIn(up ? 'signup' : 'login', fields, $('#aRemember').checked);
    prefs.name = user.name;
    if (!mySchedule() && prefs.schedules?.local) saveSchedule(prefs.schedules.local); // l'horaire suit la personne
    adoptSchedule(user);
    savePrefs();
    $('#aPass').value = '';
    $('#aCode').value = '';
    $('#authError').innerHTML = '';
    flushQueue();
    refreshAlerts().then(retryLoose);
    toast(t('welcomeName', user.name));
    route();
    // Nouveau compte : l'horaire d'abord; la visite guidée suit quand il se ferme.
    // Nouveau compte : la visite guidée d'abord (elle part toute seule); l'horaire vient à la fin.
  } catch (err) {
    // 50 mauvais mots de passe : 24 h de pause. On prévient quand il reste peu d'essais.
    if (err.message === 'locked') fail('loginLocked');
    else if (err.message === 'login' && Number.isFinite(err.data?.left) && err.data.left <= 10) fail('loginLeft', err.data.left);
    else fail(err.status === 0 ? 'errNetwork' : AUTH_ERRORS[err.message] || (session.mode === 'demo' && err.message === 'login' ? 'errLogin' : 'errServer'));
  } finally {
    btn.disabled = false;
    paintAuth();
  }
});

// Sur l'accueil : qui est connecté, et la porte de l'Espace superviseur.
function paintAccount() {
  const line = $('#accountLine');
  const u = session.user;
  line.hidden = !u;
  document.querySelector('.boss-link').hidden = !isBoss();
  $('#flagHome').hidden = !u; // hors quart, il faut savoir qui signale
  if (!u) return;
  line.innerHTML = `<span class="who">${esc(u.name)} · ${esc(roleName(u.role))}</span><button type="button" class="link" id="signOutBtn">${t('signOut')}</button>`;
  const b = $('#signOutBtn');
  b.onclick = async () => {
    if (!b.dataset.armed) {
      b.dataset.armed = '1';
      b.textContent = t('signOutSure');
      setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = t('signOut'); } }, 3000);
      return;
    }
    await doSignOut();
  };
  if (isBoss()) refreshBossCount();
}
// Les mots changent selon le rôle : « Shifts de l'équipe » pour un superviseur, « Admin » pour l'admin.
function roleKey(k) {
  if (bossWatching() && ['dashShifts', 'dashShiftsSub', 'dashFlag', 'dashFlagSub'].includes(k)) return { dashShifts: 'dashManual', dashShiftsSub: 'dashManualSub', dashFlag: 'dashFeedback', dashFlagSub: 'dashFeedbackSub' }[k];
  if (k === 'histTitle') return bossWatching() ? 'reportsTitle' : 'dashShifts';
  if (k === 'dashShifts' && isBoss()) return 'dashShiftsTeam';
  if (k === 'bossMode' && isAdmin()) return 'roleAdmin';
  return k;
}
// Le nom inscrit sur les quarts. L'admin peut faire un quart au nom d'un employé (ex. Esteban)
// tout en restant connecté à son compte admin.
function shiftName() { return (isRealAdmin() && prefs.actAs?.trim()) || session.user?.name || prefs.name || ''; }
const roleName = (r) => t({ boss: 'roleBoss', admin: 'roleAdmin' }[r] || 'roleEmployee');
async function doSignOut() {
  const wasVisitor = isVisitor();
  const hadClock = prefs.clockOffset;
  restoreNewbie();
  if (prefs.simShift) { const back = prefs.simShift; state = back.state || null; save(); delete prefs.simShift; }
  delete prefs.clockOffset; delete prefs.actAs; delete prefs.workAsEmp; setViewAs(''); // l'heure simulée, l'aperçu et le nom emprunté ne restent pas pour la prochaine personne
  savePrefs();
  await signOut();
  if (wasVisitor || hadClock) { location.reload(); return; }
  boss.problems = [];
  boss.team = [];
  boss.loaded = false;
  boss.teamLoaded = false;
  window.history.replaceState(history.state, '', location.pathname);
  route();
}

// ---------- Mon compte : nom, statut, déconnexion; pour l'admin, les codes et les outils de test ----------
// Choisir sa photo : une mascotte en peluche, une photo du téléphone, ou rien (l'initiale).
function openAvatarPicker({ after } = {}) {
  const u = session.user;
  if (!u) return;
  const cur = (prefs.simNew ? prefs.simNew.avatar : u.avatar) || '';
  openSheet(`<div class="sheet-head"><h2>${esc(t('picTitle'))}</h2><p class="lede">${esc(t('picLede'))}</p></div>
    <div class="pic-grid">${Object.entries(MASCOTS).map(([id, m]) => `<button type="button" class="pic-opt${cur === `m:${id}` ? ' on' : ''}" data-pic="m:${id}" aria-pressed="${cur === `m:${id}`}">${mascotImg(id)}<small>${esc(m[lang()] || m.fr)}</small></button>`).join('')}</div>
    <div class="acct-btns pic-more"><label class="btn ghost pic-upload" tabindex="0" role="button">${esc(t('picUpload'))}<input type="file" accept="image/*" id="picFile" hidden></label>${cur ? `<button type="button" class="btn ghost" data-pic="">${esc(t('picNone'))}</button>` : ''}</div>
    <p class="section-note" id="picMsg" aria-live="polite"></p>`, (root) => {
    const pick = async (v) => {
      try {
        if (prefs.simNew) { prefs.simNew.avatar = v; savePrefs(); } else await updateMe('avatar', { avatar: v });
        sfx('save'); paintFront();
        if (!after) { closeSheet(); setTimeout(openAccount, 360); return; }
        // Pendant le tutoriel : on reste ici, un mot d'encouragement, puis « Suivant » continue.
        for (const b of root.querySelectorAll('.pic-opt')) { const on = b.dataset.pic === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
        const m = MASCOTS[v.slice(2)];
        const msg = $('#picMsg');
        msg.textContent = v.startsWith('m:') && m ? t('picCheerMascot', m[lang()] || m.fr) : t('picCheer');
        msg.classList.add('pic-cheer');
        buzz('tap');
        $('#sheetFoot .btn')?.focus({ preventScroll: true });
      }
      catch { $('#picMsg').textContent = t('adminCodesLater'); sfx('locked'); }
    };
    root.addEventListener('click', (e) => { const b = e.target.closest('[data-pic]'); if (b) pick(b.dataset.pic); });
    $('#picFile').onchange = async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try { pick(await shrinkPhoto(f)); } catch { $('#picMsg').textContent = t('picBad'); }
    };
  }, `<button type="button" class="btn primary" data-close-sheet>${t(after ? 'tourNext' : 'close')}</button>`);
  $('#sheetFoot [data-close-sheet]')?.addEventListener('click', closeSheet);
}
// Le choix « Voir comme » actuel : nouveau (première visite), employé, superviseur ou admin.
const curView = () => (prefs.simNew ? (prefs.simNew.role === 'boss' ? 'newBoss' : 'newEmployee') : viewAs() || 'admin');
// Revivre la première visite : vu comme un employé, sans horaire, le tutoriel au début.
// L'horaire réel est gardé de côté; « revenir » le remet.
// L'aperçu « nouveau » montre la vraie première connexion : pas encore de photo
// (celle choisie pendant l'aperçu reste sur ce téléphone, le vrai compte ne change pas).
function avatarHTML(user, letter) {
  if (prefs.simNew && user === session.user) return avatarOf({ avatar: prefs.simNew.avatar || '' }, letter);
  return avatarOf(user, letter);
}
function startNewbie(role = 'employee') {
  const u = session.user;
  if (!u || !isRealAdmin()) return;
  if (!prefs.simNew) prefs.simNew = { sched: mySchedule() || {}, state, welcomed: prefs.welcomed?.[u.email], workAsEmp: prefs.workAsEmp };
  state = null; plan = null; save();
  clearTimeout(pushSchedule.timer);
  prefs.simNew.tourStep = 0;
  prefs.simNew.tourDone = false;
  prefs.simNew.role = role; // nouvel employé ou nouveau superviseur
  delete prefs.simNew.avatar;
  delete prefs.workAsEmp;
  delete prefs.welcomed?.[u.email];
  savePrefs();
  saveSchedule({}, { push: false });
  setViewAs(role);
  closeSheet(); paintViewAs(); goFront(); paintFront();
  setTimeout(startTour, 420);
}
// Pastille « Aperçu : Employé » tant que l'admin regarde l'app avec un autre rôle; un toucher revient à Admin.
function paintViewAs() { paintAdminTools(); }
// Admin : « Voir comme » dans la barre du haut de chaque écran, et sur la page bleue
// (propriétaire : toujours là, pas de bouton flottant). Un toucher ouvre le choix des rôles.
const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
// Propriétaire : dans chaque vue (employé, superviseur, nouveaux), l'admin choisit de garder ou non
// ses outils (corriger un quart, effacer de l'historique). Personne d'autre ne les voit jamais.
const adminPowers = () => isRealAdmin() && ((curView() === 'admin' && !prefs.simShift) || prefs.viewAdmin !== false);
function adminViewLabel() {
  const view = curView();
  return prefs.simShift ? t('simulationShort') : view === 'admin' ? t('roleAdmin') : view.startsWith('new') ? t(view) : roleName(view);
}
function paintAdminTools() {
  $('#adminSimulator')?.remove(); // ancienne version (bouton violet flottant)
  const admin = isRealAdmin();
  const html = `${EYE}<span>${esc(t('viewShort'))} : ${esc(adminViewLabel())}</span>`;
  for (const [id, host, cls] of [['qbView', '#quickBar .qb-left', 'quick-btn qb-view'], ['poolView', '#auth .pool-top .setup-tools', 'quick-btn qb-view pool-view'], ['hubView', '#hub .hub-tools', 'quick-btn qb-view hub-view']]) {
    let b = document.getElementById(id);
    if (!admin) { b?.remove(); continue; }
    if (!b) {
      b = document.createElement('button');
      b.type = 'button'; b.id = id; b.className = cls;
      b.addEventListener('click', openViewMenu);
      const box = $(host);
      if (!box) continue;
      if (id === 'qbView') box.append(b); else box.prepend(b);
    }
    b.innerHTML = html;
    b.setAttribute('aria-label', `${t('viewAsTitle')} : ${adminViewLabel()}`);
  }
}
function openViewMenu() {
  if (!isRealAdmin()) return;
  const view = curView();
  const opt = (v, name) => `<button type="button" class="view-opt" role="radio" aria-checked="${view === v && !prefs.simShift}" data-adminview="${v}">${esc(name)}</button>`;
  const nx = !prefs.simShift && nextShift();
  openSheet(`<div class="sheet-head"><p class="eyebrow">${esc(t('roleAdmin'))}</p><h2>${esc(t('viewAsTitle'))}</h2></div>
    <div class="view-opts" role="radiogroup">${opt('admin', t('roleAdmin'))}${opt('employee', roleName('employee'))}${opt('boss', roleName('boss'))}${opt('newEmployee', t('newEmployee'))}${opt('newBoss', t('newBoss'))}</div>
    ${switchRow('vAdmin', t('viewKeepAdmin'), prefs.viewAdmin !== false)}
    <p class="section-note">${esc(t('viewKeepAdminSub'))}</p>
    ${prefs.simShift ? `<button type="button" class="btn ghost big" data-adminact="exit">${esc(t('simulationExit'))}</button>` : nx ? `<button type="button" class="btn ghost big" data-adminact="sim">${esc(t('simulationStart'))}</button>` : ''}`, (root) => {
    root.querySelector('#vAdmin').onclick = (ev) => {
      prefs.viewAdmin = prefs.viewAdmin === false; savePrefs();
      ev.currentTarget.setAttribute('aria-checked', String(prefs.viewAdmin !== false));
      if (current === 'history') renderHistory({ animate: false });
      if (current === 'review' && lastReview) openReview(...lastReview);
    };
    root.addEventListener('click', (ev) => {
      const v = ev.target.closest('[data-adminview]')?.dataset.adminview;
      const act = ev.target.closest('[data-adminact]')?.dataset.adminact;
      if (act === 'exit') { closeSheet(); exitShiftSimulation(); return; }
      if (act === 'sim') { const n = nextShift(); if (n) confirmShiftSimulation(n); return; }
      if (v) applyAdminView(v);
    });
    $('#viewTools').onclick = () => { closeSheet(); setTimeout(openAccount, 340); };
  }, `<button type="button" class="btn ghost" id="viewTools">${esc(t('adminTools'))}</button><button type="button" class="btn primary" data-close-sheet>${esc(t('close'))}</button>`);
}
// Un toucher dans le menu : on voit l'app comme ce rôle, tout de suite.
function applyAdminView(v) {
  if (!isRealAdmin() || !v) return;
  if (prefs.simShift) exitShiftSimulation();
  closeSheet();
  if (v === curView()) { paintAdminTools(); return; }
  if (v.startsWith('new')) { startNewbie(v === 'newBoss' ? 'boss' : 'employee'); paintAdminTools(); return; }
  restoreNewbie();
  delete prefs.workAsEmp; savePrefs();
  setViewAs(v); sfx('save'); paintViewAs(); goFront(); paintFront();
  toast(v === 'admin' ? t('viewAsBack') : t('viewAsNow', roleName(v)));
}
function restoreNewbie() {
  const back = prefs.simNew;
  if (!back) return;
  // Keep server writes suppressed until the real schedule has been restored.
  saveSchedule(back.sched, { push: false });
  state = back.state || null; plan = null; save();
  prefs.workAsEmp = back.workAsEmp;
  if (back.welcomed === undefined) delete prefs.welcomed?.[session.user.email];
  else prefs.welcomed = { ...prefs.welcomed, [session.user.email]: back.welcomed };
  delete prefs.simNew; savePrefs();
}
function confirmShiftSimulation(nx) {
  if (!isRealAdmin()) return;
  openSheet(`<div class="sheet-head"><h2>${esc(t('simulationSure'))}</h2></div><p class="lede">${esc(t('simulationBody'))}</p>`, () => {
    $('#simulationNo').onclick = () => openNextOverview(nx);
    $('#simulationYes').onclick = () => {
      if (!isRealAdmin()) return;
      if (prefs.simShift) return;
      clearTimeout(pushSchedule.timer);
      prefs.simShift = { state, sched: mySchedule(), clockOffset: prefs.clockOffset || 0, workAsEmp: prefs.workAsEmp };
      prefs.workAsEmp = true;
      const realNow = Date.now() - (prefs.clockOffset || 0);
      prefs.clockOffset = startAt(nx).getTime() - realNow;
      savePrefs();
      startScheduled(nx, { simulation: true });
      location.reload();
    };
  }, `<button type="button" class="btn ghost" id="simulationNo">${t('cancel2')}</button><button type="button" class="btn primary" id="simulationYes">${t('simulationYes')}</button>`);
}
function exitShiftSimulation() {
  const back = prefs.simShift;
  if (!back) return;
  if ('sched' in back) saveSchedule(back.sched, { push: false });
  state = back.state || null; save();
  prefs.clockOffset = back.clockOffset;
  prefs.workAsEmp = back.workAsEmp;
  delete prefs.simShift; savePrefs();
  location.reload();
}

function openAccount() {
  let pendingView = '';
  const u = session.user;
  if (!u) return;
  const admin = isRealAdmin();
  const live = session.mode === 'accounts';
  const sim = prefs.clockOffset ? new Date() : null;
  const local = (d) => `${isoOf(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  openSheet(`<div class="acct-head"><button type="button" class="wb-avatar acct-pic" id="acPic" aria-label="${esc(t('picChange'))}">${avatarHTML(u, esc((u.name[0] || '?').toUpperCase()))}<i aria-hidden="true">✎</i></button><div><h2>${esc(u.name)}</h2><p>${u.email && !u.visitor ? `${esc(u.email)} · ` : ''}<span class="pill">${esc(u.visitor ? t('visitorMode') : roleName(prefs.simNew ? viewAs() : u.role))}</span>${viewAs() && !prefs.simNew ? ` <span class="pill sim">${esc(t('viewAsNow', roleName(viewAs())))}</span>` : ''}</p></div></div>
    ${isRealAdmin() && !prefs.simNew ? `<p class="block-label">${esc(t('viewAsTitle'))}</p><div class="view-as" role="radiogroup">${['employee', 'boss', 'newEmployee', 'newBoss', 'admin'].map((r) => `<button type="button" role="radio" data-viewas="${r}" aria-checked="${curView() === r}"${r === 'admin' ? ' class="va-wide"' : ''}>${esc(r.startsWith('new') ? t(r) : roleName(r))}</button>`).join('')}</div><p class="section-note">${esc(t('viewAsNote'))}</p>
    <label class="field act-as"><span>${esc(t('actAsLabel'))}</span><div class="acct-btns"><input id="acActAs" autocomplete="off" maxlength="40" value="${esc(prefs.actAs || '')}" placeholder="${esc(u.name)}"><button type="button" class="btn ghost" id="acActAsSave">${esc(t('save'))}</button></div></label>
    <p class="section-note">${esc(prefs.actAs ? t('actAsOn', prefs.actAs) : t('actAsNote'))}</p>` : ''}
    <div class="acct-list">
      ${isRealAdmin() && !u.visitor ? `<button type="button" class="acct-row work-row admin-work" id="acAdminWork" role="switch" aria-checked="${Boolean(u.workMode)}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21v-6l-2-3 3-6h8l3 6-2 3v6M9 6l3 4 3-4"/></svg><span>${esc(t('adminWork'))}<small>${esc(t(u.workMode ? 'adminWorkOn' : 'adminWorkOff'))}</small></span><i class="switch" aria-hidden="true"></i></button>`
        : isBoss() && !u.visitor ? `<button type="button" class="acct-row work-row" id="acWork" role="switch" aria-checked="${Boolean(prefs.workAsEmp)}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21v-6l-2-3 3-6h8l3 6-2 3v6M9 6l3 4 3-4"/></svg><span>${esc(t('workAsEmp'))}<small>${esc(t(prefs.workAsEmp ? 'workAsEmpOn' : 'workAsEmpOff'))}</small></span><i class="switch" aria-hidden="true"></i></button>` : ''}
      <button type="button" class="acct-row" id="acSched">${ICON.clock}<span>${esc(t('schedTitle'))}</span>${CHEV_R}</button>
      ${u.visitor ? '' : `<details class="acct-code"><summary class="acct-row"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="14" r="4"/><path d="M11 11l8-8M16 6l3 3M14 8l2 2"/></svg><span>${esc(t('codeRow'))}</span>${CHEV_R}</summary>
        <div class="acct-code-body"><p class="section-note">${esc(t('codeRowNote'))}</p><div class="acct-btns"><input id="acRoleCode" inputmode="text" autocomplete="off" aria-label="${esc(t('codeRow'))}"><button type="button" class="btn primary" id="acRoleGo">${esc(t('codeApply'))}</button></div><p class="section-note" id="acRoleMsg" aria-live="polite"></p></div></details>`}
      <button type="button" class="acct-row" id="acTour" data-tour-open><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17h.01"/></svg><span>${esc(t('tourRow'))}</span>${CHEV_R}</button>
      ${FICTIVE || u.visitor ? '' : `<button type="button" class="acct-row" id="acTrain">${TRAIN_ICO}<span>${esc(t('trainRow'))}<small>${esc(t('trainRowSub'))}</small></span>${CHEV_R}</button>`}
      <button type="button" class="acct-row" id="acPriv">${PRIV_ICO}<span>${esc(t('privRow'))}</span>${CHEV_R}</button>
      
    </div>
    ${admin ? `<p class="block-label">${esc(t('adminTools'))}</p>
    <div class="panel acct-admin">
      <label class="field"><span>${esc(t('simClock'))}</span><input type="datetime-local" id="acClock" value="${local(new Date())}"></label>
      <div class="acct-btns"><button type="button" class="btn ghost" id="acClockSet">${esc(t('simApply'))}</button>${sim ? `<button type="button" class="btn ghost" id="acClockReal">${esc(t('simReal'))}</button>` : ''}</div>
      <p class="section-note">${esc(t('adminUnlock'))}</p>
      <div class="acct-btns">
        ${state ? `<button type="button" class="btn ghost" id="acFill">${esc(t('adminFill'))}</button>` : ''}
        <button type="button" class="btn ghost" id="acWipe">${esc(t('adminWipe'))}</button>
      </div>
    </div>
    <p class="block-label">${esc(t('adminCodes'))}</p>
    <div class="panel acct-admin">
      ${live ? `<div class="row2"><label class="field"><span>${esc(t('teamCode'))}</span><input id="acTeam" autocomplete="off"></label><label class="field"><span>${esc(t('bossCode'))}</span><input id="acBossCode" autocomplete="off"></label></div>
      <label class="field"><span>${esc(t('adminCodeLabel'))}</span><input id="acAdminCode" autocomplete="off"></label>
      <button type="button" class="btn ghost" id="acCodes">${esc(t('save'))}</button><p class="section-note" id="acCodesMsg">${esc(t('adminCodesNote'))}</p>` : `<p class="section-note">${esc(t('adminCodesDemo'))}</p>`}
    </div>` : ''}`,
  (root) => {
    $('#acSched').onclick = () => { closeSheet(); setTimeout(() => openScheduleSheet(), 320); };
    // L'admin : « Mode employé », clairement allumé ou éteint, gardé sur le serveur. Allumé, ses quarts
    // sont de vrais quarts et l'équipe le voit comme un employé ordinaire; éteint, tout ce qu'il envoie est un fantôme.
    if ($('#acAdminWork')) $('#acAdminWork').onclick = async (e) => {
      const b = e.currentTarget, on = b.getAttribute('aria-checked') !== 'true';
      b.disabled = true;
      try { await updateMe('workmode', { on }); prefs.workAsEmp = on; savePrefs(); sfx('toggle'); toast(t(on ? 'adminWorkOn' : 'adminWorkOff')); paintStatic(); paintFront(); closeSheet(); setTimeout(openAccount, 340); }
      catch { b.disabled = false; toast(t('editServer'), 'muted'); sfx('error'); }
    };
    if ($('#acWork')) $('#acWork').onclick = () => { prefs.workAsEmp = !prefs.workAsEmp; savePrefs(); sfx('toggle'); paintStatic(); paintFront(); toast(t(prefs.workAsEmp ? 'workAsEmpOn' : 'workAsEmpOff')); closeSheet(); setTimeout(openAccount, 340); };
    $('#acPic').onclick = () => { closeSheet(); setTimeout(openAvatarPicker, 320); };
    if ($('#acTrain')) $('#acTrain').onclick = () => openFictive(isBoss() && !prefs.workAsEmp ? 'boss' : 'employee');
    $('#acPriv').onclick = () => openPrivacy();
    $('#acRoleGo')?.addEventListener('click', async () => {
      const code = $('#acRoleCode').value.trim(), msg = $('#acRoleMsg');
      if (!code) return;
      try {
        if (session.mode === 'accounts') await updateMe('role', { code });
        else await updateMe('role', { role: /admin/i.test(code) ? 'admin' : 'boss' }); // démo : rien n'est vérifié
        sfx('save'); toast(t('codeOk', roleName(session.user.role))); closeSheet(); paintFront(); setTimeout(openAccount, 360);
      } catch (err) { msg.textContent = t(err.status === 429 ? 'codeTries' : err.status === 403 ? 'codeBad' : 'adminCodesLater'); sfx('locked'); }
    });
    $('#acActAs')?.closest('label').querySelector('#acActAsSave').addEventListener('click', () => {
      const v = $('#acActAs').value.trim().slice(0, 40);
      if (v && v.toLowerCase() !== u.name.toLowerCase()) prefs.actAs = v; else delete prefs.actAs;
      savePrefs(); sfx('save'); toast(prefs.actAs ? t('actAsOn', prefs.actAs) : t('actAsOff'));
      paintViewAs(); paintFront(); closeSheet(); setTimeout(openAccount, 360);
    });
    // Choisir un rôle le sélectionne seulement; « Appliquer » (le bouton du bas) le met en place.
    root.querySelectorAll('[data-viewas]').forEach((b) => { b.onclick = () => {
      pendingView = b.dataset.viewas;
      root.querySelectorAll('[data-viewas]').forEach((o) => o.setAttribute('aria-checked', String(o === b)));
      const foot = $('#sheetFoot [data-close-sheet]');
      if (foot) foot.textContent = t(pendingView === curView() ? 'close' : 'apply');
      sfx('tab');
    }; });
    $('#acSignOut').onclick = (e) => {
      const b = e.currentTarget;
      if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = t('signOutSure'); sfx('locked'); setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = t('signOut'); } }, 3000); return; }
      closeSheet(); doSignOut();
    };
    if (!admin) return;
    const setClock = (ms) => { if (ms) prefs.clockOffset = ms; else delete prefs.clockOffset; savePrefs(); location.reload(); };
    $('#acClockSet').onclick = () => { const v = $('#acClock').value; if (v) setClock(new Date(v).getTime() - (Date.now() - (prefs.clockOffset || 0))); }; // décalage = heure voulue − heure réelle
    $('#acClockReal')?.addEventListener('click', () => setClock(0));
    $('#acFill')?.addEventListener('click', () => { for (const it of planTasks()) state.tasks[it.id] = { ...(state.tasks[it.id] || {}), done: true, skipped: false, doneAt: new Date().toISOString() }; save(); closeSheet(); openChecklist(); sfx('full'); });
    $('#acWipe').onclick = (e) => {
      const b = e.currentTarget;
      if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = t('adminWipeSure'); return; }
      try { for (const k of Object.keys(localStorage)) if (!['gym-auth', 'gym-auth-mode'].includes(k)) localStorage.removeItem(k); } catch { /* ignore */ }
      location.reload();
    };
    // Les codes actuels, déjà remplis : l'admin les voit et les change au même endroit.
    if ($('#acCodes')) request('auth', { method: 'POST', body: { action: 'codes', read: true } }).then(({ codes }) => {
      if (!$('#acTeam')) return;
      $('#acTeam').value = codes.team; $('#acBossCode').value = codes.boss; $('#acAdminCode').value = codes.admin;
    }).catch(() => {});
    $('#acCodes')?.addEventListener('click', async () => {
      const msg = $('#acCodesMsg');
      try { await request('auth', { method: 'POST', body: { action: 'codes', team: $('#acTeam').value, boss: $('#acBossCode').value, admin: $('#acAdminCode').value } }); msg.textContent = t('adminCodesSaved'); sfx('save'); } catch (err) { msg.textContent = t(err.status === 400 ? 'adminCodesBad' : 'adminCodesLater'); sfx('locked'); }
    });
  }, `<button type="button" class="btn ghost danger" id="acSignOut">${t('signOut')}</button><button type="button" class="btn primary" data-close-sheet>${t('close')}</button>`);
  $('#sheetFoot [data-close-sheet]')?.addEventListener('click', () => {
    if (pendingView && pendingView !== curView()) {
      if (pendingView.startsWith('new')) { startNewbie(pendingView === 'newBoss' ? 'boss' : 'employee'); return; } // première visite : sans horaire, tutoriel du rôle
      restoreNewbie();
      delete prefs.workAsEmp; savePrefs();
      setViewAs(pendingView); sfx('save'); paintViewAs(); closeSheet(); goFront(); paintFront();
      toast(pendingView === 'admin' ? t('viewAsBack') : t('viewAsNow', roleName(pendingView)));
      return;
    }
    closeSheet();
  });
}

// ---------- 8. Espace superviseur : les signalements, l'équipe ----------
const boss = { tab: 'problems', filter: 'open', problems: [], team: [], loaded: false, teamLoaded: false, error: '' };
const openCount = () => boss.problems.filter((p) => p.status !== 'resolved').length;
const whenShort = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const day = isoOf(d);
  const today = todayISO();
  return `${day === today ? t('today') : day === addDays(today, -1) ? t('yesterday') : dayMonth(day)} · ${clock(iso)}`;
};

function paintBossCount() {
  const n = openCount();
  const el = $('#bossCount');
  el.hidden = !n;
  el.textContent = n;
  // Daniel : le nombre de signalements à régler sur sa tuile, et l'urgent sur sa grande carte.
  const tile = $('#dashFlag');
  let badge = tile.querySelector('.dash-badge');
  if (!badge) { badge = document.createElement('span'); badge.className = 'dash-badge num'; tile.append(badge); }
  badge.hidden = !(bossWatching() && n);
  badge.textContent = n;
  if (current === 'auth' && bossWatching()) paintFront();
  if (current === 'history' && bossWatching()) renderHistory({ animate: false });
}
const urgentOpen = () => boss.problems.filter((p) => p.status !== 'resolved' && p.urgent);
// En haut des rapports de Daniel : ce qui presse. Rien d'urgent? Une ligne verte, c'est tout.
function urgentBlock() {
  if (!boss.loaded) return '';
  const list = urgentOpen();
  if (!list.length) return `<p class="boss-ok">✓ ${esc(t('noUrgent'))}</p>`;
  return `<section class="boss-urgent"><h2>${esc(t('urgentTitle', list.length))}</h2>${list.map((p, i) => problemCard(p, i)).join('')}</section>`;
}
async function refreshBossCount() {
  try { boss.problems = await listProblems(); boss.loaded = true; } catch { /* le compte reste à jour au prochain coup */ }
  paintBossCount();
  if (current === 'auth') paintFront(); // la ligne du grand bouton : « 1 problème urgent »
}

function openBoss({ keep = false } = {}) {
  if (!isBoss()) { window.history.replaceState(history.state, '', location.pathname); route(); return; }
  $('#boss .back span').dataset.t = state ? 'myShift' : 'home';
  paintStatic();
  renderBoss({ animate: !keep });
  show('boss');
  refreshBoss();
}

async function refreshBoss() {
  const tab = boss.tab;
  try {
    if (tab === 'team') { [boss.team] = await Promise.all([listTeam(), loadCoin()]); boss.teamLoaded = true; }
    else if (tab === 'coin') await loadCoin();
    else if (tab === 'trends') {
      const [{ shifts }, problems] = await Promise.all([loadRecent(120), listProblems().catch(() => boss.problems)]);
      boss.trendShifts = shifts;
      boss.problems = problems;
      boss.trendLoaded = true;
    } else { boss.problems = await listProblems(); boss.loaded = true; }
    boss.error = '';
  } catch (err) {
    boss.error = err.status === 0 ? 'errNetwork' : 'errServer';
    if (tab === 'team') boss.teamLoaded = true; else if (tab === 'trends') boss.trendLoaded = true; else if (tab === 'coin') coin.loaded = true; else boss.loaded = true;
  }
  paintBossCount();
  if (current === 'boss' && boss.tab === tab) renderBoss({ animate: false });
}

// « Ouvert depuis 3 jours » : un problème oublié se voit (propriétaire : rien de plus, aucune pression).
function openFor(at) {
  const days = Math.floor((Date.now() - new Date(at).getTime()) / 864e5);
  return days < 1 ? '' : t('openDays', days);
}
function problemCard(p, i) {
  const tone = p.status === 'resolved' ? 'ok' : p.urgent ? 'bad' : 'warn';
  const tags = [
    p.urgent && p.status !== 'resolved' ? `<span class="tag bad">${esc(t('urgentYes'))}</span>` : '',
    p.status === 'resolved' ? `<span class="tag ok">✓ ${esc(t('resolvedBy', p.resolvedBy))}</span>` : '',
    p.photos ? `<span class="tag note">${esc(t('photosN', p.photos))}</span>` : '',
  ].join('');
  return `<button type="button" class="rp-card pb-card ${tone}" data-pid="${esc(p.id)}" style="--k:${Math.min(i, 8)}">
    <span class="pb-ico">${catIcon(p.category)}</span>
    <span class="rp-main">
      <b>${esc(catName(p.category))}</b>
      <span class="hi-meta">${p.location ? `${esc(p.location)} · ` : ''}${esc(p.by)} · <span class="nowrap">${esc(whenShort(p.at))}</span>${p.status !== 'resolved' ? ` ${openFor(p.at) ? `· <span class="nowrap pb-age${Date.now() - new Date(p.at).getTime() >= 7 * 864e5 ? ' old' : ''}">${esc(openFor(p.at))}</span>` : ''}` : ''}</span>
      ${p.text ? `<span class="pb-text">${esc(p.text)}</span>` : ''}
      ${tags ? `<span class="tags">${tags}</span>` : ''}
    </span>${CHEV_R}</button>`;
}

// La semaine de l'équipe : qui travaille quel jour (l'horaire que chacun a entré).
function teamWeek() {
  // Démo : les horaires gardés sur ce téléphone font l'affaire.
  const rows = (boss.team || []).map((u) => ({ ...u, schedule: u.schedule && Object.keys(u.schedule).length ? u.schedule : prefs.schedules?.[u.email] })).filter((u) => u.schedule && Object.keys(u.schedule).length);
  if (!rows.length) return '';
  const days = WEEKDAYS[lang()];
  const ti = dowOf(todayISO());
  return `<div class="panel team-week"><h2>${esc(t('teamWeek'))}</h2><div class="tw-grid" style="--n:${rows.length}">
    <span></span>${days.map((d, i) => `<span class="tw-day${i === ti ? ' today' : ''}">${esc(cap(d).slice(0, 3))}</span>`).join('')}
    ${rows.map((u) => `<b class="tw-name">${esc(u.name.split(' ')[0])}</b>${days.map((_, i) => { const v = u.schedule[i]; return `<span class="tw-cell${v ? ' on' : ''}${i === ti ? ' today' : ''}">${v ? esc(schedShort(v)) : ''}</span>`; }).join('')}`).join('')}
  </div></div>`;
}
function renderBoss({ animate = true } = {}) {
  $('#bossEyebrow').textContent = [CONFIG.gymName, session.user?.name].filter(Boolean).join(' · ');
  const n = openCount();
  let panel = '';
  if (boss.tab === 'trends') panel = boss.trendLoaded ? trendsPanel() : '<div class="hi-skel" aria-hidden="true"><i></i><i></i><i></i></div>';
  else if (boss.tab === 'team') {
    panel = !boss.teamLoaded ? '<div class="hi-skel" aria-hidden="true"><i></i><i></i></div>' : teamPanel();
  } else if (boss.tab === 'coin') {
    panel = coinPanel();
  } else {
    const list = boss.filter === 'open' ? boss.problems.filter((p) => p.status !== 'resolved') : boss.problems;
    // À commander : ce que les signalements « Matériel manquant » encore ouverts demandent.
    const need = new Map();
    for (const p of boss.problems.filter((x) => x.category === 'materiel' && x.status !== 'resolved')) {
      for (const it of (p.text || t('materielNoText')).split(',').map((x) => x.trim()).filter(Boolean)) need.set(it, (need.get(it) || 0) + 1);
    }
    const supplies = need.size ? `<div class="panel supplies"><h2>${esc(t('toOrder'))}</h2><div class="flag-chips">${[...need].sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="chip"><b>${esc(k)}</b>${n > 1 ? ` ×${n}` : ''}</span>`).join('')}</div><button type="button" class="btn ghost small" data-bought>✓ ${esc(t('bought'))}</button></div>` : '';
    panel = !boss.loaded ? '<div class="hi-skel" aria-hidden="true"><i></i><i></i><i></i></div>'
      : `${supplies}<div class="segmented tiny pb-filter" role="tablist">
          <button type="button" role="tab" data-pfilter="open" aria-selected="${boss.filter === 'open'}">${esc(t('toFix'))}${n ? ` · ${n}` : ''}</button>
          <button type="button" role="tab" data-pfilter="all" aria-selected="${boss.filter === 'all'}">${esc(t('allProblems'))}</button>
        </div>
        <div class="pb-list${animate ? ' cascade' : ''}">${list.length ? list.map(problemCard).join('')
          : `<div class="folder-empty alive"><span aria-hidden="true">${illustration('dossier')}</span><p>${esc(t(boss.filter === 'open' ? 'nothingToFix' : 'noProblems'))}</p></div>`}</div>`;
  }
  $('#bossBody').innerHTML = `
    <div class="segmented boss-tabs" role="tablist">
      <button type="button" role="tab" data-btab="problems" aria-selected="${boss.tab === 'problems'}">${esc(t('tabProblems'))}</button>
      <button type="button" role="tab" data-btab="coin" aria-selected="${boss.tab === 'coin'}">${esc(t('tabCoin'))}${coin.ideas.some((x) => x.kind === 'idea' && x.status === 'open') ? '<i class="tab-dot" aria-hidden="true"></i>' : ''}</button>
      <button type="button" role="tab" data-btab="trends" aria-selected="${boss.tab === 'trends'}">${esc(t('tabTrends'))}</button>
      <button type="button" role="tab" data-btab="team" aria-selected="${boss.tab === 'team'}">${esc(t('tabTeam'))}</button>
    </div>
    ${boss.error ? `<div class="notice bad">${esc(t(boss.error))}</div>` : ''}
    ${panel}
    <div class="boss-more">
    <button type="button" class="rp-card boss-hist" data-go="history">
      <span class="pb-ico"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3 4v4.5h4.5M12 7.5V12l3 2"/></svg></span>
      <span class="rp-main"><b>${esc(t('shiftsHistory'))}</b><span class="hi-meta">${esc(t('shiftsHistorySub'))}</span></span>${CHEV_R}
    </button>
    <button type="button" class="rp-card boss-hist" data-go="poster">
      <span class="pb-ico"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z"/></svg></span>
      <span class="rp-main"><b>${esc(t('posterCard'))}</b><span class="hi-meta">${esc(t('posterCardSub'))}</span></span>${CHEV_R}
    </button>
    ${mailOn() ? `<div class="panel alerts-row">${switchRow('bAlerts', t('alertsMe'), Boolean(session.user?.alerts))}<p class="section-note">${esc(t('alertsMeSub', alertNames()))}</p></div>` : ''}
    </div>`;
}

$('#bossBody').addEventListener('click', async (ev) => {
  // Liste d'achats : tout est acheté → les signalements « Matériel manquant » ouverts sont réglés.
  const bought = ev.target.closest('[data-bought]');
  if (bought) {
    bought.disabled = true;
    try {
      for (const p of boss.problems.filter((x) => x.category === 'materiel' && x.status !== 'resolved')) {
        const next = await setProblemStatus(p.id, 'resolved');
        boss.problems = boss.problems.map((x) => (x.id === next.id ? next : x));
      }
      sfx('save'); toast(t('boughtDone'), 'muted'); paintBossCount(); renderBoss({ animate: false });
    } catch { bought.disabled = false; toast(t('customLater'), 'muted'); }
    return;
  }
  const sw = ev.target.closest('#bAlerts');
  if (sw) {
    const on = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-checked', String(on));
    try {
      await setAlerts(on);
      await refreshAlerts();
      toast(t(on ? 'alertsOn' : 'alertsOff'));
    } catch (err) {
      sw.setAttribute('aria-checked', String(!on));
      toast(t(err.status === 0 ? 'errNetwork' : 'errServer'), 'bad');
    }
    renderBoss({ animate: false });
    return;
  }
  const el = ev.target.closest('[data-btab], [data-pfilter], [data-pid], [data-reset], [data-remove]');
  if (!el) return;
  const ds = el.dataset;
  if (ds.btab) {
    if (ds.btab === boss.tab) return;
    sfx('tab');
    boss.tab = ds.btab;
    renderBoss();
    refreshBoss();
  } else if (ds.pfilter) {
    boss.filter = ds.pfilter;
    renderBoss();
  } else if (ds.pid) {
    location.hash = `probleme=${ds.pid}`;
  } else if (ds.reset !== undefined) {
    const email = el.closest('[data-email]').dataset.email;
    const u = boss.team.find((x) => x.email === email);
    openSheet(`<div class="sheet-head"><h2>${esc(t('newPasswordFor', u?.name || email))}</h2><p class="lede">${esc(t('newPasswordLede'))}</p></div>
      <label class="field"><span>${t('password')}</span><input id="npw" type="text" autocomplete="off" minlength="6"></label>`, (root) => {
      const input = root.querySelector('#npw');
      const ok = root.querySelector('#npwSave');
      input.addEventListener('input', () => { ok.disabled = input.value.length < 6; });
      root.querySelector('[data-close]').onclick = closeSheet;
      ok.onclick = async () => {
        ok.disabled = true;
        try { await teamAction('reset', email, { password: input.value }); closeSheet(); toast(t('passwordSet', u?.name || email)); } catch (err) { ok.disabled = false; toast(t(err.status === 0 ? 'errNetwork' : 'errServer'), 'bad'); }
      };
    }, `<div class="sheet-actions"><button class="btn ghost" data-close>${t('cancel')}</button><button class="btn primary" id="npwSave" disabled>${t('save')}</button></div>`);
  } else if (ds.remove !== undefined) {
    if (!el.dataset.armed) {
      el.dataset.armed = '1';
      el.textContent = t('removeSure');
      setTimeout(() => { if (el.isConnected) { delete el.dataset.armed; el.textContent = t('removeUser'); } }, 3000);
      return;
    }
    const email = el.closest('[data-email]').dataset.email;
    try {
      await teamAction('remove', email);
      boss.team = boss.team.filter((x) => x.email !== email);
      renderBoss({ animate: false });
      toast(t('removed'));
    } catch (err) { toast(t(err.status === 0 ? 'errNetwork' : 'errServer'), 'bad'); }
  }
});

// ---------- 9. Un signalement (le lien du courriel arrive ici) ----------
let lastProblem = null;
async function openProblem(id) {
  lastProblem = null;
  paintStatic();
  if (!isBoss()) {
    $('#problemBody').innerHTML = `<div class="notice bad"><b>${esc(t('bossOnly'))}</b></div>`;
    show('problem');
    return;
  }
  const cached = boss.problems.find((p) => p.id === id);
  if (cached) renderProblem(cached); else $('#problemBody').innerHTML = '<div class="hi-skel" aria-hidden="true"><i></i><i></i></div>';
  show('problem');
  try {
    const p = await getProblem(id);
    if (current === 'problem' && (!cached || JSON.stringify(p) !== JSON.stringify(cached))) renderProblem(p);
  } catch (err) {
    if (!cached) $('#problemBody').innerHTML = `<div class="notice bad"><b>${esc(t(err.status === 404 ? 'problemMissing' : err.status === 0 ? 'errNetwork' : 'errServer'))}</b></div>`;
  }
}

function renderProblem(p) {
  lastProblem = p;
  const done = p.status === 'resolved';
  const tone = done ? 'ok' : p.urgent ? 'bad' : 'warn';
  const day = p.at ? isoOf(new Date(p.at)) : '';
  const facts = [
    [t('reportedBy'), p.by],
    [t('whenLabel'), day ? `${longDay(day)} · ${clock(p.at)}` : ''],
    [t('whereLabel'), p.location],
    [t('shiftLabel'), p.shift ? SHIFTS[p.shift][lang()].name : ''],
  ].filter(([, v]) => v);
  $('#problemBody').innerHTML = `
    <div class="pb-head ${tone}">
      <span class="pb-big">${catIcon(p.category)}</span>
      <div>
        <p class="eyebrow">${esc(t(p.urgent ? 'urgentYes' : 'problem'))}${done ? ` · ${esc(t('resolved'))}` : ''}</p>
        <h1>${esc(catName(p.category))}</h1>
      </div>
    </div>
    <div class="panel pb-facts">${facts.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
    ${p.text ? `<div class="panel rv-notes pb-quote">« ${esc(p.text)} »</div>` : ''}
    ${p.photos ? `<div class="pb-photos">${Array.from({ length: p.photos }, (_, i) => `<button type="button" class="pb-photo loading" data-ph="${i}" aria-label="${esc(t('photos'))} ${i + 1}"></button>`).join('')}</div>` : ''}
    ${p.photosExpired ? `<p class="section-note">${esc(t('photosExpired', p.photosExpired))}</p>` : ''}
    ${done ? `<div class="notice ok"><b>✓ ${esc(t('resolvedOn', p.resolvedBy, whenShort(p.resolvedAt)))}</b></div>
      <button class="btn ghost big" id="pbToggle">${esc(t('reopen'))}</button>`
      : `<button class="btn primary big" id="pbToggle">✓ ${esc(t('markResolved'))}</button>`}`;
  $('#pbToggle').onclick = async (ev) => {
    ev.currentTarget.disabled = true;
    try {
      const next = await setProblemStatus(p.id, done ? 'open' : 'resolved');
      boss.problems = boss.problems.map((x) => (x.id === next.id ? next : x));
      paintBossCount();
      renderProblem(next);
      toast(t(done ? 'reopened' : 'markedResolved'), 'ok', async () => {
        try { const back = await setProblemStatus(p.id, done ? 'resolved' : 'open'); boss.problems = boss.problems.map((x) => (x.id === back.id ? back : x)); paintBossCount(); if (current === 'problem') renderProblem(back); toast(t('undone'), 'muted'); } catch { toast(t('customLater'), 'muted'); }
      });
      if (!done) celebrate();
    } catch (err) {
      ev.currentTarget.disabled = false;
      toast(t(err.status === 0 ? 'errNetwork' : 'errServer'), 'bad');
    }
  };
  for (const b of document.querySelectorAll('#problemBody [data-ph]')) {
    photoSrc(p, Number(b.dataset.ph)).then((src) => {
      if (!src || !b.isConnected) return;
      b.innerHTML = `<img src="${src}" alt="">`;
      b.classList.remove('loading');
      b.onclick = () => openSheet(`<img class="pb-full" src="${src}" alt="">`);
    }).catch(() => { b.classList.remove('loading'); b.classList.add('broken'); });
  }
}

// ---------- Tendances (superviseur) : ce qui glisse, sans rien envoyer ----------
// 30 derniers jours, calculé à partir de l'historique : quarts complets, tâches
// le plus souvent pas faites (et pourquoi), problèmes par catégorie. Pas de
// classement des employés : on regarde le travail, pas les personnes.
const trendPlans = new Map();
function trendPlan(s) {
  const k = `${s.date}|${s.shift}|${s.start}|${s.end}|${lang()}`;
  if (!trendPlans.has(k)) trendPlans.set(k, planOf({ shift: s.shift, date: s.date, start: s.start || SHIFTS[s.shift].start, end: s.end || SHIFTS[s.shift].end, special: s.special, lang: lang() }));
  return trendPlans.get(k);
}
function trendsPanel() {
  const L = lang();
  const since = addDays(todayISO(), -29);
  const shifts = (boss.trendShifts || []).filter((s) => s.date >= since);
  if (!shifts.length) return `<div class="folder-empty alive"><span aria-hidden="true">${illustration('dossier')}</span><p>${esc(t('trendEmpty'))}</p></div>`;
  const ms = shifts.map(metrics);
  const complete = ms.filter((m) => m.total && m.done === m.total).length;
  const avg = Math.round(ms.reduce((a, m) => a + m.pct, 0) / ms.length);
  // Tâches qui glissent : par tâche du plan (le titre sans la zone du jour).
  const tasks = new Map();
  for (const s of shifts) {
    const p = trendPlan(s);
    const st = new Map(s.items.map((i) => [i.id, i]));
    for (const it of p.items.filter((x) => x.kind === 'task')) {
      const label = it.title.split(' — ')[0];
      const row = tasks.get(label) || { label, planned: 0, missed: 0, reasons: {} };
      row.planned += 1;
      const x = st.get(it.id);
      if (!x || x.status !== 'done') {
        row.missed += 1;
        const why = x?.status === 'notdone' ? (SKIP_REASONS[x.reason]?.[L] || t('notDone')) : t('notChecked');
        row.reasons[why] = (row.reasons[why] || 0) + 1;
      }
      tasks.set(label, row);
    }
  }
  const slipping = [...tasks.values()].filter((r) => r.missed).sort((a, b) => b.missed / b.planned - a.missed / a.planned || b.missed - a.missed).slice(0, 6);
  const problems = (boss.problems || []).filter((x) => x.at && isoOf(new Date(x.at)) >= since);
  const byCat = Object.entries(problems.reduce((acc, x) => ({ ...acc, [x.category]: (acc[x.category] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  const maxCat = Math.max(1, ...byCat.map(([, n]) => n));
  const meter = (pct) => `<span class="tr-bar" aria-hidden="true"><i style="--w:${Math.max(4, Math.round(pct))}%"></i></span>`;
  return `
    <p class="block-label hi-span">${esc(t('last30'))}</p>
    <div class="ap-stats">
      <div><b class="num" data-count>${shifts.length}</b><span>${esc(t('statShifts', shifts.length))}</span></div>
      <div class="${complete === shifts.length ? 'ok' : ''}"><b class="num">${complete}/${shifts.length}</b><span>${esc(t('statComplete'))}</span></div>
      <div><b class="num" data-count>${avg}%</b><span>${esc(t('statAvgDone'))}</span></div>
    </div>
    <div class="panel trend">
      <h2>${esc(t('slipTitle'))}</h2>
      <p class="section-note">${esc(t('slipNote'))}</p>
      ${slipping.length ? slipping.map((r) => {
        const top = Object.entries(r.reasons).sort((a, b) => b[1] - a[1])[0];
        return `<div class="tr-row">
          <div class="tr-top"><b>${esc(r.label)}</b><span class="num">${esc(t('missedOf', r.missed, r.planned))}</span></div>
          ${meter((100 * r.missed) / r.planned)}
          <small>${esc(t('mostlyBecause', top[0], top[1]))}</small>
        </div>`;
      }).join('') : `<p class="tr-good">✓ ${esc(t('nothingSlips'))}</p>`}
    </div>
    ${(() => {
      // Revient souvent : même catégorie au même endroit, au moins deux fois en 30 jours.
      const rep = new Map();
      for (const x of problems) { const k = `${x.category}|${(x.location || '').trim().toLowerCase()}`; const r = rep.get(k) || { cat: x.category, where: x.location || '', n: 0 }; r.n += 1; rep.set(k, r); }
      const often = [...rep.values()].filter((r) => r.n >= 2).sort((a, b) => b.n - a.n).slice(0, 5);
      return often.length ? `<div class="panel trend"><h2>${esc(t('oftenTitle'))}</h2>${often.map((r) => `<div class="tr-row"><div class="tr-top"><b>${esc(catName(r.cat))}${r.where ? ` · ${esc(r.where)}` : ''}</b><span class="num">${esc(t('nTimes', r.n))}</span></div></div>`).join('')}</div>` : '';
    })()}
    <div class="panel trend">
      <h2>${esc(t('problemsByCat'))}</h2>
      ${byCat.length ? byCat.map(([k, n]) => `<div class="tr-row">
          <div class="tr-top"><span class="tr-cat">${catIcon(k)}<b>${esc(catName(k))}</b></span><span class="num">${n}</span></div>
          ${meter((100 * n) / maxCat)}
        </div>`).join('') : `<p class="tr-good">✓ ${esc(t('noProblems30'))}</p>`}
    </div>`;
}

// ---------- Affiche : le chemin vers le site, à coller dans le local d'entretien ----------
async function openPoster() {
  paintStatic();
  const url = `${location.origin}${location.pathname}`;
  $('#posterUrl').textContent = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  show('poster');
  try {
    const { default: qrcode } = await import('../vendor/qrcode.js');
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    $('#posterQr').innerHTML = `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" role="img" aria-label="QR code : ${esc(url)}" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="#111"/></svg>`;
  } catch {
    $('#posterQr').innerHTML = '';
  }
}
$('#posterPrint').addEventListener('click', () => window.print());

// ---------- « Ajoute-le à ton écran d'accueil » (une seule fois) ----------
// Sans ça, l'employé cherche le lien à chaque quart. iPhone : Partager → Écran
// d'accueil. Android : le navigateur peut installer d'un toucher.
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; paintInstallTip(); });
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function paintInstallTip() {
  const box = $('#installTip');
  const visible = Boolean(session.user || session.mode === 'none') && !standalone() && !prefs.installSeen && current === 'setup';
  box.hidden = !visible;
  if (!visible) return;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  box.innerHTML = `<div class="it-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="6" y="2.5" width="12" height="19" rx="3"/><path d="M10.5 18.5h3"/><path d="M12 7v6M9.5 10.5L12 13l2.5-2.5"/></svg></div>
    <div class="it-text"><b>${esc(t('installTitle'))}</b><span>${esc(t(ios ? 'installIos' : installEvent ? 'installAndroid' : 'installOther'))}</span></div>
    <div class="it-acts">${installEvent ? `<button type="button" class="btn primary small" data-install>${esc(t('installBtn'))}</button>` : ''}<button type="button" class="link" data-install-ok>${esc(t('installOk'))}</button></div>`;
}
$('#installTip').addEventListener('click', async (ev) => {
  if (ev.target.closest('[data-install]') && installEvent) {
    installEvent.prompt();
    await installEvent.userChoice.catch(() => null);
    installEvent = null;
  } else if (!ev.target.closest('[data-install-ok]')) return;
  prefs.installSeen = true;
  savePrefs();
  paintInstallTip();
});

// ---------- Confort : texte plus grand ----------
function setLarge(on, sw) {
  prefs.large = on;
  prefs.textSize = on ? (prefs.textSize === 'xl' ? 'xl' : 'large') : 'normal';
  savePrefs();
  document.documentElement.classList.toggle('large', on);
  sw?.setAttribute('aria-checked', String(on));
  for (const b of document.querySelectorAll('[data-large]')) b.setAttribute('aria-pressed', String(on));
  applyTextSize();
  if (current === 'apercu') renderApercu({ animate: false }); // la 3D se remet à la bonne taille
}
// La taille du texte suit l'iPhone (Réglages › Affichage › Taille du texte) : plus grand là-bas,
// plus grand ici, sans rien chercher. « Texte plus grand » dans nos Réglages ajoute 15 % par-dessus.
function iosTextRatio() {
  try {
    if (!CSS.supports('font', '-apple-system-body')) return 1;
    const p = document.createElement('p');
    p.style.cssText = 'font:-apple-system-body;position:absolute;visibility:hidden;margin:0';
    document.body.append(p);
    const px = parseFloat(getComputedStyle(p).fontSize);
    p.remove();
    return px ? Math.min(1.45, Math.max(1, px / 17)) : 1; // 17 px = taille normale de l'iPhone
  } catch { return 1; }
}
function applyTextSize() {
  // Trois tailles (Préférences) : normale, grande (+15 %), très grande (+30 %).
  const k = prefs.textSize || (prefs.large ? 'large' : 'normal');
  const z = Math.round(iosTextRatio() * ({ large: 1.15, xl: 1.3 }[k] || 1) * 100) / 100;
  document.documentElement.style.zoom = z === 1 ? '' : String(z);
  document.documentElement.style.setProperty('--zoom', String(z)); // la page bleue (plein écran) se remet à la taille de l'écran
  document.documentElement.dataset.text = k;
}
document.documentElement.classList.toggle('large', Boolean(prefs.large));
applyTextSize();
document.addEventListener('visibilitychange', () => { if (!document.hidden) applyTextSize(); }); // changé dans les Réglages de l'iPhone
for (const b of document.querySelectorAll('[data-large]')) b.addEventListener('click', () => setLarge(!prefs.large));
// Propriétaire : le bouton du haut (à côté du thème et de la langue) coupe ou remet les sons, partout.
// « Texte plus grand » vit dans le Menu.
document.addEventListener('click', (ev) => {
  if (!ev.target.closest('[data-sound]')) return;
  prefs.sound = prefs.sound === false;
  savePrefs();
  paintStatic();
  if (prefs.sound !== false) sfx('save');
  toast(t(prefs.sound !== false ? 'soundOn' : 'soundOff'), 'muted');
});

// Le protocole : un onglet de l'Aperçu, ouvert sur aujourd'hui.
function goProtocol() {
  ap.tab = 'protocol';
  ap.day = todayISO();
  ap.week = mondayOf(ap.day);
  ap.keepNext = true;
  if (location.hash === '#apercu') openApercu({ keep: true }); else location.hash = 'apercu';
}

// ======================================================================
// L'accueil en deux temps (propriétaire, 22 oct.) :
//  1. la page d'entrée n'a qu'un grand bouton (photo, « Bon retour », le nom);
//  2. il ouvre le tableau de bord : tout ce qu'on peut faire, du plus utile au moins utile.
// Mots simples, gros boutons, une chose par carte.
// ======================================================================
Object.assign(NAV_HASH, { hub: '#accueil', mine: '#mes-quarts', plan: '#horaire', glance: '#quart', method: '#methode', teamweek: '#equipe', todaygym: '#aujourdhui', clean: '#propre' });
Object.assign(RANK, { hub: 0.5, mine: 5, plan: 5, glance: 5.5, method: 5, teamweek: 5, todaygym: 5 });
REVIEW_BACK.mine = ['mine', 'tMine'];

const HUB_ICO = {
  mine: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4M12 8v4l3 2"/></svg>',
  box: '<svg viewBox="0 0 24 24"><path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8"/></svg>',
  plan: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4M8 14h3M8 17h6"/></svg>',
  flag: '<svg viewBox="0 0 24 24"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
  method: '<svg viewBox="0 0 24 24"><path d="M4 5a2 2 0 0 1 2-2h5v17H6a2 2 0 0 0-2 2zM20 5a2 2 0 0 0-2-2h-5v17h5a2 2 0 0 1 2 2z"/></svg>',
  reports: '<svg viewBox="0 0 24 24"><path d="M5 20V10M12 20V4M19 20v-7"/></svg>',
  team: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="9" r="2.6"/><path d="M15.5 14.2A4.6 4.6 0 0 1 21 18.5"/></svg>',
  access: '<svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14.5v2.5"/></svg>',
  zone: '<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>',
  mirror: '<svg viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="18" rx="6"/><path d="M10 8l-1.5 1.5M14 9l-4 4"/></svg>',
  week: '<svg viewBox="0 0 24 24"><path d="M9 11l2 2 4-4"/><rect x="3" y="4" width="18" height="17" rx="3"/><path d="M8 2v4M16 2v4"/></svg>',
  meal: '<svg viewBox="0 0 24 24"><path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 1.5-3 4-3 7h3v11"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3"/></svg>',
  compost: '<svg viewBox="0 0 24 24"><path d="M5 7h14l-1.5 13h-11z"/><path d="M3 7h18M10 4h4M12 11c-2 1-2.5 3-1 5 1.5-1 3-3 1-5z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/></svg>',
  // Les tâches spéciales (propriétaire : « toujours la même icône, une icône “divers” », pas une étoile)
  misc: '<svg viewBox="0 0 24 24"><circle cx="7.5" cy="7.5" r="3.5"/><rect x="13" y="4" width="7" height="7" rx="1.8"/><path d="M7.5 13.5l4 6.5h-8z"/><path d="M16.5 13.5v7M13 17h7"/></svg>',
  go: '<svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  send: '<svg viewBox="0 0 24 24"><path d="M4 12l16-8-6 16-2.5-6.5z"/></svg>',
};
const hubIco = (k) => `<span class="hb-ico" aria-hidden="true">${HUB_ICO[k]}</span>`;
const hm = (iso) => nb(f(toMin(iso)));

// Le quart dont on parle : celui qui est ouvert, sinon le prochain à l'horaire.
function myShiftTarget() {
  if (state?.date && state?.start) {
    // Ouvert mais pas encore commencé (ex. demain) : c'est un quart « à venir », pas « commencé ».
    const left = Math.ceil((startAt(state) - Date.now()) / 6e4);
    const begun = left <= 0 || Object.values(state.tasks || {}).some((x) => x.done);
    return { live: begun, mine: true, ready: begun || left <= EARLY_MIN, date: state.date, start: state.start, end: state.end, special: state.special || '', custom: state.custom || [] };
  }
  const nx = nextShift();
  return nx ? { live: false, mine: true, ...nx } : null;
}
// Le quart d'un employé de l'équipe ce jour-là (pour le superviseur), d'après son horaire.
function teamTarget(u, date) {
  const ov = teamPlan.overrides?.[u.email]?.[date];
  if (ov?.off) return null;
  const v = u.schedule?.[dowOf(date)] ?? u.schedule?.[String(dowOf(date))];
  const p = ov ? { start: ov.start, end: ov.end } : presetOf(v);
  if (!p?.start) return null;
  const sp = SPECIALS.find((x) => x.names?.includes(firstName(u.name)) && x.weekday === dowOf(date));
  return { date, start: p.start, end: p.end, special: sp?.id || '', name: (u.name || '').split(' ')[0], email: u.email, avatar: u.avatar || '', lead: isLeadUser(u), changed: Boolean(ov), swap: Boolean(ov?.swap), by: ov?.by || '' };
}
// Tout le monde voit l'horaire de l'équipe (propriétaire, 23 oct.). Le superviseur a la liste complète;
// l'employé reçoit seulement les noms, photos, rôles et heures (le serveur cache les courriels).
async function loadTeamView(from, to) {
  if (isBoss()) {
    try { boss.team = await listTeam(); } catch { /* garde la liste d'avant */ }
    boss.teamLoaded = true;
    await refreshTeamPlan(from, to);
    return;
  }
  try {
    const people = await listRoster(from, to);
    const key = (p) => (p.me ? myEmail() : `id:${p.id}`);
    boss.team = people.map((p) => ({ email: key(p), name: p.name, role: p.role, avatar: p.avatar, schedule: p.schedule || {} }));
    teamPlan = { overrides: Object.fromEntries(people.map((p) => [key(p), p.overrides || {}])), tasks: [], from, to };
  } catch { /* hors ligne : on garde ce qu'on avait */ }
  boss.teamLoaded = true;
}
// Avec qui je travaille : les heures qui se croisent avec les miennes ce jour-là.
function crewWith(tg) {
  if (!tg || !boss.teamLoaded) return [];
  const on = peopleOn(tg.date);
  const s0 = toMin(tg.start), e0 = toMin(tg.end) + (toMin(tg.end) <= s0 ? 1440 : 0);
  const over = (x) => { const s = toMin(x.start), e = toMin(x.end) + (toMin(x.end) <= s ? 1440 : 0); return s < e0 && s0 < e; };
  return [...on.lead, ...on.emp].filter((x) => x.email !== myEmail() && over(x));
}
async function refreshTeamPlan(from, to) {
  try { const r = await request(`plan?team=1&from=${from}&to=${to}`); teamPlan = { overrides: r.overrides || {}, tasks: r.tasks || [], from, to }; return true; } catch { return false; }
}
// Ce qu'il faut savoir d'un quart, en quelques lignes : la zone, les miroirs ou tuiles,
// la tâche de la semaine, les pauses, le compost. Tout vient du plan (js/planner.js).
function shiftFacts(tg) {
  const shift = detectShift(tg.start, tg.end);
  const p = planOf({ shift, date: tg.date, start: tg.start, end: tg.end, special: tg.special, custom: tg.custom || [], lang: lang(), who: tg.email || (tg.mine ? myEmail() : '') });
  const items = p.items;
  const tasks = items.filter((i) => i.kind === 'task');
  const work = tasks.reduce((a, i) => a + (i.minutes || 0), 0);
  const find = (re) => items.find((i) => re.test(i.id || ''));
  const facts = [];
  if (tg.special) facts.push({ k: 'star', label: t('glSpecial'), value: tasks.map((x) => x.title).join(' + ') });
  const asg = tasks.filter((x) => x.assigned);
  if (asg.length) facts.unshift({ k: 'misc', label: t('glAssigned'), value: asg.map((x) => `${x.title}${x.start ? ` · ${nb(f(x.start))}` : ''}`).join('\n'), sub: t('assignedBy', [...new Set(asg.map((x) => x.by))].join(lang() === 'en' ? ' and ' : ' et ')) });
  const deep = find(/-profondeur$/);
  if (deep) {
    const z = dayInfo(tg.date).zones[shift];
    facts.push({ k: 'zone', label: t(tg.mine ? 'glDeep' : 'glDeepOther'), value: t('zoneShort', z), sub: ZONES[z]?.[lang()]?.name || '', z });
  }
  const surf = find(/-surfaces$/);
  if (surf) { const info = dayInfo(tg.date); facts.push({ k: 'mirror', label: t('glSurf'), value: info.surfaces === 'miroirs' ? t('mirrorsShort', info.zones.third) : info.surfaces === 'tuiles' ? t('tilesShort') : surf.title }); }
  const hebdo = find(/-hebdo$/);
  if (hebdo) facts.push({ k: 'week', label: t('glWeekly'), value: (hebdo.summary || hebdo.title).replace(/\.\s*$/, '') });
  const meal = items.find((i) => i.kind === 'meal');
  if (meal) facts.push({ k: 'meal', label: meal.title || t('glMeal'), value: nb(f(meal.start)) });
  const pause = items.find((i) => i.kind === 'pause');
  if (pause) facts.push({ k: 'pause', label: t('glPause'), value: nb(f(pause.start)) });
  const trash = find(/^q2-poubelles$/);
  if (trash && /compost/i.test(trash.summary || '')) facts.push({ k: 'compost', label: t('glCompost'), value: t('glCompostText'), sub: /chemin|curb/i.test(trash.summary || '') ? (trash.summary.split('.')[0] || '') : '' });
  return { p, items, tasks, work, facts, shift };
}
// La barre du quart : un morceau par bloc, de la couleur de son disque; repas et pauses en pâle.
function shiftBar(items) {
  const blocks = items.filter((i) => ['task', 'meal', 'pause'].includes(i.kind) && i.minutes > 0);
  return `<span class="hg-bar" aria-hidden="true">${blocks.map((i, k) => `<i class="${i.kind === 'task' ? '' : 'rest'}" style="flex:${i.minutes};--pc:var(--plate-${plateOf(i)});--k:${k}"></i>`).join('')}</span>`;
}
const hours = (min) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}` : `${min} min`);
const whenText = (tg) => t('glWhen', cap(dayWord(tg.date)), hm(tg.start), hm(tg.end));

// ---------- Page d'entrée : un seul bouton ----------
const adminHome = () => isRealAdmin() && curView() === 'admin' && !prefs.simShift && !prefs.simNew;
function frontStatus() {
  if (adminHome()) return { line: t('frontAdmin') };
  if (bossWatching()) {
    const u = urgentOpen().length;
    return { line: u ? t('frontBossUrgent', u) : t('frontBossOk'), alert: u > 0 };
  }
  if (state && plan && shiftOver()) return { line: t('hbUnsent'), alert: true };
  if (state && plan) { const ts = planTasks(); return { line: t('frontLive', ts.filter((x) => state.tasks[x.id]?.done).length, ts.length) }; }
  const nx = nextShift();
  if (nx?.ready) return { line: t('wbReady') };
  if (nx) return { line: t('frontNext', dayWord(nx.date).toLowerCase(), hm(nx.start)) };
  return { line: t('frontNone') };
}

// ---------- Le tableau de bord ----------
const hub = { anim: true };
function openHub({ keep = false } = {}) {
  if (!session.user) { goFront(); return; }
  refreshExtras();
  paintStatic();
  renderHub({ animate: !keep });
  show('hub');
  refreshHub();
  // Mode formation : à l'arrivée, le profil (le nouveau) puis le tutoriel du rôle partent tout seuls, une fois.
  if (FICTIVE && !prefs.welcomed?.[session.user.email] && !openHub.trainQueued) {
    openHub.trainQueued = true;
    setTimeout(() => { if ($('#tour') || !$('#sheet').hidden || current !== 'hub') { openHub.trainQueued = false; return; } if (prefs.onboard) openOnboarding({ after: startTour }); else startTour(); }, 900);
  }
}
async function refreshHub() {
  if (adminHome()) {
    try { adminFb.list = (await request('feedback')).feedback || []; adminFb.loaded = true; } catch { adminFb.loaded = true; }
    if (current === 'hub' && adminHome() && !adminFb.typing) renderHub({ animate: false });
    return;
  }
  if (bossWatching()) {
    const [pr, tm] = await Promise.allSettled([listProblems(), listTeam()]);
    if (pr.status === 'fulfilled') { boss.problems = pr.value; boss.loaded = true; boss.error = ''; } else if (!boss.loaded) boss.error = pr.reason?.status === 0 ? 'errNetwork' : 'errServer';
    if (tm.status === 'fulfilled') { boss.team = tm.value; boss.teamLoaded = true; }
    await refreshTeamPlan(addDays(mondayOf(todayISO()), -7 * WK_BACK), addDays(mondayOf(todayISO()), 13)); // la carte semaine remonte 4 semaines
    ensureWeek(mondayOf(todayISO()), true);
    paintBossCount();
  } else {
    if (!hist.loaded) {
      const r = await loadRecent(500).catch(() => null);
      if (r) { hist.recent = r.shifts; hist.loaded = true; hist.live = r.live; }
    }
    if (session.user && accounts()) await loadTeamView(addDays(mondayOf(todayISO()), -7 * WK_BACK), addDays(mondayOf(todayISO()), 13)); // « Avec toi », la semaine
    ensureWeek(mondayOf(todayISO()), true);
  }
  if (current === 'hub') renderHub({ animate: false });
}
function renderHub({ animate = true } = {}) {
  const first = (shiftName() || session.user?.name || '').split(' ')[0];
  $('#hubDate').textContent = cap(new Date().toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }));
  $('#hubTitle').textContent = t('hubHello', first);
  $('#hubAsk').textContent = t(adminHome() ? 'hubAskAdmin' : bossWatching() ? 'hubAskBoss' : 'hubAsk');
  $('#hubAccount').innerHTML = avatarHTML(session.user, esc((first[0] || '?').toUpperCase()));
  $('#hubAccount').setAttribute('aria-label', t('account'));
  $('#hubDoor').setAttribute('aria-label', t('frontDoor'));
  const body = $('#hubBody');
  body.className = `hub-body${adminHome() ? ' is-admin' : bossWatching() ? ' is-boss' : ''}${animate && !reducedMotion() ? ' cascade' : ''}`;
  // Le tableau de bord se redessine toutes les 30 s : le clavier et le lecteur d'écran gardent leur place.
  const had = body.contains(document.activeElement) ? document.activeElement : null;
  const keyOf = (el) => (el.id ? `#${CSS.escape(el.id)}` : el.dataset.hub ? `${el.classList.contains('tn-row') ? '.tn-row' : ''}[data-hub="${el.dataset.hub}"]` : '');
  const focusKey = had && keyOf(had), focusIdx = had ? [...body.querySelectorAll(focusKey || '_')].indexOf(had) : -1;
  body.innerHTML = adminHome() ? hubAdmin() : bossWatching() ? hubBoss() : hubEmployee();
  if (focusKey) body.querySelectorAll(focusKey)[Math.max(0, focusIdx)]?.focus({ preventScroll: true });
  paintAdminTools();
  // La grande carte : des reflets d'eau (shader) et l'anneau qui se remplit avec un ressort.
  const main = $('#hbMain');
  if (main && !main.classList.contains('is-empty')) mountCaustics(main);
  const ring = body.querySelector('.hb-ring');
  if (ring) {
    const to = Number(ring.style.getPropertyValue('--p')) || 0, from = renderHub.ringP ?? 0;
    ring.style.setProperty('--p', from);
    spring('hbRing', from, to, (v) => ring.style.setProperty('--p', v.toFixed(2)), { stiffness: 90, damping: 15 });
    renderHub.ringP = to;
  }
  if (animate) countUp(body);
}
// ---------- « Ta semaine en un coup d'œil » (propriétaire, 23 oct.) ----------
// Sur le tableau de bord : les 7 jours de la semaine, comme un petit calendrier. Les jours passés
// montrent ce qui a été fait (le gym au complet, pas une note par personne : on aide, on ne
// surveille pas); les jours à venir, qui travaille. On change de semaine avec les flèches.
// Toucher un jour ouvre sa journée : qui a travaillé, ce qui a été fait, les mots laissés.
const wk = { mon: '', days: {}, loading: {} };
const WK_BACK = 4; // jusqu'à 4 semaines en arrière (propriétaire, Q55)
// force : la semaine en cours se recharge à chaque visite (un quart vient peut-être d'être envoyé).
async function ensureWeek(mon, force = false) {
  if (!mon || mon > todayISO() || (wk.days[mon] && !force) || wk.loading[mon]) return;
  wk.loading[mon] = true;
  try {
    const r = await loadWeek(weekDates(mon).filter((d) => d <= todayISO()));
    wk.days[mon] = Object.fromEntries(Object.entries(r.days || {}).map(([d, list]) => [d, (list || []).filter((x) => !x.open)]));
    (wk.live ||= {})[mon] = r.live !== false; // false : seulement ce téléphone (pas de réseau) — Gym propre ne juge pas là-dessus
  } catch { wk.days[mon] = {}; (wk.live ||= {})[mon] = false; }
  wk.loading[mon] = false;
  rerenderWeek();
}
const shiftsOn = (d) => wk.days[mondayOf(d)]?.[d] || [];
// La semaine vit dans « Historique » (employé) et sur le tableau de bord (superviseur).
function rerenderWeek() { if (current === 'hub') renderHub({ animate: false }); else if (current === 'mine') renderMine({ animate: false }); else if (current === 'clean') renderClean(); }
// Le résumé d'une journée, pour tout le gym.
function dayDigest(d, only = 0) {
  const list = shiftsOn(d).filter((s) => !only || s.shift === only); // only : 1 matin, 2 soir (Gym propre)
  const done = new Map(), left = new Map(), zoneOf = new Map(), flags = [], notes = [];
  let n = 0, tot = 0;
  for (const s of list) {
    let p = null;
    try { p = planOf({ shift: s.shift, date: s.date, start: s.start || SHIFTS[s.shift].start, end: s.end || SHIFTS[s.shift].end, special: s.special, custom: s.custom, lang: lang() }); } catch { p = null; }
    const st = new Map((s.items || []).map((i) => [i.id, i.status]));
    for (const it of (p?.items || []).filter((x) => x.kind === 'task' && x.id !== 'pointage')) {
      tot++;
      // Les grosses tâches d'abord (zone à fond, tâche de la semaine, tâches spéciales), puis le reste.
      const big = /profondeur|hebdo|special|^as-|miroir|tuile/.test(it.id) ? 0 : 1;
      if (it.zone && !zoneOf.has(it.title)) zoneOf.set(it.title, it.zone);
      if (st.get(it.id) === 'done') { n++; if (!done.has(it.title)) done.set(it.title, big); } else if (!left.has(it.title)) left.set(it.title, big);
    }
    for (const fl of s.flags || []) flags.push(fl);
    if (s.handoff?.trim()) notes.push({ name: s.name.split(' ')[0], text: s.handoff.trim() });
  }
  const order = (m) => [...m.entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k);
  return { shifts: list, n, tot, pct: tot ? Math.round((100 * n) / tot) : 0, done: order(done), left: order(left).filter((k) => !done.has(k)), zoneOf, flags, notes };
}
const wkRing = (pct, cls = '') => `<span class="wk-ring${cls}" style="--p:${pct}"><b class="num">${pct}</b></span>`;
function weekCard() {
  const thisMon = mondayOf(todayISO());
  if (!wk.mon) wk.mon = thisMon;
  const mon = wk.mon, off = Math.round((dateOf(mon) - dateOf(thisMon)) / (7 * 864e5));
  ensureWeek(mon);
  const lead = bossWatching();
  const label = off === 0 ? t('wkThis') : off === -1 ? t('wkLast') : off === 1 ? t('wkNext') : weekRange(mon);
  const loaded = mon > todayISO() || wk.days[mon];
  let anyGone = false, anyMisc = false;
  const cells = weekDates(mon).map((d) => {
    const past = d < todayISO(), today = d === todayISO();
    const on = peopleOn(d);
    const people = on.lead.length + on.emp.length;
    const mine = !lead && mySched(d);
    const off = !lead && !mine && extras.overrides?.[d]?.conge;
    const hol = holi(d);
    const dg = past || today ? dayDigest(d) : null;
    // Un jour passé sans quart envoyé : on montre en gris combien étaient à l'horaire (Q52).
    const mark = dg && dg.tot ? wkRing(dg.pct, dg.pct >= 90 ? ' ok' : dg.pct >= 60 ? ' mid' : ' low')
      : past ? (loaded && people ? `<span class="wk-ppl gone">${HUB_ICO.team}<b class="num">${people}</b></span>` : `<span class="wk-none">${loaded ? '–' : '·'}</span>`)
      : `<span class="wk-ppl">${HUB_ICO.team}<b class="num">${people}</b></span>`;
    if (past && loaded && !(dg && dg.tot) && people) anyGone = true;
    const misc = dayTasks(d).length > 0; // une tâche spéciale ce jour-là (Q56)
    if (misc) anyMisc = true;
    const dn = dateOf(d).toLocaleDateString(locale(), { weekday: 'short' }).replace('.', '');
    return `<button type="button" class="wk-day${past ? ' past' : ''}${today ? ' today' : ''}${mine ? ' mine' : ''}${hol ? ' hol' : ''}" data-wk-day="${d}" aria-label="${esc([longDay(d), hol && t('holTitle', hol.name), off && t('congeShort'), misc && t('wkSpecial'), past && !(dg && dg.tot) && loaded && people && t('rcNoShift')].filter(Boolean).join(' · '))}">
      ${hol ? `<span class="wk-hol" aria-hidden="true">${HOL_ICO}</span>` : ''}${misc ? `<span class="wk-misc" aria-hidden="true">${HUB_ICO.misc}</span>` : ''}<span class="wk-dn">${esc(dn)}</span><b class="wk-dd num">${dateOf(d).getDate()}</b>${mark}${mine ? `<span class="wk-mine num">${esc(hm(mine.start).replace(/\s/g, ' '))}</span>` : off ? `<span class="wk-mine off">${esc(t('congeShort'))}</span>` : '<span class="wk-mine none"></span>'}</button>`;
  }).join('');
  return `<section class="hb-week" id="hbWeek">
    <div class="wk-head"><h2>${hubIco('week')}${esc(t(lead ? 'wkTitleBoss' : 'wkTitle'))}</h2>
      <div class="wk-nav"><button type="button" class="wk-arrow" data-wk-nav="-1" aria-label="${esc(t('wkPrev'))}"${off <= -WK_BACK ? ' disabled' : ''}>${CHEV_R}</button><span class="wk-label"><b>${esc(label)}</b><small class="num">${esc(weekRange(mon))}</small></span><button type="button" class="wk-arrow next" data-wk-nav="1" aria-label="${esc(t('wkNextBtn'))}"${off >= 1 ? ' disabled' : ''}>${CHEV_R}</button></div></div>
    <div class="wk-days">${cells}</div>
    <p class="wk-legend"><span>${wkRing(100, ' ok tiny')}${esc(t('wkLegendDone'))}</span><span class="wk-ppl">${HUB_ICO.team}${esc(t('wkLegendPeople'))}</span>${anyGone ? `<span class="wk-ppl gone">${HUB_ICO.team}${esc(t('rcNoShift'))}</span>` : ''}${anyMisc ? `<span class="wk-misc-l">${HUB_ICO.misc}${esc(t('wkSpecial'))}</span>` : ''}${lead ? '' : `<span><i class="wk-dot"></i>${esc(t('wkLegendMine'))}</span>`}</p>
  </section>`;
}
document.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-wk-nav]');
  if (nav) { sfx('tick'); wk.mon = addDays(wk.mon || mondayOf(todayISO()), 7 * Number(nav.dataset.wkNav)); rerenderWeek(); return; }
  const day = e.target.closest('[data-wk-day]');
  if (day) openDaySheet(day.dataset.wkDay);
});
// Les tâches spéciales d'un jour (pour moi, ou toutes pour un superviseur).
// (Une tâche de chaque semaine garde le même id d'une date à l'autre : on dédoublonne par id ET date.)
const dayTasks = (d) => (teamPlan.tasks || []).concat(extras.tasks || []).filter((x, i, a) => x.date === d && a.findIndex((y) => y.id === x.id && y.date === x.date) === i && (bossWatching() || x.who === '*' || x.who === myEmail()));
// La journée : qui a travaillé (ou travaillera), ce qui a été fait, ce qui reste, les mots laissés.
async function openDaySheet(d) {
  const mon = mondayOf(d);
  if (d <= todayISO() && !wk.days[mon]) await ensureWeek(mon);
  const past = d < todayISO(), today = d === todayISO();
  const on = peopleOn(d);
  const dg = past || today ? dayDigest(d) : null;
  const byName = (n) => (boss.team || []).find((u) => (u.name || '').split(' ')[0].toLowerCase() === (n || '').split(' ')[0].toLowerCase());
  const chip = (name, sub, avatar, isLead) => `<span class="dy-person${isLead ? ' lead' : ''}"><span class="tw-av mini${avatar ? ' has-pic' : ''}">${avatarOf({ avatar }, esc((name[0] || '?').toUpperCase()))}</span><span><b>${esc(name)}</b><small class="num">${esc(sub)}</small></span></span>`;
  // Qui : pour un jour passé, ceux qui ont envoyé leur quart (+ les superviseurs à l'horaire); sinon l'horaire.
  const canOpen = bossWatching();
  const worked = dg && dg.shifts.length
    ? dg.shifts.map((s, i) => { const c = chip(s.name.split(' ')[0], s.start ? `${hm(s.start)} – ${hm(s.end)}` : SHIFTS[s.shift][lang()].short, byName(s.name)?.avatar, false);
      return canOpen ? `<button type="button" class="dy-open" data-dy-rep="${i}" aria-label="${esc(t('dyOpenReport', s.name.split(' ')[0]))}">${c}${CHEV_R}</button>` : c; }).join('')
    : on.emp.map((x) => chip(x.name, `${hm(x.start)} – ${hm(x.end)}`, x.avatar, false)).join('');
  const leads = on.lead.map((x) => chip(x.name, `${hm(x.start)} – ${hm(x.end)}`, x.avatar, true)).join('');
  const status = past ? `<span class="pill dy-done">${HUB_ICO.check}${esc(t('wkDayDone'))}</span>` : today ? `<span class="pill is-live">${esc(t('today'))}</span>` : `<span class="pill">${esc(t('wkDayAhead'))}</span>`;
  const mine = mySched(d);
  const myCard = !bossWatching() && mine && !past ? `<button type="button" class="dy-mine" data-dy-glance="${d}">${HUB_ICO.plan}<span><small>${esc(t('wkYourShift'))}</small><b class="num">${hm(mine.start)} – ${hm(mine.end)}</b></span>${CHEV_R}</button>` : '';
  const summary = dg && dg.tot ? `<div class="dy-sum">${wkRing(dg.pct, ` big${dg.pct >= 90 ? ' ok' : dg.pct >= 60 ? ' mid' : ' low'}`)}<div><b>${esc(t('wkGymDone', dg.pct))}</b><small>${esc(t('wkShiftsSent', dg.shifts.length, dg.n, dg.tot))}</small></div></div>`
    : past ? `<p class="hb-quiet">${esc(t('wkNoReport'))}</p>` : '';
  const list = (k, arr, cls) => (arr.length ? `<p class="block-label">${esc(t(k))} <span class="num">${arr.length}</span></p><div class="dy-chips ${cls}">${arr.slice(0, 10).map((x) => `<span>${cls === 'ok' ? HUB_ICO.check : ''}${esc(x)}</span>`).join('')}${arr.length > 10 ? `<span class="more">+${arr.length - 10}</span>` : ''}</div>` : '');
  const flags = dg?.flags.length ? `<p class="block-label">${esc(t('wkFlags'))} <span class="num">${dg.flags.length}</span></p><div class="dy-flags">${dg.flags.map((fl) => `<span class="pb-mini${fl.urgent ? ' urgent' : ''}">${catIcon(fl.category)}<span><b>${esc(catName(fl.category))}</b><small>${esc(fl.location || fl.text || '')}</small></span></span>`).join('')}</div>` : '';
  // « Ce qui a été fait », rangé par zone (A, B, C), puis le reste du gym (Q59).
  const doneByZone = (g) => {
    if (!g.done.length) return '';
    const zs = [...new Set(g.done.map((x) => g.zoneOf.get(x)).filter(Boolean))].sort();
    if (!zs.length) return list('wkWhatDone', g.done, 'ok');
    const grp = (lab, arr) => (arr.length ? `<p class="dy-zone">${esc(lab)}</p><div class="dy-chips ok">${arr.map((x) => `<span>${HUB_ICO.check}${esc(x)}</span>`).join('')}</div>` : '');
    return `<p class="block-label">${esc(t('wkWhatDone'))} <span class="num">${g.done.length}</span></p>${zs.map((z) => grp(`Zone ${z}`, g.done.filter((x) => g.zoneOf.get(x) === z))).join('')}${grp(t('dyZoneRest'), g.done.filter((x) => !g.zoneOf.get(x)))}`;
  };
  const notes = dg?.notes.length ? `<p class="block-label">${esc(t('wkNotes'))}</p>${dg.notes.map((x) => `<blockquote class="dy-note">« ${esc(x.text)} »<cite>${esc(x.name)}</cite></blockquote>`).join('')}` : '';
  const tasks = dayTasks(d);
  const special = tasks.length ? `<p class="block-label">${esc(t('wkSpecial'))}</p><div class="dy-chips star">${tasks.map((x) => `<span>${HUB_ICO.misc}${esc(x.title)}${x.time ? ` · ${hm(x.time)}` : ''}</span>`).join('')}</div>` : '';
  openSheet(`<div class="sheet-head"><p class="eyebrow">${HUB_ICO.week.replace('<svg ', '<svg class="ico" aria-hidden="true" ')}${esc(t(past ? 'wkEyebrowPast' : 'wkEyebrowDay'))}</p><h2>${esc(longDay(d))}</h2>${status}</div>
    ${holi(d) ? holidayNotice(d, 0) : ''}${myCard}${summary}${congeLine(d)}
    ${leads ? `<p class="block-label">${esc(t(past ? 'dyLeadSched' : 'grpLead'))} <span class="num">${on.lead.length}</span></p><div class="dy-people">${leads}</div>` : ''}
    ${worked ? `<p class="block-label">${esc(t(past || (dg && dg.shifts.length) ? 'wkWorked' : 'wkWorking'))} <span class="num">${dg && dg.shifts.length ? dg.shifts.length : on.emp.length}</span></p><div class="dy-people">${worked}</div>` : `<p class="hb-quiet">${esc(t('twNobody'))}</p>`}
    ${dg ? doneByZone(dg) + list(past ? 'wkNotDone' : 'wkWhatLeft', dg.left, 'left') : ''}
    ${special}${flags}${notes}`, (root) => {
    for (const b of root.querySelectorAll('[data-dy-rep]')) b.addEventListener('click', () => { const s = dg.shifts[Number(b.dataset.dyRep)]; if (!s || !bossWatching()) return; closeSheet(); setTimeout(() => openReview(summaryReport(s)), 320); });
    root.querySelector('[data-dy-glance]')?.addEventListener('click', () => { closeSheet(); const m = mySched(d); setTimeout(() => openGlance({ mine: true, live: false, date: d, start: m.start, end: m.end }), 320); });
  }, bossWatching() && dg && dg.shifts.length ? `<button type="button" class="btn ghost" data-hub="reports">${esc(t('wkSeeReports'))}</button>` : '');
}
// Les petits liens du bas du tableau de bord : le manuel (le « pourquoi »), plus tard les idées.
function smallLinks() {
  return `<nav class="hb-links" aria-label="${esc(t('moreLinks'))}">
    <button type="button" class="hb-link" data-hub="method">${hubIco('method')}<span><b>${esc(t('tMethod'))}</b><small>${esc(t('tMethodSub'))}</small></span>${CHEV_R}</button>
    ${cleanLink()}
    ${bossWatching() && suppliesReady() ? `<button type="button" class="hb-link" data-hub="supplies">${hubIco('box')}<span><b>${esc(t('spTitle'))}</b><small>${esc(suppliesSub())}</small></span>${CHEV_R}</button>` : ''}
    ${!bossWatching() && session.mode === 'accounts' && !isVisitor() ? `<button type="button" class="hb-link" data-hub="idea">${hubIco('send')}<span><b>${esc(t('tIdea'))}</b><small>${esc(t('tIdeaSub'))}</small></span>${CHEV_R}</button>` : ''}
  </nav>`;
}
const tile = (k, ico, title, sub, extra = '') => `<button type="button" class="hb-tile t-${k}" data-hub="${k}">${hubIco(ico)}<span class="hb-tt"><b>${esc(title)}</b><small>${esc(sub)}</small></span>${extra}</button>`;

function hubEmployee() {
  const tg = myShiftTarget();
  const fixable = (hist.recent || []).filter((s) => !s.open && ownFixable(s)).length;
  // Propriétaire : la semaine vit dans l'onglet « Historique »; le manuel reste là, plus petit.
  return `${holidayNotice()}${hubMainCard(tg)}${trainingCard()}${swapOffers()}${tg ? glanceCard(tg) : ''}
    <nav class="hb-tiles" aria-label="${esc(t('hubAsk'))}">
      ${tile('plan', 'plan', t('tPlan'), t('tPlanSub'))}
      ${tile('flag', 'flag', t('tFlag'), t(suppliesReady() ? 'tFlagSubLow' : 'tFlagSub'))}${suppliesReady() ? '' : (loadSupplies(), '')}
      ${fixable ? tile('mine', 'mine', t('tMine'), t('tMineSub'), `<span class="hb-badge num">${esc(t('fixBadge', fixable))}</span>`) : ''}
    </nav>
    ${smallLinks()}`;
}
// La grande carte : commencer, continuer ou envoyer son quart. C'est elle qui sert le plus.
function hubMainCard(tg) {
  if (!tg) {
    return `<section class="hb-main is-empty" id="hbMain"><p class="hb-label">${esc(t('hbNone'))}</p><p class="hb-text">${esc(t('hbNoneText'))}</p>
      <button type="button" class="hb-cta" data-hub="sched"><span>${esc(t('hbSetSched'))}</span>${HUB_ICO.go}</button></section>`;
  }
  const head = (label, extra = '') => `<div class="hb-row"><p class="hb-label">${label}</p>${extra}</div>
    <p class="hb-day">${esc(cap(dayWord(tg.date)))}${tg.date > addDays(todayISO(), 1) ? `<small>${esc(dateOf(tg.date).toLocaleDateString(locale(), { day: 'numeric', month: 'long' }))}</small>` : ''}</p>
    <p class="hb-time num">${hm(tg.start)}<span> – ${hm(tg.end)}</span></p>`;
  if (tg.live) {
    const ts = planTasks();
    const done = ts.filter((x) => state.tasks[x.id]?.done).length;
    const pct = ts.length ? Math.round((100 * done) / ts.length) : 0;
    const over = shiftOver();
    const ring = `<span class="hb-ring" style="--p:${pct}"><b class="num">${done}/${ts.length}</b></span>`;
    return `<section class="hb-main${over ? ' is-alert' : ' is-live'}" id="hbMain">${head(`<span class="hb-dot"></span>${esc(t(over ? 'hbUnsent' : 'hbLive'))}`, ring)}
      <p class="hb-sub">${esc(t('hbProgress', done, ts.length))}</p>
      ${crewLine(tg)}
      <button type="button" class="hb-cta" data-hub="${over ? 'finish' : 'tasks'}"><span>${esc(t(over ? 'hbSend' : 'hbResume'))}</span>${over ? HUB_ICO.send : HUB_ICO.go}</button></section>`;
  }
  const left = Math.ceil((startAt(tg) - Date.now()) / 6e4);
  const today = tg.date === todayISO();
  const chip = `<span class="hb-chip num">${esc(left > 0 ? t('hbIn', countdown(left)) : t('nbGo'))}</span>`;
  const later = left > 0 && !tg.ready;
  const when = today ? t('sendAtTime', hm(tg.start)) : t('sendAtDay', dayWord(tg.date).toLowerCase(), hm(tg.start));
  // « Ton quart est dans 11 h 30 min » : le temps qui reste, dans le titre (pas de pastille en double).
  return `<section class="hb-main${tg.ready ? ' is-now' : ''}" id="hbMain">${head(esc(left > 0 ? t('hbInTitle', countdown(left)) : t('hbNow')), tg.ready && left > 0 ? chip : '')}
    <button type="button" class="hb-cta" data-hub="start"><span>${esc(t(tg.ready ? 'hbStart' : 'hbView'))}</span>${HUB_ICO.play}</button>
    ${tg.changed && tg.by ? `<p class="hb-note hb-changed">${esc(t('hbChangedBy', tg.by))}</p>` : ''}
    ${crewLine(tg)}
    ${later ? `<p class="hb-note">${esc(t('hbEarly', when))}</p>` : ''}</section>`;
}
// « Avec toi » : les visages et les prénoms de ceux qui travaillent en même temps (le superviseur en or).
function crewLine(tg) {
  const crew = crewWith(tg);
  if (!crew.length) return '';
  const names = crew.map((x) => (x.lead ? `${x.name} (${t('crewBoss')})` : x.name));
  return `<button type="button" class="hb-crew" data-hub="teamweek"><span class="hb-crew-avs" aria-hidden="true">${crew.slice(0, 4).map((x) => `<span class="tw-av mini${x.lead ? ' lead' : ''}${x.avatar ? ' has-pic' : ''}">${avatarOf({ avatar: x.avatar }, esc((x.name[0] || '?').toUpperCase()))}</span>`).join('')}</span><span><small>${esc(t('crewWith'))}</small><b>${esc(names.join(', '))}</b></span></button>`;
}
function factHTML(x) {
  return `<span class="hg-fact k-${x.k}">${hubIco(x.k)}<span class="hg-txt"><small>${esc(x.label)}</small><b>${esc(x.value)}</b>${x.sub ? `<em>${esc(x.sub)}</em>` : ''}</span></span>`;
}
function glanceCard(tg) {
  const F = shiftFacts(tg);
  return `<button type="button" class="hb-glance" data-hub="glance">
    <span class="hg-head"><span class="hg-title">${hubIco('zone')}<b>${esc(t('glTitle'))}</b></span><span class="hg-when num">${esc(whenText(tg))}</span></span>
    <span class="hg-facts">${F.facts.slice(0, 4).map(factHTML).join('')}</span>
    ${shiftBar(F.items)}
    <span class="hg-foot"><span class="num">${esc(t('glCount', F.tasks.length, hours(F.work)))}</span><span class="hg-more">${esc(t('glSeeAll'))}${CHEV_R}</span></span>
  </button>`;
}

// ---------- Admin (propriétaire) : seulement les simulations, la dernière mise à jour, ton avis ----------
const adminFb = { list: [], loaded: false, mood: '', typing: false };
function hubAdmin() {
  const L = lang();
  const up = UPDATES[0];
  const U = up[L] || up.fr;
  const sim = (v, title, sub) => `<button type="button" class="adm-sim" data-sim="${v}"><b>${esc(title)}</b><small>${esc(sub)}</small></button>`;
  const role = (k, ico, title, a, b) => `<div class="adm-role r-${k}"><p class="adm-rt">${hubIco(ico)}<b>${esc(title)}</b></p><div class="adm-sims">${a}${b}</div></div>`;
  const mine = adminFb.list.filter((x) => x.update === up.id);
  const moods = ['good', 'ok', 'bad'];
  return `<section class="hb-main hb-admin" id="hbMain">
      <p class="hb-label">${esc(t('admSimTitle'))}</p>
      <p class="hb-text">${esc(t('admSimText'))}</p>
      <div class="adm-roles">
        ${role('emp', 'mine', t('admEmp'), sim('employee', t('admCurrent'), t('admCurEmpSub')), sim('newEmployee', t('admNew'), t('admNewSub')))}
        ${role('boss', 'team', t('admBoss'), sim('boss', t('admCurrent'), t('admCurBossSub')), sim('newBoss', t('admNew'), t('admNewSub')))}
      </div>
    </section>
    <section class="hb-glance adm-update">
      <span class="hg-head"><span class="hg-title">${hubIco('star')}<b>${esc(t('admLastUpdate'))}</b></span><span class="hg-when num">${esc(cap(dateOf(up.date).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })))}</span></span>
      <h3 class="adm-uptitle">${esc(U.title)}</h3>
      <ul class="adm-items">${U.items.map((x) => `<li>${HUB_ICO.check}<span>${md(x)}</span></li>`).join('')}</ul>
      ${UPDATES.length > 1 ? `<details class="adm-older"><summary>${esc(t('admOlder', Math.min(4, UPDATES.length - 1)))}</summary>${UPDATES.slice(1, 5).map((o) => { const O = o[L] || o.fr; return `<div class="adm-old"><p class="adm-olddate num">${esc(cap(dateOf(o.date).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })))}</p><h4>${esc(O.title)}</h4><ul class="adm-items">${O.items.map((x) => `<li>${HUB_ICO.check}<span>${md(x)}</span></li>`).join('')}</ul></div>`; }).join('')}</details>` : ''}
    </section>
    <section class="hb-glance adm-fb">
      <span class="hg-title">${hubIco('flag')}<b>${esc(t('admFbTitle'))}</b></span>
      <p class="adm-fbsub">${esc(t('admFbSub'))}</p>
      <div class="segmented adm-moods" role="radiogroup">${moods.map((m) => `<button type="button" role="radio" data-mood="${m}" aria-checked="${adminFb.mood === m}">${esc(t(`admMood_${m}`))}</button>`).join('')}</div>
      <label class="field"><span>${esc(t('admGood'))}</span><textarea id="admGood" rows="3" placeholder="${esc(t('admGoodPh'))}"></textarea></label>
      <label class="field"><span>${esc(t('admBad'))}</span><textarea id="admBad" rows="3" placeholder="${esc(t('admBadPh'))}"></textarea></label>
      <button type="button" class="btn primary big" id="admSend">${esc(t('admSend'))}</button>
      ${mine.length ? `<div class="adm-past"><p class="block-label">${esc(t('admPast', mine.length))}</p>${mine.slice(0, 3).map((x) => `<div class="adm-pastrow"><span class="pill">${esc(t(`admMood_${x.mood}`))}</span><span>${esc([x.good && `+ ${x.good}`, x.bad && `− ${x.bad}`].filter(Boolean).join('  ·  ').slice(0, 160))}</span></div>`).join('')}</div>` : ''}
    </section>`;
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-sim]');
  if (b) { applyAdminView(b.dataset.sim); return; } // vers la page d'entrée, vue comme cette personne
  const m = ev.target.closest('[data-mood]');
  if (m) { adminFb.mood = m.dataset.mood; for (const o of document.querySelectorAll('[data-mood]')) o.setAttribute('aria-checked', String(o === m)); sfx('tap'); return; }
  if (ev.target.closest('#admSend')) sendAdminFeedback();
});
document.addEventListener('focusin', (ev) => { if (ev.target.closest('.adm-fb')) adminFb.typing = true; });
async function sendAdminFeedback() {
  const up = UPDATES[0];
  const good = $('#admGood')?.value.trim() || '', bad = $('#admBad')?.value.trim() || '';
  if (!good && !bad && !adminFb.mood) { toast(t('admEmpty'), 'muted'); return; }
  const fb = { update: up.id, mood: adminFb.mood || 'ok', good, bad };
  const btn = $('#admSend'); btn.disabled = true;
  let ok = false;
  try { await request('feedback', { method: 'POST', body: fb }); ok = true; } catch { /* le courriel suffit */ }
  if (CONFIG.reportTo) try { // aussi par courriel (Claude le lit dans ta boîte), même sans serveur à jour
    const fd = new FormData();
    fd.append('_subject', `[Sporthèque] Avis admin — ${up.fr.title}`);
    fd.append('_template', 'table'); fd.append('_captcha', 'false');
    fd.append('Mise à jour', `${up.id} · ${up.fr.title}`);
    fd.append('Humeur', t(`admMood_${fb.mood}`));
    fd.append('Ce qui marche', good || '—');
    fd.append('Ce qui ne marche pas', bad || '—');
    const r = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(CONFIG.reportTo)}`, { method: 'POST', body: fd, headers: { Accept: 'application/json' } });
    if (r.ok) ok = true;
  } catch { /* hors ligne */ }
  btn.disabled = false;
  if (!ok) { toast(t('admSendFail'), 'muted'); sfx('error'); return; }
  adminFb.list = [{ ...fb, at: new Date().toISOString() }, ...adminFb.list];
  adminFb.mood = ''; adminFb.typing = false;
  toast(t('admSent')); sfx('save');
  renderHub({ animate: false });
}

// ---------- Superviseur ----------
function hubBoss() {
  const today = todayISO();
  const open = boss.problems.filter((p) => p.status !== 'resolved').sort((a, b) => Number(Boolean(b.urgent)) - Number(Boolean(a.urgent)) || (b.at || '').localeCompare(a.at || ''));
  const urgent = open.filter((p) => p.urgent).length;
  let main;
  if (!boss.loaded) {
    main = `<section class="hb-main hb-pb is-wait" id="hbMain"><p class="hb-label">${esc(t('bhTitle'))}</p><p class="hb-text">${esc(t(boss.error ? 'bhOffline' : 'bhLoading'))}</p>
      <button type="button" class="hb-cta" data-hub="problems"><span>${esc(t('bhSee'))}</span>${HUB_ICO.go}</button></section>`;
  } else if (!open.length) {
    main = `<section class="hb-main hb-pb is-ok" id="hbMain"><div class="hb-row"><p class="hb-label">${esc(t('bhTitle'))}</p><span class="hb-okmark">${HUB_ICO.check}</span></div>
      <p class="hb-day small">${esc(t('bhNone'))}</p>
      <button type="button" class="hb-cta" data-hub="problems"><span>${esc(t('bhSee'))}</span>${HUB_ICO.go}</button></section>`;
  } else {
    const row = (p) => `<span class="pb-mini${p.urgent ? ' urgent' : ''}">${catIcon(p.category)}<span><b>${esc(catName(p.category))}</b><small>${esc([p.location, p.by, whenShort(p.at)].filter(Boolean).join(' · '))}</small></span></span>`;
    main = `<section class="hb-main hb-pb${urgent ? ' is-alert' : ''}" id="hbMain">
      <div class="hb-row"><p class="hb-label">${esc(t('bhTitle'))}</p>${urgent ? `<span class="hb-chip hot num">${esc(t('bhUrgent', urgent))}</span>` : ''}</div>
      <p class="hb-big"><b class="num" data-count>${open.length}</b><span>${esc(t('bhOpen', open.length).replace(/^\d+\s*/, ''))}</span></p>
      <span class="pb-minis">${open.slice(0, 2).map(row).join('')}</span>
      <button type="button" class="hb-cta" data-hub="problems"><span>${esc(t('bhSee'))}</span>${HUB_ICO.go}</button></section>`;
  }
  // Propriétaire : deux tuiles, les superviseurs d'abord, puis les employés (combien, qui).
  const on = peopleOn(today);
  const todayCard = `<section class="hb-today"><h2>${hubIco('team')}${esc(t('todayGym'))}</h2>
    ${!boss.teamLoaded ? '<div class="hi-skel" aria-hidden="true"><i></i></div>'
      : `<div class="hb-grps">${groupTile('lead', on.lead)}${groupTile('emp', on.emp)}</div>`}
  </section>`;
  return `${holidayNotice()}${main}${briefCard()}${todayCard}${weekCard()}
    <nav class="hb-tiles">
      ${tile('myhours', 'plan', t('tMyHours'), t('tMyHoursSub'))}
      ${tile('access', 'access', t('tAccess'), t('tAccessSub'))}
    </nav>
    ${smallLinks()}`;
}
// ---------- « Le point » (propriétaire, 17 déc.) ----------
// Pour le superviseur, à la place des exercices : un résumé qu'il lit en 10 secondes, pas du travail.
// La dernière journée de travail (ce qui n'a pas été fait et pourquoi, les mots laissés, les activités
// à approuver), puis les trous dans l'horaire des 7 prochains jours. Rien à cocher, chaque ligne ouvre le détail.
function briefDay() {
  const today = todayISO();
  for (let k = 1; k <= 7; k++) {
    const d = addDays(today, -k);
    ensureWeek(mondayOf(d));
    if (!wk.days[mondayOf(d)]) return { d, loading: true };
    if (shiftsOn(d).length) return { d };
  }
  return { d: null };
}
function briefGaps() {
  if (!boss.teamLoaded) return [];
  const out = [];
  for (let k = 1; k <= 7 && out.length < 2; k++) {
    const d = addDays(todayISO(), k);
    const emp = peopleOn(d).emp;
    const am = emp.filter(isAM).length, pm = emp.length - am;
    if (!emp.length) out.push({ d, what: 'all' });
    else if (!am) out.push({ d, what: 'am' });
    else if (!pm) out.push({ d, what: 'pm' });
  }
  return out;
}
// ---------- Fournitures (propriétaire, 19 déc.) : « Il manque… » ----------
// N'importe qui dit ce qui manque; le superviseur le voit dans « Hier en bref » et coche « Acheté ».
// Jamais le nom de qui l'a dit. Sans serveur (pas encore publié sur Netlify), la tuile ne montre rien de faux.
const SUPPLIES = [
  { k: 'towels', fr: 'Essuie-tout', en: 'Paper towels' },
  { k: 'brownpaper', fr: 'Papier brun', en: 'Brown paper' },
  { k: 'disinfectant', fr: 'Désinfectant', en: 'Disinfectant' },
  { k: 'detergent', fr: 'Savon à lessive', en: 'Laundry detergent' },
  { k: 'bags', fr: 'Sacs à poubelle', en: 'Garbage bags' },
  { k: 'rags', fr: 'Guenilles propres', en: 'Clean rags' },
  { k: 'tissues', fr: 'Mouchoirs', en: 'Tissues' },
];
const supplies = { low: null, at: 0, busy: false };
function loadSupplies(force = false) {
  if (!session.user || supplies.busy || (!force && Date.now() - supplies.at < 60_000)) return;
  supplies.busy = true;
  request('supplies').then((r) => { supplies.low = r.low || {}; }).catch(() => {}).finally(() => {
    supplies.busy = false; supplies.at = Date.now();
    if (current === 'hub') renderHub({ animate: false });
  });
}
// Le serveur connaît les fournitures (sinon, pas encore publié sur Netlify) : la tuile n'apparaît qu'alors.
const suppliesReady = () => supplies.low !== null;
const lowSupplies = () => (supplies.low ? SUPPLIES.filter((x) => supplies.low[x.k]).map((x) => ({ ...x, name: x[lang()], ...supplies.low[x.k] })) : []);
function suppliesSub() {
  loadSupplies();
  const low = lowSupplies();
  return low.length ? t('spSubLow', low.map((x) => x.name).join(', ')) : t('spSub');
}
function openSupplies() {
  loadSupplies(true);
  const lead = bossWatching();
  const paint = (root) => {
    const list = root.querySelector('#spList');
    if (!list) return;
    list.innerHTML = SUPPLIES.map((x) => {
      const low = supplies.low?.[x.k];
      const since = low ? t('spSince', dayWord(new Date(low.at).toLocaleDateString('en-CA')).toLowerCase()) : '';
      const btn = low
        ? (lead ? `<button type="button" class="btn small primary" data-sp-bought="${x.k}">${esc(t('spBought'))}</button>` : `<span class="sp-done">${HUB_ICO.check}${esc(t('spAlready'))}</span>`)
        : `<button type="button" class="btn small ghost" data-sp-low="${x.k}">${esc(t('spLow'))}</button>`;
      return `<li class="sp-row${low ? ' is-low' : ''}"><span class="sp-name"><b>${esc(x[lang()])}</b>${since ? `<small>${esc(since)}</small>` : ''}</span>${btn}</li>`;
    }).join('');
  };
  const send = async (root, action, key) => {
    try {
      const r = await request('supplies', { method: 'POST', body: { action, key } });
      supplies.low = r.low || {}; supplies.at = Date.now();
      sfx('tick');
      toast(t(action === 'low' ? 'spThanks' : 'spBoughtToast'));
      paint(root);
      if (current === 'hub') renderHub({ animate: false });
    } catch { toast(t('spOffline'), 'bad'); paint(root); /* le bouton redevient actif */ }
  };
  openSheet(`<div class="sheet-head"><p class="eyebrow">${esc(t('spEyebrow'))}</p><h2>${esc(t('spTitle'))}</h2></div>
    <p class="lede">${esc(t(lead ? 'spLedeBoss' : 'spLede'))}</p>
    <ul class="sp-list" id="spList"></ul>`, (root) => {
    paint(root);
    const list = root.querySelector('#spList'); // nouvelle liste à chaque ouverture : un seul écouteur (avant, il s'ajoutait sur la feuille à chaque fois)
    const wait = setInterval(() => { if (!list.isConnected) clearInterval(wait); else if (supplies.at) { paint(root); clearInterval(wait); } }, 300);
    list.addEventListener('click', (e) => {
      const lo = e.target.closest('[data-sp-low]'); if (lo) { lo.disabled = true; send(root, 'low', lo.dataset.spLow); return; }
      const bo = e.target.closest('[data-sp-bought]'); if (bo) { bo.disabled = true; send(root, 'bought', bo.dataset.spBought); }
    });
  });
}
// ---------- Gym propre (propriétaire, 19 déc.) : une note en mots, pas un % ----------
// Les 2 derniers quarts finis (soir, matin…) sur 4 jours. Un quart prévu que personne n'a envoyé compte 0 :
// un quart manqué fait baisser la note, comme le propriétaire l'a demandé. Jamais de nom.
const CLEAN_LEVELS = ['clean4', 'clean3', 'clean2', 'clean1']; // très propre → malpropre
function cleanSlots() {
  const out = [];
  const n = new Date(), nowM = n.getHours() * 60 + n.getMinutes();
  for (let k = 0; k <= 3 && out.length < 2; k++) {
    const d = addDays(todayISO(), -k);
    if (!wk.days[mondayOf(d)]) return null; // pas encore chargé : on ne dit pas « Pas fait » pour rien
    if (wk.live?.[mondayOf(d)] === false) return 'offline'; // pas les quarts de l'équipe : on ne pénalise personne
    for (const sh of [2, 1]) {
      if (out.length >= 2) break;
      if (k === 0 && nowM < toMin(SHIFTS[sh].end)) continue; // pas encore fini
      const dg = dayDigest(d, sh);
      const sent = dg.shifts.filter((s) => !s.open);
      const planned = boss.teamLoaded && peopleOn(d).emp.some((tg) => (sh === 1) === isAM(tg));
      if (!sent.length && !planned) continue; // personne de prévu : le gym ne compte pas ce quart
      out.push({ d, sh, missed: !sent.length, pct: sent.length ? dg.pct : 0 });
    }
  }
  return out;
}
function cleanGrade() {
  const slots = cleanSlots();
  if (!slots) return { slots: [], level: -2 };
  if (slots === 'offline') return { slots: [], level: -3 };
  if (!slots.length) return { slots, level: -1 };
  const score = slots.reduce((a, x) => a + x.pct, 0) / slots.length;
  return { slots, level: score >= 90 ? 0 : score >= 70 ? 1 : score >= 40 ? 2 : 3 };
}
function openClean() {
  paintStatic();
  if (!boss.teamLoaded && !openClean.asked) { openClean.asked = true; listTeam().then((tm) => { boss.team = tm; boss.teamLoaded = true; if (current === 'clean') renderClean(); }).catch(() => {}); }
  const mons = [...new Set([0, 1, 2, 3].map((k) => mondayOf(addDays(todayISO(), -k))))];
  Promise.all(mons.map((m) => ensureWeek(m))).catch(() => {}).finally(() => { if (current === 'clean') renderClean(); });
  renderClean();
  show('clean');
  clearInterval(openClean.timer);
  openClean.timer = setInterval(() => { if (current === 'clean') renderClean(); else clearInterval(openClean.timer); }, 60_000);
}
function renderClean() {
  const { slots, level } = cleanGrade();
  const word = (i) => t(CLEAN_LEVELS[i]);
  const slotLine = (x) => `<li class="cl-slot${x.missed ? ' missed' : ''}"><span>${esc(t('clSlot', SHIFTS[x.sh][lang()].short, dayWord(x.d).toLowerCase()))}</span><b>${esc(x.missed ? t('clMissed') : word(x.pct >= 90 ? 0 : x.pct >= 70 ? 1 : x.pct >= 40 ? 2 : 3))}</b></li>`;
  $('#cleanBody').innerHTML = `<section class="cl-card lv${level < 0 ? 'x' : level}" aria-live="polite">
      <p class="cl-now">${esc(t('clNow'))}</p>
      <p class="cl-word">${esc(level === -2 ? '…' : level === -3 ? t('clOffline') : level < 0 ? t('clNone') : word(level))}</p>
      <ol class="cl-scale" aria-hidden="true">${CLEAN_LEVELS.map((_, i) => `<li class="${i === level ? 'on' : ''}"><span></span><small>${esc(word(i))}</small></li>`).join('')}</ol>
    </section>
    ${slots.length ? `<p class="block-label">${esc(t('clBased'))}</p><ul class="cl-slots">${slots.map(slotLine).join('')}</ul>` : ''}
    <p class="cl-foot">${esc(t('clHow'))}</p>`;
}
function cleanLink() {
  if (!bossWatching()) return '';
  const { level } = cleanGrade();
  return `<button type="button" class="hb-link" data-hub="clean">${hubIco('star')}<span><b>${esc(t('clTitle'))}</b><small>${esc(level < 0 ? t('clSubNone') : t('clSub', t(CLEAN_LEVELS[level])))}</small></span>${CHEV_R}</button>`;
}
function briefCard() {
  if (!bossWatching() || adminHome()) return '';
  loadSupplies();
  const { d, loading } = briefDay();
  const row = (ico, tone, label, text, attr) => `<li><button type="button" class="bf-row${tone ? ` ${tone}` : ''}" ${attr}>
    <span class="bf-ico" aria-hidden="true">${HUB_ICO[ico]}</span><span class="bf-txt"><small>${esc(label)}</small><b>${text}</b></span>${CHEV_R}</button></li>`;
  const rows = [];
  let head = '';
  if (loading) head = `<p class="bf-sum">${esc(t('bhLoading'))}</p>`;
  else if (!d) head = `<p class="bf-sum">${esc(t('bfNoShift'))}</p>`;
  else {
    const dg = dayDigest(d);
    head = `<p class="bf-sum num">${esc(t('bfSum', dg.shifts.length, dg.pct))}</p>`;
    // Pas fait : la tâche et la raison donnée (la première trouvée), les deux plus importantes.
    const why = new Map();
    for (const sh of dg.shifts) {
      const st = new Map((sh.items || []).filter((i) => i.status === 'notdone' && i.reason).map((i) => [i.id, i.reason]));
      if (!st.size) continue;
      let p = null;
      try { p = planOf({ shift: sh.shift, date: sh.date, start: sh.start || SHIFTS[sh.shift].start, end: sh.end || SHIFTS[sh.shift].end, special: sh.special, custom: sh.custom, lang: lang() }); } catch { p = null; }
      for (const it of p?.items || []) if (st.has(it.id) && !why.has(it.title)) why.set(it.title, SKIP_REASONS[st.get(it.id)]?.[lang()] || '');
    }
    if (dg.left.length) {
      const named = dg.left.slice(0, 2).map((title) => `${esc(title)}${why.get(title) ? ` <em>· ${esc(why.get(title))}</em>` : ''}`);
      rows.push(row('flag', 'warn', t('bfLeft', dg.left.length), named.join('<br>') + (dg.left.length > 2 ? `<br><em>${esc(t('bfMore', dg.left.length - 2))}</em>` : ''), `data-wk-day="${d}"`));
    }
    if (dg.notes.length) rows.push(row('send', '', t('bfNote', dg.notes[0].name), `« ${esc(dg.notes[0].text.length > 90 ? `${dg.notes[0].text.slice(0, 88)}…` : dg.notes[0].text)} »${dg.notes.length > 1 ? `<br><em>${esc(t('bfMoreNotes', dg.notes.length - 1))}</em>` : ''}`, `data-wk-day="${d}"`));
    if (!dg.left.length && !dg.notes.length && dg.tot) rows.push(row('check', 'good', t('bfAllTitle'), esc(t('bfAll')), `data-wk-day="${d}"`));
  }
  // Activités personnalisées qui attendent une réponse (les 7 derniers jours).
  const pending = [];
  for (let k = 0; k <= 7; k++) for (const s of shiftsOn(addDays(todayISO(), -k))) if (s.custom?.length && (s.customStatus || 'pending') === 'pending') pending.push(s);
  if (pending.length) rows.push(row('misc', 'ask', t('bfAskTitle'), esc(t('bfAsk', pending.length, pending[0].name.split(' ')[0])), 'data-hub="reports"'));
  { const low = lowSupplies(); if (low.length) rows.push(row('box', 'ask', t('spBuy', low.length), esc(low.map((x) => x.name).join(', ')), 'data-hub="supplies"')); }
  for (const g of briefGaps()) rows.push(row('plan', 'warn', t('bfGapTitle'), esc(t(`bfGap_${g.what}`, dayWord(g.d))), 'data-hub="teamweek"'));
  const title = d && !loading ? t('bfTitle', d === addDays(todayISO(), -1) ? t('yesterday') : dayWord(d)) : t('bfTitle0');
  return `<section class="hb-brief" aria-labelledby="bfH">
    <div class="bf-head"><h2 id="bfH">${hubIco('reports')}<span>${esc(title)}</span></h2></div>
    ${head}
    ${rows.length ? `<ul class="bf-list">${rows.join('')}</ul>` : ''}
  </section>`;
}
// ---------- Superviseurs et employés, AM et PM (propriétaire, 22 oct.) ----------
// AM : on commence avant midi. PM : tout le reste.
const isLeadUser = (u) => ['boss', 'admin'].includes(u?.role);
const isAM = (tg) => toMin(tg.start) < 12 * 60;
function peopleOn(date) {
  const me = session.user?.email;
  const lead = [], emp = [];
  for (const raw of (boss.team || []).filter((u) => !u.removed)) {
    const u = raw.email === me ? { ...raw, schedule: mySchedule() } : raw; // mes heures : celles du téléphone, tout de suite
    const tg = teamTarget(u, date);
    if (tg) (isLeadUser(u) ? lead : emp).push(tg);
  }
  const by = (a, b) => toMin(a.start) - toMin(b.start) || a.name.localeCompare(b.name);
  return { lead: lead.sort(by), emp: emp.sort(by) };
}
const miniAv = (tg) => `<span class="tw-av mini${tg.avatar ? ' has-pic' : ''}">${avatarOf({ avatar: tg.avatar }, esc((tg.name[0] || '?').toUpperCase()))}</span>`;
function groupTile(kind, list) {
  const am = list.filter(isAM).length;
  const lead = kind === 'lead';
  return `<button type="button" class="hb-grp g-${kind}" data-today="${kind}">
    <span class="hb-grp-top">${hubIco(lead ? 'shield' : 'team')}<b>${esc(t(lead ? 'grpLead' : 'grpEmp'))}</b>${CHEV_R}</span>
    <span class="hb-grp-n"><b class="num">${list.length}</b><small>${esc(t('grpToday'))}</small></span>
    ${list.length ? `<span class="hb-grp-avs" aria-hidden="true">${(list.length > 4 ? list.slice(0, 3) : list).map(miniAv).join('')}${list.length > 4 ? `<span class="tw-av mini more">+${list.length - 3}</span>` : ''}</span>
    <span class="hb-grp-names">${esc(list.map((x) => x.name).join(', '))}</span>
    <span class="hb-grp-split"><span>AM <b class="num">${am}</b></span><span>PM <b class="num">${list.length - am}</b></span></span>`
      : `<span class="hb-grp-names quiet">${esc(t(lead ? 'grpNoLead' : 'grpNoEmp'))}</span>`}
  </button>`;
}
// Un superviseur : son nom et ses heures (pas de zone ni de tâche : il ne fait pas le ménage).
function leadRow(tg) {
  return `<div class="tw-person tw-lead">${miniAv(tg).replace(' mini', '')}<span class="tw-who"><b>${esc(tg.name)}</b><small class="num">${hm(tg.start)} – ${hm(tg.end)}</small></span></div>`;
}
// Une liste coupée en AM / PM (une moitié vide ne s'affiche pas).
function halves(list, row) {
  const am = list.filter(isAM), pm = list.filter((x) => !isAM(x));
  const part = (k, l) => (l.length ? `<div class="tw-half"><p class="tw-half-h"><span class="half-tag h-${k}">${k.toUpperCase()}</span><small>${esc(t(k === 'am' ? 'halfAm' : 'halfPm'))}</small><em class="num">${l.length}</em></p><div class="tw-people">${l.map(row).join('')}</div></div>` : '');
  return part('am', am) + part('pm', pm);
}

// ---------- Aujourd'hui dans le gym : la page ----------
const td = { kind: 'lead' };
async function openToday(kind) {
  if (kind) td.kind = kind;
  paintStatic();
  renderToday();
  show('todaygym');
  await loadTeamView(todayISO(), todayISO());
  if (current === 'todaygym') renderToday({ animate: false });
}
function renderToday({ animate = true } = {}) {
  const d = todayISO();
  const on = peopleOn(d);
  const lead = td.kind === 'lead';
  const list = lead ? on.lead : on.emp;
  $('#todayEyebrow').textContent = [CONFIG.gymName, cap(dateOf(d).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }))].filter(Boolean).join(' · ');
  $('#todayBody').innerHTML = `<div class="segmented tw-tabs td-tabs" role="tablist">
      <button type="button" role="tab" data-tdk="lead" aria-selected="${lead}">${esc(t('grpLead'))} <span class="num">${on.lead.length}</span></button>
      <button type="button" role="tab" data-tdk="emp" aria-selected="${!lead}">${esc(t('grpEmp'))} <span class="num">${on.emp.length}</span></button>
    </div>
    ${!boss.teamLoaded ? '<div class="hi-skel" aria-hidden="true"><i></i><i></i></div>'
      : `<div class="td-list${animate && !reducedMotion() ? ' cascade' : ''}">${list.length ? halves(list, lead ? leadRow : personRow) : `<p class="hb-quiet">${esc(t(lead ? 'grpNoLead' : 'grpNoEmp'))}</p>`}
      ${lead || !isBoss() ? '' : `${allTasks(d)}<div class="tw-acts"><button type="button" class="btn ghost small" data-addperson="${d}">+ ${esc(t('twAddPerson'))}</button><button type="button" class="btn ghost small" data-addtask="${d}">+ ${esc(t('twAddTask'))}</button></div>`}</div>`}
    ${lead && isBoss() && !on.lead.some((x) => x.email === session.user?.email) ? `<button type="button" class="btn ghost td-mine" data-hub="myhours">${HUB_ICO.plan}<span>${esc(t('grpSetMine'))}</span></button>` : ''}`;
}
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-today]');
  if (g) { sfx('tap'); td.kind = g.dataset.today; if (location.hash === '#aujourdhui') openToday(); else location.hash = 'aujourdhui'; return; }
  const k = e.target.closest('[data-tdk]');
  if (k && k.dataset.tdk !== td.kind) { sfx('tap'); td.kind = k.dataset.tdk; renderToday(); }
});

// Une personne à l'horaire : son nom, ses heures, et ce qu'elle fera (zone, miroirs, tâche de la semaine).
function personRow(tg) {
  const F = shiftFacts(tg);
  const chips = F.facts.filter((x) => ['star', 'misc', 'zone', 'mirror', 'week'].includes(x.k)).map((x) => `<span class="tw-chip k-${x.k}">${esc(x.k === 'zone' ? x.value : x.k === 'week' ? x.value.split(/[.;]/)[0] : x.value)}</span>`).join('');
  const nTask = assignedFor(tg.date, tg.email).length;
  const extra = `${tg.swap ? `<span class="tw-chip k-swap">${esc(t('twSwap', tg.by))}</span>` : tg.changed ? `<span class="tw-chip k-changed">${esc(t('twChanged'))}</span>` : ''}${nTask ? `<span class="tw-chip k-task">${esc(t('twTasks', nTask))}</span>` : ''}`;
  const { avatar, ...plain } = tg; // la photo reste hors de l'attribut (une photo peut peser 10 ko)
  return `<button type="button" class="tw-person" data-glance="${esc(JSON.stringify(plain))}">
    <span class="tw-av${avatar ? ' has-pic' : ''}" aria-hidden="true">${avatarOf({ avatar }, esc((tg.name[0] || '?').toUpperCase()))}</span>
    <span class="tw-who"><b>${esc(tg.name)}</b><small class="num">${hm(tg.start)} – ${hm(tg.end)} · ${esc(SHIFTS[F.shift][lang()].short)}</small><span class="tw-chips">${extra}${chips}</span></span>${CHEV_R}</button>`;
}

// ---------- « Ton quart en un coup d'œil » : la page ----------
let glanceTarget = null;
function openGlance(tg) {
  glanceTarget = tg || glanceTarget || myShiftTarget();
  if (!glanceTarget) { openHub(); return; }
  paintStatic();
  renderGlance();
  show('glance');
}
function renderGlance() {
  const tg = glanceTarget;
  const F = shiftFacts(tg);
  const own = tg.mine;
  $('#glanceEyebrow').textContent = whenText(tg);
  $('#glanceTitle').textContent = own ? t('glTitle') : t('glTitleOther', tg.name);
  const now = tg.date === todayISO() ? new Date().getHours() * 60 + new Date().getMinutes() : null;
  const rows = F.items.filter((i) => ['task', 'meal', 'pause'].includes(i.kind)).map((i, k) => {
    const rest = i.kind !== 'task';
    const isNow = now !== null && i.start <= now && now < i.end;
    // Superviseur : un toucher sur une tâche ouvre sa fiche (étapes, trucs) avec « Signaler cette tâche ».
    const tap = !own && isBoss() && !rest && i.id;
    const inner = `<span class="gl-time num">${nb(f(i.start))}</span>
      <span class="gl-line" aria-hidden="true"><i></i></span>
      <span class="gl-main"><b>${esc(i.title)}</b>${i.summary ? `<small>${md(i.summary)}</small>` : ''}</span>
      <span class="gl-min num">${esc(hours(i.minutes || 0))}</span>`;
    return `<li class="gl-row${rest ? ' rest' : ''}${isNow ? ' now' : ''}${tap ? ' tap' : ''}" style="--pc:var(--plate-${plateOf(i)});--k:${Math.min(k, 14)}">${tap ? `<button type="button" class="gl-tap" data-gltask="${esc(i.id)}">${inner}</button>` : inner}</li>`;
  }).join('');
  const live = own && tg.live;
  const bossActs = !own && tg.email && isBoss() && tg.date >= todayISO()
    ? `<div class="gl-boss"><p class="block-label">${esc(t('glBossActs', tg.name))}</p>
        <button type="button" class="hb-link gl-profile" data-pfopen="${esc(tg.email)}"><span class="tw-av${tg.avatar ? ' has-pic' : ''}" aria-hidden="true">${avatarOf({ avatar: tg.avatar }, esc((tg.name[0] || '?').toUpperCase()))}</span><span><b>${esc(t('glProfile', tg.name))}</b><small>${esc(t('glProfileSub'))}</small></span>${CHEV_R}</button>
        <div class="gl-bossbtns">
        <button type="button" class="btn ghost" data-gl-act="day">${HUB_ICO.plan}<span>${esc(t('glActDay'))}</span></button>
        <button type="button" class="btn ghost" data-gl-act="week">${HUB_ICO.team}<span>${esc(t('glActWeek'))}</span></button>
        <button type="button" class="btn primary" data-gl-act="task">${HUB_ICO.misc}<span>${esc(t('glActTask'))}</span></button></div>
        ${assignedFor(tg.date, tg.email).filter((x) => x.who !== '*').map((x) => `<span class="tw-task">${hubIco('misc')}<span><b>${esc(x.title)}</b><small>${esc([x.time && hm(x.time), x.repeat && (x.until ? t('taskUntilShort', dayMonth(x.until)) : t('taskEveryWeek')), x.by].filter(Boolean).join(' · '))}</small></span><button type="button" class="link danger" data-deltask="${esc(x.id)}" data-date="${tg.date}" aria-label="${esc(t('remove'))}">✕</button></span>`).join('')}</div>`
    : '';
  const cta = own ? `<button type="button" class="btn primary big gl-cta" data-hub="${live ? (shiftOver() ? 'finish' : 'tasks') : 'start'}">${esc(t(live ? (shiftOver() ? 'hbSend' : 'hbResume') : 'glStartThis'))}</button>` : bossActs;
  $('#glanceBody').innerHTML = `<div class="gl-wrap${reducedMotion() ? '' : ' cascade'}">
    <div class="gl-facts">${F.facts.map(factHTML).join('')}</div>
    <div class="gl-sum">${shiftBar(F.items)}<p class="num">${esc(t('glCount', F.tasks.length, hours(F.work)))}</p></div>
    ${(() => { const deep = F.items.find((i) => i.deep && i.zone); return deep ? miniMap(deep.zone, tg.date, t(tg.mine ? 'mmDeep' : 'mmDeepOther', f(deep.start))) : ''; })()}
    <h2 class="gl-h">${esc(t('glWork'))}</h2>
    <ol class="gl-list">${rows}</ol>
    ${cta}</div>`;
}

// ---------- Mes quarts : revoir et corriger (12 h) ----------
async function openMine({ keep = false } = {}) {
  paintStatic();
  renderMine({ animate: !keep });
  show('mine');
  ensureWeek(mondayOf(todayISO()), true); // la semaine (ses anneaux) se recharge à chaque visite
  if (session.user && accounts() && !boss.teamLoaded) loadTeamView(addDays(mondayOf(todayISO()), -7), addDays(mondayOf(todayISO()), 13)).then(() => { if (current === 'mine') renderMine({ animate: false }); });
  if (!hist.loaded || !keep) {
    const r = await loadRecent(500).catch(() => null);
    if (r) { hist.recent = r.shifts; hist.loaded = true; hist.live = r.live; }
    if (current === 'mine') renderMine({ animate: false });
  }
}
function renderMine({ animate = true } = {}) {
  $('#mineEyebrow').textContent = [CONFIG.gymName, shiftName()].filter(Boolean).join(' · ');
  const mine = myDoneShifts().sort((a, b) => b.date.localeCompare(a.date) || (b.submittedAt || '').localeCompare(a.submittedAt || ''));
  hist.view = mine;
  const today = todayISO(), mon = mondayOf(today);
  const week = mine.filter((x) => x.date >= mon && x.date <= today).length;
  const span = mine.filter((x) => x.date >= addDays(today, -29));
  const tot = span.reduce((a, x) => a + metrics(x).total, 0), dn = span.reduce((a, x) => a + metrics(x).done, 0);
  const pct = tot ? Math.round((100 * dn) / tot) : null;
  const wait = !hist.loaded;
  const row = (x, i) => {
    const m = metrics(x); const all = m.total && m.done === m.total;
    const at = new Date(x.savedAt || x.submittedAt || 0).getTime();
    const left = ownFixable(x) ? Math.max(1, Math.ceil((EDIT_HOURS * 3600e3 - (Date.now() - at)) / 3600e3)) : 0;
    return `<button type="button" class="d-shift mine-row" data-mine="${i}" style="--k:${Math.min(i, 10)}">${dDate(x.date)}<span class="d-st"><b class="num">${x.start ? `${nb(hhmm(x.start))} – ${nb(hhmm(x.end))}` : esc(SHIFTS[x.shift][lang()].short)}</b><small>${esc(cap(dateOf(x.date).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })))}</small>${left ? `<span class="fix-left">${esc(t('fixLeft', left))}</span>` : ''}${x.ghost ? `<span class="fix-left ghost">${esc(t('ghostTag'))}</span>` : ''}</span><span class="rv-ring small ${all ? 'r-ok' : 'r-warn'}" style="--p:${m.pct}"><span class="num">${m.pct}%</span></span>${CHEV_R}</button>`;
  };
  $('#mineBody').innerHTML = `${weekCard()}
    <h2 class="sec-h">${esc(t('mineMine'))}</h2><p class="page-lede">${esc(t('mineLede'))}</p>
    <div class="d-stats">
      <div class="d-stat"><p class="ds-label wk">${esc(t('mineWeek'))}</p><p class="ds-num num" ${wait ? '' : 'data-count'}>${wait ? '–' : week}</p><p class="ds-sub">${esc(t('mineShifts', week).replace(/^\d+\s*/, ''))}</p></div>
      <div class="d-stat"><p class="ds-label mo">${esc(t('mineMonth'))}</p><p class="ds-num num" ${wait || pct === null ? '' : 'data-count'}>${wait || pct === null ? '–' : `${pct}<small>%</small>`}</p><p class="ds-sub">${esc(t('mineDone'))}</p></div>
    </div>
    <section class="d-card mine-list${animate && !reducedMotion() ? ' cascade' : ''}">${wait ? '<div class="hi-skel" aria-hidden="true"><i></i><i></i><i></i></div>' : mine.length ? mine.map(row).join('') : `<p class="d-none">${esc(t('mineEmpty'))}</p>`}</section>`;
  if (animate) countUp($('#mineBody'));
}
$('#mineBody').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-mine]');
  if (!b) return;
  const s = hist.view[Number(b.dataset.mine)];
  if (s) openReview(summaryReport(s), { from: 'history', back: 'mine' });
});

// ---------- Mon horaire ----------
function openPlan({ keep = false } = {}) {
  paintStatic();
  renderPlan({ animate: !keep });
  show('plan');
  loadSwaps();
}
function renderPlan({ animate = true } = {}) {
  $('#planEyebrow').textContent = [CONFIG.gymName, shiftName()].filter(Boolean).join(' · ');
  $('#planBody').innerHTML = `<div class="${animate && !reducedMotion() ? 'cascade' : ''}">
    <p class="page-lede">${esc(t('planLede'))}</p>
    <section class="d-card d-week"><div class="d-head"><h2>${esc(t('planWeek'))}</h2></div>${dashWeek()}</section>
    ${dashUpcoming('').replace('class="d-card d-up"', 'class="d-card d-up plan-up"')}
    <button type="button" class="btn ghost big plan-edit" data-hub="sched">${HUB_ICO.plan}<span>${esc(t('planEdit'))}</span></button>
    ${session.mode === 'accounts' && !isVisitor() && !isLeadUser(session.user) ? planExtras() : ''}
    <section class="d-card plan-custom"><div class="d-head"><h2>${hubIco('star')}${esc(t('customActTitle'))}</h2></div><p>${esc(t('customActText'))}</p>
      <button type="button" class="btn primary" data-hub="custom">${esc(t('customActBtn'))}</button></section>
  </div>`;
}
$('#planBody').addEventListener('click', (ev) => {
  const up = ev.target.closest('[data-up]');
  if (!up) return;
  const d = up.dataset.up;
  const p = mySched(d);
  if (p) openGlance({ mine: true, live: Boolean(state && state.date === d), date: d, start: p.start, end: p.end, special: p.special || '' });
});

// ---------- La méthode ----------
const method = { shift: 1, open: new Set() };
function openMethod({ keep = false } = {}) {
  paintStatic();
  if (!keep) method.shift = myShiftTarget() ? detectShift(myShiftTarget().start, myShiftTarget().end) : 1;
  renderMethod({ animate: !keep });
  show('method');
}
// La méthode (propriétaire, 18 déc., option B « La journée ») : en haut, tout le quart en une barre
// de couleurs (chaque bloc = une tâche, sa largeur = sa durée, couleurs des disques olympiques);
// on touche un bloc pour aller à son étape. Les heures et les durées viennent du vrai planificateur :
// si l'horaire change, la page suit. Le texte (quoi, pourquoi) vient de js/method.js.
const MT_ICO = {
  order: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h11M4 17h7"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  say: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/><path d="M12 8.5v3M12 13.8v.2"/></svg>',
  tiles: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/></svg>',
  wall: '<svg viewBox="0 0 24 24"><path d="M3 5h18v14H3zM3 9.7h18M3 14.3h18M9 5v4.7M15 5v4.7M6 9.7v4.6M12 9.7v4.6M18 9.7v4.6M9 14.3V19M15 14.3V19"/></svg>',
  office: '<svg viewBox="0 0 24 24"><path d="M3 11h18M5 11v8M19 11v8M8 11V7h8v4"/></svg>',
};
function methodSteps(k) {
  const M = METHOD[lang()];
  const flows = M.flows[k];
  let items = [];
  try { items = planOf({ shift: k, date: todayISO(), start: SHIFTS[k].start, end: SHIFTS[k].end, lang: lang() }).items.filter((it) => ['task', 'pause', 'meal'].includes(it.kind) && !it.auto && it.id !== 'pointage'); } catch { items = []; }
  const match = items.length === flows.length;
  return flows.map((fl, i) => {
    const it = match ? items[i] : null;
    const rest = Boolean(fl.kind) || (it && it.kind !== 'task');
    return { ...fl, rest, plate: rest ? 'rest' : it ? plateOf(it) : 'g', start: it?.start ?? null, minutes: it?.minutes ?? null };
  });
}
function renderMethod({ animate = true } = {}) {
  const M = METHOD[lang()];
  const k = method.shift;
  $('#methodEyebrow').textContent = CONFIG.gymName || '';
  $('#methodTitle').textContent = M.title;
  const steps = methodSteps(k);
  const timed = steps.every((x) => x.minutes);
  const tStart = toMin(SHIFTS[k].start), tEnd = toMin(SHIFTS[k].end);
  // La barre de la journée : un bloc par étape, large selon sa durée.
  const bar = timed ? `<div class="md-day" role="list">${steps.map((x, i) => `<button type="button" role="listitem" class="md-blk p-${x.plate}" style="flex:${x.minutes}" data-mstep="${i}" aria-label="${esc(M.blockA11y(x.t, f(x.start), x.minutes))}"></button>`).join('')}</div>
    <div class="md-ticks num" aria-hidden="true">${[tStart, ...steps.filter((x) => x.rest).map((x) => x.start), tEnd].map((m) => `<span style="left:${((m - tStart) / (tEnd - tStart)) * 100}%">${nb(f(m))}</span>`).join('')}</div>` : '';
  const used = [...new Set(steps.map((x) => x.plate))];
  const legend = timed ? `<p class="md-legend">${['r', 'b', 'y', 'g', 'w', 'k', 'rest'].filter((p) => used.includes(p)).map((p) => `<span class="lg p-${p}">${esc(M.legend[p])}</span>`).join('')}</p>` : '';
  let n = 0;
  const cards = steps.map((x, i) => {
    if (!x.rest) n++;
    const when = x.start != null ? `<span class="md-when num">${nb(f(x.start))} · ${x.minutes} min</span>` : '';
    return x.rest
      ? `<li class="md-step rest" id="mstep${i}" style="--k:${Math.min(i, 16)}"><span class="md-rest-ico" aria-hidden="true">${x.kind === 'meal' ? HUB_ICO.meal : HUB_ICO.pause}</span><b>${esc(x.t)}</b><span class="md-rest-txt">${md(x.what)}</span>${when}</li>`
      : `<li class="md-step p-${x.plate}" id="mstep${i}" style="--k:${Math.min(i, 16)}">
        <div class="md-top"><span class="md-n num" aria-hidden="true">${n}</span><b>${esc(x.t)}</b>${when}</div>
        <p>${md(x.what)}</p>${x.why ? `<p class="md-why"><em>${esc(M.why)}${lang() === 'en' ? '' : '\u00a0'}:</em> ${md(x.why)}</p>` : ''}</li>`;
  }).join('');
  const ideaIco = [MT_ICO.order, MT_ICO.clock, MT_ICO.say];
  const rotIco = { zone: HUB_ICO.zone, mirror: HUB_ICO.mirror, tiles: MT_ICO.tiles, wall: MT_ICO.wall, office: MT_ICO.office };
  $('#methodBody').innerHTML = `<div class="md-wrap${animate && !reducedMotion() ? ' cascade' : ''}">
    <section class="md-hero">
      <p class="md-lede">${esc(timed ? M.dayLede : M.lede)}</p>
      <div class="segmented md-tabs" role="tablist">${[1, 2].map((s) => `<button type="button" role="tab" data-mshift="${s}" aria-selected="${k === s}">${esc(M.shiftTab[s])} · ${nb(f(toMin(SHIFTS[s].start)))}</button>`).join('')}</div>
      ${bar}${legend}
    </section>
    <section class="md-ideas" aria-label="${esc(M.bigIdea.title)}">${M.bigIdea.lines.map((l, i) => `<p class="md-idea"><span class="md-ico" aria-hidden="true">${ideaIco[i] || MT_ICO.order}</span><span>${md(l)}</span></p>`).join('')}</section>
    <section class="md-sec"><h2>${esc(M.priTitle)}</h2>
      <ol class="md-ladder">${PRIORITY_ORDER[lang()].map((l, i) => `<li style="--i:${i}"><b class="num" aria-hidden="true">${i + 1}</b><span>${md(l)}</span></li>`).join('')}</ol></section>
    <section class="md-sec"><h2>${esc(M.stepsTitle)}</h2><p class="md-sub">${esc(M.flowTitle)} · ${esc(M.shiftTab[k])}</p>
      <ol class="md-steps">${cards}</ol></section>
    <section class="md-sec"><h2>${esc(M.rotTitle)}</h2><p class="md-sub">${esc(M.rotNote)}</p>
      <div class="md-zones">${M.zones.map((z) => `<span class="md-zone z${z.z}"><b>${z.z}</b><small>${esc(z.t)}</small></span>`).join('')}</div>
      <ul class="md-rots">${M.rotations.map((r) => `<li><span class="md-ico" aria-hidden="true">${rotIco[r.k] || HUB_ICO.week}</span><span><b>${esc(r.t)}</b><span>${md(r.text)}</span></span></li>`).join('')}</ul></section>
    <section class="md-sec"><h2>${esc(M.goldTitle)}</h2>
      <ol class="md-gold">${M.gold.map((g, i) => `<li><span class="md-gk num">${i + 1}</span><span>${md(g)}</span></li>`).join('')}</ol></section>
    <section class="md-sec"><h2>${esc(M.doneTitle)}</h2>
      <ul class="md-done">${M.done.map((d) => `<li>${HUB_ICO.check}<span><b>${esc(d.t)}</b><span>${esc(d.text)}</span></span></li>`).join('')}</ul></section>
    <details class="md-moves" data-msec="moves"${method.open.has('moves') ? ' open' : ''}><summary><span><b>${esc(M.movesTitle)}</b><small>${esc(M.moreGestures(TECHNIQUES[lang()].length))}</small></span><span class="mt-chev" aria-hidden="true">${CHEV_R}</span></summary>
      <ul>${TECHNIQUES[lang()].map((x) => `<li>${md(x.text)}</li>`).join('')}</ul></details>
    <section class="mt-more"><h2>${esc(M.moreTitle)}</h2>
      <button type="button" class="hb-tile t-map" data-hub="map">${hubIco('zone')}<span class="hb-tt"><b>${esc(M.mapLink)}</b><small>${esc(M.mapSub)}</small></span></button>
      <button type="button" class="hb-tile t-tips" data-hub="tips">${hubIco('method')}<span class="hb-tt"><b>${esc(M.tipsLink)}</b><small>${esc(M.tipsSub)}</small></span></button></section>
    <p class="mt-source">${esc(M.source)}</p>
    </div>`;
  for (const d of $('#methodBody').querySelectorAll('details')) d.addEventListener('toggle', () => { if (d.open) { method.open.add(d.dataset.msec); sfx('open'); } else method.open.delete(d.dataset.msec); });
}
$('#methodBody').addEventListener('click', (ev) => {
  const blk = ev.target.closest('[data-mstep]');
  if (blk) {
    const card = $(`#mstep${blk.dataset.mstep}`);
    if (!card) return;
    sfx('tick');
    card.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
    card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash');
    return;
  }
  const b = ev.target.closest('[data-mshift]');
  if (!b) return;
  method.shift = Number(b.dataset.mshift);
  sfx('tab');
  renderMethod({ animate: false });
});

// ---------- L'équipe cette semaine (superviseur) ----------
const tw = { week: '', doneOpen: false };
async function openTeamWeek({ keep = false } = {}) {
  paintStatic();
  if (!keep || !tw.week) tw.week = mondayOf(todayISO());
  renderTeamWeek({ animate: !keep });
  show('teamweek');
  await loadTeamView(mondayOf(todayISO()), addDays(mondayOf(todayISO()), 13));
  if (current === 'teamweek') renderTeamWeek({ animate: false });
}
function renderTeamWeek({ animate = true } = {}) {
  const thisWeek = mondayOf(todayISO());
  $('#teamweekEyebrow').textContent = [CONFIG.gymName, weekRange(tw.week)].filter(Boolean).join(' · ');
  const team = (boss.team || []).filter((u) => !u.removed);
  const any = team.some((u) => u.schedule && Object.keys(u.schedule).length);
  // Propriétaire (23 oct.) : pas de jours pâles. En haut, les jours qui restent; les jours déjà
  // passés sont pliés ensemble en bas (« Jours terminés »), chacun en une petite ligne qu'on ouvre.
  const grp = (k, l, row) => `<div class="tw-grp g-${k}"><p class="tw-grp-h">${hubIco(k === 'lead' ? 'shield' : 'team')}<b>${esc(t(k === 'lead' ? 'grpLead' : 'grpEmp'))}</b><em class="num">${l.length}</em></p>${l.length ? halves(l, row) : `<p class="hb-quiet small">${esc(t(k === 'lead' ? 'grpNoLead' : 'grpNoEmp'))}</p>`}</div>`;
  const dayName = (d) => esc(cap(dateOf(d).toLocaleDateString(locale(), { weekday: 'long' })));
  const dayDate = (d) => esc(dateOf(d).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }));
  const dayBody = (d, on) => `${on.lead.length || on.emp.length ? `${grp('lead', on.lead, leadRow)}${grp('emp', on.emp, personRow)}` : `<p class="hb-quiet">${esc(t('twNobody'))}</p>`}${allTasks(d)}`;
  const dates = weekDates(tw.week);
  const ahead = dates.filter((d) => d >= todayISO()), gone = dates.filter((d) => d < todayISO());
  const days = ahead.map((d, i) => {
    const on = peopleOn(d);
    return `<section class="tw-dayc${d === todayISO() ? ' today' : ''}" style="--k:${i}">
      <h3><span>${dayName(d)}</span><small class="num">${dayDate(d)}</small>${d === todayISO() ? `<span class="pill is-live">${esc(t('today'))}</span>` : ''}${holPill(d)}</h3>
      ${dayBody(d, on)}${congeLine(d)}
      ${!isBoss() ? '' : `<div class="tw-acts"><button type="button" class="btn ghost small" data-addperson="${d}">+ ${esc(t('twAddPerson'))}</button><button type="button" class="btn ghost small" data-addtask="${d}">+ ${esc(t('twAddTask'))}</button></div>`}</section>`;
  }).join('');
  const doneDays = gone.map((d) => {
    const on = peopleOn(d), all = [...on.lead, ...on.emp];
    return `<details class="tw-pastday"><summary><span class="tw-pd-check" aria-hidden="true">${HUB_ICO.check}</span><span class="tw-pd-name"><b>${dayName(d)}</b><small class="num">${dayDate(d)}</small></span>
      <span class="tw-pd-avs" aria-hidden="true">${all.slice(0, 4).map(miniAv).join('')}</span><span class="tw-pd-n num">${esc(t('twPeople', all.length))}</span>${CHEV_R}</summary>
      <div class="tw-pd-body">${dayBody(d, on)}</div></details>`;
  }).join('');
  const sections = `${ahead.length ? `<p class="block-label tw-sec">${esc(t('twDaysLeft'))} <span class="num">${ahead.length}</span></p><div class="tw-days${animate && !reducedMotion() ? ' cascade' : ''}">${days}</div>` : ''}
    ${gone.length ? `<details class="tw-done"${tw.doneOpen ? ' open' : ''}><summary><span class="tw-done-ico" aria-hidden="true">${HUB_ICO.check}</span><b>${esc(t('twDaysDone'))}</b><span class="tw-done-n num">${gone.length}</span><span class="tw-done-chips">${gone.map((d) => `<i>${esc(dateOf(d).toLocaleDateString(locale(), { weekday: 'short' }).replace('.', ''))}</i>`).join('')}</span>${CHEV_R}</summary><div class="tw-done-list">${doneDays}</div></details>` : ''}`;
  $('#teamBody').innerHTML = `<p class="page-lede">${esc(t(isBoss() ? 'twLede' : 'twLedeAll'))}</p>
    <div class="segmented tw-tabs" role="tablist">
      <button type="button" role="tab" data-tw="0" aria-selected="${tw.week === thisWeek}">${esc(t('twThis'))}</button>
      <button type="button" role="tab" data-tw="1" aria-selected="${tw.week === addDays(thisWeek, 7)}">${esc(t('twNext'))}</button>
    </div>
    ${!boss.teamLoaded ? '<div class="hi-skel" aria-hidden="true"><i></i><i></i><i></i></div>' : any ? `${sections}<p class="section-note">${esc(t('twHint'))}</p>` : `<div class="folder-empty alive"><span aria-hidden="true">${illustration('dossier')}</span><p>${esc(t('twEmpty'))}</p></div>`}`;
}
document.addEventListener('toggle', (e) => { if (e.target.classList?.contains('tw-done')) tw.doneOpen = e.target.open; }, true);
// Les tâches « tout le monde ce jour-là » d'une journée (les tâches d'une personne sont sur sa ligne).
function allTasks(d) {
  const list = (teamPlan.tasks || []).filter((x) => x.date === d && x.who === '*');
  return list.length ? `<div class="tw-alltasks">${list.map((x) => `<span class="tw-task">${hubIco('misc')}<span><b>${esc(x.title)}</b><small>${esc([x.time && hm(x.time), t('twEveryone'), x.repeat && (x.until ? t('taskUntilShort', dayMonth(x.until)) : t('taskEveryWeek')), x.by].filter(Boolean).join(' · '))}</small></span><button type="button" class="link danger" data-deltask="${esc(x.id)}" data-date="${d}" aria-label="${esc(t('remove'))}">✕</button></span>`).join('')}</div>` : '';
}
const teamUser = (email) => (boss.team || []).find((u) => u.email === email);
const shiftOpts = (cur) => `<div class="qs-opts">${[['off', t('qsOff'), ''], ...PRESETS.map((p) => [p.id, presetName(p.id), `${nb(f(toMin(p.start)))}–${nb(f(toMin(p.end)))}`]), ['custom', t('qsOther'), '']].map(([id, l, sub]) => `<button type="button" class="qs-opt${id === 'off' ? ' off' : ''}" data-dm="${id}" aria-pressed="${cur === id}"><b>${esc(l)}</b>${sub ? `<small class="num">${sub}</small>` : ''}</button>`).join('')}</div>`;
// Changer un seul jour pour un employé (heures ou congé). Il est averti.
function openDayEdit(email, date) {
  const u = teamUser(email); if (!u) return;
  const cur = teamTarget(u, date);
  const ov = teamPlan.overrides?.[email]?.[date];
  let mode = ov?.off ? 'off' : cur ? (PRESETS.find((p) => p.start === cur.start && p.end === cur.end)?.id || 'custom') : 'off';
  let hrs = cur ? { start: cur.start, end: cur.end } : { start: '16:30', end: '23:00' };
  openSheet(`<div class="sheet-head"><p class="eyebrow">${ICON.clock}${esc(t('dayEditEyebrow'))}</p><h2>${esc(`${u.name.split(' ')[0]} · ${cap(dateOf(date).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }))}`)}</h2><p class="lede">${esc(t('dayEditLede'))}</p></div>
    ${shiftOpts(mode)}
    <div class="qs-times" id="deTimes"${mode === 'custom' ? '' : ' hidden'}><span>${esc(t('qsFromShort'))}</span><input type="time" step="900" id="deStart" value="${hrs.start}"><span>${esc(t('qsToShort'))}</span><input type="time" step="900" id="deEnd" value="${hrs.end}"></div>
    ${ov ? `<button type="button" class="btn ghost" id="deClear">${esc(t('dayEditClear'))}</button>` : ''}`, (root) => {
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-dm]'); if (!b) return;
      mode = b.dataset.dm;
      if (mode !== 'off' && mode !== 'custom') { const p = presetOf(mode); hrs = { start: p.start, end: p.end }; }
      for (const o of root.querySelectorAll('[data-dm]')) o.setAttribute('aria-pressed', String(o === b));
      root.querySelector('#deTimes').hidden = mode !== 'custom'; sfx('tap');
    });
    root.querySelector('#deClear')?.addEventListener('click', () => saveDay({ clear: true }));
    $('#deSave').onclick = () => {
      if (mode === 'custom') hrs = { start: root.querySelector('#deStart').value, end: root.querySelector('#deEnd').value };
      saveDay(mode === 'off' ? { off: true } : hrs);
    };
  }, `<button type="button" class="btn primary" id="deSave">${esc(t('dayEditSave'))}</button>`);
  async function saveDay(body, undoing = false) {
    const before = teamPlan.overrides?.[email]?.[date];
    try { await request('plan', { method: 'POST', body: { action: 'override', email, date, ...body } }); }
    catch { toast(t('editServer'), 'muted'); sfx('error'); return; }
    if (!undoing) closeSheet();
    sfx('save');
    if (undoing) toast(t('undone'), 'muted');
    else toast(t('dayEditDone', u.name.split(' ')[0]), 'ok', () => saveDay(before ? (before.off ? { off: true } : { start: before.start, end: before.end }) : { clear: true }, true));
    await refreshTeamPlan(teamPlan.from || mondayOf(todayISO()), teamPlan.to || addDays(mondayOf(todayISO()), 13));
    rerenderBossViews();
  }
}
// Ajouter une tâche spéciale, à une heure : une personne, ou tout le monde ce jour-là.
function openTaskSheet(date, preWho = '') {
  const people = (boss.team || []).filter((u) => !u.removed && !isLeadUser(u)); // les tâches vont aux employés
  let who = preWho || '*';
  let mins = 15;
  let repeat = 'once';
  const working = (boss.team || []).map((u) => teamTarget(u, date) ? u.email : '').filter(Boolean);
  openSheet(`<div class="sheet-head"><p class="eyebrow">${hubIco('misc')}${esc(t('taskEyebrow'))}</p><h2>${esc(cap(dateOf(date).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })))}</h2><p class="lede">${esc(t('taskLede'))}</p></div>
    <label class="field"><span>${esc(t('taskWhat'))}</span><input id="tkTitle" type="text" maxlength="80" placeholder="${esc(t('taskWhatPh'))}"></label>
    <div class="field"><span>${esc(t('taskWhen'))}</span><div class="tk-when"><input id="tkTime" type="time" step="300"><small>${esc(t('taskWhenHint'))}</small></div></div>
    <div class="field"><span>${esc(t('taskHowLong'))}</span><div class="segmented tiny" role="radiogroup">${[10, 15, 30, 45, 60].map((m) => `<button type="button" role="radio" data-tkm="${m}" aria-checked="${m === mins}">${m} min</button>`).join('')}</div></div>
    <div class="field"><span>${esc(t('taskRepeat'))}</span><div class="segmented tiny" role="radiogroup">${[['once', t('taskOnce')], ['weekly', t('taskWeekly', dateOf(date).toLocaleDateString(locale(), { weekday: 'long' }))]].map(([k, l]) => `<button type="button" role="radio" data-tkr="${k}" aria-checked="${k === 'once'}">${esc(l)}</button>`).join('')}</div>
      <div class="tk-until" id="tkUntilBox" hidden><label><span>${esc(t('taskUntil'))}</span><input type="date" id="tkUntil" min="${date}"></label><small>${esc(t('taskUntilHint'))}</small></div></div>
    <div class="field"><span>${esc(t('taskWho'))}</span>
      <div class="tk-who">
        <button type="button" class="tk-person" data-tkw="*" aria-pressed="${who === '*'}"><span class="tw-av">★</span><b>${esc(t('twEveryone'))}</b><small>${esc(t('taskEveryoneSub', working.length))}</small></button>
        ${people.map((u) => `<button type="button" class="tk-person" data-tkw="${esc(u.email)}" aria-pressed="${who === u.email}"><span class="tw-av${u.avatar ? ' has-pic' : ''}">${avatarOf(u, esc((u.name[0] || '?').toUpperCase()))}</span><b>${esc(u.name.split(' ')[0])}</b><small>${esc(working.includes(u.email) ? (() => { const tg = teamTarget(u, date); return `${f(toMin(tg.start))} – ${f(toMin(tg.end))}`; })() : t('twOffThatDay'))}</small></button>`).join('')}
      </div></div>`, (root) => {
    root.addEventListener('click', (e) => {
      const m = e.target.closest('[data-tkm]');
      if (m) { mins = Number(m.dataset.tkm); for (const o of root.querySelectorAll('[data-tkm]')) o.setAttribute('aria-checked', String(o === m)); sfx('tap'); return; }
      const r = e.target.closest('[data-tkr]');
      if (r) { repeat = r.dataset.tkr; for (const o of root.querySelectorAll('[data-tkr]')) o.setAttribute('aria-checked', String(o === r)); root.querySelector('#tkUntilBox').hidden = repeat !== 'weekly'; sfx('tap'); return; }
      const w = e.target.closest('[data-tkw]');
      if (w) { who = w.dataset.tkw; for (const o of root.querySelectorAll('[data-tkw]')) o.setAttribute('aria-pressed', String(o === w)); sfx('tap'); }
    });
    setTimeout(() => root.querySelector('#tkTitle')?.focus({ preventScroll: true }), 350);
    $('#tkSave').onclick = async () => {
      const title = root.querySelector('#tkTitle').value.trim();
      if (!title) { root.querySelector('#tkTitle').focus(); toast(t('taskNeedTitle'), 'muted'); return; }
      let made = null;
      const until = repeat === 'weekly' ? root.querySelector('#tkUntil').value || '' : '';
      try { made = (await request('plan', { method: 'POST', body: { action: 'task', date, title, time: root.querySelector('#tkTime').value || '', minutes: mins, who, ...(repeat === 'weekly' ? { repeat, until } : {}) } })).task; }
      catch (err) { toast(t((err.data?.error || err.message) === 'full' ? 'taskFull' : 'editServer'), 'muted'); sfx('error'); return; }
      closeSheet(); sfx('save');
      toast(t(repeat === 'weekly' ? 'taskAddedWeekly' : 'taskAdded'), 'ok', made?.id ? async () => { try { await request('plan', { method: 'POST', body: { action: 'deltask', date, id: made.id, all: true } }); await refreshTeamPlan(teamPlan.from || mondayOf(todayISO()), teamPlan.to || addDays(mondayOf(todayISO()), 13)); rerenderBossViews(); toast(t('undone'), 'muted'); } catch { toast(t('editServer'), 'muted'); } } : null);
      await refreshTeamPlan(teamPlan.from || mondayOf(todayISO()), teamPlan.to || addDays(mondayOf(todayISO()), 13));
      rerenderBossViews();
    };
  }, `<button type="button" class="btn primary" id="tkSave">${esc(t('taskSave'))}</button>`);
}
// Ajouter quelqu'un un jour où il ne travaille pas : choisir la personne, puis ses heures.
function openAddPerson(date) {
  const off = (boss.team || []).filter((u) => !u.removed && !isLeadUser(u) && !teamTarget(u, date));
  openSheet(`<div class="sheet-head"><h2>${esc(t('addPersonTitle'))}</h2><p class="lede">${esc(cap(dateOf(date).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })))}</p></div>
    <div class="tk-who">${off.map((u) => `<button type="button" class="tk-person" data-ap="${esc(u.email)}"><span class="tw-av${u.avatar ? ' has-pic' : ''}">${avatarOf(u, esc((u.name[0] || '?').toUpperCase()))}</span><b>${esc(u.name.split(' ')[0])}</b><small>${esc(roleName(u.role))}</small></button>`).join('') || `<p class="hb-quiet">${esc(t('addPersonNone'))}</p>`}</div>`, (root) => {
    root.addEventListener('click', (e) => { const b = e.target.closest('[data-ap]'); if (b) { closeSheet(); setTimeout(() => openDayEdit(b.dataset.ap, date), 340); } });
  });
}
// Changer l'horaire de la semaine d'un employé (même écran que « Mon horaire »).
function openTeamSchedule(email) {
  const u = teamUser(email); if (!u) return;
  openQuickSchedule({ target: u });
}
function rerenderBossViews() {
  if (current === 'teamweek') renderTeamWeek({ animate: false });
  if (current === 'todaygym') renderToday({ animate: false });
  if (current === 'hub') renderHub({ animate: false });
  if (current === 'glance' && glanceTarget?.email) { const u = teamUser(glanceTarget.email); const tg = u && teamTarget(u, glanceTarget.date); glanceTarget = tg; if (!tg) { openTeamWeek({ keep: true }); return; } renderGlance(); }
}
document.addEventListener('click', async (ev) => {
  const a = ev.target.closest('[data-addtask], [data-addperson], [data-deltask], [data-gl-act]');
  if (!a || !isBoss()) return;
  if (a.dataset.addtask) { openTaskSheet(a.dataset.addtask); return; }
  if (a.dataset.addperson) { openAddPerson(a.dataset.addperson); return; }
  if (a.dataset.deltask) {
    const date = a.dataset.date, id = a.dataset.deltask;
    const task = (teamPlan.tasks || []).find((x) => x.id === id && x.date === date);
    const refresh = async () => { await refreshTeamPlan(teamPlan.from || mondayOf(todayISO()), teamPlan.to || addDays(mondayOf(todayISO()), 13)); rerenderBossViews(); };
    const del = async (all) => {
      try { await request('plan', { method: 'POST', body: { action: 'deltask', date, id, ...(all ? { all: true } : {}) } }); } catch { toast(t('editServer'), 'muted'); return; }
      await refresh();
      // Annuler : une tâche d'un jour revient telle quelle; une série revient entière; un jour sauté revient.
      const undo = async () => {
        try {
          if (task?.repeat && !all) await request('plan', { method: 'POST', body: { action: 'unskip', date, id } });
          else if (task?.repeat) await request('plan', { method: 'POST', body: { action: 'restoretask', date: task.date, task: { ...task, from: task.date } } });
          else if (task) await request('plan', { method: 'POST', body: { action: 'task', date, title: task.title, time: task.time, minutes: task.minutes, who: task.who } });
          await refresh(); toast(t('undone'), 'muted');
        } catch { toast(t('editServer'), 'muted'); }
      };
      toast(t(all ? 'taskSeriesRemoved' : 'taskRemoved'), 'muted', task ? undo : null);
    };
    if (!task?.repeat) { del(false); return; }
    openSheet(`<div class="sheet-head"><p class="eyebrow">${hubIco('misc')}${esc(t('taskEveryWeek'))}</p><h2>${esc(task.title)}</h2><p class="lede">${esc(t('taskDelWhich'))}</p></div>`, () => {
      $('#tdOne').onclick = () => { closeSheet(); del(false); };
      $('#tdAll').onclick = () => { closeSheet(); del(true); };
    }, `<button type="button" class="btn ghost" id="tdOne">${esc(t('taskDelOne', dayMonth(date)))}</button><button type="button" class="btn primary danger" id="tdAll">${esc(t('taskDelAll'))}</button>`);
    return;
  }
  const g = glanceTarget;
  if (!g?.email) return;
  if (a.dataset.glAct === 'day') openDayEdit(g.email, g.date);
  if (a.dataset.glAct === 'week') openTeamSchedule(g.email);
  if (a.dataset.glAct === 'task') openTaskSheet(g.date, g.email);
});
$('#teamBody').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-tw]');
  if (!b) return;
  tw.week = addDays(mondayOf(todayISO()), 7 * Number(b.dataset.tw));
  sfx('tab');
  renderTeamWeek();
});

// ---------- Ronde 4 : les outils des superviseurs (propriétaire, 25 oct.) ----------
// La fiche d'un employé (photo, horaire, prochain quart, 4 dernières semaines, notes privées,
// « Signaler cet employé »), le coin des superviseurs, les idées des employés, les départs.
// Règle d'or : aider, pas surveiller. Aucun score, aucun classement; l'employé ne voit jamais
// ce qu'un superviseur écrit sur lui.
const NOTE_CATS = ['retard', 'tache', 'securite', 'attitude', 'autre'];
const IDEA_STATUS = ['try', 'later', 'worked'];
const pf = { email: '', notes: [], weeks: null, loading: false };
const coin = { ideas: [], reports: [], former: [], loaded: false };
const shortDay = (iso) => cap(dateOf(iso).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).replace('.', ''));
const ago = (iso) => whenShort(iso);
const firstOf = (name) => String(name || '').split(' ')[0];

async function ensureTeam() {
  if (!boss.teamLoaded || !boss.team?.length || boss.team.some((u) => u.email.startsWith('id:'))) {
    try { boss.team = await listTeam(); boss.teamLoaded = true; } catch { /* hors ligne */ }
  }
  const from = mondayOf(todayISO());
  if (!teamPlan.from || teamPlan.from > from) await refreshTeamPlan(from, addDays(from, 20));
}
// Ouvrir la fiche : d'un toucher sur une personne (Équipe, la semaine, le quart d'un employé).
async function openPerson(email) {
  if (!isBoss() || !email) return;
  if (pf.email !== email) { pf.notes = []; pf.weeks = null; pf.all = false; }
  pf.email = email;
  paintStatic();
  if (!teamUser(email)) $('#personBody').innerHTML = '<div class="hi-skel" aria-hidden="true"><i></i><i></i><i></i></div>';
  else renderPerson();
  show('person');
  await ensureTeam();
  if (!teamUser(email)) { $('#personBody').innerHTML = `<div class="notice bad">${esc(t('pfGone'))}</div>`; return; }
  renderPerson();
  loadPersonData();
}
async function loadPersonData() {
  const email = pf.email;
  const u = teamUser(email);
  const dates = Array.from({ length: 28 }, (_, i) => addDays(todayISO(), -i));
  const [notes, week] = await Promise.all([
    request(`people?email=${encodeURIComponent(email)}`).then((r) => r.notes || []).catch(() => null),
    loadWeek(dates).catch(() => null),
  ]);
  if (pf.email !== email) return;
  if (notes) pf.notes = notes;
  if (week) {
    const isHim = (s) => (u?.uid && s.uid ? s.uid === u.uid : s.name?.toLowerCase() === u?.name?.toLowerCase());
    pf.weeks = dates.flatMap((d) => (week.days[d] || []).filter((s) => !s.open && isHim(s)));
  }
  if (current === 'person') renderPerson();
}
function nextShiftOf(u) {
  for (let i = 0; i < 14; i++) {
    const d = addDays(todayISO(), i);
    const tg = teamTarget(u, d);
    if (!tg) continue;
    if (i === 0 && toMin(tg.end) > toMin(tg.start) && toMin(tg.end) <= new Date().getHours() * 60 + new Date().getMinutes()) continue; // fini pour aujourd'hui
    return tg;
  }
  return null;
}
function renderPerson() {
  const u = teamUser(pf.email);
  if (!u) return;
  const lead = isLeadUser(u);
  const me = u.email === myEmail();
  const mon = mondayOf(todayISO());
  const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  const nx = nextShiftOf(u);
  const strip = days.map((d) => {
    const ov = teamPlan.overrides?.[u.email]?.[d];
    const tg = teamTarget(u, d);
    const label = ov?.off ? t(ov.conge ? 'pfConge' : 'pfOff') : tg ? `${hm(tg.start)}<br>${hm(tg.end)}` : '—';
    return `<li class="pf-day${d === todayISO() ? ' today' : ''}${tg ? ' on' : ''}${ov?.conge ? ' conge' : ''}"><b>${esc(dateOf(d).toLocaleDateString(locale(), { weekday: 'narrow' }))}</b><span class="num">${label}</span></li>`;
  }).join('');
  // Les 4 dernières semaines : ses quarts, un par ligne. Pas de moyenne, pas de comparaison.
  const shifts = pf.weeks;
  const weeksHTML = shifts === null ? '<div class="hi-skel" aria-hidden="true"><i></i><i></i></div>'
    : !shifts.length ? `<p class="hb-quiet">${esc(t('pfNoShifts'))}</p>`
      : `<ul class="pf-shifts${pf.all ? '' : ' short'}">${shifts.slice(0, pf.all ? 40 : 5).map((s, i) => {
        const tk = (s.items || []).filter((x) => x.id !== 'pointage');
        const done = tk.filter((x) => x.status === 'done').length;
        const notDone = tk.filter((x) => x.status === 'notdone').length;
        return `<li><button type="button" class="pf-shift" data-pfshift="${i}"><span class="pf-sd">${esc(shortDay(s.date))}</span><span class="pf-sm"><b>${esc(SHIFTS[s.shift]?.[lang()]?.short || '')}</b><small class="num">${esc(t('pfTasks', done, tk.length))}${notDone ? ` · ${esc(t('pfNotDone', notDone))}` : ''}${s.flags?.length ? ` · ${esc(t('pfFlags', s.flags.length))}` : ''}</small></span>${CHEV_R}</button></li>`;
      }).join('')}</ul>${shifts.length > 5 && !pf.all ? `<button type="button" class="btn ghost pf-more" data-pfact="more">${esc(t('pfMore', shifts.length))}</button>` : ''}`;
  const notes = pf.notes.map((n) => `<li class="pf-note${n.kind === 'report' ? ' report' : ''}">
      ${n.kind === 'report' ? `<span class="pf-cat">${esc(t(`noteCat_${n.cat || 'autre'}`))}</span>` : ''}
      ${n.text ? `<p>${esc(n.text)}</p>` : ''}
      <small>${esc(n.by)} · ${esc(ago(n.at))}</small>
      <button type="button" class="link danger" data-pfdel="${esc(n.id)}" aria-label="${esc(t('remove'))}">✕</button></li>`).join('');
  $('#personBody').innerHTML = `<div class="pf-wrap${reducedMotion() ? '' : ' cascade'}">
    <section class="pf-hero">
      <span class="pf-av${u.avatar ? ' has-pic' : ''}" aria-hidden="true">${avatarOf(u, esc((u.name[0] || '?').toUpperCase()))}</span>
      <div><p class="eyebrow">${esc(roleName(u.role))}</p><h1>${esc(u.name)}</h1>
      <p class="pf-next">${nx ? esc(t('pfNext', nx.date === todayISO() ? t('today') : shortDay(nx.date), `${hm(nx.start)} – ${hm(nx.end)}`)) : esc(t('pfNoNext'))}</p></div>
    </section>
    <section class="d-card pf-week"><div class="d-head"><h2>${esc(t('pfThisWeek'))}</h2>${me || lead ? '' : `<button type="button" class="link" data-pfact="sched">${esc(t('pfEditSched'))}</button>`}</div><ol class="pf-strip">${strip}</ol>
      <div class="pf-acts">
        ${nx ? `<button type="button" class="btn ghost" data-pfact="glance">${HUB_ICO.go}<span>${esc(t('pfSeeShiftShort'))}</span></button>` : ''}
        ${lead ? '' : `<button type="button" class="btn ghost" data-pfact="conge">${HUB_ICO.plan}<span>${esc(t('pfCongeShort'))}</span></button>`}
        ${lead ? '' : `<button type="button" class="btn ghost" data-pfact="task">${HUB_ICO.misc}<span>${esc(t('pfTaskShort'))}</span></button>`}
      </div></section>
    ${lead ? '' : `<section class="d-card"><div class="d-head"><h2>${esc(t('pfLast4'))}</h2></div><p class="section-note">${esc(t('pfLast4Note'))}</p>${weeksHTML}</section>`}
    ${me ? '' : `<section class="d-card pf-private"><div class="d-head"><h2>${esc(t('pfNotes'))}</h2></div>
      <p class="pf-lock">${HUB_ICO.access}<span>${esc(t('pfNotesLock', firstOf(u.name)))}</span></p>
      <div class="pf-add"><textarea id="pfNote" rows="2" maxlength="1000" placeholder="${esc(t('pfNotePh'))}" aria-label="${esc(t('pfNotes'))}"></textarea><button type="button" class="btn ghost" data-pfact="note">${esc(t('pfNoteAdd'))}</button></div>
      ${notes ? `<ul class="pf-notes">${notes}</ul>` : ''}
      <button type="button" class="btn ghost danger-soft pf-report" data-pfact="report">${HUB_ICO.flag}<span>${esc(t('pfReport', firstOf(u.name)))}</span></button></section>
    <section class="pf-access">
      <p class="block-label">${esc(t('pfAccess'))}</p>
      ${session.mode === 'demo' ? '' : `<button type="button" class="acct-row" data-pfact="password">${HUB_ICO.access}<span>${esc(t('newPassword'))}</span>${CHEV_R}</button>`}
      <button type="button" class="acct-row danger" data-pfact="leave"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M9 8l-4 4 4 4M5 12h10"/></svg><span>${esc(t('pfLeave'))}<small>${esc(t('pfLeaveSub'))}</small></span>${CHEV_R}</button>
    </section>`}
  </div>`;
}
$('#personBody').addEventListener('click', async (ev) => {
  const u = teamUser(pf.email);
  if (!u) return;
  const sh = ev.target.closest('[data-pfshift]');
  if (sh) { const s = pf.weeks?.[Number(sh.dataset.pfshift)]; if (s) openReview(summaryReport(s), { from: 'history' }); return; }
  const del = ev.target.closest('[data-pfdel]');
  if (del) {
    const gone = pf.notes.find((n) => n.id === del.dataset.pfdel);
    try { await request('people', { method: 'POST', body: { action: 'del', email: u.email, id: del.dataset.pfdel } }); } catch { toast(t('editServer'), 'muted'); return; }
    pf.notes = pf.notes.filter((n) => n !== gone); renderPerson(); sfx('tap');
    toast(t('noteRemoved'), 'muted', gone ? async () => { try { const r = await request('people', { method: 'POST', body: { action: 'add', email: u.email, kind: gone.kind, cat: gone.cat, text: gone.text } }); pf.notes.unshift(r.note); renderPerson(); toast(t('undone'), 'muted'); } catch { toast(t('editServer'), 'muted'); } } : null);
    return;
  }
  const a = ev.target.closest('[data-pfact]');
  if (!a) return;
  const act = a.dataset.pfact;
  if (act === 'sched') openTeamSchedule(u.email);
  else if (act === 'glance') { const nx = nextShiftOf(u); if (nx) openGlance(nx); }
  else if (act === 'task') openTaskSheet(nextShiftOf(u)?.date || todayISO(), u.email);
  else if (act === 'conge') openCongeSheet(u);
  else if (act === 'more') { pf.all = true; renderPerson(); }
  else if (act === 'note') {
    const box = $('#pfNote'), text = box.value.trim();
    if (!text) { box.focus(); return; }
    a.disabled = true;
    try { const r = await request('people', { method: 'POST', body: { action: 'add', email: u.email, kind: 'note', text } }); pf.notes.unshift(r.note); sfx('save'); renderPerson(); toast(t('noteSaved'), 'ok'); }
    catch { a.disabled = false; toast(t('editServer'), 'muted'); sfx('error'); }
  } else if (act === 'report') openReportPerson(u);
  else if (act === 'password') openPasswordSheet(u);
  else if (act === 'leave') openLeaveSheet(u);
});
// « Signaler cet employé » : une catégorie, quelques mots. Seuls les superviseurs le verront.
function openReportPerson(u) {
  let cat = '';
  openSheet(`<div class="sheet-head"><p class="eyebrow">${HUB_ICO.flag}${esc(t('pfReportEyebrow'))}</p><h2>${esc(t('pfReport', firstOf(u.name)))}</h2><p class="lede">${esc(t('pfReportLede', firstOf(u.name)))}</p></div>
    <div class="reasons pf-cats">${NOTE_CATS.map((k) => `<button type="button" data-ncat="${k}" aria-pressed="false">${esc(t(`noteCat_${k}`))}</button>`).join('')}</div>
    <label class="field"><span>${esc(t('pfReportWhat'))}</span><textarea id="rpText" rows="3" maxlength="1000" placeholder="${esc(t('pfReportPh'))}"></textarea></label>`, (root) => {
    root.addEventListener('click', (e) => { const b = e.target.closest('[data-ncat]'); if (!b) return; cat = b.dataset.ncat === cat ? '' : b.dataset.ncat; for (const o of root.querySelectorAll('[data-ncat]')) o.setAttribute('aria-pressed', String(o.dataset.ncat === cat)); sfx('tap'); });
    $('#rpSave').onclick = async () => {
      const text = root.querySelector('#rpText').value.trim();
      if (!cat && !text) { toast(t('pfReportNeed'), 'muted'); return; }
      let note;
      try { const r = await request('people', { method: 'POST', body: { action: 'add', email: u.email, kind: 'report', cat: cat || 'autre', text } }); note = r.note; pf.notes.unshift(note); }
      catch { toast(t('editServer'), 'muted'); sfx('error'); return; }
      closeSheet(); sfx('save'); coin.loaded = false;
      toast(t('pfReported'), 'ok', async () => { try { await request('people', { method: 'POST', body: { action: 'del', email: u.email, id: note.id } }); pf.notes = pf.notes.filter((n) => n.id !== note.id); if (current === 'person') renderPerson(); toast(t('undone'), 'muted'); } catch { toast(t('editServer'), 'muted'); } });
      if (current === 'person') renderPerson();
    };
  }, `<button type="button" class="btn primary" id="rpSave">${esc(t('pfReportSave'))}</button>`);
}
// Un congé, ajouté par un superviseur : un jour ou plusieurs (du … au …). La personne est avertie.
function openCongeSheet(u) {
  const d0 = todayISO();
  openSheet(`<div class="sheet-head"><p class="eyebrow">${HUB_ICO.plan}${esc(t('congeEyebrow'))}</p><h2>${esc(t('congeTitle', firstOf(u.name)))}</h2><p class="lede">${esc(t('congeLede'))}</p></div>
    <div class="row2"><label class="field"><span>${esc(t('congeFrom'))}</span><input type="date" id="cgFrom" value="${d0}" min="${addDays(d0, -7)}"></label>
    <label class="field"><span>${esc(t('congeTo'))}</span><input type="date" id="cgTo" value="${d0}" min="${d0}"></label></div>`, (root) => {
    const from = root.querySelector('#cgFrom'), to = root.querySelector('#cgTo');
    from.addEventListener('change', () => { to.min = from.value; if (to.value < from.value) to.value = from.value; });
    $('#cgSave').onclick = async () => {
      const a = from.value, b = to.value < a ? a : to.value;
      if (!a) return;
      try { await request('plan', { method: 'POST', body: { action: 'override', email: u.email, date: a, to: b, conge: true } }); }
      catch { toast(t('editServer'), 'muted'); sfx('error'); return; }
      closeSheet(); sfx('save');
      const undo = async () => { try { await request('plan', { method: 'POST', body: { action: 'override', email: u.email, date: a, to: b, clear: true } }); await refreshTeamPlan(teamPlan.from, teamPlan.to); rerenderBossViews(); if (current === 'person') renderPerson(); toast(t('undone'), 'muted'); } catch { toast(t('editServer'), 'muted'); } };
      toast(t('congeDone', firstOf(u.name)), 'ok', undo);
      await refreshTeamPlan(teamPlan.from || mondayOf(todayISO()), teamPlan.to || addDays(mondayOf(todayISO()), 20));
      rerenderBossViews(); if (current === 'person') renderPerson();
    };
  }, `<button type="button" class="btn primary" id="cgSave">${esc(t('congeSave'))}</button>`);
}
function openPasswordSheet(u) {
  openSheet(`<div class="sheet-head"><h2>${esc(t('newPasswordFor', u.name))}</h2><p class="lede">${esc(t('newPasswordLede'))}</p></div>
    <label class="field"><span>${t('password')}</span><input id="npw" type="text" autocomplete="off" minlength="6"></label>`, (root) => {
    const input = root.querySelector('#npw'), ok = $('#npwSave');
    input.addEventListener('input', () => { ok.disabled = input.value.length < 6; });
    ok.onclick = async () => {
      ok.disabled = true;
      try { await teamAction('reset', u.email, { password: input.value }); closeSheet(); toast(t('passwordSet', u.name)); } catch (err) { ok.disabled = false; toast(t(err.status === 0 ? 'errNetwork' : 'errServer'), 'bad'); }
    };
  }, `<button class="btn primary" id="npwSave" disabled>${t('save')}</button>`);
}
// Un départ, sans stress (propriétaire : « ergonomique ») : on dit clairement ce qui arrive, on confirme
// une fois, et on peut annuler tout de suite ou redonner l'accès plus tard (Équipe › Anciens).
function openLeaveSheet(u) {
  openSheet(`<div class="sheet-head"><p class="eyebrow">${esc(t('pfAccess'))}</p><h2>${esc(t('leaveTitle', firstOf(u.name)))}</h2></div>
    <ul class="leave-list">
      <li>${HUB_ICO.access}<span>${esc(t('leave1'))}</span></li>
      <li>${HUB_ICO.mine}<span>${esc(t('leave2'))}</span></li>
      <li>${HUB_ICO.plan}<span>${esc(t('leave3'))}</span></li>
      <li>${HUB_ICO.check}<span>${esc(t('leave4'))}</span></li>
    </ul>`, () => {
    $('#lvGo').onclick = async (e) => {
      const b = e.currentTarget;
      if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = t('leaveSure', firstOf(u.name)); sfx('locked'); return; }
      b.disabled = true;
      try { await teamAction('remove', u.email); } catch (err) { b.disabled = false; toast(t(err.status === 0 ? 'errNetwork' : 'errServer'), 'bad'); return; }
      closeSheet(); sfx('save');
      boss.team = boss.team.filter((x) => x.email !== u.email);
      coin.former = [{ ...u, removedAt: new Date().toISOString(), removedBy: session.user?.name || '' }, ...coin.former];
      boss.tab = 'team';
      toast(t('leaveDone', firstOf(u.name)), 'ok', () => restoreUser(u));
      if (location.hash === '#patron') openBoss(); else location.hash = 'patron';
    };
  }, `<button type="button" class="btn ghost" data-close-sheet>${esc(t('cancel'))}</button><button type="button" class="btn primary danger" id="lvGo">${esc(t('leaveGo'))}</button>`);
}
async function restoreUser(u) {
  try { await teamAction('restore', u.email); } catch { toast(t('editServer'), 'muted'); return; }
  coin.former = coin.former.filter((x) => x.email !== u.email);
  try { boss.team = await listTeam(); } catch { /* ignore */ }
  sfx('save'); toast(t('restored', firstOf(u.name)), 'ok');
  if (current === 'boss') renderBoss({ animate: false });
}

// ---------- Le coin des superviseurs (un onglet de l'Espace superviseur) ----------
async function loadCoin() {
  // (Propriétaire : aider, pas surveiller. Les signalements d'un employé restent sur sa fiche; pas de liste à part.)
  const [ideas, former] = await Promise.all([
    request('ideas').then((r) => r.ideas || []).catch(() => null),
    request('users?former=1').then((r) => r.former || []).catch(() => null),
  ]);
  if (ideas) coin.ideas = ideas;
  if (former) coin.former = former;
  coin.loaded = true;
}
const STATUS_ICO = { try: '↻', later: '⏸', worked: '✓' };
function ideaCard(x) {
  const mine = x.by === session.user?.name;
  const about = x.about?.label ? `<span class="cn-about k-${esc(x.about.kind)}">${x.about.kind === 'task' ? HUB_ICO.check : HUB_ICO.zone}${esc(x.about.label)}</span>` : '';
  const st = x.kind === 'idea' ? `<div class="cn-status" role="group" aria-label="${esc(t('ideaAnswer'))}">${IDEA_STATUS.map((k) => `<button type="button" data-idst="${k}" data-id="${esc(x.id)}" aria-pressed="${x.status === k}" class="k-${k}">${STATUS_ICO[k]} ${esc(t(`idea_${k}`))}</button>`).join('')}</div>${x.statusBy ? `<small class="cn-by">${esc(t('ideaBy', x.statusBy))}</small>` : ''}` : '';
  return `<li class="cn-card${x.kind === 'idea' ? ' idea' : ''}${x.status === 'worked' ? ' worked' : ''}">
    <div class="cn-head"><b>${esc(x.by)}</b><small>${esc(ago(x.at))}</small>${mine || x.kind === 'post' ? `<button type="button" class="link danger" data-iddel="${esc(x.id)}" aria-label="${esc(t('remove'))}">✕</button>` : ''}</div>
    ${about}<p>${esc(x.text)}</p>${st}</li>`;
}
function coinPanel() {
  if (!coin.loaded) return '<div class="hi-skel" aria-hidden="true"><i></i><i></i><i></i></div>';
  const posts = coin.ideas.filter((x) => x.kind === 'post');
  const ideas = coin.ideas.filter((x) => x.kind === 'idea');
  const fresh = ideas.filter((x) => x.status === 'open').length;
  return `<p class="section-note">${esc(t('coinIntro'))}</p>
    <div class="panel cn-compose"><textarea id="cnText" rows="2" maxlength="1500" placeholder="${esc(t('coinPh'))}" aria-label="${esc(t('coinPh'))}"></textarea><button type="button" class="btn primary" data-cnpost>${esc(t('coinPost'))}</button></div>
    <h2 class="cn-h">${esc(t('coinIdeas'))}${fresh ? ` <span class="pill hot num">${fresh}</span>` : ''}</h2>
    <p class="section-note">${esc(t('coinIdeasNote'))}</p>
    ${ideas.length ? `<ul class="cn-list">${ideas.map(ideaCard).join('')}</ul>` : `<p class="hb-quiet">${esc(t('coinNoIdeas'))}</p>`}
    <h2 class="cn-h">${esc(t('coinPosts'))}</h2>
    ${posts.length ? `<ul class="cn-list">${posts.map(ideaCard).join('')}</ul>` : `<p class="hb-quiet">${esc(t('coinNoPosts'))}</p>`}`;
}
// La liste de l'équipe (onglet Équipe) : un toucher ouvre la fiche. Les anciens, plus bas.
function teamPanel() {
  const row = (u) => `<button type="button" class="team-row" data-pfopen="${esc(u.email)}"><span class="tw-av${u.avatar ? ' has-pic' : ''}" aria-hidden="true">${avatarOf(u, esc((u.name[0] || '?').toUpperCase()))}</span>
    <span class="team-who"><b>${esc(u.name)}</b><small>${esc(roleName(u.role))}${u.email === session.user?.email ? ` · ${esc(t('you'))}` : ''}</small></span>${CHEV_R}</button>`;
  const emp = boss.team.filter((u) => !isLeadUser(u)), leads = boss.team.filter(isLeadUser);
  return `${teamWeek()}<p class="section-note">${esc(t('teamTapHint'))}</p>
    <h2 class="cn-h">${esc(t('teamEmployees'))} <span class="num">${emp.length}</span></h2><div class="panel team-list">${emp.map(row).join('') || `<p class="hb-quiet">${esc(t('teamNobody'))}</p>`}</div>
    <h2 class="cn-h">${esc(t('teamLeads'))} <span class="num">${leads.length}</span></h2><div class="panel team-list">${leads.map(row).join('')}</div>
    <details class="d-card former"${coin.former.length ? '' : ' hidden'}><summary><span>${esc(t('formerTitle'))}</span><span class="num">${coin.former.length}</span></summary>
      <p class="section-note">${esc(t('formerNote'))}</p>
      <ul class="former-list">${coin.former.map((u) => `<li><span class="team-who"><b>${esc(u.name)}</b><small>${esc(t('formerWhen', u.removedAt ? shortDay(u.removedAt.slice(0, 10)) : '', u.removedBy || ''))}</small></span><button type="button" class="btn ghost small" data-restore="${esc(u.email)}">${esc(t('formerBack'))}</button></li>`).join('')}</ul>
    </details>`;
}
document.addEventListener('click', async (ev) => {
  const op = ev.target.closest('[data-pfopen]');
  if (op) { openPerson(op.dataset.pfopen); return; }
  if (current !== 'boss') return;
  const rs = ev.target.closest('[data-restore]');
  if (rs) { const u = coin.former.find((x) => x.email === rs.dataset.restore); if (u) { rs.disabled = true; await restoreUser(u); } return; }
  if (ev.target.closest('[data-cnpost]')) {
    const box = $('#cnText'), text = box.value.trim();
    if (!text) { box.focus(); return; }
    let made;
    try { const r = await request('ideas', { method: 'POST', body: { action: 'post', text } }); made = r.idea; coin.ideas.unshift(made); } catch { toast(t('editServer'), 'muted'); sfx('error'); return; }
    sfx('save'); renderBoss({ animate: false });
    toast(t('coinPosted'), 'ok', () => undoPost(made));
    return;
  }
  const st = ev.target.closest('[data-idst]');
  if (st) {
    const it = coin.ideas.find((x) => x.id === st.dataset.id); if (!it) return;
    const before = it.status, next = st.dataset.idst === it.status ? 'open' : st.dataset.idst;
    const set = async (s) => { const r = await request('ideas', { method: 'POST', body: { action: 'status', id: it.id, status: s } }); Object.assign(it, r.idea); renderBoss({ animate: false }); };
    try { await set(next); } catch { toast(t('editServer'), 'muted'); return; }
    sfx(next === 'worked' ? 'save' : 'tap');
    toast(t(next === 'open' ? 'ideaReopened' : `ideaSet_${next}`), next === 'worked' ? 'ok' : 'muted', async () => { try { await set(before); toast(t('undone'), 'muted'); } catch { /* ignore */ } });
    return;
  }
  const del = ev.target.closest('[data-iddel]');
  if (del) {
    const it = coin.ideas.find((x) => x.id === del.dataset.iddel); if (!it) return;
    try { await request('ideas', { method: 'POST', body: { action: 'del', id: it.id } }); } catch { toast(t('editServer'), 'muted'); return; }
    coin.ideas = coin.ideas.filter((x) => x !== it); renderBoss({ animate: false });
    toast(t('coinRemoved'), 'muted', it.kind === 'post' ? async () => { try { const r = await request('ideas', { method: 'POST', body: { action: 'post', text: it.text, about: it.about } }); coin.ideas.unshift(r.idea); renderBoss({ animate: false }); } catch { /* ignore */ } } : null);
  }
});
// « Signaler cette tâche » (superviseur) : depuis la fiche d'une tâche, droit dans le coin.
// Annuler un message qu'on vient de publier dans le coin.
async function undoPost(it) {
  try { await request('ideas', { method: 'POST', body: { action: 'del', id: it.id } }); coin.ideas = coin.ideas.filter((x) => x.id !== it.id); if (current === 'boss') renderBoss({ animate: false }); toast(t('undone'), 'muted'); }
  catch { toast(t('editServer'), 'muted'); }
}
function openReportTask(title) {
  openSheet(`<div class="sheet-head"><p class="eyebrow">${HUB_ICO.flag}${esc(t('rtEyebrow'))}</p><h2>${esc(title)}</h2><p class="lede">${esc(t('rtLede'))}</p></div>
    <label class="field"><span>${esc(t('rtWhat'))}</span><textarea id="rtText" rows="3" maxlength="1500" placeholder="${esc(t('rtPh'))}"></textarea></label>`, (root) => {
    setTimeout(() => root.querySelector('#rtText')?.focus({ preventScroll: true }), 350);
    $('#rtSave').onclick = async () => {
      const text = root.querySelector('#rtText').value.trim();
      if (!text) { root.querySelector('#rtText').focus(); return; }
      let made;
      try { const r = await request('ideas', { method: 'POST', body: { action: 'post', text, about: { kind: 'task', label: title } } }); made = r.idea; coin.ideas.unshift(made); }
      catch { toast(t('editServer'), 'muted'); sfx('error'); return; }
      closeSheet(); sfx('save'); toast(t('rtDone'), 'ok', () => undoPost(made));
    };
  }, `<button type="button" class="btn primary" id="rtSave">${esc(t('rtSave'))}</button>`);
}

// ---------- Les idées des employés (un petit lien sur leur tableau de bord) ----------
async function openIdeas() {
  let mine = [];
  const paint = (root) => {
    const list = root.querySelector('#idList');
    list.innerHTML = mine.length ? mine.map((x) => `<li class="cn-card idea${x.status === 'worked' ? ' worked' : ''}"><p>${esc(x.text)}</p><div class="cn-head"><small>${esc(ago(x.at))}</small>${x.status !== 'open' ? `<span class="id-answer k-${x.status}">${STATUS_ICO[x.status]} ${esc(t(`ideaMine_${x.status}`))}</span>` : `<span class="id-answer">${esc(t('ideaMine_open'))}</span>`}<button type="button" class="link danger" data-iddelmine="${esc(x.id)}" aria-label="${esc(t('remove'))}">✕</button></div></li>`).join('') : '';
    root.querySelector('#idMineHead').hidden = !mine.length;
  };
  openSheet(`<div class="sheet-head"><p class="eyebrow">${HUB_ICO.send}${esc(t('ideaEyebrow'))}</p><h2>${esc(t('ideaTitle'))}</h2><p class="lede">${esc(t('ideaLede'))}</p></div>
    <label class="field"><span>${esc(t('ideaWhat'))}</span><textarea id="idText" rows="3" maxlength="1500" placeholder="${esc(t('ideaPh'))}"></textarea></label>
    <p class="block-label" id="idMineHead" hidden>${esc(t('ideaMine'))}</p><ul class="cn-list" id="idList"></ul>`, (root) => {
    request('ideas').then((r) => { mine = r.ideas || []; if (root.isConnected) paint(root); }).catch(() => {});
    root.addEventListener('click', async (e) => {
      const d = e.target.closest('[data-iddelmine]'); if (!d) return;
      try { await request('ideas', { method: 'POST', body: { action: 'del', id: d.dataset.iddelmine } }); mine = mine.filter((x) => x.id !== d.dataset.iddelmine); paint(root); sfx('tap'); } catch { toast(t('editServer'), 'muted'); }
    });
    $('#idSend').onclick = async () => {
      const box = root.querySelector('#idText'), text = box.value.trim();
      if (!text) { box.focus(); return; }
      try { const r = await request('ideas', { method: 'POST', body: { action: 'suggest', text } }); mine.unshift(r.idea); }
      catch (err) { toast(t(err.status === 429 ? 'ideaLimit' : 'editServer'), 'muted'); sfx('error'); return; }
      box.value = ''; paint(root); sfx('save'); toast(t('ideaSent'), 'ok');
    };
  }, `<button type="button" class="btn primary" id="idSend">${esc(t('ideaSend'))}</button>`);
}

// ---------- Préférences : une page, simple, avec de bons choix par défaut ----------
// Propriétaire : « une page de préférences pour tout ce qu'ils touchent… assez complète, mais très
// facile ». Les choix par défaut sont équilibrés (tout est allumé sauf la nuit; sons à 70 %).
const TEXT_SIZES = [['normal', 1], ['large', 1.15], ['xl', 1.3]];
const textSize = () => prefs.textSize || (prefs.large ? 'large' : 'normal');
let pushInfo = null;
async function openPrefs() {
  paintStatic();
  $('#prefsEyebrow').textContent = session.user?.name || '';
  renderPrefs();
  show('prefs');
  if (session.mode === 'accounts' && !FICTIVE) { try { pushInfo = await request('push'); } catch { pushInfo = null; } if (current === 'prefs') renderPrefs(); }
}
function renderPrefs() {
  const lead = isBoss() && !isRealAdmin();
  const admin = isRealAdmin();
  const sw = (id, label, on, sub = '') => `<button type="button" class="pr-row" id="${id}" role="switch" aria-checked="${Boolean(on)}"><span><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><i class="switch" aria-hidden="true"></i></button>`;
  const SEG_LABEL = { lang: 'language', theme: 'theme', text: 'prTextSize', order: 'listOrder' };
  const seg = (name, cur, opts) => `<div class="segmented tiny" role="radiogroup" aria-label="${esc(t(SEG_LABEL[name] || name))}">${opts.map(([k, l]) => `<button type="button" role="radio" data-pr="${name}" data-v="${k}" aria-checked="${cur === k}">${esc(l)}</button>`).join('')}</div>`;
  const P = pushInfo;
  const kinds = [['remind', t('prRemind'), t('prRemindSub')], ['sched', t('prSched'), t('prSchedSub')], ['task', t('prTask'), t('prTaskSub')], ...(isBoss() ? [['urgent', t('prUrgent'), t('prUrgentSub')], ['weekly', t('prWeekly'), t('prWeeklySub')]] : [])];
  const vol = Math.round((prefs.volume ?? 0.7) * 100);
  $('#prefsBody').innerHTML = `<div class="pr-wrap${reducedMotion() ? '' : ' cascade'}">
    ${isBoss() && !session.user?.visitor ? `<section class="d-card pr-role"><div class="d-head"><h2>${esc(t('prRole'))}</h2></div>
      ${admin ? sw('prAdminWork', t('adminWork'), session.user?.workMode, t(session.user?.workMode ? 'adminWorkOn' : 'adminWorkOff')) : sw('prWork', t('prWorkAs'), prefs.workAsEmp, t(prefs.workAsEmp ? 'prWorkOn' : 'prWorkOff'))}
    </section>` : ''}
    <section class="d-card"><div class="d-head"><h2>${esc(t('prProfile'))}</h2></div>
      <button type="button" class="acct-row" data-pract="pic"><span class="pr-pic${session.user?.avatar ? ' has-pic' : ''}" aria-hidden="true">${avatarOf(session.user || {}, esc((session.user?.name?.[0] || '?').toUpperCase()))}</span><span>${esc(t('picChange'))}</span>${CHEV_R}</button>
      <button type="button" class="acct-row" data-pract="sched">${ICON.clock}<span>${esc(t('schedTitle'))}</span>${CHEV_R}</button>
    </section>
    <section class="d-card"><div class="d-head"><h2>${esc(t('prNotify'))}</h2></div>
      ${P ? `${kinds.map(([k, l, s]) => sw(`prN-${k}`, l, P[k] !== false, s)).join('')}${sw('prN-quiet', t('prQuiet'), P.quiet !== false, t('prQuietSub'))}
        <button type="button" class="acct-row" data-pract="device">${HUB_ICO.send}<span>${esc(t('prDevice'))}<small>${esc(t(P.devices ? 'prDeviceOn' : 'prDeviceOff', P.devices))}</small></span>${CHEV_R}</button>`
      : `<p class="section-note">${esc(t(FICTIVE ? 'prNotifyFict' : session.mode === 'accounts' ? 'prNotifyLoading' : 'prNotifyNone'))}</p>`}
    </section>
    <section class="d-card"><div class="d-head"><h2>${esc(t('prDisplay'))}</h2></div>
      <div class="pr-line"><span>${esc(t('language'))}</span>${seg('lang', lang(), [['fr', 'Français'], ['en', 'English']])}</div>
      <div class="pr-line"><span>${esc(t('theme'))}</span>${seg('theme', themePref(), ['light', 'dark', 'auto'].map((k) => [k, t(`theme_${k}`)]))}</div>
      <div class="pr-line"><span>${esc(t('prTextSize'))}</span>${seg('text', textSize(), TEXT_SIZES.map(([k]) => [k, t(`prText_${k}`)]))}</div>
      ${!bossWatching() ? `<div class="pr-line"><span>${esc(t('listOrder'))}</span>${seg('order', prefs.listView || 'time', [['time', t('byTime')], ['zone', t('byZone')]])}</div>` : ''}
    </section>
    <section class="d-card"><div class="d-head"><h2>${esc(t('prSound'))}</h2></div>
      ${sw('prCalm', t('prCalm'), prefs.calm, t('prCalmSub'))}
      ${sw('prSoundOn', t('sounds'), prefs.sound !== false && !prefs.calm, t('prSoundSub'))}
      <label class="pr-vol${prefs.sound === false || prefs.calm ? ' off' : ''}"><span>${esc(t('prVolume'))}</span><input type="range" id="prVol" min="10" max="100" step="10" value="${vol}" aria-valuetext="${vol} %"><b class="num" id="prVolN">${vol} %</b></label>
      ${navigator.audioSession ? sw('prSilent', t('soundSilent'), prefs.soundSilent) : ''}
    </section>
    <section class="d-card"><div class="d-head"><h2>${esc(t('prMore'))}</h2></div>
      <button type="button" class="acct-row" data-pract="tour"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17h.01"/></svg><span>${esc(t('tourRow'))}</span>${CHEV_R}</button>
      ${FICTIVE ? '' : `<button type="button" class="acct-row" data-pract="train">${TRAIN_ICO}<span>${esc(t('trainRow'))}<small>${esc(t('trainRowSub'))}</small></span>${CHEV_R}</button>`}
      <button type="button" class="acct-row" data-pract="privacy">${PRIV_ICO}<span>${esc(t('privRow'))}</span>${CHEV_R}</button>
      ${session.user && !session.user.visitor ? `<button type="button" class="acct-row" data-pract="account">${HUB_ICO.access}<span>${esc(t('account'))}</span>${CHEV_R}</button>` : ''}
    </section>
    <p class="section-note pr-defaults">${esc(t('prDefaults'))}</p>
  </div>`;
}
$('#prefsBody').addEventListener('click', async (ev) => {
  const s = ev.target.closest('[data-pr]');
  if (s) {
    const v = s.dataset.v, k = s.dataset.pr;
    for (const o of s.parentElement.querySelectorAll('[data-pr]')) o.setAttribute('aria-checked', String(o === s));
    if (k === 'lang') { setLang(v); renderPrefs(); }
    else if (k === 'theme') setTheme(v, s);
    else if (k === 'text') setTextSize(v);
    else if (k === 'order') { prefs.listView = v; savePrefs(); if (state) { state.view = v; save(); } sfx('tap'); }
    return;
  }
  const r = ev.target.closest('.pr-row');
  if (r) {
    const on = r.getAttribute('aria-checked') !== 'true';
    if (r.id.startsWith('prN-')) {
      const key = r.id.slice(4);
      r.setAttribute('aria-checked', String(on)); sfx('tap');
      try { await request('push', { method: 'POST', body: { action: 'prefs', [key]: on, lang: lang() } }); pushInfo[key] = on; }
      catch { r.setAttribute('aria-checked', String(!on)); toast(t('notifyFail'), 'muted'); }
      return;
    }
    if (r.id === 'prWork') { prefs.workAsEmp = on; savePrefs(); sfx('toggle'); paintStatic(); toast(t(on ? 'prWorkOn' : 'prWorkOff')); renderPrefs(); return; }
    if (r.id === 'prAdminWork') {
      r.disabled = true;
      try { await updateMe('workmode', { on }); prefs.workAsEmp = on; savePrefs(); sfx('toggle'); toast(t(on ? 'adminWorkOn' : 'adminWorkOff')); paintStatic(); renderPrefs(); }
      catch { r.disabled = false; toast(t('editServer'), 'muted'); sfx('error'); }
      return;
    }
    if (r.id === 'prCalm') { setCalm(on); renderPrefs(); return; }
    if (r.id === 'prSoundOn') { if (prefs.calm && on) setCalm(false); prefs.sound = on; savePrefs(); paintStatic(); if (on) clank('step'); renderPrefs(); return; }
    if (r.id === 'prSilent') { prefs.soundSilent = on; savePrefs(); applyAudioSession(); r.setAttribute('aria-checked', String(on)); sfx('tap'); }
    return;
  }
  const a = ev.target.closest('[data-pract]');
  if (!a) return;
  const k = a.dataset.pract;
  if (k === 'pic') openAvatarPicker();
  else if (k === 'sched') openScheduleSheet();
  else if (k === 'device') openNotify();
  else if (k === 'account') openAccount();
  else if (k === 'tour') startTour();
  else if (k === 'train') openFictive(isBoss() && !prefs.workAsEmp ? 'boss' : 'employee');
  else if (k === 'privacy') openPrivacy();
});
// ---------- Ta vie privée (ronde 9, Q96) : en mots simples, seulement ce que l'app fait vraiment ----------
const TRAIN_ICO = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9l9-5 9 5-9 5z"/><path d="M7 11.5V16c1.5 1.4 3.2 2 5 2s3.5-.6 5-2v-4.5M21 9v5"/></svg>';
const PRIV_ICO = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><rect x="9" y="10.5" width="6" height="5" rx="1"/><path d="M10.5 10.5V9a1.5 1.5 0 0 1 3 0v1.5"/></svg>';
function openPrivacy() {
  const part = (k) => `<h3 class="priv-h">${esc(t(`priv${k}T`))}</h3><ul class="priv-list">${(t(`priv${k}`) || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  openSheet(`<div class="sheet-head priv-head">${PRIV_ICO}<h2>${esc(t('privTitle'))}</h2><p class="lede">${esc(t('privLede'))}</p></div>
    <div class="priv" tabindex="0" aria-label="${esc(t('privTitle'))}">${['Kept', 'See', 'Never', 'Phone', 'More'].map(part).join('')}<p class="section-note">${esc(t('privAsk'))}</p></div>`);
}
$('#prefsBody').addEventListener('input', (ev) => {
  if (ev.target.id !== 'prVol') return;
  const v = Number(ev.target.value) / 100;
  prefs.volume = v; savePrefs(); setVolume(v);
  $('#prVolN').textContent = `${Math.round(v * 100)} %`;
  ev.target.setAttribute('aria-valuetext', `${Math.round(v * 100)} %`);
});
$('#prefsBody').addEventListener('change', (ev) => { if (ev.target.id === 'prVol') sfx('check', { level: 0.6 }); });
function setTextSize(k) {
  prefs.textSize = k; prefs.large = k !== 'normal'; savePrefs();
  document.documentElement.classList.toggle('large', prefs.large);
  applyTextSize(); sfx('tap');
}
// Mode calme (propriétaire : « un titre clair sur ce que ça fait ») : pas de sons, presque pas d'animations.
function setCalm(on) {
  prefs.calm = on; savePrefs();
  document.documentElement.classList.toggle('calm-mode', on);
  paintStatic();
  toast(t(on ? 'calmOn' : 'calmOff'), 'muted');
}
document.documentElement.classList.toggle('calm-mode', Boolean(prefs.calm));
setVolume(prefs.volume ?? 0.7);

// ---------- Ronde 5 : congés, échanges de quarts, jours fériés ----------
// Propriétaire : l'employé marque ses congés dans Mon horaire (Q43); il peut offrir un quart à un
// collègue : dès que quelqu'un accepte, c'est fait et les superviseurs sont avertis (C4). Les jours
// fériés du Québec ont un avis spécial (Q49), calculés dans js/holidays.js (pas besoin d'internet).
const HOL_ICO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h11l-2.5 4L16 12H5"/></svg>';
const holi = (d) => holidayOf(d, lang());
// Un avis pour le prochain jour férié (aujourd'hui à 6 jours plus loin), ou rien.
function holidayNotice(from = todayISO(), days = 6) {
  const h = holidayBetween(from, addDays(from, days), lang());
  if (!h) return '';
  const when = h.date === todayISO() ? t('today') : cap(dayWord(h.date));
  return `<section class="hol-note" role="note"><span class="hol-ico">${HOL_ICO}</span><span><b>${esc(t('holTitle', h.name))}</b><small>${esc([`${when}${h.date > addDays(todayISO(), 1) ? ` · ${dayMonth(h.date)}` : ''}`, t(bossWatching() ? 'holSubBoss' : 'holSubEmp')].join(' · '))}${h.easter ? ` ${esc(t('holEaster'))}` : ''}</small></span></section>`;
}
const holPill = (d) => { const h = holi(d); return h ? `<span class="pill hol-pill" title="${esc(h.name)}">${HOL_ICO}${esc(t('holShort'))}</span>` : ''; };

// Mes congés (à partir d'aujourd'hui), regroupés en périodes : [{ from, to, self, by }]
function myCongeRanges() {
  const days = Object.entries(extras.overrides || {}).filter(([d, v]) => d >= todayISO() && v.off && v.conge).sort(([a], [b]) => a.localeCompare(b));
  const out = [];
  for (const [d, v] of days) {
    const last = out.at(-1);
    if (last && addDays(last.to, 1) === d && last.self === Boolean(v.self) && last.by === (v.by || '')) last.to = d;
    else out.push({ from: d, to: d, self: Boolean(v.self), by: v.by || '' });
  }
  return out;
}
const rangeText = (r) => (r.from === r.to ? longDay(r.from) : t('rangeFromTo', dayMonth(r.from), dayMonth(r.to)));
async function saveOwnConge(from, to, { clear = false, quiet = false } = {}) {
  const r = await request('plan', { method: 'POST', body: { action: 'conge', date: from, to, ...(clear ? { clear: true } : {}), ...(quiet ? { quiet: true } : {}) } });
  if (r?.overrides) { extras = { ...extras, overrides: { ...Object.fromEntries(Object.entries(extras.overrides || {}).filter(([d]) => d < todayISO())), ...r.overrides } }; write(EXTRAS, extras); }
  refreshScheduleStatus();
  rerenderMine();
}
function rerenderMine() {
  if (current === 'plan') renderPlan({ animate: false });
  if (current === 'hub') renderHub({ animate: false });
  if (current === 'auth') paintFront();
  if (current === 'teamweek') renderTeamWeek({ animate: false });
}
function openOwnConge(pre = '') {
  const tdy = mySched(todayISO());
  const overToday = !tdy || toMin(tdy.end) <= new Date().getHours() * 60 + new Date().getMinutes();
  const d0 = pre || (overToday ? addDays(todayISO(), 1) : todayISO());
  openSheet(`<div class="sheet-head"><p class="eyebrow">${HUB_ICO.plan}${esc(t('congeEyebrow'))}</p><h2>${esc(t('myCongeTitle'))}</h2><p class="lede">${esc(t('myCongeLede'))}</p></div>
    <div class="row2"><label class="field"><span>${esc(t('congeFrom'))}</span><input type="date" id="ocFrom" value="${d0}" min="${todayISO()}"></label>
    <label class="field"><span>${esc(t('congeTo'))}</span><input type="date" id="ocTo" value="${d0}" min="${d0}"></label></div>
    <p class="section-note" id="ocNote"></p>`, (root) => {
    const from = root.querySelector('#ocFrom'), to = root.querySelector('#ocTo'), note = root.querySelector('#ocNote');
    const paint = () => {
      if (to.value < from.value) to.value = from.value;
      to.min = from.value;
      let n = 0; for (let d = from.value; d && d <= to.value && n < 70; d = addDays(d, 1)) if (mySched(d) && !(d === todayISO() && overToday)) n += 1;
      note.textContent = from.value ? t(n ? 'myCongeShifts' : 'myCongeNoShift', n) : '';
    };
    paint();
    from.addEventListener('change', paint); to.addEventListener('change', paint);
    $('#ocSave').onclick = async () => {
      const a = from.value, b = to.value < a ? a : to.value;
      if (!a) return;
      const had = new Set(Object.entries(extras.overrides || {}).filter(([, v]) => v.off && v.conge).map(([d]) => d));
      try { await saveOwnConge(a, b); } catch (err) { const e = err.data?.error || err.message; toast(e === 'swapped' ? t('myCongeSwapped', dayWord(err.data?.day || a).toLowerCase()) : t('editServer'), 'muted'); sfx('error'); return; }
      closeSheet(); sfx('save');
      // Annuler n'enlève que les jours que ce congé a ajoutés (pas ceux qui étaient déjà en congé).
      const added = []; for (let d = a; d <= b && added.length < 70; d = addDays(d, 1)) if (!had.has(d)) added.push(d);
      const runs = []; for (const d of added) { const last = runs.at(-1); if (last && addDays(last[1], 1) === d) last[1] = d; else runs.push([d, d]); }
      toast(t('myCongeDone'), 'ok', async () => { try { for (const [x, y] of runs) await saveOwnConge(x, y, { clear: true }); toast(t('undone'), 'muted'); } catch { toast(t('editServer'), 'muted'); } });
    };
  }, `<button type="button" class="btn primary" id="ocSave">${esc(t('congeSave'))}</button>`);
}

// Les échanges : ce qu'on m'offre, ce que j'ai offert.
const swp = { list: [], loaded: false };
async function loadSwaps() {
  if (session.mode !== 'accounts' || !session.token || prefs.simNew || prefs.simShift || isVisitor()) return;
  try {
    const r = await request('swaps');
    const next = r.swaps || [];
    const changed = JSON.stringify(next) !== JSON.stringify(swp.list);
    swp.list = next; swp.loaded = true;
    if (changed) { if (current === 'hub' && !bossWatching()) renderHub({ animate: false }); if (current === 'plan') renderPlan({ animate: false }); }
  } catch { /* serveur pas à jour ou hors ligne */ }
}
const swWhen = (s) => `${cap(dayWord(s.date))}${s.date > addDays(todayISO(), 1) ? ` · ${dayMonth(s.date)}` : ''} · ${hm(s.start)} – ${hm(s.end)}`;
// Sur le tableau de bord et dans Mon horaire : « Léa cherche quelqu'un ».
function swapOffers() {
  const mine = swp.list.filter((s) => s.forMe);
  return mine.map((s) => `<section class="sw-card for-me" data-swid="${esc(s.id)}">
      <p class="sw-eyebrow">${HUB_ICO.team}<span>${esc(t(s.all ? 'swAskAll' : 'swAskYou', s.fromName))}</span></p>
      <p class="sw-when num">${esc(swWhen(s))}</p>
      <div class="sw-acts"><button type="button" class="btn primary small" data-swacc="${esc(s.id)}">${esc(t('swTake'))}</button><button type="button" class="btn ghost small" data-swno="${esc(s.id)}">${esc(t('swNo'))}</button></div></section>`).join('');
}
function mySwapRows() {
  const list = swp.list.filter((s) => (s.mine || s.took) && s.status !== 'cancel' && s.status !== 'expired' && s.date >= todayISO());
  if (!list.length) return '';
  const st = (s) => (s.took ? t('swYouTook', s.fromName) : s.status === 'done' ? t('swTakenBy', s.takerName) : s.status === 'no' ? t('swDeclined', s.toName) : s.all ? t('swWaitingAll') : t('swWaiting', s.toName));
  return `<div class="sw-mine">${list.map((s) => `<div class="sw-row s-${s.status}${s.took ? ' took' : ''}"><span class="sw-dot" aria-hidden="true"></span><span><b class="num">${esc(swWhen(s))}</b><small>${esc(st(s))}</small></span>${s.mine && s.status === 'open' ? `<button type="button" class="link" data-swcancel="${esc(s.id)}" aria-label="${esc(`${t('swCancel')} · ${swWhen(s)}`)}">${esc(t('swCancel'))}</button>` : ''}${s.took && Date.now() - Date.parse(s.doneAt || 0) < 15 * 6e4 ? `<button type="button" class="link" data-swundo="${esc(s.id)}" aria-label="${esc(`${t('undo')} · ${swWhen(s)}`)}">${esc(t('undo'))}</button>` : ''}</div>`).join('')}</div>`;
}
async function swapAction(action, id, extra = {}) {
  const r = await request('swaps', { method: 'POST', body: { action, id, ...extra } });
  await Promise.all([loadSwaps(), refreshExtras()]);
  return r;
}
async function openSwapAsk() {
  const shifts = upcomingShifts('', 6).filter((p) => p.date <= addDays(todayISO(), 27) && !(p.date === todayISO() && state?.date === p.date));
  if (!shifts.length) { toast(t('swNoShift'), 'muted'); return; }
  let date = shifts[0].date, to = '*';
  await loadTeamView(todayISO(), addDays(todayISO(), 27));
  const people = (d) => (boss.team || []).filter((u) => !u.removed && u.email !== myEmail() && !isLeadUser(u) && !teamTarget(u, d));
  const pick = (d) => `<div class="sw-people" role="radiogroup" aria-label="${esc(t('swWho'))}">
      <button type="button" class="sw-person all" role="radio" data-swto="*" aria-checked="${to === '*'}"><span class="tw-av mini">${HUB_ICO.team}</span><span><b>${esc(t('swEveryone'))}</b><small>${esc(t('swEveryoneSub'))}</small></span></button>
      ${people(d).map((u) => `<button type="button" class="sw-person" role="radio" data-swto="${esc(u.email.replace(/^id:/, ''))}" aria-checked="${to === u.email.replace(/^id:/, '')}"><span class="tw-av mini${u.avatar ? ' has-pic' : ''}">${avatarOf({ avatar: u.avatar }, esc((u.name[0] || '?').toUpperCase()))}</span><span><b>${esc(firstOf(u.name))}</b><small>${esc(t('swFree'))}</small></span></button>`).join('')}
    </div>`;
  openSheet(`<div class="sheet-head"><p class="eyebrow">${HUB_ICO.team}${esc(t('swEyebrow'))}</p><h2>${esc(t('swAskTitle'))}</h2><p class="lede">${esc(t('swAskLede'))}</p></div>
    <p class="block-label">${esc(t('swWhich'))}</p>
    <div class="sw-shifts" role="radiogroup" aria-label="${esc(t('swWhich'))}">${shifts.map((p) => `<button type="button" class="sw-shift" role="radio" data-swday="${p.date}" aria-checked="${p.date === date}">${dDate(p.date)}<span><b class="num">${hm(p.start)} – ${hm(p.end)}</b><small>${esc(cap(dayWord(p.date)))}</small></span></button>`).join('')}</div>
    <p class="block-label">${esc(t('swWho'))}</p><div id="swPick">${pick(date)}</div>`, (root) => {
    root.addEventListener('click', (e) => {
      const d = e.target.closest('[data-swday]');
      if (d) { date = d.dataset.swday; to = '*'; for (const b of root.querySelectorAll('[data-swday]')) b.setAttribute('aria-checked', String(b === d)); root.querySelector('#swPick').innerHTML = pick(date); sfx('tap'); return; }
      const p = e.target.closest('[data-swto]');
      if (p) { to = p.dataset.swto; for (const b of root.querySelectorAll('[data-swto]')) b.setAttribute('aria-checked', String(b === p)); sfx('tap'); }
    });
    $('#swSend').onclick = async () => {
      let r;
      try { r = await request('swaps', { method: 'POST', body: { action: 'ask', date, to } }); }
      catch (err) { toast(t(err.status === 409 ? 'swDup' : 'editServer'), 'muted'); sfx('error'); return; }
      closeSheet(); sfx('send');
      await loadSwaps(); rerenderMine();
      toast(t('swSent'), 'ok', async () => { try { await swapAction('cancel', r.swap.id); rerenderMine(); toast(t('undone'), 'muted'); } catch { toast(t('editServer'), 'muted'); } });
    };
  }, `<button type="button" class="btn primary" id="swSend">${esc(t('swSend'))}</button>`);
}
document.addEventListener('click', async (e) => {
  const acc = e.target.closest('[data-swacc]'), no = e.target.closest('[data-swno]'), cancel = e.target.closest('[data-swcancel]'), undo = e.target.closest('[data-swundo]');
  const conge = e.target.closest('[data-mycg]'), uncg = e.target.closest('[data-uncg]'), ask = e.target.closest('[data-swask]');
  if (!(acc || no || cancel || undo || conge || uncg || ask)) return;
  if (conge) { openOwnConge(); return; }
  if (ask) { openSwapAsk(); return; }
  if (uncg) {
    const [a, b] = uncg.dataset.uncg.split('|');
    try { await saveOwnConge(a, b, { clear: true }); } catch { toast(t('editServer'), 'muted'); return; }
    sfx('toggle');
    toast(t('myCongeRemoved'), 'ok', async () => { try { await saveOwnConge(a, b, { quiet: true }); toast(t('undone'), 'muted'); } catch { toast(t('editServer'), 'muted'); } });
    return;
  }
  const btn = acc || no || cancel || undo;
  if (btn.disabled) return;
  btn.disabled = true; // un double toucher n'envoie qu'une fois
  const id = btn.dataset[acc ? 'swacc' : no ? 'swno' : cancel ? 'swcancel' : 'swundo'];
  const s = swp.list.find((x) => x.id === id);
  try {
    if (acc) {
      await swapAction('accept', id);
      sfx('save'); rerenderMine();
      toast(t('swTook', s?.fromName || ''), 'ok', async () => { try { await swapAction('undo', id); rerenderMine(); toast(t('undone'), 'muted'); } catch { toast(t('editServer'), 'muted'); } });
    } else if (no) {
      await swapAction('decline', id); sfx('toggle'); rerenderMine(); toast(t('swNoDone'), 'muted');
    } else if (cancel) {
      await swapAction('cancel', id); sfx('toggle'); rerenderMine();
      toast(t('swCancelled'), 'ok', async () => { try { await swapAction('reopen', id); rerenderMine(); toast(t('undone'), 'muted'); } catch { toast(t('editServer'), 'muted'); } });
    } else {
      await swapAction('undo', id); rerenderMine(); toast(t('undone'), 'muted');
    }
  } catch (err) {
    btn.disabled = false;
    toast(t(err.status === 409 ? ((err.data?.error || err.message) === 'busy' ? 'swBusy' : (err.data?.error || err.message) === 'gone' ? 'swGone' : (err.data?.error || err.message) === 'changed' ? 'swChanged' : 'swState') : 'editServer'), 'muted'); sfx('error');
    loadSwaps();
  }
});
// Qui est en congé ce jour-là (superviseurs et employés le voient dans la semaine de l'équipe).
function congeLine(d) {
  const names = Object.entries(teamPlan.overrides || {}).filter(([, ov]) => ov?.[d]?.off && ov[d].conge).map(([email]) => (boss.team || []).find((u) => u.email === email && !u.removed)).filter(Boolean).map((u) => firstOf(u.name));
  return names.length ? `<p class="cg-line">${HUB_ICO.plan}<span><b>${esc(t('congeOnDay'))}</b> ${esc(names.join(', '))}</span></p>` : '';
}
// Mon horaire : les cartes Congés et Échanges (employés).
function planExtras() {
  const ranges = myCongeRanges();
  const cg = `<section class="d-card plan-off"><div class="d-head"><h2>${hubIco('plan')}${esc(t('myCongeCard'))}</h2></div>
    <p>${esc(t('myCongeText'))}</p>
    ${ranges.length ? `<div class="cg-list">${ranges.map((r) => `<div class="cg-row"><span><b>${esc(rangeText(r))}</b><small>${esc(r.self ? t('myCongeMine') : t('myCongeBy', r.by))}</small></span>${r.self ? `<button type="button" class="link danger" data-uncg="${r.from}|${r.to}" aria-label="${esc(`${t('remove')} · ${rangeText(r)}`)}">${esc(t('remove'))}</button>` : ''}</div>`).join('')}</div>` : ''}
    <button type="button" class="btn ghost" data-mycg>${esc(t('myCongeBtn'))}</button></section>`;
  const sw = `<section class="d-card plan-swap"><div class="d-head"><h2>${hubIco('team')}${esc(t('swCard'))}</h2></div>
    <p>${esc(t('swCardText'))}</p>${swapOffers()}${mySwapRows()}
    <button type="button" class="btn ghost" data-swask>${esc(t('swAskBtn'))}</button></section>`;
  return cg + sw;
}

// ---------- Les actions du tableau de bord ----------
document.addEventListener('click', (ev) => {
  const g = ev.target.closest('[data-glance]');
  if (g) { try { openGlance(JSON.parse(g.dataset.glance)); } catch { /* ignore */ } return; }
  const b = ev.target.closest('[data-hub]');
  if (!b) return;
  const k = b.dataset.hub;
  if (k === 'tasks') { openChecklist(); return; }
  if (k === 'finish') { openFinish(); return; }
  if (k === 'start') {
    const tg = glanceTarget && current === 'glance' ? glanceTarget : myShiftTarget();
    if (tg && !tg.ready && current !== 'glance') { openGlance(tg); return; } // trop tôt : on regarde le quart à venir
    if (state?.date) { openChecklist(); return; }
    if (tg) startScheduled(tg);
    return;
  }
  if (k === 'sched') { openScheduleSheet(); return; }
  if (k === 'glance') { openGlance(myShiftTarget()); return; }
  if (k === 'mine') { openMine(); return; }
  if (k === 'plan') { openPlan(); return; }
  if (k === 'flag') { openFlag(); return; }
  if (k === 'method') { openMethod(); return; }
  if (k === 'supplies') { openSupplies(); return; }
  if (k === 'clean') { openClean(); return; }
  if (k === 'idea') { openIdeas(); return; }
  if (k === 'teamweek') { openTeamWeek(); return; }
  if (k === 'myhours') { openQuickSchedule(); return; }
  if (k === 'reports') { if (location.hash === '#historique') openHistory({ team: true }); else location.hash = 'historique'; return; }
  if (k === 'problems' || k === 'access') {
    boss.tab = k === 'access' ? 'team' : 'problems';
    if (location.hash === '#patron') openBoss(); else location.hash = 'patron';
    return;
  }
  if (k === 'custom') {
    if (!state?.date) { const nx = nextShift(); if (!nx) { openScheduleSheet(); return; } startScheduled(nx); }
    setTimeout(() => openCustomize(), 380);
    return;
  }
  if (k === 'map' || k === 'tips') {
    ap.modeSet = true;
    if (k === 'tips') { ap.mode = 'tips'; ap.tab = 'tips'; } else { ap.mode = 'overview'; ap.tab = 'day'; }
    openApercu();
  }
});
$('#hubDoor').addEventListener('click', () => goFront());
// Le compte à rebours de la grande carte avance tout seul.
setInterval(() => { if (!document.hidden && current === 'hub' && !bossWatching()) renderHub({ animate: false }); }, 30000);

// ---------- Navigation ----------
document.addEventListener('click', (ev) => {
  const go = ev.target.closest('[data-go]');
  if (!go) return;
  if (go.dataset.go === 'hub') { if (accounts() && !session.user) goFront(); else openHub({ keep: true }); return; } // sans compte (La méthode partagée) : la page d'entrée
  if (go.dataset.go === 'mine') { openMine({ keep: true }); return; }
  if (go.dataset.go === 'home' && session.user && !state) { openHub(); return; } // l'accueil, c'est le tableau de bord
  if (go.dataset.go === 'apercu-keep') { openApercu({ keep: true }); return; }
  if (go.dataset.go === 'protocol') { goProtocol(); return; }
  if (go.dataset.go === 'history-keep') { openHistory({ keep: true }); return; }
  if (go.dataset.go === 'boss-keep') { window.history.replaceState(history.state, '', '#patron'); openBoss({ keep: true }); return; }
  if (go.dataset.go === 'boss') {
    if (location.hash === '#patron') openBoss(); else location.hash = 'patron';
    return;
  }
  if (go.dataset.go === 'poster') { location.hash = 'affiche'; return; }
  if (go.dataset.go === 'problem') { location.hash = `probleme=${go.dataset.id}`; return; }
  if (go.dataset.go === 'history') {
    if (!bossWatching()) { openMine(); return; } // propriétaire : une seule page « Historique » pour l'employé
    if (location.hash === '#historique') openHistory(); else location.hash = 'historique';
    return;
  }
  if (go.dataset.go === 'apercu') {
    if (location.hash === '#apercu') openApercu(); else location.hash = 'apercu';
    return;
  }
  window.history.replaceState(history.state, '', location.pathname);
  route();
});

function route() {
  const h = location.hash;
  if (h.startsWith('#r=')) return openReviewFromHash();
  // Propriétaire (19 déc.) : les pages générales (La méthode) s'ouvrent sans compte, pour qu'on puisse partager le lien.
  if (h === '#methode') return openMethod();
  if (accounts() && !session.user) return openAuth(); // le lien demandé s'ouvre après la connexion
  if (h.startsWith('#probleme=')) return openProblem(decodeURIComponent(h.slice(10)));
  if (h === '#patron') return openBoss();
  if (h === '#accueil') return openHub();
  if (h === '#mes-quarts') return openMine();
  if (h === '#horaire') return openPlan();
  if (h === '#quart') return openGlance();
  if (h === '#propre') return isBoss() ? openClean() : openHub();
  if (h === '#preferences') return session.user ? openPrefs() : goFront();
  if (h.startsWith('#fiche=')) return isBoss() ? openPerson(decodeURIComponent(h.slice(7))) : openHub();
  if (h === '#equipe') return session.user ? openTeamWeek() : goFront();
  if (h === '#aujourdhui') return session.user ? openToday() : goFront();
  if (h === '#affiche') return isBoss() ? openPoster() : openHub(); // l'affiche QR : superviseurs seulement
  if (location.hash === '#apercu') return openApercu();
  if (location.hash === '#historique') return bossWatching() ? openHistory() : openMine(); // l'employé : une seule page « Historique »
  dropStaleShift();
  if (state?.name && state?.date) return openChecklist();
  if (autoStart()) return;
  if (session.user) return goFront(); // l'accueil (lapin, horaire) fait tout; la page « heures » sert aux heures spéciales
  return setupScreen();
}
// Un « retour » change aussi le # : le popstate s'en est déjà occupé, on ne refait pas le travail.
window.addEventListener('hashchange', () => { if (navPopAt && Date.now() - navPopAt < 400) return; route(); });

// Sélecteurs : la pastille glisse vers le choix actif, où qu'il soit dans la page.
function syncThumb(seg) {
  const btns = [...seg.children].filter((b) => b.tagName === 'BUTTON');
  const i = btns.findIndex((b) => ['aria-checked', 'aria-selected', 'aria-pressed'].some((a) => b.getAttribute(a) === 'true'));
  seg.style.setProperty('--n', btns.length);
  if (i >= 0) seg.style.setProperty('--i', i);
  seg.classList.toggle('has-pick', i >= 0);
}
const THUMBS = '.segmented, .lang-switch';
new MutationObserver((muts) => {
  const seen = new Set();
  for (const m of muts) {
    const t0 = m.target.nodeType === 1 ? m.target : m.target.parentElement;
    const own = t0?.closest(THUMBS);
    if (own) seen.add(own);
    if (m.type === 'childList') t0?.querySelectorAll?.(THUMBS).forEach((x) => seen.add(x));
  }
  seen.forEach(syncThumb);
}).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-checked', 'aria-selected', 'aria-pressed'] });
document.querySelectorAll(THUMBS).forEach(syncThumb);

// iPhone : sans écouteur touchstart, Safari n'affiche pas l'état « appuyé ».
document.addEventListener('touchstart', () => {}, { passive: true });

// Calme après 12 s sans toucher : les lumières décoratives se figent; un toucher les relance.
let calmTimer = null;
const wake = () => {
  if (document.body.classList.contains('calm')) document.body.classList.remove('calm');
  clearTimeout(calmTimer);
  calmTimer = setTimeout(() => document.body.classList.add('calm'), 12_000);
};
for (const ev of ['pointerdown', 'keydown', 'scroll', 'touchstart']) addEventListener(ev, wake, { passive: true, capture: true });
wake();

// Animations en pause quand l'onglet est caché (batterie).
document.addEventListener('visibilitychange', () => document.body.classList.toggle('paused', document.hidden));
// iPad : au retour (page restaurée, autre app), les animations repartent toujours.
for (const ev of ['pageshow', 'focus', 'pointerdown']) addEventListener(ev, () => { if (!document.hidden) document.body.classList.remove('paused'); }, { passive: true });

// Demande au navigateur de ne jamais effacer nos données (connexion, horaire).
// Firefox afficherait une question : on s'en passe là.
if (!/Firefox/.test(navigator.userAgent)) navigator.storage?.persist?.().catch(() => {});
paintStatic();
paintViewAs();
initAuth(() => { route(); flushQueue(); refreshAlerts(); restoreDraft(); }); // le serveur a répondu autre chose que prévu
if (isVisitor()) {
  let seen = false;
  try { seen = sessionStorage.getItem('visit-hello') === '1'; sessionStorage.setItem('visit-hello', '1'); } catch { /* ignore */ }
  if (!seen) setTimeout(() => toast(t('visitorHello'), 'muted'), 700);
  if (!seen && !mySchedule()) setTimeout(() => openScheduleSheet({ first: true }), 1600);
}
route();
if (isRealAdmin() && prefs.simNew && !prefs.simNew.tourDone && !prefs.simShift) setTimeout(startTour, 450);

// Un quart ou un signalement enregistré sans réseau part tout seul dès que le réseau revient.
flushQueue().then((r) => { if (r?.refused) toast(t('queueRefused'), 'bad'); restoreDraft(); });
if (session.user) refreshAlerts().then(retryLoose);
window.addEventListener('online', () => {
  retryLoose();
  flushQueue().then(() => { if (current === 'history') refreshHistory(); });
});

// Hors ligne (si le service worker est disponible).
if ('serviceWorker' in navigator && isSecureContext) {
  // Workbox (module ES) : iPhone/iPad Safari 15+, Chrome, Edge.
  navigator.serviceWorker.register('sw.js', { type: 'module' }).catch(() => {});
  // Une nouvelle version vient de s'installer : on recharge une fois (le quart en cours est déjà enregistré).
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloaded = false;
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'push' && !document.hidden) refreshExtras(); }); // un avis arrive, l'app à l'écran se met à jour (cachée : au retour)
  // Ronde 9 : la mise à jour s'installe en silence. On recharge quand l'app est cachée, ou après
  // 20 s sans toucher l'écran (aucun panneau ouvert, rien en train d'être tapé), jamais au milieu d'un geste.
  let lastTouch = Date.now();
  for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { lastTouch = Date.now(); }, { capture: true, passive: true });
  const calm = () => $('#sheet').hidden && !$('#tour') && !document.activeElement?.matches?.('input, textarea, select') && Date.now() - lastTouch > 20000;
  const reloadSoon = () => { if ((document.hidden && $('#sheet').hidden && !$('#tour')) || calm()) location.reload(); else setTimeout(reloadSoon, 5000); };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    addEventListener('visibilitychange', () => { if (document.hidden && $('#sheet').hidden && !$('#tour')) location.reload(); }); // un brouillon ouvert (signalement, photo) ne se perd pas
    reloadSoon();
  });
}
