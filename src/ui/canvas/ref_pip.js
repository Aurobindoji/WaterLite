/**
 * WaterLite v3.0 — Real-Time Original PDF/DXF Reference PiP Loupe Renderer
 * Tracks Active Lasso, Persisted Multi-Selection, Single Selected Element, or Live Cursor/Viewport at 60 FPS.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.RefPip = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  function S() { return root.WL.State.store; }
  function Vp() { return root.WL.Viewport; }
  function drawMarchingAnts(ctx, screenPts, closePath, fillRgba, antsOffset) {
    return root.WL.CanvasRenderer.drawMarchingAnts(ctx, screenPts, closePath, fillRgba, antsOffset);
  }

  /**
   * Top-Right Real-Time Original PDF / DXF Reference PiP Renderer
   * Tracks Active Lasso -> Persisted Selection -> Single Selected Element -> Live Cursor / Viewport
   * and renders the original PDF/DXF geometry + labels + synced selection outline at 60 FPS!
   */
  function drawRefPip(pCtx, pw, ph, spatialIdx, overlayState, mainW, mainH) {
    const st = S();
    const u = st.underlay;
    if (!u || !pCtx || pw < 20 || ph < 20) return null;

    const isDark = st.theme === 'dark';
    const isHi = st.lang === 'hi';
    const net = st.network;
    const nodeMap = spatialIdx ? spatialIdx.nodeMap : new Map();
    const { mouseWorld, mouseInCanvas, antsOffset } = overlayState || {};
    const zoomMul = Math.max(0.5, Math.min(4.0, Number(u.pipZoomMul) || 1.0));
    const mainZoom = Math.max(0.01, st.view.zoom || 1);

    // Determine tracked world center (cx, cy) & effective scale (pipZoom px/world-unit)
    let cx = 0, cy = 0, pipZoom = mainZoom * zoomMul;
    let modeLabel = isHi ? 'व्यू सिंक' : 'VIEW';
    let footerHint = '';

    const fitBox = (bMinX, bMaxX, bMinY, bMaxY, padFrac) => {
      const bw = Math.max(12, bMaxX - bMinX);
      const bh = Math.max(12, bMaxY - bMinY);
      const pad = 1 + (padFrac || 0.35);
      const fitZ = Math.min(pw / (bw * pad), ph / (bh * pad));
      cx = (bMinX + bMaxX) * 0.5;
      cy = (bMinY + bMaxY) * 0.5;
      pipZoom = Math.max(0.05, Math.min(40, fitZ * zoomMul));
    };

    const hasActiveLasso = st.tool === 'lasso' && Array.isArray(st.pendingPts) && st.pendingPts.length >= 2;
    const hasLassoPoly = Array.isArray(st.lassoSelectionPoly) && st.lassoSelectionPoly.length >= 3;
    const multiN = st.multiSelected ? st.multiSelected.size : 0;
    const multiL = st.multiSelectedLinks ? st.multiSelectedLinks.size : 0;

    if (hasActiveLasso) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < st.pendingPts.length; i++) {
        const p = st.pendingPts[i];
        if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
        if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
      }
      if (mouseInCanvas && mouseWorld) {
        if (mouseWorld.x < x0) x0 = mouseWorld.x; if (mouseWorld.x > x1) x1 = mouseWorld.x;
        if (mouseWorld.y < y0) y0 = mouseWorld.y; if (mouseWorld.y > y1) y1 = mouseWorld.y;
      }
      fitBox(x0, x1, y0, y1, 0.45);
      modeLabel = isHi ? 'लैसो लाइव' : 'LASSO';
      footerHint = isHi ? 'मूल फ़ाइल में लैसो क्षेत्र' : 'Live Lasso on Original';
    } else if (hasLassoPoly || multiN > 0 || multiL > 0) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      if (hasLassoPoly) {
        for (let i = 0; i < st.lassoSelectionPoly.length; i++) {
          const p = st.lassoSelectionPoly[i];
          if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
          if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
        }
      }
      if (multiN > 0 && net) {
        st.multiSelected.forEach((nid) => {
          const nd = nodeMap.get(nid);
          if (nd) {
            if (nd.x < x0) x0 = nd.x; if (nd.x > x1) x1 = nd.x;
            if (nd.y < y0) y0 = nd.y; if (nd.y > y1) y1 = nd.y;
          }
        });
      }
      if (Number.isFinite(x0)) {
        fitBox(x0, x1, y0, y1, 0.38);
      } else {
        const mc = Vp().screenToWorld((mainW || 800) * 0.5, (mainH || 500) * 0.5);
        cx = mc.x; cy = mc.y;
      }
      modeLabel = isHi ? 'चयनित क्षेत्र' : 'SELECTED';
      footerHint = isHi
        ? `चयन: ${multiN} नोड्स, ${multiL} पाइप (मूल दृश्य)`
        : `Selection: ${multiN} nodes, ${multiL} pipes`;
    } else if (st.selected && net) {
      let found = false;
      if (st.selected.kind === 'node') {
        const nd = nodeMap.get(st.selected.id) || (net.nodes || []).find((n) => n.id === st.selected.id);
        if (nd) {
          cx = nd.x; cy = nd.y;
          pipZoom = Math.max(mainZoom, 1.8) * zoomMul;
          modeLabel = isHi ? 'चुना नोड' : 'NODE';
          footerHint = `${nd.label || nd.id} • GL:${Number(nd.elevation || 0).toFixed(1)}m`;
          found = true;
        }
      } else if (st.selected.kind === 'link') {
        const lk = (net.links || []).find((l) => l.id === st.selected.id);
        if (lk) {
          const a = nodeMap.get(lk.from), b = nodeMap.get(lk.to);
          if (a && b) {
            fitBox(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y), 0.7);
            modeLabel = isHi ? 'चुना पाइप' : 'PIPE';
            footerHint = `${lk.label || lk.id} • Ø${lk.diameter || 110}mm • ${Math.round(lk.length || 0)}m`;
            found = true;
          }
        }
      } else if (st.selected.kind === 'spot') {
        const sp = (net.spots || []).find((s) => s.id === st.selected.id);
        if (sp) {
          cx = sp.x; cy = sp.y;
          pipZoom = Math.max(mainZoom, 2.0) * zoomMul;
          modeLabel = 'SPOT GL';
          footerHint = `GL: ${Number(sp.gl || 0).toFixed(2)} m`;
          found = true;
        }
      }
      if (!found) {
        const mc = Vp().screenToWorld((mainW || 800) * 0.5, (mainH || 500) * 0.5);
        cx = mc.x; cy = mc.y;
      }
    } else if (mouseInCanvas && mouseWorld) {
      cx = mouseWorld.x;
      cy = mouseWorld.y;
      pipZoom = Math.max(mainZoom, 1.35) * zoomMul;
      modeLabel = isHi ? 'कर्सर लाइव' : 'CURSOR';
      footerHint = `X:${cx.toFixed(1)} Y:${cy.toFixed(1)}`;
    } else {
      const mc = Vp().screenToWorld((mainW || 800) * 0.5, (mainH || 500) * 0.5);
      cx = mc.x; cy = mc.y;
      pipZoom = mainZoom * zoomMul;
      modeLabel = isHi ? 'व्यू सिंक' : 'VIEW';
      footerHint = `${Math.round(pipZoom * 100)}%`;
    }

    const toPipX = (wx) => pw * 0.5 + (wx - cx) * pipZoom;
    const toPipY = (wy) => ph * 0.5 + (wy - cy) * pipZoom;
    const halfW = (pw * 0.5) / pipZoom;
    const halfH = (ph * 0.5) / pipZoom;
    const vMinX = cx - halfW, vMaxX = cx + halfW;
    const vMinY = cy - halfH, vMaxY = cy + halfH;

    // 1. Clean high-contrast CAD background
    pCtx.clearRect(0, 0, pw, ph);
    pCtx.fillStyle = isDark ? '#0b1120' : '#ffffff';
    pCtx.fillRect(0, 0, pw, ph);

    // 2. Render Original PDF / DXF Geometry
    if (u.kind === 'vector' && Array.isArray(u.lines)) {
      pCtx.save();
      const batches = new Map();
      const pushLine = (ln) => {
        if (!ln || ln.maxX < vMinX || ln.minX > vMaxX || ln.maxY < vMinY || ln.minY > vMaxY) return;
        let col = ln.rgbHex || '#64748b';
        if (isDark && (col === '#000000' || col === '#101010' || col === '#111111')) col = '#cbd5e1';
        else if (isDark && (col === '#545454' || col === '#505050')) col = '#94a3b8';
        else if (!isDark && (col === '#ffffff' || col === '#f8fafc')) col = '#334155';
        const lwPx = ln.lw >= 4 ? Math.min(2.4, Math.max(1.2, 0.9 + pipZoom * 0.12)) : 1.0;
        const k = col + '|' + lwPx.toFixed(1);
        let b = batches.get(k);
        if (!b) { b = { col, lw: lwPx, list: [] }; batches.set(k, b); }
        b.list.push(ln.pts);
      };

      if (u.lineGrid && u.gridCell > 0) {
        const gc = u.gridCell;
        const gx0 = Math.floor(vMinX / gc), gx1 = Math.floor(vMaxX / gc);
        const gy0 = Math.floor(vMinY / gc), gy1 = Math.floor(vMaxY / gc);
        const cellCount = (gx1 - gx0 + 1) * (gy1 - gy0 + 1);
        if (cellCount <= 400) {
          const seen = new Set();
          const big = u.lineGrid.get('__big');
          if (big) {
            for (let i = 0; i < big.length; i++) { seen.add(big[i]); pushLine(u.lines[big[i]]); }
          }
          for (let gx = gx0; gx <= gx1; gx++) {
            for (let gy = gy0; gy <= gy1; gy++) {
              const bucket = u.lineGrid.get(`${gx},${gy}`);
              if (!bucket) continue;
              for (let i = 0; i < bucket.length; i++) {
                const idx = bucket[i];
                if (seen.has(idx)) continue;
                seen.add(idx);
                pushLine(u.lines[idx]);
              }
            }
          }
        } else {
          const step = u.lines.length > 25000 ? Math.ceil(u.lines.length / 25000) : 1;
          for (let i = 0; i < u.lines.length; i += step) pushLine(u.lines[i]);
        }
      } else {
        for (let i = 0; i < u.lines.length; i++) pushLine(u.lines[i]);
      }

      pCtx.lineCap = 'round';
      pCtx.lineJoin = 'round';
      batches.forEach((b) => {
        pCtx.strokeStyle = b.col;
        pCtx.lineWidth = b.lw;
        pCtx.beginPath();
        for (let i = 0; i < b.list.length; i++) {
          const pts = b.list[i];
          pCtx.moveTo(toPipX(pts[0].x), toPipY(pts[0].y));
          for (let k = 1; k < pts.length; k++) pCtx.lineTo(toPipX(pts[k].x), toPipY(pts[k].y));
        }
        pCtx.stroke();
      });

      // Render Original PDF / DXF Texts (GL, Pipe Dia/Length, Landmarks, Nodes) crisply inside PiP!
      if (Array.isArray(u.texts) && u.texts.length > 0) {
        const fontSize = pipZoom >= 3 ? 10.5 : 9.5;
        pCtx.font = `600 ${fontSize}px Consolas, "Segoe UI", monospace`;
        pCtx.textAlign = 'left';
        pCtx.textBaseline = 'middle';
        const occ = new Set();
        let drawn = 0;
        const maxTexts = 160;
        const drawTxt = (tx) => {
          if (drawn >= maxTexts || !tx) return;
          if (tx.x < vMinX || tx.x > vMaxX || tx.y < vMinY || tx.y > vMaxY) return;
          const sx = toPipX(tx.x), sy = toPipY(tx.y);
          const ck = `${Math.floor(sx / 38)},${Math.floor(sy / 12)}`;
          if (!tx.isGl && !tx.isPipeLbl && occ.has(ck)) return;
          occ.add(ck);
          if (tx.isGl) {
            const lbl = tx.text;
            const tw = pCtx.measureText(lbl).width + 4;
            pCtx.fillStyle = isDark ? 'rgba(120, 53, 15, 0.85)' : 'rgba(254, 243, 199, 0.92)';
            pCtx.fillRect(sx - 1, sy - fontSize * 0.6, tw, fontSize * 1.2);
            pCtx.fillStyle = isDark ? '#fde68a' : '#92400e';
            pCtx.fillText(lbl, sx + 1, sy);
          } else if (tx.isPipeLbl) {
            pCtx.fillStyle = isDark ? '#67e8f9' : '#0369a1';
            pCtx.fillText(tx.text, sx + 1, sy);
          } else if (tx.isLandmark) {
            pCtx.fillStyle = isDark ? '#93c5fd' : '#1d4ed8';
            pCtx.fillText(tx.text, sx + 1, sy);
          } else {
            pCtx.fillStyle = isDark ? '#e2e8f0' : '#334155';
            pCtx.fillText(tx.text, sx + 1, sy);
          }
          drawn++;
        };

        if (u.textGrid && u.gridCell > 0) {
          const gc = u.gridCell;
          const gx0 = Math.floor(vMinX / gc), gx1 = Math.floor(vMaxX / gc);
          const gy0 = Math.floor(vMinY / gc), gy1 = Math.floor(vMaxY / gc);
          if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) <= 400) {
            for (let gx = gx0; gx <= gx1 && drawn < maxTexts; gx++) {
              for (let gy = gy0; gy <= gy1 && drawn < maxTexts; gy++) {
                const bucket = u.textGrid.get(`${gx},${gy}`);
                if (!bucket) continue;
                for (let i = 0; i < bucket.length && drawn < maxTexts; i++) drawTxt(u.texts[bucket[i]]);
              }
            }
          } else {
            for (let i = 0; i < u.texts.length && drawn < maxTexts; i++) drawTxt(u.texts[i]);
          }
        } else {
          for (let i = 0; i < u.texts.length && drawn < maxTexts; i++) drawTxt(u.texts[i]);
        }
      }
      pCtx.restore();
    } else if (u.img && u.img.complete && u.img.naturalWidth > 0) {
      const pTLx = toPipX(u.minX), pTLy = toPipY(u.minY);
      const pBRx = toPipX(u.maxX), pBRy = toPipY(u.maxY);
      const uw = pBRx - pTLx, uh = pBRy - pTLy;
      if (Math.abs(uw) > 2 && Math.abs(uh) > 2) {
        pCtx.drawImage(u.img, Math.min(pTLx, pBRx), Math.min(pTLy, pBRy), Math.abs(uw), Math.abs(uh));
      }
    }

    // 3. Real-Time Synced Selection / Lasso Overlay on Top of Original PDF/DXF!
    pCtx.save();
    if (hasActiveLasso) {
      const pts = st.pendingPts.map((pt) => ({ x: toPipX(pt.x), y: toPipY(pt.y) }));
      if (mouseInCanvas && mouseWorld) pts.push({ x: toPipX(mouseWorld.x), y: toPipY(mouseWorld.y) });
      drawMarchingAnts(pCtx, pts, pts.length >= 3, 'rgba(56, 189, 248, 0.14)', antsOffset || 0);
    } else if (hasLassoPoly) {
      const pts = st.lassoSelectionPoly.map((pt) => ({ x: toPipX(pt.x), y: toPipY(pt.y) }));
      drawMarchingAnts(pCtx, pts, true, 'rgba(250, 204, 21, 0.12)', antsOffset || 0);
    }

    // Subtle golden markers for selected pipes & nodes so user can compare WaterLite selection vs Original file!
    if ((multiN > 0 || multiL > 0) && net) {
      if (multiL > 0) {
        pCtx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
        pCtx.lineWidth = 2.4;
        let lCnt = 0;
        const allLinks = net.links || [];
        for (let i = 0; i < allLinks.length && lCnt < 300; i++) {
          const lk = allLinks[i];
          if (!st.multiSelectedLinks || !st.multiSelectedLinks.has(lk.id)) continue;
          const a = nodeMap.get(lk.from), b = nodeMap.get(lk.to);
          if (!a || !b) continue;
          const lPts = Array.isArray(lk.vertices) && lk.vertices.length >= 2 ? lk.vertices : [a, b];
          pCtx.beginPath();
          pCtx.moveTo(toPipX(lPts[0].x), toPipY(lPts[0].y));
          for (let k = 1; k < lPts.length; k++) pCtx.lineTo(toPipX(lPts[k].x), toPipY(lPts[k].y));
          pCtx.stroke();
          lCnt++;
        }
      }
      if (multiN > 0) {
        pCtx.fillStyle = 'rgba(250, 204, 21, 0.85)';
        pCtx.strokeStyle = '#0f172a';
        pCtx.lineWidth = 0.8;
        let cnt = 0;
        st.multiSelected.forEach((nid) => {
          if (cnt > 400) return;
          const nd = nodeMap.get(nid);
          if (!nd || nd.x < vMinX || nd.x > vMaxX || nd.y < vMinY || nd.y > vMaxY) return;
          pCtx.beginPath();
          pCtx.arc(toPipX(nd.x), toPipY(nd.y), 2.5, 0, Math.PI * 2);
          pCtx.fill();
          pCtx.stroke();
          cnt++;
        });
      }
    } else if (st.selected && net) {
      if (st.selected.kind === 'node') {
        const nd = nodeMap.get(st.selected.id);
        if (nd) {
          pCtx.beginPath();
          pCtx.arc(toPipX(nd.x), toPipY(nd.y), 7, 0, Math.PI * 2);
          pCtx.strokeStyle = '#facc15';
          pCtx.lineWidth = 2;
          pCtx.stroke();
        }
      } else if (st.selected.kind === 'link') {
        const lk = (net.links || []).find((l) => l.id === st.selected.id);
        if (lk) {
          const a = nodeMap.get(lk.from), b = nodeMap.get(lk.to);
          if (a && b) {
            pCtx.beginPath();
            if (Array.isArray(lk.vertices) && lk.vertices.length >= 2) {
              pCtx.moveTo(toPipX(lk.vertices[0].x), toPipY(lk.vertices[0].y));
              for (let k = 1; k < lk.vertices.length; k++) pCtx.lineTo(toPipX(lk.vertices[k].x), toPipY(lk.vertices[k].y));
            } else {
              pCtx.moveTo(toPipX(a.x), toPipY(a.y));
              pCtx.lineTo(toPipX(b.x), toPipY(b.y));
            }
            pCtx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
            pCtx.lineWidth = 3;
            pCtx.stroke();
          }
        }
      }
    }

    // 4. Live Cursor Crosshair in PiP (exact 1:1 point on Original PDF/DXF!)
    if (mouseInCanvas && mouseWorld && mouseWorld.x >= vMinX && mouseWorld.x <= vMaxX && mouseWorld.y >= vMinY && mouseWorld.y <= vMaxY) {
      const mx = toPipX(mouseWorld.x), my = toPipY(mouseWorld.y);
      pCtx.strokeStyle = '#38bdf8';
      pCtx.lineWidth = 1.2;
      pCtx.beginPath();
      pCtx.moveTo(mx - 9, my); pCtx.lineTo(mx - 3, my);
      pCtx.moveTo(mx + 3, my); pCtx.lineTo(mx + 9, my);
      pCtx.moveTo(mx, my - 9); pCtx.lineTo(mx, my - 3);
      pCtx.moveTo(mx, my + 3); pCtx.lineTo(mx, my + 9);
      pCtx.stroke();
      pCtx.beginPath();
      pCtx.arc(mx, my, 2.2, 0, Math.PI * 2);
      pCtx.fillStyle = '#ef4444';
      pCtx.fill();
    }
    pCtx.restore();

    return { modeLabel, footerHint: footerHint || `${Math.round(pipZoom * 100)}%` };
  }

  return { drawRefPip };
});
