/**
 * Wardrobe. Outfits and grooming are written once, when you ask, instead of by the tracker every
 * message. Styles and saved outfits live in a lorebook; what someone has on travels in the tracker.
 * Tracker Enhanced calls globalThis.WardrobeTracker from its generation.js (tracker-enhanced-wardrobe.patch).
 */
import { createWorldInfoEntry } from '../../../world-info.js';
import * as W from './core.js';

const ID = 'wardrobe';
const DEFAULTS = { book: '~ Wardrobe', profile: '', ui: { mode: 'float', x: null, y: null, w: 480, h: 720 } };
const ctx = () => SillyTavern.getContext();
const trk = () => ctx().extensionSettings['tracker-enhanced'];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function cfg() {
    const es = ctx().extensionSettings;
    es[ID] = Object.assign({}, DEFAULTS, es[ID]);
    return es[ID];
}

// ------------------------------------------------------------- lorebook
async function loadBook() {
    const c = ctx(), name = cfg().book;
    if (!c.getWorldInfoNames().includes(name)) return { entries: {} };
    const d = await c.loadWorldInfo(name);
    if (!d?.entries) throw new Error(`Couldn't read the "${name}" lorebook.`);
    return d;
}
let people = {};
async function refresh() { people = W.readBook(await loadBook()); return people; }

async function editBook(fn) {
    const c = ctx(), name = cfg().book;
    const isNew = !c.getWorldInfoNames().includes(name);
    const data = await loadBook();
    fn(data);
    await c.saveWorldInfo(name, data, true);
    if (isNew) await c.updateWorldInfoList();
    c.reloadWorldInfoEditor(name);
    await refresh();
}
function putEntry(data, title, content) {
    let e = Object.values(data.entries).find((x) => String(x.comment || '').trim().toLowerCase() === title.toLowerCase());
    if (!e) {
        e = createWorldInfoEntry(cfg().book, data);
        // disabled: the story already gets outfits through the tracker, so this must not be sent twice
        Object.assign(e, { comment: title, key: [], disable: true, addMemo: true });
    }
    e.content = content;
}
const personKey = (name) => W.keyFor(people, name);

// ------------------------------------------------------------- tracker
function latestTracker() {
    const chat = ctx().chat || [];
    for (let i = chat.length - 1; i >= 0; i--) if (chat[i]?.tracker && Object.keys(chat[i].tracker).length) return { i, t: chat[i].tracker };
    return null;
}
function currentLook(name) {
    const c = ctx(), groups = W.clothedGroups(trk()?.trackerDef);
    const rec = c.chatMetadata?.[ID]?.worn || {};
    const k = W.keyFor(rec, name);
    const get = (field, part) => {
        const past = W.lastWorn(c.chat || [], groups, name, field, (c.chat || []).length);
        const r = k !== undefined ? rec[k] : null;
        return r?.[part] && (!past || past.at < r.at) ? r[part] : past?.value || '';
    };
    return { outfit: get('Outfit', 'outfit'), grooming: get('Grooming', 'grooming') };
}

globalThis.WardrobeTracker = {
    /** Called by Tracker Enhanced on each new tracker. */
    async dress(tracker, mesNum) {
        const c = ctx();
        await refresh();
        const def = (n) => { const p = people[personKey(n)]; return p?.outfits.find((o) => /^default$/i.test(o.label)) || null; };
        const bare = W.dress(tracker, mesNum, c.chat, trk().trackerDef, c.chatMetadata?.[ID]?.worn || {}, def);
        if (bare.length) toastr.info(`No outfit yet: ${esc(bare.join(', '))}. Click to make one.`, 'Wardrobe', { timeOut: 8000, onclick: () => open(bare[0]) });
    },
    stripHanded: (lk) => W.stripHanded(lk, trk().trackerDef),
};

async function wear(name, look) {
    const c = ctx();
    if (!c.getCurrentChatId() || !c.chat?.length) throw new Error('Open a chat first.');
    const at = c.chat.length - 1;
    const meta = c.chatMetadata[ID] ??= {};
    const worn = meta.worn ??= {};
    const k = W.keyFor(worn, name);
    if (k !== undefined && k !== name) delete worn[k];
    worn[name] = { outfit: look.outfit, grooming: look.grooming, at };
    let shown = false;
    const lt = latestTracker();
    if (lt) {
        for (const g of W.clothedGroups(trk()?.trackerDef)) {
            const key = W.keyFor(lt.t[g.name], name);
            if (key === undefined) continue;
            const has = (f) => Object.values(g.nestedFields).some((n) => n.name === f);
            if (look.outfit && has('Outfit')) lt.t[g.name][key].Outfit = look.outfit;
            if (look.grooming && has('Grooming')) lt.t[g.name][key].Grooming = look.grooming;
            worn[name].at = lt.i;   // swiping or regenerating that message keeps the change
            shown = true;
        }
    }
    await c.saveMetadata();   // saves the chat, trackers included
    if (shown) {
        try {
            const { TrackerPreviewManager } = await import('../SillyTavern-Tracker/src/ui/trackerPreviewManager.js');
            TrackerPreviewManager.updatePreview(lt.i);
        } catch (e) { console.warn('[Wardrobe] tracker preview not refreshed', e); }
    }
    return shown;
}

// ------------------------------------------------------------- asking the model
function aboutText(name) {
    const c = ctx();
    let t = '';
    if (W.sameName(c.name1, name)) t = c.powerUserSettings?.persona_description || '';
    else { const ch = c.groupId ? c.characters.find((x) => W.sameName(x.name, name)) : c.characters[c.characterId]; if (ch && W.sameName(ch.name, name)) t = ch.description || ''; }
    return c.substituteParams(t).slice(0, 2500);
}
function sceneText() {
    const t = latestTracker()?.t;
    return t ? [t.Time, t.Location, t.Weather].filter((x) => typeof x === 'string' && x && !x.startsWith('<')).join('; ') : '';
}
async function ask(opts) {
    const c = ctx(), svc = c.ConnectionManagerRequestService;
    const profiles = c.extensionSettings.connectionManager?.profiles || [];
    const want = cfg().profile;
    const p = profiles.find((x) => x.id === want) || profiles.find((x) => x.name === trk()?.selectedProfile) || profiles.find((x) => x.id === c.extensionSettings.connectionManager?.selectedProfile);
    if (!p) throw new Error('Pick a connection profile at the bottom of the Wardrobe window.');
    const res = await svc.sendRequest(p.id, W.buildRequest(opts), 3000, { extractData: true, includePreset: true });
    return W.parseReply(typeof res === 'string' ? res : res?.content);
}

// ------------------------------------------------------------- window
// Styled after Living World, Lorekeeper and Dossier: Yggdrasil's --lrt-* colours, full screen or pulled out.
const icon = (n, extra = '') => `<i class="fa-solid ${n} ${extra}" aria-hidden="true"></i>`;
const btn = (act, ic, label, cls = '', attrs = '') => `<button type="button" class="wd-btn ${cls}" data-act="${act}" ${attrs}>${icon(ic)}<span>${label}</span></button>`;
const isPhone = () => window.matchMedia?.('(max-width: 760px)').matches;
const ui = { root: null, who: '', page: 'person', draft: null, ask: '', opts: { scene: true, now: false, recent: false }, busy: false, newName: '' };

function present() {
    const t = latestTracker()?.t, out = [];
    if (t) for (const g of W.clothedGroups(trk()?.trackerDef)) for (const n of Object.keys(t[g.name] || {})) if (n && !n.startsWith('<') && !out.some((x) => W.sameName(x, n))) out.push(n);
    return out;
}
const closetOnly = (here) => Object.keys(people).filter((n) => !here.some((x) => W.sameName(x, n))).sort();
const handedAny = () => W.clothedGroups(trk()?.trackerDef).some((g) => W.isHanded(g));

function choose(name) {
    ui.who = name;
    ui.page = 'person';
    const p = people[personKey(name)];
    ui.draft = { ...currentLook(name), label: '', style: p?.style || '' };
}

export async function open(name = '') {
    try { await refresh(); } catch (e) { toastr.error(esc(e.message), 'Wardrobe'); return; }
    if (!ui.root) build();
    const pick = name || (ui.who && (present().concat(Object.keys(people))).some((x) => W.sameName(x, ui.who)) ? ui.who : present()[0] || Object.keys(people)[0] || '');
    if (pick && (!W.sameName(pick, ui.who) || !ui.draft)) choose(pick);
    if (!pick) ui.page = 'new';
    ui.root.hidden = false;
    applyMode();
    render();
}
function close() { if (ui.root) ui.root.hidden = true; }
const isOpen = () => !!ui.root && !ui.root.hidden;

function build() {
    const r = document.createElement('div');
    r.className = 'wd-ws';
    r.hidden = true;
    r.setAttribute('role', 'dialog');
    r.setAttribute('aria-label', 'Wardrobe');
    document.body.append(r);
    ui.root = r;
    r.addEventListener('click', (e) => onClick(e).catch((err) => { console.error('[Wardrobe]', err); toastr.error(esc(err?.cause?.message || err?.message || err), 'Wardrobe'); }));
    r.addEventListener('input', onInput);
    r.addEventListener('change', onChange);
    r.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    r.addEventListener('pointerdown', (e) => {
        if (cfg().ui.mode !== 'float' || isPhone()) return;
        const bar = e.target.closest('.wd-top');
        if (!bar || e.target.closest('button, input, select, a, label')) return;
        const start = { x: e.clientX, y: e.clientY, left: r.offsetLeft, top: r.offsetTop };
        bar.setPointerCapture(e.pointerId);
        const move = (ev) => {
            r.style.left = `${Math.max(0, Math.min(window.innerWidth - 120, start.left + ev.clientX - start.x))}px`;
            r.style.top = `${Math.max(0, Math.min(window.innerHeight - 60, start.top + ev.clientY - start.y))}px`;
        };
        const up = () => {
            bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up);
            cfg().ui.x = r.offsetLeft; cfg().ui.y = r.offsetTop; ctx().saveSettingsDebounced();
        };
        bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', up);
    });
    let t = null;
    new ResizeObserver(() => {
        if (cfg().ui.mode !== 'float' || isPhone() || r.hidden) return;
        clearTimeout(t);
        t = setTimeout(() => { cfg().ui.w = r.offsetWidth; cfg().ui.h = r.offsetHeight; ctx().saveSettingsDebounced(); }, 300);
    }).observe(r);
    window.addEventListener('resize', () => { if (isOpen()) applyMode(); });
}

function applyMode() {
    const r = ui.root, u = cfg().ui, float = u.mode === 'float';
    r.classList.toggle('is-float', float);
    r.classList.toggle('is-full', !float);
    if (float && !isPhone()) {
        const w = Math.max(360, Math.min(window.innerWidth - 20, Number(u.w) || 480));
        const h = Math.max(360, Math.min(window.innerHeight - 20, Number(u.h) || 720));
        const x = Number.isFinite(u.x) ? u.x : window.innerWidth - w - 24;
        const y = Number.isFinite(u.y) ? u.y : 60;
        Object.assign(r.style, { width: `${w}px`, height: `${h}px`, left: `${Math.max(0, Math.min(window.innerWidth - 120, x))}px`, top: `${Math.max(0, Math.min(window.innerHeight - 60, y))}px` });
    } else Object.assign(r.style, { width: '', height: '', left: '', top: '' });
}

function render() {
    const r = ui.root;
    if (!r || r.hidden) return;
    const float = cfg().ui.mode === 'float';
    const scroll = r.querySelector('.wd-main')?.scrollTop ?? 0;
    const here = present(), others = closetOnly(here);
    const row = (n, ic) => `<button type="button" class="wd-row ${ui.page === 'person' && W.sameName(n, ui.who) ? 'is-current' : ''}" data-act="pick" data-name="${esc(n)}" title="${esc(n)}">${icon(ic)}<span class="wd-grow wd-row-label">${esc(n)}</span>${people[personKey(n)]?.outfits.length ? `<small>${people[personKey(n)].outfits.length}</small>` : ''}</button>`;
    const side = `
        <nav class="wd-side" aria-label="People">
            ${float ? '' : `<div class="wd-side-card">${sideCard()}</div>`}
            ${here.length ? `<h4 class="wd-section">In the scene</h4>${here.map((n) => row(n, 'fa-user')).join('')}` : ''}
            ${others.length ? `<h4 class="wd-section">In the closet</h4>${others.map((n) => row(n, 'fa-shirt')).join('')}` : ''}
            <button type="button" class="wd-row ${ui.page === 'new' ? 'is-current' : ''}" data-act="page-new" title="Someone else">${icon('fa-plus')}<span class="wd-grow wd-row-label">Someone else</span></button>
            ${float ? `<button type="button" class="wd-row ${ui.page === 'settings' ? 'is-current' : ''}" data-act="page-settings" title="Settings">${icon('fa-sliders')}</button>` : `<div class="wd-divider"></div>
            <div class="wd-side-actions">${btn('page-settings', 'fa-sliders', 'Settings', ui.page === 'settings' ? 'is-on' : '')}</div>`}
        </nav>`;
    const title = ui.page === 'settings' ? 'Settings' : ui.page === 'new' ? 'Someone else' : ui.who;
    const explain = ui.page === 'settings' ? 'Who writes outfits, and which model designs them.'
        : ui.page === 'new' ? 'Anyone who isn\'t in the scene or the closet yet.'
            : 'What they have on, their style, and the outfits saved for them.';
    r.innerHTML = `
        ${topBar(float)}
        <div class="wd-body">${side}
            <main class="wd-main">
                <div class="wd-head">
                    <span class="wd-crumb">Wardrobe ${icon('fa-chevron-right')} ${esc(ctx().name2 || 'Chat')}</span>
                    <h2 class="wd-title">${esc(title)}</h2>
                    ${float ? '' : `<p class="wd-explain">${esc(explain)}</p>`}
                </div>
                <div class="wd-pane">${ui.page === 'settings' ? paneSettings() : ui.page === 'new' ? paneNew() : panePerson()}</div>
            </main>
        </div>`;
    const main = r.querySelector('.wd-main');
    if (main) main.scrollTop = scroll;
}

function topBar(float) {
    const status = handedAny()
        ? `<span class="wd-pill is-accent" title="The tracker carries outfits forward without rewriting them">${icon('fa-hand')} Wardrobe holds outfits</span>`
        : `<span class="wd-pill" title="The tracker model notices changes and writes outfits">${icon('fa-wand-magic-sparkles')} Tracker writes outfits</span>`;
    return `
        <header class="wd-top" ${float ? 'title="Drag to move"' : ''}>
            ${float ? `<span class="wd-grip">${icon('fa-grip-vertical')}</span>` : `<button type="button" class="wd-icon-btn" data-act="close" aria-label="Back" title="Back">${icon('fa-arrow-left')}</button>`}
            <div class="wd-brand">
                <span class="wd-kicker">${icon('fa-shirt')} Wardrobe</span>
                <span class="wd-brand-title">${esc(ctx().name2 || 'Outfits')}</span>
            </div>
            ${float ? '' : `<span class="wd-status">${status}</span>`}
            <span class="wd-grow"></span>
            ${float
        ? `<button type="button" class="wd-icon-btn wd-small" data-act="mode-full" title="Expand to full screen">${icon('fa-maximize')}</button>
                   <button type="button" class="wd-icon-btn wd-small" data-act="close" title="Close">${icon('fa-xmark')}</button>`
        : `<button type="button" class="wd-btn" data-act="mode-float" title="Pull it out into a window beside the chat">${icon('fa-up-right-from-square')}<span>Pull out</span></button>`}
        </header>`;
}

function sideCard() {
    const t = latestTracker()?.t;
    const ok = (v) => typeof v === 'string' && v && !v.startsWith('<');
    if (!t) return `<div class="wd-sc-row">${icon('fa-circle-info')}<span class="wd-faint">No tracker in this chat yet</span></div>`;
    return [['fa-clock', t.Time], ['fa-location-dot', t.Location], ['fa-cloud-sun', t.Weather]]
        .filter(([, v]) => ok(v)).map(([i, v]) => `<div class="wd-sc-row">${icon(i)}<span>${esc(v)}</span></div>`).join('');
}

const tog = (k, ic, label) => `<label class="wd-toggle ${ui.opts[k] ? 'is-on' : ''}"><input type="checkbox" data-opt="${k}" ${ui.opts[k] ? 'checked' : ''}>${icon(ic)} ${label}</label>`;

function panePerson() {
    if (!ui.who) return paneNew();
    const d = ui.draft, p = people[personKey(ui.who)], now = currentLook(ui.who);
    const changed = (d.outfit || '') !== (now.outfit || '') || (d.grooming || '') !== (now.grooming || '');
    const closet = p?.outfits.length
        ? `<div class="wd-list">${p.outfits.map((o, i) => `
            <div class="wd-list-row">
                ${icon('fa-shirt')}
                <div class="wd-grow">
                    <b>${esc(o.label)}</b>${/^default$/i.test(o.label) ? ' <span class="wd-chip is-accent">first appearance</span>' : ''}
                    <p class="wd-card-sub">${esc((o.outfit || '').slice(0, 140))}${(o.outfit || '').length > 140 ? '…' : ''}</p>
                    <div class="wd-card-actions">${btn('closet-wear', 'fa-person-dress', 'Wear', 'wd-sm', `data-i="${i}"`)}${btn('closet-load', 'fa-pen', 'Edit', 'wd-sm', `data-i="${i}"`)}
                        <button type="button" class="wd-icon-btn wd-small" data-act="closet-del" data-i="${i}" title="Delete this outfit">${icon('fa-trash-can')}</button></div>
                </div>
            </div>`).join('')}</div>`
        : `<p class="wd-hint">Nothing saved for ${esc(ui.who)} yet. Save an outfit below to keep it for any chat. One named "Default" is put on the first time they appear.</p>`;
    return `
        <section class="wd-box ${changed ? 'is-editing' : ''}">
            <h4>${icon('fa-person-dress')} ${changed ? 'New look' : 'Wearing now'}</h4>
            <label class="wd-field"><span>Grooming</span><textarea class="wd-input" rows="2" data-k="grooming" placeholder="Hair, then makeup or facial hair">${esc(d.grooming)}</textarea></label>
            <label class="wd-field"><span>Outfit</span><textarea class="wd-input" rows="6" data-k="outfit" placeholder="Items separated by semicolons">${esc(d.outfit)}</textarea></label>
            <div class="wd-card-actions">
                ${btn('wear', 'fa-check', 'Wear it now', 'wd-primary')}
                ${changed ? btn('revert', 'fa-rotate-left', 'Back to what they have on') : ''}
            </div>
            <div class="wd-inline">
                <input class="wd-input wd-grow" data-k="label" placeholder="Name this outfit" value="${esc(d.label)}">
                ${btn('save', 'fa-floppy-disk', 'Save to closet')}
            </div>
        </section>
        <section class="wd-box">
            <h4>${icon('fa-wand-magic-sparkles')} Make an outfit</h4>
            <label class="wd-field"><span>Clothing style <small>saved for every chat</small></span><textarea class="wd-input" rows="3" data-k="style" placeholder="What they tend to wear: colors, cuts, era, things they'd never put on.">${esc(d.style)}</textarea></label>
            <label class="wd-field"><span>What do you need?</span><textarea class="wd-input" rows="2" data-ask="1" placeholder="A winter feast. Or: jacket off, hair up. Empty for something that fits.">${esc(ui.ask)}</textarea></label>
            <div class="wd-chip-row">${tog('scene', 'fa-cloud-sun', 'Match time, place and weather')}${tog('now', 'fa-shirt', 'Start from what they have on')}${tog('recent', 'fa-message', 'Read the last message')}</div>
            <div class="wd-card-actions">${ui.busy ? `<button type="button" class="wd-btn wd-primary" disabled>${icon('fa-spinner', 'fa-spin')}<span>Making it…</span></button>` : btn('make', 'fa-wand-magic-sparkles', 'Make an outfit', 'wd-primary')}
                <small>It goes in the box above for you to check before anyone wears it.</small></div>
        </section>
        <h4 class="wd-sub">${icon('fa-door-closed')} Closet</h4>
        ${closet}`;
}

function paneNew() {
    return `
        <section class="wd-box">
            <label class="wd-field"><span>Name</span><input class="wd-input" data-new="1" value="${esc(ui.newName)}" placeholder="As the tracker writes it, e.g. Pepper"></label>
            <div class="wd-card-actions">${btn('new-go', 'fa-arrow-right', 'Open', 'wd-primary')}</div>
            <p class="wd-hint">Anyone you save a style or outfit for stays in the closet list. Use the name the tracker uses, so the outfit lands on the right person.</p>
        </section>`;
}

function paneSettings() {
    const groups = W.clothedGroups(trk()?.trackerDef);
    const profiles = ctx().extensionSettings.connectionManager?.profiles || [];
    const label = (g) => (g.name === 'Characters' ? 'Main cast' : g.name === 'SupportingCast' ? 'Supporting cast' : g.name);
    return `
        <section class="wd-box">
            <h4>${icon('fa-hand')} Who writes outfits</h4>
            <p class="wd-hint">Normally the tracker model notices clothing changes and writes outfits, using SAME when nothing changed. Tick a group to have the tracker carry their outfits forward untouched instead; then they only change when you wear something new here.</p>
            <div class="wd-chip-row">${groups.map((g) => `<label class="wd-toggle ${W.isHanded(g) ? 'is-on' : ''}"><input type="checkbox" data-hand="${esc(g.name)}" ${W.isHanded(g) ? 'checked' : ''}>${icon('fa-lock')} ${esc(label(g))}</label>`).join('') || '<small>No tracker fields named Outfit or Grooming were found.</small>'}</div>
        </section>
        <section class="wd-box">
            <h4>${icon('fa-plug')} Model for new outfits</h4>
            <label class="wd-field"><span>Connection profile</span><select class="wd-input" data-profile="1"><option value="">Same as the tracker</option>${profiles.map((p) => `<option value="${esc(p.id)}" ${p.id === cfg().profile ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        </section>
        <section class="wd-box">
            <h4>${icon('fa-book')} Where things are kept</h4>
            <div class="wd-kv"><span>Styles and saved outfits</span><b>${esc(cfg().book)} lorebook</b></div>
            <div class="wd-kv"><span>What someone has on</span><b>This chat's tracker</b></div>
            <p class="wd-hint">The lorebook's entries stay disabled on purpose: the story already gets outfits from the tracker.</p>
        </section>`;
}

function onInput(e) {
    const t = e.target;
    if (t.dataset.k && ui.draft) {
        ui.draft[t.dataset.k] = t.value;
        if (t.dataset.k === 'grooming' || t.dataset.k === 'outfit') {
            const now = currentLook(ui.who);
            const changed = (ui.draft.outfit || '') !== (now.outfit || '') || (ui.draft.grooming || '') !== (now.grooming || '');
            const box = t.closest('.wd-box');
            if (box && box.classList.contains('is-editing') !== changed) { box.classList.toggle('is-editing', changed); box.querySelector('h4').lastChild.textContent = changed ? ' New look' : ' Wearing now'; }
        }
    }
    if (t.dataset.ask) ui.ask = t.value;
    if (t.dataset.new) ui.newName = t.value;
}

async function onChange(e) {
    const t = e.target;
    if (t.dataset.opt) { ui.opts[t.dataset.opt] = t.checked; t.closest('.wd-toggle')?.classList.toggle('is-on', t.checked); }
    if (t.dataset.k === 'style') saveStyle().catch((err) => toastr.error(esc(err.message), 'Wardrobe'));
    if (t.dataset.hand) {
        const tk = trk();
        W.handOver(tk.trackerDef, t.dataset.hand, t.checked);
        const preset = tk.presets?.[tk.selectedPreset];
        if (preset?.trackerDef) W.handOver(preset.trackerDef, t.dataset.hand, t.checked);
        ctx().saveSettingsDebounced();
        render();
    }
    if (t.dataset.profile) { cfg().profile = t.value; ctx().saveSettingsDebounced(); }
}

async function saveStyle() {
    const s = (ui.draft?.style || '').trim();
    const p = people[personKey(ui.who)];
    if (!ui.who || s === (p?.style || '').trim()) return;
    const title = personKey(ui.who) || ui.who;
    await editBook((d) => putEntry(d, title, s));
}

async function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act, d = ui.draft;
    const who = ui.who, title = () => personKey(who) || who;
    switch (act) {
        case 'close': return close();
        case 'mode-full': cfg().ui.mode = 'full'; ctx().saveSettingsDebounced(); applyMode(); return render();
        case 'mode-float': cfg().ui.mode = 'float'; ctx().saveSettingsDebounced(); applyMode(); return render();
        case 'pick': await saveStyle(); choose(b.dataset.name); return render();
        case 'page-new': ui.page = 'new'; return render();
        case 'page-settings': ui.page = 'settings'; return render();
        case 'new-go': {
            const n = ui.newName.trim();
            if (!n) throw new Error('Type a name first.');
            ui.newName = ''; choose(n); return render();
        }
        case 'revert': Object.assign(d, currentLook(who)); return render();
        case 'wear': {
            if (!d.outfit.trim() && !d.grooming.trim()) throw new Error('There is no outfit to wear yet.');
            const shown = await wear(who, { outfit: d.outfit.trim(), grooming: d.grooming.trim() });
            toastr.success(shown ? `${esc(who)} is wearing it.` : `${esc(who)} will be wearing it when they next appear.`, 'Wardrobe');
            return render();
        }
        case 'save': {
            const label = d.label.trim();
            if (!d.outfit.trim()) throw new Error('There is no outfit to save yet.');
            if (!label) throw new Error('Name the outfit first.');
            await saveStyle();
            await editBook((data) => putEntry(data, title() + W.SEP + label, W.formatOutfit({ grooming: d.grooming.trim(), outfit: d.outfit.trim() })));
            toastr.success(`Saved ${esc(title() + W.SEP + label)}.`, 'Wardrobe');
            return render();
        }
        case 'closet-wear': case 'closet-load': {
            const o = people[personKey(who)]?.outfits[Number(b.dataset.i)];
            if (!o) return;
            Object.assign(d, { outfit: o.outfit, grooming: o.grooming || d.grooming, label: o.label });
            if (act === 'closet-wear') {
                const shown = await wear(who, { outfit: o.outfit, grooming: o.grooming });
                toastr.success(shown ? `${esc(who)} is wearing ${esc(o.label)}.` : `${esc(who)} will be wearing ${esc(o.label)} when they next appear.`, 'Wardrobe');
            }
            return render();
        }
        case 'closet-del': {
            const o = people[personKey(who)]?.outfits[Number(b.dataset.i)];
            if (!o) return;
            const ok = await ctx().callGenericPopup(`Delete the saved outfit "${esc(o.label)}"?`, ctx().POPUP_TYPE.CONFIRM);
            if (!ok) return;
            await editBook((data) => { delete data.entries[o.uid]; });
            return render();
        }
        case 'make': {
            ui.busy = true; render();
            try {
                await saveStyle();
                const now = currentLook(who), p = people[personKey(who)];
                const r = await ask({
                    name: who, style: (d.style || '').trim(), about: aboutText(who),
                    scene: ui.opts.scene ? sceneText() : '',
                    recent: ui.opts.recent ? String([...(ctx().chat || [])].reverse().find((m) => !m.is_system)?.mes || '').slice(-3000) : '',
                    ask: ui.ask.trim(),
                    current: ui.opts.now && now.outfit ? W.formatOutfit(now) : '',
                    avoid: ui.opts.now ? [] : (p?.outfits || []).map((o) => `${o.label} (${o.outfit.slice(0, 80)})`).slice(-6),
                });
                if (W.sameName(ui.who, who)) Object.assign(d, { outfit: r.outfit, grooming: r.grooming || d.grooming, label: r.label });
            } finally { ui.busy = false; render(); }
            return;
        }
    }
}

window.Wardrobe = { open, close };

jQuery(() => {
    const c = ctx();
    cfg();
    const $b = $('<div id="wardrobe_open" class="list-group-item flex-container flexGap5 interactable" tabindex="0"><div class="fa-solid fa-shirt extensionsMenuExtensionButton"></div><span>Wardrobe</span></div>');
    $b.on('click', () => open());
    $('#extensionsMenu').append($b);
    // settings drawer: lets Yggdrasil's rail open it as a settings button too
    const $s = $(`<div class="wardrobe_settings"><div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header"><b>Wardrobe</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
        <div class="inline-drawer-content"><div class="menu_button menu_button_icon" id="wardrobe_open_settings"><i class="fa-solid fa-shirt"></i><span>Open Wardrobe</span></div></div>
    </div></div>`);
    $s.find('#wardrobe_open_settings').on('click', () => open());
    $('#extensions_settings2').append($s);
    c.eventSource.on(c.eventTypes.CHAT_CHANGED, () => { ui.who = ''; ui.draft = null; if (isOpen()) open(); });
    c.SlashCommandParser.addCommandObject(c.SlashCommand.fromProps({
        name: 'wardrobe',
        callback: async (_a, v) => { open(String(v || '').trim()); return ''; },
        unnamedArgumentList: [c.SlashCommandArgument.fromProps({ description: 'character name', typeList: [c.ARGUMENT_TYPE.STRING], isRequired: false })],
        helpString: 'Opens the Wardrobe. Example: /wardrobe Loki',
    }));
});
