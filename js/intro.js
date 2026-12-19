// L'intro (propriétaire, 19 déc.) : à la première ouverture de la session, le lapin nettoie une
// machine du gym (vidéo Higgsfield, media/intro.mp4), plein écran, SANS AUCUN TEXTE par-dessus.
// À la fin, la vidéo se fond dans la page d'accueil (le plancher bleu, le lapin dans le coin);
// app.js fait ensuite apparaître « Sporthèque » et glisser le titre à sa place.
// Un toucher pendant la vidéo la saute. Une fois par session, jamais sur un lien direct.
// Mouvement réduit : pas d'intro du tout.

const KEY = 'gym-intro';
// Les scènes (propriétaire, 19 déc. : « 4 ou 5 variations, toutes dans le même gym ») : une au hasard à chaque visite.
const CLIPS = ['intro', 'intro-vacuum', 'intro-mirror', 'intro-treadmill'];

export function introDue() {
  try { return sessionStorage.getItem(KEY) !== '1'; } catch { return false; }
}

export function playIntro() {
  try { sessionStorage.setItem(KEY, '1'); } catch { /* ignore */ }
  const root = document.createElement('div');
  root.className = 'intro-film';
  root.setAttribute('aria-hidden', 'true'); // une image qui bouge, rien à lire
  const clip = CLIPS[Math.floor(Math.random() * CLIPS.length)];
  root.innerHTML = `<video class="intro-vid" playsinline preload="auto" poster="media/${clip}-first.jpg"><source src="media/${clip}.mp4" type="video/mp4"></video>`;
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
