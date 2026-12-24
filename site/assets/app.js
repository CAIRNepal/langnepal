/* LangNepal — client app. Vanilla JS, hash routing. All upstream text is escaped before rendering. */
(() => {
  'use strict';
  const CFG = window.LANEPAL || { repo: 'OWNER/lanepal' };
  const $main = document.getElementById('main');
  const S = { catalog: null, langs: null, stats: null, byCode: {}, recordCache: {} };

  // ---------- utils ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? esc(u) : '#');
  const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('en'));
  const date = (d) => (d ? String(d).slice(0, 10) : '—');
  const pretty = (t) => String(t || '').replace(/[-_]/g, ' ');
  const ext = (u, label) => `<a href="${safeUrl(u)}" target="_blank" rel="noopener noreferrer">${esc(label ?? u)} ↗</a>`;
  const langName = (c) => S.byCode[c]?.name || c;
  const langChip = (c) => `<a class="chip lang" href="#/language/${esc(c)}">${esc(langName(c))}</a>`;
  const issueUrl = (template, params) => `https://github.com/${CFG.repo}/issues/new?` + new URLSearchParams({ template, ...params });
  const meter = (n, max = 5) => `<span class="meter" title="Documentation ${n}/${max}">${Array.from({ length: max }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`;

  async function load() {
    const [c, l, s] = await Promise.all(['data/catalog.json', 'data/languages.json', 'data/stats.json'].map((u) => fetch(u).then((r) => r.json())));
    S.catalog = c;
    S.langs = l.languages;
    S.langProv = l._provenance;
    S.stats = s;
    S.graphReady = fetch('data/graph.json').then(r => { if (!r.ok) throw new Error('Graph unavailable'); return r.json(); }).then(g => { S.graph = g; window.LanepalNetwork.background(g, S.langs); return g; });
    S.graphReady.catch(() => {});
    for (const x of S.langs) S.byCode[x.code] = x;
    const b = c.build;
    document.getElementById('buildInfo').innerHTML =
      `Built ${esc(date(b.built_at))}${b.commit ? ` · <a href="https://github.com/${esc(CFG.repo)}/commit/${esc(b.commit)}">${esc(b.commit.slice(0, 7))}</a>` : ''}` +
      (b.last_hf_sync ? ` · HF sync ${esc(date(b.last_hf_sync.finished_at))}` : '') +
      '';
    const fc = document.getElementById('footCorrection');
    if (fc) fc.href = `https://github.com/${CFG.repo}/issues/new?template=correction.yml`;
  }

  function parseHash() {
    const h = location.hash.replace(/^#\/?/, '');
    const [path, qs] = h.split('?');
    return { parts: path.split('/').filter(Boolean).map(decodeURIComponent), q: new URLSearchParams(qs || '') };
  }

  async function route() {
    const { parts, q } = parseHash();
    document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#/' + (parts[0] || '') + (parts[0] === 'catalog' && q.get('type') === 'paper' ? '?type=paper' : '')));
    document.getElementById('nav').classList.remove('open');
    $main.onclick = null;
    const view = { '': home, catalog, record, languages, language, map: mapPage, submit, about }[parts[0] || ''] || notFound;
    try {
      await view(parts.slice(1), q);
    } catch (e) {
      console.error(e);
      $main.innerHTML = `<p class="notice">Something went wrong: ${esc(e.message)}</p>`;
    }
    if (!q.has('keepScroll')) window.scrollTo(0, 0);
  }


  // ---------- why representation matters: data → technology figure ----------
  const TECH = [
    { key: 'frontier', name: 'Frontier AI models & assistants', desc: 'Learn from pretraining text, instructions and benchmarks', tasks: ['text-generation', 'fill-mask', 'question-answering', 'summarization', 'image-text-to-text'], data: ['text', 'speech', 'annot'], frontier: true },
    { key: 'mt', name: 'Machine translation', desc: 'Access to information and services across languages', tasks: ['translation', 'text2text-generation'], data: ['parallel'] },
    { key: 'asr', name: 'Speech recognition', desc: 'Voice interfaces, captions and transcription', tasks: ['automatic-speech-recognition'], data: ['speech'] },
    { key: 'tts', name: 'Speech synthesis', desc: 'Screen readers, voice assistants, audio learning material', tasks: ['text-to-speech', 'text-to-audio'], data: ['speech'] },
    { key: 'search', name: 'Search & information access', desc: 'Finding documents and answers in one’s own language', tasks: ['text-retrieval', 'sentence-similarity', 'feature-extraction', 'text-ranking'], data: ['text'] },
    { key: 'ner', name: 'Information extraction', desc: 'Names and places in archives, news and public records', tasks: ['token-classification'], data: ['annot'] },
    { key: 'cls', name: 'Moderation & misinformation detection', desc: 'Safety filters, sentiment and hate-speech detection', tasks: ['text-classification', 'zero-shot-classification'], data: ['annot'] },
    { key: 'ocr', name: 'Document & script recognition (OCR)', desc: 'Digitising books and scripts such as Ranjana or Limbu', tasks: ['image-to-text', 'document-question-answering'], data: ['text', 'annot'] },
  ];
  const DATA_TYPES = [['text', 'Text corpora', 'web, news, books, Wikipedia'], ['speech', 'Speech recordings', 'with or without transcripts'], ['parallel', 'Parallel text', 'aligned translations'], ['annot', 'Annotated & evaluation data', 'labels, instructions, benchmarks']];
  function techCoverage() {
    const recs = S.catalog.records.filter((r) => r.scope === 'focused' && r.type !== 'paper');
    return TECH.map((t) => {
      const langs = new Set();
      let n = 0;
      for (const r of recs) if ((r.tasks || []).some((x) => t.tasks.includes(x))) { n++; r.languages.forEach((l) => langs.add(l)); }
      return { ...t, langs: langs.size, resources: n };
    });
  }
  function techSvg(nationalTotal) {
    const rows = techCoverage();
    const W = 1200, rowH = 66, top = 40, H = top + rows.length * rowH + 50;
    const lx = 24, lw = 270, tx = 430, barX = 860, barW = 300;
    const ink = 'var(--text)', mu = 'var(--muted)', ac = 'var(--crimson)', bd = 'var(--border)', sf = 'var(--surface)', s2 = 'var(--surface-2)', bl = 'var(--blue)';
    const dataY = {};
    const dh = (rows.length * rowH - 3 * 18) / 4;
    DATA_TYPES.forEach(([k], i) => (dataY[k] = top + i * (dh + 18) + dh / 2));
    let g = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-labelledby="techT techD" font-family="Inter, Helvetica, Arial, sans-serif" style="display:block">
      <title id="techT">What language data makes possible</title><desc id="techD">Four kinds of language data feed eight families of language technology, including frontier AI models. Bars show how many of Nepal's ${nationalTotal} languages have at least one dedicated resource for each technology.</desc>
      <rect width="${W}" height="${H}" fill="${sf}"/>
      <text x="${lx}" y="24" font-size="12" font-weight="700" letter-spacing="1.5" fill="${mu}">LANGUAGE DATA</text>
      <text x="${tx}" y="24" font-size="12" font-weight="700" letter-spacing="1.5" fill="${mu}">TECHNOLOGY IT ENABLES</text>
      <text x="${barX}" y="24" font-size="12" font-weight="700" letter-spacing="1.5" fill="${mu}">LANGUAGES WITH DEDICATED DATA</text>`;
    // connectors (drawn first)
    rows.forEach((t, i) => {
      const cy = top + i * rowH + rowH / 2;
      for (const d of t.data) {
        const y0 = dataY[d];
        g += `<path d="M ${lx + lw} ${y0} C ${lx + lw + 70} ${y0}, ${tx - 80} ${cy}, ${tx - 8} ${cy}" fill="none" stroke="${t.frontier ? ac : bd}" stroke-width="${t.frontier ? 2 : 1.4}" opacity="${t.frontier ? 0.85 : 1}"/>`;
      }
    });
    DATA_TYPES.forEach(([k, label, sub], i) => {
      const y = dataY[k] - dh / 2;
      g += `<rect x="${lx}" y="${y}" width="${lw}" height="${dh}" rx="4" fill="${s2}" stroke="${ink}" stroke-width="1.3"/>
        <text x="${lx + 16}" y="${y + dh / 2 - 3}" font-size="15" font-weight="700" fill="${ink}">${esc(label)}</text>
        <text x="${lx + 16}" y="${y + dh / 2 + 16}" font-size="12" fill="${mu}">${esc(sub)}</text>`;
    });
    rows.forEach((t, i) => {
      const y = top + i * rowH;
      const cy = y + rowH / 2;
      if (t.frontier) g += `<rect x="${tx - 8}" y="${y + 4}" width="${W - tx - 16}" height="${rowH - 8}" rx="4" fill="var(--crimson-soft)" stroke="${ac}" stroke-width="1.4"/>`;
      else if (i > 0) g += `<line x1="${tx - 8}" x2="${W - 24}" y1="${y}" y2="${y}" stroke="${bd}"/>`;
      g += `<circle cx="${tx - 8}" cy="${cy}" r="4" fill="${t.frontier ? ac : ink}"/>
        <text x="${tx + 8}" y="${cy - 4}" font-size="15" font-weight="700" fill="${t.frontier ? ac : ink}">${esc(t.name)}</text>`;
      wrapLines(t.desc, 58).slice(0, 1).forEach((line) => { g += `<text x="${tx + 8}" y="${cy + 15}" font-size="12" fill="${mu}">${esc(line)}</text>`; });
      const w = (barW * t.langs) / nationalTotal;
      g += `<rect x="${barX}" y="${cy - 9}" width="${barW}" height="12" rx="2" fill="${s2}"/>
        <rect x="${barX}" y="${cy - 9}" width="${Math.max(w, 1.5)}" height="12" rx="2" fill="${t.frontier ? ac : bl}"/>
        <line x1="${barX + (barW * S.langs.length) / nationalTotal}" x2="${barX + (barW * S.langs.length) / nationalTotal}" y1="${cy - 13}" y2="${cy + 7}" stroke="${mu}" stroke-dasharray="2 2"/>
        <text x="${barX}" y="${cy + 21}" font-size="12" fill="${ink}"><tspan font-weight="700">${t.langs}</tspan> of ${nationalTotal} languages · ${fmt(t.resources)} resources</text>`;
    });
    g += `<text x="${barX + (barW * S.langs.length) / nationalTotal + 4}" y="${H - 22}" font-size="11" fill="${mu}">┆ ${S.langs.length} languages tracked by LangNepal</text>
      <text x="${W - 24}" y="${H - 6}" text-anchor="end" font-size="11" fill="${mu}">Dedicated = resources covering ≤10 languages, matched by task tag · snapshot ${esc(date(S.catalog.build.built_at))}</text></svg>`;
    return g;
  }

  // ---------- home ----------
  function insights() {
    const recs = S.catalog.records;
    const res = recs.filter((r) => r.type !== 'paper');
    const focused = res.filter((r) => r.scope === 'focused');
    const pct = (a, b) => Math.round((100 * a) / Math.max(b, 1));
    const out = [];
    const withNe = focused.filter((r) => r.languages.includes('npi')).length;
    out.push({ big: pct(withNe, focused.length) + '%', text: `of Nepal-focused resources include Nepali. The other ${S.langs.length - 1} languages share the rest.`, href: '#/map?view=matrix' });
    const gaps = S.langs.filter((l) => l.stats.focused_data === 0);
    const bigGaps = gaps.filter((l) => (l.speakers_2021 || 0) > 300000);
    out.push({ big: `${gaps.length}/${S.langs.length}`, text: `languages have no Nepal-focused resource${bigGaps.length ? `, including ${bigGaps.map((l) => `${l.name} (${fmt(l.speakers_2021)} speakers)`).join(', ')}` : ''}.`, href: '#/languages' });
    const sp = focused.filter((r) => r.media === 'audio' && r.type === 'dataset');
    const spH = sp.filter((r) => r.hours);
    out.push({ big: fmt(Math.round(spH.reduce((a, r) => a + r.hours, 0))) + ' h', text: `of speech is documented in hours, across ${spH.length} of ${sp.length} Nepal-focused speech datasets. Most don't state how much audio they hold.`, href: '#/map?view=shape' });
    const ds = res.filter((r) => r.type === 'dataset');
    out.push({ big: pct(ds.filter((r) => (r.doc || 0) >= 3).length, ds.length) + '%', text: `of datasets document at least 3 of: license, curators, collection method, intended use, citation. ${fmt(ds.filter((r) => r.undocumented).length)} have no dataset card at all.`, href: '#/catalog?doc=nocard' });
    const models = res.filter((r) => r.type === 'model');
    if (models.length) out.push({ big: pct(models.filter((r) => r.scope === 'multilingual').length, models.length) + '%', text: `of ${fmt(models.length)} models covering Nepal's languages are massively multilingual. Only ${fmt(models.filter((r) => r.scope === 'focused').length)} are built for them specifically.`, href: '#/catalog?type=model&scope=focused' });
    const yr = {};
    for (const r of focused) if (r.year) yr[r.year] = (yr[r.year] || 0) + 1;
    const years = Object.keys(yr).map(Number).sort();
    const last = years.at(-1), prev = years.at(-2);
    if (last && prev) out.push({ big: fmt(yr[last]), text: `new Nepal-focused resources appeared on the Hub in ${last}${last === new Date().getFullYear() ? ' so far' : ''}, compared with ${fmt(yr[prev])} in ${prev}.`, href: '#/catalog?scope=focused&sort=recent' });
    return out;
  }

  function home() {
    const b = S.catalog.build;
    const recs = S.catalog.records;
    const res = recs.filter((r) => r.type !== 'paper');
    const focused = res.filter((r) => r.scope === 'focused');
    const ds = res.filter((r) => r.type === 'dataset');
    const by = (f) => recs.filter(f).length;
    const pct = (a, n) => Math.round((100 * a) / Math.max(n, 1));
    const gaps = S.langs.filter((l) => l.stats.focused_data === 0).sort((a, b) => (b.speakers_2021 || 0) - (a.speakers_2021 || 0));
    const nepaliShare = pct(focused.filter((r) => r.languages.includes('npi')).length, focused.length);
    const nationalTotal = S.langProv?.national_total?.count || 124;
    const nationalSource = 'Census 2021';
    const hours = res.filter((r) => r.media === 'audio' && r.scope === 'focused' && r.hours).reduce((a, r) => a + r.hours, 0);
    const docFields = [['license', 'declare a license'], ['curators', 'name their curators'], ['collection', 'say how the data was collected'], ['uses', 'state intended uses'], ['citation', 'give a citation']];
    const fams = {};
    for (const l of S.langs) (fams[l.family] ||= []).push(l);
    const maxSp = Math.max(...S.langs.map((l) => l.speakers_2021 || 0));
    const cloud = FAMILY_ORDER.filter((f) => fams[f]).flatMap((f) => fams[f].sort((a, b) => (b.speakers_2021 || 0) - (a.speakers_2021 || 0)))
      .map((l) => { const sz = l.speakers_2021 ? 0.9 + 1.9 * Math.sqrt(l.speakers_2021 / maxSp) : 0.85;
        return `<a href="#/language/${esc(l.code)}" class="cloud-w" style="font-size:${sz.toFixed(2)}rem;color:var(${FAMILY_TINT[l.family]})" title="${esc(l.name)} · ${esc(l.family)}${l.speakers_2021 ? ' · ' + fmt(l.speakers_2021) + ' speakers' : ''}">${esc(l.native)}<small>${esc(l.name.replace(/ \(.*\)/, ''))}</small></a>`; }).join('');
    const layers = [
      ['Languages', `${b.counts.languages} tracked`, '#/languages'],
      ['Text data', `${fmt(by((r) => r.type === 'dataset' && r.media !== 'audio'))} datasets`, '#/catalog?type=dataset&media=text'],
      ['Speech & audio', `${fmt(by((r) => r.media === 'audio' && r.type === 'dataset'))} datasets`, '#/catalog?type=dataset&media=audio'],
      ['Models', `${fmt(by((r) => r.type === 'model'))} models`, '#/catalog?type=model'],
      ['Papers', `${fmt(b.counts.papers)} papers`, '#/catalog?type=paper'],
      ['Provenance', 'every fact sourced', '#/about'],
    ];

    $main.innerHTML = `
      <section class="publication-intro">
        <div class="publication-meta"><span>Languages of Nepal · Research & resources</span><span>A CAIR-Nepal initiative</span></div>
        <div class="publication-grid">
          <div>
            <h1 class="publication-title">Nepal’s languages.<br><em>A connected<br>research landscape.</em></h1>
            <p class="publication-deck">Nepal is home to <b>${fmt(nationalTotal)} languages</b>. Explore the datasets, models and publications that shape language technology for them, and see which communities are missing.</p>
            <dl class="hero-facts">
              <div><dt>${fmt(nationalTotal)}</dt><dd>languages spoken in Nepal<small>${esc(nationalSource)}</small></dd></div>
              <div><dt>${b.counts.languages}</dt><dd>tracked in the LangNepal registry</dd></div>
              <div><dt>${b.counts.languages_with_focused_data}</dt><dd>have a dedicated dataset</dd></div>
              <div class="accent"><dt>${pct(b.counts.languages_with_focused_data, nationalTotal)}%</dt><dd>of Nepal’s languages covered by dedicated data</dd></div>
            </dl>
            <p class="opening-finding"><strong>${nepaliShare}%</strong><span>of Nepal-focused datasets and models in this catalog include Nepali.</span></p>
            <p class="bias-note"><b>Why this matters.</b> Less representation in data means potential technological bias. Translation, speech recognition and search tools built from this data are likely to work well in Nepali, and poorly or not at all for speakers of the other ${fmt(nationalTotal - 1)} languages.</p>
            <p class="publication-summary">The current catalog brings together <a href="#/catalog">${fmt(res.length)} datasets and models</a> and <a href="#/catalog?type=paper">${fmt(b.counts.papers)} papers</a> across ${b.counts.languages} tracked languages. Every record includes its available documentation and sources.</p>
            <a class="publication-link" href="#/catalog">Browse the resource catalog</a>
          </div>
          <aside class="coverage-print">
            <div class="print-heading"><span>LANGUAGE COVERAGE</span><span>${b.counts.languages} in the registry</span></div>
            <h2>Whose language<br>becomes data?</h2>
            <div class="coverage-index">${S.langs.map((l) => `<a href="#/language/${esc(l.code)}" class="${l.stats.focused_data ? 'has-data' : 'no-data'}" title="${esc(l.name)}: ${fmt(l.stats.focused_data)} dedicated datasets"><span>${esc(l.name.replace(/ \(.*\)/, ''))}</span><b>${fmt(l.stats.focused_data)}</b></a>`).join('')}</div>
            <div class="print-caption"><span><i></i> Dedicated datasets cataloged</span><span>— No dedicated dataset</span></div>
            <p>${b.counts.languages_with_focused_data} languages have dedicated datasets. ${gaps.length} have none recorded here.</p>
            <small>Current catalog · ${esc(date(b.built_at))}. Missing records are not proof that no research exists.</small>
            <div class="coverage-exports">${exportBar('coverage')}</div>
          </aside>
        </div>
      </section>

      <blockquote class="heritage-quote after-hero">
          <p lang="ne">भाषा केवल डाटा होइन, यो पहिचान र सम्पदा हो।</p>
          <p>A language is not just data. It is how a people name their land and rivers, remember their ancestors, sing, pray, joke and argue. It is a living heritage that carries a culture. Bringing a language into technology should let its speakers be heard on their own terms. That means working <em>with</em> communities, with consent, credit and care, not treating culture as raw material.</p>
        </blockquote>

      <div class="research-desk"><span class="eyebrow">Search the collection</span><form class="hero-search light" role="search" onsubmit="event.preventDefault(); location.hash='#/catalog?q='+encodeURIComponent(this.q.value)"><input name="q" placeholder="Search a language, dataset, model or paper…" aria-label="Search the catalog" /><button class="btn btn-primary">Search</button></form><a href="#/about">Our methodology</a></div>
      <section class="field-story">
        <div class="field-story-language"><span class="eyebrow">A closer look · coverage gaps</span><span lang="ne">${esc(gaps[0]?.native || '')}</span><a href="#/language/${esc(gaps[0]?.code || '')}">${esc(gaps[0]?.name || '')}</a></div>
        <div><h2>A language can have many speakers<br>and very little discoverable data.</h2><p>${gaps[0]?.speakers_2021 ? `The registry lists ${fmt(gaps[0].speakers_2021)} speakers of ${esc(gaps[0].name)}.` : 'Speaker communities and digital resources do not grow at the same rate.'} Yet the current catalog records no dedicated dataset for it. The sections below examine this mismatch: who is represented, how resources connect, and what their documentation lets us verify.</p><span class="story-source">Speaker figures: curated registry, based on the 2021 census; verify primary sources before citation.</span></div>
      </section>
      <section class="chapter" id="why">
        ${chapter('01', 'Why it matters', 'Every language needs to be in the data', `Language technology is only as inclusive as the data it learns from. Where a language is missing, its speakers get worse tools or none at all.`)}
        <div class="why-grid">
          <article><b>Access</b><p>Health information, government services, banking and education increasingly reach people through search, chatbots and voice. Without data, speakers of most of Nepal's ${fmt(nationalTotal)} languages are routed through a language that isn't their own.</p></article>
          <article><b>Fairness</b><p>Models trained mostly on Nepali, Hindi and English work best for those speakers. Less representation means potential technological bias: more errors, weaker safety filters and lower-quality answers for everyone else.</p></article>
          <article><b>Frontier AI</b><p>Large language and multimodal models learn from what is digitised. A language without text, speech and evaluation data is a language these systems cannot understand, generate or be checked against.</p></article>
          <article><b>Heritage & identity</b><p>Every language holds stories, knowledge of land and medicine, songs and rituals found nowhere else. Many of Nepal's languages are endangered. Documenting them, with their communities, keeps that heritage alive and usable for future generations.</p></article>
        </div>
        <div class="spread" style="margin-top:26px"><h3 class="fig-title">What language data makes possible, and how much of Nepal it reaches today</h3>${exportBar('tech')}</div>
        <figure class="method-fig" id="techFig">${techSvg(nationalTotal)}<figcaption>Four kinds of language data (left) feed eight families of language technology (middle). Bars (right) show how many of Nepal's ${fmt(nationalTotal)} languages (2021 census) have at least one dedicated resource for that technology in this catalog. The dashed tick marks the ${S.langs.length} languages LangNepal currently tracks. Missing records are not proof that no resource exists.</figcaption></figure>
      </section>

      <section class="chapter">
        ${chapter('02', 'Language registry', 'The languages behind the records', `From Nepali, spoken across all seven provinces, to Kusunda, a language isolate related to no other language on Earth. Explore the languages in our registry, sized by speaker population and coloured by family.`)}
        <div class="cloud">${cloud}</div>
        <div class="map-legend" style="justify-content:center">${FAMILY_ORDER.filter((f) => fams[f]).map((f) => `<span><i style="background:var(${FAMILY_TINT[f]})"></i>${esc(f)} (${fams[f].length})</span>`).join('')}</div>
      </section>

      <section class="chapter">
        ${chapter('03', 'Resource distribution', `${nepaliShare}% of Nepal-focused resources are for Nepali`, `Each dot below is a dataset, placed by its size on a log scale: text in rows (sentences, documents or pairs) on the left axis, speech in audio clips on the right. Look at the steep cliff after the first few columns. Most languages have a few small datasets or none at all.`)}
        <div id="homeShape" class="shape-box"></div>
        <div class="spread"><div class="map-legend"><span><i style="background:var(--c3)"></i>text · rows</span><span><i style="background:var(--crimson)"></i>speech · audio clips</span><span>faded: slice of a multilingual corpus</span></div><a href="#/map?view=shape" class="more">Explore the chart</a></div>
      </section>

      <section class="chapter">
        ${chapter('04', 'Research connections', 'From datasets to models and publications', `Nepali is the hub. The other languages ring it, grouped by family. Datasets, models and papers settle between the languages and tasks they serve. Green edges show which data a model was trained on; amber edges show which paper describes a resource.`)}
        <div class="graph-wrap" style="height:min(72vh,640px)"><canvas id="homeGraph" aria-label="Knowledge graph of Nepal language resources"></canvas><div id="homeTip" class="graph-tip" hidden></div><div id="homeInfo" class="graph-info muted small"></div></div>
        <div class="spread"><div class="map-legend">${Object.entries(KIND_COLORS).filter(([k]) => k !== 'creator').map(([k, v]) => `<span><i style="background:var(${v})"></i>${k}</span>`).join('')}</div><a href="#/map?view=graph" class="more">Open the interactive data map</a></div>
      </section>

      <section class="chapter">
        ${chapter('05', 'Coverage gaps', `${gaps.length} languages without a dedicated dataset in the catalog`, `These languages have no dedicated dataset in the current catalog. Absence here does not mean none exists: it marks an opportunity to discover, document and contribute.`)}
        <div class="two-col">
          <div class="gap-grid">${gaps.slice(0, 12).map((l) => `<a class="gap-card" href="#/language/${esc(l.code)}"><span class="native">${esc(l.native)}</span><b>${esc(l.name)}</b><small>${l.speakers_2021 ? fmt(l.speakers_2021) + ' speakers' : esc(l.family)}${l.vitality && l.vitality !== 'national' ? ' · ' + esc(l.vitality) : ''}</small></a>`).join('')}</div>
          <div><div id="homeMap" class="map" style="height:100%;min-height:360px"></div></div>
        </div>
        <div class="spread" style="margin-top:10px"><span class="muted small">Hollow circles mark languages with no dedicated dataset.</span><a href="#/languages" class="more">Languages of Nepal</a></div>
      </section>

      <section class="chapter">
        ${chapter('06', 'Documentation', 'What can a researcher verify?', `Reuse needs a license, named curators, and an account of how the data was collected and what it is for. Here is how many of the ${fmt(ds.length)} datasets provide each.${hours ? ` Only ${fmt(Math.round(hours))} hours of speech are documented by duration.` : ''}`)}
        <div class="doc-bars">${docFields.map(([k, label]) => { const p = pct(ds.filter((r) => !(r.dm || []).includes(k)).length, ds.length);
          return `<div class="doc-bar"><b>${p}%</b><div><div class="track"><span style="width:${p}%"></span></div><span>${label}</span></div></div>`; }).join('')}</div>
        <p class="muted small" style="margin-top:12px">Every record page shows these five facts. Each one links to the exact dataset-card section, issue or API response it came from, so you can check it yourself.</p>
      </section>

      <section class="chapter">
        ${chapter('07', 'Browse', 'The collection', '')}
        <div class="layers">${layers.map(([t, n, href], i) => `<a class="layer-card" href="${href}"><b>${esc(t)}</b><span>${esc(n)}</span></a>`).join('')}</div>
        <div class="sources">Built from open sources and scheduled for nightly updates: <span>Hugging Face Hub</span><span>arXiv</span><span>DOI / Crossref</span><span>GitHub</span><span>Zenodo</span><span>community submissions</span></div>
      </section>

      <section class="bleed cta-dark">
        <div class="wrap">
          <div class="eyebrow light">Contribute to the catalog</div>
          <h2 class="display sm">Know a resource we have missed?</h2>
          <ol class="cta-steps"><li><b>Describe it</b><span>Fill a short form: what it is, its license, and how the data was collected.</span></li><li><b>Review in the open</b><span>A bot opens a pull request on GitHub; maintainers review it.</span></li><li><b>Published with provenance</b><span>Your name, the review and the merge are recorded with the record permanently.</span></li></ol>
          <a class="btn btn-primary btn-lg" href="#/submit">Submit a resource</a> <a class="btn btn-ghost btn-lg" href="#/about">How provenance works</a>
        </div>
      </section>`;
    registerFigure('tech', { title: 'What language data makes possible, and how much of Nepal it reaches', name: 'lanepal-technology-coverage', src: () => fromSvg(document.querySelector('#techFig svg')) });
    registerFigure('coverage', { title: 'Whose language becomes data?', name: 'lanepal-language-coverage', src: (withTitle) => coverageFigure(S.langs, b, withTitle) });
    shapeChart(document.getElementById('homeShape'), { compact: true, textMetric: 'rows', speechMetric: 'rows', multi: true });
    drawMap('homeMap', { compact: true });
    Promise.all([
      S.graph || S.graphReady,
      loadScript('https://cdnjs.cloudflare.com/ajax/libs/d3/7.9.0/d3.min.js'),
    ]).then(([g]) => {
      if (!document.getElementById('homeGraph')) return;
      const stop = drawGraph(g, { lang: '', multi: false, tasks: true, papers: true, orgs: false }, { canvas: 'homeGraph', tip: 'homeTip', info: 'homeInfo' });
      window.addEventListener('hashchange', stop, { once: true });
    }).catch(() => { const el = document.getElementById('homeInfo'); if (el) el.textContent = 'The graph could not load. Open the data map to try again.'; });
  }

  // ---------- catalog ----------
  const TYPE_ICON = { dataset: '▦', model: '◈', paper: '❡', corpus: '▦', tool: '⚙', lexicon: 'Aa', benchmark: '◎', other: '•' };
  function resultItem(r) {
    const langs = r.languages.map(langName);
    const langText = langs.slice(0, 3).join(', ') + (langs.length > 3 ? ` +${langs.length - 3}` : '');
    const size = r.media === 'audio' && r.hours ? `${fmt(r.hours)} h audio` : r.rows ? `${si(r.rows)} ${r.media === 'audio' ? 'clips' : 'rows'}` : null;
    return `<article class="rc ${r.type === 'paper' ? 'rc-paper' : 'rc-resource'}" data-href="#/record/${esc(r.f)}">
      ${r.type === 'paper' ? `<div class="paper-year"><span>${esc(r.year || '—')}</span><small>PUBLICATION</small></div>` : `<div class="rc-icon t-${esc(r.type)}${r.media === 'audio' ? ' t-audio' : ''}" aria-hidden="true">${r.media === 'audio' && r.type !== 'paper' ? '♪' : TYPE_ICON[r.type] || '•'}</div>`}
      <div class="rc-main">
        <div class="rc-kicker">${esc(r.type)}${r.media === 'audio' ? ' · speech' : ''}${r.scope === 'multilingual' ? ` · <span>${r.type === 'paper' ? `${r.languages.length} tracked language${r.languages.length === 1 ? '' : 's'}` : `multilingual (${fmt(r.language_count)})`}</span>` : ' · <span class="focus">Nepal-focused</span>'}${r.community ? ' · community' : ''}</div>
        <h3><a href="#/record/${esc(r.f)}">${esc(r.title)}</a></h3>
        <div class="rc-by">${esc(r.author || '')}${r.year && r.type !== 'paper' ? ' · ' + esc(r.year) : ''}</div>
        ${r.description ? `<p class="rc-desc">${esc(r.description)}</p>` : ''}
        <div class="rc-meta"><span>${esc(langText)}</span>${(r.tasks || []).slice(0, 2).map((t) => `<span>${esc(pretty(t))}</span>`).join('')}${r.papers ? `<span>${r.papers} paper${r.papers > 1 ? 's' : ''}</span>` : ''}</div>
      </div>
      ${r.type !== 'paper' || r.downloads != null || size ? `<dl class="rc-side">
        ${r.downloads != null ? `<div><dt>Downloads</dt><dd>${si(r.downloads)}</dd></div>` : ''}
        ${size ? `<div><dt>Size</dt><dd>${esc(size)}</dd></div>` : ''}
        ${r.type !== 'paper' ? `<div><dt>License</dt><dd class="${r.license ? '' : 'warn'}">${esc(r.license || 'unknown')}</dd></div>` : ''}
        ${r.type !== 'paper' && r.doc != null ? `<div><dt>Docs</dt><dd>${meter(r.doc)}</dd></div>` : ''}
      </dl>` : ''}
    </article>`;
  }

  function catalog(_, q) {
    const recs = S.catalog.records;
    const KEYS = ['q', 'type', 'media', 'lang', 'task', 'license', 'doc', 'source', 'scope', 'sort'];
    const st = Object.fromEntries(KEYS.map((k) => [k, q.get(k) || '']));
    if (!q.has('scope')) st.scope = q.get('q') || q.get('type') === 'paper' ? '' : 'focused';
    if (st.scope === 'all') st.scope = '';
    if (!st.sort) st.sort = st.q ? 'relevance' : 'downloads';
    $main.innerHTML = `
      <section class="cat-head">
        <div class="eyebrow">LangNepal / Research index</div>
        <h1 class="cat-title">${st.type === 'paper' ? 'The research behind the resources' : 'A working collection of language research'}</h1>
        <p class="catalog-intro">${st.type === 'paper' ? 'Read the papers, identify the languages they cover, and follow their connections to datasets and models.' : 'Find datasets, models and publications. Compare language coverage, documentation and sources before choosing a resource.'}</p>
        <form id="catSearch" class="hero-search light" role="search"><input name="q" value="${esc(st.q)}" placeholder="Search titles, creators, descriptions, languages…" aria-label="Search" /><button class="btn btn-primary">Search</button></form>
        <div class="cat-tabs" id="typeTabs"></div>
      </section>
      <div class="cat-layout">
        <aside class="facets" id="facets" aria-label="Filters"></aside>
        <section>
          <div class="cat-bar"><div id="countLine" class="muted"></div><div class="row"><label class="sr" for="sortSel">Sort</label><select id="sortSel" class="slim">${[['relevance', 'Best match'], ['downloads', 'Most downloaded'], ['recent', 'Recently updated'], ['doc', 'Best documented'], ['title', 'A–Z']].map(([v, l]) => `<option value="${v}" ${st.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
          <div id="chips" class="active-chips"></div>
          <div id="results"></div>
          <div style="text-align:center;margin:18px 0"><button class="btn" id="more" style="display:none">Show more</button></div>
        </section>
      </div>`;

    const matches = (r, s, skip) => {
      for (const k of ['type', 'media', 'lang', 'task', 'license', 'doc', 'source', 'scope']) {
        if (k === skip || !s[k]) continue;
        if (k === 'type' && r.type !== s.type) return false;
        if (k === 'media' && r.media !== s.media) return false;
        if (k === 'lang' && !r.languages.includes(s.lang)) return false;
        if (k === 'task' && !(r.tasks || []).includes(s.task)) return false;
        if (k === 'license' && (s.license === 'known' ? !r.license : s.license === 'unknown' ? r.license : r.license !== s.license)) return false;
        if (k === 'doc' && (s.doc === 'nocard' ? !r.undocumented : (r.doc || 0) < Number(s.doc))) return false;
        if (k === 'source' && r.source !== s.source) return false;
        if (k === 'scope' && r.scope !== s.scope) return false;
      }
      return true;
    };
    const search = (rows, text) => {
      const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
      if (!terms.length) return rows;
      return rows.map((r) => {
        const hay = [r.title, r.author, r.description, r.id, ...(r.tasks || []), ...r.languages.map(langName)].join(' ').toLowerCase();
        const title = (r.title + ' ' + r.id).toLowerCase();
        let score = 0;
        for (const w of terms) { if (!hay.includes(w)) return null; score += title.includes(w) ? 3 : 1; }
        r._score = score + (r.scope === 'focused' ? 2 : 0) + (r.doc || 0) * 0.2;
        return r;
      }).filter(Boolean);
    };
    const facetCounts = (base, key, fn) => {
      const m = {};
      for (const r of base) for (const v of [].concat(fn(r))) if (v != null && v !== '') m[v] = (m[v] || 0) + 1;
      return Object.entries(m).sort((a, b) => b[1] - a[1]);
    };

    function render() {
      const base = search(recs, st.q);
      const rows = base.filter((r) => matches(r, st));
      // type tabs
      const tb = base.filter((r) => matches(r, st, 'type'));
      const tc = (t) => tb.filter((r) => !t || r.type === t).length;
      document.getElementById('typeTabs').innerHTML = [['', 'All'], ['dataset', 'Datasets'], ['model', 'Models'], ['paper', 'Papers']]
        .map(([v, l]) => `<button data-set="type" data-v="${v}" class="tab ${st.type === v ? 'on' : ''}">${l}<span>${fmt(tc(v))}</span></button>`).join('') +
        `<span class="tab-sep"></span>` + [['', 'Any modality'], ['text', 'Text'], ['audio', 'Speech']].map(([v, l]) => `<button data-set="media" data-v="${v}" class="tab ${st.media === v ? 'on' : ''}">${l}</button>`).join('');
      // facets
      const group = (key, title, entries, label = (v) => v, limit = 8) => {
        if (!entries.length) return '';
        const open = st[key] ? [[st[key], entries.find(([v]) => v === st[key])?.[1] || 0]] : [];
        const list = st[key] ? open : entries.slice(0, limit);
        return `<div class="facet"><h4>${title}</h4>${list.map(([v, n]) => `<button class="fr ${st[key] === v ? 'on' : ''}" data-set="${key}" data-v="${st[key] === v ? '' : esc(v)}"><span>${esc(label(v))}</span><em>${fmt(n)}</em></button>`).join('')}${!st[key] && entries.length > limit ? `<details><summary>${entries.length - limit} more</summary>${entries.slice(limit).map(([v, n]) => `<button class="fr" data-set="${key}" data-v="${esc(v)}"><span>${esc(label(v))}</span><em>${fmt(n)}</em></button>`).join('')}</details>` : ''}</div>`;
      };
      const fb = (k) => base.filter((r) => matches(r, st, k));
      const multiCount = fb('scope').filter((r) => r.scope === 'multilingual').length;
      document.getElementById('facets').innerHTML = `
        <div class="facet toggle"><label class="switch"><input type="checkbox" id="scopeSw" ${st.scope === 'focused' ? '' : 'checked'} /><span></span></label><div><b>Include multilingual</b><small>${fmt(multiCount)} large corpora & models that cover many languages</small></div></div>
        ${group('lang', 'Language', facetCounts(fb('lang'), 'lang', (r) => r.languages), langName, 10)}
        ${group('task', 'Task', facetCounts(fb('task'), 'task', (r) => r.tasks || []), pretty, 8)}
        ${group('license', 'License', [['known', fb('license').filter((r) => r.license).length], ['unknown', fb('license').filter((r) => !r.license).length], ...facetCounts(fb('license'), 'license', (r) => r.license)].filter(([, n]) => n), (v) => (v === 'known' ? 'Any declared license' : v === 'unknown' ? 'License unknown' : v), 6)}
        ${group('doc', 'Documentation', [['3', fb('doc').filter((r) => (r.doc || 0) >= 3).length], ['5', fb('doc').filter((r) => r.doc === 5).length], ['nocard', fb('doc').filter((r) => r.undocumented).length]].filter(([, n]) => n), (v) => ({ 3: 'Well documented (3+/5)', 5: 'Fully documented', nocard: 'No dataset card' })[v], 3)}
        ${group('source', 'Source', facetCounts(fb('source'), 'source', (r) => r.source), (v) => ({ huggingface: 'Hugging Face', community: 'Community', 'paper-registry': 'Paper registry' })[v] || v, 4)}`;
      // active chips
      const labels = { type: (v) => v, media: (v) => (v === 'audio' ? 'speech' : v), lang: langName, task: pretty, license: (v) => (v === 'known' ? 'license declared' : v === 'unknown' ? 'license unknown' : v), doc: (v) => ({ 3: 'well documented', 5: 'fully documented', nocard: 'no dataset card' })[v], source: (v) => v, q: (v) => `“${v}”` };
      const active = Object.keys(labels).filter((k) => st[k]);
      document.getElementById('chips').innerHTML = active.length ? active.map((k) => `<button class="achip" data-set="${k}" data-v="">${esc(labels[k](st[k]))} <span aria-hidden="true">×</span></button>`).join('') + `<button class="achip clear" data-clear="1">Clear all</button>` : '';
      // sort + results
      const sorters = { downloads: (a, b) => (b.downloads || 0) - (a.downloads || 0), recent: (a, b) => (b.updated || '').localeCompare(a.updated || ''), doc: (a, b) => (b.doc || 0) - (a.doc || 0) || (b.downloads || 0) - (a.downloads || 0), title: (a, b) => a.title.localeCompare(b.title), relevance: (a, b) => (b._score || 0) - (a._score || 0) || (b.downloads || 0) - (a.downloads || 0) };
      rows.sort(sorters[st.sort] || sorters.downloads);
      document.getElementById('countLine').innerHTML = `<b>${fmt(rows.length)}</b> ${rows.length === 1 ? 'result' : 'results'}${st.scope === 'focused' ? ' · Nepal-focused' : ''}`;
      const box = document.getElementById('results'), more = document.getElementById('more');
      let shown = 0;
      const page = () => { box.insertAdjacentHTML('beforeend', rows.slice(shown, shown + 25).map(resultItem).join('')); shown += 25; more.style.display = shown < rows.length ? '' : 'none'; };
      box.innerHTML = rows.length ? '' : `<div class="empty"><b>Nothing here yet.</b><p>No resources match these filters${st.lang ? ` for ${esc(langName(st.lang))}` : ''}. That is exactly the kind of gap LangNepal exists to show.</p><a class="btn btn-primary" href="#/submit${st.lang ? '?lang=' + esc(st.lang) : ''}">Submit a resource</a></div>`;
      more.onclick = page;
      page();
      const params = new URLSearchParams();
      for (const k of KEYS) if (st[k] && !(k === 'scope' && st[k] === 'focused')) params.set(k, st[k]);
      if (st.scope !== 'focused') params.set('scope', st.scope || 'all');
      history.replaceState(null, '', '#/catalog?' + params);
    }

    $main.onclick = (e) => {
      const b = e.target.closest('[data-set],[data-clear]');
      if (!b || !$main.contains(b)) return;
      if (b.dataset.clear) { for (const k of KEYS) if (!['sort', 'scope'].includes(k)) st[k] = ''; document.querySelector('#catSearch input').value = ''; }
      else st[b.dataset.set] = b.dataset.v;
      render();
    };
    document.getElementById('catSearch').addEventListener('submit', (e) => { e.preventDefault(); st.q = e.target.q.value.trim(); if (st.q && st.sort === 'downloads') { st.sort = 'relevance'; document.getElementById('sortSel').value = 'relevance'; } render(); });
    document.getElementById('sortSel').addEventListener('change', (e) => { st.sort = e.target.value; render(); });
    document.getElementById('facets').addEventListener('change', (e) => { if (e.target.id === 'scopeSw') { st.scope = e.target.checked ? '' : 'focused'; render(); } });
    render();
  }

  // ---------- record ----------
  const DOC_SECTIONS = [
    ['collection', 'How the data was collected', 'Sources, collection method, processing steps.'],
    ['source_producers', 'Who produced the source data', ''],
    ['annotation', 'Annotation process', 'Who annotated, guidelines, agreement.'],
    ['curation_rationale', 'Why it was created', ''],
    ['uses', 'Intended uses & use cases', 'What the resource is meant for.'],
    ['out_of_scope', 'Out-of-scope uses', ''],
    ['limitations', 'Limitations, biases & risks', ''],
    ['personal_info', 'Personal & sensitive information', 'Consent, anonymisation, PII.'],
    ['licensing_notes', 'Licensing notes', ''],
  ];
  const srcLine = (f) => (f ? `<div class="src"><span>Source</span> ${f.source ? ext(f.source, f.via || 'link') : esc(f.via || '')}</div>` : '');
  const factVal = (f) => (f ? (Array.isArray(f.value) ? f.value.map(esc).join(', ') : esc(f.value)) : '<span class="muted">Not documented</span>');

  async function record([f]) {
    const r = S.recordCache[f] || (S.recordCache[f] = await fetch(`data/records/${encodeURIComponent(f)}.json`).then((x) => (x.ok ? x.json() : null)));
    if (!r) return notFound();
    const d = r.documentation || {};
    const prov = r.provenance || {};
    const sub = prov.submission || prov.community?.submission;
    const fixUrl = issueUrl('correction.yml', { title: `[Correction]: ${r.id}`, record_id: r.id });
    const isPaper = r.type === 'paper';
    const card = d.card;
    const audio = r.media === 'audio';
    const curators = d.curators && { ...d.curators, value: Array.isArray(d.curators.value) ? d.curators.value : String(d.curators.value).split('\n')[0].slice(0, 220) };
    const glance = (label, val, hint = '') => `<div class="g-row"><dt>${label}</dt><dd>${val}${hint ? `<small>${hint}</small>` : ''}</dd></div>`;

    const sidebar = isPaper
      ? `<dl class="glance">
          ${glance('Authors', esc((r.paper.authors || []).slice(0, 6).join(', ') || '—') + ((r.paper.authors || []).length > 6 ? ' et al.' : ''))}
          ${glance('Year', esc(r.paper.year || '—'))}
          ${glance('Venue', esc(r.paper.venue || (r.paper.arxiv ? 'arXiv preprint' : '—')))}
          ${r.paper.arxiv ? glance('arXiv', ext(`https://arxiv.org/abs/${r.paper.arxiv}`, r.paper.arxiv)) : ''}
          ${r.paper.doi ? glance('DOI', ext(`https://doi.org/${r.paper.doi}`, r.paper.doi)) : ''}
          ${r.paper.citation_count != null ? glance('Citations', fmt(r.paper.citation_count)) : ''}
        </dl>`
      : `<div class="score"><div class="ring" style="--p:${(d.score || 0) * 20}"><b>${d.score || 0}</b><span>/5</span></div><div><b>Documentation</b><small>${d.missing?.length ? 'Missing: ' + d.missing.map(esc).join(', ') : 'All five key facts documented'}</small></div></div>
        <dl class="glance">
          ${glance('License', d.license ? esc(d.license.value) : '<span class="warn">Unknown</span>')}
          ${glance('Curators', curators ? factVal(curators) : '<span class="warn">Not stated</span>', d.curators?.via?.startsWith('Hub owner') ? 'Uploader only' : '')}
          ${glance('Modality', esc(audio ? 'speech / audio' : (r.modalities || []).join(', ') || r.media || 'text'))}
          ${d.audio_hours ? glance('Duration', `${fmt(d.audio_hours.value)} hours`) : ''}
          ${r.volume?.total ? glance('Size', `${fmt(r.volume.total.rows)} ${audio ? 'clips' : 'rows'}`, r.volume.total.bytes ? si(r.volume.total.bytes) + 'B' : '') : r.size_category ? glance('Size', esc(r.size_category)) : ''}
          ${glance('Access', r.gated ? 'Gated (request access)' : esc(r.access || 'Open'))}
          ${r.downloads != null ? glance('Downloads', fmt(r.downloads), `${fmt(r.likes)} likes`) : ''}
          ${glance('Created', date(r.created_at || sub?.submitted_at))}
          ${glance('Updated', date(r.last_modified || prov.review?.merged_at))}
          ${r.base_model?.length ? glance('Base model', r.base_model.map(esc).join(', ')) : ''}
          ${r.datasets_used?.length ? glance('Trained on', r.datasets_used.map(esc).join(', ')) : ''}
        </dl>`;

    const docHtml = isPaper ? '' : `
      <section class="r-sec" id="r-doc"><h2>Documentation</h2>
      ${card?.missing ? `<div class="callout warn"><b>No dataset card.</b> How this data was collected, who curated it and what it is for are undocumented upstream. If you know, <a href="${safeUrl(fixUrl)}" target="_blank" rel="noopener">tell us</a> or open a card PR on the Hub.</div>` : ''}
      ${DOC_SECTIONS.map(([k, title, hint]) => {
        const v = d[k];
        if (!v && !['collection', 'uses', 'limitations', 'personal_info'].includes(k)) return '';
        return `<article class="doc-item ${v ? '' : 'missing'}"><h3>${esc(title)}${v ? '' : '<span class="tag-warn">Not documented</span>'}</h3>
          <div class="body">${v ? esc(v.value) : esc(hint || 'Nothing found in the dataset card or submission.')}</div>${srcLine(v)}</article>`;
      }).join('')}
      ${d.citation ? `<article class="doc-item"><h3>Citation</h3><pre class="cite">${esc(d.citation.value)}</pre>${srcLine(d.citation)}</article>` : ''}
      </section>`;

    const papersHtml = (r.papers || []).length ? `<section class="r-sec" id="r-papers"><h2>Papers</h2>${r.papers.map((pp) => `<article class="paper-item">
        <div class="rc-kicker">${esc(pretty(pp.relation))} · ${esc(pp.asserted_by?.type === 'agent' ? `machine-extracted, ${pp.review?.status || 'unreviewed'}` : pp.asserted_by?.type === 'upstream' ? 'from upstream metadata' : pp.asserted_by?.type || '')}${pp.confidence != null ? ` · ${Math.round(pp.confidence * 100)}% confidence` : ''}</div>
        <h3>${pp.url ? `<a href="#/record/${esc(('paper:' + pp.id).replace(/[^A-Za-z0-9._-]+/g, '__'))}">${esc(pp.title)}</a>` : esc(pp.title)}</h3>
        <div class="rc-by">${esc((pp.authors || []).slice(0, 5).join(', '))}${(pp.authors || []).length > 5 ? ' et al.' : ''}${pp.year ? ' · ' + esc(pp.year) : ''}${pp.venue ? ' · ' + esc(pp.venue) : ''}</div>
        <div class="row small" style="margin-top:6px">${pp.url ? ext(pp.url, 'Paper') : ''} ${pp.pdf ? ext(pp.pdf, 'PDF') : ''}</div>
        <div class="src"><span>Link evidence</span> ${esc((pp.evidence?.method || []).join(', ') || pp.evidence?.quote || '—')} · <code>${esc(pp.relation_file)}</code></div></article>`).join('')}</section>` : '';

    const linkedHtml = isPaper && r.linked_records?.length ? `<section class="r-sec"><h2>Resources linked to this paper</h2>${r.linked_records.map((x) => `<a class="link-row" href="#/record/${esc(x.f)}"><span class="rc-kicker">${esc(pretty(x.relation))}</span><b>${esc(x.title)}</b></a>`).join('')}</section>` : '';

    const history = [...(prov.history || [])].sort((a, b) => (a.at || '').localeCompare(b.at || ''));
    const git = prov.git || prov.community?.git || [];
    const rv = prov.review || prov.community?.review;
    const pf = (label, val) => (val ? `<div class="fact"><dt>${label}</dt><dd>${val}</dd></div>` : '');
    const provHtml = `<section class="r-sec" id="r-prov"><h2>Provenance</h2>
      <p class="muted small">Where this record came from, how it was found, and every change since.</p>
      <dl class="facts">
        ${pf('Record source', esc(prov.source || r.source))}
        ${prov.source_url ? pf('Upstream', ext(prov.source_url, new URL(prov.source_url).hostname)) : ''}
        ${prov.upstream_sha ? pf('Upstream commit', `<a href="https://huggingface.co/${r.type === 'model' ? '' : 'datasets/'}${esc(r.hf_id)}/tree/${esc(prov.upstream_sha)}" target="_blank" rel="noopener">${esc(prov.upstream_sha.slice(0, 10))}</a>`) : ''}
        ${prov.first_seen_at ? pf('First seen · verified', `${date(prov.first_seen_at)} · ${date(prov.last_verified_at)}`) : ''}
        ${prov.matched_by ? pf('Found by query', prov.matched_by.map((m) => `<code class="small">${esc(m)}</code>`).join(' ')) : ''}
        ${sub ? pf('Submitted by', `<a href="https://github.com/${esc(sub.submitted_by)}">@${esc(sub.submitted_by)}</a> · ${ext(sub.issue_url, 'issue #' + sub.issue)}`) : ''}
        ${rv ? pf('Reviewed & merged', `@${esc(rv.merged_by)} · ${date(rv.merged_at)} · ${ext(rv.pr_url, 'PR #' + rv.pr)}`) : ''}
        ${prov.generated_by ? pf('Generated by', `<code class="small">${esc(prov.generated_by.tool)}</code>${prov.generated_by.run_url ? ' · ' + ext(prov.generated_by.run_url, 'run') : ''}`) : ''}
        ${card ? pf('Dataset card read', `${ext(card.url, card.missing ? 'not found (404)' : 'README @ ' + (card.upstream_sha || '').slice(0, 7))} · ${date(card.fetched_at)}`) : ''}
        ${(prov.curation || []).map((c) => pf('Curation: ' + esc(c.action), `${esc(c.reason)} · ${esc(c.by)}, ${date(c.date)}`)).join('')}
      </dl>
      ${prov.data_provenance || prov.community?.data_provenance ? `<article class="doc-item"><h3>Data provenance, as stated by the submitter</h3><div class="body">${esc(prov.data_provenance || prov.community.data_provenance)}</div></article>` : ''}
      ${prov.language_note ? `<p class="note">${esc(prov.language_note)}</p>` : ''}
      <h3 class="tl-title">History</h3>
      <ol class="timeline">${history.map((h) => `<li class="${esc(h.action)}"><time>${esc(String(h.at || '').replace('T', ' ').slice(0, 16))}</time><div><b>${esc(h.action)}</b> · ${esc(h.agent || '—')}<br><span class="muted">${esc(h.detail || '')}</span> ${h.ref ? ext(h.ref, 'ref') : h.run_url ? ext(h.run_url, 'run') : ''}</div></li>`).join('')}
        ${git.map((g) => `<li><time>${esc(g.date.replace('T', ' ').slice(0, 16))}</time><div><b>commit</b> · ${esc(g.author)}<br><span class="muted">${esc(g.subject)}</span> <a href="https://github.com/${esc(CFG.repo)}/commit/${esc(g.sha)}">${esc(g.sha.slice(0, 7))}</a></div></li>`).join('')}</ol>
      </section>`;

    const sections = [['r-about', isPaper ? 'Abstract' : 'About'], ...(isPaper ? [] : [['r-doc', 'Documentation']]), ...((r.papers || []).length ? [['r-papers', 'Papers']] : []), ['r-prov', 'Provenance']];
    $main.innerHTML = `
      <section class="page-head record-ph">
        <div class="ph-main">
          <div class="crumbs"><a href="#/catalog">Catalog</a> / <a href="#/catalog?type=${esc(r.type)}">${esc(r.type)}s</a></div>
          <div class="row" style="gap:14px;align-items:flex-start;flex-wrap:nowrap">
            <div class="rc-icon big t-${esc(r.type)}${audio ? ' t-audio' : ''}" aria-hidden="true">${audio && !isPaper ? '♪' : TYPE_ICON[r.type] || '•'}</div>
            <div style="min-width:0"><div class="rc-kicker">${esc(r.type)}${audio ? ' · speech' : ''} · ${r.scope === 'multilingual' ? `<span>multilingual (${fmt(r.language_count)} languages)</span>` : '<span class="focus">Nepal-focused</span>'}${r.status === 'removed_upstream' ? ' · <span class="warn">removed upstream</span>' : ''}</div>
              <h1 class="ph-title rec">${esc(r.title)}</h1>
              <div class="rc-by">${esc(r.author || (r.creators || []).join(', '))} · <code class="small">${esc(r.id)}</code></div></div>
          </div>
          <div class="row" style="margin-top:14px">${r.languages.map(langChip).join(' ')}</div>
          <div class="row" style="margin-top:18px"><a class="btn btn-primary" href="${safeUrl(r.url)}" target="_blank" rel="noopener">Open resource ↗</a><a class="btn" href="data/records/${esc(f)}.json" target="_blank">Record JSON</a><a class="btn" href="${safeUrl(fixUrl)}" target="_blank" rel="noopener">Suggest a correction</a></div>
        </div>
      </section>
      <div class="r-layout">
        <div class="r-main">
          <nav class="r-toc">${sections.map(([id, l]) => `<button data-jump="${id}">${l}</button>`).join('')}</nav>
          ${r.curator_note ? `<div class="callout">Curator note: ${esc(r.curator_note)}</div>` : ''}
          <section class="r-sec" id="r-about"><h2>${isPaper ? 'Abstract' : 'About'}</h2><p class="r-desc">${esc(r.community_description || r.description || 'No description provided upstream.')}</p>
            ${(r.tasks || []).length ? `<div class="row">${r.tasks.map((t) => `<a class="chip" href="#/catalog?task=${encodeURIComponent(t)}">${esc(pretty(t))}</a>`).join(' ')}</div>` : ''}</section>
          ${linkedHtml}${docHtml}${papersHtml}${provHtml}
        </div>
        <aside class="r-side">${sidebar}</aside>
      </div>`;
    bindJump();
  }

  // ---------- languages of Nepal (atlas page) ----------
  const PROVINCES = ['Koshi', 'Madhesh', 'Bagmati', 'Gandaki', 'Lumbini', 'Karnali', 'Sudurpashchim'];
  const VITALITY_ORDER = ['national', 'safe', 'vulnerable', 'endangered', 'severely endangered', 'critically endangered'];
  function languages(_, q) {
    let colorBy = q.get('color') || 'coverage';
    const fams = {};
    for (const l of S.langs) {
      const f = (fams[l.family] ||= { n: 0, speakers: 0, data: 0, models: 0, branches: new Set(), langs: [] });
      f.n++; f.speakers += l.speakers_2021 || 0; f.data += l.stats.focused_data; f.models += l.stats.focused_models; f.branches.add(l.branch); f.langs.push(l);
    }
    const famOrder = FAMILY_ORDER.filter((f) => fams[f]);
    const endangered = S.langs.filter((l) => /endangered/.test(l.vitality || '')).length;
    $main.innerHTML = `
      ${pageHead({ eyebrow: 'Languages of Nepal', title: 'More than 120 mother tongues, four families, one isolate', lead: `Nepal is one of the most linguistically diverse countries on Earth. The 2021 census recorded more than 120 mother tongues. LangNepal tracks ${S.langs.length} of them so far and shows, for each, where it is spoken and how much digital data exists.`,
        extra: statRow([[S.langs.length, 'languages tracked'], [famOrder.length, 'families & isolates'], [endangered, 'endangered or worse'], [S.langs.filter((l) => !l.stats.focused_data).length, 'with no dedicated dataset']]) })}
      ${jumpNav([['sec-map', 'Map'], ['sec-fam', 'Families'], ['sec-prov', 'Provinces'], ['sec-table', 'All languages']])}

      <section class="chapter" id="sec-map">
        ${chapter('01', 'Where', 'Where each language is spoken', 'Circles mark approximate homelands, not boundaries. Many languages are also spoken far beyond them, through migration and in the Kathmandu Valley. Click a circle for details.')}
        <div class="controls-row"><span class="ctl-l">Colour by</span>${seg('color', colorBy, [['coverage', 'Data coverage'], ['family', 'Language family'], ['vitality', 'Vitality']])}</div>
        <div id="atlasMap" class="map tall"></div>
        <div class="map-legend" id="atlasLegend"></div>
      </section>

      <section class="chapter" id="sec-fam">
        ${chapter('02', 'Families', 'Language families', '')}
        <div class="fam-grid">${famOrder.map((f) => { const x = fams[f]; return `<article class="fam-card" style="--fc:var(${FAMILY_TINT[f] || '--muted'})">
          <div class="rc-kicker">${x.n} language${x.n > 1 ? 's' : ''}</div><h3>${esc(f)}</h3><div class="muted small">${[...x.branches].map(esc).join(' · ')}</div>
          <div class="fam-stats"><div><b>${x.speakers ? si(x.speakers) : '—'}</b><span>speakers recorded</span></div><div><b>${fmt(x.data)}</b><span>focused datasets</span></div><div><b>${fmt(x.models)}</b><span>focused models</span></div></div>
          <div class="row">${x.langs.map((l) => langChip(l.code)).join(' ')}</div></article>`; }).join('')}</div>
      </section>

      <section class="chapter" id="sec-prov">
        ${chapter('03', 'Provinces', 'Languages by province', 'Main areas of use (indicative). Nepali and Nepali Sign Language are used in every province.')}
        <div class="table-wrap"><table class="nice">
          <thead><tr><th>Province</th><th>Languages</th><th class="num">Focused datasets*</th><th>No dataset yet</th></tr></thead>
          <tbody>${PROVINCES.map((p) => { const ls = S.langs.filter((l) => (l.provinces || []).includes(p) && !['npi', 'nsp'].includes(l.code)).sort((a, b) => (b.speakers_2021 || 0) - (a.speakers_2021 || 0));
            return `<tr><td><b>${p}</b></td><td><div class="row">${ls.map((l) => langChip(l.code)).join(' ')}</div></td><td class="num">${fmt(ls.reduce((a, l) => a + l.stats.focused_data, 0))}</td><td class="small muted">${ls.filter((l) => !l.stats.focused_data).map((l) => esc(l.name)).join(', ') || '—'}</td></tr>`; }).join('')}</tbody></table></div>
        <p class="note">*Summed over the listed languages; a dataset covering two languages counts twice.</p>
      </section>

      <section class="chapter" id="sec-table">
        ${chapter('04', 'Reference', 'All tracked languages', 'Sort by any column or filter by name, family, script or province.')}
        <div class="controls-row"><input id="lFilter" class="slim" placeholder="Filter languages…" style="max-width:340px" aria-label="Filter languages" /><span class="muted small" id="lCount"></span></div>
        <div class="table-wrap"><table id="langTable" class="nice">
          <thead><tr>${[['name', 'Language'], ['code', 'ISO'], ['family', 'Family'], ['scripts', 'Scripts'], ['speakers_2021', 'Speakers'], ['region', 'Where spoken'], ['vitality', 'Vitality'], ['data', 'Datasets'], ['models', 'Models'], ['papers', 'Papers']].map(([k, label]) => `<th class="${['speakers_2021', 'data', 'models', 'papers'].includes(k) ? 'num' : ''}"><button class="th-sort" data-k="${k}">${label}</button></th>`).join('')}</tr></thead>
          <tbody></tbody></table></div>
        <p class="note">${esc(S.langProv.caveats)}</p>
        <p class="note">Sources: ${S.langProv.sources.map(esc).join('; ')}. Missing a language? <a href="https://github.com/${esc(CFG.repo)}/edit/main/data/languages.json">Propose it by pull request</a>.</p>
      </section>`;
    bindJump();
    let sortK = 'speakers_2021', dir = -1;
    const val = (l, k) => ({ data: l.stats.focused_data, models: l.stats.focused_models, papers: l.stats.papers, scripts: l.scripts.join(', '), vitality: VITALITY_ORDER.indexOf(l.vitality || 'safe'), speakers_2021: l.speakers_2021 || 0 })[k] ?? l[k] ?? '';
    const renderTable = () => {
      const f = document.getElementById('lFilter').value.toLowerCase();
      const rows = S.langs.filter((l) => !f || [l.name, l.native, l.code, l.family, l.branch, l.scripts.join(' '), l.region, (l.provinces || []).join(' '), l.vitality].join(' ').toLowerCase().includes(f))
        .sort((a, b) => { const x = val(a, sortK), y = val(b, sortK); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir; });
      document.getElementById('lCount').textContent = `${rows.length} of ${S.langs.length}`;
      document.querySelector('#langTable tbody').innerHTML = rows.map((l) => `<tr>
        <td><a href="#/language/${esc(l.code)}"><b>${esc(l.name)}</b></a><div class="native muted small">${esc(l.native)}</div></td>
        <td><code>${esc(l.code)}</code></td><td>${esc(l.family)}<div class="muted small">${esc(l.branch)}</div></td>
        <td class="small">${esc(l.scripts.join(', '))}</td>
        <td class="num">${l.speakers_2021 ? fmt(l.speakers_2021) : '<span class="muted">—</span>'}</td>
        <td class="small">${esc(l.region)}</td>
        <td class="small">${l.vitality ? `<span class="vit v-${esc((l.vitality || '').split(' ')[0])}">${esc(l.vitality)}</span>` : '<span class="muted">—</span>'}</td>
        <td class="num">${l.stats.focused_data ? `<a href="#/catalog?lang=${esc(l.code)}&type=dataset"><b>${fmt(l.stats.focused_data)}</b></a>` : '<span class="tag-warn">gap</span>'}</td>
        <td class="num">${fmt(l.stats.focused_models)}</td><td class="num">${fmt(l.stats.papers)}</td></tr>`).join('');
      document.querySelectorAll('.th-sort').forEach((b) => b.classList.toggle('on', b.dataset.k === sortK));
    };
    document.getElementById('lFilter').addEventListener('input', renderTable);
    document.querySelectorAll('.th-sort').forEach((b) => b.addEventListener('click', () => { dir = sortK === b.dataset.k ? -dir : ['name', 'code', 'family', 'region', 'scripts'].includes(b.dataset.k) ? 1 : -1; sortK = b.dataset.k; renderTable(); }));
    renderTable();
    let mapObj = drawMap('atlasMap', { colorBy, legendEl: 'atlasLegend' });
    $main.querySelector('#sec-map .controls-row').addEventListener('click', (e) => {
      const b = e.target.closest('[data-seg]');
      if (!b) return;
      colorBy = b.dataset.v;
      $main.querySelectorAll('#sec-map [data-seg]').forEach((x) => x.classList.toggle('on', x === b));
      mapObj?.map.remove();
      mapObj = drawMap('atlasMap', { colorBy, legendEl: 'atlasLegend' });
    });
  }

  function language([code]) {
    const l = S.byCode[code];
    if (!l) return notFound();
    const recs = S.catalog.records.filter((r) => r.languages.includes(code));
    const byDl = (a, b) => (b.downloads || 0) - (a.downloads || 0);
    const groups = [
      ['datasets', 'Datasets', recs.filter((r) => r.type === 'dataset' && r.scope === 'focused').sort(byDl)],
      ['models', 'Models', recs.filter((r) => r.type === 'model' && r.scope === 'focused').sort(byDl)],
      ['papers', 'Papers', recs.filter((r) => r.type === 'paper')],
      ['multi', 'In multilingual resources', recs.filter((r) => r.scope === 'multilingual' && r.type !== 'paper').sort(byDl)],
    ];
    const tasks = Object.entries(l.stats.tasks).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const audio = groups[0][2].filter((r) => r.media === 'audio').length;
    $main.innerHTML = `
      <section class="bleed lang-hero" style="--fc:var(${FAMILY_TINT[l.family] || '--muted'})">
        <div class="wrap lang-hero-in">
          <div>
            <div class="crumbs light"><a href="#/languages">Languages of Nepal</a> / ${esc(l.family)}</div>
            <div class="lang-native">${esc(l.native)}</div>
            <h1 class="display sm" style="margin-bottom:8px">${esc(l.name)}</h1>
            <p class="hero-lead" style="margin-bottom:0">${esc(l.branch)} · ISO 639-3 <code>${esc(l.code)}</code>${l.hf_codes.length > 1 ? ` (also ${l.hf_codes.filter((c) => c !== l.code).map(esc).join(', ')})` : ''}<br>${esc(l.region)}</p>
            ${statRow([[l.speakers_2021 ? si(l.speakers_2021) : '—', 'speakers (2021 census)'], [fmt(l.stats.focused_data), 'dedicated datasets'], [fmt(audio), 'speech datasets'], [fmt(l.stats.focused_models), 'dedicated models'], [fmt(l.stats.papers), 'papers']], false)}
          </div>
          <div id="langMap" class="map lang-map"></div>
        </div>
      </section>
      <div class="lang-body">
        <dl class="facts">
          <div class="fact"><dt>Scripts</dt><dd>${esc(l.scripts.join(', '))}</dd></div>
          <div class="fact"><dt>Provinces</dt><dd>${esc((l.provinces || []).length === 7 ? 'All seven provinces' : (l.provinces || []).join(', '))}</dd></div>
          <div class="fact"><dt>Vitality</dt><dd>${l.vitality ? esc(l.vitality) : 'Not assessed here'}</dd></div>
          <div class="fact"><dt>Licensed · well documented</dt><dd>${fmt(l.stats.licensed)} · ${fmt(l.stats.documented)}</dd></div>
        </dl>
        ${tasks.length ? `<div class="controls-row"><span class="ctl-l">Top tasks</span>${tasks.map(([t, n]) => `<a class="chip" href="#/catalog?lang=${esc(code)}&task=${encodeURIComponent(t)}">${esc(pretty(t))} · ${n}</a>`).join('')}</div>` : ''}
        ${l.stats.focused_data ? '' : `<div class="callout warn"><b>No dedicated dataset for ${esc(l.name)} yet.</b> ${groups[3][2].length ? `It appears only inside ${fmt(groups[3][2].length)} large multilingual resources.` : ''} <a href="#/submit?lang=${esc(code)}">Submit one</a></div>`}
        ${jumpNav(groups.filter((g) => g[2].length).map(([id, label, rows]) => [`lg-${id}`, `${label} (${fmt(rows.length)})`]))}
        ${groups.filter((g) => g[2].length).map(([id, label, rows]) => `<section class="chapter tight" id="lg-${id}"><div class="spread"><h2 class="ch-title sm">${label} <span class="muted">${fmt(rows.length)}</span></h2>${rows.length > 8 ? `<a class="more" href="#/catalog?lang=${esc(code)}${id === 'multi' ? '&scope=all' : `&type=${id === 'datasets' ? 'dataset' : id === 'models' ? 'model' : 'paper'}`}">See all</a>` : ''}</div>${rows.slice(0, 8).map(resultItem).join('')}</section>`).join('')}
      </div>`;
    bindJump();
    drawMap('langMap', { focus: code, compact: true });
  }

  // ---------- map ----------
  const COLORS = ['var(--c0)', 'var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)'];
  const bucket = (n) => (n === 0 ? 0 : n <= 5 ? 1 : n <= 20 ? 2 : n <= 100 ? 3 : 4);
  const cssVar = (v) => getComputedStyle(document.documentElement).getPropertyValue(v.slice(4, -1)).trim();
  function legendHtml() {
    return ['No focused data', '1–5', '6–20', '21–100', '100+'].map((t, i) => `<span><i style="background:${COLORS[i]}"></i>${t}</span>`).join('');
  }
  function drawMap(id, { compact = false, focus = null, metric = 'focused', colorBy = 'coverage', legendEl = null } = {}) {
    if (!window.L) {
      document.getElementById(id).innerHTML = '<p class="muted" style="padding:20px">Map library failed to load.</p>';
      return null;
    }
    const map = L.map(id, { scrollWheelZoom: !compact, zoomSnap: 0.25, attributionControl: true }).setView([28.3, 84.1], compact ? 6.25 : 7);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 12, attribution: '© OpenStreetMap contributors' }).addTo(map);
    const max = Math.max(...S.langs.map((l) => (metric === 'focused' ? l.stats.focused_data : l.stats.total)), 1);
    const layer = L.layerGroup().addTo(map);
    for (const l of S.langs) {
      const n = metric === 'focused' ? l.stats.focused_data : l.stats.total;
      const VIT = { national: '--c4', safe: '--c4', vulnerable: '--c2', endangered: '--c1', 'severely endangered': '--crimson', 'critically endangered': '--crimson' };
      const color = colorBy === 'family' ? cssVar(`var(${FAMILY_TINT[l.family] || '--muted'})`) : colorBy === 'vitality' ? cssVar(`var(${VIT[l.vitality] || '--muted'})`) : cssVar(COLORS[bucket(n)]);
      const radius = 5 + 15 * Math.sqrt(n / max);
      const m = L.circleMarker([l.lat, l.lng], {
        radius: focus && focus !== l.code ? radius * 0.6 : radius,
        color: n === 0 && colorBy === 'coverage' ? color : '#fff', weight: n === 0 && colorBy === 'coverage' ? 2.5 : 1.5, fillColor: color,
        fillOpacity: n === 0 && colorBy === 'coverage' ? 0.15 : focus && focus !== l.code ? 0.35 : 0.8,
      }).addTo(layer);
      m.bindTooltip(`${l.name}: ${n}`, { direction: 'top' });
      m.bindPopup(`<b>${esc(l.name)}</b> <span style="font-family:'Noto Sans Devanagari'">${esc(l.native)}</span><br><span style="color:#777">${esc(l.family)} · ${esc(l.branch)}</span><br>${esc(l.region)}<br>
        Scripts: ${esc(l.scripts.join(', '))}${l.vitality ? '<br>Vitality: ' + esc(l.vitality) : ''}<br>
        <b>${fmt(l.stats.focused_data)}</b> focused datasets · ${fmt(l.stats.focused_models)} models · ${fmt(l.stats.papers)} papers<br>
        ${l.speakers_2021 ? fmt(l.speakers_2021) + ' speakers (2021)<br>' : ''}<a href="#/language/${esc(l.code)}">Open language page</a>`);
      if (focus === l.code) { if (!compact) m.openPopup(); map.setView([l.lat, l.lng], 7.5); }
    }
    if (legendEl) {
      const VITL = [['national / safe', '--c4'], ['vulnerable', '--c2'], ['endangered', '--c1'], ['severely / critically endangered', '--crimson']];
      document.getElementById(legendEl).innerHTML = colorBy === 'family'
        ? FAMILY_ORDER.map((f) => `<span><i style="background:var(${FAMILY_TINT[f]})"></i>${esc(f)}</span>`).join('') + '<span>· size = focused datasets</span>'
        : colorBy === 'vitality' ? VITL.map(([t, v]) => `<span><i style="background:var(${v})"></i>${t}</span>`).join('') + '<span>· grey = not assessed</span>'
        : legendHtml() + '<span>· focused datasets per language</span>';
    }
    return { map, layer };
  }
  // ---------- shape of the data (auto-generated volume chart) ----------
  const FAMILY_ORDER = ['Indo-European', 'Sino-Tibetan', 'Austroasiatic', 'Dravidian', 'Isolate', 'Sign language'];
  const FAMILY_TINT = { 'Indo-European': '--c2', 'Sino-Tibetan': '--c1', Austroasiatic: '--c3', Dravidian: '--c4', Isolate: '--crimson', 'Sign language': '--muted' };
  const si = (v) => (v >= 1e9 ? +(v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? +(v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? +(v / 1e3).toFixed(1) + 'K' : String(+v.toFixed(1)));
  const hashJitter = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return ((h >>> 0) % 1000) / 1000 - 0.5; };

  function shapeData({ textMetric = 'rows', speechMetric = 'rows', multi = true } = {}) {
    const pts = [];
    for (const r of S.catalog.records) {
      if (r.type === 'paper' || (!multi && r.scope === 'multilingual')) continue;
      const audio = r.media === 'audio';
      for (const l of r.languages) {
        let v = null;
        if (audio && speechMetric === 'hours') v = r.scope === 'focused' ? r.hours : null; // stated hours are not per-language in multilingual sets
        else v = r.vol?.[l]?.[audio ? 'rows' : textMetric] ?? null;
        if (v && v > 0) pts.push({ r, l, v, series: audio ? 'speech' : 'text' });
      }
    }
    return pts;
  }

  function shapeChart(el, opts = {}) {
    const { compact = false } = opts;
    const pts = shapeData(opts);
    const langs = [...S.langs].sort((a, b) => FAMILY_ORDER.indexOf(a.family) - FAMILY_ORDER.indexOf(b.family) || b.stats.focused_data - a.stats.focused_data || b.stats.total - a.stats.total);
    const hasPts = new Set(pts.map((p) => p.l));
    // Fit to container (no horizontal scroll): languages with data get full columns, gaps get slim ones.
    const W = Math.max(320, el.clientWidth || 800);
    const narrow = W < 640;
    const m = { l: narrow ? 40 : 58, r: narrow ? 40 : 58, t: 30, b: narrow ? 70 : 84 };
    const H = compact ? (narrow ? 300 : 360) : narrow ? 380 : 500;
    const ih = H - m.t - m.b, iw = W - m.l - m.r;
    const wts = langs.map((l) => (hasPts.has(l.code) ? 1 : 0.42));
    const unit = iw / wts.reduce((a, b) => a + b, 0);
    const xs = [m.l];
    wts.forEach((w) => xs.push(xs.at(-1) + w * unit));
    const xi = Object.fromEntries(langs.map((l, i) => [l.code, i]));
    const cx = (i) => (xs[i] + xs[i + 1]) / 2;
    const scale = (series) => {
      const vs = pts.filter((p) => p.series === series).map((p) => p.v);
      if (!vs.length) return null;
      const lo = Math.floor(Math.log10(Math.min(...vs))), hi = Math.max(Math.ceil(Math.log10(Math.max(...vs))), lo + 1);
      return { lo, hi, y: (v) => m.t + ih * (1 - (Math.log10(v) - lo) / (hi - lo)) };
    };
    const sc = { text: scale('text'), speech: scale('speech') };
    const col = { text: cssVar('var(--c3)'), speech: cssVar('var(--crimson)') };
    const fs = narrow ? 9 : 11;
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="none" role="img" aria-label="Volume of datasets per language, text and speech on log scales" style="display:block">`;
    // family bands
    let i0 = 0;
    for (let i = 1; i <= langs.length; i++) {
      if (i === langs.length || langs[i].family !== langs[i0].family) {
        const fam = langs[i0].family, x = xs[i0], w = xs[i] - xs[i0];
        const short = { 'Indo-European': 'Indo-Aryan', 'Sino-Tibetan': 'Sino-Tibetan', Austroasiatic: 'Munda', Dravidian: 'Drav.', Isolate: 'Isol.', 'Sign language': 'Sign' }[fam] || fam;
        svg += `<rect x="${x}" y="${m.t - 20}" width="${w}" height="${ih + 20}" fill="var(${FAMILY_TINT[fam] || '--muted'})" opacity="0.1"><title>${esc(fam)}</title></rect>`;
        svg += `<text x="${x + w / 2}" y="${m.t - 7}" text-anchor="middle" font-size="${fs}" font-weight="600" fill="var(--muted)">${esc(w > fam.length * 7 ? fam : w > short.length * 6 ? short : '')}<title>${esc(fam)}</title></text>`;
        i0 = i;
      }
    }
    // axes + gridlines
    for (const [series, side] of [['text', 'l'], ['speech', 'r']]) {
      const s = sc[series];
      if (!s) continue;
      const x = side === 'l' ? m.l : W - m.r;
      svg += `<line x1="${x}" x2="${x}" y1="${m.t}" y2="${m.t + ih}" stroke="${col[series]}" opacity=".6"/>`;
      const step = s.hi - s.lo > 6 ? 2 : 1;
      for (let k = s.lo; k <= s.hi; k += step) {
        const y = s.y(10 ** k);
        if (side === 'l') svg += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" stroke="var(--border)" stroke-dasharray="2 4"/>`;
        svg += `<text x="${side === 'l' ? x - 5 : x + 5}" y="${y + 4}" font-size="${fs}" text-anchor="${side === 'l' ? 'end' : 'start'}" fill="${col[series]}">${si(10 ** k)}</text>`;
      }
      const label = series === 'text' ? `text · ${opts.textMetric === 'bytes' ? 'bytes' : 'rows'}` : `speech · ${opts.speechMetric === 'hours' ? 'hours' : 'audio clips'}`;
      svg += `<text transform="translate(${side === 'l' ? 11 : W - 9},${m.t + ih / 2}) rotate(${side === 'l' ? -90 : 90})" text-anchor="middle" font-size="${fs + 1}" font-weight="600" fill="${col[series]}">${label}</text>`;
    }
    // language labels (gaps muted, marked with a small red tick)
    langs.forEach((l, i) => {
      const x = cx(i), has = hasPts.has(l.code);
      const name = l.code === 'nsp' ? 'Sign Lang.' : l.name.replace(/ \(.*\)/, '');
      const shortName = name.length > 11 ? name.slice(0, 10) + '…' : name;
      svg += `<a href="#/language/${esc(l.code)}"><text transform="translate(${x + 3},${m.t + ih + 8}) rotate(-60)" text-anchor="end" font-size="${has ? fs : fs - 1}" font-weight="${has ? 500 : 400}" fill="${has ? 'var(--text)' : 'var(--muted)'}">${esc(shortName)}<title>${esc(l.name)}${has ? '' : ' — no sized data yet'}</title></text></a>`;
      if (!has) svg += `<line x1="${x}" x2="${x}" y1="${m.t + ih - 5}" y2="${m.t + ih}" stroke="var(--crimson)" opacity=".6"/>`;
    });
    // frontier lines: largest resource per language
    for (const series of ['text', 'speech']) {
      const s = sc[series];
      if (!s) continue;
      const best = {};
      for (const p of pts) if (p.series === series && (!best[p.l] || p.v > best[p.l].v)) best[p.l] = p;
      const path = langs.map((l, i) => (best[l.code] ? `${cx(i).toFixed(1)},${s.y(best[l.code].v).toFixed(1)}` : null)).filter(Boolean);
      if (path.length > 1) svg += `<polyline points="${path.join(' ')}" fill="none" stroke="${col[series]}" stroke-width="1.6" stroke-dasharray="5 4" opacity=".7"/>`;
    }
    // points (multilingual slices underneath, focused on top)
    const order = pts.map((p, i) => [p, i]).sort((a, b) => (a[0].r.scope === 'focused') - (b[0].r.scope === 'focused'));
    for (const [p, i] of order) {
      const k = xi[p.l];
      const w = xs[k + 1] - xs[k];
      const x = cx(k) + (p.series === 'speech' ? 0.16 : -0.16) * w + hashJitter(p.r.id) * 0.3 * w;
      const focused = p.r.scope === 'focused';
      const rad = Math.max(2.5, Math.min(focused ? 6 : 4, w * (focused ? 0.2 : 0.13)));
      svg += `<circle data-i="${i}" cx="${x.toFixed(1)}" cy="${sc[p.series].y(p.v).toFixed(1)}" r="${rad.toFixed(1)}" fill="${col[p.series]}" fill-opacity="${focused ? 0.9 : 0.25}" stroke="var(--surface)" stroke-width="1" style="cursor:pointer"/>`;
    }
    svg += '</svg>';
    el.innerHTML = `${svg}<div class="graph-tip" hidden></div>`;
    el.style.position = 'relative';
    const tip = el.querySelector('.graph-tip');
    el.onmousemove = (e) => {
      const c = e.target.closest('circle[data-i]');
      if (!c) { tip.hidden = true; return; }
      const p = pts[+c.dataset.i];
      const u = p.series === 'speech' ? (opts.speechMetric === 'hours' ? 'hours of audio' : 'audio clips') : opts.textMetric === 'bytes' ? 'bytes' : 'rows';
      tip.innerHTML = `<b>${esc(p.r.title)}</b><br>${esc(langName(p.l))} · ${si(p.v)} ${u}<br><span class="muted">${p.r.scope === 'multilingual' ? 'language-specific slice of a multilingual corpus' : 'Nepal-focused'}${p.r.license ? ' · ' + esc(p.r.license) : ''}</span>`;
      const box = el.getBoundingClientRect();
      tip.style.left = Math.max(4, Math.min(e.clientX - box.left + 12, box.width - 260)) + 'px';
      tip.style.top = e.clientY - box.top + 12 + 'px';
      tip.hidden = false;
    };
    el.onmouseleave = () => (tip.hidden = true);
    el.onclick = (e) => { const c = e.target.closest('circle[data-i]'); if (c) location.hash = `#/record/${pts[+c.dataset.i].r.f}`; };
    if (!el._ro && window.ResizeObserver) {
      let lastW = W;
      el._ro = new ResizeObserver(() => { if (Math.abs(el.clientWidth - lastW) > 30 && document.body.contains(el)) { lastW = el.clientWidth; shapeChart(el, opts); } });
      el._ro.observe(el);
    }
    return pts;
  }

  // ---------- data map ----------
  const KIND_COLORS = { language: '--crimson', dataset: '--blue', model: '--ok', paper: '--c1', task: '--c3', creator: '--muted' };
  const loadScript = (src) => new Promise((res, rej) => {
    if ([...document.scripts].some((s) => s.src === src)) return res();
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s);
  });
  // ---------- shared page chrome ----------
  const pageHead = ({ eyebrow, title, lead = '', aside = '', extra = '' }) => `
    <section class="page-head"><div class="ph-main"><div class="eyebrow">${eyebrow}</div><h1 class="ph-title">${title}</h1>${lead ? `<p class="ph-lead">${lead}</p>` : ''}${extra}</div>${aside ? `<div class="ph-aside">${aside}</div>` : ''}</section>`;
  const chapter = (n, eyebrow, title, body) => `<header class="ch-head"><div><div class="eyebrow">${eyebrow}</div><h2 class="ch-title">${title}</h2>${body ? `<p class="ch-lead">${body}</p>` : ''}</div></header>`;
  const jumpNav = (items) => `<nav class="jump" aria-label="On this page">${items.map(([id, label], i) => `<button data-jump="${id}"><span>${String(i + 1).padStart(2, '0')}</span>${label}</button>`).join('')}</nav>`;
  const bindJump = () => $main.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => document.getElementById(b.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
  const seg = (name, cur, items) => `<div class="seg" role="group">${items.map(([v, l]) => `<button data-seg="${name}" data-v="${v}" class="${cur === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const statRow = (items, light = true) => `<div class="stat-row ${light ? '' : 'dark'}">${items.map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</div>`;


  // ---------- figure export: SVG (vector), PDF (vector), PNG (600 dpi), with or without title ----------
  // Every figure becomes one standalone SVG first, so the three formats always match.
  // Exported figures are CC BY 4.0: reuse is free, attribution is required. (Catalog metadata stays CC0.)
  const FIG_LICENSE = { name: 'CC BY 4.0', full: 'Creative Commons Attribution 4.0 International', url: 'https://creativecommons.org/licenses/by/4.0/' };
  const SITE_URL = 'https://cairnepal.github.io/langnepal/';
  const builtAt = () => S.catalog.build.built_at;
  const CREDIT = () => `© CAIR-Nepal · LangNepal, data as of ${date(builtAt())} · ${FIG_LICENSE.name}: cite when reusing · ${SITE_URL.replace(/^https:\/\//, '').replace(/\/$/, '')}`;
  const figCitation = (title) => `CAIR-Nepal. (${String(builtAt()).slice(0, 4)}). ${title} [Figure]. LangNepal, data as of ${date(builtAt())}. ${SITE_URL}. Licensed under ${FIG_LICENSE.name} (${FIG_LICENSE.url}).`;
  // Embedded in every SVG, so license and citation travel with the file even without the visible credit line.
  const figMetadata = (title) => `<title>${esc(title)}</title><desc>${esc(figCitation(title))}</desc>
<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:cc="http://creativecommons.org/ns#"><cc:Work rdf:about=""><dc:title>${esc(title)}</dc:title><dc:creator>CAIR-Nepal</dc:creator><dc:publisher>LangNepal</dc:publisher><dc:date>${esc(String(builtAt()).slice(0, 10))}</dc:date><dc:source>${SITE_URL}</dc:source><dc:rights>${esc(FIG_LICENSE.full)}. Cite as: ${esc(figCitation(title))}</dc:rights><cc:license rdf:resource="${FIG_LICENSE.url}"/><cc:attributionName>CAIR-Nepal (LangNepal)</cc:attributionName><cc:attributionURL rdf:resource="${SITE_URL}"/></cc:Work></rdf:RDF></metadata>`;
  const FIG_BG = '#ffffff';
  const PNG_WIDTH = 4800; // px: 8 in at 600 dpi, wider than a two-column journal page
  const PNG_DPI = 600;
  const PNG_MAX_AREA = 80e6; // stay inside browser canvas limits
  const FIGS = {}; // id -> { title, name, src(withTitle) -> { body, W, H, selfTitled? } }
  const registerFigure = (id, fig) => { FIGS[id] = fig; };

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const resolveVars = (s) => s.replace(/var\((--[\w-]+)\)/g, (_, v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || '#888');
  // An on-page <svg> -> figure body (inner markup) at its viewBox size.
  function fromSvg(svg) {
    const vb = svg.viewBox.baseVal;
    const src = resolveVars(new XMLSerializer().serializeToString(svg)).replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    return { body: src, W: vb.width, H: vb.height };
  }
  // Standalone SVG: white background; optional title above and credit line below.
  function composeFigure({ body, W, H, selfTitled }, title, withTitle) {
    const show = withTitle && !selfTitled;
    // Credit line: one line, or two (split before the license) when the figure is narrower than ~5.4 px per character at 11 px.
    const credit = CREDIT(), cut = credit.indexOf(` · ${FIG_LICENSE.name}`);
    const creditLines = credit.length * 5.4 > W - 32 && cut > 0 ? [credit.slice(0, cut), credit.slice(cut + 3)] : [credit];
    const top = show ? 40 : 0, bottom = show ? 16 + 14 * creditLines.length : 0, Ht = H + top + bottom;
    const fg = cssVar('var(--text)'), mu = cssVar('var(--muted)');
    const text = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${Ht}" viewBox="0 0 ${W} ${Ht}" font-family="Inter, Helvetica, Arial, sans-serif">
${figMetadata(title)}
<rect width="${W}" height="${Ht}" fill="${selfTitled ? 'none' : FIG_BG}"/>
${show ? `<text x="16" y="26" font-size="16" font-weight="600" fill="${fg}">${esc(title)}</text>` : ''}
<defs><clipPath id="figClip"><rect width="${W}" height="${H}"/></clipPath></defs>
<g transform="translate(0 ${top})" clip-path="url(#figClip)">${body}</g>
${show ? creditLines.map((t, i) => `<text x="16" y="${Ht - 11 - 14 * (creditLines.length - 1 - i)}" font-size="11" fill="${mu}">${esc(t)}</text>`).join('') : ''}
</svg>`;
    return { text, W, H: Ht };
  }

  // PNG: rasterise the SVG at high resolution and record the DPI in a pHYs chunk.
  const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  // One PNG chunk: length, type, data, CRC over type + data.
  function pngChunk(type, data) {
    const chunk = new Uint8Array(12 + data.length), dv = new DataView(chunk.buffer);
    dv.setUint32(0, data.length);
    chunk.set([...type].map((ch) => ch.charCodeAt(0)), 4);
    chunk.set(data, 8);
    dv.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
    return chunk;
  }
  // iTXt (UTF-8): keyword \0, compression flag 0, method 0, language \0, translated keyword \0, text.
  const iTXt = (key, text) => pngChunk('iTXt', new Uint8Array([...new TextEncoder().encode(key), 0, 0, 0, 0, 0, ...new TextEncoder().encode(text)]));
  // Add DPI (pHYs, if missing) and title / author / license / citation text chunks, after signature + IHDR.
  async function withPngMeta(blob, dpi, title) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const extra = [];
    if (!new TextDecoder().decode(buf.subarray(0, 4096)).includes('pHYs')) {
      const ppm = Math.round(dpi / 0.0254), d = new Uint8Array(9), dv = new DataView(d.buffer);
      dv.setUint32(0, ppm); dv.setUint32(4, ppm); d[8] = 1;
      extra.push(pngChunk('pHYs', d));
    }
    extra.push(iTXt('Title', title), iTXt('Author', 'CAIR-Nepal'), iTXt('Source', SITE_URL),
      iTXt('Copyright', `© CAIR-Nepal. ${FIG_LICENSE.full} (${FIG_LICENSE.name}), ${FIG_LICENSE.url}`),
      iTXt('Disclaimer', 'Attribution required: cite this figure when reusing it.'),
      iTXt('Description', figCitation(title)));
    return new Blob([buf.subarray(0, 33), ...extra, buf.subarray(33)], { type: 'image/png' });
  }
  function svgToPng({ text, W, H }, title) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        let scale = Math.max(2, PNG_WIDTH / W);
        scale = Math.min(scale, Math.sqrt(PNG_MAX_AREA / (W * H)));
        const c = document.createElement('canvas');
        c.width = Math.round(W * scale); c.height = Math.round(H * scale);
        const ctx = c.getContext('2d');
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, W, H);
        c.toBlob((b) => (b ? withPngMeta(b, PNG_DPI, title).then(resolve) : reject(new Error('PNG encoding failed'))), 'image/png');
      };
      img.onerror = () => reject(new Error('SVG could not be rasterised'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
    });
  }

  // PDF: vector, via jsPDF + svg2pdf with Inter embedded (loaded on first use, pinned with SRI).
  const PDF_LIBS = [
    ['https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js', 'sha384-en/ztfPSRkGfME4KIm05joYXynqzUgbsG5nMrj/xEFAHXkeZfO3yMK8QQ+mP7p1/'],
    ['https://cdn.jsdelivr.net/npm/svg2pdf.js@2.2.4/dist/svg2pdf.umd.min.js', 'sha384-HoxAKaOOcVifYbcey45SDVl9ja1q3b04qwykef9f6tzQAkkmNNGH3lclNdTquUX9'],
  ];
  const PDF_FONTS = [ // [file, svg2pdf style key, SRI]
    ['Inter-Regular.ttf', 'normal', 'sha384-P2Gq+rpyyB2bU3/pqo9x6dOr5W5hnyEBpWmCTKaITSJ6ZDYf2i230VrSRzQvf4Pg'],
    ['Inter-Medium.ttf', '500normal', 'sha384-B5uYJVNcEfzjWYkXfwozT5RdmiUfTZH/vxwrQKXyOQa9y11daKqoAxvfO0lYTxYj'],
    ['Inter-SemiBold.ttf', '600normal', 'sha384-n/G26if4w0bvDDOx9dwjUswUQB8OXZxi4NA6wNP6oF1h2kj3kpY4R+JxUQ+jEt0r'],
    ['Inter-Bold.ttf', 'bold', 'sha384-CUZvmP26v8gKHWnd3BhEqt/lENwT+bcn3s91voyRrzfBrrOjccz9EecW8+Z/GfoK'],
  ];
  const FONT_BASE = 'https://cdn.jsdelivr.net/npm/inter-font@3.19.0/ttf/';
  const loadPinnedScript = (src, integrity) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    Object.assign(s, { src, integrity, crossOrigin: 'anonymous', onload: resolve, onerror: () => reject(new Error(`Could not load ${src}`)) });
    document.head.appendChild(s);
  });
  const toBase64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  let pdfReady = null;
  function loadPdf() {
    pdfReady ||= (async () => {
      for (const [src, sri] of PDF_LIBS) await loadPinnedScript(src, sri);
      return Promise.all(PDF_FONTS.map(async ([file, style, sri]) => {
        const res = await fetch(FONT_BASE + file, { integrity: sri, mode: 'cors' });
        if (!res.ok) throw new Error(`Font ${file}: HTTP ${res.status}`);
        return [file, style, toBase64(await res.arrayBuffer())];
      }));
    })().catch((e) => { pdfReady = null; throw e; });
    return pdfReady;
  }
  async function svgToPdf({ text, W, H }, title) {
    const fonts = await loadPdf();
    const pt = 0.75; // CSS px -> PostScript points
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: [W * pt, H * pt], orientation: W >= H ? 'landscape' : 'portrait', compress: true });
    for (const [file, style, b64] of fonts) { doc.addFileToVFS(file, b64); doc.addFont(file, 'Inter', style, 'Identity-H'); }
    const el = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    await doc.svg(el, { x: 0, y: 0, width: W * pt, height: H * pt });
    doc.setProperties({ title, author: 'CAIR-Nepal', subject: figCitation(title), keywords: `${FIG_LICENSE.name}, ${FIG_LICENSE.url}, attribution required, LangNepal`, creator: 'LangNepal (CAIR-Nepal)' });
    return doc.output('blob');
  }

  async function exportFigure(id, format, withTitle, btn) {
    const fig = FIGS[id];
    if (!fig) return;
    const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    try {
      await document.fonts.ready;
      const out = composeFigure(fig.src(withTitle), fig.title, withTitle);
      const name = `${fig.name}-${date(S.catalog.build.built_at)}${withTitle ? '' : '-notitle'}`;
      if (format === 'svg') download(new Blob([out.text], { type: 'image/svg+xml' }), name + '.svg');
      if (format === 'png') download(await svgToPng(out, fig.title), name + '.png');
      if (format === 'pdf') download(await svgToPdf(out, fig.title), name + '.pdf');
    } catch (e) {
      console.error(e);
      alert(`Export failed: ${e.message}`);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  }
  // One handler for every figure's export bar: data-export="<figure id>:<format>".
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-export]');
    const [id, format] = (b?.dataset.export || '').split(':');
    if (!format) return;
    const withTitle = b.closest('.exports')?.querySelector('[data-fig-title]')?.checked ?? true;
    exportFigure(id, format, withTitle, b);
  });
  // "Cite" copies the figure's citation (CC BY 4.0 requires attribution).
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cite]');
    const fig = b && FIGS[b.dataset.cite];
    if (!fig) return;
    const text = figCitation(fig.title);
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Cite'; }, 1600); }
    catch { prompt('Cite this figure:', text); }
  });
  const exportBar = (id, extras = []) => `<div class="exports"><span>Export</span><label class="exp-title" title="Untick for a clean figure without title or credit line, for papers. The license and citation stay embedded in the file; cite the figure in your caption."><input type="checkbox" data-fig-title checked /> Title</label>${['svg', 'png', 'pdf'].map((f) => `<button data-export="${id}:${f}" title="${{ svg: 'Vector SVG', png: `PNG, ${PNG_DPI} dpi`, pdf: 'Vector PDF, fonts embedded' }[f]}">${f.toUpperCase()}</button>`).join('')}${extras.map(([k, l]) => `<button data-export="${k}">${l}</button>`).join('')}<button data-cite="${id}" title="Copy a citation for this figure">Cite</button><a class="exp-lic" href="${FIG_LICENSE.url}" target="_blank" rel="license noopener" title="Figures are licensed ${FIG_LICENSE.full}: free to reuse with attribution. Please cite LangNepal / CAIR-Nepal.">${FIG_LICENSE.name}</a></div>`;

  // Coverage-matrix table -> SVG figure body (same geometry as the page).
  function matrixFigure(table) {
    const rows = [...table.querySelectorAll('tr')].map((tr) => [...tr.children].map((td) => ({ text: td.textContent.trim(), bg: getComputedStyle(td).backgroundColor, color: getComputedStyle(td).color })));
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = '11px Inter, sans-serif';
    const first = 150, cw = 34, rh = 24, headH = Math.ceil(Math.max(60, ...rows[0].slice(1).map((c) => meas.measureText(c.text).width)) + 16);
    const cols = Math.max(...rows.map((r) => r.length));
    const W = first + (cols - 1) * cw + 20, H = headH + (rows.length - 1) * rh + 12;
    const border = cssVar('var(--border)'), ink = cssVar('var(--text)'), mu = cssVar('var(--muted)');
    let body = '';
    rows.forEach((r, i) => r.forEach((cell, j) => {
      const x = j === 0 ? 10 : first + (j - 1) * cw, w = j === 0 ? first - 10 : cw;
      if (i === 0) {
        if (j > 0) body += `<text transform="translate(${x + cw / 2 + 4} ${headH - 6}) rotate(-90)" font-size="11" fill="${mu}">${esc(cell.text)}</text>`;
        return;
      }
      const y = headH + (i - 1) * rh;
      const fill = j > 0 && cell.bg && cell.bg !== 'rgba(0, 0, 0, 0)' ? cell.bg : 'none';
      body += `<rect x="${x}" y="${y}" width="${w}" height="${rh}" fill="${fill}" stroke="${border}"/>`;
      const t = cell.text === '·' ? '' : cell.text;
      if (t) body += `<text x="${j === 0 ? x + 6 : x + w / 2}" y="${y + 16}" font-size="11.5" font-weight="${j === 0 ? 500 : 400}" text-anchor="${j === 0 ? 'start' : 'middle'}" fill="${j === 0 ? ink : cell.color}">${esc(t)}</text>`;
    }));
    return { body, W, H };
  }
  function exportTableCsv(table, name) {
    const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const csv = [...table.querySelectorAll('tr')].map((tr) => [...tr.children].map((td) => q(td.textContent.trim().replace(/^·$/, '0'))).join(',')).join('\n');
    download(new Blob([csv + '\n'], { type: 'text/csv' }), name + '.csv');
  }

  // Home-page coverage panel -> SVG figure (it carries its own heading, so the title toggle hides that block).
  function coverageFigure(languages, build, withTitle) {
    const W = 1200, columns = 4, gap = 8, width = (1088 - gap * 3) / 4;
    const rows = Math.ceil(languages.length / columns), height = Math.min(96, 1000 / rows);
    const top = withTitle ? 292 : 56;
    const end = top + rows * (height + gap) + 28;
    const H = withTitle ? end + 190 : end + 40;
    let s = `<rect width="${W}" height="${H}" fill="#20384c"/>`;
    if (withTitle) {
      s += `<text x="56" y="72" font-size="22" font-weight="500" fill="#bfced9" letter-spacing="1">LANGUAGE COVERAGE</text><text x="1144" y="72" font-size="22" font-weight="500" fill="#bfced9" text-anchor="end">${languages.length} in the registry</text>`;
      s += `<text x="56" y="165" font-size="64" font-family="Georgia, Times, serif" fill="#fff8e8">Whose language</text><text x="56" y="234" font-size="64" font-family="Georgia, Times, serif" fill="#fff8e8">becomes data?</text>`;
    }
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = '20px Inter, sans-serif';
    languages.forEach((l, i) => {
      const x = 56 + (i % columns) * (width + gap), y = top + Math.floor(i / columns) * (height + gap), has = l.stats.focused_data > 0;
      s += `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${has ? '#e5bd7c' : '#2e4659'}" stroke="${has ? '#e5bd7c' : '#466070'}"/>`;
      const lines = []; let line = '';
      for (const word of l.name.split(' ')) { if (meas.measureText(line + ' ' + word).width > width - 24 && line) { lines.push(line); line = word; } else line += (line ? ' ' : '') + word; }
      lines.push(line);
      const ink = has ? '#182e3e' : '#ced8de';
      lines.slice(0, 2).forEach((t, j) => { s += `<text x="${x + 12}" y="${y + 26 + j * 23}" font-size="20" fill="${ink}">${esc(t)}</text>`; });
      s += `<text x="${x + 12}" y="${y + height - 14}" font-size="23" font-weight="500" fill="${ink}">${has ? l.stats.focused_data.toLocaleString('en') : '—'}</text>`;
    });
    s += `<rect x="56" y="${end}" width="14" height="14" fill="#e5bd7c"/><text x="84" y="${end + 13}" font-size="22" fill="#d9e2e7">Dedicated datasets cataloged</text><text x="660" y="${end + 13}" font-size="22" fill="#d9e2e7">— No dedicated dataset</text>`;
    if (withTitle) {
      const covered = languages.filter((l) => l.stats.focused_data > 0).length;
      s += `<text x="56" y="${end + 76}" font-size="25" fill="#fff8e8">${covered} languages have dedicated datasets. ${languages.length - covered} have none recorded here.</text>`;
      s += `<text x="56" y="${end + 126}" font-size="20" fill="#bfced9">Catalog snapshot · ${esc(String(build.built_at).slice(0, 10))} · LangNepal / CAIR-Nepal · ${FIG_LICENSE.name}, cite when reusing</text><text x="56" y="${end + 161}" font-size="20" fill="#bfced9">Missing records are not proof that no research exists.</text>`;
    }
    return { body: s, W, H, selfTitled: true };
  }

  // ---------- data map: one scrolling story ----------
  async function mapPage(_, q) {
    const sopts = { textMetric: 'rows', speechMetric: 'rows', multi: true };
    const audio = S.catalog.records.filter((r) => r.media === 'audio' && r.type === 'dataset');
    const withHours = audio.filter((r) => r.scope === 'focused' && r.hours);
    $main.innerHTML = `
      ${pageHead({ eyebrow: 'Data map', title: 'The landscape of Nepal’s language data', lead: 'Three views of the same catalog, regenerated automatically on every build: how big the data is, how it connects, and which language–task combinations are still empty.' })}
      ${jumpNav([['sec-shape', 'Shape of the data'], ['sec-graph', 'How it connects'], ['sec-matrix', 'Coverage matrix'], ['sec-geo', 'Geography']])}

      <section class="chapter" id="sec-shape">
        ${chapter('01', 'Volume', 'The shape of the data', 'Each dot is a dataset, placed by language (grouped by family) and by size on a log scale. Text, in rows, is on the left axis; speech, in audio clips or stated hours, is on the right. Dashed lines trace the largest resource for each language.')}
        <div class="spread"><div class="controls-row" id="shapeCtl"></div>${exportBar('shape')}</div>
        <div id="shape" class="shape-box"></div>
        <p class="note"><b>Rows</b> are the records in a text dataset: sentences, documents or translation pairs, as counted in the dataset card. <b>Audio clips</b> are individual recordings. On a log scale each gridline is 10× the one below. Faded dots are the per-language slice of a large multilingual corpus.</p>
        <div class="mini-cards">
          <div><b id="shapeN"></b><span>datasets with size metadata are plotted</span></div>
          <div><b>${fmt(audio.length)}</b><span>speech datasets, ${fmt(audio.filter((r) => r.scope === 'focused').length)} Nepal-focused</span></div>
          <div><b>${fmt(withHours.length)}</b><span>Nepal-focused speech datasets state their duration in hours</span></div>
        </div>
      </section>

      <section class="chapter" id="sec-graph">
        ${chapter('02', 'Connections', 'How it all connects', 'Nepali sits at the centre as the hub. The other languages ring it, grouped by family. Datasets, models and papers settle between the languages and tasks they serve. Hover over a node to trace its links; click to open it.')}
        <div class="controls-row graph-controls">
          <select id="gLang" aria-label="Focus language" class="slim"><option value="">All languages</option>${S.langs.map((l) => `<option value="${esc(l.code)}">${esc(l.name)}</option>`).join('')}</select>
          <label class="check"><input type="checkbox" id="gMulti" /> Multilingual corpora</label>
          <label class="check"><input type="checkbox" id="gTasks" checked /> Tasks</label>
          <label class="check"><input type="checkbox" id="gPapers" checked /> Papers</label>
          <label class="check"><input type="checkbox" id="gOrgs" /> Creators</label>
          <label class="check"><input type="checkbox" id="gAnnot" checked /> Clusters &amp; hubs</label>
          <input id="gFind" placeholder="Highlight a name…" aria-label="Highlight nodes" class="slim" />
          <span style="margin-left:auto">${exportBar('graph')}</span>
        </div>
        <div class="graph-wrap"><canvas id="graph" aria-label="Knowledge graph of Nepal language resources"></canvas><div id="gTip" class="graph-tip" hidden></div><div id="gInfo" class="graph-info muted small"></div><p class="muted" id="gLoading" style="position:absolute;top:12px;left:16px">Loading graph…</p></div>
        <div id="gInsights" class="graph-insights" aria-live="polite"></div>
        <div class="map-legend">${Object.entries(KIND_COLORS).map(([k, v]) => `<span><i style="background:var(${v})"></i>${k}</span>`).join('')}<span>· edges: <b style="color:var(--c1)">described in paper</b> · <b style="color:var(--crimson)">derived from</b> · <b style="color:var(--ok)">trained on</b></span></div>
      </section>

      <section class="chapter" id="sec-matrix">
        ${chapter('03', 'Coverage', 'Which language × task combinations exist?', 'Nepal-focused resources per language and task. Empty cells are gaps. Languages are ordered by speakers; click a number to see those records.')}
        <div class="controls-row" style="justify-content:flex-end">${exportBar('matrix', [['matrix-csv', 'CSV']])}</div>
        ${matrixHtml()}
      </section>

      <section class="chapter" id="sec-geo">
        ${chapter('04', 'Geography', 'Where the languages are spoken', 'See the languages on a map of Nepal, coloured by data coverage, language family or vitality, with tables by province and family.')}
        <a class="geo-card" href="#/languages"><div id="geoMini" class="map" style="height:260px;pointer-events:none"></div><div><b>Languages of Nepal</b><span>Map, families, provinces and a sortable table of all ${S.langs.length} languages →</span></div></a>
      </section>`;
    bindJump();
    const drawShape = () => {
      document.getElementById('shapeCtl').innerHTML = `<span class="ctl-l">Text</span>${seg('textMetric', sopts.textMetric, [['rows', 'Rows'], ['bytes', 'Bytes']])}<span class="ctl-l">Speech</span>${seg('speechMetric', sopts.speechMetric, [['rows', 'Audio clips'], ['hours', 'Stated hours']])}<span class="ctl-l">Multilingual slices</span>${seg('multi', String(sopts.multi), [['true', 'Show'], ['false', 'Hide']])}`;
      const pts = shapeChart(document.getElementById('shape'), sopts);
      document.getElementById('shapeN').textContent = fmt(new Set(pts.map((p) => p.r.id)).size);
    };
    document.getElementById('shapeCtl').addEventListener('click', (e) => {
      const b = e.target.closest('[data-seg]');
      if (!b) return;
      sopts[b.dataset.seg] = b.dataset.seg === 'multi' ? b.dataset.v === 'true' : b.dataset.v;
      drawShape();
    });
    drawShape();
    drawMap('geoMini', { compact: true });
    registerFigure('shape', { title: "The shape of Nepal's language data", name: 'lanepal-shape', src: () => fromSvg(document.querySelector('#shape svg')) });
    registerFigure('graph', { title: 'How Nepal’s language resources connect', name: 'lanepal-graph', src: () => document.getElementById('graph')._figure() });
    registerFigure('matrix', { title: 'Nepal-focused resources by language × task', name: 'lanepal-coverage-matrix', src: () => matrixFigure(document.querySelector('table.matrix')) });
    $main.addEventListener('click', (e) => {
      if (e.target.closest('[data-export]')?.dataset.export === 'matrix-csv') exportTableCsv(document.querySelector('table.matrix'), `lanepal-coverage-matrix-${date(S.catalog.build.built_at)}`);
    });
    const view = q.get('view');
    if (view) setTimeout(() => document.getElementById({ shape: 'sec-shape', graph: 'sec-graph', matrix: 'sec-matrix', geo: 'sec-geo' }[view] || 'sec-shape')?.scrollIntoView({ block: 'start' }), 50);

    const [graph] = await Promise.all([
      S.graph || S.graphReady,
      loadScript('https://cdnjs.cloudflare.com/ajax/libs/d3/7.9.0/d3.min.js'),
    ]);
    if (!document.getElementById('graph')) return;
    document.getElementById('gLoading')?.remove();
    if (q.get('lang')) document.getElementById('gLang').value = q.get('lang');
    const graphEls = { canvas: 'graph', tip: 'gTip', info: 'gInfo', find: 'gFind', insights: 'gInsights' };
    let stop = drawGraph(graph, readGraphOpt(), graphEls);
    document.getElementById('gAnnot').addEventListener('change', (e) => document.getElementById('graph')._setAnnotate?.(e.target.checked));
    ['gLang', 'gMulti', 'gTasks', 'gPapers', 'gOrgs'].forEach((id) => document.getElementById(id).addEventListener('change', () => { stop(); stop = drawGraph(graph, readGraphOpt(), graphEls); }));
    window.addEventListener('hashchange', () => stop(), { once: true });
  }

  function matrixHtml() {
    const recs = S.catalog.records.filter((r) => r.type !== 'paper' && r.scope === 'focused');
    const taskCount = {};
    for (const r of recs) for (const t of r.tasks) taskCount[t] = (taskCount[t] || 0) + 1;
    const tasks = Object.entries(taskCount).sort((a, b) => b[1] - a[1]).slice(0, 16).map(([t]) => t);
    const cols = [...tasks, '__untagged'];
    const langs = [...S.langs].sort((a, b) => (b.speakers_2021 || 0) - (a.speakers_2021 || 0) || b.stats.focused - a.stats.focused);
    const cell = {};
    let max = 1;
    for (const r of recs) for (const l of r.languages) {
      const ts = r.tasks.length ? r.tasks.filter((t) => tasks.includes(t)) : ['__untagged'];
      for (const t of ts) { const k = l + '|' + t; cell[k] = (cell[k] || 0) + 1; max = Math.max(max, cell[k]); }
    }
    const papersBy = {};
    for (const r of S.catalog.records.filter((r) => r.type === 'paper')) for (const l of r.languages) papersBy[l] = (papersBy[l] || 0) + 1;
    const shade = (n) => (n ? `color-mix(in srgb, var(--blue) ${Math.round(12 + 88 * Math.sqrt(n / max))}%, var(--surface))` : 'transparent');
    return `<div class="table-wrap matrix-wrap"><table class="matrix">
      <thead><tr><th class="corner">Language</th>${cols.map((t) => `<th class="rot"><span>${esc(t === '__untagged' ? 'no task tag' : pretty(t))}</span></th>`).join('')}<th class="rot"><span>papers</span></th><th class="rot"><span>all focused</span></th></tr></thead>
      <tbody>${langs.map((l) => `<tr><th scope="row"><a href="#/language/${esc(l.code)}">${esc(l.name)}</a></th>${cols.map((t) => {
        const n = cell[l.code + '|' + t] || 0;
        const href = t === '__untagged' ? `#/catalog?lang=${l.code}` : `#/catalog?lang=${l.code}&task=${encodeURIComponent(t)}`;
        return `<td style="background:${shade(n)};${n / max > 0.3 ? 'color:#fff;' : ''}" title="${esc(l.name)} × ${esc(t === '__untagged' ? 'no task tag' : pretty(t))}: ${n}">${n ? `<a href="${href}" style="color:inherit">${n}</a>` : '<span class="gap">·</span>'}</td>`;
      }).join('')}<td>${papersBy[l.code] || '<span class="gap">·</span>'}</td><td><b>${l.stats.focused}</b></td></tr>`).join('')}</tbody></table></div>
      <p class="note">A resource tagged with several tasks or languages counts in each cell. “No task tag” means the uploader declared no task.</p>`;
  }

  const readGraphOpt = () => ({
    lang: document.getElementById('gLang').value, multi: document.getElementById('gMulti').checked,
    tasks: document.getElementById('gTasks').checked, papers: document.getElementById('gPapers').checked, orgs: document.getElementById('gOrgs').checked,
    annotate: document.getElementById('gAnnot').checked,
  });
  // ---------- knowledge-graph insights: clusters, hubs, language pairs ----------
  // A cluster is a group of resources linked to exactly the same set of languages: the force layout pulls
  // them together, so these are the dense blobs a reader sees. Hubs are nodes with the most typed links.
  const HUB_KINDS = { derived_from: (c) => `${fmt(c)} derived resource${c === 1 ? '' : 's'}`, trained_on: (c) => `trains ${fmt(c)} model${c === 1 ? '' : 's'}`, described_in: (c) => `describes ${fmt(c)} resource${c === 1 ? '' : 's'}` };
  const KIND_PLURAL = { dataset: 'datasets', model: 'models', paper: 'papers' };
  const nid = (x) => (typeof x === 'object' ? x.id : x);
  function graphInsights(nodes, links, { maxClusters = 6, minCluster = 10 } = {}) {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const langsOf = new Map();
    for (const l of links) {
      if (l.kind !== 'in_language') continue;
      const s = nid(l.source);
      if (!langsOf.has(s)) langsOf.set(s, []);
      langsOf.get(s).push(nid(l.target));
    }
    const groups = new Map();
    let records = 0;
    for (const [rid, langs] of langsOf) {
      const n = byId.get(rid);
      if (!n || !KIND_PLURAL[n.kind]) continue;
      records++;
      const sorted = [...new Set(langs)].sort((a, b) => (byId.get(b)?.n || 0) - (byId.get(a)?.n || 0) || a.localeCompare(b));
      const key = sorted.join('|');
      if (!groups.has(key)) groups.set(key, { langs: sorted, members: [], counts: {} });
      const g = groups.get(key);
      g.members.push(n);
      g.counts[n.kind] = (g.counts[n.kind] || 0) + 1;
    }
    const clusters = [...groups.values()].filter((g) => g.members.length >= minCluster)
      .sort((a, b) => b.members.length - a.members.length).slice(0, maxClusters)
      .map((g, i) => {
        const names = g.langs.map((c) => byId.get(c)?.label || c.slice(5));
        const name = names.length === 1 ? `${names[0]} only` : names.length <= 4 ? names.join(', ') : `${names.slice(0, 3).join(', ')} +${names.length - 3} more`;
        const detail = ['model', 'dataset', 'paper'].filter((k) => g.counts[k]).map((k) => `${fmt(g.counts[k])} ${g.counts[k] === 1 ? k : KIND_PLURAL[k]}`).join(' · ');
        return { ...g, id: String.fromCharCode(65 + i), name, detail, share: Math.round((100 * g.members.length) / Math.max(1, records)) };
      });
    const hubMap = new Map();
    for (const l of links) {
      if (!HUB_KINDS[l.kind]) continue;
      const t = nid(l.target);
      if (!hubMap.has(t)) hubMap.set(t, { node: byId.get(t), counts: {}, total: 0 });
      const h = hubMap.get(t);
      h.counts[l.kind] = (h.counts[l.kind] || 0) + 1;
      h.total++;
    }
    const hubs = [...hubMap.values()].filter((h) => h.node && h.total >= 3).sort((a, b) => b.total - a.total).slice(0, 5)
      .map((h, i) => ({ ...h, id: String(i + 1), detail: Object.entries(h.counts).sort((a, b) => b[1] - a[1]).map(([k, c]) => HUB_KINDS[k](c)).join(' · ') }));
    // Language pairs, counted over resources with ≤ 10 languages so giant multilingual corpora don't dominate.
    const pairMap = new Map();
    for (const langs of langsOf.values()) {
      const u = [...new Set(langs)];
      if (u.length < 2 || u.length > 10) continue;
      for (let i = 0; i < u.length; i++) for (let j = i + 1; j < u.length; j++) {
        const key = [u[i], u[j]].sort().join('|');
        pairMap.set(key, (pairMap.get(key) || 0) + 1);
      }
    }
    const pairs = [...pairMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([key, count]) => ({ names: key.split('|').map((c) => byId.get(c)?.label || c), count }));
    return { records, clusters, hubs, pairs };
  }
  // Outline of a cluster: centroid, radius covering 80% of its members.
  function clusterGeom(c) {
    let x = 0, y = 0;
    for (const n of c.members) { x += n.x; y += n.y; }
    x /= c.members.length; y /= c.members.length;
    const d = c.members.map((n) => Math.hypot(n.x - x, n.y - y)).sort((a, b) => a - b);
    return { x, y, r: d[Math.floor(0.8 * (d.length - 1))] + 6 };
  }
  // Badge positions in data space for the current zoom: cluster badges at the top of their outline (bottom if the
  // top is off-screen), hub badges to the upper right of the node; nudged so no two badges overlap on screen.
  function badgePositions(ins, t, W, H) {
    const placed = [], out = { clusters: [], hubs: [] };
    const put = (x, y) => {
      let sx = t.x + t.k * x, sy = t.y + t.k * y;
      sx = Math.min(Math.max(sx, 14), W - 14); sy = Math.min(Math.max(sy, 14), H - 14);
      for (let i = 0; i < 12 && placed.some(([px, py]) => Math.hypot(px - sx, py - sy) < 21); i++) sx += 21;
      placed.push([sx, sy]);
      return [(sx - t.x) / t.k, (sy - t.y) / t.k];
    };
    for (const c of ins.clusters) {
      const g = clusterGeom(c);
      const top = t.y + t.k * (g.y - g.r) < 14;
      out.clusters.push({ c, g, at: put(g.x, top ? g.y + g.r : g.y - g.r) });
    }
    for (const h of ins.hubs) out.hubs.push({ h, at: put(h.node.x + h.node.r + 9 / t.k, h.node.y - h.node.r - 9 / t.k) });
    return out;
  }
  function insightsHtml(ins) {
    if (!ins.clusters.length && !ins.hubs.length) return '';
    const item = (badge, cls, title, detail) => `<li><span class="gi-badge ${cls}">${badge}</span><div><b>${esc(title)}</b><small>${esc(detail)}</small></div></li>`;
    return `<div class="gi-col"><h3>Clusters</h3><p class="muted small">Resources linked to exactly the same languages sit together.</p><ol>${ins.clusters.map((c) => item(c.id, 'c', c.name, `${c.detail} · ${c.share}% of resources shown`)).join('')}</ol></div>
      <div class="gi-col"><h3>Major connections</h3><p class="muted small">Nodes with the most model, dataset and paper links.</p><ol>${ins.hubs.map((h) => item(h.id, 'h', h.node.label, `${h.node.kind} · ${h.detail}`)).join('')}</ol></div>
      <div class="gi-col"><h3>Languages that share the most resources</h3><p class="muted small">Counted over resources covering ≤ 10 languages.</p><ol>${ins.pairs.map((p) => `<li><span class="gi-badge p">${fmt(p.count)}</span><div><b>${esc(p.names.join(' – '))}</b><small>${fmt(p.count)} shared resources</small></div></li>`).join('')}</ol></div>`;
  }
  // Knowledge graph -> vector SVG of the current layout and zoom, with a legend for print.
  function graphFigure({ nodes, links, t, W, H, edgeColor, bg, insights, annotate }) {
    const r1 = (v) => Math.round(v * 10) / 10;
    const strong = ['described_in', 'derived_from', 'trained_on'];
    const kinds = ['in_language', 'for_task', 'created_by', ...strong];
    let g = `<g transform="translate(${r1(t.x)} ${r1(t.y)}) scale(${t.k})">`;
    for (const kind of kinds) {
      const d = links.filter((l) => l.kind === kind).map((l) => `M${r1(l.source.x)} ${r1(l.source.y)}L${r1(l.target.x)} ${r1(l.target.y)}`).join('');
      if (d) g += `<path d="${d}" fill="none" stroke="${edgeColor[kind]}" stroke-opacity="${strong.includes(kind) ? 0.9 : 0.35}" stroke-width="${r1(1000 * (kind === 'described_in' || kind === 'derived_from' ? 1.6 : 0.7) / Math.sqrt(t.k)) / 1000}"/>`;
    }
    const circle = (n) => `M${r1(n.x - n.r)} ${r1(n.y)}a${r1(n.r)} ${r1(n.r)} 0 1 0 ${r1(2 * n.r)} 0a${r1(n.r)} ${r1(n.r)} 0 1 0 ${r1(-2 * n.r)} 0`;
    const groups = new Map();
    for (const n of nodes) {
      if (n.kind === 'language' && n.n === 0) continue;
      const key = `${n.color}|${n.kind === 'dataset' && n.scope === 'multilingual' ? 0.45 : 0.9}`;
      groups.set(key, (groups.get(key) || '') + circle(n));
    }
    for (const [key, d] of groups) { const [fill, op] = key.split('|'); g += `<path d="${d}" fill="${fill}" fill-opacity="${op}"/>`; }
    const gaps = nodes.filter((n) => n.kind === 'language' && n.n === 0).map(circle).join('');
    if (gaps) g += `<path d="${gaps}" fill="${bg}" stroke="${cssVar('var(--crimson)')}" stroke-width="${r1(2000 / t.k) / 1000}"/>`;
    const ink = cssVar('var(--text)');
    for (const n of nodes) {
      if (!(n.kind === 'language' || (n.kind === 'task' && t.k > 0.7))) continue;
      const fs = r1((n.kind === 'language' ? 12 : 10) / Math.max(t.k, 0.6));
      const label = esc(n.label.length > 40 ? n.label.slice(0, 38) + '…' : n.label);
      const w = n.kind === 'language' ? 600 : 400;
      if (n.angle != null) {
        const c = Math.cos(n.angle), sn = Math.sin(n.angle), off = n.r + 5 / t.k;
        const anchor = Math.abs(c) < 0.2 ? 'middle' : c > 0 ? 'start' : 'end';
        g += `<text x="${r1(n.x + c * off)}" y="${r1(n.y + sn * off + (sn > 0.2 ? 10 : sn < -0.2 ? -2 : 4) / t.k)}" font-size="${fs}" font-weight="${w}" text-anchor="${anchor}" fill="${ink}">${label}</text>`;
      } else g += `<text x="${r1(n.x)}" y="${r1(n.y - n.r - 3 / t.k)}" font-size="${fs}" font-weight="${w}" text-anchor="middle" fill="${ink}">${label}</text>`;
    }
    if (annotate && insights) {
      const k = t.k, ink = cssVar('var(--text)'), hubC = cssVar('var(--crimson)');
      const badge = (x, y, text, fill) => `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(9 / k)}" fill="${fill}"/><text x="${r1(x)}" y="${r1(y + 3.8 / k)}" font-size="${r1(11 / k)}" font-weight="bold" text-anchor="middle" fill="#ffffff">${text}</text>`;
      const bp = badgePositions(insights, t, W, H);
      for (const { c, g: cg } of bp.clusters) g += `<circle cx="${r1(cg.x)}" cy="${r1(cg.y)}" r="${r1(cg.r)}" fill="none" stroke="${ink}" stroke-opacity="0.6" stroke-width="${r1(1500 / k) / 1000}" stroke-dasharray="${r1(5 / k)} ${r1(4 / k)}"/>`;
      for (const { h } of bp.hubs) g += `<circle cx="${r1(h.node.x)}" cy="${r1(h.node.y)}" r="${r1(h.node.r + 3 / k)}" fill="none" stroke="${hubC}" stroke-width="${r1(2000 / k) / 1000}"/>`;
      for (const { c, at } of bp.clusters) g += badge(at[0], at[1], c.id, ink);
      for (const { h, at } of bp.hubs) g += badge(at[0], at[1], h.id, hubC);
    }
    g += '</g>';
    // Legend strip below the plot: node kinds present, then the typed edges.
    const mu = cssVar('var(--muted)');
    const present = new Set(nodes.map((n) => n.kind));
    const items = Object.entries(KIND_COLORS).filter(([k]) => present.has(k)).map(([k, v]) => ['dot', cssVar(`var(${v})`), k]);
    items.push(['ring', cssVar('var(--crimson)'), 'language without dedicated data']);
    for (const [k, l] of [['described_in', 'described in paper'], ['derived_from', 'derived from'], ['trained_on', 'trained on']]) if (links.some((x) => x.kind === k)) items.push(['line', edgeColor[k], l]);
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = '12px Inter, sans-serif';
    let x = 16, y = H + 22, legend = '';
    for (const [type, color, label] of items) {
      const w = 22 + meas.measureText(label).width + 18;
      if (x + w > W - 16) { x = 16; y += 22; }
      legend += type === 'line' ? `<line x1="${x}" y1="${y - 4}" x2="${x + 14}" y2="${y - 4}" stroke="${color}" stroke-width="2"/>`
        : type === 'ring' ? `<circle cx="${x + 6}" cy="${y - 4}" r="5" fill="${bg}" stroke="${color}" stroke-width="2"/>`
        : `<circle cx="${x + 6}" cy="${y - 4}" r="5" fill="${color}"/>`;
      legend += `<text x="${x + 20}" y="${y}" font-size="12" fill="${mu}">${esc(label)}</text>`;
      x += w;
    }
    let Ht = y + 14, Wt = W, panel = '';
    if (annotate && insights && (insights.clusters.length || insights.hubs.length)) {
      // Side panel: the same clusters, hubs and language pairs as the page, so the figure stands alone.
      const px = W + 24, pw = 372, ink = cssVar('var(--text)'), hubC = cssVar('var(--crimson)');
      const wrap = (text, font, max) => { meas.font = font; const out = []; let line = ''; for (const w of String(text).split(' ')) { const tt = line ? line + ' ' + w : w; if (meas.measureText(tt).width > max && line) { out.push(line); line = w; } else line = tt; } if (line) out.push(line); return out; };
      let py = 28;
      const head = (txt) => { panel += `<text x="${px}" y="${py}" font-size="14" font-weight="600" fill="${ink}">${esc(txt)}</text>`; py += 22; };
      const entry = (badgeText, color, title, detail) => {
        panel += `<circle cx="${px + 9}" cy="${py - 4}" r="9" fill="${color}"/><text x="${px + 9}" y="${py}" font-size="${badgeText.length > 2 ? 8 : 11}" font-weight="bold" text-anchor="middle" fill="#ffffff">${esc(badgeText)}</text>`;
        for (const ln of wrap(title, '600 12.5px Inter, sans-serif', pw - 28).slice(0, 2)) { panel += `<text x="${px + 26}" y="${py}" font-size="12.5" font-weight="600" fill="${ink}">${esc(ln)}</text>`; py += 16; }
        for (const ln of wrap(detail, '11.5px Inter, sans-serif', pw - 28)) { panel += `<text x="${px + 26}" y="${py}" font-size="11.5" fill="${mu}">${esc(ln)}</text>`; py += 15; }
        py += 8;
      };
      if (insights.clusters.length) { head('Clusters (resources sharing the same languages)'); for (const c of insights.clusters) entry(c.id, ink, c.name, `${c.detail} · ${c.share}% of resources shown`); py += 6; }
      if (insights.hubs.length) { head('Major connections'); for (const h of insights.hubs) entry(h.id, hubC, h.node.label, `${h.node.kind} · ${h.detail}`); py += 6; }
      if (insights.pairs.length) { head('Languages sharing the most resources'); for (const p of insights.pairs) entry(fmt(p.count), mu, p.names.join(' – '), 'shared resources (≤ 10 languages each)'); }
      panel = `<line x1="${W + 8}" y1="16" x2="${W + 8}" y2="${Math.max(py, H) - 8}" stroke="${cssVar('var(--border)')}"/>` + panel;
      Wt = W + pw + 36;
      Ht = Math.max(Ht, py + 8);
    }
    return { body: `<defs><clipPath id="graphPlot"><rect width="${W}" height="${H}"/></clipPath></defs><g clip-path="url(#graphPlot)">${g}</g>${legend}${panel}`, W: Wt, H: Ht };
  }
  function drawGraph(graph, opt, els = { canvas: 'graph', tip: 'gTip', info: 'gInfo', find: 'gFind' }) {
    const canvas = document.getElementById(els.canvas);
    const wrap = canvas.parentElement;
    const dpr = window.devicePixelRatio || 1;
    const W = wrap.clientWidth, H = wrap.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    const ctx = canvas.getContext('2d');
    // Filter
    const keepRec = (n) => (n.kind === 'paper' ? opt.papers : opt.multi || n.scope === 'focused');
    let ids = new Set(graph.nodes.filter((n) => n.kind === 'language' || (['dataset', 'model', 'paper'].includes(n.kind) && keepRec(n))).map((n) => n.id));
    if (opt.lang) {
      const recs = new Set(graph.links.filter((l) => l.kind === 'in_language' && l.target === `lang:${opt.lang}` && ids.has(l.source)).map((l) => l.source));
      ids = new Set([`lang:${opt.lang}`, ...recs]);
      for (const l of graph.links) if (l.kind === 'in_language' && recs.has(l.source)) ids.add(l.target); // co-occurring languages
    }
    const recIds = new Set([...ids].filter((i) => !i.startsWith('lang:')));
    for (const l of graph.links) {
      if (!recIds.has(l.source)) continue;
      if (l.kind === 'for_task' && opt.tasks) ids.add(l.target);
      if (l.kind === 'created_by' && opt.orgs) ids.add(l.target);
    }
    const nodes = graph.nodes.filter((n) => ids.has(n.id)).map((n) => ({ ...n }));
    const links = graph.links.filter((l) => ids.has(l.source) && ids.has(l.target)).map((l) => ({ ...l }));
    // Drop isolated languages when focusing
    const deg = {};
    for (const l of links) { deg[l.source] = (deg[l.source] || 0) + 1; deg[l.target] = (deg[l.target] || 0) + 1; }
    const maxDl = Math.max(1, ...nodes.map((n) => n.dl || 0));
    const maxLang = Math.max(1, ...nodes.filter((n) => n.kind === 'language').map((n) => n.n));
    for (const n of nodes) {
      n.r = n.kind === 'language' ? 7 + 18 * Math.sqrt(n.n / maxLang) : n.kind === 'task' ? 4 + Math.min(10, Math.sqrt(deg[n.id] || 1)) : n.kind === 'creator' ? 4 + Math.min(8, Math.sqrt(deg[n.id] || 1)) : 2.5 + 6 * Math.sqrt((n.dl || 0) / maxDl);
      n.color = cssVar(`var(${KIND_COLORS[n.kind]})`);
    }
    const edgeColor = { trained_on: cssVar('var(--ok)'), in_language: cssVar('var(--border)'), for_task: cssVar('var(--border)'), created_by: cssVar('var(--border)'), described_in: cssVar('var(--c1)'), derived_from: cssVar('var(--crimson)') };
    // Ring layout: languages pinned on a circle grouped by family; tasks pulled inward, creators outward.
    // The dominant language (most links) becomes the hub at the centre; the others form the ring.
    const langNodes = nodes.filter((n) => n.kind === 'language');
    const hub = langNodes.length > 6 ? langNodes.reduce((a, b) => ((deg[b.id] || 0) > (deg[a.id] || 0) ? b : a)) : null;
    if (hub) { hub.fx = 0; hub.fy = 0; }
    const ring = langNodes.filter((n) => n !== hub).sort((a, b) => FAMILY_ORDER.indexOf(a.family) - FAMILY_ORDER.indexOf(b.family) || b.n - a.n);
    const R = Math.max(240, Math.sqrt(nodes.length) * 11);
    ring.forEach((n, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / ring.length; n.angle = a; n.fx = R * Math.cos(a); n.fy = R * Math.sin(a); });
    if (els.info && document.getElementById(els.info)) document.getElementById(els.info).textContent = `${nodes.length.toLocaleString('en')} nodes · ${links.length.toLocaleString('en')} edges`;
    const insights = graphInsights(nodes, links);
    const panelEl = els.insights && document.getElementById(els.insights);
    const renderPanel = () => { if (panelEl) { panelEl.innerHTML = opt.annotate ? insightsHtml(insights) : ''; panelEl.hidden = !opt.annotate; } };
    renderPanel();

    const sim = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).id((d) => d.id).distance((l) => (l.kind === 'in_language' ? 60 : l.kind === 'for_task' ? 45 : 30)).strength((l) => (l.kind === 'in_language' ? 0.25 : 0.15)))
      .force('charge', d3.forceManyBody().strength((d) => (d.kind === 'language' ? -260 : d.kind === 'task' ? -90 : -14)).distanceMax(420))
      .force('collide', d3.forceCollide((d) => d.r + 1.5))
      .force('radial', d3.forceRadial((d) => (d.kind === 'task' ? R * 0.42 : d.kind === 'creator' ? R * 1.22 : R * 0.7), 0, 0).strength((d) => (d.kind === 'task' ? 0.3 : d.kind === 'creator' ? 0.4 : 0.015)))
      .alphaDecay(0.035);

    let t = d3.zoomIdentity.translate(W / 2, H / 2).scale(Math.min(W, H) / (2 * R * (opt.orgs ? 1.5 : 1.32)));
    let hover = null;
    const find = () => (els.find && document.getElementById(els.find) ? document.getElementById(els.find).value.trim().toLowerCase() : '');
    const textColor = cssVar('var(--text)');
    const bg = cssVar('var(--surface)');
    function draw() {
      const f = find();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
      ctx.translate(t.x, t.y); ctx.scale(t.k, t.k);
      const near = hover ? new Set([hover.id, ...links.filter((l) => l.source.id === hover.id || l.target.id === hover.id).flatMap((l) => [l.source.id, l.target.id])]) : null;
      for (const l of links) {
        const on = !near || (near.has(l.source.id) && near.has(l.target.id) && (l.source.id === hover.id || l.target.id === hover.id));
        ctx.globalAlpha = on ? (['described_in', 'derived_from', 'trained_on'].includes(l.kind) ? 0.9 : near ? 0.8 : 0.35) : 0.05;
        ctx.strokeStyle = edgeColor[l.kind]; ctx.lineWidth = (l.kind === 'described_in' || l.kind === 'derived_from' ? 1.6 : 0.7) / Math.sqrt(t.k);
        ctx.beginPath(); ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y); ctx.stroke();
      }
      for (const n of nodes) {
        const match = f && n.label.toLowerCase().includes(f);
        ctx.globalAlpha = near ? (near.has(n.id) ? 1 : 0.12) : f ? (match ? 1 : 0.15) : n.kind === 'dataset' && n.scope === 'multilingual' ? 0.45 : 0.9;
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, 2 * Math.PI); ctx.fillStyle = n.color; ctx.fill();
        if (n.kind === 'language' && n.n === 0) { ctx.lineWidth = 2 / t.k; ctx.strokeStyle = cssVar('var(--crimson)'); ctx.fillStyle = bg; ctx.fill(); ctx.stroke(); }
        if (match || n === hover) { ctx.lineWidth = 2 / t.k; ctx.strokeStyle = textColor; ctx.stroke(); }
      }
      ctx.globalAlpha = 1; ctx.fillStyle = textColor; ctx.textAlign = 'center';
      for (const n of nodes) {
        const show = n.kind === 'language' || (n.kind === 'task' && t.k > 0.7) || (t.k > 2.2 && n.r > 3) || n === hover || (near && near.has(n.id) && near.size < 40) || (f && n.label.toLowerCase().includes(f));
        if (!show) continue;
        ctx.font = `${n.kind === 'language' ? 600 : 400} ${(n.kind === 'language' ? 12 : 10) / Math.max(t.k, 0.6)}px Inter, sans-serif`;
        const label = n.label.length > 40 ? n.label.slice(0, 38) + '…' : n.label;
        if (n.angle != null) {
          const c = Math.cos(n.angle), sn = Math.sin(n.angle), off = n.r + 5 / t.k;
          ctx.textAlign = Math.abs(c) < 0.2 ? 'center' : c > 0 ? 'left' : 'right';
          ctx.fillText(label, n.x + c * off, n.y + sn * off + (sn > 0.2 ? 10 : sn < -0.2 ? -2 : 4) / t.k);
          ctx.textAlign = 'center';
        } else ctx.fillText(label, n.x, n.y - n.r - 3 / t.k);
      }
      if (opt.annotate) {
        const k = t.k;
        const badge = (x, y, text, fill) => {
          ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, 9 / k, 0, 2 * Math.PI); ctx.fillStyle = fill; ctx.fill();
          ctx.fillStyle = '#fff'; ctx.font = `700 ${11 / k}px Inter, sans-serif`; ctx.textAlign = 'center'; ctx.fillText(text, x, y + 3.8 / k);
        };
        const bp = badgePositions(insights, t, W, H), hubC = cssVar('var(--crimson)');
        ctx.setLineDash([5 / k, 4 / k]);
        for (const { g } of bp.clusters) {
          ctx.globalAlpha = 0.6; ctx.strokeStyle = textColor; ctx.lineWidth = 1.5 / k;
          ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, 2 * Math.PI); ctx.stroke();
        }
        ctx.setLineDash([]);
        for (const { h } of bp.hubs) {
          ctx.globalAlpha = 1; ctx.strokeStyle = hubC; ctx.lineWidth = 2 / k;
          ctx.beginPath(); ctx.arc(h.node.x, h.node.y, h.node.r + 3 / k, 0, 2 * Math.PI); ctx.stroke();
        }
        for (const { c, at } of bp.clusters) badge(at[0], at[1], c.id, textColor);
        for (const { h, at } of bp.hubs) badge(at[0], at[1], h.id, hubC);
        ctx.globalAlpha = 1;
      }
    }
    sim.on('tick', draw);
    const sel = d3.select(canvas);
    let userMoved = false, ticks = 0;
    const zoom = d3.zoom().scaleExtent([0.05, 8]).on('zoom', (e) => { if (e.sourceEvent) userMoved = true; t = e.transform; draw(); });
    sel.call(zoom).call(zoom.transform, t);
    // Auto-fit to the 2nd–98th percentile of node positions while the layout settles (until the user pans/zooms).
    const fit = () => {
      const q = (arr, p) => arr[Math.floor(p * (arr.length - 1))];
      const xs = nodes.map((n) => n.x).sort((a, b) => a - b), ys = nodes.map((n) => n.y).sort((a, b) => a - b);
      const x0 = Math.min(q(xs, 0.02), -R * 1.15), x1 = Math.max(q(xs, 0.98), R * 1.15), y0 = Math.min(q(ys, 0.02), -R * 1.1), y1 = Math.max(q(ys, 0.98), R * 1.1);
      const k = 0.92 * Math.min(W / (x1 - x0), H / (y1 - y0));
      sel.call(zoom.transform, d3.zoomIdentity.translate(W / 2 - (k * (x0 + x1)) / 2, H / 2 - (k * (y0 + y1)) / 2).scale(k));
    };
    sim.on('tick.fit', () => { if (!userMoved && ++ticks % 15 === 0) fit(); });
    sim.on('end.fit', () => { if (!userMoved) fit(); });
    const tip = document.getElementById(els.tip);
    const pick = (e) => {
      const [mx, my] = d3.pointer(e, canvas);
      const [x, y] = t.invert([mx, my]);
      let best = null, bd = Infinity;
      for (const n of nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d < n.r + 4 / t.k && d < bd) { best = n; bd = d; } }
      return { n: best, mx, my };
    };
    canvas.onmousemove = (e) => {
      const { n, mx, my } = pick(e);
      if (n !== hover) { hover = n; draw(); }
      canvas.style.cursor = n ? 'pointer' : 'grab';
      if (!n) { tip.hidden = true; return; }
      const d = deg[n.id] || 0;
      tip.innerHTML = `<b>${esc(n.label)}</b><br><span class="muted">${esc(n.kind)}</span>` +
        (n.kind === 'language' ? `<br>${n.n} Nepal-focused · ${n.total} total` : '') +
        (['dataset', 'model'].includes(n.kind) ? `<br>${n.scope === 'multilingual' ? 'multilingual' : 'Nepal-focused'}${n.dl ? ' · ↓' + fmt(n.dl) : ''}${n.doc != null ? ' · docs ' + n.doc + '/5' : ''}${n.license ? '<br>⚖ ' + esc(n.license) : '<br>license unknown'}` : '') +
        (n.kind === 'paper' && n.year ? `<br>${esc(n.year)}` : '') + `<br><span class="muted">${d} connection${d === 1 ? '' : 's'} shown</span>`;
      tip.hidden = false;
      tip.style.left = Math.min(mx + 14, W - 260) + 'px'; tip.style.top = (my + 14) + 'px';
    };
    canvas.onmouseleave = () => { hover = null; tip.hidden = true; draw(); };
    canvas.onclick = (e) => {
      const { n } = pick(e);
      if (!n) return;
      if (n.kind === 'language') location.hash = `#/language/${n.code}`;
      else if (n.kind === 'task') location.hash = `#/catalog?task=${encodeURIComponent(n.id.slice(5))}`;
      else if (n.kind === 'creator') location.hash = `#/catalog?q=${encodeURIComponent(n.label)}`;
      else location.hash = `#/record/${n.f}`;
    };
    if (els.find && document.getElementById(els.find)) document.getElementById(els.find).oninput = draw;
    canvas._figure = () => graphFigure({ nodes, links, t, W, H, edgeColor, bg, insights, annotate: opt.annotate });
    canvas._setAnnotate = (on) => { opt.annotate = on; renderPanel(); draw(); };
    return () => sim.stop();
  }

  // ---------- submit ----------
  function submit(_, q) {
    const pre = q.get('lang') || '';
    $main.innerHTML = `
      ${pageHead({ eyebrow: 'Contribute', title: 'Add a resource to the catalog', lead: 'Datasets, corpora, models, papers, tools and lexicons for any language of Nepal are welcome. Review happens in public on GitHub, and your contribution is credited in the record’s provenance permanently.' })}
      <ol class="flow">
        <li><b>Describe it</b><span>This form pre-fills a GitHub issue. You need a free GitHub account.</span></li>
        <li><b>Automatic check</b><span>A bot validates the issue and comments if anything is missing. Edit the issue to fix it.</span></li>
        <li><b>Pull request</b><span>The bot opens a PR adding the record, with your name, the issue and a validation log.</span></li>
        <li><b>Review & publish</b><span>A maintainer merges it. The merge is stamped into the record and the site rebuilds.</span></li>
      </ol>
      <div class="r-layout">
        <form id="sub" class="form-card">
          <fieldset><legend>The resource</legend><div class="form-grid">
            <div class="full"><label for="s1">Name *</label><input id="s1" name="resource_name" required placeholder="e.g. Nepal Bhasa–English parallel corpus" /></div>
            <div><label for="s2">Type *</label><select id="s2" name="resource_type">${['dataset', 'corpus', 'model', 'paper', 'tool', 'lexicon', 'benchmark', 'other'].map((t) => `<option>${t}</option>`).join('')}</select></div>
            <div><label for="s5">Modality *</label><select id="s5" name="modality">${['text', 'speech', 'parallel-text', 'image', 'video', 'sign', 'multimodal', 'other'].map((t) => `<option>${t}</option>`).join('')}</select></div>
            <div class="full"><label for="s3">URL *</label><input id="s3" name="url" type="url" required placeholder="https://" /></div>
            <div class="full"><label for="s4">Languages *</label><input id="s4" name="languages" required value="${esc(pre)}" placeholder="new, mai — or names like Tharu" list="langlist" />
              <datalist id="langlist">${S.langs.map((l) => `<option value="${esc(l.code)}">${esc(l.name)}</option>`).join('')}</datalist><div class="hint">Comma-separated ISO codes or names. <a href="#/languages">See codes</a>.</div></div>
            <div class="full"><label for="s6">Description *</label><textarea id="s6" name="description" required placeholder="What it contains, size, domain."></textarea></div>
          </div></fieldset>
          <fieldset><legend>The facts that matter most</legend><div class="form-grid">
            <div><label for="s8">License</label><input id="s8" name="license" placeholder="CC-BY-4.0" /></div>
            <div><label for="s9">Creators / curators</label><input id="s9" name="creators" placeholder="People or organisations" /></div>
            <div class="full"><label for="s11">How was the data collected? *</label><textarea id="s11" name="data_provenance" required placeholder="Sources, who produced or annotated it, consent, processing steps."></textarea></div>
            <div class="full"><label for="s7">Tasks / intended uses</label><input id="s7" name="tasks" placeholder="machine translation, ASR, NER" /></div>
            <div><label for="s10">Year</label><input id="s10" name="year" inputmode="numeric" maxlength="4" /></div>
            <div class="full"><label for="s12">Citation or DOI</label><textarea id="s12" name="citation" style="min-height:70px"></textarea></div>
          </div></fieldset>
          <div class="row"><button class="btn btn-primary btn-lg">Continue on GitHub ↗</button><a class="btn btn-lg" href="https://github.com/${esc(CFG.repo)}/issues/new?template=submit-resource.yml" target="_blank" rel="noopener">Open the blank form</a></div>
          <p class="hint">You confirm access level, your relationship to the resource and the declarations on GitHub.</p>
        </form>
        <aside class="r-side"><div class="glance-card"><h3>Why these fields?</h3><p class="small muted">Every record shows its <b>license</b>, <b>curators</b>, <b>how the data was collected</b> and <b>intended uses</b> first. They decide whether others can reuse the data responsibly, and they count towards its documentation score.</p><h3>Found an error?</h3><p class="small muted">Use “Suggest a correction” on any record page.</p></div></aside>
      </div>`;
    document.getElementById('sub').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      window.open(issueUrl('submit-resource.yml', { title: `[Submission]: ${fd.resource_name}`, labels: 'submission', ...fd }), '_blank', 'noopener');
    });
  }


  // ---------- methodology figure (publication-ready) ----------
  function wrapLines(text, max) {
    const out = [];
    let line = '';
    for (const w of text.split(' ')) {
      if ((line + ' ' + w).trim().length > max) { if (line) out.push(line); line = w; } else line = (line + ' ' + w).trim();
    }
    if (line) out.push(line);
    return out;
  }
  function methodologySvg() {
    const b = S.catalog.build;
    const recs = S.catalog.records;
    const nDs = recs.filter((r) => r.type === 'dataset' && r.source === 'huggingface').length;
    const nMd = recs.filter((r) => r.type === 'model').length;
    const nCodes = new Set(S.langs.flatMap((l) => l.hf_codes)).size;
    const W = 1200, H = 660, m = 24, gap = 34, top = 96, boxH = 330;
    const bw = (W - 2 * m - 4 * gap) / 5;
    const stages = [
      ['Sources', ['Hugging Face Hub (datasets & models API)', 'arXiv and DOI / Crossref', 'GitHub and Zenodo landing pages', 'Community submissions (GitHub issue forms)'], `${S.langs.length} languages in registry`],
      ['Harvest', [`Language-tag queries for ${nCodes} ISO 639 codes`, 'Name search with whole-token matching', 'Models kept only if the card declares the language', 'Removed upstream → kept and flagged'], `${fmt(nDs)} datasets · ${fmt(nMd)} models`],
      ['Enrich', ['Dataset cards read at the pinned upstream commit', 'Extract license, curators, collection, uses, citation', 'Size from dataset_info; stated speech hours', 'Papers resolved via arXiv and doi.org'], `${fmt(b.counts.papers)} linked papers`],
      ['Curate & validate', ['Scope: ≤10 languages → Nepal-focused', 'Documentation score (0–5)', 'Maintainer curation rules with reasons', 'Bot-validated PRs; schema & SHACL checks'], `${fmt(b.counts.focused)} Nepal-focused records`],
      ['Publish', ['Knowledge graph (JSON-LD, PROV-O, DCAT)', 'Catalog, data map and language pages', 'Nightly refresh; monthly stable releases', 'Versioned files with checksums'], `${fmt(b.counts.records)} records released`],
    ];
    const ink = 'var(--text)', mu = 'var(--muted)', ac = 'var(--crimson)', bd = 'var(--border)', sf = 'var(--surface)', s2 = 'var(--surface-2)';
    let g = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-labelledby="methTitle methDesc" font-family="Inter, Helvetica, Arial, sans-serif" style="display:block">
      <title id="methTitle">LangNepal methodology</title><desc id="methDesc">Five-stage pipeline from sources to publication, with a provenance record kept at every stage and a nightly feedback loop.</desc>
      <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${ink}"/></marker>
      <marker id="arrA" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${ac}"/></marker></defs>
      <rect width="${W}" height="${H}" fill="${sf}"/>`;
    // feedback loop
    const x0 = m + bw / 2, x4 = m + 4 * (bw + gap) + bw / 2;
    g += `<path d="M ${x4} ${top - 8} C ${x4} ${top - 64}, ${x0} ${top - 64}, ${x0} ${top - 8}" fill="none" stroke="${ac}" stroke-width="1.6" stroke-dasharray="6 5" marker-end="url(#arrA)"/>
      <text x="${W / 2}" y="${top - 58}" text-anchor="middle" font-size="13" fill="${ac}" font-style="italic">nightly re-sync · corrections and new submissions via GitHub</text>`;
    stages.forEach(([title, lines, count], i) => {
      const x = m + i * (bw + gap);
      g += `<rect x="${x}" y="${top}" width="${bw}" height="${boxH}" rx="4" fill="${sf}" stroke="${ink}" stroke-width="1.4"/>
        <rect x="${x}" y="${top}" width="${bw}" height="46" rx="4" fill="${s2}" stroke="${ink}" stroke-width="1.4"/>
        <circle cx="${x + 24}" cy="${top + 23}" r="13" fill="${ink}"/><text x="${x + 24}" y="${top + 28}" text-anchor="middle" font-size="13" font-weight="700" fill="${sf}">${i + 1}</text>
        <text x="${x + 46}" y="${top + 29}" font-size="16" font-weight="700" fill="${ink}">${esc(title)}</text>`;
      let y = top + 74;
      for (const line of lines) {
        const wl = wrapLines(line, 24);
        g += `<circle cx="${x + 16}" cy="${y - 4}" r="2.4" fill="${ac}"/>`;
        wl.forEach((t, k) => { g += `<text x="${x + 26}" y="${y + k * 17}" font-size="13" fill="${ink}">${esc(t)}</text>`; });
        y += wl.length * 17 + 12;
      }
      g += `<line x1="${x + 12}" x2="${x + bw - 12}" y1="${top + boxH - 46}" y2="${top + boxH - 46}" stroke="${bd}"/>
        <text x="${x + bw / 2}" y="${top + boxH - 18}" text-anchor="middle" font-size="13" font-weight="700" fill="${ac}">${esc(count)}</text>`;
      if (i < 4) g += `<line x1="${x + bw + 4}" x2="${x + bw + gap - 4}" y1="${top + boxH / 2}" y2="${top + boxH / 2}" stroke="${ink}" stroke-width="1.6" marker-end="url(#arr)"/>`;
    });
    // provenance spine
    const sy = top + boxH + 54;
    const recorded = ['source URL, query, fetch time', 'upstream commit sha, first seen, last verified', 'card commit, section, extractor, resolver URL', 'curation reason & author, reviewer, merge commit', 'release version, source commit, checksums'];
    g += `<rect x="${m}" y="${sy}" width="${W - 2 * m}" height="128" rx="4" fill="${s2}" stroke="${bd}"/><!--spine-->
      <text x="${W / 2}" y="${sy + 114}" text-anchor="middle" font-size="14" font-weight="700" fill="${ink}">Provenance record (W3C PROV: entity · activity · agent) kept at every stage</text>`;
    recorded.forEach((t, i) => {
      const cx = m + i * (bw + gap) + bw / 2;
      g += `<line x1="${cx}" x2="${cx}" y1="${top + boxH}" y2="${sy + 22}" stroke="${mu}" stroke-dasharray="3 3"/>
        <circle cx="${cx}" cy="${sy + 28}" r="5" fill="${sf}" stroke="${ink}" stroke-width="1.4"/>`;
      wrapLines(t, 28).forEach((line, k) => { g += `<text x="${cx}" y="${sy + 54 + k * 16}" text-anchor="middle" font-size="12" fill="${mu}">${esc(line)}</text>`; });
    });
    g = g.replace('<!--spine-->', `<line x1="${m + bw / 2}" x2="${m + 4 * (bw + gap) + bw / 2}" y1="${sy + 28}" y2="${sy + 28}" stroke="${ink}" stroke-width="1.4"/>`);
    g += `<text x="${W - m}" y="${H - 8}" text-anchor="end" font-size="11" fill="${mu}">Snapshot ${esc(date(b.built_at))} · counts generated from the catalog build</text></svg>`;
    return g;
  }
  function methodologyCaption() {
    const b = S.catalog.build;
    return `Figure: The LangNepal pipeline. (1) Records are drawn from the Hugging Face Hub, arXiv, DOI/Crossref, GitHub, Zenodo and community submissions through GitHub issue forms. (2) Datasets and models are harvested with ISO 639 language-tag queries for ${S.langs.length} languages of Nepal; models count only when their card declares the language. (3) Dataset cards are read at the pinned upstream commit to extract license, curators, collection method, intended uses and citation, and referenced papers are resolved. (4) Records are scoped (≤10 languages = Nepal-focused), scored for documentation (0–5), curated and validated. (5) The result is published as a versioned PROV-O/DCAT knowledge graph with nightly refreshes and monthly stable releases. A W3C PROV provenance record is kept at every stage. Snapshot ${date(b.built_at)}: ${fmt(b.counts.records)} records, ${fmt(b.counts.papers)} papers.`;
  }

  // ---------- about ----------
  async function about() {
    const b = S.catalog.build;
    let runs = [];
    try { runs = (await fetch('data/sync-log.json').then((r) => r.json())).runs.slice(-8).reverse(); } catch {}
    const lic = Object.entries(S.stats.licenses).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const maxL = lic[0]?.[1] || 1;
    $main.innerHTML = `
      ${pageHead({ eyebrow: 'About & provenance', title: 'Every fact, traceable to its source', lead: 'LangNepal is a CAIR-Nepal initiative. It is an open catalog that helps researchers find data, helps communities see what exists for their language, and shows funders where the gaps are. It was inspired by Lanfrica for African languages, and is built for trust: each record says where it came from and who touched it.' })}
      ${jumpNav([['ab-method', 'Methodology'], ['ab-src', 'Sources'], ['ab-model', 'Provenance model'], ['ab-doc', 'Documentation score'], ['ab-runs', 'Sync log'], ['ab-data', 'Open data']])}
      <section class="chapter" id="ab-method">
        ${chapter('01', 'Methodology', 'How LangNepal builds the catalog', 'Five stages turn scattered sources into a single, verifiable catalog. A provenance record follows every record through each stage, and the whole pipeline re-runs every night. You can export the figure for a paper or a presentation.')}
        <div class="controls-row" style="justify-content:flex-end">${exportBar('method', [['meth-caption', 'Copy caption']])}</div>
        <figure class="method-fig">${methodologySvg()}<figcaption id="methCaption">${esc(methodologyCaption())}</figcaption></figure>
      </section>
      <section class="chapter" id="ab-src">
        ${chapter('02', 'Sources', 'Where records come from', '')}
        <div class="fam-grid">
          <article class="fam-card" style="--fc:var(--c1)"><h3>Hugging Face harvest</h3><p class="small muted">Each night the Hub API is queried for every language code in the registry, plus name searches. Each record keeps the query that found it, the upstream commit, and when it was first seen and last verified. Records removed upstream are kept and marked, never silently dropped.</p></article>
          <article class="fam-card" style="--fc:var(--c3)"><h3>Dataset cards & links</h3><p class="small muted">Dataset cards are read at the exact upstream commit. License, curators, collection method, annotation, uses, limitations, citation and speech hours are extracted, and each fact links to the section it came from.</p></article>
          <article class="fam-card" style="--fc:var(--c2)"><h3>Papers</h3><p class="small muted">arXiv and DOI references are resolved through arXiv and doi.org. Each paper–data link records who asserted it (upstream metadata, a person or an extraction agent), its confidence and its review status.</p></article>
          <article class="fam-card" style="--fc:var(--crimson)"><h3>Community</h3><p class="small muted">Submissions arrive as GitHub issues, become bot pull requests and are merged by maintainers. The record keeps the submitter, issue, PR, reviewer, merge commit and git history.</p></article>
        </div>
      </section>
      <section class="chapter" id="ab-model">
        ${chapter('03', 'Model', 'How provenance is recorded', 'Each record carries a provenance block modelled on W3C PROV: the <b>entity</b> (record), the <b>activities</b> that produced or changed it (harvest, enrichment, submission, review, curation) and the <b>agents</b> responsible (a sync run, a person, a bot, a model). All of it is plain JSON in git, so the full history is auditable.')}
        <ol class="flow"><li><b>Harvested or submitted</b><span>Source URL, query or issue, timestamp</span></li><li><b>Enriched</b><span>Card at a pinned commit, papers resolved</span></li><li><b>Reviewed</b><span>Pull request, reviewer, merge commit</span></li><li><b>Re-verified nightly</b><span>Upstream changes are logged in the history</span></li></ol>
      </section>
      <section class="chapter" id="ab-doc">
        ${chapter('04', 'Quality', 'The documentation score', `One point each for a declared <b>license</b>, named <b>curators</b>, a description of <b>how data was collected</b>, stated <b>intended uses</b>, and a <b>citation</b>. ${fmt(b.counts.no_dataset_card)} harvested datasets have no dataset card at all.`)}
        <h3 class="tl-title">Most common licenses</h3>
        <div class="bars">${lic.map(([k, n]) => `<div class="bar"><span>${esc(k)}</span><span class="track"><span class="fill" style="display:block;width:${(100 * n) / maxL}%"></span></span><span>${fmt(n)}</span></div>`).join('')}</div>
      </section>
      <section class="chapter" id="ab-runs">
        ${chapter('05', 'Sync log', 'Recent Hugging Face sync runs', '')}
        <div class="table-wrap"><table class="nice"><thead><tr><th>Finished</th><th class="num">Queries</th><th class="num">Active</th><th class="num">New</th><th class="num">Updated</th><th class="num">Removed upstream</th><th>Run</th></tr></thead>
          <tbody>${runs.map((r) => `<tr><td>${esc(String(r.finished_at).replace('T', ' ').slice(0, 16))}</td><td class="num">${r.queries}</td><td class="num">${fmt(r.active)}</td><td class="num">${fmt(r.created)}</td><td class="num">${fmt(r.updated)}</td><td class="num">${fmt(r.removed_upstream)}</td><td>${r.run_url ? ext(r.run_url, 'log') : esc(r.workflow)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No runs recorded yet.</td></tr>'}</tbody></table></div>
      </section>
      <section class="chapter" id="ab-data">
        ${chapter('06', 'Open data', 'Versioned knowledge graph releases', 'Catalog metadata is released under CC0. Figures exported from this site are licensed CC BY 4.0: reuse them freely, with a citation (each export bar has a Cite button). Each resource keeps its own license, so check it before use.')}
        <div id="releaseChannels" class="release-channels"><p class="muted">Loading release history…</p></div>
        <p class="note">The files below are the current working build. For reproducible research, choose a stable release with a version, source commit and checksums.</p>
        <div class="layers">${[['knowledge-graph.jsonld.gz', 'Canonical graph · PROV-O / DCAT (gzip)'], ['api.json', 'Index of every data file'], ['releases.json', 'Release history'], ['catalog.json', 'All records'], ['catalog.csv', 'Spreadsheet'], ['languages.json', 'Language registry'], ['graph.json', 'Knowledge graph'], ['stats.json', 'Statistics']].map(([f, d], i) => `<a class="layer-card" href="data/${f}"><b>${f}</b><span>${d}</span><i>↓</i></a>`).join('')}</div>
        <p class="note"><a href="schema/v1/graph.schema.json">JSON Schema v1</a> · <a href="schema/v1/context.jsonld">JSON-LD context</a> · <a href="schema/v1/ontology.ttl">Ontology</a> · <a href="schema/v1/shapes.ttl">SHACL shapes</a> · <a href="https://github.com/${esc(CFG.repo)}/blob/main/docs/knowledge-graph.md">Schema and citation guide</a></p>
      </section>`;
    bindJump();
    registerFigure('method', { title: 'LangNepal: data collection, enrichment and provenance pipeline', name: 'lanepal-methodology', src: () => fromSvg($main.querySelector('.method-fig svg')) });
    $main.querySelector('#ab-method').addEventListener('click', (e) => {
      const k = e.target.closest('[data-export]')?.dataset.export;
      if (k === 'meth-caption') {
        const btn = e.target.closest('button');
        navigator.clipboard?.writeText(methodologyCaption()).then(() => { btn.textContent = 'Copied'; setTimeout(() => (btn.textContent = 'Copy caption'), 1500); }).catch(() => { btn.textContent = 'Select the caption below'; });
      }
    });
    fetch('data/releases.json').then(r => { if (!r.ok) throw new Error('Release index unavailable'); return r.json(); }).then(index => {
      const el = document.getElementById('releaseChannels'); if (!el) return;
      el.innerHTML = ['stable', 'nightly'].map(channel => {
        const releases = index.releases.filter(r => r.channel === channel).sort((a,b) => b.created_at.localeCompare(a.created_at));
        const latest = releases[0];
        return `<article class="release-channel"><span class="eyebrow">${channel === 'stable' ? 'Monthly · stable' : 'Nightly · prerelease'}</span><h3>${latest ? 'v' + esc(latest.version) : 'Awaiting first release'}</h3><p>${channel === 'stable' ? 'A fixed snapshot for citations and reproducible analysis.' : 'The latest successful data refresh, including unreviewed upstream changes.'}</p>${latest ? `<p class="small">Published ${esc(date(latest.created_at))} · schema ${esc(latest.schema_version)}</p><a class="btn" href="${safeUrl(latest.url)}">Downloads & release notes</a>` : `<p class="small muted">The release workflow will publish this channel when enabled on GitHub.</p>`}</article>`;
      }).join('') + `<p class="note"><a href="https://github.com/${esc(CFG.repo)}/releases">All published releases</a>. Stable snapshots use MAJOR.MINOR.PATCH; nightly snapshots add a dated prerelease suffix. No release files are replaced after publication.</p>`;
    }).catch(() => { const el = document.getElementById('releaseChannels'); if (el) el.innerHTML = '<p class="notice">Release history could not load. Current build downloads remain available below.</p>'; });
  }

  function notFound() {
    $main.innerHTML = pageHead({ eyebrow: '404', title: 'This page doesn’t exist', lead: 'It may have been moved, or the record was removed upstream.', extra: '<div class="row" style="margin-top:16px"><a class="btn btn-primary" href="#/">Home</a><a class="btn" href="#/catalog">Browse the catalog</a></div>' });
  }

  document.getElementById('menuBtn').addEventListener('click', (e) => {
    const nav = document.getElementById('nav');
    nav.classList.toggle('open');
    e.currentTarget.setAttribute('aria-expanded', nav.classList.contains('open'));
  });
  document.addEventListener('click', (e) => {
    const card = e.target.closest('.result[data-href], .rc[data-href]');
    if (card && !e.target.closest('a') && !window.getSelection().toString()) location.hash = card.dataset.href;
  });
  window.addEventListener('hashchange', route);
  load().then(route).catch((e) => { $main.innerHTML = `<p class="notice">Could not load the catalog: ${esc(e.message)}</p>`; });
})();
