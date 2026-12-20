// Le lapin debout sur le bouton « Commencer » (propriétaire, 20 déc.) : il voit une tache sur la
// flèche, la frotte avec sa moppe, le bouton brille, il fait un clin d'œil, puis il se repose.
// La vidéo (media/rabbit-scrub.mp4, fond transparent, faite d'après la fiche du personnage 01)
// joue une fois; la tache (media/smudge-dust.webp, poussière peinte par Higgsfield, choix A du
// propriétaire) s'efface sous la moppe, de droite à gauche, en suivant le temps de la vidéo.
// Mouvement réduit, pas de WebGL ou pas de vidéo : le lapin au repos, le bouton déjà propre.
import { mountAlphaVideo } from './alpha-video.js';

// Les moments de la vidéo (secondes) : il frotte de 1,6 s à 3,4 s, clin d'œil vers 4 s.
const WIPE_FROM = 1.7, WIPE_TO = 3.25; // la moppe passe : la poussière part
const GLEAM_AT = 3.3;

export function mountCtaBunny(btn, { reduced = false } = {}) {
  const box = document.createElement('span');
  box.className = 'cta-bunny'; box.setAttribute('aria-hidden', 'true');
  const smudge = document.createElement('span');
  smudge.className = 'cta-smudge'; smudge.setAttribute('aria-hidden', 'true');
  smudge.innerHTML = '<img src="media/smudge-dust.webp" alt="" draggable="false">';
  const shine = document.createElement('span');
  shine.className = 'cta-shine'; shine.setAttribute('aria-hidden', 'true');
  const stars = document.createElement('span');
  stars.className = 'cta-stars'; stars.setAttribute('aria-hidden', 'true');
  stars.innerHTML = '<i></i><i></i><i></i>';
  btn.append(shine, smudge, stars, box);

  // Sa taille : grand, mais jamais sur le titre (mesuré sans les animations d'arrivée : offsetTop ignore les transform).
  const absTop = (el) => { let y = 0; for (let e = el; e; e = e.offsetParent) y += e.offsetTop; return y; };
  function fit() {
    const head = btn.closest('#auth')?.querySelector('.pool-head');
    if (!head || !btn.offsetParent) return;
    const room = absTop(btn) - (absTop(head) + head.offsetHeight) - 8; // de sous le titre jusqu'au haut du bouton
    const want = Math.min(250, Math.max(176, innerHeight * 0.34));
    const bh = Math.min(want, room / 0.87); // ses oreilles montent jusqu'à 87 % de la boîte au-dessus des pieds
    box.style.setProperty('--bh', `${Math.round(bh)}px`);
    // Il ne sort jamais de l'écran à droite (oreilles, queue) : on le pousse un peu vers la gauche.
    const w = bh * 0.5836, br = btn.getBoundingClientRect().right;
    const over = br - 42 + w * 0.475 - w * 0.03 - (document.documentElement.clientWidth - 6);
    box.style.setProperty('--shift', `${Math.max(0, Math.round(over))}px`);
    box.style.display = bh < 110 ? 'none' : ''; // vraiment pas la place (téléphone couché) : pas de lapin
  }
  addEventListener('resize', () => requestAnimationFrame(fit));

  // Deux couches au même endroit : le nettoyage (une fois), puis la boucle au repos (il cligne, ses
  // oreilles bougent). La boucle commence sur l'image où le nettoyage finit : on ne voit pas le passage.
  const scrubBox = document.createElement('span'), idleBox = document.createElement('span');
  scrubBox.className = 'cb-layer'; idleBox.className = 'cb-layer'; idleBox.hidden = true;
  box.append(scrubBox, idleBox);
  const av = mountAlphaVideo(scrubBox, { src: 'media/rabbit-scrub.mp4', poster: 'media/rabbit-scrub.webp', width: 342, height: 586, still: reduced, loop: false });
  const vid = av.video;
  const idle = reduced ? null : mountAlphaVideo(idleBox, { src: 'media/rabbit-idle2.mp4', poster: 'media/rabbit-scrub.webp', width: 342, height: 586, loop: true });
  const toIdle = () => { if (!idle?.video) return; idle.play(); idleBox.hidden = false; scrubBox.hidden = true; };
  const toScrub = () => { idle?.pause(); idleBox.hidden = true; scrubBox.hidden = false; };
  let raf = 0, timer = 0, gleamed = false;
  const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  const clean = () => { smudge.hidden = true; };
  if (!vid) clean();

  function paint() {
    raf = 0;
    if (!vid) return;
    const t = vid.currentTime;
    const k = ease((t - WIPE_FROM) / (WIPE_TO - WIPE_FROM));
    smudge.style.setProperty('--wipe', k.toFixed(3)); // le masque glisse : la partie frottée devient propre
    smudge.style.opacity = String(1 - ease((k - 0.75) / 0.25));
    if (!gleamed && t >= GLEAM_AT) {
      gleamed = true;
      btn.classList.remove('gleam'); void btn.offsetWidth; btn.classList.add('gleam'); // la flèche saute, le bouton brille
      setTimeout(() => btn.classList.remove('gleam'), 1400);
    }
    if (!vid.ended && !vid.paused) raf = requestAnimationFrame(paint);
  }
  vid?.addEventListener('playing', () => { if (!raf) raf = requestAnimationFrame(paint); });
  vid?.addEventListener('ended', () => { paint(); clean(); toIdle(); });

  return {
    // delay : le temps que la page arrive (ms). Chaque visite de la page d'accueil, la tache revient.
    start(delay = 700) {
      fit(); requestAnimationFrame(fit); setTimeout(fit, 300); // la page peut encore être cachée à cet instant
      if (!vid) return;
      clearTimeout(timer); cancelAnimationFrame(raf); raf = 0;
      gleamed = false; btn.classList.remove('gleam');
      smudge.hidden = false; smudge.classList.remove('gone'); smudge.style.setProperty('--wipe', '0'); smudge.style.opacity = '1';
      av.pause(); toScrub();
      try { vid.currentTime = 0; } catch { /* pas encore chargée */ }
      timer = setTimeout(() => {
        fit();
        if (box.style.display === 'none') { clean(); return; } // pas de lapin, pas de tache
        av.play();
        // Lecture bloquée (iPhone en économie d'énergie) : le lapin reste au repos, la tache s'efface toute seule.
        timer = setTimeout(() => { if (vid.paused && vid.currentTime < 0.05) smudge.classList.add('gone'); }, 1600);
      }, delay);
    },
    stop() { clearTimeout(timer); cancelAnimationFrame(raf); raf = 0; av.pause(); idle?.pause(); },
  };
}
