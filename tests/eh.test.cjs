const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../sources/ehentai.js'),'utf8');
const EH='https://e-hentai.org',EX='https://exhentai.org',F='https://forums.e-hentai.org';
const ID='12345/abcdef1234';
const plain=x=>JSON.parse(JSON.stringify(x));
const err=(p,c)=>assert.rejects(p,e=>e.code===c);
const decode=s=>s.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'",'&nbsp;':' '}[x]));
// Small deterministic HTML/CSS fixture parser. Selectors are interpreted against
// real input markup, not mapped to canned results. No parser globals enter vm.
function parse(html) {
  const root={tag:'root',attrs:{},children:[],parent:null,start:0,end:html.length};
  const stack=[root]; const tokens=/<\/?([a-zA-Z][\w-]*)\b[^>]*>/g; let m;
  while((m=tokens.exec(html))) {
    const closing=m[0].startsWith('</'); const tag=m[1].toLowerCase();
    if(closing) { let i=stack.length-1; while(i>0 && stack[i].tag!==tag)i--; if(i) {while(stack.length>i){const n=stack.pop(); n.end=m.index; n.outerEnd=tokens.lastIndex;}} continue; }
    const attrs={}; const a=/([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    const rest=m[0].slice(m[1].length+1,-1); let v;
    while((v=a.exec(rest)))attrs[v[1]]=decode(v[2]??v[3]??v[4]??'');
    const n={tag,attrs,children:[],parent:stack.at(-1),start:tokens.lastIndex,end:tokens.lastIndex,outerEnd:tokens.lastIndex};
    n.parent.children.push(n);
    if(!['img','input','br','hr','meta','link'].includes(tag) && !m[0].endsWith('/>'))stack.push(n);
  }
  while(stack.length>1)stack.pop().end=html.length;
  return root;
}
function selectHtml(html,selector) {
  assert.equal(typeof html,'string');
  assert.doesNotMatch(html,/^\s*<(?:td|th|tr)\b/i,'host html.parse needs a table wrapper, not a bare table fragment');
  const root=parse(html); const all=[];
  function visit(n){for(const c of n.children){all.push(c);visit(c);}}visit(root);
  function simple(n,s) {
    const attrs=[];
    s=s.replace(/\[([\w-]+)(?:(\^?=)["']?([^\]"']*)["']?)?\]/g,(_,k,op,v)=>{attrs.push([k,op,v]);return '';});
    const tag=/^[\w-]+/.exec(s)?.[0]; if(tag && n.tag!==tag)return false;
    for(const m of s.matchAll(/([.#])([\w-]+)/g))if(m[1]==='#'?n.attrs.id!==m[2]:!(n.attrs.class||'').split(/\s+/).includes(m[2]))return false;
    return attrs.every(([k,op,v])=>Object.hasOwn(n.attrs,k) && (!op || (op==='='?n.attrs[k]===v:n.attrs[k].startsWith(v))));
  }
  function match(n,parts,i) {
    if(i<0)return true; if(!n || !simple(n,parts[i]))return false;
    if(i===0)return true;
    if(parts[i-1]==='>')return match(n.parent,parts,i-2);
    for(let p=n.parent;p;p=p.parent)if(match(p,parts,i-1))return true;
    return false;
  }
  const groups=selector.split(',').map(s=>s.trim().replace(/>/g,' > ').split(/\s+/));
  return all.filter(n=>groups.some(p=>match(n,p,p.length-1))).map(n=>{
    const inner=html.slice(n.start,n.end);
    return {html:inner,text:decode(inner.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'').replace(/<br\s*\/?>/gi,'\n').replace(/<[^>]+>/g,'')),attributes:n.attrs};
  });
}
function load(handler=()=>detail(),options={}) {
  let source,initializing=true;
  const requests=[],selectors=[],values={domain:EH,...options.values};
  const storage=options.storage||new Map(),secrets=new Map();
  const jar=options.jar||new Map();
  const guard=()=>assert.equal(initializing,false,'no module-scope host I/O');
  class HostError extends Error{constructor(code,message){super(message);this.code=code;}}
  const store=map=>({async get(k){guard();return map.get(k)??null;},async set(k,v){guard();map.set(k,plain(v));},async remove(k){guard();map.delete(k);}});
  const context=vm.createContext({defineSource(s){assert.equal(source,undefined);source=s;},oho:{Error:HostError,
    settings:{async get(k){guard();return Object.hasOwn(values,k)?values[k]:source.settings.find(s=>s.key===k)?.default??null;}},
    storage:store(storage),secrets:store(secrets),
    cookies:{async get(url){guard();return plain(jar.get(new URL(url).origin)||[]);},async set(url,cs){guard();const base=new URL(url).origin;const old=jar.get(base)||[];jar.set(base,[...old.filter(c=>!cs.some(x=>x.name===c.name)),...plain(cs)]);},async clear(){guard();jar.clear();}},
    webview:{async open(args){guard();if(options.webError)throw new HostError(options.webError,'closed');return options.webAuth||{cookies:[]};}},
    html:{async select(html,css){guard();selectors.push(css);return selectHtml(html,css);}},
    crypto:{async encode(s,enc='utf8'){guard();return new Uint8Array(Buffer.from(s,enc));},async decode(b,enc='utf8'){guard();return Buffer.from(b).toString(enc);},async md5(b){guard();return new Uint8Array(crypto.createHash('md5').update(b).digest());}},
    http:{async request(r){guard();requests.push(plain(r));const result=await handler(new URL(r.url),r,{jar,storage});if(result?.status)return result;return {status:200,body:result,url:r.url};}},
  }});
  vm.runInContext(code,context,{timeout:2000}); initializing=false;
  for(const name of ['URL','DOMParser','TextDecoder','atob','fetch','require','Buffer'])assert.equal(vm.runInContext('typeof '+name,context),'undefined');
  return {source,requests,selectors,values,jar,storage,context};
}
function detail({count=240,title='English title',fav='none',extra=''}={}) {
  const favorite=fav==='unknown'?'':fav==='none'?'<a id="favoritelink">Add to Favorites</a>':fav==='unsure'?'<a id="favoritelink">Edit Favorites</a>':`<div id="fav"><span style="background-position:0px -${2+19*Number(fav)}px"></span></div><a id="favoritelink">Edit Favorites</a>`;
  return `<h1 id="gn">${title}</h1><h1 id="gj">日本語副題</h1><div id="gd1"><div style="background: url(https://ehgt.org/c.jpg)"></div></div><div id="gdc"><div class="cs">Manga</div></div><div id="gdn"><a>Uploader</a></div><div id="rating_label">Average: 4.25</div><span id="rating_count">17</span><div id="gdd"><table><tbody><tr><td class="gdt1">Posted:</td><td class="gdt2">2026-01-02 12:34</td></tr><tr><td class="gdt1">Length:</td><td class="gdt2">${count} pages</td></tr><tr><td class="gdt1">Language:</td><td class="gdt2">English TR</td></tr><tr><td class="gdt1">Favorited:</td><td class="gdt2" id="favcount">19 times</td></tr><tr><td class="gdt1">Parent:</td><td class="gdt2">None</td></tr><tr><td class="gdt1">Visible:</td><td class="gdt2">Yes</td></tr></tbody></table></div><div id="taglist"><a id="ta_female:big_breasts">big breasts</a><a title="language:english">english</a><a title="artist:alice">alice</a></div>${favorite}${extra}`;
}
function list(layout='gltc',base=EH,next=null) {
  const content=`<a href="${base}/g/${ID}/"><div class="glink">List title</div></a><img src="data:stub" data-src="https://ehgt.org/cover.jpg"><div class="ir" style="background-position:-16px -21px"></div><div title="female:big breasts">big breasts</div><div title="artist:alice">alice</div><div title="artist:bob">bob</div><div id="posted_12345">2026-01-02 12:34</div>`;
  const row=layout==='gl1t'?`<div class="gl1t">${content}</div>`:`<table class="itg ${layout}"><tbody><tr><th>header</th></tr><tr><td>${content}</td></tr></tbody></table>`;
  return row+(next?`<a id="dnext" href="${next.replace(/&/g,'&amp;')}">Next</a>`:'');
}
function thumbs({layout='gdtm',start=0,count=2,pages=[0,1],base=EH}={}) {
  const direct=layout==='gt100'||layout==='gt200';
  let html=`<div id="gdt"${direct?` class="${layout}"`:''}>`;
  for(let i=start;i<start+count;i++) {
    const a=`${base}/s/key${i}/${12345}-${i+1}`;
    const image=layout==='gdtl'?'<img src="https://ehgt.org/thumb.jpg">':`<div style="width:100px;height:150px;background:transparent url(https://sprite.hath.network/s.jpg) -${i*100}px -20px"></div>`;
    html+=direct?`<a href="${a}">${image}</a>`:layout==='gdtm'?`<div class="gdtm"><div style="width:100px;height:150px;background:transparent url(https://sprite.hath.network/s.jpg) -${i*100}px -20px"><a href="${a}">page</a></div></div>`:`<div class="${layout}"><a href="${a}">${image}</a></div>`;
  }
  return html+'</div><table class="ptb"><tbody><tr>'+pages.map(p=>`<td><a href="${base}/g/${ID}/?p=${p}">${p+1}</a></td>`).join('')+'</tr></tbody></table>';
}
const forum=(uid='7')=>`<div id="userlinks"><p class="home"><b><a href="index.php?showuser=${uid}">Test account</a></b></p></div>`;
const site=()=>'<div id="nb">nav</div><div id="searchbox">search</div>';
const creds=()=>({ipb_member_id:'7',ipb_pass_hash:'hash'});
const authHandler=(url)=>url.origin===F?forum():site();

test('manifest and source contract, no forbidden capabilities or globals',()=>{
  const {source}=load(); assert.equal(JSON.parse(code.match(/@oho-source\s*([\s\S]*?)\*\//)[1]).id,'ehentai');
  assert.equal(source.readingMode,'gallery');assert.equal(source.tagSystem,'ehtag');
  assert.deepEqual(plain(source.pagination),{search:'cursor',getList:'cursor',getFavoriteComics:'cursor'});
  for(const h of ['getChapters','getChapter','sendComment','rateComic','createFavoriteFolder'])assert.equal(source[h],undefined);
  for(const key of Object.keys(creds()).concat(['igneous','star']))assert.equal(source.settings.find(s=>s.key===key).secret,true);
  assert.doesNotMatch(code,/\beval\s*\(|\bFunction\s*\(/);
});
test('strict direct input and canonical IDs, no pure gid guessing',async()=>{
  const {source,requests}=load();
  for(const input of [ID,EH+'/g/'+ID+'/',EX+'/g/'+ID])assert.deepEqual(plain(await source.resolveInput({input})),{comicId:ID});
  for(const input of ['12345','http://e-hentai.org/g/'+ID,'https://x@e-hentai.org/g/'+ID,EH+'/g/'+ID+'/extra',EH+'/g/'+ID+'/?x=1','https://e-hentai.org.evil/g/'+ID,EH+'/g/12345/no-token',EX+':443/g/'+ID])assert.equal(await source.resolveInput({input}),null);
  assert.equal(requests.length,0);
});
for(const layout of ['gltc','glte','gltm','gl1t'])test('list HTML layout '+layout,async()=>{
  const {source,selectors}=load(()=>list(layout,EX));const page=await source.search({query:'test',cursor:null});
  assert.equal(page.items.length,1);const c=page.items[0];assert.equal(c.id,ID);assert.equal(c.title,'List title');assert.equal(c.coverUrl,'https://ehgt.org/cover.jpg');assert.equal(c.rating.value,3.5);assert.equal(c.tags[0].translation.namespace,'female');assert.equal(c.badge,null);assert.equal(page.nextCursor,null);assert.equal(page.totalPages,undefined);assert.ok(selectors.includes('table.itg > tbody > tr, div.gl1t'));
  assert.equal(c.listSubtitleTagGroup,'artist');assert.equal(c.subtitle,undefined);assert.equal(c.tags.filter(t=>t.group===c.listSubtitleTagGroup).map(t=>t.name).join('、'),'alice、bob');assert.equal(c.footer,'2026-01-02 12:34');
  const missing=load(()=>list(layout).replaceAll(/<div title="artist:[^"]+">[^<]*<\/div>/g,'').replace('<div id="posted_12345">2026-01-02 12:34</div>',''));
  const absent=(await missing.source.search({query:'test'})).items[0];assert.equal(absent.listSubtitleTagGroup,'artist');assert.equal(absent.tags.some(t=>t.group==='artist'),false);assert.equal(absent.subtitle,undefined);assert.equal(absent.footer,null);
  const language=load(()=>list(layout,EX).replace('big breasts</div>','big breasts</div><div title="language:chinese">chinese</div>'));
  const item=(await language.source.search({query:'test',cursor:null})).items[0];
  assert.deepEqual(plain(item.badge),{text:'chinese',tagGroup:'language'});
  assert.equal(item.tags.find(t=>t.group==='language').name,'chinese');
});
test('category bitmap selects exact site exclusion bits, empty distinct from default',async()=>{
  const {source,requests}=load(()=>list());
  const bits={Misc:1,Doujinshi:2,Manga:4,ArtistCG:8,GameCG:16,ImageSet:32,Cosplay:64,AsianPorn:128,NonH:256,Western:512};
  for(const [cat,bit] of Object.entries(bits)){await source.search({query:'',filters:{categories:[cat]}});assert.equal(new URL(requests.at(-1).url).searchParams.get('f_cats'),String(1023-bit));}
  await source.search({query:''});assert.equal(new URL(requests.at(-1).url).searchParams.get('f_cats'),'0');
  await source.search({query:'',filters:{categories:[]}});assert.equal(new URL(requests.at(-1).url).searchParams.get('f_cats'),'1023');
  await err(source.search({query:'',filters:{categories:'[1]'}}),'invalidData');
});
test('language quoted EH syntax, existing namespace preserved, minimum zero retained',async()=>{
  const {source,requests}=load(()=>list());
  await source.search({query:'a & b',filters:{language:'chinese',minRating:'0'}});
  let p=new URL(requests.at(-1).url).searchParams;assert.equal(p.get('f_search'),'a & b language:"chinese$"');assert.equal(p.get('f_srdd'),'0');assert.equal(p.get('f_sr'),'on');
  await source.search({query:'language:"english$" foo',filters:{language:'japanese'}});p=new URL(requests.at(-1).url).searchParams;assert.equal(p.get('f_search'),'language:"english$" foo');assert.equal(p.has('f_srdd'),false);
});
test('search cursor binds query filters domain; rejects arbitrary endpoint/cross-site/cookies',async()=>{
  const next=EH+'/?f_search=test&f_cats=0&next=123';
  const {source,requests,values}=load(u=>list('gltc',EH,u.searchParams.has('next')?null:next));const p=await source.search({query:'test'});assert.ok(p.nextCursor);
  await source.search({query:'test',cursor:p.nextCursor});
  for(const args of [{query:'other'},{query:'test',filters:{categories:[]}}])await err(source.search({...args,cursor:p.nextCursor}),'invalidData');
  values.domain=EX;await err(source.search({query:'test',cursor:p.nextCursor}),'invalidData');values.domain=EH;
  for(const url of ['https://evil.test/?f_search=test&f_cats=0',EH+'/gallerypopups.php?f_search=test&f_cats=0',EH+'/?f_search=test&f_cats=0&act=addfav','https://u:p@e-hentai.org/?f_search=test&f_cats=0',EH+'/?f_search=test&f_cats=0&next=1&next=2']){
    const t=JSON.parse(p.nextCursor);t.url=url;const n=requests.length;await err(source.search({query:'test',cursor:JSON.stringify(t)}),'invalidData');assert.equal(requests.length,n);
  }
});
test('popular is fixed single-page; latest and watched bind continuation cursors',async()=>{
  for(const kind of ['latest','popular','watched']){
    const path=kind==='latest'?'/':'/'+kind;const next=EH+path+'?f_search=&f_cats=0&next=2';
    const jar=new Map([[EH,Object.entries(creds()).map(([name,value])=>({name,value}))]]);
    const {source}=load(()=>list('gl1t',EH,next),{jar});const p=await source.getList({target:{kind}});
    if(kind==='popular') {
      assert.equal(p.items.length,1);assert.equal(p.singlePage,true);assert.equal(p.nextCursor,null);
      for(const key of ['prevCursor','position','seek'])assert.equal(p[key],undefined);
      await err(source.getList({target:{kind},cursor:'unexpected'}),'invalidData');
      await err(source.getList({target:{kind},seek:{}}),'invalidData');
      continue;
    }
    assert.ok(p.nextCursor);
    await err(source.getList({target:{kind:kind==='latest'?'popular':'latest'},cursor:p.nextCursor}),'invalidData');
  }
});
test('rank uses real pagination, no fake max200; EX context stays canonical',async()=>{
  const {source,requests}=load(url=>list('gltc',EH).replace('<div class="glink">',`<div class="cn">${url.searchParams.get('p')?'Manga':'Cosplay'}</div><div title="language:english">english</div><div class="glink">`)+ (url.searchParams.get('p')?'':`<table class="ptt"><tr><td><a href="${EH}/toplist.php?tl=15&amp;p=1">2</a></td></tr></table>`),{values:{domain:EX}});
  const a=await source.getList({target:{kind:'ranking',period:'15'}});assert.equal(a.items[0].id,ID);assert.ok(a.nextCursor);const b=await source.getList({target:{kind:'ranking',period:'15'},cursor:a.nextCursor});assert.equal(b.nextCursor,null);assert.equal(new URL(requests.at(-1).url).origin,EH);assert.equal(b.totalPages,undefined);
  const target={kind:'ranking',period:'15'},filters={categories:['Manga']};
  const first=await source.getList({target,filters});assert.equal(first.items.length,0);assert.ok(first.nextCursor,'filtered empty pages must preserve pagination');
  const second=await source.getList({target,filters,cursor:first.nextCursor});assert.equal(second.items.length,1);assert.equal(second.nextCursor,null);
  await err(source.getList({target,filters:{categories:['Cosplay']},cursor:first.nextCursor}),'invalidData');
  for(const filters of [{categories:[]},{minRating:'4'},{language:'chinese'}])assert.equal((await source.getList({target,filters})).items.length,0);
  assert.equal((await source.getList({target,filters:{categories:['Cosplay'],minRating:'3',language:'english'}})).items.length,1);
});
test('detail metadata raw tags namespace identities and unknown timezone retained',async()=>{
  const {source}=load();const d=await source.getComic({comicId:ID});assert.equal(d.title,'English title');assert.equal(d.subtitle,'日本語副題');assert.deepEqual(plain(d.rating),{value:4.25,max:5,count:17});assert.equal(d.readingMode,'gallery');
  assert.deepEqual(plain(d.tags[0]),{kind:'genre',group:'female',name:'big breasts',searchQuery:'female:"big breasts$"',translation:{namespace:'female',name:'big breasts'}});
  assert.deepEqual(plain(d.badge),{text:'english',tagGroup:'language'});
  assert.equal(d.tags.find(t=>t.group==='language').searchQuery,'language:"english$"');
  assert.equal(d.tags.find(t=>t.group==='上传者').translation,undefined);assert.equal(d.tags.find(t=>t.group==='分类').translation,undefined);assert.equal(d.description,null);assert.equal(d.updatedAt,undefined);
  assert.deepEqual(plain(d.tags.filter(t=>t.kind==='metadata')),[
    {kind:'metadata',group:'时间',name:'2026-01-02 12:34'},
    {kind:'metadata',group:'页数',name:'240 pages'},
    {kind:'metadata',group:'收藏',name:'19 times'},
  ]);
  assert.equal(d.tags.filter(t=>t.group==='language').length,1);
  assert.equal(d.tags.some(t=>['None','Yes'].includes(t.name)),false);
  assert.equal(d.tags.find(t=>t.group==='artist').name,'alice');
  for(const html of [detail().replace('日本語副題','English title'),detail().replace('<h1 id="gj">日本語副題</h1>','')])assert.equal((await load(()=>html).source.getComic({comicId:ID})).subtitle,null);
  const noLanguage=await load(()=>detail().replace('<a title="language:english">english</a>','')).source.getComic({comicId:ID});
  assert.deepEqual(plain(noLanguage.tags.find(t=>t.group==='language')),{kind:'genre',group:'language',name:'English TR'});
});
test('title cannot be empty, no fabricated page count',async()=>{
  await err(load(()=>detail({title:''})).source.getComic({comicId:ID}),'invalidData');
  await err(load(()=>'<h1 id="gn">Title</h1>').source.getGallery({comicId:ID}),'invalidData');
});
test('long gallery rebuild is O(1) HTTP, page IDs restart-safe',async()=>{
  const a=load(()=>detail({count:4000}));const g=await a.source.getGallery({comicId:ID});assert.equal(g.pages.length,4000);assert.equal(g.pages[3999].id,'4000');assert.equal(a.requests.length,1);
  const b=load(()=>detail({count:4000}));assert.deepEqual(plain(await b.source.getGallery({comicId:ID})),plain(g));
});
for(const layout of ['gdtm','gdtl','gt100','gt200'])test('thumbnail '+layout+' first and subsequent indices/crop',async()=>{
  const {source}=load(url=>thumbs({layout,start:url.searchParams.get('p')?2:0}));const a=await source.getThumbnails({comicId:ID});assert.equal(a.items[0].pageIndex,0);assert.ok(a.nextCursor);const b=await source.getThumbnails({comicId:ID,cursor:a.nextCursor});assert.equal(b.items[0].pageIndex,2);assert.equal(b.items[0].id,'3');assert.equal(b.nextCursor,null);
  if(layout==='gdtl')assert.equal(b.items[0].image.crop,undefined);else {
    assert.deepEqual(plain(b.items[0].image.crop),{x:200,y:20,width:100,height:150});
    for(const position of ['0','0px','-0px']) {
      const zero=load(()=>thumbs({layout}).replaceAll('-20px',position));
      const crop=(await zero.source.getThumbnails({comicId:ID})).items[0].image.crop;
      // JSON stringify erases -0, while the native bridge can preserve it as a double.
      assert.equal(crop.x,0);assert.equal(crop.y,0);
      assert.equal(Object.is(crop.x,-0),false);assert.equal(Object.is(crop.y,-0),false);
    }
  }
});
test('thumbnail pageIndex derives image link not DOM index, pagination context locked',async()=>{
  const {source}=load(()=>thumbs({start:19,count:1,pages:[]}));const a=await source.getThumbnails({comicId:ID});assert.equal(a.items[0].pageIndex,19);assert.equal(a.items[0].id,'20');assert.equal(a.nextCursor,null);
  const {source:s}=load(()=>thumbs());const b=await s.getThumbnails({comicId:ID});await err(s.getThumbnails({comicId:'55555/abcdef1234',cursor:b.nextCursor}),'invalidData');
  await err(load(()=>'<div id="gdt" class="unknown"></div>').source.getThumbnails({comicId:ID}),'invalidData');
});
function readerHandler({mpv=false,api,showScript}={}) {
  return (url,r)=>{
    if(url.pathname==='/api.php')return api?api(r):mpv?{i:'https://hath.network/image.jpg',s:'next-mpv'}:{i3:'<img id="img" src="https://hath.network/image.jpg" style="x">',i6:'<a onclick="nl(\'next-nl\')">reload</a>'};
    if(url.pathname.startsWith('/s/'))return `<script>${showScript||(mpv?'var mpvkey="mpv"; var imagelist=[{"k":"m0"},{"k":"m1"},{"k":"m2"},{"k":"m3"}];':'var showkey="show";')}</script>`;
    return thumbs({start:url.searchParams.get('p')?2:0,base:url.origin});
  };
}
test('showpage uses per-page imgkey, one-based page; nl alternate and no final URL cache',async()=>{
  const {source,requests}=load(readerHandler());const args={comicId:ID,pageIndex:3,page:{id:'4'}};const image=await source.resolveImage(args);assert.equal(image.url,'https://hath.network/image.jpg');assert.equal(image.retryContext.nl,'next-nl');const req=requests.find(r=>r.body?.method==='showpage');assert.equal(req.body.imgkey,'key3');assert.equal(req.body.page,4);assert.equal(req.body.showkey,'show');assert.equal(req.body.gid,12345);
  await source.onImageError({...args,request:image,attempt:1});assert.equal(requests.at(-1).body.nl,'next-nl');assert.equal(requests.filter(r=>r.url.includes('/s/')).length,1);assert.equal(requests.filter(r=>r.url.includes('?p=1')).length,1);
  await source.resolveImage(args);assert.equal(requests.filter(r=>r.body?.method==='showpage').length,3);
});
test('MPV imagelist JSON parser and imagedispatch work after runtime reload',async()=>{
  for(let i=0;i<2;i++){const {source,requests}=load(readerHandler({mpv:true}));const r=await source.resolveImage({comicId:ID,pageIndex:2,page:{id:'3'}});assert.equal(r.retryContext.nl,'next-mpv');assert.equal(requests.at(-1).body.method,'imagedispatch');assert.equal(requests.at(-1).body.imgkey,'m2');assert.equal(requests.at(-1).body.mpvkey,'mpv');assert.equal(requests.filter(r=>r.url.includes('?p=')).length,0);}
});
test('singleflight key/thumbnail batch bounded and cookie/domain scoped',async()=>{
  const {source,requests,jar,values}=load(readerHandler());const args={comicId:ID,pageIndex:0,page:{id:'1'}};
  await Promise.all([source.resolveImage(args),source.resolveImage(args)]);assert.equal(requests.filter(r=>r.url.includes('/s/')).length,1);
  jar.set(EH,[{name:'ipb_member_id',value:'new'}]);await source.resolveImage(args);assert.equal(requests.filter(r=>r.url.includes('/s/')).length,2);
  values.domain=EX;await source.resolveImage(args);assert.equal(new URL(requests.at(-1).url).origin,EX);
});
test('no nl no retry, mismatched context and attempt cap rejected',async()=>{
  const {source,requests}=load(readerHandler({api:()=>({i3:'<img src="https://hath.network/a.jpg">'})}));const args={comicId:ID,pageIndex:0,page:{id:'1'}};const image=await source.resolveImage(args);const n=requests.length;
  assert.equal(await source.onImageError({...args,request:image,attempt:1}),null);
  assert.equal(await source.onImageError({...args,request:{retryContext:{comicId:ID,pageIndex:1,nl:'a'}},attempt:1}),null);
  assert.equal(await source.onImageError({...args,request:{retryContext:{comicId:ID,pageIndex:0,nl:'a'}},attempt:4}),null);assert.equal(requests.length,n);
});
test('inline scripts cannot execute; invalid JSON fails, escaped strings parsed',async()=>{
  const args={comicId:ID,pageIndex:0,page:{id:'1'}};
  const bad=load(readerHandler({showScript:'var mpvkey="m"; var imagelist=[{k: (globalThis.pwned=true)}];'}));await err(bad.source.resolveImage(args),'invalidData');assert.equal(bad.context.pwned,undefined);
  const good=load(readerHandler({showScript:'var showkey="a\\u0062\\x63";'}));await good.source.resolveImage(args);assert.equal(good.requests.at(-1).body.showkey,'abc');
});
test('changed thumbnail batch size cannot silently map wrong original page',async()=>{
  const handler=readerHandler();const {source}=load((u,r)=>u.searchParams.has('p')?thumbs({start:100,count:1,pages:[]}):handler(u,r));await err(source.resolveImage({comicId:ID,pageIndex:3,page:{id:'4'}}),'invalidData');
});
for(const [body,status,c] of [['Your IP has been banned',200,'ipBanned'],['Just a moment cf-chl-x',200,'verificationRequired'],['Please log in',200,'loginRequired'],['sadpanda',200,'permissionDenied'],['Image viewing limit exceeded',200,'quotaExceeded'],['',200,'permissionDenied'],['server',500,'requestFailed'],['missing',404,'notFound'],['forbidden',403,'permissionDenied']])test('read failure '+c+' '+status,async()=>{
  await err(load(()=>({status,body})).source.getComic({comicId:ID}),c);
});
test('API permission/quota/unsafe images never become body images',async()=>{
  const args={comicId:ID,pageIndex:0,page:{id:'1'}};
  for(const [api,c] of [[{error:'Invalid key'},'loginRequired'],[{error:'Access denied'},'permissionDenied'],[{i3:'<img src="https://ehgt.org/509.gif">'},'quotaExceeded'],[{i3:'<img src="https://ehgt.org/g/sadpanda.jpg">'},'permissionDenied'],[{i3:'<img src="http://images.test/a.jpg">'},'invalidData'],[{i3:'<img src="https://a@images.test/a.jpg">'},'invalidData'],[{},'invalidData']])await err(load(readerHandler({api:()=>api})).source.resolveImage(args),c);
});
test('image/cover HTTPS arbitrary H@H host allowed, unsafeHost not fabricated',async()=>{
  const {source}=load();const r=await source.resolveCover({url:'https://s.exhentai.org/x.jpg'});assert.equal(r.url,'https://ehgt.org/x.jpg');assert.equal(r.headers.Referer,EH+'/');assert.equal(r.unsafeHost,undefined);
  for(const url of ['http://ehgt.org/a','https://u@ehgt.org/a','https://evil.test\\@ehgt.org/a'])await err(source.resolveCover({url}),'invalidData');
});
test('comments pure text stable unique, hc=1 only once, later pages no HTTP',async()=>{
  const html='<div class="c1"><div class="c3">Posted on 02 January 2026, 12:00 by <a>Alice</a></div><div class="c6"><b>Hello</b> &amp; <a href="https://x">world</a><script>bad()</script></div><a id="comment_vote_up_42"></a></div>';
  const {source,requests,selectors}=load(()=>html);const a=await source.getComments({comicId:ID,page:1});assert.equal(a.items[0].content,'Hello & world');assert.equal(a.items[0].author,'Alice');assert.equal(a.items[0].timeText,'02 January 2026, 12:00');assert.equal(a.items[0].createdAt,undefined);assert.equal(new URL(requests[0].url).searchParams.get('hc'),'1');assert.ok(selectors.includes('body'));
  assert.deepEqual(plain(await source.getComments({comicId:ID,page:2})),{items:[],totalPages:1});assert.equal(requests.length,1);assert.equal((await source.getComments({comicId:ID,page:1})).items[0].id,a.items[0].id);
});
test('favorites folder links map actual favcat incl zero, all is read-only',async()=>{
  const {source}=load(()=>'<a href="/favorites.php?favcat=8">Eighth</a><a href="/favorites.php?favcat=0">Zero</a><a href="https://evil.test/favorites.php?favcat=1">evil</a>');const folders=await source.getFavoriteFolders();assert.equal(folders.length,11);assert.deepEqual(plain(folders[0].capabilities),[]);assert.equal(folders.find(f=>f.id==='0').name,'Zero');assert.equal(folders.find(f=>f.id==='8').name,'Eighth');assert.deepEqual(plain(folders.find(f=>f.id==='0').capabilities),['add','remove']);
  await err(source.setFavorite({comicId:ID,folderId:'all'}),'invalidData');
});
test('favorite cursor folder binding malicious URL rejected',async()=>{
  const {source}=load(u=>list('gltm',EH,u.searchParams.has('next')?null:EH+'/favorites.php?favcat=0&next=123'));const a=await source.getFavoriteComics({folderId:'0'});assert.ok(a.nextCursor);await err(source.getFavoriteComics({folderId:'1',cursor:a.nextCursor}),'invalidData');await source.getFavoriteComics({folderId:'0',cursor:a.nextCursor});
});
for(const [fav,isFavorited,folders] of [['none',false,[]],['0',true,['0']],['9',true,['9']],['unknown',null,null],['unsure',true,null]])test('favorite state '+fav,async()=>{
  const {source}=load(()=>detail({fav}));const a=(await source.getFavoriteStates({comicIds:[ID]}))[0];assert.equal(a.comicId,ID);assert.equal(a.isFavorited,isFavorited);assert.deepEqual(plain(a.folderIds),folders);
});
test('favorite batches limit input and drain all started requests on failure',async()=>{
  let active=0,peak=0,done=0;
  const {source}=load(async url=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));active--;done++;return url.pathname.includes('/1/')?{status:500,body:'failure'}:detail();});
  await err(source.getFavoriteStates({comicIds:['1/abcdef1234','2/abcdef1234','3/abcdef1234','4/abcdef1234']}),'requestFailed');assert.equal(done,4);assert.equal(active,0);assert.ok(peak<=4);
  await err(source.getFavoriteStates({comicIds:Array.from({length:5},(_,i)=>(i+1)+'/abcdef1234')}),'invalidData');
});
for(const [before,target] of [['none','0'],['2','0'],['0',null]])test('favorite explicit target '+before+' -> '+target,async()=>{
  let fav=before;const {source,requests}=load((u,r)=>{if(r.method==='POST'){assert.match(u.pathname,/gallerypopups/);assert.equal(u.searchParams.get('act'),'addfav');assert.equal(u.searchParams.get('t'),'abcdef1234');assert.match(r.body,new RegExp('^favcat='+(target===null?'favdel':target)+'&'));fav=target===null?'none':target;return '<html>200 not a success signal</html>';}return detail({fav});});
  assert.equal(await source.setFavorite({comicId:ID,folderId:target}),null);assert.equal(requests.filter(r=>r.method==='POST').length,1);assert.equal(requests.filter(r=>!r.method).length,2);
});
test('favorite same target/remove absent no-op; unknown no write',async()=>{
  for(const [fav,target] of [['0','0'],['none',null],['unknown','0']]){const {source,requests}=load(()=>detail({fav}));if(fav==='unknown')await err(source.setFavorite({comicId:ID,folderId:target}),'stateUnknown');else await source.setFavorite({comicId:ID,folderId:target});assert.equal(requests.filter(r=>r.method==='POST').length,0);}
});
test('favorite HTTP200 arbitrary HTML not success; post-read confirms and never replays',async()=>{
  for(const disconnected of [false,true]){const {source,requests}=load((u,r)=>{if(r.method==='POST'){if(disconnected)throw Object.assign(new Error('disconnected'),{code:'networkError'});return '<html>OK?</html>';}return detail({fav:'none'});});await err(source.setFavorite({comicId:ID,folderId:'0'}),'outcomeUnknown');assert.equal(requests.filter(r=>r.method==='POST').length,1);}
});
test('favorite uncertain write acknowledged only by fresh state, not replayed',async()=>{
  let fav='none';const {source,requests}=load((u,r)=>{if(r.method==='POST'){fav='0';throw Object.assign(new Error('timeout'),{code:'timeout'});}return detail({fav});});await source.setFavorite({comicId:ID,folderId:'0'});assert.equal(requests.length,3);
});
test('cookie login validates forum uid and EH/EX access with host-only secure cookies',async()=>{
  const {source,jar,storage}=load(authHandler);await source.onAction({key:'cookieLogin',values:creds()});assert.equal(storage.get('authStatus').uid,'7');assert.equal(storage.get('authStatus').ex,true);
  for(const base of [EH,EX,F])for(const c of jar.get(base)){assert.equal(c.domain,undefined);assert.equal(c.secure,true);assert.equal(c.httpOnly,true);assert.equal(c.path,'/');}
});
test('EX denied cannot erase successful EH identity',async()=>{
  const {source,storage}=load(u=>u.origin===EX?'sadpanda':authHandler(u));await source.onAction({key:'cookieLogin',values:creds()});assert.equal(storage.get('authStatus').uid,'7');assert.equal(storage.get('authStatus').eh,true);assert.equal(storage.get('authStatus').ex,false);assert.match(storage.get('authStatus').error,/EX/);
});
test('candidate failure rolls back old cookies/status/UA; stale identity is not accepted',async()=>{
  const jar=new Map([[EH,[{name:'old',value:'session'}]],[EX,[{name:'igneous',value:'old'}]]]);const storage=new Map([['authUA','old UA'],['authStatus',{account:'old',uid:'9',eh:true,ex:true}]]);
  const {source}=load(u=>u.origin===F?forum('9'):site(),{values:creds(),jar,storage});const old=plain([...jar]);await err(source.onAction({key:'cookieLogin',values:creds()}),'loginRequired');assert.deepEqual(plain([...jar]).filter(([,v])=>v.length),old);assert.equal(storage.get('authUA'),'old UA');assert.equal(storage.get('authStatus').uid,'9');
});
test('cookie input missing required, delimiters and control characters rejected before mutation',async()=>{
  for(const values of [{},{...creds(),ipb_pass_hash:'a;b'},{...creds(),star:'a\nb'},{...creds(),igneous:'a,b'}]){const {source,requests}=load(authHandler);await assert.rejects(source.onAction({key:'cookieLogin',values}));assert.equal(requests.length,0);}
});
test('WebView cancellation preserves valid session unchanged',async()=>{
  const jar=new Map([[EH,[{name:'ipb_member_id',value:'9'}]]]);const storage=new Map([['authStatus',{uid:'9',eh:true}]]);const old=plain([...jar]);const {source,requests}=load(authHandler,{jar,storage,webError:'cancelled'});await err(source.onAction({key:'webLogin'}),'cancelled');assert.deepEqual(plain([...jar]),old);assert.equal(requests.length,0);assert.equal(storage.get('authStatus').uid,'9');
});
test('WebView trusts only EH/forum/EX cookie collection; supplements metadata and UA',async()=>{
  const webAuth={userAgent:'Auth UA',cookies:[{url:F+'/',name:'ipb_member_id',value:'7'},{url:F+'/',name:'ipb_pass_hash',value:'hash'},{url:EX+'/',name:'igneous',value:'exonly'},{url:'https://evil.test/',name:'star',value:'evil'},{url:EH+'/',domain:'.evil.test',name:'star',value:'evil'},{url:'http://e-hentai.org/',name:'star',value:'evil'}]};
  const {source,jar,storage,requests}=load(authHandler,{webAuth});await source.onAction({key:'webLogin'});assert.equal(storage.get('authUA'),'Auth UA');assert.ok(requests.every(r=>r.headers['User-Agent']==='Auth UA'));assert.equal(jar.get(EX).find(c=>c.name==='igneous').value,'exonly');assert.equal(jar.get(EH).some(c=>c.name==='igneous'||c.name==='star'),false);
});
test('page title alone does not prove EX access or forum identity',async()=>{
  const a=load(u=>u.origin===EX?'<title>ExHentai.org</title>':authHandler(u),{values:creds()});await a.source.onAction({key:'cookieLogin',values:creds()});assert.equal(a.storage.get('authStatus').ex,false);
  const b=load(()=>'<title>E-Hentai Forums</title>',{values:creds()});await err(b.source.onAction({key:'cookieLogin',values:creds()}),'loginRequired');
});
test('domain switch preserves other-site cookies; logout clears sessions/status/UA',async()=>{
  const {source,jar,values,storage}=load(authHandler);await source.onAction({key:'cookieLogin',values:creds()});const old=plain([...jar]);values.domain=EX;await source.onSettingChanged({key:'domain',value:EX});assert.deepEqual(plain([...jar]),old);await source.onAction({key:'logout'});assert.equal(jar.size,0);assert.equal(storage.has('authStatus'),false);assert.equal(storage.has('authUA'),false);const s=await source.getSettings();assert.equal(s.find(x=>x.role==='login').loggedIn,false);
});
test('site dnext omitting default filters is restored safely, not rejected',async()=>{
  const {source,requests}=load(u=>list('gltc',EH,u.searchParams.has('next')?null:EH+'/?next=999'));
  const a=await source.getList({target:{kind:'latest'}});await source.getList({target:{kind:'latest'},cursor:a.nextCursor});const p=new URL(requests.at(-1).url).searchParams;assert.equal(p.get('f_cats'),'0');assert.equal(p.get('f_search'),'');assert.equal(p.get('next'),'999');
});
test('site-generated malicious next URL rejected before follow',async()=>{
  for(const next of ['https://evil.test/?next=1',EH+'/gallerypopups.php?next=1',EH+'/?act=addfav&next=1',EH+'/?f_search=changed&next=1']){const {source,requests}=load(()=>list('gltc',EH,next));await err(source.search({query:'test'}),'invalidData');assert.equal(requests.length,1);}
});
test('favorite onclick links use favcat value, not display index',async()=>{
  const {source}=load(()=>`<div class="fp" onclick="document.location='${EH}/favorites.php?favcat=7'"><div>42</div><div></div><div>Named seven</div></div><div class="fp" onclick="document.location='/favorites.php?favcat=0'"><div>3</div><div>Named zero</div></div>`);
  const f=await source.getFavoriteFolders();assert.equal(f.find(x=>x.id==='7').name,'Named seven');assert.equal(f.find(x=>x.id==='0').name,'Named zero');
});
test('favorite script category and explicit link state, indeterminate text remains unknown',async()=>{
  for(const extra of ['<script>var favcat = 0;</script>','<div id="fav"><a href="/favorites.php?favcat=0">Zero</a></div>']){const {source}=load(()=>'<a id="favoritelink">Edit Favorites</a>'+extra);assert.deepEqual(plain((await source.getFavoriteStates({comicIds:[ID]}))[0].folderIds),['0']);}
  const {source}=load(()=>'<a id="favoritelink">Unrecognized translated text</a>');assert.equal((await source.getFavoriteStates({comicIds:[ID]}))[0].isFavorited,null);
});
test('unreadable state after write produces outcomeUnknown and no repeated POST',async()=>{
  let writes=0;const {source,requests}=load((u,r)=>{if(r.method==='POST'){writes++;return '<html>done?</html>';}return writes?{status:500,body:'cannot read'}:detail();});await err(source.setFavorite({comicId:ID,folderId:'0'}),'outcomeUnknown');assert.equal(requests.filter(r=>r.method==='POST').length,1);
});
test('explicit permission rejection is surfaced, with no automatic write replay',async()=>{
  const {source,requests}=load((u,r)=>r.method==='POST'?{status:403,body:'Access denied'}:detail());await err(source.setFavorite({comicId:ID,folderId:'0'}),'permissionDenied');assert.equal(requests.filter(r=>r.method==='POST').length,1);
});
test('nl recovery API failures surface rather than returning quota placeholder',async()=>{
  let n=0;const {source}=load(readerHandler({api:()=>++n===1?{i3:'<img src="https://hath.network/a.jpg">',i6:`nl('alternate')`}:{error:'Image viewing limit exceeded'}}));const args={comicId:ID,pageIndex:0,page:{id:'1'}};const image=await source.resolveImage(args);await err(source.onImageError({...args,request:image,attempt:1}),'quotaExceeded');
});
test('unsafe thumbnail addresses and wrong gallery image links rejected',async()=>{
  for(const html of [thumbs({layout:'gdtl'}).replaceAll('https://ehgt.org/thumb.jpg','http://ehgt.org/thumb.jpg'),thumbs().replaceAll('/12345-','/99999-'),thumbs().replaceAll('https://sprite.hath.network/','https://u@hath.network/')])await err(load(()=>html).source.getThumbnails({comicId:ID}),'invalidData');
});
test('changed gallery thumbnail batch size still maps by absolute image page',async()=>{
  const {source}=load(u=>thumbs({start:u.searchParams.has('p')?3:0,count:u.searchParams.has('p')?3:2,pages:[0,1]}));const first=await source.getThumbnails({comicId:ID});const second=await source.getThumbnails({comicId:ID,cursor:first.nextCursor});assert.deepEqual(plain(second.items.map(x=>x.pageIndex)),[3,4,5]);
});
test('key cache eviction is bounded, reconstructs evicted gallery on demand',async()=>{
  // Unique canonical IDs, each fixture's image links must identify its gallery.
  const {source,requests}=load((u,r)=>{if(u.pathname==='/api.php')return {i3:'<img src="https://hath.network/a.jpg">'};if(u.pathname.startsWith('/s/'))return '<script>showkey="key";</script>';const gid=u.pathname.split('/')[2];return thumbs({pages:[]}).replaceAll('12345',gid);});
  for(let i=1;i<=10;i++)await source.resolveImage({comicId:i+'/abcdef1234',pageIndex:0,page:{id:'1'}});
  const before=requests.filter(r=>r.url.includes('/s/')).length;await source.resolveImage({comicId:'1/abcdef1234',pageIndex:0,page:{id:'1'}});assert.equal(requests.filter(r=>r.url.includes('/s/')).length,before+1);
});
test('account validation fails closed on EH unavailable and preserves old session',async()=>{
  const jar=new Map([[EH,[{name:'old',value:'old'}]]]);const {source,storage}=load(u=>u.origin===F?forum():u.origin===EH?{status:500,body:'offline'}:site(),{jar,values:creds()});await err(source.onAction({key:'cookieLogin',values:creds()}),'permissionDenied');assert.equal(jar.get(EH)[0].name,'old');assert.equal(storage.has('authStatus'),false);
});
test('settings expose only domain/account; form credentials are transient',async()=>{
  const {source}=load(authHandler,{values:creds()});
  const visible=async()=>{const s=await source.getSettings(),login=s.find(x=>x.role==='login');return plain(s.filter(x=>x.role?x.role===(login.loggedIn?'logout':'login'):!login.form.includes(x.key)).map(x=>x.key));};
  assert.deepEqual(await visible(),['domain','cookieLogin']);
  const domain=source.settings.find(x=>x.key==='domain');assert.equal(domain.default,EH);assert.deepEqual(plain(domain.options),[{value:EH,label:'e-hentai.org'},{value:EX,label:'exhentai.org'}]);
  await err(source.onAction({key:'cookieLogin'}),'loginRequired');
  await source.onAction({key:'cookieLogin',values:creds()});assert.deepEqual(await visible(),['domain','logout']);
  await source.onAction({key:'logout'});assert.deepEqual(await visible(),['domain','cookieLogin']);
  await err(source.onAction({key:'verify'}),'unsupported');
});
test('WebView foreign-cookie-only result cannot adopt old valid session',async()=>{
  const jar=new Map([[F,[{name:'ipb_member_id',value:'9'},{name:'ipb_pass_hash',value:'old'}]]]);const {source,requests}=load(authHandler,{jar,webAuth:{cookies:[{url:'https://evil.test',name:'ipb_member_id',value:'7'},{url:'https://evil.test',name:'ipb_pass_hash',value:'hash'}]}});await err(source.onAction({key:'webLogin'}),'loginRequired');assert.equal(requests.length,0);assert.equal(jar.get(F)[0].value,'9');
});
test('body requests have bounded deadlines and UA, Cookie header is not manually overwritten',async()=>{
  const {source,requests}=load(readerHandler(),{storage:new Map([['authUA','saved-UA']])});await source.resolveImage({comicId:ID,pageIndex:3,page:{id:'4'}});assert.ok(requests.length<=4);for(const r of requests){assert.equal(r.timeoutMs,6000);assert.equal(r.headers['User-Agent'],'saved-UA');assert.equal(r.headers.Cookie,undefined);}
});
test('malformed opaque cursor JSON rejects before HTTP, including null/scalars',async()=>{
  const {source,requests}=load(()=>list());for(const cursor of ['null','[]','{}','1','"text"','not-json'])await err(source.search({query:'',cursor}),'invalidData');assert.equal(requests.length,0);
});
test('identical comment text without server IDs is retained with unique stable IDs',async()=>{
  const row='<div class="c1"><div class="c3">Posted on Today by <a>Alice</a></div><div class="c6">same</div></div>';const {source}=load(()=>row+row);const a=await source.getComments({comicId:ID,page:1});const b=await source.getComments({comicId:ID,page:1});assert.equal(a.items.length,2);assert.notEqual(a.items[0].id,a.items[1].id);assert.deepEqual(plain(a),plain(b));
});
test('image-limit reached wording is an explicit quota error',async()=>{
  await err(load(readerHandler({api:()=>({error:'You have reached your image limit. Please try again later.'})})).source.resolveImage({comicId:ID,pageIndex:0,page:{id:'1'}}),'quotaExceeded');
});
test('stale thumbnail page size is rebuilt once and resolves the correct original key',async()=>{
  let firstReads=0;const reader=readerHandler();const {source,requests}=load((u,r)=>{
    if(u.pathname.startsWith('/g/')){if(!u.searchParams.has('p')){firstReads++;return thumbs({count:firstReads===1?2:5,pages:[0,1]});}return thumbs({start:5,count:5,pages:[0,1]});}return reader(u,r);
  });
  await source.getThumbnails({comicId:ID});const result=await source.resolveImage({comicId:ID,pageIndex:3,page:{id:'4'}});assert.equal(result.url,'https://hath.network/image.jpg');assert.equal(requests.at(-1).body.imgkey,'key3');assert.equal(firstReads,2);
});
// Existing runnable chapter template is also loaded without browser globals.
test('template remains runnable in chapter page mode',async()=>{
  const template=fs.readFileSync(path.join(__dirname,'../template.js'),'utf8');let source;vm.runInNewContext(template,{defineSource(s){source=s;},oho:{settings:{async get(){return 'https://example.org';}}}});assert.equal(source.readingMode,undefined);const g=await source.getChapter({comicId:'demo',chapterId:'main'});assert.equal(g.pages.length,2);assert.equal((await source.resolveImage({comicId:'demo',chapterId:'main',pageIndex:0,page:g.pages[0]})).url,'https://example.org/demo/1.jpg');
});

test('successful user content is never a page-level error signal',async()=>{
  const words='captcha cloudflare not logged in IP\nhas been banned quota exceeded Image viewing limit exceeded sadpanda';
  for(const title of ['Your IP has been banned', 'Please log in', 'Just a moment...', 'Image viewing limit exceeded', 'sadpanda']) {
    const page=detail({title,extra:`<div class="c1"><div class="c6">${title}</div></div>`});
    assert.equal((await load(()=>page).source.getComic({comicId:ID})).title,title);
  }
  const html=detail({title:words,extra:`<div class="c1"><div class="c3">Posted on Today by <a>Alice</a></div><div class="c6">${words}</div></div>`}).replace('big breasts',words);
  assert.equal((await load(()=>html).source.getComic({comicId:ID})).title,words);
  assert.equal((await load(()=>list().replace('List title',words)).source.search({query:''})).items.length,1);
  assert.equal((await load(()=>html).source.getComments({comicId:ID,page:1})).items[0].content,words);
  assert.equal((await load(()=>thumbs().replaceAll('page</a>',words+'</a>')).source.getThumbnails({comicId:ID})).items.length,2);
  const auth=load(u=>authHandler(u)+`<p>${words}</p>`,{values:creds()});
  await auth.source.onAction({key:'cookieLogin',values:creds()});assert.equal(auth.storage.get('authStatus').ex,true);
});
test('successful API image markup and ordinary image filenames are not errors',async()=>{
  for(const filename of ['captcha.jpg','cloudflare.png','not-logged-in.jpg','IP-banned.jpg','quota-exceeded.jpg','limit.jpg']) {
    const url='https://hath.network/'+filename;
    const api={i3:`<div>captcha cloudflare IP\nhas been banned quota exceeded</div><img src="${url}">`,i6:'captcha'};
    assert.equal((await load(readerHandler({api:()=>api})).source.resolveImage({comicId:ID,pageIndex:0,page:{id:'1'}})).url,url);
    assert.equal((await load(readerHandler({mpv:true,api:()=>({i:url,s:'captcha cloudflare quota exceeded'})})).source.resolveImage({comicId:ID,pageIndex:0,page:{id:'1'}})).url,url);
  }
});
for(const [html,c] of [
  ['<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><div id="challenge-running">Checking your browser</div><script src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1"></script></body></html>','verificationRequired'],
  ['<html><head><title>Security check</title></head><body><form id="challenge-form" action="/cdn-cgi/challenge-platform/">Verify</form></body></html>','verificationRequired'],
  ['<html><head><title>E-Hentai Galleries</title></head><body><div class="d"><p>Your IP address has been temporarily banned for excessive pageloads.</p><p>Please wait.</p></div></body></html>','ipBanned'],
  ['<html><body><div class="d"><p>Image viewing limit exceeded</p><p>Please try again later.</p></div></body></html>','quotaExceeded'],
  ['<html><body><p>This gallery is unavailable due to a copyright claim.</p></body></html>','permissionDenied'],
  ['<html><body><p>Please log in to continue.</p></body></html>','loginRequired'],
  ['<html><body><img src="https://ehgt.org/g/509.gif"></body></html>','quotaExceeded'],
])test('HTML error page '+c,async()=>{await err(load(()=>html).source.getComic({comicId:ID}),c);});
