const SESSION = 'sarang_editor';
const SESSION_AGE = 28800;
const MAX_IMAGE = 8 * 1024 * 1024;
const SEED = /^example-0([1-4])$/;
const ID = /^[a-f0-9]{32}$/;

const headers = {
  'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
};
const now = () => Math.floor(Date.now()/1000);
const newId = () => crypto.randomUUID().replaceAll('-','');
function json(data, status=200, extra={}) {
  return Response.json(data,{status,headers:{...headers,...extra}});
}
function fail(message, code=400) { return json({error:message},code); }

async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}

function constantEqual(left,right) {
  let differences=left.length^right.length;
  for (let i=0;i<left.length;i++) differences|=left.charCodeAt(i)^right.charCodeAt(i);
  return differences===0;
}

const sessionCookie = (value, age, secure) =>
  `${SESSION}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure?'; Secure':''}`;

async function sessionToken(request) {
  const cookies=(request.headers.get('Cookie')||'').split(';').map(pair=>pair.trim());
  const value=cookies.find(pair=>pair.startsWith(SESSION+'='))?.slice(SESSION.length+1);
  return value ? digest(value) : '';
}

async function limitedBytes(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit || !request.body) throw new RangeError('허용 크기를 확인해 주세요.');
  const reader=request.body.getReader();
  const parts=[];
  let length=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      length+=value.byteLength;
      if (length>limit) throw new RangeError('허용 크기를 확인해 주세요.');
      parts.push(value);
    }
  } catch(error) { await reader.cancel(); throw error; }
  const combined=new Uint8Array(length);
  let offset=0;
  for (const part of parts) {combined.set(part,offset);offset+=part.byteLength;}
  return combined;
}

async function bodyJSON(request) {
  if ((request.headers.get('Content-Type')||'').split(';')[0]!=='application/json') throw new TypeError('JSON 요청 형식을 확인해 주세요.');
  const value=JSON.parse(new TextDecoder().decode(await limitedBytes(request,512000)));
  if (!value || typeof value!=='object' || Array.isArray(value)) throw new TypeError('저장 형식을 확인해 주세요.');
  return value;
}

async function login(request, env, secure) {
  if (!env.ADMIN_PASSWORD) return fail('관리자 비밀번호 설정이 필요합니다.',503);
  const {password}=await bodyJSON(request);
  if (typeof password!=='string' || password.length>256) throw new TypeError('비밀번호를 확인해 주세요.');
  const client=request.headers.get('CF-Connecting-IP')||'anonymous';
  const time=now();
  await env.EDITOR_DB.prepare('DELETE FROM sarang_card_login_attempts WHERE expires<=?').bind(time).run();
  const attempts=await env.EDITOR_DB.prepare('SELECT failures FROM sarang_card_login_attempts WHERE client=?').bind(client).first();
  if (attempts?.failures>=8) return fail('로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.',429);
  if (!constantEqual(await digest(password),await digest(env.ADMIN_PASSWORD))) {
    await env.EDITOR_DB.prepare('INSERT INTO sarang_card_login_attempts VALUES (?,1,?) ON CONFLICT(client) DO UPDATE SET failures=failures+1').bind(client,time+120).run();
    return fail('비밀번호를 확인해 주세요.',401);
  }
  const token=newId()+newId();
  await env.EDITOR_DB.batch([
    env.EDITOR_DB.prepare('DELETE FROM sarang_card_sessions WHERE expires<=?').bind(time),
    env.EDITOR_DB.prepare('DELETE FROM sarang_card_login_attempts WHERE client=?').bind(client),
    env.EDITOR_DB.prepare('INSERT INTO sarang_card_sessions VALUES (?,?)').bind(await digest(token),time+SESSION_AGE),
  ]);
  return json({ok:true},200,{'Set-Cookie':sessionCookie(token,SESSION_AGE,secure)});
}

function savedFields(data) {
  const {title,source,cards}=data;
  if (typeof title!=='string'||title.length>300||typeof source!=='string'||source.length>2500) throw new TypeError('기사 제목과 주소의 길이를 확인해 주세요.');
  if (source && !['http:','https:'].includes(new URL(source).protocol)) throw new TypeError('기사 주소는 HTTP 또는 HTTPS 주소를 입력해 주세요.');
  if (!Array.isArray(cards)||cards.length!==4||cards.some(card=>!card||!Array.isArray(card.layers)||card.layers.length>30)) throw new TypeError('카드 네 장과 카드별 레이어를 확인해 주세요.');
  return {title,source,cards};
}

async function projects(request,db,id) {
  switch(request.method) {
    case 'GET': {
      if (!id) {
        const {results}=await db.prepare('SELECT * FROM sarang_card_projects ORDER BY updated DESC,id').all();
        return json(results.map(({id,data,revision,updated})=>({id,title:JSON.parse(data).title,revision,updated})));
      }
      const row=await db.prepare('SELECT data,revision FROM sarang_card_projects WHERE id=?').bind(id).first();
      return row ? json({...JSON.parse(row.data),id,revision:row.revision}) : fail('저장된 카드를 찾지 못했습니다.',404);
    }
    case 'POST': {
      const input=await bodyJSON(request), saved=savedFields(input);
      const data=JSON.stringify(saved);
      const revision=id ? input.revision : 0;
      if (!Number.isInteger(revision)) throw new TypeError('저장 버전이 올바르지 않습니다.');
      if (id) {
        const changed=await db.prepare('UPDATE sarang_card_projects SET data=?,revision=revision+1,updated=? WHERE id=? AND revision=?').bind(data,now(),id,revision).run();
        if (!changed.meta.changes) return fail('다른 화면에서 저장됐습니다. 최신 버전을 다시 불러와 주세요.',409);
      } else {
        id=newId();
        await db.prepare('INSERT INTO sarang_card_projects VALUES (?,?,1,?)').bind(id,data,now()).run();
      }
      return json({...saved,id,revision:revision+1});
    }
    case 'DELETE':
      if (!id) return fail('삭제할 카드를 선택해 주세요.');
      await db.prepare('DELETE FROM sarang_card_projects WHERE id=?').bind(id).run();
      return json({ok:true});
    default: return fail('지원하지 않는 요청입니다.',405);
  }
}

function imageType(bytes) {
  if ([137,80,78,71,13,10,26,10].every((byte,i)=>bytes[i]===byte)) return 'image/png';
  if ([255,216,255].every((byte,i)=>bytes[i]===byte)) return 'image/jpeg';
  if (String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP') return 'image/webp';
  throw new TypeError('PNG, JPEG 또는 WebP 이미지만 올릴 수 있습니다.');
}

async function readStatic(env,url,path) {
  return env.ASSETS.fetch(new Request(new URL(path,url)));
}

async function privateStatic(env,url,file) {
  const response=await readStatic(env,url,`/_editor/${file}`);
  const secured=new Headers(response.headers);
  for (const [key,value] of Object.entries(headers)) secured.set(key,value);
  return new Response(response.body,{status:response.status,headers:secured});
}

async function assets(request,env,url,id) {
  const bucket=env.EDITOR_IMAGES;
  if (request.method==='POST'&&!id) {
    if (request.headers.get('X-Card-Upload')!=='1') throw new TypeError('이미지 업로드 형식을 확인해 주세요.');
    const bytes=await limitedBytes(request,MAX_IMAGE);
    const contentType=imageType(bytes);
    const finished=request.headers.get('X-Card-Finished')==='1';
    if (finished && contentType!=='image/png') throw new TypeError('완성 파일은 PNG여야 합니다.');
    id=newId();
    await bucket.put('cards/'+id,bytes,{httpMetadata:{contentType},customMetadata:{finished:finished?'1':'0'}});
    return json({id},201);
  }
  if (request.method!=='GET'||!id) return fail('이미지를 찾지 못했습니다.',404);
  const file=await bucket.get('cards/'+id);
  const seed=SEED.exec(id);
  if (!file && seed) {
    const response=await readStatic(env,url,`/_editor/examples/0${seed[1]}.png`);
    if (response.ok) {
      const bytes=await response.arrayBuffer();
      await bucket.put('cards/'+id,bytes,{httpMetadata:{contentType:'image/png'}});
      return new Response(bytes,{headers:{...headers,'Content-Type':'image/png'}});
    }
  }
  if (!file) return fail('이미지를 찾지 못했습니다.',404);
  const content={...headers,'Content-Type':file.httpMetadata.contentType};
  if (file.customMetadata?.finished==='1') content['Content-Disposition']='attachment; filename="sarang-card.png"';
  return new Response(file.body,{headers:content});
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url), method=request.method;
    try {
      const path=decodeURIComponent(url.pathname);
      if (path==='/_editor'||path.startsWith('/_editor/')) return fail('페이지를 찾지 못했습니다.',404);
      const admin=path==='/admin'||path.startsWith('/admin/')||path.startsWith('/api/admin/');
      if (!admin) return path==='/' ? env.ASSETS.fetch(new Request(new URL('/index.html',url),request)) : env.ASSETS.fetch(request);
      if (method!=='GET') {
        const origin=request.headers.get('Origin');
        const site=request.headers.get('Sec-Fetch-Site');
        if ((origin&&origin!==url.origin)||(site&&!['same-origin','none'].includes(site))) return fail('관리자 화면에서 다시 요청해 주세요.',403);
      }
      const secure=url.protocol==='https:';
      if (path==='/admin/login'&&method==='GET') return privateStatic(env,url,'login.html');
      if (path==='/api/admin/login'&&method==='POST') return await login(request,env,secure);
      const token=await sessionToken(request);
      const session=token && await env.EDITOR_DB.prepare('SELECT 1 FROM sarang_card_sessions WHERE token=? AND expires>?').bind(token,now()).first();
      if (!session) return (path==='/admin'||path==='/admin/')&&method==='GET'
        ? new Response(null,{status:303,headers:{...headers,Location:'/admin/login'}}) : fail('관리자 로그인이 필요합니다.',401);
      if (path==='/api/admin/logout'&&method==='POST') {
        await bodyJSON(request);
        await env.EDITOR_DB.prepare('DELETE FROM sarang_card_sessions WHERE token=?').bind(token).run();
        return json({ok:true},200,{'Set-Cookie':sessionCookie('',0,secure)});
      }
      const files={'/admin':'index.html','/admin/':'index.html','/admin/editor.css':'editor.css','/admin/editor.js':'editor.js'};
      if (method==='GET'&&Object.hasOwn(files,path)) return privateStatic(env,url,files[path]);
      const match=/^\/api\/admin\/(projects|assets)(?:\/([a-f0-9]{32}|example-0[1-4]))?$/.exec(path);
      if (!match) return fail('관리자 주소를 찾지 못했습니다.',404);
      if (match[1]==='assets') return await assets(request,env,url,match[2]);
      if (match[2]&&!ID.test(match[2])) return fail('관리자 주소를 찾지 못했습니다.',404);
      return await projects(request,env.EDITOR_DB,match[2]);
    } catch(error) {
      if (error instanceof RangeError) return fail(error.message,413);
      if (error instanceof SyntaxError || error instanceof URIError) return fail('요청 형식을 확인해 주세요.');
      if (error instanceof TypeError) return fail(error.message);
      return fail('관리자 저장소를 읽거나 쓰지 못했습니다.',500);
    }
  },
};
