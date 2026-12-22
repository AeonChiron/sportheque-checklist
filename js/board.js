// Historique des quarts. Chaque téléphone garde ses propres quarts (deux
// ans). Avec le serveur du site (Netlify, comptes), chaque quart
// enregistré y est aussi envoyé, et toute l'équipe voit le même historique;
// sinon (GitHub Pages, démo), on reste discrètement en mode local. Un envoi
// raté (pas de réseau, session expirée) est gardé en file et renvoyé plus tard.

import { session, request, ns } from './auth.js';
import { sanitizeShift, mergeShift, combineDay, recentShifts, key } from './board-shape.js';

const LOCAL = 'gym-board-local';
const QUEUE = 'gym-board-queue';
const KEEP_DAYS = 730; // deux ans dans l'historique de ce téléphone (les résumés sont petits)
const CODE = /^[A-Za-z0-9_-]{1,40000}$/;

const readJSON = (k, fallback) => { try { return JSON.parse(localStorage.getItem(ns(k))) ?? fallback; } catch { return fallback; } };
const writeJSON = (k, v) => { try { localStorage.setItem(ns(k), JSON.stringify(v)); } catch { /* mode privé */ } };

function readLocal() { return readJSON(LOCAL, {}); }
function writeLocal(all) {
  const dates = Object.keys(all).sort().slice(-KEEP_DAYS);
  writeJSON(LOCAL, Object.fromEntries(dates.map((d) => [d, all[d]])));
}

const shared = () => session.mode === 'accounts';

function keepLocal(shift, code) {
  const all = readLocal();
  all[shift.date] = mergeShift(all[shift.date] || [], CODE.test(code || '') ? { ...shift, code } : shift);
  writeLocal(all);
}

const post = (shift) => request('board', { method: 'POST', body: shift });
// 404/405 : pas de serveur ici; 400/409 : refusé (invalide, ou modifié après minuit) — rien à renvoyer.
const absent = (err) => [400, 403, 404, 405, 409].includes(err?.status); // 403 : jamais accepté (pas son nom) — inutile de le renvoyer sans fin

// Renvoie les quarts restés en file (appelé au démarrage et au retour du réseau).
// Audit (19 déc.) : un seul envoi de la file à la fois, et on ne retire que ce qui est vraiment parti :
// un quart ajouté pendant l'envoi reste dans la file (avant, il était effacé).
// Réponse : { refused } = les quarts finis que le serveur a refusés (trop tard, invalides).
const same = (a, b) => a.date === b.date && a.shift === b.shift && a.name === b.name && (a.uid || '') === (b.uid || '');
const dropFromQueue = (shift) => writeJSON(QUEUE, readJSON(QUEUE, []).filter((x) => JSON.stringify(x) !== JSON.stringify(shift)));
// Téléphone partagé : un quart en file part seulement avec le compte qui l'a fait. Avant, la personne suivante
// l'envoyait sous son nom, le serveur refusait (403) et le quart était perdu.
const notMine = (x) => Boolean(x.uid && session.user?.uid && x.uid !== session.user.uid);
let flushing = null;
export function flushQueue() {
  if (!shared() || !session.token) return Promise.resolve({ refused: 0 });
  if (!flushing) flushing = (async () => {
    let refused = 0;
    for (const shift of readJSON(QUEUE, [])) {
      if (notMine(shift)) continue;
      try { await post(shift); dropFromQueue(shift); }
      catch (err) { if (absent(err)) { dropFromQueue(shift); if (!shift.open && [400, 403, 409].includes(err.status)) refused++; } }
    }
    return { refused };
  })().finally(() => { flushing = null; });
  return flushing;
}

// Enregistre un quart. Réponse : 'shared' (dans l'historique de tous),
// 'queued' (gardé ici, sera envoyé au retour du réseau) ou 'local'
// (pas d'historique partagé sur cet hébergement).
export async function publishShift(raw, code = '') {
  // Le quart porte l'identifiant court du compte (uid) : il reste « le mien » même si deux personnes ont le même nom.
  const shift = sanitizeShift({ ...raw, uid: raw?.uid || session.user?.uid || '', mine: true });
  if (!shift) return 'local';
  keepLocal(shift, code);
  if (!shared()) return 'local';
  try {
    await post(shift);
    // Parti : un vieux brouillon du même quart resté en file ne doit plus repartir après lui.
    writeJSON(QUEUE, readJSON(QUEUE, []).filter((x) => !same(x, shift)));
    return 'shared';
  } catch (err) {
    // Audit (19 déc.) : le serveur a dit non (400 invalide, 409 trop tard) : on ne dit plus « Enregistré ».
    if ([400, 403, 409].includes(err?.status)) return 'refused';
    if (absent(err)) return 'local';
    writeJSON(QUEUE, [...readJSON(QUEUE, []).filter((x) => !same(x, shift)), shift]);
    return 'queued';
  }
}

// Rapport ouvert depuis un ancien courriel : il s'ajoute à l'historique de ce téléphone.
export function keepReport(raw, code) {
  const shift = sanitizeShift(raw);
  if (shift) keepLocal(shift, code);
}

// Une semaine d'un coup : { live, days: { date: [quarts] } }.
export async function loadWeek(dates) {
  const all = readLocal();
  const days = Object.fromEntries(dates.map((d) => [d, combineDay([], all[d] || [])]));
  if (!shared()) return { live: false, days };
  try {
    const res = await request(`board?dates=${dates.join(',')}`);
    for (const d of dates) {
      const remote = (Array.isArray(res?.days?.[d]) ? res.days[d] : []).map(sanitizeShift).filter(Boolean);
      days[d] = combineDay(remote, pendingLocal()[d] || []);
    }
    return { live: true, days };
  } catch {
    return { live: false, days };
  }
}

// Propriétaire : les mêmes chiffres dans toutes les vues. Quand le serveur répond, c'est lui
// qui a raison; ce téléphone n'ajoute que les quarts pas encore envoyés (en file).
// Avant, une vieille copie locale (quart effacé, essais) gonflait certaines vues.
function pendingLocal() {
  const out = {};
  for (const s of readJSON(QUEUE, [])) { if (notMine(s)) continue; const c = sanitizeShift(s); if (c) (out[c.date] ||= []).push(c); }
  return out;
}

// Les derniers quarts enregistrés, du plus récent au plus ancien : { live, shifts }.
export async function loadRecent(n = 40) {
  const local = readLocal();
  if (!shared()) return { live: false, shifts: recentShifts({}, local, n) };
  try {
    const res = await request(`board?recent=${n}`);
    const remote = Object.fromEntries(Object.entries(res?.days || {}).map(([d, list]) => [d, (Array.isArray(list) ? list : []).map(sanitizeShift).filter(Boolean)]));
    return { live: true, shifts: recentShifts(remote, pendingLocal(), n) };
  } catch {
    return { live: false, shifts: recentShifts({}, local, n) };
  }
}

// Admin : efface un quart de l'historique (ce téléphone, et le serveur s'il y en a un).
// Réponse : true si c'est effacé partout où il était.
export async function deleteShift(s) {
  const all = readLocal();
  if (all[s.date]) { all[s.date] = all[s.date].filter((x) => key(x) !== key(s)); writeLocal(all); }
  writeJSON(QUEUE, readJSON(QUEUE, []).filter((x) => !(x.date === s.date && key(x) === key(s))));
  if (!shared()) return true;
  try {
    await request('board', { method: 'POST', body: { action: 'delete', date: s.date, shift: s.shift, name: s.name, uid: s.uid || '' } });
    return true;
  } catch (err) {
    return [404].includes(err?.status); // déjà parti du serveur
  }
}
