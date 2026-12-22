// L'intro (propriétaire, 19 déc.) : à la première ouverture de la session, le lapin nettoie une
// machine du gym (vidéos Higgsfield, media/intro*-1080|1440|2160.mp4), plein écran, SANS AUCUN TEXTE par-dessus.
// À la fin, la vidéo se fond dans la page d'accueil (le plancher bleu, le lapin dans le coin);
// app.js fait ensuite apparaître « Sporthèque » et glisser le titre à sa place.
// Un toucher pendant la vidéo la saute. Une fois par session, jamais sur un lien direct.
// Mouvement réduit : pas d'intro du tout.

const KEY = 'gym-intro';
// Les scènes (propriétaire, 19 déc. : « 4 ou 5 variations, toutes dans le même gym ») : une au hasard à chaque visite.
const CLIPS = ['intro', 'intro-vacuum', 'intro-mirror', 'intro-treadmill'];
// Où est le lapin dans chaque scène (x en %) : un téléphone debout n'en voit qu'un quart de la largeur,
// alors chaque scène a son cadrage, pour que le lapin reste dans l'image (oreilles comprises).
const FOCUS = { intro: 77, 'intro-vacuum': 47, 'intro-mirror': 69, 'intro-treadmill': 61 };

// Les vidéos existent en 3 tailles (propriétaire, 22 déc. : « complètement agrandies ») : les 4 scènes
// ont été agrandies en 4K (Higgsfield), puis encodées en 1080, 1440 et 2160 lignes. On prend la plus
// petite qui couvre l'écran (la vidéo remplit l'écran : un téléphone debout en montre une tranche, très
// agrandie). Téléphone : 1440 au plus (2 Mo au lieu de 4). Économie de données : 1080.
export function introHeight(w = innerWidth, h = innerHeight, dpr = window.devicePixelRatio || 1) {
  const need = Math.max(h, (w * 9) / 16) * Math.min(dpr, 3);
  const c = navigator.connection;
  if (c?.saveData || /(^|-)2g$/.test(c?.effectiveType || '')) return 1080;
  if (need <= 1150) return 1080;
  if (need <= 1700 || Math.min(w, h) < 600) return 1440;
  return 2160;
}

export function introDue() {
  try { return sessionStorage.getItem(KEY) !== '1'; } catch { return false; }
}

export function playIntro() {
  try { sessionStorage.setItem(KEY, '1'); } catch { /* ignore */ }
  const root = document.createElement('div');
  root.className = 'intro-film';
  root.setAttribute('aria-hidden', 'true'); // une image qui bouge, rien à lire
  const clip = CLIPS[Math.floor(Math.random() * CLIPS.length)];
  root.innerHTML = `<video class="intro-vid" style="object-position:${FOCUS[clip] ?? 62}% 50%" playsinline preload="auto" poster="media/${clip}-first.jpg"><source src="media/${clip}-${introHeight()}.mp4" type="video/mp4"></video>`;
  document.body.append(root);
  const vid = root.querySelector('video');
  let done = false, guard = 0;

  return new Promise((resolve) => {
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(guard);
      document.removeEventListener('keydown', key, true);
      root.classList.add('out'); // elle s'approche, devient floue et laisse voir le plancher
      const v0 = vid.volume, t0 = performance.now(); // le son s'éteint avec l'image (pas de coupure sèche)
      const fade = () => { const k = Math.min(1, (performance.now() - t0) / 800); try { vid.volume = v0 * (1 - k); } catch { /* iPhone : volume fixe */ } if (k < 1) requestAnimationFrame(fade); };
      requestAnimationFrame(fade);
      resolve(); // la page d'accueil commence à apparaître pendant le fondu
      setTimeout(() => root.remove(), 900);
    }
    function key(e) {
      if (!['Enter', ' ', 'Escape'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation(); finish();
    }
    root.addEventListener('click', finish);
    document.addEventListener('keydown', key, true);
    // Le fondu commence un peu avant la dernière image, pour que les deux scènes se mêlent.
    vid.addEventListener('timeupdate', () => { if (vid.duration && vid.currentTime > vid.duration - 0.45) finish(); });
    vid.addEventListener('ended', finish);
    vid.addEventListener('error', finish, true);
    // Lecture bloquée (iPhone en mode économie d'énergie) ou réseau lent : on n'attend pas.
    guard = setTimeout(() => { if (vid.paused || vid.currentTime < 0.1) finish(); }, 2500);
    // Avec son quand le navigateur le permet (propriétaire : garder le son de la vidéo); sinon sans son.
    vid.muted = false;
    const p = vid.play();
    if (p?.catch) p.catch(() => { vid.muted = true; const q = vid.play(); if (q?.catch) q.catch(finish); });
  });
}
