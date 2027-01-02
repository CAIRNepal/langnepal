/* Homepage explorer: every displayed connection comes from graph.json. */
window.LanepalNetwork = (() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const colors = {language:'#b54d3e',dataset:'#398b91',model:'#6470b8',paper:'#cf963d'};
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

  return {background};
})();
