"""Source adapter: Atlas Academy (FGO game data, https://atlasacademy.io).

Produces the generic corpus (chapters -> units -> rendered text, characters, places) from:
- export/<region>/nice_war.json: chapters ("wars"), their era (`age`), quests, spots, and each quest's scripts;
- export/<region>/basic_svt.json: servant names, so a character figure id maps to its official name;
- static.atlasacademy.io/<region>/Script/..: the story scripts themselves.

A second region (year_region, e.g. JP) is read only to align story years: each server shifts the in-world
"present" year by its own release delay (JP 2017 = CN 2018 = NA 2019 for the same scene).
"""
import collections
import os
import re

from .. import net
from ..util import log, read_json, write_json, write_text, read_text, warn, uniq
from . import atlas_script

API = 'https://api.atlasacademy.io/export'
MASK = re.compile(r'^[？?！!…・·\s]*$|^[？?]{2,}')


def _raw(project, *parts):
    return project.p('raw', 'atlas', *parts)


def _war_file(project, region):
    return _raw(project, region, 'nice_war.json')


def _script_file(project, region, sid):
    return _raw(project, region, 'Script', sid[:2], sid + '.txt')


def _script_url(url, region):
    return re.sub(r'/(JP|NA|CN|KR|TW)/Script/', f'/{region}/Script/', url)


def select(project, wars):
    """The chapters and units in scope, in story order."""
    cfg = project['atlas']
    want = cfg.get('wars', 'main')
    types = set(cfg.get('quest_types', ['main']))
    exclude = set(cfg.get('exclude_wars', []))
    by_id = {w['id']: w for w in wars}
    if want == 'main':
        ids = sorted(w['id'] for w in wars if w['id'] < 1000 and 'mainScenario' in (w.get('flags') or []))
    else:
        ids = []
        for x in want:
            if isinstance(x, list):
                ids += [w for w in sorted(by_id) if x[0] <= w <= x[1]]
            else:
                ids.append(x)
    ids = [i for i in uniq(ids) if i in by_id and i not in exclude]
    # a quest the data files under another chapter than the one its story belongs to (the hub chapter holds an
    # epilogue of one chapter and the prologue of the next): project atlas.quest_war {quest id: war id}
    moved = {int(q): int(w) for q, w in (cfg.get('quest_war') or {}).items()}
    found = collections.defaultdict(dict)
    for wid in ids:
        for sp in by_id[wid].get('spots', []):
            for q in sp.get('quests', []):
                home = moved.get(q['id'], wid)
                if q['type'] not in types or q['id'] in found[home]:
                    continue
                scripts = []
                for ph in q.get('phaseScripts', []):
                    for s in ph.get('scripts', []):
                        scripts.append({'id': s['scriptId'], 'url': s['script'], 'phase': ph['phase']})
                scripts = sorted({s['id']: s for s in scripts}.values(), key=lambda s: s['id'])
                if scripts:
                    found[home][q['id']] = {'quest': q, 'spot': sp.get('name') or q.get('spotName') or '', 'scripts': scripts}
    for q, w in moved.items():
        if w not in by_id or q not in found[w]:
            warn(f'atlas.quest_war: quest {q} or war {w} is not in the data')
    chapters = []
    for wid in ids + sorted(w for w in set(moved.values()) if w in by_id and w not in exclude and w not in ids):
        w = by_id[wid]
        quests = found[wid]
        units = sorted(quests.values(), key=lambda u: (u['scripts'][0]['id'], u['quest']['id']))
        # the war's own opening script (startType "script") comes first
        if w.get('script') and str(w.get('scriptId') or '') not in ('NONE', '', '0') and not any(s['id'] == w['scriptId'] for u in units for s in u['scripts']):
            units.insert(0, {'quest': {'id': f'{wid}-opening', 'name': '开场', 'type': 'opening', 'chapterSubStr': ''}, 'spot': '',
                             'scripts': [{'id': w['scriptId'], 'url': w['script'], 'phase': 0}]})
        if units:
            chapters.append({'war': w, 'units': units})
    return chapters


def fetch(project, refresh=False):
    cfg = project['atlas']
    region = cfg.get('region', 'CN')
    yreg = cfg.get('year_region')
    for r in uniq([region] + ([yreg] if yreg else [])):
        for name in ('nice_war.json', 'basic_svt.json'):
            path = _raw(project, r, name)
            if refresh or not os.path.exists(path):
                log(f'downloading {r}/{name}')
                net.get(f'{API}/{r}/{name}', path, refresh=True, timeout=300)
    if cfg.get('profiles'):
        path = _profile_file(project, region)
        if refresh or not os.path.exists(path):
            log(f'downloading {region}/nice_servant_lore.json')
            net.get(f'{API}/{region}/nice_servant_lore.json', path, refresh=True, timeout=900)
    wars = read_json(_war_file(project, region))
    chapters = select(project, wars)
    jobs = []
    for ch in chapters:
        for u in ch['units']:
            for s in u['scripts']:
                jobs.append((_script_url(s['url'], region), _script_file(project, region, s['id'])))
                if yreg and yreg != region:
                    jobs.append((_script_url(s['url'], yreg), _script_file(project, yreg, s['id'])))
    missing = net.get_many(jobs, workers=cfg.get('download_workers', 6), label='scripts')
    n_units = sum(len(c['units']) for c in chapters)
    log(f'fetched: {len(chapters)} chapters, {n_units} units, {len(jobs)} script files ({missing} unavailable)')


# ---------------------------------------------------------------------------------------------------------------
# the servants' own profiles: the page a person of the pack has of their own

def _profile_file(project, region):
    return _raw(project, region, 'nice_servant_lore.json')


def profile_text(svt):
    """One servant's profile as a page: who they are (the profile texts, each once), then their skills and noble
    phantasm by name. The battle numbers are left out: nothing of a person's nature is in them."""
    def clean(t):
        t = re.sub(r'\[#([^\]:]*)(?::[^\]]*)?\]', r'\1', t or '')     # [#text:ruby] -> text
        return re.sub(r'\[[^\]]{0,12}\]', '', t).strip()                # colour and style marks
    parts = [f'{svt.get("name", "")}（{svt.get("className", "")}）']
    parts += uniq(c for c in (clean(m.get('comment')) for m in (svt.get('profile') or {}).get('comments') or []) if c)
    for label, key in (('技能', 'skills'), ('职阶技能', 'classPassive'), ('宝具', 'noblePhantasms')):
        names = uniq(' '.join(x for x in (clean(k.get('name')), k.get('rank') if key == 'noblePhantasms' else '') if x) for k in svt.get(key) or [])
        if names:
            parts.append(f'{label}：' + '、'.join(n for n in names if n))
    return '\n\n'.join(parts)


def profiles(project, pack):
    """{name of a person of the pack: their page}, for the people a person gave a servant's profile to
    (atlas.profiles: {entity id: [servant id, ..]} - the same name is several servants, and a person of the story is
    not always the servant of that name, so no profile is taken by name alone). Returns ({name: text}, [what is missing])."""
    cfg = project['atlas']
    given = cfg.get('profiles') or {}
    if not given or not pack:
        return {}, []
    lore = {s['id']: s for s in read_json(_profile_file(project, cfg.get('region', 'CN')), []) or []}
    ents = {e['id']: e for e in pack['entities']}
    out, miss = {}, []
    for eid, ids in sorted(given.items()):
        if eid not in ents:
            miss.append(f'atlas.profiles.{eid}：包里没有这个实体')
            continue
        gone = [i for i in ids if i not in lore]
        if gone:
            miss.append(f'atlas.profiles.{eid}：没有从者 {gone} 的资料（运行 fetch）')
        text = '\n\n'.join(profile_text(lore[i]) for i in ids if i in lore)
        if text:
            out[ents[eid]['name']] = text
    return out, miss


# characters

def _servants(project):
    cfg = project['atlas']
    region = cfg.get('region', 'CN')
    svts = read_json(_raw(project, region, 'basic_svt.json'), [])
    out = {s['id']: dict(s) for s in svts if s.get('type') in ('normal', 'heroine')}
    # the other server's name too: a server's own name list can be off (CN lists svt 400100 Medusa as 歌果)
    other = cfg.get('year_region')
    if other and other != region:
        for s in read_json(_raw(project, other, 'basic_svt.json'), []) or []:
            if s['id'] in out:
                out[s['id']]['otherName'] = s.get('name')
    return out


def figure_servant(fig, servants):
    """(character key, servant) of a servant's figure, or (None, None): any other figure is drawn for whoever the
    script says (npc_key)."""
    for sid in (fig // 10, (fig // 1000) * 100, fig // 100 * 10):
        s = servants.get(sid)
        if s and s.get('type') in ('normal', 'heroine'):
            return f's{sid}', s
    return None, None


STAGING = re.compile(r'特效|dummy|演出|通讯|通信|初始化|^扩大|剪影|^深褐色$|^[0-9０-９A-Za-z]{1,2}$', re.I)


def staged_name(lab):
    """The name in a script's own label of a figure ("贝里尔_黑狼_剪影", "？？？_吉娜可", "神父（剪影）", "摩耳斯人3"), or ''
    when it names nobody ("特效用dummy1", "1"). The label is the writers' note on who the figure is: the player is
    not shown it."""
    parts = [x.strip() for x in (lab or '').split('_') if x.strip()]
    if len(parts) > 1 and is_mask(parts[0]):
        parts = parts[1:]
    n = parts[0] if parts else ''
    n = re.sub(r'[（(](?:剪影|演出用|扩大用?|[？?])[）)]$|人影用$|扩大用?$', '', n).strip()
    n = re.sub(r'(?<=[^\W\d_A-Za-z])[0-9０-９]+$', '', n)
    return '' if not n or is_mask(n) or STAGING.search(n) else n


def npc_name(who, lab=''):
    """Who speaks a line drawn with a figure that is no servant's: the name the line gives, or, when the line hides it
    ("？？？"), the script's own label of the figure. A game draws a chapter's people from one sheet of figures and
    reuses a figure for several of them (live: one sheet held 奥伯龙, 欧若拉, 伍德沃斯 and the soldiers of four clans,
    and as one "character" 奥伯龙 was given every one of their names and their deaths), so the figure is not who it
    is: the name is."""
    from ..names import clean
    return clean(who) if not is_mask(who) else staged_name(lab)


def npc_key(who, lab=''):
    n = npc_name(who, lab)
    return f'c:{n}' if n else None


def own_names(labels):
    """The names a servant's figure goes by: its labels without the staging ones and the hidden ones, each with its
    share ({name: (count, share)})."""
    c = collections.Counter()
    for lab, n in labels.items():
        name = staged_name(lab)
        if name:
            c[name] += n
    total = sum(c.values())
    return {name: (n, n / total) for name, n in c.items()}


def same_person(chars, apart=()):
    """{npc key: servant key}: a character the script only names (drawn with no servant's figure, or with none) whose
    name is one servant's own name — that servant's figure goes by it at least three times, a fifth of its names —
    and no other servant's. The game draws one person with a servant's figure in one scene and with another figure
    (or none) in the next: 达·芬奇, 莫里亚蒂, 安徒生. A name two servants go by (吉尔, 玛尔达) stays whoever the figure
    says. apart: keys a person found to be someone else (project atlas.distinct_characters)."""
    owners = collections.defaultdict(list)
    for k, c in chars.items():
        if c.get('servant') and not c.get('merged_into'):
            for name, (n, share) in own_names(c['labels']).items():
                if n >= 3 and share >= 0.2:
                    owners[name].append(k)
    out = {}
    for k, c in chars.items():
        if k.startswith('c:') and not c.get('merged_into') and k not in apart:
            o = owners.get(c['name']) or []
            if len(o) == 1:
                out[k] = o[0]
    return out


def the_one(names):
    """The name a counter of names agrees on (nine uses in ten), or ''."""
    if not names:
        return ''
    n, k = names.most_common(1)[0]
    return n if k >= 0.9 * sum(names.values()) else ''


def name_hidden(parsed, servants):
    """Names a hidden speaker whose figure the script labels "？？？" as well (the story keeps who it is for later, and
    so do the writers' notes): with the name the same script gives that very figure elsewhere (the reveal in the
    scene), else with the one name that very figure has in the whole story. A figure that draws several people stays
    hidden. The name is written into the line's label of its figure, and into the script's labels of the figure."""
    def npc(fig):
        return fig and not figure_servant(fig, servants)[0]

    everywhere, per_script = collections.defaultdict(collections.Counter), {}
    for sid, ps in parsed.items():
        here = per_script[sid] = collections.defaultdict(collections.Counter)
        for it in ps.items:
            if it['t'] == 'say' and npc(it.get('fig')):
                n = npc_name(it['who'], it.get('lab'))
                if n:
                    here[it['fig']][n] += 1
        for fig, labs in ps.figures.items():
            if npc(fig):
                for n in {staged_name(lab) for lab in labs} - {''}:
                    here[fig][n] += 1
        for fig, c in here.items():
            everywhere[fig].update(c)
    named = 0
    for sid, ps in parsed.items():
        got = {}
        for it in ps.items:
            if it['t'] == 'say' and npc(it.get('fig')) and not npc_name(it['who'], it.get('lab')):
                fig = it['fig']
                if fig not in got:
                    got[fig] = the_one(per_script[sid].get(fig)) or the_one(everywhere.get(fig))
                if got[fig]:
                    it['lab'] = got[fig]
                    named += 1
        for fig, n in got.items():
            if n:
                ps.figures.setdefault(fig, set()).add(n)
    return named


def is_mask(label):
    return bool(MASK.match(label or '')) or (label or '').startswith('？？？') or (label or '').startswith('???')


# ---------------------------------------------------------------------------------------------------------------
# years

YEAR = re.compile(r'(?<![0-9０-９])([0-9０-９]{4})(?=\s*年)')


def _years(text):
    from ..util import halfwidth_digits
    return [int(halfwidth_digits(m.group(1))) for m in YEAR.finditer(text)]


def year_map(project, chapters):
    """Learn how this server's years map to year_region's: positional pairs from scripts whose year lists line up."""
    cfg = project['atlas']
    region, yreg = cfg.get('region', 'CN'), cfg.get('year_region')
    if not yreg or yreg == region:
        return {}, {}
    pairs = collections.defaultdict(collections.Counter)
    for ch in chapters:
        for u in ch['units']:
            for s in u['scripts']:
                a = read_text(_script_file(project, region, s['id']), '')
                b = read_text(_script_file(project, yreg, s['id']), '')
                ya, yb = _years(a), _years(b)
                if ya and len(ya) == len(yb):
                    for x, y in zip(ya, yb):
                        pairs[x][y] += 1
    mapping, stats = {}, {}
    for x, c in pairs.items():
        y, n = c.most_common(1)[0]
        total = sum(c.values())
        stats[x] = dict(c)
        if y != x and n >= 2 and n / total >= 0.8:
            mapping[x] = y
    return mapping, stats


DATE = re.compile(r'(?<![0-9０-９])([0-9０-９]{4})\s*年(?:\s*([0-9０-９]{1,2})\s*月)?(?:\s*([0-9０-９]{1,2})\s*日)?')


def _dates(text):
    from ..util import halfwidth_digits
    return [tuple(int(halfwidth_digits(g)) if g else None for g in m.groups()) for m in DATE.finditer(text)]


def apply_years(text, mapping, other=None):
    """Rewrite this server's story dates as year_region's. A server moves the in-world "present" to its own
    release time, whole dates included (Solomon: JP 2016年12月31日, CN 2018年1月26日). With the other server's
    version of the same script (other) and the same number of dates in both, each date is replaced by its
    counterpart; else only years, by the learned map."""
    from ..util import halfwidth_digits
    if other is not None:
        da, db = _dates(text), _dates(other)
        if da and len(da) == len(db) and all(x[0] == y[0] or mapping.get(x[0]) == y[0] or abs(x[0] - y[0]) <= 3 for x, y in zip(da, db)):
            it = iter(db)

            def full(m):
                y, mo, d = next(it)
                return f'{y}年' + (f'{mo}月' if mo else '') + (f'{d}日' if d else '')
            return DATE.sub(full, text)
    if not mapping:
        return text

    def rep(m):
        y = int(halfwidth_digits(m.group(1)))
        return str(mapping.get(y, y)) if y in mapping else m.group(1)
    return YEAR.sub(rep, text)


# ---------------------------------------------------------------------------------------------------------------
# corpus

REPEAT_SHARE = 0.9


def repeated_units(texts):
    """{unit id: (the earlier unit it repeats, share)}: a unit nearly all of whose lines an earlier unit already has.
    texts: {unit id: text} in story order. Only lines long enough to be a line of their own count ("……" is anyone's)."""
    lines = {uid: {l for l in t.split('\n') if len(l) > 12} for uid, t in texts.items()}
    out, kept = {}, []
    for uid, ls in lines.items():
        best = None
        if ls:
            for k in kept:
                share = len(ls & lines[k]) / len(ls)
                if share >= REPEAT_SHARE and (best is None or share > best[1]):
                    best = (k, round(share, 3))
        if best:
            out[uid] = best
        else:
            kept.append(uid)
    return out


def build_corpus(project):
    cfg = project['atlas']
    region = cfg.get('region', 'CN')
    prot = project.get('protagonist', {})
    pname, gender = prot.get('name', '主人公'), prot.get('gender', 'female')
    cjk = project.get('pack', {}).get('language', 'zh-CN')[:2] in ('zh', 'ja')
    wars = read_json(_war_file(project, region))
    if not wars:
        raise SystemExit('run fetch first')
    chapters = select(project, wars)
    servants = _servants(project)
    # the other server's quest names, to align the dates in quest titles ("序／2018年 12月31日")
    other_qname = {}
    if cfg.get('year_region') and cfg.get('year_region') != region:
        for w in read_json(_war_file(project, cfg['year_region'])) or []:
            for sp in w.get('spots', []):
                for q in sp.get('quests', []):
                    other_qname[q['id']] = q.get('name') or ''
    ymap, ystats = year_map(project, chapters)
    if ymap:
        log('year alignment (this server -> %s): %s' % (cfg.get('year_region'), ', '.join(f'{a}->{b}' for a, b in sorted(ymap.items()))))

    # pass 1: parse every script
    parsed = {}
    for ch in chapters:
        for u in ch['units']:
            for s in u['scripts']:
                raw = read_text(_script_file(project, region, s['id']))
                if raw is None:
                    warn('missing script', s['id'])
                    continue
                yreg = cfg.get('year_region')
                other = read_text(_script_file(project, yreg, s['id'])) if yreg and yreg != region else None
                raw = apply_years(raw, ymap, other)
                parsed[s['id']] = atlas_script.parse(s['id'], raw, pname, gender, cjk)
    log(f'hidden speakers named from their figure: {name_hidden(parsed, servants)} lines')
    # who speaks: a servant's figure is the servant, any other figure whoever the script names
    labels = collections.defaultdict(collections.Counter)     # key -> label counts
    for ps in parsed.values():
        for fig, labs in ps.figures.items():
            k, _ = figure_servant(fig, servants)
            for lab in labs:
                # a figure that is brought in and named by the script's label only (its lines give no figure)
                n = lab if k else staged_name(lab)
                if n:
                    labels[k or f'c:{n}'][n] += 1
        for it in ps.items:
            if it['t'] == 'say' and it.get('fig'):
                k = figure_servant(it['fig'], servants)[0] or npc_key(it['who'], it.get('lab'))
                if k:
                    labels[k][it['who']] += 1

    chars = {}
    for k, c in labels.items():
        real = [(l, n) for l, n in c.most_common() if not is_mask(l)]
        svt = servants.get(int(k[1:])) if k.startswith('s') else None
        name = svt['name'] if svt else k[2:] if k.startswith('c:') else (real[0][0] if real else c.most_common(1)[0][0])
        chars[k] = {'key': k, 'name': name, 'labels': dict(c), 'servant': ({'id': svt['id'], 'class': svt.get('className'), 'collectionNo': svt.get('collectionNo'),
                    'otherName': svt.get('otherName')} if svt else None), 'units': [], 'lines': 0,
                    # a servant is a summoned spirit (Mash, a demi-servant, is a living human)
                    'spirit': bool(svt and svt.get('type') == 'normal')}
    # two servants with one name (Gilles de Rais as Saber and as Caster) are told apart by class
    same = collections.Counter(c['name'] for c in chars.values() if c['servant'])
    for c in chars.values():
        if c['servant'] and same[c['name']] > 1:
            c['name'] = f"{c['name']}（{c['servant']['class']}）"
    for k, v in (project['atlas'].get('merge_characters') or {}).items():
        if k in chars and v in chars:
            for l, n in chars[k]['labels'].items():
                chars[v]['labels'][l] = chars[v]['labels'].get(l, 0) + n
            chars[k]['merged_into'] = v
    # a character the script only names, by a servant's own name, is that servant (the entities are joined at build;
    # the text is rendered as before)
    apart = set(project['atlas'].get('distinct_characters') or []) | {f'c:{g}' for g in project.get('generic_aliases') or []}
    for k, v in same_person(chars, apart).items():
        chars[k]['same_as'] = v
    log(f'named like one servant: {sum(1 for c in chars.values() if c.get("same_as"))} characters')
    # a label that only one character uses identifies it (for speakers without a slot)
    owners = collections.defaultdict(set)
    for k, c in labels.items():
        for l in c:
            if not is_mask(l):
                owners[l].add(chars[k].get('merged_into') or k)
    label_owner = {l: next(iter(ks)) for l, ks in owners.items() if len(ks) == 1}

    def key_of(fig, label, lab=''):
        k = (figure_servant(fig, servants)[0] or npc_key(label, lab)) if fig else label_owner.get(label)
        while k in chars and chars[k].get('merged_into'):
            k = chars[k]['merged_into']
        return k if k in chars else None

    def display(fig, label, lab=''):
        k = key_of(fig, label, lab)
        c = chars.get(k)
        if c and c['servant']:
            canon = c['name']
            return canon if (label == canon or not label) else f'{label}〔{canon}〕'
        # any other figure: the line's own name; a hidden one with the name the script's label of the figure gives
        if fig and is_mask(label):
            n = npc_name(label, lab)
            return f'{label}〔{n}〕' if n else label
        return label

    # every unit's text first: a quest the game offers again with another choice or another fight (a branch of one
    # scene, a replay) tells the same story a second time, and would be summarized as events of its own
    rendered = {}
    for ch in chapters:
        cid = f'w{ch["war"]["id"]}'
        for ui, u in enumerate(ch['units']):
            uid = f'{cid}.{ui + 1:03d}'
            blocks, present, speakers = [], collections.Counter(), collections.Counter()
            for s in u['scripts']:
                ps = parsed.get(s['id'])
                if not ps:
                    continue
                for fig in ps.shown:
                    # a figure on screen: its servant, or whoever the script's labels of it name
                    for lab in sorted(ps.figures.get(fig) or ['']):
                        k = key_of(fig, '', lab)
                        if k:
                            present[k] += 1
                            break
                for it in ps.items:
                    if it['t'] == 'say':
                        k = key_of(it.get('fig'), it['who'], it.get('lab') or '')
                        if k:
                            speakers[k] += 1
                            present[k] += 0
                blocks.append(atlas_script.render(ps.items, display, pname))
            rendered[uid] = ('\n——场景切换——\n'.join(b for b in blocks if b), present, speakers)
    repeats = repeated_units({uid: r[0] for uid, r in rendered.items()})
    out_chapters, out_units, out_repeats = [], [], []
    for ch in chapters:
        w = ch['war']
        cid = f'w{w["id"]}'
        unit_ids = []
        for ui, u in enumerate(ch['units']):
            q = u['quest']
            # a unit keeps its number whatever is left out before it
            uid = f'{cid}.{ui + 1:03d}'
            text, present, speakers = rendered[uid]
            title = apply_years(q.get('name') or '', ymap, other_qname.get(q['id']))
            if uid in repeats:
                out_repeats.append({'id': uid, 'of': repeats[uid][0], 'share': repeats[uid][1], 'title': title, 'quest_id': q['id'],
                                    'scripts': [s['id'] for s in u['scripts']], 'chars': len(text)})
                continue
            for k in present:
                if k in chars:
                    chars[k]['units'].append(uid)
                    chars[k]['lines'] += speakers.get(k, 0)
            spot = u['spot']
            war_names = (w.get('name') or '') + (w.get('longName') or '')
            place = spot if spot and spot not in war_names and '序章' not in spot else ''
            unit = {
                'id': uid, 'chapter': cid, 'order': ui + 1, 'title': title, 'sub': q.get('chapterSubStr') or '',
                'quest_id': q['id'], 'quest_type': q.get('type'), 'place': place, 'scripts': [s['id'] for s in u['scripts']],
                'present': [k for k, _ in present.most_common() if k in chars],
                'speakers': {k: n for k, n in speakers.most_common() if k in chars},
                'chars': len(text),
            }
            write_text(project.p('text', cid, f'{uid}.txt'), text)
            out_units.append(unit)
            unit_ids.append(uid)
        if not unit_ids:
            continue
        title = apply_years((w.get('longName') or w.get('name') or cid).replace('\n', ' '), ymap)
        out_chapters.append({'id': cid, 'order': len(out_chapters) + 1, 'source_id': w['id'], 'title': title, 'name': apply_years(w.get('name') or '', ymap),
                             'era': apply_years(w.get('age') or '', ymap), 'units': unit_ids, 'event': bool(w.get('eventId'))})
    for r in out_repeats:
        log(f'  {r["id"]} 「{r["title"]}」 repeats {r["of"]} ({r["share"]:.0%} of its lines): left out')
    corpus = {
        'source': {'adapter': 'atlas', 'region': region, 'year_region': cfg.get('year_region'), 'year_map': {str(k): v for k, v in ymap.items()},
                   'year_pairs': {str(k): {str(a): b for a, b in v.items()} for k, v in ystats.items()}},
        'protagonist': {'name': pname, 'gender': gender},
        'chapters': out_chapters,
        'units': out_units,
        'repeats': out_repeats,
        'characters': chars,
    }
    write_json(project.p('corpus.json'), corpus)
    tot = sum(u['chars'] for u in out_units)
    log(f'corpus: {len(out_chapters)} chapters, {len(out_units)} units, {len(chars)} characters, {tot:,} characters of text')
    return corpus
