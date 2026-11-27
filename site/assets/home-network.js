/* Homepage explorer: every displayed connection comes from graph.json. */
window.LanepalNetwork = (() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const colors = {language:'#b54d3e',dataset:'#398b91',model:'#6470b8',paper:'#cf963d'};
  function mount(root, graph, languages) {
    if (!root?.isConnected) return;
    const byId = new Map(graph.nodes.map(n => [n.id,n]));
    const byLanguage = new Map(languages.map(l => [l.code,[]]));
    for (const e of graph.links) if (e.kind === 'in_language' && byLanguage.has(e.target.slice(5))) byLanguage.get(e.target.slice(5)).push(e.source);
    const langEdges = graph.links.filter(e => e.kind === 'in_language');
    const relationEdges = graph.links.filter(e => ['trained_on','described_in','derived_from'].includes(e.kind));
    let selected = languages.some(l => l.code === 'npi') ? 'npi' : languages[0].code;
    let category = 'all';
    root.innerHTML = `<div class="network-toolbar"><label for="heroLanguage">Explore a language</label><select id="heroLanguage">${languages.map(l=>`<option value="${esc(l.code)}">${esc(l.name)}</option>`).join('')}</select></div><div class="network-filters" role="group" aria-label="Visible resource types">${[['all','All connections'],['dataset','Datasets'],['model','Models'],['paper','Papers']].map(([v,t])=>`<button type="button" data-kind="${v}" aria-pressed="${v==='all'}">${t}</button>`).join('')}</div><div class="network-stage"></div><div class="network-detail" aria-live="polite"></div><p class="network-note"></p>`;
    const select = root.querySelector('select'), stage = root.querySelector('.network-stage'), detail = root.querySelector('.network-detail');
    const anglePos = (angle,r) => ({x:340 + Math.cos(angle)*r,y:310+Math.sin(angle)*r});
    const languagePositions = new Map(languages.map((l,i)=>[l.code,anglePos(-Math.PI/2+i*Math.PI*2/languages.length,245)]));
    function render() {
      const language = languages.find(l=>l.code===selected);
      select.value=selected;
      const connected = [...new Set(byLanguage.get(selected))].map(id=>byId.get(id)).filter(n=>n&&['dataset','model','paper'].includes(n.kind));
      const counts = Object.fromEntries(['dataset','model','paper'].map(k=>[k,connected.filter(n=>n.kind===k).length]));
      const samples = [];
      for (const [ki,kind] of ['dataset','model','paper'].entries()) {
        if(category!=='all'&&category!==kind) continue;
        const candidates=connected.filter(n=>n.kind===kind).sort((a,b)=>(a.scope==='focused'?0:1)-(b.scope==='focused'?0:1)||(b.dl||0)-(a.dl||0)||a.label.localeCompare(b.label));
        const chosen=candidates.slice(0,category==='all'?6:12);
        chosen.forEach((n,i)=>{const angle=category==='all' ? -Math.PI/2+ki*2*Math.PI/3+(i-(chosen.length-1)/2)*.24 : -Math.PI/2+i*2*Math.PI/chosen.length; samples.push({...n,...anglePos(angle,125+(i%2)*35)});});
      }
      const positions=new Map(samples.map(n=>[n.id,n]));
      const curve=(a,b,cls='')=>`<path class="${cls}" d="M${a.x},${a.y} Q340,310 ${b.x},${b.y}"/>`;
      const sampleIds=new Set(samples.map(n=>n.id));
      const coEdges=langEdges.filter(e=>sampleIds.has(e.source)&&e.target!==`lang:${selected}`&&languagePositions.has(e.target.slice(5)));
      const linkedCodes=new Set(coEdges.map(e=>e.target.slice(5)));
      const semanticEdges=relationEdges.filter(e=>sampleIds.has(e.source)&&sampleIds.has(e.target));
      stage.innerHTML=`<svg class="language-network" viewBox="0 0 680 620" role="group" aria-label="Interactive research connections for ${esc(language.name)}"><title>${esc(language.name)}: languages and research connections</title><circle class="network-orbit" cx="340" cy="310" r="245"/><circle class="network-orbit inner" cx="340" cy="310" r="150"/><g class="network-links">${coEdges.map(e=>curve(positions.get(e.source),languagePositions.get(e.target.slice(5)))).join('')}${samples.map(n=>`<path class="primary-link" stroke="${colors[n.kind]}" d="M340,310 Q${340+(n.x-340)*.2},${n.y} ${n.x},${n.y}"/>`).join('')}${semanticEdges.map(e=>curve(positions.get(e.source),positions.get(e.target),'research-link')).join('')}</g><g>${languages.map((l,i)=>{const p=languagePositions.get(l.code),label=anglePos(-Math.PI/2+i*Math.PI*2/languages.length,270);const show=l.code===selected||linkedCodes.has(l.code)&&i%3===0||['npi','mai','new','bho','taj','kgg','sat'].includes(l.code);return `<g class="language-node ${l.code===selected?'selected':''}" role="button" tabindex="0" aria-label="Explore ${esc(l.name)}" aria-pressed="${l.code===selected}" data-language="${esc(l.code)}"><title>${esc(l.name)} · ${l.stats.focused_data} dedicated datasets</title><circle class="node-target" cx="${p.x}" cy="${p.y}" r="14"/><circle cx="${p.x}" cy="${p.y}" r="${l.code===selected?9:5+Math.min(5,Math.log2(1+l.stats.focused_data))}" fill="${l.stats.focused_data?colors.language:'#fffefa'}" stroke="${colors.language}"/><text class="${show?'visible-label':''}" x="${label.x}" y="${label.y}" text-anchor="${label.x<300?'end':label.x>380?'start':'middle'}">${esc(l.name.replace(/ \(.*\)/,''))}</text></g>`;}).join('')}</g><g>${samples.map(n=>`<g class="resource-node" role="button" tabindex="0" aria-label="Inspect ${esc(n.kind)}: ${esc(n.label)}" data-resource="${esc(n.id)}"><title>${esc(n.kind)} · ${esc(n.label)}</title><circle class="node-target" cx="${n.x}" cy="${n.y}" r="16"/><circle cx="${n.x}" cy="${n.y}" r="${n.kind==='paper'?7:9}" fill="${colors[n.kind]}"/><text x="${n.x}" y="${n.y+26}" text-anchor="middle">${esc(n.label.length>23?n.label.slice(0,21)+'…':n.label)}</text></g>`).join('')}</g><g class="network-center"><circle cx="340" cy="310" r="67"/><text x="340" y="302" text-anchor="middle" class="center-native">${esc(language.native)}</text><text x="340" y="330" text-anchor="middle">${esc(language.name.replace(/ \(.*\)/,''))}</text></g></svg>`;
      detail.innerHTML=`<div><span class="network-kicker">${esc(language.family)}</span><h3>${esc(language.name)}</h3><p>${counts.dataset.toLocaleString()} datasets · ${counts.model.toLocaleString()} models · ${counts.paper.toLocaleString()} papers</p></div><a href="#/catalog?lang=${esc(selected)}&scope=all">Browse resources</a>`;
      root.querySelector('.network-note').textContent=`Showing ${samples.length} of ${connected.length.toLocaleString()} linked records${category!=='all'?` (${category}s selected)`:''}; Nepal-focused resources first. Outer nodes: all ${languages.length} tracked languages. Paper language links are inherited from linked resources. Select a node to explore.`;
      if(!samples.length) detail.querySelector('p').textContent=`No ${category==='all'?'resources':category+'s'} linked in this catalog. Try another resource type or browse this language.`;
    }
    function activate(target) {
      const lang=target.closest('[data-language]'), resource=target.closest('[data-resource]');
      if(lang) { selected=lang.dataset.language; render(); select.focus(); }
      if(resource) { const n=byId.get(resource.dataset.resource); detail.innerHTML=`<div><span class="network-kicker">${esc(n.kind)}${n.year?' · '+esc(n.year):''}</span><h3>${esc(n.label)}</h3><p>${n.kind==='paper'?'Paper linked through catalog resources.':n.scope==='focused'?'Nepal-focused resource.':'Multilingual resource.'} Open the record for documentation and source evidence.</p></div><a href="#/record/${esc(n.f)}">Open record</a>`; }
    }
    select.addEventListener('change',()=>{selected=select.value;render();});
    root.querySelector('.network-filters').addEventListener('click',e=>{const b=e.target.closest('[data-kind]');if(!b)return;category=b.dataset.kind;root.querySelectorAll('[data-kind]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));render();});
    stage.addEventListener('click',e=>activate(e.target));
    stage.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();activate(e.target);}});
    render();
  }
  async function exportCoverage(languages,build) {
    await document.fonts.ready;
    const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=1640;
    const c=canvas.getContext('2d');c.fillStyle='#20384c';c.fillRect(0,0,1200,1640);
    c.fillStyle='#bfced9';c.font='500 22px Inter, sans-serif';c.fillText('LANGUAGE COVERAGE',56,72);c.textAlign='right';c.fillText(`${languages.length} in the registry`,1144,72);c.textAlign='left';
    c.fillStyle='#fff8e8';c.font='64px Georgia, serif';c.fillText('Whose language',56,165);c.fillText('becomes data?',56,234);
    const columns=4,gap=8,width=(1088-gap*3)/4,rows=Math.ceil(languages.length/columns),height=Math.min(96,1000/rows);
    languages.forEach((l,i)=>{const x=56+(i%columns)*(width+gap),y=292+Math.floor(i/columns)*(height+gap);c.fillStyle=l.stats.focused_data?'#e5bd7c':'#2e4659';c.fillRect(x,y,width,height);c.strokeStyle=l.stats.focused_data?'#e5bd7c':'#466070';c.strokeRect(x,y,width,height);c.fillStyle=l.stats.focused_data?'#182e3e':'#ced8de';c.font='20px Inter, sans-serif';const name=l.name;const words=name.split(' ');let line='',lines=[];for(const word of words){if(c.measureText(line+' '+word).width>width-24&&line){lines.push(line);line=word;}else line+=(line?' ':'')+word;}lines.push(line);lines.slice(0,2).forEach((t,j)=>c.fillText(t,x+12,y+26+j*23));c.font='500 23px Inter, sans-serif';c.fillText(l.stats.focused_data?l.stats.focused_data.toLocaleString():'—',x+12,y+height-14);});
    const end=292+rows*(height+gap)+28;c.fillStyle='#e5bd7c';c.fillRect(56,end,14,14);c.fillStyle='#d9e2e7';c.font='22px Inter, sans-serif';c.fillText('Dedicated datasets cataloged',84,end+16);c.fillText('— No dedicated dataset',660,end+16);
    const covered=languages.filter(l=>l.stats.focused_data>0).length;c.fillStyle='#fff8e8';c.font='25px Inter, sans-serif';c.fillText(`${covered} languages have dedicated datasets. ${languages.length-covered} have none recorded here.`,56,end+76);
    c.fillStyle='#bfced9';c.font='20px Inter, sans-serif';c.fillText(`Catalog snapshot · ${String(build.built_at).slice(0,10)} · Lanepal / CAIR-Nepal`,56,end+126);c.fillText('Missing records are not proof that no research exists.',56,end+161);
    return new Promise(resolve=>canvas.toBlob(blob=>{const link=document.createElement('a'),url=URL.createObjectURL(blob);link.href=url;link.download=`lanepal-language-coverage-${String(build.built_at).slice(0,10)}.png`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);resolve();},'image/png'));
  }

  return {mount,exportCoverage};
})();
