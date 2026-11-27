/* Homepage explorer: every displayed connection comes from graph.json. */
window.LanepalNetwork = (() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const colors = {language:'#b54d3e',dataset:'#398b91',model:'#6470b8',paper:'#cf963d'};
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
    c.fillStyle='#bfced9';c.font='20px Inter, sans-serif';c.fillText(`Catalog snapshot · ${String(build.built_at).slice(0,10)} · LangNepal / CAIR-Nepal`,56,end+126);c.fillText('Missing records are not proof that no research exists.',56,end+161);
    return new Promise(resolve=>canvas.toBlob(blob=>{const link=document.createElement('a'),url=URL.createObjectURL(blob);link.href=url;link.download=`lanepal-language-coverage-${String(build.built_at).slice(0,10)}.png`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);resolve();},'image/png'));
  }

  function background(graph,languages) {
    document.querySelector('.ambient-network')?.remove();
    const host=document.createElement('div');host.className='ambient-network';host.setAttribute('aria-hidden','true');
    const links=graph.links.filter(e=>e.kind==='in_language'&&e.target==='lang:npi');
    const ids=new Set(links.map(e=>e.source));
    const resources=['dataset','model','paper'].flatMap(kind=>graph.nodes.filter(n=>n.kind===kind&&ids.has(n.id)).sort((a,b)=>(b.dl||0)-(a.dl||0)).slice(0,7));
    const positions=new Map(languages.map((l,i)=>{const a=i/languages.length*Math.PI*2;return [`lang:${l.code}`,{x:400+Math.cos(a)*310,y:400+Math.sin(a)*310,kind:'language'}];}));
    resources.forEach((n,i)=>{const a=i/resources.length*Math.PI*2;positions.set(n.id,{x:400+Math.cos(a)*(140+i%3*28),y:400+Math.sin(a)*(140+i%3*28),kind:n.kind});});
    const resourceIds=new Set(resources.map(n=>n.id));
    const edges=graph.links.filter(e=>e.kind==='in_language'&&resourceIds.has(e.source)&&positions.has(e.target));
    host.innerHTML=`<svg viewBox="0 0 800 800" focusable="false"><g fill="none" stroke="#466d84" stroke-width="1">${edges.map(e=>{const a=positions.get(e.source),b=positions.get(e.target);return `<path d="M${a.x},${a.y} Q400,400 ${b.x},${b.y}"/>`;}).join('')}<circle cx="400" cy="400" r="310" stroke-dasharray="2 12"/></g>${[...positions.values()].map(n=>`<circle cx="${n.x}" cy="${n.y}" r="${n.kind==='language'?7:10}" fill="${colors[n.kind]}"/>`).join('')}</svg>`;
    document.body.prepend(host);
  }

  return {exportCoverage,background};
})();
