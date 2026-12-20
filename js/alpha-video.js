// Une vidéo avec un fond transparent qui marche partout (Safari compris) : un MP4 ordinaire dont
// la moitié du haut est l'image et la moitié du bas, en gris, la transparence. Un petit shader
// WebGL recolle les deux. Sans WebGL, sans vidéo ou en mouvement réduit : l'image fixe (poster).
// Utilisé pour le lapin de la page d'accueil (media/rabbit-idle.mp4, propriétaire 19 déc.).

const VS = `attribute vec2 p; varying vec2 uv;
void main() { uv = vec2((p.x + 1.0) / 2.0, (1.0 - p.y) / 2.0); gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = `precision mediump float; varying vec2 uv; uniform sampler2D tex;
void main() {
  vec3 c = texture2D(tex, vec2(uv.x, uv.y * 0.5)).rgb;
  float a = texture2D(tex, vec2(uv.x, 0.5 + uv.y * 0.5)).g;
  gl_FragColor = vec4(c, a); // la couleur est déjà posée sur du noir (déjà multipliée par a)
}`;

export function mountAlphaVideo(box, { src, poster, width, height, still = false, loop = true }) {
  const img = new Image();
  img.src = poster; img.alt = ''; img.draggable = false; img.className = 'av-still';
  img.width = width; img.height = height;
  box.replaceChildren(img);
  if (still) return { play() {}, pause() {} };

  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height; canvas.className = 'av-canvas';
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return { play() {}, pause() {} };
  const sh = (type, code) => { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return { play() {}, pause() {} };
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);

  const vid = document.createElement('video');
  vid.muted = true; vid.loop = loop; vid.playsInline = true; vid.preload = 'auto';
  vid.setAttribute('muted', ''); vid.setAttribute('playsinline', '');
  vid.src = src;
  let raf = 0, live = false, wanted = false;
  const draw = () => {
    raf = 0;
    if (!wanted) return;
    if (vid.readyState >= 2) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, vid);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!live) { live = true; box.replaceChildren(canvas); } // la première image prête : on remplace l'image fixe
    }
    raf = requestAnimationFrame(draw);
  };
  const ctl = {
    play() {
      wanted = true;
      const p = vid.play();
      if (p?.catch) p.catch(() => {}); // lecture bloquée : l'image fixe reste, rien ne casse
      if (!raf) raf = requestAnimationFrame(draw);
    },
    pause() { wanted = false; vid.pause(); cancelAnimationFrame(raf); raf = 0; },
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) vid.pause(); else if (wanted) ctl.play(); });
  ctl.video = vid; // le bouton « Commencer » suit le temps de la vidéo (la tache part au bon moment)
  return ctl;
}
