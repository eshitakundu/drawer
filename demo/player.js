// Plays a film of the hound in a box with data-film. Goes into the home page and the demo.
// No video format carries transparency in every browser. With data-flat the film is only a shape, white on black. The others have their colours in the top half and their shape in the bottom half.
// data-loop: where the film starts again after its end. fur(time): how much of the drawing shows, 0 to 1. plain: the colour of the shape without it, 0 black to 1 the paper.
function play(box, { paused, fur = () => 1, plain = 0 }) {
  const c = document.createElement('canvas'), g = c.getContext('webgl', { premultipliedAlpha: true }), v = document.createElement('video'), from = +box.dataset.loop, flat = 'flat' in box.dataset;
  const fail = () => { box.classList.add('fail'); box.classList.remove('on'); };
  c.width = 1600; c.height = 1000; c.setAttribute('aria-hidden', 'true');
  if (!g) { fail(); return { run() {}, again() {} }; }
  const pr = g.createProgram();
  for (const [type, src] of [[g.VERTEX_SHADER, 'attribute vec2 p;varying vec2 u;void main(){u=p*.5+.5;gl_Position=vec4(p,0,1);}'], [g.FRAGMENT_SHADER, 'precision mediump float;varying vec2 u;uniform sampler2D t;uniform float fur,plain;void main(){' + (flat ? 'gl_FragColor=vec4(smoothstep(.03,.97,texture2D(t,u).g));' : 'float y=clamp(u.y,.001,.999)*.5,a=smoothstep(.03,.97,texture2D(t,vec2(u.x,y)).g);gl_FragColor=vec4(mix(plain*a*vec3(.949,.929,.886),min(texture2D(t,vec2(u.x,y+.5)).rgb,a),fur),a);') + '}']]) { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); g.attachShader(pr, s); }
  g.bindAttribLocation(pr, 0, 'p'); g.linkProgram(pr); g.useProgram(pr); g.viewport(0, 0, 1600, 1000);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  g.bindTexture(g.TEXTURE_2D, g.createTexture()); for (const [k, x] of [[g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE], [g.TEXTURE_MIN_FILTER, g.LINEAR]]) g.texParameteri(g.TEXTURE_2D, k, x);
  g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true); g.uniform1f(g.getUniformLocation(pr, 'plain'), plain);
  const amount = g.getUniformLocation(pr, 'fur');
  let seen = false, last = -1, was = -1;
  const run = () => { if (seen && !paused() && !document.hidden) v.play().catch((e) => e.name !== 'AbortError' && fail()); else v.pause(); }; // a pause during the start is not a failure
  const draw = () => {
    const now = fur(v.currentTime);
    if (v.readyState > 1 && (v.currentTime !== last || now !== was)) { last = v.currentTime; was = now; g.uniform1f(amount, now); g.texImage2D(g.TEXTURE_2D, 0, g.RGB, g.RGB, g.UNSIGNED_BYTE, v); g.drawArrays(g.TRIANGLES, 0, 3); box.classList.add('on'); }
    if (v.ended) { v.currentTime = from; run(); }
    if (seen) requestAnimationFrame(draw);
  };
  v.muted = v.playsInline = true; v.onerror = fail; c.addEventListener('webglcontextlost', fail); box.append(c);
  // The whole file is fetched first: Safari will not play a film from a server that cannot send parts of it. It waits until the box is near the screen.
  new IntersectionObserver(([e], o) => {
    if (!e.isIntersecting) return; o.disconnect();
    fetch(box.dataset.film).then((r) => { if (!r.ok) throw 0; return r.blob(); }).then((b) => {
      v.src = URL.createObjectURL(b);
      new IntersectionObserver(([e]) => { const before = seen; seen = e.isIntersecting; run(); if (seen && !before) draw(); }, { threshold: .35 }).observe(box.parentNode);
    }).catch(fail);
  }, { rootMargin: '100%' }).observe(box.parentNode);
  document.addEventListener('visibilitychange', run);
  return { run, again() { v.currentTime = 0; run(); } };
}
