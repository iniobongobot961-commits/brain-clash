// ================= Brain Clash server (Cloudflare Worker + Durable Objects + D1) =================
// Bindings needed (see wrangler.toml): DB (D1), LOBBY + MATCH (Durable Objects)
// Variables: ADMIN_PHONES (comma separated), PAYSTACK_SECRET (secret, sk_test_... or sk_live_...)
// Brain Clash battle engine — the same rules run on the server (real matches) and in the app (demo + practice)
const GAME={HP:100,PER:10,QMS:7000,REVEAL:2800,BREAK:6000,STAGES:[{label:"Round 1",lvl:1,mult:1},{label:"Round 2",lvl:2,mult:1.25},{label:"Final Round",lvl:3,mult:1.5}]};
function hitPower(ms,mult){return Math.round((3+5*Math.max(0,1-ms/GAME.QMS))*mult)}
function shuffleQ(row){ // row: {q,o:[4],ans} -> options shuffled
  const idx=[0,1,2,3];for(let i=3;i>0;i--){const j=Math.floor(Math.random()*(i+1));[idx[i],idx[j]]=[idx[j],idx[i]]}
  return {q:row.q,o:idx.map(k=>row.o[k]),ans:idx.indexOf(row.ans)};
}
class Battle{
  // players: [{id,nick}, {id,nick}]  qs: 3 equal stages of questions {q,o,ans}; hits scale up when stages are shorter  emit(msg) sends to both  onEnd(result)
  constructor(players,qs,emit,onEnd){this.p=players;this.qs=qs;this.per=Math.max(1,Math.round(qs.length/3));this.scale=GAME.PER/this.per;this.emit=emit;this.onEnd=onEnd;this.hp=[GAME.HP,GAME.HP];this.i=-1;this.cur=null;this.st=[{c:0,ms:0,n:0},{c:0,ms:0,n:0}];this.streak=[0,0];this.ss=[{c:0,dmg:0},{c:0,dmg:0}];this.done=false;this.tm=null}
  T(f,ms){clearTimeout(this.tm);this.tm=setTimeout(f,ms)}
  start(){this.emit({t:"vs",p:this.p});this.T(()=>this.stage(0),4300)}
  stage(s){this.s=s;this.ss=[{c:0,dmg:0},{c:0,dmg:0}];this.emit({t:"stage",s,label:GAME.STAGES[s].label,mult:GAME.STAGES[s].mult});this.T(()=>this.ask(),2300)}
  ask(){
    this.i++;const q=this.qs[this.i];this.cur={i:this.i,t0:Date.now(),a:{}};
    this.emit({t:"q",i:this.i,n:this.i%this.per+1,of:this.per,s:this.s,q:q.q,o:q.o,ms:GAME.QMS,at:this.cur.t0});
    this.T(()=>this.reveal(),GAME.QMS+250);
  }
  answer(id,i,c){
    const k=this.p[0].id===id?0:this.p[1].id===id?1:-1;const cur=this.cur;
    if(k<0||!cur||cur.i!==i||cur.a[k]||this.done)return;
    const ms=Date.now()-cur.t0;if(ms>GAME.QMS+400)return;
    cur.a[k]={c:+c,ms:Math.min(ms,GAME.QMS)};
    this.emit({t:"locked",k});
    if(cur.a[0]&&cur.a[1])this.T(()=>this.reveal(),150);
  }
  reveal(){
    const cur=this.cur;if(!cur||cur.done)return;cur.done=true;
    const q=this.qs[cur.i],mult=GAME.STAGES[this.s].mult,r=[];
    for(const k of [0,1]){const a=cur.a[k];const ok=!!a&&a.c===q.ans;const dmg=ok?hitPower(a.ms,mult*this.scale):0;
      this.streak[k]=ok?this.streak[k]+1:0;r.push({c:a?a.c:-1,ok,ms:a?a.ms:null,dmg,streak:this.streak[k]});
      this.st[k].n++;if(ok){this.st[k].c++;this.st[k].ms+=a.ms;this.ss[k].c++;this.ss[k].dmg+=dmg}}
    this.hp[1]=Math.max(0,this.hp[1]-r[0].dmg);this.hp[0]=Math.max(0,this.hp[0]-r[1].dmg);
    this.emit({t:"res",i:cur.i,ans:q.ans,r,hp:this.hp.slice()});
    if(this.hp[0]<=0||this.hp[1]<=0)return this.T(()=>this.end(true),1600);
    const nx=cur.i+1;
    if(nx>=this.qs.length)return this.T(()=>this.end(false),GAME.REVEAL);
    if(nx%this.per===0)return this.T(()=>{const ss=this.ss,w=ss[0].dmg>ss[1].dmg?0:ss[1].dmg>ss[0].dmg?1:-1;
      this.emit({t:"stageEnd",s:this.s,label:GAME.STAGES[this.s].label,next:GAME.STAGES[this.s+1].label,ss,hp:this.hp.slice(),w:w<0?null:this.p[w].id});
      this.T(()=>this.stage(nx/this.per),GAME.BREAK)},GAME.REVEAL);
    this.T(()=>this.ask(),GAME.REVEAL);
  }
  end(ko){
    if(this.done)return;this.done=true;clearTimeout(this.tm);
    const [a,b]=this.hp;let w=a>b?0:b>a?1:-1;
    if(w<0){const sa=this.st[0],sb=this.st[1];if(sa.c!==sb.c)w=sa.c>sb.c?0:1;else if(sa.ms!==sb.ms)w=sa.ms<sb.ms?0:1}
    const stats=this.st.map(s=>({correct:s.c,asked:s.n,avg:s.c?Math.round(s.ms/s.c):0}));
    const res={t:"end",winner:w<0?null:this.p[w].id,ko,hp:this.hp.slice(),stats};
    this.emit(res);this.onEnd&&this.onEnd(res);
  }
  forfeit(id){if(this.done)return;const k=this.p[0].id===id?0:1;this.hp[k]=0;this.emit({t:"left",k});this.end(true)}
}

// Brain Clash starter question bank: [question, [4 options], correctIndex, level(1 easy,2 medium,3 hard), category]
const QBANK=[
["What is the capital of Nigeria?",["Lagos","Abuja","Kano","Ibadan"],1,1,"Nigeria"],
["In which year did Nigeria gain independence?",["1960","1963","1957","1970"],0,1,"Nigeria"],
["What are the colours of the Nigerian flag?",["Green and white","Red and white","Green and yellow","Blue and white"],0,1,"Nigeria"],
["How many states are in Nigeria?",["30","34","36","37"],2,1,"Nigeria"],
["What is Nigeria's currency?",["Cedi","Naira","Rand","Shilling"],1,1,"Nigeria"],
["Which is the largest planet in our solar system?",["Earth","Saturn","Jupiter","Mars"],2,1,"Science"],
["How many days are in a leap year?",["365","366","364","360"],1,1,"General"],
["What is the first book of the Bible?",["Exodus","Genesis","Matthew","Psalms"],1,1,"Bible"],
["Who built the ark?",["Moses","Noah","Abraham","David"],1,1,"Bible"],
["What is H2O?",["Salt","Water","Oxygen","Sugar"],1,1,"Science"],
["What is the nickname of Nigeria's men's national football team?",["Black Stars","Super Eagles","Indomitable Lions","Bafana Bafana"],1,1,"Sports"],
["What is 7 × 8?",["54","56","63","48"],1,1,"Maths"],
["Which planet is called the Red Planet?",["Venus","Jupiter","Mars","Mercury"],2,1,"Science"],
["How many continents are there?",["5","6","7","8"],2,1,"General"],
["What is the capital of Ghana?",["Kumasi","Accra","Lomé","Tamale"],1,1,"Africa"],
["Garri is made from which crop?",["Yam","Cassava","Maize","Rice"],1,1,"Nigeria"],
["What is the capital of Akwa Ibom State?",["Calabar","Eket","Uyo","Ikot Ekpene"],2,1,"Nigeria"],
["What is the capital of Lagos State?",["Ikeja","Lagos Island","Epe","Badagry"],0,1,"Nigeria"],
["How many sides does a hexagon have?",["5","6","7","8"],1,1,"Maths"],
["Who was swallowed by a big fish?",["Jonathan","Joel","Jonah","Job"],2,1,"Bible"],
["Which is the largest ocean?",["Atlantic","Indian","Arctic","Pacific"],3,1,"General"],
["Which is the fastest land animal?",["Lion","Cheetah","Horse","Leopard"],1,1,"Science"],
["Which organ pumps blood around the body?",["Liver","Lungs","Heart","Kidney"],2,1,"Science"],
["At what temperature does water freeze?",["0°C","10°C","100°C","-10°C"],0,1,"Science"],
["What is the square root of 81?",["8","9","7","11"],1,1,"Maths"],
["Rivers Niger and Benue meet at which town?",["Onitsha","Makurdi","Lokoja","Jebba"],2,1,"Nigeria"],
["Nollywood is Nigeria's ___ industry.",["Music","Film","Oil","Fashion"],1,1,"Nigeria"],
["Who killed Goliath?",["Saul","Samson","David","Jonathan"],2,1,"Bible"],
["How many players does a football team have on the pitch?",["9","10","11","12"],2,1,"Sports"],
["Which animal is called the king of the jungle?",["Elephant","Lion","Tiger","Gorilla"],1,1,"General"],

["Who was Nigeria's first President?",["Tafawa Balewa","Nnamdi Azikiwe","Obafemi Awolowo","Yakubu Gowon"],1,2,"Nigeria"],
["Who was Nigeria's first Prime Minister?",["Tafawa Balewa","Ahmadu Bello","Nnamdi Azikiwe","Herbert Macaulay"],0,2,"Nigeria"],
["In which year did Nigeria become a republic?",["1960","1963","1966","1970"],1,2,"Nigeria"],
["In which year did Abuja officially become Nigeria's capital?",["1976","1987","1991","1999"],2,2,"Nigeria"],
["What is the chemical symbol for gold?",["Ag","Au","Go","Gd"],1,2,"Science"],
["Which is the longest river in Africa?",["Niger","Congo","Nile","Zambezi"],2,2,"Africa"],
["In which year did Wole Soyinka win the Nobel Prize in Literature?",["1976","1986","1990","2001"],1,2,"Nigeria"],
["Who wrote 'Things Fall Apart'?",["Wole Soyinka","Chinua Achebe","Chimamanda Adichie","Cyprian Ekwensi"],1,2,"Nigeria"],
["Which is the largest country in Africa by land area?",["Nigeria","DR Congo","Sudan","Algeria"],3,2,"Africa"],
["In which year did Nigeria win Olympic football gold?",["1992","1996","2000","2008"],1,2,"Sports"],
["How many books are in the Protestant Bible?",["39","66","72","73"],1,2,"Bible"],
["'Jesus wept' is found in which book?",["Matthew","Mark","Luke","John"],3,2,"Bible"],
["What is the hardest natural substance?",["Iron","Gold","Diamond","Granite"],2,2,"Science"],
["Which part of the cell is called its powerhouse?",["Nucleus","Mitochondria","Ribosome","Cell wall"],1,2,"Science"],
["What is the smallest prime number?",["0","1","2","3"],2,2,"Maths"],
["Which Nigerian state is called the 'Centre of Excellence'?",["Abuja","Lagos","Oyo","Rivers"],1,2,"Nigeria"],
["In which year was Akwa Ibom State created?",["1976","1987","1991","1996"],1,2,"Nigeria"],
["What is the capital of Kenya?",["Mombasa","Kampala","Nairobi","Dodoma"],2,2,"Africa"],
["How many bones are in the adult human body?",["196","206","216","306"],1,2,"Science"],
["Which gas do plants take in to make food?",["Oxygen","Nitrogen","Carbon dioxide","Hydrogen"],2,2,"Science"],
["What is 15% of 200?",["15","20","30","45"],2,2,"Maths"],
["Who was the first person to walk on the moon?",["Yuri Gagarin","Neil Armstrong","Buzz Aldrin","John Glenn"],1,2,"General"],
["Which country hosted the 2010 FIFA World Cup?",["Brazil","Germany","South Africa","Nigeria"],2,2,"Sports"],
["Who was the first king of Israel?",["David","Saul","Solomon","Samuel"],1,2,"Bible"],
["Who was the mother of John the Baptist?",["Mary","Elizabeth","Anna","Martha"],1,2,"Bible"],
["Which is Nigeria's most populous city?",["Kano","Ibadan","Lagos","Abuja"],2,2,"Nigeria"],
["Kainji Dam is built on which river?",["Benue","Niger","Kaduna","Ogun"],1,2,"Nigeria"],
["What is the currency of Ghana?",["Naira","Cedi","Dalasi","Leone"],1,2,"Africa"],
["What is 12 × 12?",["124","132","144","148"],2,2,"Maths"],
["Which disciple denied Jesus three times?",["John","Judas","Peter","Thomas"],2,2,"Bible"],

["Who carried out the 1914 amalgamation of Nigeria?",["Lord Lugard","Mungo Park","Hugh Clifford","John Macpherson"],0,3,"Nigeria"],
["In which year did the Nigerian Civil War end?",["1967","1968","1970","1975"],2,3,"Nigeria"],
["Who was Nigeria's first military Head of State?",["Yakubu Gowon","Aguiyi-Ironsi","Murtala Mohammed","Olusegun Obasanjo"],1,3,"Nigeria"],
["Who suggested the name 'Nigeria'?",["Flora Shaw","Lord Lugard","Mary Slessor","Herbert Macaulay"],0,3,"Nigeria"],
["What is the chemical symbol for potassium?",["P","Po","K","Pt"],2,3,"Science"],
["Which is the smallest country in the world?",["Monaco","Vatican City","San Marino","Malta"],1,3,"General"],
["Which is the highest mountain in Africa?",["Mount Kenya","Mount Cameroon","Kilimanjaro","Ras Dashen"],2,3,"Africa"],
["Who discovered penicillin?",["Louis Pasteur","Alexander Fleming","Marie Curie","Edward Jenner"],1,3,"Science"],
["In which year did Nigeria host the FIFA U-17 World Cup?",["1999","2005","2009","2013"],2,3,"Sports"],
["In which book are the Ten Commandments first listed?",["Genesis","Exodus","Leviticus","Numbers"],1,3,"Bible"],
["For how many years did the Israelites wander in the wilderness?",["7","12","40","70"],2,3,"Bible"],
["Which book of the Bible has the most chapters?",["Isaiah","Genesis","Psalms","Jeremiah"],2,3,"Bible"],
["Who led Israel after Moses died?",["Aaron","Joshua","Caleb","Gideon"],1,3,"Bible"],
["What is the value of π to two decimal places?",["3.12","3.14","3.16","3.41"],1,3,"Maths"],
["What is 5 written in binary?",["100","101","110","111"],1,3,"Maths"],
["Which is the largest hot desert in the world?",["Kalahari","Gobi","Sahara","Arabian"],2,3,"General"],
["Which element has atomic number 1?",["Helium","Oxygen","Hydrogen","Carbon"],2,3,"Science"],
["Who painted the Mona Lisa?",["Michelangelo","Leonardo da Vinci","Raphael","Picasso"],1,3,"General"],
["What is the capital of Australia?",["Sydney","Melbourne","Canberra","Perth"],2,3,"General"],
["What is Nigeria's federal legislature called?",["Parliament","Congress","National Assembly","House of Chiefs"],2,3,"Nigeria"],
["Ken Saro-Wiwa was from which ethnic group?",["Ijaw","Ogoni","Ibibio","Efik"],1,3,"Nigeria"],
["Yankari Game Reserve is in which state?",["Plateau","Bauchi","Kaduna","Gombe"],1,3,"Nigeria"],
["Obudu Mountain Resort is in which state?",["Cross River","Akwa Ibom","Benue","Ebonyi"],0,3,"Nigeria"],
["Olumo Rock is in which city?",["Ibadan","Ogbomoso","Abeokuta","Oyo"],2,3,"Nigeria"],
["How many local government areas does Nigeria have?",["736","768","774","790"],2,3,"Nigeria"],
["What is 6 cubed (6³)?",["36","216","196","256"],1,3,"Maths"],
["Which blood group is the universal donor?",["AB positive","A positive","O negative","B negative"],2,3,"Science"],
["Which is the largest internal organ in the human body?",["Lungs","Heart","Liver","Kidney"],2,3,"Science"],
["How many players are on a basketball team on court?",["5","6","7","11"],0,3,"Sports"],
["Who interpreted Pharaoh's dreams in Egypt?",["Moses","Daniel","Joseph","Jacob"],2,3,"Bible"]
];


const PACKS=[{id:"p1",n:1,price:400,label:"1 game"},{id:"p5",n:5,price:1800,label:"5 games"},{id:"p12",n:12,price:4000,label:"12 games"}];
const bestN=async env=>Math.max(1,(await getSetting(env,"best",{n:7})).n|0);
async function weekBoard(env,wk,limit){const n=await bestN(env);
  return (await env.DB.prepare(`WITH r AS (SELECT pid,pts,won,ROW_NUMBER() OVER (PARTITION BY pid ORDER BY pts DESC,ts ASC) rn FROM scores WHERE wk=?1),
   b AS (SELECT pid,SUM(pts) pts,SUM(won) wins FROM r WHERE rn<=?2 GROUP BY pid),
   c AS (SELECT pid,COUNT(*) played FROM scores WHERE wk=?1 GROUP BY pid)
   SELECT p.id,p.nick,p.name,p.phone,(p.avatar IS NOT NULL) av,b.pts,b.wins,c.played FROM b JOIN c ON c.pid=b.pid JOIN players p ON p.id=b.pid
   ORDER BY b.pts DESC,c.played ASC,b.wins DESC LIMIT ?3`).bind(wk,n,limit).all()).results}
async function myWeek(env,pid){const n=await bestN(env),wk=weekKey();
  const t=await env.DB.prepare("SELECT COALESCE(SUM(pts),0) s FROM (SELECT pts FROM scores WHERE pid=? AND wk=? ORDER BY pts DESC,ts ASC LIMIT ?)").bind(pid,wk,n).first();
  const c=await env.DB.prepare("SELECT COUNT(*) n FROM scores WHERE pid=? AND wk=?").bind(pid,wk).first();return{pts:t.s,played:c.n,best:n}}
const lastWeek=()=>{const d=new Date(weekKey()+"T00:00:00Z");d.setUTCDate(d.getUTCDate()-7);return d.toISOString().slice(0,10)};
async function getPacks(env){return await getSetting(env,"packs",PACKS)}
const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type, Authorization","Access-Control-Allow-Methods":"GET, POST, OPTIONS"};
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{"Content-Type":"application/json",...CORS}});
const bad=(m,s=400)=>J({error:m},s);
const lagos=()=>new Date(Date.now()+3600e3);
const today=()=>lagos().toISOString().slice(0,10);
function weekKey(){const d=lagos();const day=(d.getUTCDay()+6)%7;d.setUTCDate(d.getUTCDate()-day);return d.toISOString().slice(0,10)}
const cleanPhone=p=>String(p||"").replace(/[^\d+]/g,"").replace(/^\+?234/,"0").replace(/^\+/,"");
const rnd=(n=24)=>[...crypto.getRandomValues(new Uint8Array(n))].map(b=>b.toString(16).padStart(2,"0")).join("");

const SCHEMA=[
`CREATE TABLE IF NOT EXISTS players(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,phone TEXT UNIQUE,nick TEXT UNIQUE COLLATE NOCASE,avatar TEXT,credits INTEGER DEFAULT 0,free_day TEXT,wins INTEGER DEFAULT 0,losses INTEGER DEFAULT 0,draws INTEGER DEFAULT 0,pts INTEGER DEFAULT 0,created INTEGER)`,
`CREATE TABLE IF NOT EXISTS tokens(token TEXT PRIMARY KEY,pid INTEGER,ok INTEGER,created INTEGER)`,
`CREATE TABLE IF NOT EXISTS weeks(pid INTEGER,wk TEXT,pts INTEGER DEFAULT 0,wins INTEGER DEFAULT 0,played INTEGER DEFAULT 0,PRIMARY KEY(pid,wk))`,
`CREATE TABLE IF NOT EXISTS matches(id TEXT PRIMARY KEY,a INTEGER,b INTEGER,winner INTEGER,hpa INTEGER,hpb INTEGER,ca INTEGER,cb INTEGER,ko INTEGER,ended INTEGER)`,
`CREATE TABLE IF NOT EXISTS questions(id INTEGER PRIMARY KEY AUTOINCREMENT,q TEXT,o TEXT,ans INTEGER,lvl INTEGER,cat TEXT)`,
`CREATE TABLE IF NOT EXISTS payments(ref TEXT PRIMARY KEY,pid INTEGER,amount INTEGER,n INTEGER,status TEXT,created INTEGER)`,
`CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT)`,
`CREATE TABLE IF NOT EXISTS days(pid INTEGER,day TEXT,n INTEGER DEFAULT 0,PRIMARY KEY(pid,day))`,
`CREATE TABLE IF NOT EXISTS scores(pid INTEGER,wk TEXT,pts INTEGER,won INTEGER,ts INTEGER)`,
`CREATE INDEX IF NOT EXISTS scores_wk ON scores(wk,pid)`];
let ready=false;
async function setup(env){
  if(ready)return;
  for(const s of SCHEMA)await env.DB.prepare(s).run();
  const c=await env.DB.prepare("SELECT COUNT(*) n FROM questions").first();
  if(!c.n){const st=env.DB.prepare("INSERT INTO questions(q,o,ans,lvl,cat) VALUES(?,?,?,?,?)");
    await env.DB.batch(QBANK.map(r=>st.bind(r[0],JSON.stringify(r[1]),r[2],r[3],r[4])))}
  ready=true;
}
async function auth(req,env,allowPending){
  const h=req.headers.get("Authorization")||"";const u=new URL(req.url);
  const tok=(h.startsWith("Bearer ")?h.slice(7):u.searchParams.get("token"))||"";
  if(!tok)return null;
  const t=await env.DB.prepare("SELECT * FROM tokens WHERE token=?").bind(tok).first();
  if(!t||(!t.ok&&!allowPending))return null;
  const p=await env.DB.prepare("SELECT id,name,phone,nick,credits,free_day,wins,losses,draws,pts,(avatar IS NOT NULL) has_av FROM players WHERE id=?").bind(t.pid).first();
  if(!p)return null;p.pending=!t.ok;p.token=tok;return p;
}
const isAdmin=(p,env)=>!!p&&(env.ADMIN_PHONES||"").split(",").map(cleanPhone).filter(Boolean).includes(cleanPhone(p.phone));
async function freeLeft(env,pid){const n=(await getSetting(env,"free",{n:1})).n|0;if(n===0)return 999;
  const d=await env.DB.prepare("SELECT n FROM days WHERE pid=? AND day=?").bind(pid,today()).first();return Math.max(0,n-(d?d.n:0))}
async function useFree(env,pid){if(await freeLeft(env,pid)<=0)return false;
  await env.DB.prepare("INSERT INTO days(pid,day,n) VALUES(?,?,1) ON CONFLICT(pid,day) DO UPDATE SET n=n+1").bind(pid,today()).run();return true}
function pub(p,env){return{id:p.id,nick:p.nick,name:p.name,credits:p.credits,wins:p.wins,losses:p.losses,draws:p.draws,pts:p.pts,av:!!p.has_av,admin:isAdmin(p,env),pending:!!p.pending}}
async function getSetting(env,k,d){const r=await env.DB.prepare("SELECT v FROM settings WHERE k=?").bind(k).first();return r?JSON.parse(r.v):d}
async function setSetting(env,k,v){await env.DB.prepare("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k,JSON.stringify(v)).run()}
async function credit(env,ref,pid,amount,n){
  const r=await env.DB.prepare("INSERT OR IGNORE INTO payments(ref,pid,amount,n,status,created) VALUES(?,?,?,?,?,?)").bind(ref,pid,amount,n,"paid",Date.now()).run();
  if(r.meta.changes)await env.DB.prepare("UPDATE players SET credits=credits+? WHERE id=?").bind(n,pid).run();
}
async function paystack(env,path,body){
  const r=await fetch("https://api.paystack.co"+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+env.PAYSTACK_SECRET,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
  return r.json();
}
async function verifyAndCredit(env,ref){
  const v=await paystack(env,"/transaction/verify/"+encodeURIComponent(ref));
  if(!v.status||!v.data||v.data.status!=="success"||v.data.currency!=="NGN")return null;
  const m=v.data.metadata||{};const old=PACKS.find(p=>p.id===m.pack);const pid=+m.pid;
  const n=+m.n||(old&&old.n),price=+m.price||(old&&old.price);
  if(!n||!price||!pid||v.data.amount<price*100)return null;
  await credit(env,ref,pid,v.data.amount,n);return pid;
}

export default {
  async fetch(req,env){
    if(req.method==="OPTIONS")return new Response(null,{headers:CORS});
    const u=new URL(req.url),path=u.pathname.replace(/\/+$/,"")||"/";
    try{
      await setup(env);
      if(path==="/")return J({ok:true,app:"Brain Clash server"});
      if(path==="/info"){
        const sp=await getSetting(env,"sponsor",{name:"",prize:"",note:""});
        const wk=weekKey();const c0=(await weekBoard(env,lastWeek(),1))[0];
        const champ=c0?{id:c0.id,nick:c0.nick,pts:c0.pts}:null;
        return J({sponsor:sp,packs:await getPacks(env),champion:champ,week:wk,winbonus:(await getSetting(env,"winbonus",{every:3})).every|0,best:await bestN(env),per:Math.max(3,Math.min(10,(await getSetting(env,"per",{n:5})).n|0)),free:(await getSetting(env,"free",{n:1})).n|0,sales:(await getSetting(env,"sales",{on:true})).on!==false});
      }
      if(path==="/register"&&req.method==="POST"){
        const b=await req.json();const phone=cleanPhone(b.phone),nick=String(b.nick||"").trim(),name=String(b.name||"").trim().slice(0,40);
        if(!name||phone.length<7)return bad("Enter your name and phone number.");
        if(!/^[A-Za-z0-9_]{3,16}$/.test(nick))return bad("Nickname: 3–16 letters, numbers or _ (no spaces).");
        if(await env.DB.prepare("SELECT 1 FROM players WHERE phone=?").bind(phone).first())return bad("This phone is already registered. Use Sign in instead.");
        if(await env.DB.prepare("SELECT 1 FROM players WHERE nick=?").bind(nick).first())return bad("That nickname is taken. Try another.");
        const av=typeof b.avatar==="string"&&b.avatar.startsWith("data:image/jpeg;base64,")&&b.avatar.length<60000?b.avatar:null;
        const r=await env.DB.prepare("INSERT INTO players(name,phone,nick,avatar,created) VALUES(?,?,?,?,?)").bind(name,phone,nick,av,Date.now()).run();
        const tok=rnd();await env.DB.prepare("INSERT INTO tokens VALUES(?,?,1,?)").bind(tok,r.meta.last_row_id,Date.now()).run();
        const p=await auth(new Request(u,{headers:{Authorization:"Bearer "+tok}}),env);
        return J({token:tok,me:{...pub(p,env),week:{pts:0,played:0,best:await bestN(env)},freeLeft:await freeLeft(env,p.id)}});
      }
      if(path==="/signin"&&req.method==="POST"){
        const b=await req.json();const p=await env.DB.prepare("SELECT id FROM players WHERE phone=? AND nick=?").bind(cleanPhone(b.phone),String(b.nick||"").trim()).first();
        if(!p)return bad("No player with that phone and nickname.");
        const tok=rnd();await env.DB.prepare("INSERT INTO tokens VALUES(?,?,0,?)").bind(tok,p.id,Date.now()).run();
        return J({token:tok,pending:true});
      }
      const av=path.match(/^\/avatar\/(\d+)$/);
      if(av){const r=await env.DB.prepare("SELECT avatar FROM players WHERE id=?").bind(+av[1]).first();
        if(!r||!r.avatar)return new Response("",{status:404,headers:CORS});
        const bin=Uint8Array.from(atob(r.avatar.split(",")[1]),c=>c.charCodeAt(0));
        return new Response(bin,{headers:{"Content-Type":"image/jpeg","Cache-Control":"public, max-age=600",...CORS}})}
      if(path==="/board"){
        const all=u.searchParams.get("w")==="all";
        const rows=all?(await env.DB.prepare("SELECT id,nick,pts,wins,losses,(avatar IS NOT NULL) av FROM players ORDER BY pts DESC,wins DESC LIMIT 50").all()).results
          :(await weekBoard(env,weekKey(),50)).map(r=>({id:r.id,nick:r.nick,pts:r.pts,wins:r.wins,played:r.played,av:r.av}));
        return J({rows});
      }
      if(path==="/pay/webhook"&&req.method==="POST"){
        const raw=await req.text();const sig=req.headers.get("x-paystack-signature")||"";
        const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(env.PAYSTACK_SECRET),{name:"HMAC",hash:"SHA-512"},false,["sign"]);
        const mac=[...new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(raw)))].map(b=>b.toString(16).padStart(2,"0")).join("");
        if(mac!==sig)return bad("bad signature",401);
        const ev=JSON.parse(raw);if(ev.event==="charge.success")await verifyAndCredit(env,ev.data.reference);
        return J({ok:true});
      }
      // ---- signed-in routes ----
      const me=await auth(req,env,path==="/me");
      if(!me)return bad("Please sign in again.",401);
      if(path==="/me")return J({me:{...pub(me,env),week:await myWeek(env,me.id),freeLeft:await freeLeft(env,me.id)}});
      if(path==="/avatar"&&req.method==="POST"){const b=await req.json();
        if(typeof b.avatar!=="string"||!b.avatar.startsWith("data:image/jpeg;base64,")||b.avatar.length>60000)return bad("Photo too big");
        await env.DB.prepare("UPDATE players SET avatar=? WHERE id=?").bind(b.avatar,me.id).run();return J({ok:true})}
      if(path==="/history"){
        const r=await env.DB.prepare("SELECT m.*,pa.nick na,pb.nick nb FROM matches m JOIN players pa ON pa.id=m.a JOIN players pb ON pb.id=m.b WHERE m.a=? OR m.b=? ORDER BY ended DESC LIMIT 20").bind(me.id,me.id).all();
        return J({rows:r.results});
      }
      if(path==="/lobby"){
        if(req.headers.get("Upgrade")!=="websocket")return bad("websocket only");
        const h=new Headers(req.headers);h.set("X-Player",JSON.stringify({id:me.id,nick:me.nick,wins:me.wins,losses:me.losses,pts:me.pts,av:!!me.has_av,adm:isAdmin(me,env)}));
        return env.LOBBY.get(env.LOBBY.idFromName("main")).fetch(new Request(req,{headers:h}));
      }
      const ww=path.match(/^\/watch\/([a-f0-9-]{36})$/);
      if(ww){const h=new Headers(req.headers);h.set("X-Pid",String(me.id));h.set("X-Watch","1");h.set("X-Nick",me.nick);return env.MATCH.get(env.MATCH.idFromName(ww[1])).fetch(new Request(req,{headers:h}))}
      const mm=path.match(/^\/match\/([a-f0-9-]{36})$/);
      if(mm){const h=new Headers(req.headers);h.set("X-Pid",String(me.id));return env.MATCH.get(env.MATCH.idFromName(mm[1])).fetch(new Request(req,{headers:h}))}
      if(path==="/pay/init"&&req.method==="POST"){
        if((await getSetting(env,"sales",{on:true})).on===false)return bad("Game sales are paused right now. Enjoy your free battles!");
        if(!env.PAYSTACK_SECRET)return bad("Payments are not set up yet.");
        const b=await req.json();const pack=(await getPacks(env)).find(p=>p.id===b.pack);if(!pack)return bad("Prices have changed. Please close and reopen Buy.");
        const email=/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email||"")?b.email:`player${me.id}@brainclash.game`;
        const r=await paystack(env,"/transaction/initialize",{email,amount:pack.price*100,currency:"NGN",metadata:{pid:me.id,pack:pack.id,n:pack.n,price:pack.price,nick:me.nick}});
        if(!r.status)return bad(r.message||"Could not start payment");
        await env.DB.prepare("INSERT OR IGNORE INTO payments(ref,pid,amount,n,status,created) VALUES(?,?,?,?,?,?)").bind("init:"+r.data.reference,me.id,pack.price*100,pack.n,"started",Date.now()).run();
        return J({access_code:r.data.access_code,reference:r.data.reference});
      }
      if(path==="/pay/verify"&&req.method==="POST"){
        const b=await req.json();const pid=await verifyAndCredit(env,String(b.reference||""));
        if(pid!==me.id)return bad("Payment not confirmed yet. If you were charged, your games will appear shortly.");
        const p=await auth(req,env);return J({me:{...pub(p,env),week:await myWeek(env,p.id),freeLeft:await freeLeft(env,p.id)}});
      }
      // ---- admin ----
      if(path.startsWith("/admin/")){
        if(!isAdmin(me,env))return bad("Admins only",403);
        if(path==="/admin/stats"){
          const q=async s=>(await env.DB.prepare(s).first()).n;
          return J({players:await q("SELECT COUNT(*) n FROM players"),matches:await q("SELECT COUNT(*) n FROM matches"),
            revenue:(await q("SELECT COALESCE(SUM(amount),0) n FROM payments WHERE status='paid'"))/100,sales:await q("SELECT COUNT(*) n FROM payments WHERE status='paid'"),
            questions:(await env.DB.prepare("SELECT lvl,COUNT(*) n FROM questions GROUP BY lvl").all()).results,
            sponsor:await getSetting(env,"sponsor",{name:"",prize:"",note:""})});
        }
        if(path==="/admin/sponsor"&&req.method==="POST"){const b=await req.json();await setSetting(env,"sponsor",{name:String(b.name||"").slice(0,60),prize:String(b.prize||"").slice(0,160),note:String(b.note||"").slice(0,200)});return J({ok:true})}
        if(path==="/admin/questions"&&req.method==="POST"){
          const b=await req.json();const st=env.DB.prepare("INSERT INTO questions(q,o,ans,lvl,cat) VALUES(?,?,?,?,?)");const ok=[];
          for(const r of (b.rows||[]).slice(0,300)){if(r&&r.q&&Array.isArray(r.o)&&r.o.length===4&&r.ans>=0&&r.ans<4&&[1,2,3].includes(+r.lvl))ok.push(st.bind(String(r.q),JSON.stringify(r.o.map(String)),+r.ans,+r.lvl,String(r.cat||"General")))}
          if(ok.length)await env.DB.batch(ok);return J({added:ok.length});
        }
        if(path==="/admin/pending")return J({rows:(await env.DB.prepare("SELECT t.token,t.created,p.name,p.nick,p.phone FROM tokens t JOIN players p ON p.id=t.pid WHERE t.ok=0 ORDER BY t.created DESC LIMIT 50").all()).results});
        if(path==="/admin/approve"&&req.method==="POST"){const b=await req.json();
          if(b.ok)await env.DB.prepare("UPDATE tokens SET ok=1 WHERE token=?").bind(b.token).run();else await env.DB.prepare("DELETE FROM tokens WHERE token=? AND ok=0").bind(b.token).run();return J({ok:true})}
        if(path==="/admin/live"){
          const online=await (await env.LOBBY.get(env.LOBBY.idFromName("main")).fetch("https://lobby/list")).json();
          const recent=(await env.DB.prepare("SELECT m.id,m.winner,m.ko,m.ended,m.hpa,m.hpb,pa.nick na,pb.nick nb,m.a,m.b FROM matches m JOIN players pa ON pa.id=m.a JOIN players pb ON pb.id=m.b ORDER BY m.ended DESC LIMIT 25").all()).results;
          const today0=Date.parse(today()+"T00:00:00Z")-3600e3;
          const day=await env.DB.prepare("SELECT COUNT(*) n FROM matches WHERE ended>=?").bind(today0).first();
          return J({online,recent,battlesToday:day.n});
        }
        if(path==="/admin/winners"){
          const wk=u.searchParams.get("wk")==="last"?lastWeek():weekKey();
          const rows=await weekBoard(env,wk,10);
          return J({wk,rows,paid:await getSetting(env,"paid:"+wk,[])});
        }
        if(path==="/admin/paid"&&req.method==="POST"){const b=await req.json();const k="paid:"+String(b.wk).slice(0,10);let l=await getSetting(env,k,[]);
          l=l.filter(x=>x!==+b.pid);if(b.paid)l.push(+b.pid);await setSetting(env,k,l);return J({ok:true})}
        if(path==="/admin/packs"&&req.method==="POST"){const b=await req.json();const out=[];
          for(const p of (b.packs||[]).slice(0,6)){const n=Math.round(+p.n),price=Math.round(+p.price);
            if(!(n>=1&&n<=100&&price>=100&&price<=1000000))return bad("Each option needs 1–100 games and a price of at least ₦100.");
            out.push({id:"p"+n+"_"+price,n,price,label:n+" game"+(n===1?"":"s")})}
          if(!out.length)return bad("Keep at least one option.");
          out.sort((a,b)=>a.n-b.n);await setSetting(env,"packs",out);return J({ok:true,packs:out})}
        if(path==="/admin/per"&&req.method==="POST"){const b=await req.json();await setSetting(env,"per",{n:Math.max(3,Math.min(10,+b.n|0))});return J({ok:true})}
        if(path==="/admin/free"&&req.method==="POST"){const b=await req.json();await setSetting(env,"free",{n:Math.max(0,Math.min(50,+b.n|0))});return J({ok:true})}
        if(path==="/admin/sales"&&req.method==="POST"){const b=await req.json();await setSetting(env,"sales",{on:!!b.on});return J({ok:true})}
        if(path==="/admin/best"&&req.method==="POST"){const b=await req.json();await setSetting(env,"best",{n:Math.max(1,Math.min(50,+b.n|0))});return J({ok:true})}
        if(path==="/admin/winbonus"&&req.method==="POST"){const b=await req.json();await setSetting(env,"winbonus",{every:Math.max(0,Math.min(20,+b.every|0))});return J({ok:true})}
        if(path==="/admin/grant"&&req.method==="POST"){const b=await req.json();const n=Math.max(1,Math.min(50,+b.n||1));
          const r=await env.DB.prepare("UPDATE players SET credits=credits+? WHERE phone=? OR nick=?").bind(n,cleanPhone(b.who),String(b.who||"").trim()).run();
          return r.meta.changes?J({ok:true}):bad("Player not found")}
      }
      return bad("Not found",404);
    }catch(e){return bad("Server error: "+(e&&e.message||e),500)}
  }
};

// ================= Lobby: who is online, challenges =================
export class Lobby{
  constructor(state,env){this.state=state;this.env=env}
  live(except){return this.state.getWebSockets().filter(w=>w!==except&&w.readyState===1)}
  list(except){const seen=new Set(),out=[];for(const w of this.live(except)){const a=w.deserializeAttachment();if(a&&!seen.has(a.id)){seen.add(a.id);const {adm,...pub}=a;out.push(pub)}}return out}
  async battles(){const all=await this.state.storage.list({prefix:"m:"});const out=[];
    for(const [k,v] of all){if(Date.now()-v.at>15*60000){await this.state.storage.delete(k);continue}out.push(v)}return out}
  async broadcast(except){const m=JSON.stringify({t:"online",players:this.list(except),battles:await this.battles()});for(const w of this.live(except))try{w.send(m)}catch(e){}}
  sendTo(id,msg){for(const w of this.state.getWebSockets(String(id)))if(w.readyState===1)try{w.send(JSON.stringify(msg))}catch(e){}}
  async fetch(req){
    const lp=new URL(req.url).pathname;
    if(lp==="/list")return new Response(JSON.stringify(this.list()));
    if(lp==="/prog"){const g=await req.json();const k="m:"+g.id;const v=await this.state.storage.get(k);if(!v)return new Response("gone");
      Object.assign(v,{hp:g.hp,s:g.s,i:g.i,w:g.w});await this.state.storage.put(k,v);
      const msg=JSON.stringify({t:"prog",b:v});
      for(const w of this.live()){const a=w.deserializeAttachment();if(a&&(a.adm||g.wc))try{w.send(msg)}catch(e){}}
      return new Response("ok")}
    if(lp==="/end"){await this.state.storage.delete("m:"+(await req.text()));await this.broadcast();return new Response("ok")}
    const p=JSON.parse(req.headers.get("X-Player"));
    for(const w of this.state.getWebSockets(String(p.id)))try{w.close(4000,"Opened on another screen")}catch(e){}
    const [c,s]=Object.values(new WebSocketPair());
    this.state.acceptWebSocket(s,[String(p.id)]);s.serializeAttachment({...p,s:"free"});
    await this.broadcast();return new Response(null,{status:101,webSocket:c});
  }
  setStatus(id,st){for(const w of this.state.getWebSockets(String(id))){const a=w.deserializeAttachment();a.s=st;w.serializeAttachment(a)}}
  async webSocketMessage(ws,raw){
    let m;try{m=JSON.parse(raw)}catch(e){return}
    const me=ws.deserializeAttachment();const S=this.state.storage;
    if(m.t==="ping")return ws.send('{"t":"pong"}');
    if(m.t==="status"){this.setStatus(me.id,m.s==="battle"?"battle":"free");return await this.broadcast()}
    if(m.t==="challenge"){
      const to=this.list().find(x=>x.id===+m.to);
      if(!to||to.id===me.id)return ws.send(JSON.stringify({t:"error",msg:"That player is no longer online."}));
      if(to.s!=="free")return ws.send(JSON.stringify({t:"error",msg:to.nick+" is in a battle right now."}));
      if(!(await this.canPlay(me.id)))return ws.send(JSON.stringify({t:"need",msg:"You've used all your battles for today. Come back tomorrow!"}));
      const cid=crypto.randomUUID();await S.put("c:"+cid,{from:me,to:to.id,exp:Date.now()+20000});
      this.sendTo(to.id,{t:"challenged",cid,from:me});ws.send(JSON.stringify({t:"waiting",cid,to}));return;
    }
    if(m.t==="cancel"||m.t==="decline"){
      const c=await S.get("c:"+m.cid);if(!c)return;await S.delete("c:"+m.cid);
      if(m.t==="decline")this.sendTo(c.from.id,{t:"declined",cid:m.cid,msg:me.nick+" declined."});else this.sendTo(c.to,{t:"cancelled",cid:m.cid});return;
    }
    if(m.t==="accept"){
      const c=await S.get("c:"+m.cid);await S.delete("c:"+m.cid);
      if(!c||c.to!==me.id||c.exp<Date.now())return ws.send(JSON.stringify({t:"error",msg:"That challenge has expired."}));
      const env=this.env;
      if(!(await this.canPlay(me.id))){this.sendTo(c.from.id,{t:"declined",msg:me.nick+" has no game left."});return ws.send(JSON.stringify({t:"need",msg:"You've used all your battles for today. Come back tomorrow!"}))}
      if(!(await this.canPlay(c.from.id))){this.sendTo(c.from.id,{t:"need",msg:"You have no game left."});return ws.send(JSON.stringify({t:"error",msg:c.from.nick+" has no game left."}))}
      await this.charge(c.from.id);await this.charge(me.id);
      const per=Math.max(3,Math.min(10,(await getSetting(env,"per",{n:5})).n|0));
      const qs=[];for(const l of [1,2,3]){const r=(await env.DB.prepare("SELECT q,o,ans FROM questions WHERE lvl=? ORDER BY RANDOM() LIMIT ?").bind(l,per).all()).results;
        for(const x of r)qs.push(shuffleQ({q:x.q,o:JSON.parse(x.o),ans:x.ans}))}
      const id=crypto.randomUUID();const A={id:c.from.id,nick:c.from.nick,av:c.from.av},B={id:me.id,nick:me.nick,av:me.av};
      await env.MATCH.get(env.MATCH.idFromName(id)).fetch("https://match/init",{method:"POST",body:JSON.stringify({id,p:[A,B],qs})});
      this.setStatus(A.id,"battle");this.setStatus(B.id,"battle");
      await S.put("m:"+id,{id,p:[A,B],at:Date.now()});
      this.sendTo(A.id,{t:"match",id,p:[A,B]});this.sendTo(B.id,{t:"match",id,p:[A,B]});await this.broadcast();
    }
  }
  async canPlay(id){if(await freeLeft(this.env,id)>0)return true;const p=await this.env.DB.prepare("SELECT credits FROM players WHERE id=?").bind(id).first();return !!p&&p.credits>0}
  async charge(id){if(await useFree(this.env,id))return;await this.env.DB.prepare("UPDATE players SET credits=credits-1 WHERE id=? AND credits>0").bind(id).run()}
  async webSocketClose(ws){await this.broadcast(ws)}
  async webSocketError(ws){await this.broadcast(ws)}
}

// ================= Match: one live battle =================
export class Match{
  constructor(state,env){this.state=state;this.env=env;this.socks=new Map();this.watch=new Set();this.b=null;this.data=null;this.started=false;this.log=[]}
  emit(m){const s=JSON.stringify(m);if(m.t==="res"||m.t==="stage")this.prog();if(m.t!=="locked"&&m.t!=="watchers")this.log.push(m);if(this.log.length>8)this.log.shift();for(const w of [...this.socks.values(),...this.watch])try{w.send(s)}catch(e){}}
  watchers(){this.emit({t:"watchers",n:this.watch.size});this.prog(true)}
  async prog(wc){if(!this.data||!this.b)return;try{await this.env.LOBBY.get(this.env.LOBBY.idFromName("main")).fetch("https://lobby/prog",{method:"POST",body:JSON.stringify({id:this.data.id,hp:this.b.hp,s:this.b.s||0,i:Math.max(0,this.b.i),w:this.watch.size,wc:!!wc})})}catch(e){}}
  async fetch(req){
    const u=new URL(req.url);
    if(u.pathname==="/init"){this.data=await req.json();await this.state.storage.put("d",this.data);
      await this.state.storage.setAlarm(Date.now()+30000);return new Response("ok")}
    if(!this.data)this.data=await this.state.storage.get("d");
    const pid=+req.headers.get("X-Pid");
    if(req.headers.get("X-Watch")&&this.data&&!this.data.p.some(p=>p.id===pid)){
      if(this.watch.size>=200)return new Response("Too many watchers",{status:429});
      const [wc,ws]=Object.values(new WebSocketPair());ws.accept();this.watch.add(ws);
      ws.addEventListener("close",()=>{this.watch.delete(ws);this.watchers()});
      ws.send(JSON.stringify(this.started?{t:"sync",p:this.data.p,hp:this.b.hp,log:this.log,now:Date.now(),done:this.b.done}:{t:"wait",p:this.data.p}));
      this.watchers();return new Response(null,{status:101,webSocket:wc});
    }
    if(!this.data||!this.data.p.some(p=>p.id===pid))return new Response("Not your match",{status:403});
    const [c,s]=Object.values(new WebSocketPair());s.accept();
    const old=this.socks.get(pid);if(old)try{old.close(4000,"replaced")}catch(e){}
    this.socks.set(pid,s);
    s.addEventListener("message",e=>{let m;try{m=JSON.parse(e.data)}catch(x){return}if(m.t==="ans"&&this.b)this.b.answer(pid,m.i,m.c);if(m.t==="quit"&&this.b)this.b.forfeit(pid)});
    s.addEventListener("close",()=>{if(this.socks.get(pid)===s)this.socks.delete(pid)});
    if(this.started){s.send(JSON.stringify({t:"sync",p:this.data.p,hp:this.b.hp,log:this.log,now:Date.now()}))}
    else if(this.socks.size===2){this.started=true;
      this.b=new Battle(this.data.p,this.data.qs,m=>this.emit(m),r=>this.save(r));this.b.start()}
    else s.send(JSON.stringify({t:"wait",p:this.data.p}));
    return new Response(null,{status:101,webSocket:c});
  }
  async alarm(){if(!this.data)this.data=await this.state.storage.get("d");this.noShow()}
  noShow(){if(this.started||!this.data)return;const here=[...this.socks.keys()][0];if(!here)return;
    this.started=true;const other=this.data.p.find(p=>p.id!==here).id;
    this.b=new Battle(this.data.p,this.data.qs,m=>this.emit(m),r=>this.save(r));this.b.forfeit(other)}
  async save(r){
    const [A,B]=this.data.p,env=this.env,wk=weekKey();
    const w=r.winner;const pts=id=>w===null?2:w===id?3+Math.floor(r.hp[id===A.id?0:1]/20):1;
    const now=Date.now(),counted={},week={};
    const st=[env.DB.prepare("INSERT OR IGNORE INTO matches VALUES(?,?,?,?,?,?,?,?,?,?)").bind(this.data.id,A.id,B.id,w,r.hp[0],r.hp[1],r.stats[0].correct,r.stats[1].correct,r.ko?1:0,Date.now())];
    for(const p of [A,B]){const res=w===null?"draws":w===p.id?"wins":"losses";const pt=pts(p.id);
      st.push(env.DB.prepare(`UPDATE players SET ${res}=${res}+1,pts=pts+? WHERE id=?`).bind(pt,p.id));
      st.push(env.DB.prepare("INSERT INTO scores(pid,wk,pts,won,ts) VALUES(?,?,?,?,?)").bind(p.id,wk,pt,w===p.id?1:0,now));
      st.push(env.DB.prepare("INSERT INTO weeks(pid,wk,pts,wins,played) VALUES(?,?,?,?,1) ON CONFLICT(pid,wk) DO UPDATE SET pts=pts+excluded.pts,wins=wins+excluded.wins,played=played+1").bind(p.id,wk,pt,w===p.id?1:0))}
    try{await env.DB.batch(st)}catch(e){}
    try{const n=await bestN(env);for(const p of [A,B]){const pt=pts(p.id);
      const higher=await env.DB.prepare("SELECT COUNT(*) n FROM scores WHERE pid=? AND wk=? AND (pts>? OR (pts=? AND ts<?))").bind(p.id,wk,pt,pt,now).first();
      counted[p.id]=higher.n<n;week[p.id]=await myWeek(env,p.id)}}catch(e){}
    try{await env.LOBBY.get(env.LOBBY.idFromName("main")).fetch("https://lobby/end",{method:"POST",body:this.data.id})}catch(e){}
    const bonus={};
    try{if(w!==null){const every=(await getSetting(env,"winbonus",{every:3})).every|0;
      if(every>0){const r2=await env.DB.prepare("SELECT wins FROM players WHERE id=?").bind(w).first();
        if(r2&&r2.wins%every===0){await env.DB.prepare("UPDATE players SET credits=credits+1 WHERE id=?").bind(w).run();bonus[w]=1}}}}catch(e){}
    for(const w2 of this.socks.values())try{w2.send(JSON.stringify({t:"points",pts:{[A.id]:pts(A.id),[B.id]:pts(B.id)},bonus,counted,week}))}catch(e){}
    setTimeout(()=>{for(const w2 of [...this.socks.values(),...this.watch])try{w2.close(1000,"done")}catch(e){}},6000);
  }
}
