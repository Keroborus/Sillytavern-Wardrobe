// Wardrobe logic. No SillyTavern imports, so it can be tested on its own.
export const FIELDS = { outfit: 'Outfit', grooming: 'Grooming' };
export const SEP = ' · ';
const norm = (s) => String(s || '').trim().toLowerCase();
const filled = (v) => typeof v === 'string' && v.trim() && !/^\s*(?:<[^<>]*>|updated? if changed\.?)\s*$/i.test(v);

export function sameName(a, b) {
    const x = norm(a), y = norm(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const fx = x.split(/\s+/)[0], fy = y.split(/\s+/)[0];
    return fx === fy && (x === fx || y === fy);
}
export const keyFor = (obj, name) => {
    const ks = Object.keys(obj && typeof obj === 'object' ? obj : {});
    return ks.find((k) => norm(k) === norm(name)) ?? ks.find((k) => sameName(k, name));
};

/** The tracker's per-character groups that have an Outfit or Grooming field (main and supporting cast, not NPCs). */
export function clothedGroups(def) {
    return Object.values(def || {}).filter((f) => f && f.type === 'FOR_EACH_OBJECT' && !/npc/i.test(f.name)
        && Object.values(f.nestedFields || {}).some((n) => Object.values(FIELDS).includes(n.name)));
}
const nested = (g) => Object.values(g.nestedFields || {}).filter((n) => Object.values(FIELDS).includes(n.name));
export const isHanded = (g) => nested(g).every((n) => n.presence === 'STATIC');
/** Static fields are never asked of the tracker model; Wardrobe carries them instead. */
export function handOver(def, groupName, on) {
    for (const g of clothedGroups(def)) if (g.name === groupName) for (const n of nested(g)) n.presence = on ? 'STATIC' : 'DYNAMIC';
}

/** { outfit, grooming, at } last recorded for a name before message `before`, field by field. */
export function lastWorn(chat, groups, name, field, before) {
    for (let i = Math.min(before, chat.length) - 1; i >= 0; i--) {
        const t = chat[i]?.tracker;
        if (!t || typeof t !== 'object') continue;
        for (const g of groups) {
            const k = keyFor(t[g.name], name);
            const v = k !== undefined ? t[g.name][k]?.[field] : undefined;
            if (filled(v)) return { value: v, at: i };
        }
    }
    return null;
}

/**
 * Fills the handed-over fields of a freshly generated tracker, in place. For each character:
 * what you last put on them in Wardrobe, or what the chat last recorded if that's newer (so hand
 * edits in the tracker stick), or their saved default.
 * @param {Object<string,{outfit?:string,grooming?:string,at:number}>} worn - the chat's Wardrobe changes
 * @param {(name:string)=>{outfit?:string,grooming?:string}|null} defaults
 * @returns {string[]} names left without an outfit
 */
export function dress(tracker, mesNum, chat, def, worn = {}, defaults = () => null) {
    const bare = [];
    if (!tracker || typeof tracker !== 'object') return bare;
    const groups = clothedGroups(def);
    for (const g of groups) {
        const mine = nested(g).filter((n) => n.presence === 'STATIC');
        const people = tracker[g.name];
        if (!mine.length || !people || typeof people !== 'object') continue;
        for (const [name, entry] of Object.entries(people)) {
            if (!entry || typeof entry !== 'object') continue;
            const wk = keyFor(worn, name);
            const rec = wk !== undefined ? worn[wk] : null;
            // messages deleted since: the change still counts
            const at = rec ? Math.min(rec.at, chat.length - 1) : Infinity;
            for (const { name: field } of mine) {
                const part = field === FIELDS.outfit ? 'outfit' : 'grooming';
                const past = lastWorn(chat, groups, name, field, mesNum);
                if (rec && filled(rec[part]) && mesNum >= at && (!past || past.at < at)) entry[field] = rec[part];
                else if (past) entry[field] = past.value;
                else if (filled(defaults(name)?.[part])) entry[field] = defaults(name)[part];
                else if (!filled(entry[field])) entry[field] = '';
                if (part === 'outfit' && !entry[field]) bare.push(name);
            }
        }
    }
    return bare;
}

/** Removes the handed-over fields from the tracker's last-known block (they'd only cost tokens). */
export function stripHanded(lastKnown, def) {
    if (!lastKnown) return lastKnown;
    const out = {};
    for (const [gName, people] of Object.entries(lastKnown)) {
        const g = clothedGroups(def).find((x) => x.name === gName);
        const drop = new Set(g ? nested(g).filter((n) => n.presence === 'STATIC').map((n) => n.name) : []);
        out[gName] = Object.fromEntries(Object.entries(people).map(([n, e]) => [n, Object.fromEntries(Object.entries(e).filter(([k]) => !drop.has(k)))]));
    }
    return out;
}

// --- the lorebook: "Loki" = style; "Loki · Court armor" = a saved outfit ---
export function readBook(data) {
    const people = {};
    for (const e of Object.values(data?.entries || {})) {
        const title = String(e.comment || '').trim();
        if (!title) continue;
        const cut = title.indexOf(SEP);
        const name = (cut < 0 ? title : title.slice(0, cut)).trim();
        const p = people[name] ??= { style: '', styleUid: null, outfits: [] };
        if (cut < 0) { p.style = e.content || ''; p.styleUid = e.uid; }
        else p.outfits.push({ uid: e.uid, label: title.slice(cut + SEP.length).trim(), ...parseOutfit(e.content) });
    }
    return people;
}
export function parseOutfit(text) {
    const t = String(text || '');
    const m = t.match(/^\s*Grooming:\s*([\s\S]*?)\s*(?:^|\n)\s*Outfit:\s*([\s\S]*)$/i);
    if (m) return { grooming: m[1].trim(), outfit: m[2].trim() };
    return { grooming: '', outfit: t.replace(/^\s*Outfit:\s*/i, '').trim() };
}
export const formatOutfit = (o) => `Grooming: ${o.grooming || ''}\nOutfit: ${o.outfit || ''}`;

export function buildRequest({ name, style, about, scene, ask, current, avoid, recent }) {
    const system = `You are a costume designer for a roleplay. Reply with JSON only: {"label": "...", "grooming": "...", "outfit": "..."}
- label: 2-4 words naming the look.
- grooming: hair (style and condition), then makeup or facial hair, one short phrase.
- outfit: the complete outfit as semicolon-separated items, starting with the first item. Main garments 10-25 words each: color, fabric, cut, notable details. Shoes and accessories 3-8 words. Include underwear suited to the character, period and outfit, except for anyone under 18: leave it out for them. No gloves unless asked for or the setting needs them.
- Fit the character's style, the setting's period and culture, the weather and the occasion. Make specific choices; skip the first generic idea.
- If the request only adjusts the current look, keep everything else word for word.`;
    const bits = [`Character: ${name}`];
    if (style) bits.push(`Clothing style: ${style}`);
    if (about) bits.push(`About them: ${about}`);
    if (scene) bits.push(`Scene: ${scene}`);
    if (recent) bits.push(`Latest message:\n${recent}`);
    if (current) bits.push(`Current look:\n${current}`);
    if (avoid?.length) bits.push(`They already own these looks, so make something different: ${avoid.join('; ')}`);
    bits.push(`Request: ${ask || 'Something that fits them and the scene.'}`);
    return [{ role: 'system', content: system }, { role: 'user', content: bits.join('\n\n') }];
}
export function parseReply(text) {
    const t = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('The model did not return an outfit. Try again.');
    const o = JSON.parse(t.slice(a, b + 1));
    const str = (v) => (Array.isArray(v) ? v.join('; ') : typeof v === 'string' ? v : '').trim();
    const r = { label: str(o.label), grooming: str(o.grooming), outfit: str(o.outfit) };
    if (!r.outfit) throw new Error('The model returned an empty outfit. Try again.');
    return r;
}
