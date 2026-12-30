/**
 * WaterLite — Saved projects: files in the user's folder (desktop) or the app's own storage (browser),
 * and the copy of unsaved work that is opened again after an update or a crash.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Projects = api;
})(typeof self !== 'undefined' ? self : globalThis, function (root) {
  'use strict';

  const MOVED_KEY = 'wl3_projects_moved_v1';
  const State = () => root.WL.State;
  const S = () => State().store;
  const desktop = () => (root.WL.UI && root.WL.UI.getTauriInvoke ? root.WL.UI.getTauriInvoke() : null);
  const isDesktop = () => Boolean(desktop());
  // Every answer has ok; a command that breaks off becomes an answer too
  const call = (cmd, args) => Promise.resolve().then(() => desktop()(cmd, args)).then((r) => r || { ok: false }, (e) => ({ ok: false, error: String((e && e.message) || e) }));
  const sameName = (a, b) => Boolean(a && b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

  let last = { folder: '', projects: [], error: null };

  /** { folder, projects: [{ name, module, savedAt }] newest first, error }. folder is '' in the browser. */
  async function list() {
    if (isDesktop()) {
      await moveOldProjects();
      const r = await call('list_projects');
      last = { folder: r.folder || '', error: r.error || null, projects: (r.projects || []).map((p) => ({ name: p.name, module: p.module, savedAt: p.saved_at_ms })) };
    } else {
      const all = State().listSavedProjects();
      const projects = Object.keys(all).map((name) => ({ name, module: all[name].module || '', savedAt: Date.parse(all[name].savedAt) || 0 }));
      last = { folder: '', error: null, projects: projects.sort((a, b) => b.savedAt - a.savedAt) };
    }
    return last;
  }

  // Up to 3.9.14 the projects stood in the app's own storage. They become files once, each with the rates in use now; the old
  // ones are left where they are.
  let moving = null;
  function moveOldProjects() {
    moving = moving || (async () => {
      const store = root.localStorage;
      if (!store || store.getItem(MOVED_KEY)) return;
      const all = State().listSavedProjects();
      for (const name of Object.keys(all)) {
        if (!all[name] || !all[name].network) continue;
        const text = JSON.stringify(State().recordFile(all[name]));
        const at = Date.parse(all[name].savedAt);
        const put = (as) => call('save_project', { name: as, text, overwrite: false, savedAtMs: at > 0 ? at : null });
        let r = await put(name);
        for (let n = 2; r.exists && n < 50; n++) {
          if ((await call('read_project', { name: r.name })).text === text) { r = { ok: true }; break; } // moved by a start that broke off
          r = await put(`${name} (${n})`);
        }
        if (!r.ok) { moving = null; return; } // not all of them: again with the next list
      }
      store.setItem(MOVED_KEY, new Date().toISOString());
    })();
    return moving;
  }

  /**
   * Save the open project. { ok, exists, name, error, skippedZoning }; exists: another project has this name and `replace` was not given.
   */
  async function save(name, replace) {
    const st = S();
    const want = String(name || st.projectName || '').trim() || 'waterlite_project';
    const overwrite = Boolean(replace) || sameName(want, st.projectKey);
    if (!isDesktop()) {
      const there = Object.keys(State().listSavedProjects()).find((k) => sameName(k, want));
      if (there && !overwrite) return { ok: false, exists: true, name: there };
      const saved = State().saveCurrentProject(there || want);
      if (!st.lastSaveOk) return { ok: false, name: saved, error: st.lastSaveError };
      st.projectKey = saved;
      await keep(null);
      return { ok: true, name: saved, skippedZoning: st.lastSaveSkippedZoning };
    }
    const was = [st.projectName, st.network];
    st.projectName = want;
    const mark = State().workFingerprint();
    const r = await call('save_project', { name: want, text: JSON.stringify(State().projectFile()), overwrite, savedAtMs: null });
    if (!r.ok) { if (st.projectName === want) st.projectName = was[0]; return r; }
    if (st.network === was[1]) { // else another project was opened meanwhile
      st.projectName = st.projectKey = r.name;
      State().markWorkClean(mark);
      if (!State().hasUnsavedWork()) await keep(null);
    }
    return r;
  }

  /** Read a project. Returns { ok, error, module (which app it belongs to, '' = not told), apply }; apply() puts it in place of the open one. */
  async function read(name) {
    if (!isDesktop()) {
      const there = Boolean((State().listSavedProjects()[name] || {}).network);
      return { ok: there, module: there ? State().kindOf(State().listSavedProjects()[name]) : '', apply: () => { State().loadSavedProject(name); S().projectKey = name; } };
    }
    const r = await call('read_project', { name });
    if (!r.ok) return r;
    let file = null;
    try { file = JSON.parse(r.text); } catch (_) { /* told below */ }
    if (!isNetwork(file)) return { ok: false, error: 'not a WaterLite project' };
    return { ok: true, module: State().kindOf(file), apply: () => {
      if (!State().openProjectFile(file, r.name)) State().openProjectFile(Object.assign({}, file, { waterliteProject: { module: file.waterliteModule } }), r.name);
      S().projectName = S().projectKey = r.name; // the file may have been renamed or copied outside
    } };
  }
  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  /** Is this parsed JSON a network or project of WaterLite? */
  function isNetwork(net) {
    const list = (v) => Array.isArray(v) && (!v.length || v.some(isObj)); // an entry that is none is told by the check of the file
    return isObj(net) && list(net.nodes) && (net.links === undefined || list(net.links));
  }

  async function rename(name, to) {
    const want = String(to || '').trim();
    if (!want || want === name) return { ok: false, same: true };
    let r;
    if (isDesktop()) r = await call('rename_project', { name, to: want });
    else {
      const there = Object.keys(State().listSavedProjects()).find((k) => k !== name && sameName(k, want));
      r = there ? { ok: false, exists: true, name: there } : { ok: State().renameSavedProject(name, want), name: want };
    }
    if (r.ok && S().projectKey === name) S().projectName = S().projectKey = r.name;
    return r;
  }

  /** Desktop: moved into "Deleted" in the same folder. Browser: gone. */
  async function remove(name) {
    const r = isDesktop() ? await call('remove_project', { name }) : { ok: State().removeSavedProject(name) };
    if (r.ok && S().projectKey === name) {
      S().projectKey = null;
      State().markWorkClean('removed'); // what is open is now saved nowhere
    }
    return r;
  }

  const chooseFolder = () => call('choose_projects_folder');
  const openFolder = () => call('open_projects_folder');

  // --- The copy of unsaved work ---
  let keptMark = null; // of what the copy holds; null: there is no copy
  async function keep(copy) {
    if (!copy) {
      if (keptMark === null) return true;
      keptMark = null;
      if (isDesktop()) return (await call('keep_unsaved_work', { text: null })).ok;
      State().dropKept();
      return true;
    }
    const mark = State().workFingerprint();
    const ok = isDesktop() ? (await call('keep_unsaved_work', { text: JSON.stringify(copy) })).ok : State().keepInStorage(copy);
    if (ok) keptMark = mark;
    return ok;
  }

  /** Bring the copy up to date with the open work. False when that was needed and failed. */
  async function autosave() {
    if (!State().hasUnsavedWork()) return keep(null);
    return State().workFingerprint() === keptMark ? true : keep(State().workCopy(''));
  }

  /** Before an update closes the app. */
  async function keepForUpdate(version) {
    if (!isDesktop()) return State().keepForUpdate(version);
    return { ok: await keep(State().workCopy(version)) };
  }

  /** The update did not start: back to the usual copy, or to none. */
  async function dropForUpdate() {
    if (!isDesktop()) State().dropKept();
    keptMark = 'of an update';
    return autosave();
  }

  /** Work left by an update or a window that ended unexpectedly: { copy, forget }, or null. */
  async function findKept() {
    const stored = State().keptInStorage();
    if (isObj(stored)) return { copy: stored, forget: async () => State().dropKept() };
    if (!isDesktop()) return null;
    const r = await call('find_unsaved_work');
    if (!r.ok || !r.text) return null;
    const forget = () => call('forget_unsaved_work', { id: r.name });
    try {
      const copy = JSON.parse(r.text);
      if (isObj(copy) && copy.record && isNetwork(copy.record.network)) return { copy, forget };
    } catch (_) { /* cut short: nothing to open */ }
    await forget();
    return null;
  }

  return { isDesktop, list, lastList: () => last, save, read, rename, remove, chooseFolder, openFolder, isNetwork, keep, autosave, keepForUpdate, dropForUpdate, findKept, sameName };
});
