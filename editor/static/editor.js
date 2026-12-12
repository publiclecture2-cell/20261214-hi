'use strict';

const $ = id => document.getElementById(id);
const canvas = $('canvas');
const width = canvas.width;
const height = canvas.height;
const fonts = {sans:'"Noto Sans CJK KR", sans-serif', serif:'"Noto Serif CJK KR", serif', mono:'monospace'};
const images = new Map();
const undo = [];
const redo = [];
let project, active = 0, selected = null, drag = null, imageAction = null, dirty = false;

const card = () => project.cards[active];
const layer = () => card().layers.find(item => item.id === selected);
const status = text => { $('status').textContent = text; };
const urlFor = id => `/api/admin/assets/${encodeURIComponent(id)}`;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

async function request(path, options = {}) {
  const response = await fetch(`/api/admin/${path}`, options);
  if (response.status === 401) location.replace('/admin/login');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '요청을 처리하지 못했습니다.');
  return data;
}

const json = data => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});

function snapshot() {
  const {title,source,cards} = project;
  return structuredClone({title,source,cards,active,selected});
}

function remember(previous = snapshot()) {
  undo.push(previous);
  if (undo.length > 60) undo.shift();
  redo.length = 0;
  dirty = true;
  refreshHistory();
}

function refreshHistory() {
  $('undo').disabled = !undo.length;
  $('redo').disabled = !redo.length;
}

function restore(from, to) {
  if (!from.length) return;
  to.push(snapshot());
  const state = from.pop();
  const {title,source,cards} = state;
  Object.assign(project, {title,source,cards});
  active = state.active; selected = state.selected;
  dirty = true;
  sync();
}

function makeText(role, existing = false) {
  const headline = role === '제목';
  return {
    id:crypto.randomUUID(), kind:'text', role, text:headline?'제목을 입력하세요':'본문을 입력하세요',
    x:60, y:headline?55:260, w:960, h:headline?175:260,
    font:'sans', size:headline?80:48, color:existing?'#ffffff':'#172638',
  };
}

function template(useExample) {
  return {
    title:useExample?'서울 연말 버스 막차 새벽 1시까지…환승과 택시 대기가 관건':'',
    source:useExample?'https://hi.gltr-ous.us/articles/seoul-night-bus.html':'',
    cards:Array.from({length:4}, (_,index) => ({
      id:crypto.randomUUID(), background:useExample?'#152038':'#fff4db', flat:useExample,
      layers:useExample ? [{id:crypto.randomUUID(),kind:'image',role:'기존 PNG',asset:`example-0${index+1}`,x:0,y:0,w:width,h:height}]
        : [makeText('제목'),makeText('본문')],
    })),
  };
}

function setProject(next) {
  project = next;
  active = 0; selected = card().layers[0]?.id;
  undo.length = 0; redo.length = 0; dirty = false;
  sync();
}

function contained(item) {
  item.w = clamp(item.w,24,width);
  item.h = clamp(item.h,24,height);
  item.x = clamp(item.x,0,width-item.w);
  item.y = clamp(item.y,0,height-item.h);
}

function readImage(id) {
  if (!images.has(id)) {
    const image = new Image();
    const entry = {image, ready:false};
    entry.loaded = new Promise((resolve,reject) => {
      image.onload = () => {entry.ready=true; draw(); resolve();};
      image.onerror = () => reject(new Error('저장된 이미지를 읽지 못했습니다.'));
    });
    entry.loaded.catch(error => status(error.message));
    images.set(id,entry);
    image.src = urlFor(id);
  }
  return images.get(id);
}

function linesFor(ctx, text, maxWidth) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const character of paragraph) {
      if (line && ctx.measureText(line+character).width > maxWidth) {
        lines.push(line.trimEnd());
        line = character.trimStart();
      } else line += character;
    }
    lines.push(line);
  }
  return lines;
}

function paintText(ctx, item) {
  let size = clamp(item.size,1,240);
  const family = fonts[item.font] || fonts.sans;
  let lines;
  for (; size >= 1; size--) {
    ctx.font = `${item.role === '제목' ? '700' : '400'} ${size}px ${family}`;
    lines = linesFor(ctx,item.text,item.w-8);
    if (lines.length * size * 1.25 <= item.h-4) break;
  }
  ctx.fillStyle = item.color;
  ctx.textBaseline = 'top';
  lines.forEach((text,index) => ctx.fillText(text,item.x+4,item.y+2+index*size*1.25,item.w-8));
}

function paint(target, slide, selection) {
  const ctx = target.getContext('2d');
  ctx.fillStyle = slide.background;
  ctx.fillRect(0,0,width,height);
  for (const item of slide.layers) {
    ctx.save();
    ctx.beginPath(); ctx.rect(item.x,item.y,item.w,item.h); ctx.clip();
    if (item.kind === 'image') {
      const entry = readImage(item.asset);
      if (entry.ready) {
        const image = entry.image;
        const scale = Math.min(item.w/image.naturalWidth,item.h/image.naturalHeight);
        const w = image.naturalWidth*scale, h = image.naturalHeight*scale;
        ctx.drawImage(image,item.x+(item.w-w)/2,item.y+(item.h-h)/2,w,h);
      }
    } else paintText(ctx,item);
    ctx.restore();
  }
  const current = slide.layers.find(item => item.id === selection);
  if (current) {
    ctx.strokeStyle='#297dfa'; ctx.lineWidth=4; ctx.setLineDash([12,8]);
    ctx.strokeRect(current.x+2,current.y+2,current.w-4,current.h-4); ctx.setLineDash([]);
    ctx.fillStyle='#297dfa'; ctx.fillRect(current.x+current.w-25,current.y+current.h-25,25,25);
  }
}

function draw() { if (project) paint(canvas,card(),selected); }

function syncLayer() {
  const current = layer();
  $('layers').replaceChildren(...card().layers.map((item,index) => new Option(`${index+1}. ${item.role}`,item.id)));
  $('layers').value = selected || '';
  $('background').value = card().background;
  $('flat-help').hidden = !card().flat;
  $('layer-properties').hidden = !current;
  if (!current) return;
  $('layer-title').textContent = current.role + ' 편집';
  $('text-properties').hidden = current.kind !== 'text';
  $('replace').hidden = current.kind !== 'image';
  if (current.kind === 'text') {
    $('text').value=current.text; $('font').value=current.font;
    $('font-size').value=Math.round(current.size); $('color').value=current.color;
  }
  for (const key of ['x','y','w','h']) $(key).value=Math.round(current[key]);
}

function sync() {
  $('title').value = project.title; $('source').value = project.source;
  $('tabs').replaceChildren(...project.cards.map((_,index) => {
    const button = document.createElement('button');
    button.textContent = `${index+1}장`;
    button.setAttribute('aria-pressed',String(index===active));
    button.onclick = () => {active=index; selected=card().layers.at(-1)?.id; sync();};
    return button;
  }));
  $('earlier').disabled=active===0;
  $('later').disabled=active===project.cards.length-1;
  syncLayer(); refreshHistory(); draw();
}

function point(event) {
  const box = canvas.getBoundingClientRect();
  return {x:(event.clientX-box.left)*width/box.width,y:(event.clientY-box.top)*height/box.height};
}
canvas.addEventListener('pointerdown', event => {
  const p = point(event);
  const current = layer();
  const resize = current && Math.abs(p.x-current.x-current.w)<38 && Math.abs(p.y-current.y-current.h)<38;
  const hit = resize ? current : [...card().layers].reverse().find(item =>
    p.x>=item.x && p.x<=item.x+item.w && p.y>=item.y && p.y<=item.y+item.h);
  selected=hit?.id;
  syncLayer(); draw();
  if (!hit) return;
  drag={before:snapshot(),start:p,item:hit,base:{...hit},resize,moved:false};
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (!drag) return;
  const {base,item,start,resize} = drag;
  const p=point(event), dx = p.x-start.x, dy = p.y-start.y;
  if (resize) {
    item.w=clamp(base.w+dx,24,width-base.x); item.h=clamp(base.h+dy,24,height-base.y);
    if (item.kind==='text') item.size=clamp(Math.round(base.size*item.h/base.h),12,240);
  } else {
    item.x=clamp(base.x+dx,0,width-item.w); item.y=clamp(base.y+dy,0,height-item.h);
  }
  drag.moved ||= Math.abs(dx)+Math.abs(dy)>2;
  draw();
});
function endDrag() {
  if (drag?.moved) remember(drag.before);
  drag=null;
  if (project) syncLayer();
}
canvas.addEventListener('pointerup',endDrag);
canvas.addEventListener('lostpointercapture',endDrag);

function replaceProject(next) {
  if (!dirty || confirm('저장하지 않은 편집을 닫을까요?')) setProject(next);
}

async function listProjects() {
  const entries = await request('projects');
  $('saved').replaceChildren(new Option('프로젝트 선택',''),...entries.map(item => new Option(item.title || '제목 없는 프로젝트',item.id)));
  if (project?.id) $('saved').value=project.id;
  return entries;
}

function edit(id, read, write, events = 'change') {
  $(id).addEventListener(events, () => {
    if (!project) return;
    const value = read($(id));
    if (value === undefined) return;
    remember(); write(value); draw();
  });
}
const value = node => node.value;
const numeric = node => Number.isFinite(node.valueAsNumber) ? node.valueAsNumber : undefined;
edit('title',value, text=>project.title=text,'input');
edit('source',value, text=>project.source=text,'input');
edit('background',value, color=>card().background=color,'input');
edit('text',value, text=>layer().text=text,'input');
edit('font',value,family=>layer().font=family);
edit('color',value,color=>layer().color=color,'input');
edit('font-size',numeric,size=>{layer().size=clamp(size,12,240);syncLayer();});
for (const key of ['x','y','w','h']) edit(key,numeric,position=>{layer()[key]=position;contained(layer());syncLayer();});
$('layers').onchange=()=>{selected=$('layers').value;syncLayer();draw();};
for (const [id,role] of [['add-title','제목'],['add-text','본문']]) $(id).onclick=()=>{
  if (card().layers.length>=30) return status('카드 한 장에 레이어를 30개까지 추가할 수 있습니다.');
  remember();
  const item=makeText(role,card().flat);
  card().layers.push(item); selected=item.id; sync();
};
$('remove').onclick=()=>{remember();card().layers=card().layers.filter(item=>item.id!==selected);selected=card().layers.at(-1)?.id;sync();};
$('undo').onclick=()=>restore(undo,redo);
$('redo').onclick=()=>restore(redo,undo);
for(const [id,offset] of [['earlier',-1],['later',1]]) $(id).onclick=()=>{
  remember(); const next=active+offset;
  [project.cards[active],project.cards[next]]=[project.cards[next],project.cards[active]];
  active=next; sync();
};
$('new').onclick=()=>replaceProject(template(false));
$('example').onclick=()=>replaceProject(template(true));

async function upload(file, finished=false) {
  if (file.size>8*1024*1024) throw new Error('이미지는 8MB까지 올릴 수 있습니다.');
  return request('assets',{method:'POST',headers:{'X-Card-Upload':'1','X-Card-Finished':finished?'1':'0','Content-Type':file.type},body:file});
}

function chooseImage(replace) {
  if (!replace && card().layers.length>=30) return status('카드 한 장에 레이어를 30개까지 추가할 수 있습니다.');
  imageAction={slide:card(),item:replace?layer():null};
  $('image-file').click();
}
$('add-image').onclick=()=>chooseImage(false);
$('replace').onclick=()=>chooseImage(true);
$('image-file').onchange=async event=>{
  const file=event.target.files[0];
  const action=imageAction;
  event.target.value='';
  if (!file || !action) return;
  status('이미지를 올리는 중입니다.');
  try {
    const saved=await upload(file);
    if (!project.cards.includes(action.slide)) return;
    remember();
    if (action.item && action.slide.layers.includes(action.item)) action.item.asset=saved.id;
    else {
      const item={id:crypto.randomUUID(),kind:'image',role:'이미지',asset:saved.id,x:210,y:410,w:660,h:470};
      action.slide.layers.push(item);
      if (card()===action.slide) selected=item.id;
    }
    sync(); status('이미지를 올렸습니다.');
  } catch(error) {status(error.message);}
};

function action(id, callback) {
  $(id).onclick=async()=>{
    $(id).disabled=true;
    try { await callback(); }
    catch(error){status(error.message);}
    finally{$(id).disabled=false;}
  };
}

action('save',async()=>{
  if (!$('source').checkValidity()) throw new Error('원문 주소를 확인해 주세요.');
  const saving=project;
  const identified=saving.id ? `projects/${saving.id}` : 'projects';
  const sent=json(saving);
  const result=await request(identified,sent);
  if (project===saving) {
    dirty=JSON.stringify(saving)!==sent.body;
    project.id=result.id; project.revision=result.revision;
  }
  await listProjects(); status(dirty?'저장했습니다. 이후의 편집 내용이 남아 있습니다.':'프로젝트를 저장했습니다.');
});
action('load',async()=>{
  if (!$('saved').value) throw new Error('저장된 프로젝트를 선택해 주세요.');
  replaceProject(await request(`projects/${$('saved').value}`));
});
action('delete',async()=>{
  const id=$('saved').value;
  if (!id) throw new Error('삭제할 프로젝트를 선택해 주세요.');
  if (!confirm('선택한 저장 프로젝트를 삭제할까요?')) return;
  await request(`projects/${id}`,{method:'DELETE'});
  if (project.id===id) setProject(template(false));
  await listProjects(); status('저장 프로젝트를 삭제했습니다.');
});
action('download',async()=>{
  const slide=structuredClone(card()), number=active+1;
  await Promise.all(slide.layers.filter(item=>item.kind==='image').map(item=>readImage(item.asset).loaded));
  const target=document.createElement('canvas'); target.width=width; target.height=height;
  paint(target,slide);
  const png=await new Promise(resolve=>target.toBlob(resolve,'image/png'));
  if (!png) throw new Error('PNG를 만들지 못했습니다.');
  const saved=await upload(png,true);
  const link=document.createElement('a');
  link.href=urlFor(saved.id); link.download=`sarang-card-${number}.png`;
  link.click(); status(`${number}장 PNG를 내려받았습니다.`);
});
action('logout',async()=>{await request('logout',json({}));location.replace('/admin/login');});

setProject(template(false));
const openingProject = project;
listProjects().then(async items=>{
  if (!items.length || dirty || project !== openingProject) return;
  const saved = await request(`projects/${items[0].id}`);
  if (!dirty && project === openingProject) setProject(saved);
}).catch(error=>status(error.message));
