// RS-1284: map graphics drawn over real map tiles: a "you are here" zoom in from far above to where the reel was filmed,
// a trek's route with its height curve and a running climb, and a road trip's route with a distance counter across the
// stops. The server builds the map pictures and the route from the clips' GPS or a GPX file (server/reelsmith/geoMap.ts);
// these components only draw what they are given (props.geo; see shared/reelsmith/geoMap.ts).
import { graphicComponent } from './graphicsKit';
import { PIN, VEHICLES } from './graphicsTravel';

/** Map credit and a soft frame edge, shared by the three. */
const MAP_PARTS = String.raw`
  const credit = (text, y) => box({ left: 0, width: W, textAlign: 'center', top: H * (y || 0.275), fontFamily: 'Inter Tight', fontWeight: 500, fontSize: S * 0.016, color: 'rgba(255,255,255,0.8)', textShadow: '0 1px 2px #000, 0 0 6px rgba(0,0,0,0.8)', whiteSpace: 'nowrap', opacity: leave }, text ? 'Map ' + text : '');
  const vignette = (k) => box({ left: 0, top: 0, width: W, height: H, background: 'radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 45%, rgba(0,0,0,' + k.toFixed(2) + ') 100%)' });
  const pill = (x, y, text, size, bg, fg, q, side) => box({ left: x + (side === 'left' ? -size * 0.6 : size * 0.6), top: y - size * 1.05, transform: (side === 'left' ? 'translateX(-100%) ' : '') + 'scale(' + backOut(q).toFixed(3) + ')', transformOrigin: side === 'left' ? '100% 50%' : '0% 50%', opacity: clamp(q * 3, 0, 1),
    background: bg, color: fg, fontFamily: 'Inter Tight', fontWeight: 800, fontSize: size * 0.62, letterSpacing: '0.02em', padding: (size * 0.16) + 'px ' + (size * 0.34) + 'px', borderRadius: size * 0.3, whiteSpace: 'nowrap', boxShadow: '0 ' + (size * 0.06) + 'px ' + (size * 0.2) + 'px rgba(0,0,0,0.45)' }, text);
  // text on a map sits on a dark glass card: map pictures are too busy for a shadow alone
  const glass = (extra) => Object.assign({ display: 'inline-block', background: 'rgba(8,10,14,0.72)', backdropFilter: 'blur(' + (S * 0.012).toFixed(1) + 'px)', WebkitBackdropFilter: 'blur(' + (S * 0.012).toFixed(1) + 'px)', borderRadius: S * 0.035, padding: (S * 0.03) + 'px ' + (S * 0.05) + 'px', boxShadow: '0 ' + (S * 0.01) + 'px ' + (S * 0.05) + 'px rgba(0,0,0,0.45)' }, extra || {});
  const fmtM = (m) => (m < 1000 ? (Math.round(m / 10) * 10) + ' m' : m < 20000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m / 1000) + ' km');
`;

/** The route parts of trek-route and trip-route: the map under a slow push-in, the route drawing on with its traveller. */
const ROUTE_PARTS = String.raw`${PIN}${VEHICLES}${MAP_PARTS}
  const G = P.geo === 'trek-route' || P.geo === 'trip-route' ? P : null;
  if (!G || !G.map || !Array.isArray(G.route) || G.route.length < 2) return h(AbsoluteFill, null);
  const along = G.along;
  const totalM = Math.max(1, G.totalM || along[along.length - 1] || 1);
  // the route draws from tA to tB; the last part of the graphic holds the finished route
  const tA = Math.min(0.45, total * 0.12);
  const tB = Math.max(tA + 0.6, total - exitLen - Math.min(0.9, total * 0.22));
  const q = inOut((t - tA) / (tB - tA));
  const d = q * totalM;
  // camera: a slow push towards the route's middle, the whole route always in view
  const mid = G.route.reduce((a, p) => [a[0] + p[0] / G.route.length, a[1] + p[1] / G.route.length], [0, 0]);
  const zoom = 1 + 0.08 * smooth(t / Math.max(0.1, total));
  const cam = (p) => [(mid[0] + (p[0] - mid[0]) * zoom) * W, (mid[1] + (p[1] - mid[1]) * zoom) * H];
  const pts = G.route.map(cam);
  const Lpx = lengths(pts);
  // metres along -> pixels along (the route's pixel and metre lengths are not in proportion on a curvy road)
  const pxAt = (m) => {
    let i = 1;
    while (i < along.length - 1 && along[i] < m) i += 1;
    const seg = Math.max(1e-6, along[i] - along[i - 1]);
    return Lpx[i - 1] + (Lpx[i] - Lpx[i - 1]) * clamp((m - along[i - 1]) / seg, 0, 1);
  };
  const dPx = pxAt(d);
  const head = pointAt(pts, Lpx, Math.max(0.01, dPx));
  // 2026-12-08: the map cross-fades in over the shot under it (an opaque card fading in left a black first frame)
  const mapIn = smooth(t / 0.25);
  const mapStyle = { position: 'absolute', left: (mid[0] - mid[0] * zoom) * W, top: (mid[1] - mid[1] * zoom) * H, width: W * zoom, height: H * zoom, objectFit: 'fill', opacity: mapIn };
  const lw = S * 0.011;
  const routeSvg = h('svg', { width: W, height: H, style: { position: 'absolute', left: 0, top: 0, overflow: 'visible', opacity: leave } },
    h('path', { d: pathOf(pts), fill: 'none', stroke: 'rgba(255,255,255,0.55)', strokeWidth: lw * 0.55, strokeDasharray: (lw * 1.2) + ' ' + (lw * 1.4), strokeLinecap: 'round', strokeLinejoin: 'round', opacity: mapIn * 0.8 }),
    dPx > 0.5 ? h('path', { d: pathOf(partOf(pts, Lpx, dPx)), fill: 'none', stroke: 'rgba(0,0,0,0.45)', strokeWidth: lw * 2.1, strokeLinecap: 'round', strokeLinejoin: 'round' }) : null,
    dPx > 0.5 ? h('path', { d: pathOf(partOf(pts, Lpx, dPx)), fill: 'none', stroke: lineColor, strokeWidth: lw, strokeLinecap: 'round', strokeLinejoin: 'round', style: { filter: 'drop-shadow(0 0 ' + (lw * 0.9).toFixed(1) + 'px ' + lineColor + ')' } }) : null);
  // 2026-12-08: fewer names than stops ("Anjuna / Vagator / Chapora Fort" over 6 stops): the first name on the first
  // stop, the last on the last, the others spread between, so the trip's end is named (it was the stop left unlabelled).
  // A pill that would sit on an earlier one on its side goes to the other side; only when both are taken is it left off.
  const stopList = G.stops || [];
  const nameOf = (k) => {
    if (names.length >= stopList.length || names.length < 2) return names[k] || '';
    for (let j = 0; j < names.length; j++) if (Math.round((j * (stopList.length - 1)) / (names.length - 1)) === k) return names[j] || '';
    return '';
  };
  const named = [];
  const taken = (x, y, side) => named.some((p) => p[2] === side && Math.abs(p[0] - x) < S * 0.22 && Math.abs(p[1] - y) < S * 0.06);
  const stopsDrawn = stopList.map((s, k) => {
    const [x, y] = cam([s.x, s.y]);
    const want = nameOf(k);
    const first = x > W * 0.62 ? 'left' : 'right';
    const other = first === 'left' ? 'right' : 'left';
    const side = want && taken(x, y, first) ? other : first;
    const clash = want && taken(x, y, side);
    if (want && !clash) named.push([x, y, side]);
    const sq = (t - (tA + (tB - tA) * (totalM ? clamp(s.at / totalM, 0, 1) : 0))) / 0.35;
    const name = clash ? '' : want;
    return h('div', { key: 's' + k, style: { opacity: leave } },
      sq > 0 ? pin(x, y, S * 0.06, sq, k === 0 ? '#ffffff' : lineColor) : null,
      sq > 0 && name ? pill(x, y - S * 0.035, name, S * 0.05, 'rgba(255,255,255,0.95)', '#111', sq - 0.25, side) : null);
  });
`;

export const MAP_INTRO_CODE = graphicComponent('MapIntro', String.raw`${PIN}${MAP_PARTS}
  const G = P.geo === 'map-intro' ? P : null;
  if (!G || !Array.isArray(G.layers) || !G.layers.length) return h(AbsoluteFill, null);
  const layers = G.layers;
  // the zoom: fast from far above, slowing as it lands; then the pin and the place
  const zoomEnd = Math.min(Math.max(1.1, total * 0.5), 3.2);
  // after landing it keeps drifting in slowly, so the held map never reads as a frozen picture
  const Z = mix(G.z0, G.z1, inOut(t / zoomEnd)) + Math.max(0, t - zoomEnd) * 0.12;
  let base = 0;
  for (let i = 0; i < layers.length; i += 1) if (layers[i].z <= Z + 1e-6) base = i;
  const draw = (L, k, opacity, masked) => {
    const s = Math.pow(2, Z - L.z);
    return h(Img, { key: 'l' + k, src: L.src, style: { position: 'absolute', left: W / 2 - (W * s) / 2, top: H / 2 - (H * s) / 2, width: W * s, height: H * s, objectFit: 'fill', opacity,
      ...(masked ? { WebkitMaskImage: 'radial-gradient(ellipse at center, #000 ' + (55 + 45 * masked).toFixed(1) + '%, transparent 100%)', maskImage: 'radial-gradient(ellipse at center, #000 ' + (55 + 45 * masked).toFixed(1) + '%, transparent 100%)' } : {}) } });
  };
  const next = layers[base + 1];
  const sNext = next ? Math.pow(2, Z - next.z) : 0;
  const nextOn = next ? smooth((sNext - 0.26) / 0.4) : 0;
  const pics = [draw(layers[base], base, 1, 0)];
  if (next && nextOn > 0) pics.push(draw(next, base + 1, nextOn, sNext >= 0.97 ? 0 : smooth((sNext - 0.4) / 0.6) * 0.98 + 0.02));
  // the landing: a pin drops into the middle, a ring pulses, the place types in under it
  const land = (t - zoomEnd * 0.88) / 0.5;
  const pinSize = S * 0.11;
  const ringQ = ((t - zoomEnd) % 1.4) / 1.4;
  const ring = land > 0.4 ? box({ left: W / 2 - S * 0.09 * (0.3 + ringQ), top: H / 2 - S * 0.03 * (0.3 + ringQ), width: S * 0.18 * (0.3 + ringQ), height: S * 0.06 * (0.3 + ringQ), borderRadius: '50%', border: (S * 0.004).toFixed(1) + 'px solid ' + accent, opacity: (1 - ringQ) * leave }) : null;
  const name = items[0] || '';
  const typed = (s, qq) => s.slice(0, Math.round(s.length * clamp(qq * 1.6, 0, 1)));
  const cardQ = (t - zoomEnd * 0.95) / 0.6;
  const fsName = S * (name.length > 14 ? 0.075 : 0.095);
  const card = cardQ > 0 ? h('div', { key: 'card', style: { position: 'absolute', left: 0, width: W, top: H * 0.58, textAlign: 'center', opacity: leave } }, h('div', { style: glass({ opacity: smooth(cardQ * 2.5), maxWidth: W * 0.9 }) },
    h('div', { style: { display: 'inline-block', fontFamily: 'Space Mono', fontWeight: 700, fontSize: S * 0.026, letterSpacing: '0.3em', color: '#fff', background: accent, borderRadius: S * 0.012, padding: (S * 0.006) + 'px ' + (S * 0.018) + 'px ' + (S * 0.006) + 'px ' + (S * 0.024) + 'px', opacity: smooth(cardQ * 2) } }, (P.kicker || 'YOU ARE HERE').toUpperCase()),
    name ? h('div', { style: { fontFamily: 'Inter Tight', fontWeight: 900, fontSize: fsName, lineHeight: 1.02, color: '#fff', textShadow: '0 ' + (S * 0.006) + 'px ' + (S * 0.03) + 'px rgba(0,0,0,0.75)', marginTop: S * 0.012, transform: 'translateY(' + ((1 - outCubic(cardQ)) * S * 0.04).toFixed(1) + 'px)', opacity: smooth(cardQ * 1.6) } }, name.toUpperCase()) : null,
    h('div', { style: { fontFamily: 'Space Mono', fontWeight: 700, fontSize: S * 0.03, color: '#fff', textShadow: shadow, marginTop: S * 0.02, letterSpacing: '0.06em' } }, typed(G.coords || '', (cardQ - 0.3) * 1.4)),
    G.filmed && P.time !== false ? h('div', { style: { fontFamily: 'Space Mono', fontWeight: 400, fontSize: S * 0.026, color: 'rgba(255,255,255,0.9)', marginTop: S * 0.008, letterSpacing: '0.06em' } }, typed(G.filmed, (cardQ - 0.7) * 1.4)) : null)) : null;
  // from far above the edges are dark like the edge of the earth; the dark lifts as it lands
  const far = 1 - smooth((Z - G.z0) / Math.max(1, (G.z1 - G.z0) * 0.6));
  const fadeIn = smooth(t / 0.3);
  return h(AbsoluteFill, { style: { overflow: 'hidden', background: '#02060c', opacity: fadeIn } },
    h('div', { style: { position: 'absolute', left: 0, top: 0, width: W, height: H, opacity: leave } }, pics),
    vignette(0.35 + far * 0.55),
    box({ left: 0, top: H * 0.5, width: W, height: H * 0.5, background: 'linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,' + (0.6 * smooth(cardQ)).toFixed(2) + ') 60%)' }),
    ring, land > 0 ? h('div', { style: { opacity: leave } }, pin(W / 2, H / 2, pinSize, land, accent)) : null, card, credit(G.credit, 0.135));`);

export const TRIP_ROUTE_CODE = graphicComponent('TripRoute', String.raw`
  const names = items;
  const lineColor = accent;
  ${ROUTE_PARTS}
  const icon = P.icon || 'car';
  const traveller = q > 0.002 && q < 0.999 ? vehicle(icon, head.x, head.y, head.angle, S * 0.075, '#ffffff') : null;
  // the counter: distance so far, big, at the top; a small line under it
  const cq = smooth(t / 0.5);
  const sub = P.sub || ((G.stops || []).length + ' STOPS');
  const counter = h('div', { key: 'counter', style: { position: 'absolute', left: 0, width: W, top: H * 0.13, textAlign: 'center', opacity: cq * leave } }, h('div', { style: glass() },
    h('div', { style: { fontFamily: 'Inter Tight', fontWeight: 900, fontSize: S * 0.12, lineHeight: 1, color: '#fff', textShadow: '0 ' + (S * 0.006) + 'px ' + (S * 0.03) + 'px rgba(0,0,0,0.8)', fontVariantNumeric: 'tabular-nums' } }, fmtM(d)),
    h('div', { style: { fontFamily: 'Space Mono', fontWeight: 700, fontSize: S * 0.026, letterSpacing: '0.28em', color: 'rgba(255,255,255,0.88)', marginTop: S * 0.012 } }, String(sub).toUpperCase())));
  return h(AbsoluteFill, { style: { overflow: 'hidden', background: '#0e0e10', opacity: mapIn } },
    h(Img, { src: G.map.src, style: mapStyle }), vignette(0.55), routeSvg, stopsDrawn,
    h('div', { style: { opacity: leave } }, traveller), counter, credit(G.credit));`);

export const TREK_ROUTE_CODE = graphicComponent('TrekRoute', String.raw`
  const names = items.length ? items : [];
  const lineColor = accent;
  ${ROUTE_PARTS}
  const hs = Array.isArray(G.heights) && G.heights.length === along.length ? G.heights : null;
  // the height and the climb so far, turn to turn with 4 m of slack (the server's climbOf), the open climb counted live
  let iNow = 0;
  while (iNow < along.length - 1 && along[iNow + 1] <= d) iNow += 1;
  let gain = 0;
  if (hs) {
    let ref = hs[0], ext = ref, up = null;
    for (let i = 0; i <= iNow; i += 1) {
      const e = hs[i];
      if (up === null) { if (Math.abs(e - ref) >= 4) { up = e > ref; ext = e; } continue; }
      if (up) { if (e > ext) ext = e; else if (ext - e >= 4) { gain += ext - ref; ref = ext; ext = e; up = false; } }
      else if (e < ext) ext = e; else if (e - ext >= 4) { ref = ext; ext = e; up = true; }
    }
    if (up === true) gain += ext - ref;
    if (q >= 0.999 && typeof G.gain === 'number') gain = G.gain;
  }
  const altNow = hs ? hs[iNow] : 0;
  const summitAt = hs ? hs.indexOf(Math.max.apply(null, hs)) : -1;
  // the summit gets its own pin and name (the last item), when the route climbs to it
  const sp = summitAt > 0 ? cam(G.route[summitAt]) : null;
  const sq = sp ? (d - along[summitAt]) / Math.max(1, totalM * 0.06) : -1;
  const summitName = items.length >= 2 ? items[items.length - 1] : 'SUMMIT';
  const summit = sp && sq > 0 && (G.gain || 0) >= 30 ? h('div', { key: 'summit', style: { opacity: leave } },
    h('svg', { width: S * 0.07, height: S * 0.06, viewBox: '0 0 24 20', style: { position: 'absolute', left: sp[0] - S * 0.035, top: sp[1] - S * 0.06, transform: 'scale(' + backOut(sq).toFixed(3) + ')', transformOrigin: '50% 100%', filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.5))' } },
      h('path', { d: 'M12 1 23 19H1z', fill: '#2b2620', stroke: '#fff', strokeWidth: 1.6, strokeLinejoin: 'round' }), h('path', { d: 'M12 1 16 7.5 13.6 6.4 12 8 10.4 6.4 8 7.5z', fill: '#fff' })),
    pill(sp[0], sp[1] - S * 0.03, summitName, S * 0.05, accent, '#fff', sq - 0.2, sp[0] > W * 0.62 ? 'left' : 'right')) : null;
  const hiker = q > 0.002 && q < 0.999 ? vehicle('dot', head.x, head.y, 0, S * 0.05, accent) : null;
  // the height curve: a card low in the frame (above the caption zone), filled up to where the hiker is
  const cw = W * 0.86, ch = H * 0.12, cx = (W - cw) / 2, cy = H * 0.6;
  let heightCard = null;
  if (hs) {
    const lo = Math.min.apply(null, hs), hi = Math.max.apply(null, hs);
    const span = Math.max(20, hi - lo);
    const px = (i) => (along[i] / totalM) * cw;
    const py = (i) => ch * 0.92 - ((hs[i] - lo) / span) * ch * 0.78;
    const all = hs.map((_, i) => [px(i), py(i)]);
    const upto = all.slice(0, iNow + 1);
    const nextI = Math.min(iNow + 1, along.length - 1);
    const f = clamp((d - along[iNow]) / Math.max(1, along[nextI] - along[iNow]), 0, 1);
    const tip = [px(iNow) + (px(nextI) - px(iNow)) * f, py(iNow) + (py(nextI) - py(iNow)) * f];
    upto.push(tip);
    const area = (ps) => pathOf(ps) + ' L' + ps[ps.length - 1][0].toFixed(1) + ' ' + ch + ' L0 ' + ch + ' Z';
    const ccq = smooth((t - tA * 0.6) / 0.5);
    const pad = S * 0.03;
    heightCard = h('div', { key: 'curve', style: { position: 'absolute', left: cx - pad, top: cy - pad, width: cw + pad * 2, padding: pad, boxSizing: 'border-box', borderRadius: S * 0.035, background: 'rgba(12,14,18,0.72)', boxShadow: '0 ' + (S * 0.01) + 'px ' + (S * 0.04) + 'px rgba(0,0,0,0.35)', opacity: ccq * leave, transform: 'translateY(' + ((1 - outCubic(ccq)) * S * 0.05).toFixed(1) + 'px)' } },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: S * 0.012 } },
        h('div', null,
          h('div', { style: { fontFamily: 'Space Mono', fontWeight: 700, fontSize: S * 0.022, letterSpacing: '0.24em', color: 'rgba(255,255,255,0.85)', textShadow: shadow } }, 'ALTITUDE'),
          h('div', { style: { fontFamily: 'Inter Tight', fontWeight: 900, fontSize: S * 0.06, lineHeight: 1, color: '#fff', textShadow: shadow, fontVariantNumeric: 'tabular-nums' } }, Math.round(altNow) + ' m')),
        h('div', { style: { textAlign: 'right' } },
          h('div', { style: { fontFamily: 'Space Mono', fontWeight: 700, fontSize: S * 0.022, letterSpacing: '0.24em', color: 'rgba(255,255,255,0.85)', textShadow: shadow } }, 'CLIMB'),
          h('div', { style: { fontFamily: 'Inter Tight', fontWeight: 900, fontSize: S * 0.06, lineHeight: 1, color: accent, textShadow: shadow, fontVariantNumeric: 'tabular-nums' } }, '+' + Math.round(gain) + ' m'))),
      h('div', { style: { position: 'relative', width: cw, height: ch, borderRadius: S * 0.015, background: 'rgba(255,255,255,0.05)', overflow: 'hidden' } },
        h('svg', { width: cw, height: ch, style: { position: 'absolute', left: 0, top: 0 } },
          h('defs', null, h('linearGradient', { id: 'tr-fill', x1: 0, y1: 0, x2: 0, y2: 1 }, h('stop', { offset: '0%', stopColor: accent, stopOpacity: 0.75 }), h('stop', { offset: '100%', stopColor: accent, stopOpacity: 0.08 }))),
          h('path', { d: area(all), fill: 'rgba(255,255,255,0.10)' }),
          h('path', { d: pathOf(all), fill: 'none', stroke: 'rgba(255,255,255,0.35)', strokeWidth: 1.5 }),
          h('path', { d: area(upto), fill: 'url(#tr-fill)' }),
          h('path', { d: pathOf(upto), fill: 'none', stroke: accent, strokeWidth: S * 0.004, strokeLinejoin: 'round' }),
          h('circle', { cx: tip[0], cy: tip[1], r: S * 0.008, fill: '#fff', stroke: accent, strokeWidth: S * 0.003 }))));
  }
  const cq = smooth(t / 0.5);
  const top = h('div', { key: 'top', style: { position: 'absolute', left: 0, width: W, top: H * 0.13, textAlign: 'center', opacity: cq * leave } }, h('div', { style: glass() },
    h('div', { style: { fontFamily: 'Inter Tight', fontWeight: 900, fontSize: S * 0.1, lineHeight: 1, color: '#fff', textShadow: '0 ' + (S * 0.006) + 'px ' + (S * 0.03) + 'px rgba(0,0,0,0.8)', fontVariantNumeric: 'tabular-nums' } }, fmtM(d)),
    h('div', { style: { fontFamily: 'Space Mono', fontWeight: 700, fontSize: S * 0.026, letterSpacing: '0.28em', color: 'rgba(255,255,255,0.88)', marginTop: S * 0.012 } }, String(P.sub || 'ON THE TRAIL').toUpperCase())));
  return h(AbsoluteFill, { style: { overflow: 'hidden', background: '#e8e4d8', opacity: mapIn } },
    h(Img, { src: G.map.src, style: mapStyle }), vignette(0.45), routeSvg, stopsDrawn.slice(0, 1), summit,
    // the credit goes under the height card: at its usual place it sat on the route and the summit pill (2026-12-09)
    h('div', { style: { opacity: leave } }, hiker), top, heightCard, credit(G.credit, heightCard ? 0.8 : undefined));`);
