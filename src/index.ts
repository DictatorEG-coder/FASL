import { STORIES, type Story, type Scene } from "./stories";
import { TESTS, findTest, scoreTest, careerDepartments } from "./tests";
import { createStoryState, applyEffects, stateSummary, buildStoryReview, availableByState, type StoryState } from "./story-engine";
import { QUIZ_QUESTIONS } from "./quiz";
import { DAILY_QUOTES, USER_QUOTES, DICTATOR_STYLE_QUOTES, FASL_REPLIES } from "./daily-content";
import { DICTATOR_SIGNATURE_QUOTES } from "./dictator-quotes";

interface Env {
  DB: D1Database;
  BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
  ADMIN_IDS?: string;
  APP_NAME?: string;
  POLL_DELAY_SECONDS?: string;
  POLL_DURATION_SECONDS?: string;
  FRIDAY_REMINDER_ENABLED?: string;
}
type TgMessage = { message_id:number; chat:{id:number;type:string;title?:string}; from?:{id:number;first_name?:string;username?:string}; text?:string };
type TgUpdate = { update_id:number; message?:TgMessage; callback_query?:{id:string;from:{id:number;first_name?:string;username?:string};message?:TgMessage;data?:string}; poll?:{id:string;is_closed:boolean;options:{text:string;voter_count:number}[]}; my_chat_member?:unknown };
type Session = {session_id:string;chat_id:string;user_id:string;story_id:string;scene_id:string;status:string;mode:"private"|"group";poll_id:string|null;poll_message_id?:number|null;pending_poll_scene:string|null;poll_due_at:number|null};
type TestSession = { testId:string; chatId:string; userId:string; questionIndex:number; answers:number[] };
type QuizSession = {session_id:string;chat_id:string;user_id:string;question_index:number;question_order_json:string;answers_json:string;status:"active"|"completed"|"abandoned"};
const json = (v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json; charset=utf-8"}});
const now = ()=>Math.floor(Date.now()/1000);
const id = ()=>crypto.randomUUID();
const parse = <T>(s:string)=>JSON.parse(s) as T;
const stateKey = (sessionId:string)=>"story-state:"+sessionId;
async function loadStoryState(db:D1Database,sessionId:string,timeLimit=90):Promise<StoryState>{
  const row=await db.prepare("SELECT value FROM settings WHERE key=?").bind(stateKey(sessionId)).first<{value:string}>();
  if(!row)return createStoryState(timeLimit);
  try{const value=parse<StoryState>(row.value);if(value.version===1&&typeof value.timeRemaining==="number"&&Array.isArray(value.flags))return value;}catch(e){console.error("invalid story state",e);}
  return createStoryState(timeLimit);
}
async function saveStoryState(db:D1Database,sessionId:string,state:StoryState){
  await db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(stateKey(sessionId),JSON.stringify(state)).run();
}

async function tg(env:Env,method:string,payload:Record<string,unknown>={}) {
  const r=await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
  const data=await r.json() as {ok:boolean;result:any;description?:string};
  if(!r.ok||!data.ok) throw new Error(data.description||`Telegram API ${method} failed`);
  return data.result;
}
async function send(env:Env,chat_id:string,text:string,reply_markup?:unknown) {
  return tg(env,"sendMessage",{chat_id,text,parse_mode:"HTML",disable_web_page_preview:true,...(reply_markup?{reply_markup}:{})});
}
async function sendPhoto(env:Env,chat_id:string,photo:string,caption:string,reply_markup?:unknown) {
  return tg(env,"sendPhoto",{chat_id,photo,caption,parse_mode:"HTML",...(reply_markup?{reply_markup}:{})});
}
async function showMainMenu(env:Env,chatId:string){
  const count=await env.DB.prepare("SELECT COUNT(*) n FROM stories WHERE active=1").first<{n:number}>();
  const storyCount=count?.n??STORIES.length;
  await send(env,chatId,`<b>أهلًا بك في فَصْل</b>\n\nاختر ما تريد من الأزرار، ولن تحتاج إلى حفظ الأوامر.\n\n📚 القصص التفاعلية: ${storyCount} قصة\n🧠 الاختبارات: ${TESTS.length} اختبارات\n🏁 بنك الأسئلة: ${QUIZ_QUESTIONS.length} سؤالًا\n✦ الحكمة: بحد أقصى حكمتين يوميًا.`,{inline_keyboard:[
    [{text:`📚 القصص (${storyCount})`,callback_data:"cat:menu"}],
    [{text:`🧠 الاختبارات (${TESTS.length})`,callback_data:"tests:menu"},{text:`🏁 الأسئلة (${QUIZ_QUESTIONS.length})`,callback_data:"quiz:menu"}],
    [{text:"✦ حكمة اليوم",callback_data:"daily:quote"}]
  ]});
}
async function showGamesMenu(env:Env,chatId:string){
  const count=await env.DB.prepare("SELECT COUNT(*) n FROM stories WHERE active=1").first<{n:number}>();
  const storyCount=count?.n??STORIES.length;
  await send(env,chatId,`<b>🎮 ألعاب وأنشطة فَصْل</b>\n\nلدينا ${storyCount} قصة تفاعلية، و${TESTS.length} اختبارات، وتحدي معلومات عامة يضم ${QUIZ_QUESTIONS.length} سؤالًا.\n\nاكتب «قصة» لعرض القصص، أو «اختبار» لعرض الاختبارات، أو «سؤال» لبدء التحدي، أو «حكمة» للحصول على حكمة. ويمكنك استخدام الأزرار مباشرة:`,{inline_keyboard:[
    [{text:`📚 القصص · ${storyCount}`,callback_data:"cat:menu"}],
    [{text:`🧠 الاختبارات · ${TESTS.length}`,callback_data:"tests:menu"}],
    [{text:`🏁 تحدي الأسئلة · ${QUIZ_QUESTIONS.length}`,callback_data:"quiz:menu"}],
    [{text:"✦ حكمة اليوم",callback_data:"daily:quote"}]
  ]});
}
async function registerTelegramCommands(env:Env){
  const key="telegram-commands-v1";
  const saved=await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first<{value:string}>();
  if(saved)return;
  const commands=[
    {command:"start",description:"القائمة الرئيسية"},
    {command:"menu",description:"عرض أزرار فَصْل"},
    {command:"stories",description:"مكتبة القصص"},
    {command:"tests",description:"الاختبارات"},
    {command:"quiz",description:"تحدي الأسئلة"},
    {command:"help",description:"المساعدة"},
    {command:"stop",description:"إيقاف القصة الحالية"}
  ];
  try{
    await tg(env,"setMyCommands",{commands,scope:{type:"default"}});
    await tg(env,"setMyCommands",{commands,scope:{type:"all_group_chats"}});
    await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)").bind(key,"registered").run();
  }catch(error){console.error("Telegram command registration failed",error);}
}
async function resolveCaseEnding(env:Env,s:Session,story:Story){
  const file=story.caseFile;
  if(!file)return {title:"القضية حُلّت",text:story.title};
  const [clues,interrogations]=await Promise.all([
    env.DB.prepare("SELECT clue_id FROM session_clues WHERE session_id=?").bind(s.session_id).all<{clue_id:string}>(),
    env.DB.prepare("SELECT question_key FROM session_interrogations WHERE session_id=?").bind(s.session_id).all<{question_key:string}>()
  ]);
  const clueSet=new Set(clues.results.map(x=>x.clue_id));
  const interrogationSet=new Set(interrogations.results.map(x=>x.question_key));
  const ending=file.endings?.find(x=>x.requiredClues.every(id=>clueSet.has(id))&&x.requiredInterrogations.every(key=>interrogationSet.has(key)));
  return ending?{title:ending.title,text:ending.text}:file.defaultEnding||{title:"القضية حُلّت",text:file.explanation};
}
async function showCaseResolution(env:Env,s:Session,story:Story){
  const ending=await resolveCaseEnding(env,s,story);
  await send(env,s.chat_id,`<b>أحسنتم! حلّت المجموعة القضية.</b>\n\n<b>${escapeHtml(ending.title)}</b>\n${escapeHtml(ending.text)}\n\n<b>انتهى التحقيق.</b>`);
  await finish(env,s,{text:ending.title,ending:true},story);
}
async function showInterrogationMenu(env:Env,s:Session,story:Story){
  const suspects=story.caseFile?.suspects||[];if(!suspects.length)return;
  await send(env,s.chat_id,"<b>🕵️ غرفة الاستجواب</b>\nاختر شخصًا لمواجهته. يمكنك العودة إلى هنا بعد جمع أدلة جديدة.",{inline_keyboard:suspects.map(x=>[{text:x.name,callback_data:`suspect:${s.session_id}:${x.id}`}])});
}
async function eligibleChoices(env:Env,sessionId:string,choices:NonNullable<Scene["choices"]>){
  const rows=await env.DB.prepare("SELECT clue_id FROM session_clues WHERE session_id=?").bind(sessionId).all<{clue_id:string}>();
  const state=await loadStoryState(env.DB,sessionId);
  const flags=[...new Set([...rows.results.map(x=>x.clue_id),...state.flags])];
  return availableByState(choices,{...state,flags});
}
async function grantChoiceEffects(env:Env,sessionId:string,choice:NonNullable<Scene["choices"]>[number]){
  for(const clue of choice.grants||[]) await env.DB.prepare("INSERT OR IGNORE INTO session_clues(session_id,clue_id,title,detail) VALUES(?,?,?,?)").bind(sessionId,clue.id,clue.title,clue.detail).run();
  if(choice.effects){const state=await loadStoryState(env.DB,sessionId);await saveStoryState(env.DB,sessionId,applyEffects(state,choice.effects,"choice:"+choice.text));}
}
async function showChoices(env:Env,chatId:string,sessionId:string,choices:NonNullable<Scene["choices"]>) {
  const available=await eligibleChoices(env,sessionId,choices);
  for(let i=0;i<available.length;i++){
    const choice=available[i];
    const markup={inline_keyboard:[[{text:choice.text,callback_data:`choose:${sessionId}:${i}`}]]};
    if(choice.image){
      try{await sendPhoto(env,chatId,choice.image,`<b>${escapeHtml(choice.text)}</b>`,markup);}
      catch(e){console.error("choice image failed",e);await send(env,chatId,`<b>${escapeHtml(choice.text)}</b>`,markup);}
    } else await send(env,chatId,`<b>${escapeHtml(choice.text)}</b>`,markup);
  }
}
function escapeHtml(s:string){return s.replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]!));}
function isAdmin(env:Env,userId:string){return (env.ADMIN_IDS||"").split(",").map(x=>x.trim()).filter(Boolean).includes(userId);}
async function storyById(db:D1Database,storyId:string):Promise<Story|null>{
  const row=await db.prepare("SELECT content_json FROM stories WHERE story_id=?").bind(storyId).first<{content_json:string}>();
  if(row)return parse<Story>(row.content_json);
  return STORIES.find(s=>s.id===storyId)||null;
}
const RETIRED_STORY_IDS=["the-empty-ship","the-breathing-room","tomorrows-letter","city-without-shadows","the-locked-room","seventy-two-hours","the-vanished-expedition"];
let quizSchemaReady=false;
async function ensureQuizSchema(db:D1Database){
  if(quizSchemaReady)return;
  await db.prepare("CREATE TABLE IF NOT EXISTS quiz_sessions (session_id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, user_id TEXT NOT NULL, question_index INTEGER NOT NULL DEFAULT 0 CHECK(question_index BETWEEN 0 AND 15), question_order_json TEXT NOT NULL, answers_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL CHECK(status IN ('active','completed','abandoned')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at TEXT)").run();
  await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_one_active_per_player ON quiz_sessions(chat_id,user_id) WHERE status='active'").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_quiz_sessions_user ON quiz_sessions(user_id,created_at)").run();
  quizSchemaReady=true;
}
async function ensureSeed(db:D1Database){
  await ensureQuizSchema(db);
  for(const s of STORIES) await db.prepare("INSERT INTO stories(story_id,title,description,genre,estimated_minutes,content_json) VALUES(?,?,?,?,?,?) ON CONFLICT(story_id) DO UPDATE SET title=excluded.title,description=excluded.description,genre=excluded.genre,estimated_minutes=excluded.estimated_minutes,content_json=excluded.content_json WHERE stories.title!=excluded.title OR stories.description!=excluded.description OR stories.genre!=excluded.genre OR stories.estimated_minutes!=excluded.estimated_minutes OR stories.content_json!=excluded.content_json").bind(s.id,s.title,s.description,s.genre,s.minutes,JSON.stringify(s)).run();
  for(const retiredId of RETIRED_STORY_IDS)await db.prepare("UPDATE stories SET active=0 WHERE story_id=? AND active!=0").bind(retiredId).run();
}
async function recordUser(env:Env,m:TgMessage){
  if(m.from) await env.DB.prepare("INSERT INTO users(telegram_id,first_name,username) VALUES(?,?,?) ON CONFLICT(telegram_id) DO UPDATE SET first_name=excluded.first_name,username=excluded.username,last_seen_at=CURRENT_TIMESTAMP").bind(String(m.from.id),m.from.first_name||"",m.from.username||null).run();
  await env.DB.prepare("INSERT INTO chats(chat_id,chat_type,title) VALUES(?,?,?) ON CONFLICT(chat_id) DO UPDATE SET title=excluded.title,last_seen_at=CURRENT_TIMESTAMP").bind(String(m.chat.id),m.chat.type,m.chat.title||null).run();
}
const STORY_CATEGORY_LABELS:Record<string,string>={investigation:"🕵️ التحقيق في القضايا",horror_mystery:"👁️ الرعب والغموض",mystery:"🧩 الغموض والتشويق",adventure:"🧭 المغامرات والاستكشاف",survival:"🏕️ النجاة والكوارث",historical:"📜 القصص الواقعية والتاريخية",literary:"📚 الأدب والروايات",science_fiction:"🚀 الخيال العلمي والدراما"};

function shuffleQuizTier(values:number[]){const result=[...values];for(let i=result.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[result[i],result[j]]=[result[j]!,result[i]!];}return result;}
function createQuizOrder(){const levels=["سهل","متوسط","صعب","صعب جدًا","خبير"];return levels.flatMap(level=>shuffleQuizTier(QUIZ_QUESTIONS.map((question,index)=>question.difficulty===level?index:-1).filter(index=>index>=0)).slice(0,3));}
async function showQuizMenu(env:Env,chatId:string){
  await send(env,chatId,"<b>🏁 تحدّي فَصْل — ${QUIZ_QUESTIONS.length} سؤالًا في البنك</b>\n\nتتكون الجولة الواحدة من 15 سؤالًا متدرجًا من السهل إلى مستوى الخبير، وتُختار الأسئلة عشوائيًا من البنك: ثلاثة أسئلة من كل مستوى. بعد كل إجابة يظهر التصحيح والتفسير والمصدر.\n\nيمكنك اللعب هنا أو في الخاص، ولكل لاعب جلسة مستقلة.",{inline_keyboard:[[{text:"🚀 ابدأ التحدي · 15 سؤالًا",callback_data:"quiz:start"}],[{text:"↩️ القائمة الرئيسية",callback_data:"menu:main"}]]});
}
async function renderQuizQuestion(env:Env,session:QuizSession){
  const order=parse<number[]>(session.question_order_json),questionIndex=session.question_index;
  const question=QUIZ_QUESTIONS[order[questionIndex]??-1];if(!question)return;
  const keyboard=question.options.map((option,index)=>[{text:option,callback_data:`quiz:answer:${session.session_id}:${questionIndex}:${index}`}]);
  await send(env,session.chat_id,`<b>🏁 تحدي فَصْل</b> · السؤال ${questionIndex+1}/15\nالمستوى: <b>${question.difficulty}</b>\n\n${escapeHtml(question.prompt)}`,{inline_keyboard:keyboard});
}
async function startQuiz(env:Env,chatId:string,userId:string){
  let session=await env.DB.prepare("SELECT * FROM quiz_sessions WHERE chat_id=? AND user_id=? AND status='active'").bind(chatId,userId).first<QuizSession>();
  if(!session){
    const sessionId=id(),order=createQuizOrder();
    await env.DB.prepare("INSERT OR IGNORE INTO quiz_sessions(session_id,chat_id,user_id,question_index,question_order_json,answers_json,status) VALUES(?,?,?,0,?,'[]','active')").bind(sessionId,chatId,userId,JSON.stringify(order)).run();
    session=await env.DB.prepare("SELECT * FROM quiz_sessions WHERE chat_id=? AND user_id=? AND status='active'").bind(chatId,userId).first<QuizSession>();
  }
  if(!session){await send(env,chatId,"تعذر بدء التحدي الآن. حاول مرة أخرى.");return;}
  if(session.question_index===0&&session.answers_json==="[]")await send(env,chatId,"بدأت الجولة! ركّز جيدًا؛ فالصعوبة ترتفع كل ثلاثة أسئلة.");
  await renderQuizQuestion(env,session);
}
async function answerQuiz(env:Env,chatId:string,userId:string,sessionId:string,indexText:string,optionText:string){
  const session=await env.DB.prepare("SELECT * FROM quiz_sessions WHERE session_id=?").bind(sessionId).first<QuizSession>();
  const questionIndex=Number(indexText),optionIndex=Number(optionText);
  if(!session||session.chat_id!==chatId||session.user_id!==userId){await send(env,chatId,"هذا التحدي لا يخص حسابك.");return;}
  if(session.status!=="active"||questionIndex!==session.question_index){await send(env,chatId,"تم تسجيل إجابة هذا السؤال بالفعل أو أن الزر لم يعد صالحًا.");return;}
  const order=parse<number[]>(session.question_order_json),question=QUIZ_QUESTIONS[order[questionIndex]??-1];
  if(!question||!Number.isInteger(optionIndex)||optionIndex<0||optionIndex>=question.options.length){await send(env,chatId,"اختيار غير صالح.");return;}
  const answers=parse<number[]>(session.answers_json);answers.push(optionIndex);
  const nextIndex=questionIndex+1,finished=nextIndex===15;
  const update=await env.DB.prepare("UPDATE quiz_sessions SET answers_json=?,question_index=?,status=?,updated_at=CURRENT_TIMESTAMP,finished_at=CASE WHEN ?=1 THEN CURRENT_TIMESTAMP ELSE finished_at END WHERE session_id=? AND chat_id=? AND user_id=? AND status='active' AND question_index=?").bind(JSON.stringify(answers),nextIndex,finished?"completed":"active",finished?1:0,sessionId,chatId,userId,questionIndex).run();
  if(!update.meta.changes){await send(env,chatId,"وصلت إجابة أخرى أولًا؛ لم نحتسب ضغطتك المكررة.");return;}
  const correct=optionIndex===question.correctIndex;
  const source=`\n\nالمصدر: <a href="${escapeHtml(question.sourceUrl)}">${escapeHtml(question.sourceTitle)}</a>`;
  const feedback=(correct?"<b>✅ إجابة صحيحة!</b>":"<b>❌ ليست الإجابة الصحيحة.</b>")+"\nالإجابة الصحيحة: <b>"+escapeHtml(question.options[question.correctIndex])+"</b>\n\n"+escapeHtml(question.explanation)+source;
  await send(env,chatId,feedback);
  if(!finished){
    const updated={...session,question_index:nextIndex,answers_json:JSON.stringify(answers)};
    await renderQuizQuestion(env,updated);return;
  }
  const correctCount=answers.reduce((score,answer,i)=>score+(answer===QUIZ_QUESTIONS[order[i]]!.correctIndex?1:0),0);
  const passed=correctCount>=12;
  const message=passed?"🏆 <b>أحسنت! اجتزت التحدي.</b>":"انتهت الجولة. لم تصل إلى درجة الاجتياز هذه المرة، والمحاولة القادمة بانتظارك.";
  await send(env,chatId,`<b>النتيجة النهائية</b>\n\n${message}\nدرجتك: <b>${correctCount} من 15</b>\nحد الاجتياز: 12 من 15\n\n${correctCount===15?"علامة كاملة! مستوى خبير فعلًا.":passed?"أداء رائع؛ واصل توسيع معرفتك.":"راجع الشروحات والمصادر ثم جرّب من جديد."}`,{inline_keyboard:[[{text:"🔁 أعد المحاولة",callback_data:"quiz:start"}],[{text:"📚 قائمة التحدي",callback_data:"quiz:menu"}]]});
}


async function nextFaslReply(env:Env,chatId:string){
  const key="fasl-reply:"+chatId;
  for(let attempt=0;attempt<6;attempt++){
    const row=await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first<{value:string}>();
    const previous=row?Number(row.value):-1;
    let next=Math.floor(Math.random()*FASL_REPLIES.length);
    if(FASL_REPLIES.length>1&&next===previous)next=(next+1+Math.floor(Math.random()*(FASL_REPLIES.length-1)))%FASL_REPLIES.length;
    if(!row){
      const inserted=await env.DB.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)").bind(key,String(next)).run();
      if(inserted.meta.changes)return FASL_REPLIES[next]!;
    }else{
      const updated=await env.DB.prepare("UPDATE settings SET value=? WHERE key=? AND value=?").bind(String(next),key,row.value).run();
      if(updated.meta.changes)return FASL_REPLIES[next]!;
    }
  }
  return FASL_REPLIES[Math.floor(Math.random()*FASL_REPLIES.length)]!;
}
async function publishDailyQuote(env:Env){
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
  const part=(type:string)=>parts.find(x=>x.type===type)?.value||"";
  const hour=Number(part("hour")),minute=Number(part("minute"));
  // One shared selection per Cairo date; repeated cron invocations only retry undelivered chats.
  if(hour!==15||minute>4)return;
  const date=`${part("year")}-${part("month")}-${part("day")}`;
  let selected=await env.DB.prepare("SELECT quote_key,quote_text,attribution,source_label FROM daily_quote_selections WHERE date_key=?").bind(date).first<{quote_key:string;quote_text:string;attribution:string;source_label:string}>();
  if(!selected){
    const candidates:{quote_key:string;quote_text:string;attribution:string;source_label:string}[]=[];
    USER_QUOTES.forEach((quote,index)=>candidates.push({quote_key:`user:${index}`,quote_text:quote,attribution:"من كتابات Dictator_EG",source_label:"كتابات المستخدم"}));
    DICTATOR_STYLE_QUOTES.forEach((quote,index)=>candidates.push({quote_key:`style:${index}`,quote_text:quote,attribution:"صياغة مستلهمة من أسلوب Dictator_EG",source_label:"صياغات مستلهمة"}));
    DAILY_QUOTES.forEach((quote,index)=>candidates.push({quote_key:`fasl:${index}`,quote_text:quote,attribution:"حكمة أصلية من كتابة فَصْل",source_label:"حكم فَصْل"}));
    DICTATOR_SIGNATURE_QUOTES.forEach((quote,index)=>candidates.push({quote_key:`signature:${index}`,quote_text:quote,attribution:"— الديكتاتور 🥀",source_label:"مختارات الديكتاتور"}));
    const bookRows=await env.DB.prepare("SELECT id,quote_text,book_title,author FROM book_quotes WHERE active=1").all<{id:string;quote_text:string;book_title:string;author:string}>();
    for(const row of bookRows.results)candidates.push({quote_key:`book:${row.id}`,quote_text:row.quote_text,attribution:`«${row.book_title}» — ${row.author}`,source_label:"اقتباسات الكتب والشعر والأدب"});
    const usedRows=await env.DB.prepare("SELECT quote_key FROM daily_quote_history").all<{quote_key:string}>();
    const used=new Set(usedRows.results.map(row=>row.quote_key));
    let available=candidates.filter(item=>!used.has(item.quote_key));
    if(!available.length){
      await env.DB.prepare("DELETE FROM daily_quote_history").run();
      available=candidates;
    }
    if(!available.length){console.error("daily quote library is empty");return;}
    const choice=available[Math.floor(Math.random()*available.length)]!;
    await env.DB.prepare("INSERT OR IGNORE INTO daily_quote_selections(date_key,quote_key,quote_text,attribution,source_label) VALUES(?,?,?,?,?)").bind(date,choice.quote_key,choice.quote_text,choice.attribution,choice.source_label).run();
    selected=await env.DB.prepare("SELECT quote_key,quote_text,attribution,source_label FROM daily_quote_selections WHERE date_key=?").bind(date).first<{quote_key:string;quote_text:string;attribution:string;source_label:string}>();
    if(!selected)return;
    await env.DB.prepare("INSERT OR IGNORE INTO daily_quote_history(quote_key) VALUES(?)").bind(selected.quote_key).run();
  }
  const chats=await env.DB.prepare("SELECT chat_id FROM chats").all<{chat_id:string}>();
  for(const chat of chats.results){
    const claim=await env.DB.prepare("INSERT OR IGNORE INTO daily_quote_deliveries(slot_key,chat_id) VALUES(?,?)").bind(date,chat.chat_id).run();
    if(!claim.meta.changes)continue;
    try{
      await send(env,chat.chat_id,"<b>✦ اقتباس اليوم من مكتبة فَصْل ✦</b>\\n\\n"+escapeHtml(selected.quote_text)+"\\n\\n<i>"+escapeHtml(selected.attribution)+"</i>");
    }catch(error){
      console.error("daily quote delivery failed",chat.chat_id,error);
      await env.DB.prepare("DELETE FROM daily_quote_deliveries WHERE slot_key=? AND chat_id=?").bind(date,chat.chat_id).run();
    }
  }
  await env.DB.prepare("DELETE FROM daily_quote_deliveries WHERE delivered_at < datetime('now','-90 days')").run();
}

function cairoDateKey(){
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const part=(type:string)=>parts.find(x=>x.type===type)?.value||"";
  return part("year")+"-"+part("month")+"-"+part("day");
}
async function sendManualQuote(env:Env,chatId:string,userId:string){
  if(!userId){await send(env,chatId,"لا أستطيع تحديد صاحب الطلب؛ حاول مرة أخرى.");return;}
  const date=cairoDateKey();
  const claim=await env.DB.prepare("INSERT INTO manual_quote_usage(user_id,local_date,used_count) VALUES(?,?,1) ON CONFLICT(user_id) DO UPDATE SET local_date=excluded.local_date,used_count=CASE WHEN manual_quote_usage.local_date=excluded.local_date THEN manual_quote_usage.used_count+1 ELSE 1 END WHERE manual_quote_usage.local_date!=excluded.local_date OR manual_quote_usage.used_count<2").bind(userId,date).run();
  if(!claim.meta.changes){
    await send(env,chatId,"يبدو أنك استوفيت نصيبك من الحكمة اليوم. لا تُكثر الطرق على بابها؛ دع ما قرأته يأخذ وقته فيك. غدًا لنا معها لقاء جديد. 🖤");
    return;
  }
  const useSignatureQuote=Math.random()<0.5;
  const quote=useSignatureQuote
    ? DICTATOR_SIGNATURE_QUOTES[Math.floor(Math.random()*DICTATOR_SIGNATURE_QUOTES.length)]!
    : DAILY_QUOTES[Math.floor(Math.random()*DAILY_QUOTES.length)]!;
  const attribution=useSignatureQuote?"\n\n<i>— الديكتاتور 🥀</i>":"\n\n<i>نص أصلي من كتابة فَصْل</i>";
  const row=await env.DB.prepare("SELECT used_count FROM manual_quote_usage WHERE user_id=? AND local_date=?").bind(userId,date).first<{used_count:number}>();
  try{
    await send(env,chatId,"<b>✦ حكمة لك ✦</b>\n\n"+escapeHtml(quote)+attribution+`\n\n<i>استهلكت ${row?.used_count||1} من حكمتين متاحتين اليوم.</i>`,{inline_keyboard:[[{text:"✦ حكمة أخرى",callback_data:"daily:quote"},{text:"القائمة الرئيسية",callback_data:"menu:main"}]]});
  }catch(error){
    await env.DB.prepare("UPDATE manual_quote_usage SET used_count=MAX(0,used_count-1) WHERE user_id=? AND local_date=?").bind(userId,date).run();
    throw error;
  }
}
async function showTestsMenu(env:Env,chatId:string){
  const keyboard=TESTS.map(test=>[{text:test.title,callback_data:"test:start:"+test.id}]);
  keyboard.push([{text:"↩️ القائمة الرئيسية",callback_data:"menu:main"}]);
  await send(env,chatId,"<b>🧠 اختبارات فَصْل · "+TESTS.length+" اختبارات</b>\n\nاختبارات تفاعلية لاستكشاف أسلوب التفكير والميول المهنية والقدرات. النتائج استرشادية وليست تشخيصًا نفسيًا أو قرار توظيف. الاختبارات الشخصية تُجرى في الخاص لحماية إجاباتك.",{inline_keyboard:keyboard});
}
async function renderTestQuestion(env:Env,sessionId:string,session:TestSession){
  const test=findTest(session.testId);if(!test)return;
  const question=test.questions[session.questionIndex];if(!question)return;
  const keyboard=question.options.map((option,index)=>[{text:option.text,callback_data:"test:answer:"+sessionId+":"+session.questionIndex+":"+index}]);
  const sourceLine=session.questionIndex===0&&test.sourceNote?"\n\n<blockquote>"+escapeHtml(test.sourceNote)+"</blockquote>":"";
  await send(env,session.chatId,"<b>"+escapeHtml(test.title)+"</b>\nالسؤال "+(session.questionIndex+1)+" من "+test.questions.length+"\n\n"+escapeHtml(question.prompt)+sourceLine,{inline_keyboard:keyboard});
}
async function finishTest(env:Env,sessionId:string,session:TestSession){
  const test=findTest(session.testId);if(!test)return;
  const result=scoreTest(test,session.answers),primary=test.results[result.primary],secondary=test.results[result.secondary];
  if(test.kind==="aptitude"){
    const detail=test.questions.map((question,index)=>"<b>"+(index+1)+". "+escapeHtml(question.prompt)+"</b>\n"+(session.answers[index]===question.correctIndex?"<b>إجابة صحيحة.</b> ":"<b>الإجابة الصحيحة: "+escapeHtml(question.options[question.correctIndex!].text)+".</b> ")+escapeHtml(question.explanation||"")).join("\n\n");
    const band=result.accuracy!>=80?"قوي جدًا":result.accuracy!>=60?"جيد":result.accuracy!>=40?"متوسط ويستفيد من التدريب":"يحتاج إلى تدريب وممارسة";
    await send(env,session.chatId,"<b>نتيجة اختبار القدرات والاستدلال</b>\n\n<b>"+result.correctCount+" من "+test.questions.length+"</b> — دقة "+result.accuracy+"%\nمستواك في هذه الجولة: <b>"+band+"</b>\n\n"+detail+"\n\n<i>هذا اختبار قصير غير معياري؛ النتيجة لا تعادل اختبار ذكاء أو تقييم توظيف رسميًا.</i>",{inline_keyboard:[[{text:"🔁 أعد الاختبار",callback_data:"test:start:"+test.id}],[{text:"🧠 اختبارات أخرى",callback_data:"tests:menu"}]]});
    await env.DB.prepare("DELETE FROM settings WHERE key=?").bind("test-session:"+sessionId).run();
    return;
  }

  if(test.kind==="big-five"){
    const traits:[keyof typeof test.results,string][]=[
      ["extraversion","الانبساط"],
      ["agreeableness","التوافق والود"],
      ["conscientiousness","يقظة الضمير والتنظيم"],
      ["emotionalStability","الاستقرار الانفعالي"],
      ["openness","الانفتاح على الخبرة"]
    ];
    const detail=traits.map(([key,label])=>{
      const mean=(result.scores[key]/10).toFixed(1);
      return "<b>"+label+": "+mean+" / 5</b>\n"+escapeHtml(test.results[key].description);
    }).join("\n\n");
    const report="<b>نتيجتك في مقياس السمات الخمس الكبرى</b>\n\n"+detail+
      "\n\n<i>الدرجات متوسطات إجاباتك على البنود، وليست ترتيبًا مقارنةً بالسكان أو تشخيصًا نفسيًا. الصياغة العربية ترجمة عملنا وليست النسخة العربية المنشورة التي خضعت لدراسة مستقلة؛ لذلك تُستخدم للاستكشاف الذاتي فقط.</i>"+
      "\n\nالمصدر العلمي: IPIP Big-Five Factor Markers — Goldberg (1992).\nhttps://ipip.ori.org/newBigFive5broadKey.htm";
    await send(env,session.chatId,report,{inline_keyboard:[[{text:"🔁 أعد الاختبار",callback_data:"test:start:"+test.id}],[{text:"🧠 اختبارات أخرى",callback_data:"tests:menu"},{text:"📚 مكتبة القصص",callback_data:"cat:menu"}]]});
    await env.DB.prepare("DELETE FROM settings WHERE key=?").bind("test-session:"+sessionId).run();
    return;
  }
  const departments=session.testId==="career"?careerDepartments(result.primary,result.secondary):[];
  const characterNames:Record<string,string>={analysis:"شيرلوك هولمز",creation:"توني ستارك",action:"لارا كروفت",people:"هيرميون غرينجر",strategy:"باتمان",exploration:"إنديانا جونز",organization:"كابتن أمريكا"};
  const title=session.testId==="character"?"أقرب نموذج خيالي إليك: "+characterNames[result.primary]:primary.title;
  const scoreLines=(Object.entries(result.scores) as [string,number][]).sort((x,y)=>y[1]-x[1]).map(([axis,value])=>test.results[axis as keyof typeof test.results].title+": "+value).join("\n");
  const extra=session.testId==="career"
    ? "\n\n<b>مجالات قد تناسب ميولك:</b>\n"+departments.map(x=>"• "+escapeHtml(x)).join("\n")+"\n\nهذه اقتراحات استكشافية مستوحاة من أطر الاهتمامات المهنية، وليست اختبار RIASEC معياريًا أو حكمًا على أهليتك لوظيفة."
    : session.testId==="character"
      ? "\n\nالتشابه هنا في أسلوب التفكير والصفات التي ظهرت من إجاباتك، وليس تطابقًا حرفيًا مع الشخصية."
      : "\n\n<b>مجال ثانوي ظاهر في إجاباتك:</b> "+escapeHtml(secondary.title)+" — "+escapeHtml(secondary.description);
  const report="<b>نتيجتك في "+escapeHtml(test.title)+"</b>\n\n<b>"+escapeHtml(title)+"</b>\n"+escapeHtml(primary.description)+"\n\n<b>نقاط القوة:</b> "+escapeHtml(primary.strengths)+"\n<b>ما يمكنك تطويره:</b> "+escapeHtml(primary.improve)+"\n<b>مجالات قريبة:</b> "+escapeHtml(primary.match)+extra+"\n\n<b>ملف درجاتك:</b>\n"+scoreLines+"\n\n<i>نتيجة هذا الاختبار القصير استرشادية وليست تقييمًا نفسيًا أو مهنيًا معتمدًا.</i>";
  await send(env,session.chatId,report,{inline_keyboard:[[{text:"🔁 أعد الاختبار",callback_data:"test:start:"+test.id}],[{text:"🧠 اختبارات أخرى",callback_data:"tests:menu"},{text:"📚 مكتبة القصص",callback_data:"cat:menu"}]]});
  await env.DB.prepare("DELETE FROM settings WHERE key=?").bind("test-session:"+sessionId).run();
}
async function listStories(env:Env,chatId:string,category?:string){
  const rows=await env.DB.prepare("SELECT story_id,title,description,genre,estimated_minutes,content_json FROM stories WHERE active=1 ORDER BY created_at").all<{story_id:string;title:string;description:string;genre:string;estimated_minutes:number;content_json:string}>();
  const active=rows.results.map(row=>({row,story:parse<Story>(row.content_json)}));
  if(!category){
    const counts=new Map<string,number>();
    for(const item of active){const key=item.story.category||"mystery";counts.set(key,(counts.get(key)||0)+1);}
    const keyboard=Object.entries(STORY_CATEGORY_LABELS).filter(([key])=>(counts.get(key)||0)>0).map(([key,label])=>[{text:`${label} · ${counts.get(key)}`,callback_data:`cat:${key}`}]);
    if(!keyboard.length){await send(env,chatId,"لا توجد قصص متاحة حاليًا.");return;}
    keyboard.push([{text:"🧠 الاختبارات",callback_data:"tests:menu"}]);
    keyboard.push([{text:"🏁 تحدي المعلومات العامة",callback_data:"quiz:menu"}]);
    await send(env,chatId,`<b>مكتبة فَصْل · ${active.length} قصة متاحة</b>\nاختر القسم الذي يناسبك:`,{inline_keyboard:keyboard});return;
  }
  const selected=active.filter(item=>category==="all"||item.story.category===category);
  const keyboard=selected.map(({row})=>[{text:`${row.title} · ${row.estimated_minutes} د`,callback_data:`play:${row.story_id}`}]);
  keyboard.push([{text:"↩️ أقسام المكتبة",callback_data:"cat:menu"}]);
  const label=STORY_CATEGORY_LABELS[category]||"كل القصص";
  if(!selected.length){await send(env,chatId,"لا توجد قصص منشورة في هذا القسم حاليًا.");return;}
  const summaries=selected.map(({row})=>`<b>${escapeHtml(row.title)}</b>\n${escapeHtml(row.description)}`).join("\n\n");
  await send(env,chatId,`<b>${escapeHtml(label)}</b> · ${selected.length} قصة\n\n${summaries}\n\nاختر القصة من الأزرار:`,{inline_keyboard:keyboard});
}
async function closePollIfOpen(env:Env,s:Session){
  if(s.mode!=="group"||!s.poll_id||!s.poll_message_id)return;
  try{await tg(env,"stopPoll",{chat_id:s.chat_id,message_id:s.poll_message_id});}
  catch(e){console.error("stop poll failed",e);}
}
async function getSession(db:D1Database,chatId:string){return db.prepare("SELECT * FROM sessions WHERE chat_id=? AND status IN ('active','waiting_poll','publishing_poll','polling')").bind(chatId).first<Session>();}
async function showScene(env:Env,session:Session,story:Story,sceneId:string){
  const scene=story.scenes[sceneId]; if(!scene){await send(env,session.chat_id,"حدث خلل في مسار القصة. أوقفنا الجلسة لحماية تقدمك.");return;}
  if(scene.clue) await env.DB.prepare("INSERT OR IGNORE INTO session_clues(session_id,clue_id,title,detail) VALUES(?,?,?,?)").bind(session.session_id,scene.clue.id,scene.clue.title,scene.clue.detail).run();
  let state=await loadStoryState(env.DB,session.session_id,story.timeLimit||90);
  if(scene.opens?.length||scene.resolves?.length){
    state=applyEffects(state,{openLoops:scene.opens,resolveLoops:scene.resolves},"scene:"+sceneId);
    await saveStoryState(env.DB,session.session_id,state);
  }
  const memoryLines=(scene.memoryReactions||[]).filter(reaction=>reaction.requires.every(eventId=>(state.memories||[]).some(memory=>memory.eventId===eventId))).map(reaction=>reaction.text);
  const clueLine=scene.clue?"\n\n<b>اكتشاف جديد: "+escapeHtml(scene.clue.title)+"</b>\n"+escapeHtml(scene.clue.detail):"";
  const sceneText=[scene.text,...memoryLines].join("\n\n")+clueLine;
  const stateLine=(story.timeLimit!==undefined||scene.opens?.length||scene.resolves?.length||scene.choices?.some(c=>c.effects))
    ? "\n\n<blockquote>"+escapeHtml(stateSummary(state,story.loopTitles))+"</blockquote>" : "";
  await env.DB.prepare("UPDATE sessions SET scene_id=?,poll_id=NULL,pending_poll_scene=NULL,poll_due_at=NULL,status='active',updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(sceneId,session.session_id).run();
  if(session.mode==="group"){
    await send(env,session.chat_id,`<b>${escapeHtml(story.title)}</b>\n\n${escapeHtml(sceneText)}${stateLine}`);
    if(story.caseFile) await send(env,session.chat_id,"أدوات التحقيق:",{inline_keyboard:[[{text:"📁 دفتر الأدلة",callback_data:`clues:${session.session_id}`},{text:"🕵️ استجواب المشتبه بهم",callback_data:`interrogate:${session.session_id}`}]]});
    if(scene.ending){await finish(env,session,scene,story);return;}
    await env.DB.prepare("UPDATE sessions SET status='waiting_poll',pending_poll_scene=?,poll_due_at=? WHERE session_id=?").bind(sceneId,now(),session.session_id).run();
    await publishDuePolls(env);
    return;
  }
  if(scene.ending){await send(env,session.chat_id,`<b>${escapeHtml(story.title)}</b>\n\n${escapeHtml(sceneText)}\n\n<b>انتهت القصة.</b>`);await finish(env,session,scene,story);return;}
  await send(env,session.chat_id,`<b>${escapeHtml(story.title)}</b>\n\n${escapeHtml(sceneText)}${stateLine}`);
  await showChoices(env,session.chat_id,session.session_id,scene.choices||[]);
  if(story.caseFile){await send(env,session.chat_id,"أدوات التحقيق:",{inline_keyboard:[[{text:"📁 دفتر الأدلة",callback_data:`clues:${session.session_id}`},{text:"🕵️ استجواب المشتبه بهم",callback_data:`interrogate:${session.session_id}`}]]});}
}
async function sendStoryReview(env:Env,s:Session,story:Story){
  const [state,rows]=await Promise.all([
    loadStoryState(env.DB,s.session_id,story.timeLimit||90),
    env.DB.prepare("SELECT clue_id FROM session_clues WHERE session_id=?").bind(s.session_id).all<{clue_id:string}>()
  ]);
  const allClues=Object.values(story.scenes).flatMap(scene=>[
    ...(scene.clue?[scene.clue]:[]),
    ...(scene.choices||[]).flatMap(choice=>choice.grants||[])
  ]);
  const hasReviewContent=Boolean(story.timeLimit||Object.keys(story.loopTitles||{}).length||story.memoryEvents&&Object.keys(story.memoryEvents).length||allClues.length);
  if(hasReviewContent){
    const review=buildStoryReview(state,allClues,rows.results.map(row=>row.clue_id),story.loopTitles);
    await send(env,s.chat_id,"<b>مراجعة التحقيق والقرارات</b>\n\n"+escapeHtml(review));
  }
  if(story.sourceReferences?.length){const refs=story.sourceReferences.map(ref=>`• <a href="${escapeHtml(ref.url)}">${escapeHtml(ref.title)}</a>`).join("\n");await send(env,s.chat_id,"<b>مراجع القصة:</b>\n"+refs);}
}
async function finish(env:Env,s:Session,scene:Scene,story:Story){
  await env.DB.prepare("UPDATE sessions SET status='finished',updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.session_id).run();
  await sendStoryReview(env,s,story);
  await send(env,s.chat_id,"إذا استمتعت بالقصة، قيّم التجربة:",{inline_keyboard:[[{text:"⭐",callback_data:`rate:${s.session_id}:1`},{text:"⭐⭐",callback_data:`rate:${s.session_id}:2`},{text:"⭐⭐⭐",callback_data:`rate:${s.session_id}:3`},{text:"⭐⭐⭐⭐",callback_data:`rate:${s.session_id}:4`},{text:"⭐⭐⭐⭐⭐",callback_data:`rate:${s.session_id}:5`}]]});
}
async function startStory(env:Env,chatId:string,userId:string,storyId:string,mode:"private"|"group"){
  const story=await storyById(env.DB,storyId);
  const status=await env.DB.prepare("SELECT active FROM stories WHERE story_id=?").bind(storyId).first<{active:number}>();
  if(!story||!status||status.active!==1){await send(env,chatId,"القصة غير متاحة حاليًا.");return;}
  const old=await getSession(env.DB,chatId);
  if(old){await closePollIfOpen(env,old);await env.DB.prepare("UPDATE sessions SET status='stopped',poll_id=NULL,pending_poll_scene=NULL,poll_due_at=NULL WHERE session_id=?").bind(old.session_id).run();}
  const session:Session={session_id:id(),chat_id:chatId,user_id: userId,story_id:storyId,scene_id:story.start,status:"active",mode,poll_id:null,pending_poll_scene:null,poll_due_at:null};
  await env.DB.prepare("INSERT INTO sessions(session_id,chat_id,user_id,story_id,scene_id,status,mode) VALUES(?,?,?,?,?,'active',?)").bind(session.session_id,chatId,userId,storyId,story.start,mode).run();
  await saveStoryState(env.DB,session.session_id,createStoryState(story.timeLimit||90));
  if(story.sourceNote)await send(env,chatId,"<b>ملاحظة حول المصدر:</b> "+escapeHtml(story.sourceNote));
  await showScene(env,session,story,story.start);
}
async function onMessage(env:Env,m:TgMessage){
  await recordUser(env,m);
  const chatId=String(m.chat.id),userId=String(m.from?.id||"");
  const text=(m.text||"").trim();
  const command=(text.split(/\s+/,1)[0]||"").split("@")[0];
  if(command==="/start"){await showMainMenu(env,chatId);return;}
  if(command==="/menu"){await showMainMenu(env,chatId);return;}
  if(command==="/help"){await send(env,chatId,"<b>مساعدة فَصْل</b>\n\nاكتب «ألعاب» لعرض الأنشطة، «قصة» للقصص، «اختبار» للاختبارات، «سؤال» لتحدي المعرفة، أو «حكمة» للحصول على حكمة. ويمكنك استخدام /menu لعرض الأزرار.\n\nالاختبارات الشخصية والمهنية تعمل في الخاص لحماية إجاباتك.");return;}
  if(command==="/stories"){await listStories(env,chatId);return;}
  if(command==="/tests"){await showTestsMenu(env,chatId);return;}
  if(command==="/quiz"){await showQuizMenu(env,chatId);return;}
  if(command==="/stop"){const s=await getSession(env.DB,chatId);if(s){await closePollIfOpen(env,s);await env.DB.prepare("UPDATE sessions SET status='stopped',poll_id=NULL,pending_poll_scene=NULL,poll_due_at=NULL WHERE session_id=?").bind(s.session_id).run();await send(env,chatId,"أُوقفت الجلسة. يمكنك بدء قصة جديدة عبر /stories.");}else await send(env,chatId,"لا توجد جلسة نشطة.");return;}
  if(command==="/broadcast"){
    if(!isAdmin(env,userId)){await send(env,chatId,"هذا الأمر مخصص للمالك.");return;}
    const body=text.includes(" ")?text.slice(text.indexOf(" ")+1).trim():"";if(!body){await send(env,chatId,"اكتب الرسالة بعد الأمر: /broadcast نص الرسالة");return;}
    const targets=await env.DB.prepare("SELECT chat_id FROM chats").all<{chat_id:string}>();
    let ok=0,failed=0;
    for(const target of targets.results){try{await send(env,target.chat_id,escapeHtml(body));ok++;}catch{failed++;}}
    await send(env,chatId,`انتهت الإذاعة. وصلت إلى ${ok} محادثة، وفشلت ${failed}.`);return;
  }
  if(command==="/quote"){
    if(!isAdmin(env,userId)){await send(env,chatId,"إدارة مكتبة الاقتباسات مخصصة للمالك.");return;}
    const body=text.slice(command.length).trim();
    const [action,...rest]=body.split(/\s+/);
    if(action==="add"){
      const fields=rest.join(" ").split("|").map(x=>x.trim());
      if(fields.length!==5||fields.some(x=>!x)){await send(env,chatId,"أضف اقتباسًا بهذا التنسيق:\n/quote add النص | اسم الكتاب | المؤلف | مرجع الترخيص | نطاق الترخيص\n\nيجب أن يسمح الترخيص صراحةً بإعادة النشر داخل البوت.");return;}
      const [quoteText,bookTitle,author,licenseReference,licenseScope]=fields;
      if(quoteText.length>3000){await send(env,chatId,"الاقتباس أطول من الحد التقني المسموح (3000 حرف).");return;}
      const quoteId=id();
      await env.DB.prepare("INSERT INTO book_quotes(id,quote_text,book_title,author,license_reference,license_scope) VALUES(?,?,?,?,?,?)").bind(quoteId,quoteText,bookTitle,author,licenseReference,licenseScope).run();
      await send(env,chatId,"أُضيف الاقتباس إلى مكتبة فَصْل.\nرقم السجل: <code>"+quoteId+"</code>\nسيُستخدم في المواعيد اليومية بالتناوب.");
      return;
    }
    if(action==="list"){
      const rows=await env.DB.prepare("SELECT id,book_title,author,active FROM book_quotes ORDER BY created_at DESC LIMIT 20").all<{id:string;book_title:string;author:string;active:number}>();
      const total=await env.DB.prepare("SELECT COUNT(*) n FROM book_quotes").first<{n:number}>();
      const lines=rows.results.map(x=>`• ${escapeHtml(x.book_title)} — ${escapeHtml(x.author)} | ${x.active?"نشط":"متوقف"} | <code>${x.id}</code>`);
      await send(env,chatId,`<b>مكتبة الاقتباسات المرخّصة</b>\nالإجمالي: ${total?.n||0}\n\n${lines.join("\n")||"لا توجد اقتباسات بعد."}\n\n/quote off ID — إيقاف\n/quote on ID — تفعيل`);return;
    }
    if(action==="on"||action==="off"){
      const quoteId=rest.join(" ").trim();
      if(!quoteId){await send(env,chatId,"اكتب رقم سجل الاقتباس.");return;}
      const result=await env.DB.prepare("UPDATE book_quotes SET active=? WHERE id=?").bind(action==="on"?1:0,quoteId).run();
      await send(env,chatId,result.meta.changes?"تم تحديث حالة الاقتباس.":"لم أجد هذا السجل.");return;
    }
    await send(env,chatId,"أوامر مكتبة الاقتباسات:\n/quote add — إضافة اقتباس مرخّص\n/quote list — عرض المكتبة\n/quote on ID أو /quote off ID — إدارة النشر");return;
  }
  if(command==="/story"){
    if(!isAdmin(env,userId)){await send(env,chatId,"هذا الأمر مخصص للمالك.");return;}
    const [,action,storyId]=text.split(/\s+/,3);
    if(!["on","off"].includes(action)||!storyId){await send(env,chatId,"الاستخدام: /story on|off story-id");return;}
    const result=await env.DB.prepare("UPDATE stories SET active=? WHERE story_id=?").bind(action==="on"?1:0,storyId).run();
    await send(env,chatId,result.meta.changes?`تم ${action==="on"?"تفعيل":"إيقاف"} القصة.`:"لم أجد هذه القصة.");return;
  }
  if(command==="/admin"){
    if(!isAdmin(env,userId)){await send(env,chatId,"هذا الأمر مخصص للمالك.");return;}
    const [u,c,a,r]=await Promise.all([env.DB.prepare("SELECT COUNT(*) n FROM users").first<{n:number}>(),env.DB.prepare("SELECT COUNT(*) n FROM chats").first<{n:number}>(),env.DB.prepare("SELECT COUNT(*) n FROM sessions WHERE status IN ('active','waiting_poll','polling')").first<{n:number}>(),env.DB.prepare("SELECT COUNT(*) n FROM ratings").first<{n:number}>()]);
    await send(env,chatId,`<b>لوحة فَصْل</b>\nالمستخدمون: ${u?.n||0}\nالمحادثات والمجموعات: ${c?.n||0}\nالجلسات الجارية: ${a?.n||0}\nالتقييمات: ${r?.n||0}\n\n/broadcast نص — إذاعة\n/story off story-id — إيقاف قصة\n/story on story-id — تفعيل قصة`);return;
  }
  if(text.startsWith("/"))return;
  const keyword=text.toLowerCase().replace(/[\\u064B-\\u065F\\u0670]/g,"").replace(/[إأآ]/g,"ا").replace(/ى/g,"ي").replace(/[؟?!.,،…]/g,"").trim();
  if(["العاب","الالعاب","لعب","الانشطة"].includes(keyword)){await showGamesMenu(env,chatId);return;}
  if(["قصة","قصه","قصص"].includes(keyword)){await listStories(env,chatId);return;}
  if(["اختبار","اختبارات"].includes(keyword)){await showTestsMenu(env,chatId);return;}
  if(["سؤال","اسئلة","اساله"].includes(keyword)){await showQuizMenu(env,chatId);return;}
  if(["حكمة","حكمه","حكم"].includes(keyword)){await sendManualQuote(env,chatId,userId);return;}
  if(m.chat.type!=="private"&&/^فصل[؟?!.,،…]*$/u.test(text)){const reply=await nextFaslReply(env,chatId);await send(env,chatId,escapeHtml(reply));return;}
  const s=await getSession(env.DB,chatId);if(s&&s.mode==="private") await send(env,chatId,"اختر أحد الأزرار أسفل المشهد حتى يستمر السرد.");
}
async function onCallback(env:Env,q:NonNullable<TgUpdate["callback_query"]>){
  try{await tg(env,"answerCallbackQuery",{callback_query_id:q.id});}catch(e){console.error("callback acknowledgement failed",e);}
  const data=q.data||"",chatId=String(q.message?.chat.id||q.from.id),userId=String(q.from.id);
  if(data==="menu:main"){await showMainMenu(env,chatId);return;}
  if(data==="daily:quote"){await sendManualQuote(env,chatId,userId);return;}
  if(data==="tests:menu"){await showTestsMenu(env,chatId);return;}
  if(data==="quiz:menu"){await showQuizMenu(env,chatId);return;}
  if(data==="quiz:start"){try{await startQuiz(env,chatId,userId);}catch(e){console.error("quiz start failed",e);try{await send(env,chatId,"تعذر بدء التحدي بسبب عطل مؤقت. لم نفقد أي إجابة؛ حاول الضغط على ابدأ التحدي مرة أخرى بعد قليل.");}catch(sendError){console.error("quiz start error reply failed",sendError);}}return;}
  if(data.startsWith("quiz:answer:")){const [, , sessionId,indexText,optionText]=data.split(":");await answerQuiz(env,chatId,userId,sessionId||"",indexText||"",optionText||"");return;}
  if(data.startsWith("test:start:")){
    if(q.message?.chat.type!=="private"){await send(env,chatId,"افتح محادثة فَصْل الخاصة لإجراء الاختبار؛ إجاباتك ونتيجتك شخصية.");return;}
    const testId=data.slice("test:start:".length),test=findTest(testId);if(!test)return;
    const sessionId=id();
    const session:TestSession={testId,chatId,userId,questionIndex:0,answers:[]};
    await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)").bind("test-session:"+sessionId,JSON.stringify(session)).run();
    await send(env,chatId,"<b>"+escapeHtml(test.title)+"</b>\n"+escapeHtml(test.description)+"\n\nاختر الإجابة الأقرب إليك، ولا توجد إجابة صحيحة أو خاطئة.");
    await renderTestQuestion(env,sessionId,session);return;
  }
  if(data.startsWith("test:answer:")){
    const [, , sessionId,indexText,optionText]=data.split(":"),key="test-session:"+sessionId;
    const row=await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first<{value:string}>();
    if(!row){await send(env,chatId,"انتهت صلاحية جلسة الاختبار. ابدأ اختبارًا جديدًا عبر /tests.");return;}
    const session=parse<TestSession>(row.value),test=findTest(session.testId),questionIndex=Number(indexText),optionIndex=Number(optionText);
    if(session.userId!==userId||session.chatId!==chatId||!test||questionIndex!==session.questionIndex||!Number.isInteger(optionIndex)||!test.questions[questionIndex]?.options[optionIndex]){await send(env,chatId,"هذا الاختيار غير صالح أو لا يخص جلستك.");return;}
    session.answers.push(optionIndex);session.questionIndex++;
    if(session.questionIndex>=test.questions.length){await finishTest(env,sessionId,session);return;}
    await env.DB.prepare("UPDATE settings SET value=? WHERE key=?").bind(JSON.stringify(session),key).run();
    await renderTestQuestion(env,sessionId,session);return;
  }
  if(data.startsWith("cat:")){const category=data.slice(4);await listStories(env,chatId,category==="menu"?undefined:category);return;}
  if(data.startsWith("play:")){
    const storyId=data.slice(5),mode=q.message?.chat.type==="private"?"private":"group";
    if(mode==="group"&&!isAdmin(env,userId)){await send(env,chatId,"بدء القصص في المجموعة متاح للمشرفين فقط.");return;}
    await startStory(env,chatId,userId,storyId,mode);return;
  }
  if(data.startsWith("rate:")){
    const [,sessionId,ratingText]=data.split(":"),rating=Number(ratingText);
    const session=await env.DB.prepare("SELECT status FROM sessions WHERE session_id=?").bind(sessionId).first<{status:string}>();
    if(!session||session.status!=="finished"||!Number.isInteger(rating)||rating<1||rating>5){await send(env,chatId,"تعذر حفظ التقييم.");return;}
    await env.DB.prepare("INSERT INTO ratings(session_id,user_id,rating) VALUES(?,?,?) ON CONFLICT(session_id,user_id) DO UPDATE SET rating=excluded.rating,created_at=CURRENT_TIMESTAMP").bind(sessionId,userId,rating).run();
    await send(env,chatId,"شكرًا لتقييمك. رأيك يساعدنا على تحسين فَصْل.");return;
  }
  if(data.startsWith("interrogate:")){
    const sessionId=data.slice(12),s=await env.DB.prepare("SELECT * FROM sessions WHERE session_id=? AND status IN ('active','waiting_poll','polling')").bind(sessionId).first<Session>();
    if(!s||(s.mode==="private"&&s.user_id!==userId)){await send(env,chatId,"غرفة الاستجواب غير متاحة لهذه الجلسة.");return;}
    const story=await storyById(env.DB,s.story_id);if(story?.caseFile)await showInterrogationMenu(env,s,story);return;
  }
  if(data.startsWith("suspect:")){
    const [,sessionId,suspectId]=data.split(":"),s=await env.DB.prepare("SELECT * FROM sessions WHERE session_id=? AND status IN ('active','waiting_poll','polling')").bind(sessionId).first<Session>();
    if(!s||(s.mode==="private"&&s.user_id!==userId)){await send(env,chatId,"هذا الاستجواب لا يخص جلستك.");return;}
    const story=await storyById(env.DB,s.story_id),suspect=story?.caseFile?.suspects.find(x=>x.id===suspectId);if(!story||!suspect)return;
    const rows=await env.DB.prepare("SELECT clue_id FROM session_clues WHERE session_id=?").bind(sessionId).all<{clue_id:string}>();
    const clues=new Set(rows.results.map(x=>x.clue_id));
    const buttons=suspect.questions.map((q,i)=>[{text:q.prompt,callback_data:`ask:${sessionId}:${suspectId}:${i}`}]);
    if(clues.has(suspect.contradiction.clueId))buttons.push([{text:"⚖️ واجهه بالدليل",callback_data:`confront:${sessionId}:${suspectId}`}]);
    buttons.push([{text:"↩️ قائمة المشتبه بهم",callback_data:`interrogate:${sessionId}`}]);
    await send(env,chatId,`<b>${escapeHtml(suspect.name)}</b>\n${escapeHtml(suspect.opening)}`,{inline_keyboard:buttons});return;
  }
  if(data.startsWith("ask:")){
    const [,sessionId,suspectId,indexText]=data.split(":"),s=await env.DB.prepare("SELECT * FROM sessions WHERE session_id=? AND status IN ('active','waiting_poll','polling')").bind(sessionId).first<Session>();
    if(!s||(s.mode==="private"&&s.user_id!==userId)){await send(env,chatId,"هذا الاستجواب لا يخص جلستك.");return;}
    const story=await storyById(env.DB,s.story_id),suspect=story?.caseFile?.suspects.find(x=>x.id===suspectId),q=suspect?.questions[Number(indexText)];if(!story||!suspect||!q)return;
    if(q.requiresClueId){const has=await env.DB.prepare("SELECT 1 ok FROM session_clues WHERE session_id=? AND clue_id=?").bind(sessionId,q.requiresClueId).first();if(!has){await send(env,chatId,"هذه المواجهة تحتاج إلى قرينة لم تجمعها بعد.");return;}}
    const key=`q:${suspectId}:${indexText}`;
    const seen=await env.DB.prepare("SELECT 1 ok FROM session_interrogations WHERE session_id=? AND question_key=?").bind(sessionId,key).first();
    if(!seen)await env.DB.prepare("INSERT OR IGNORE INTO session_interrogations(session_id,suspect_id,question_key) VALUES(?,?,?)").bind(sessionId,suspectId,key).run();
    if(q.revealClue)await env.DB.prepare("INSERT OR IGNORE INTO session_clues(session_id,clue_id,title,detail) VALUES(?,?,?,?)").bind(sessionId,q.revealClue.id,q.revealClue.title,q.revealClue.detail).run();
    await send(env,chatId,`<b>سؤالك:</b> ${escapeHtml(q.prompt)}\n\n<b>إجابة ${escapeHtml(suspect.name)}:</b> ${escapeHtml(q.answer)}`,{inline_keyboard:[[{text:"اسأل سؤالًا آخر",callback_data:`suspect:${sessionId}:${suspectId}`}],[{text:"عودة للمشتبه بهم",callback_data:`interrogate:${sessionId}`}]]});return;
  }
  if(data.startsWith("confront:")){
    const [,sessionId,suspectId]=data.split(":"),s=await env.DB.prepare("SELECT * FROM sessions WHERE session_id=? AND status IN ('active','waiting_poll','polling')").bind(sessionId).first<Session>();
    if(!s||(s.mode==="private"&&s.user_id!==userId)){await send(env,chatId,"هذه المواجهة لا تخص جلستك.");return;}
    const story=await storyById(env.DB,s.story_id),suspect=story?.caseFile?.suspects.find(x=>x.id===suspectId);if(!story||!suspect)return;
    const has=await env.DB.prepare("SELECT 1 ok FROM session_clues WHERE session_id=? AND clue_id=?").bind(sessionId,suspect.contradiction.clueId).first();
    if(!has){await send(env,chatId,"لا تملك الدليل اللازم لهذه المواجهة بعد.");return;}
    await env.DB.prepare("INSERT OR IGNORE INTO session_interrogations(session_id,suspect_id,question_key) VALUES(?,?,?)").bind(sessionId,suspectId,`confront:${suspectId}`).run();
    if(suspect.contradiction.revealClue){const clue=suspect.contradiction.revealClue;await env.DB.prepare("INSERT OR IGNORE INTO session_clues(session_id,clue_id,title,detail) VALUES(?,?,?,?)").bind(sessionId,clue.id,clue.title,clue.detail).run();}
    await send(env,chatId,`<b>واجهته بالدليل:</b> ${escapeHtml(suspect.contradiction.prompt)}\n\n<b>ردّه:</b> ${escapeHtml(suspect.contradiction.response)}`,{inline_keyboard:[[{text:"استجواب شخص آخر",callback_data:`interrogate:${sessionId}`}]]});return;
  }
  if(data.startsWith("clues:")){
    const sessionId=data.slice(6);
    const s=await env.DB.prepare("SELECT * FROM sessions WHERE session_id=? AND status IN ('active','waiting_poll','polling')").bind(sessionId).first<Session>();
    if(!s||(s.mode==="private"&&s.user_id!==userId)){await send(env,chatId,"دفتر الأدلة غير متاح لهذه الجلسة.");return;}
    const rows=await env.DB.prepare("SELECT title,detail FROM session_clues WHERE session_id=? ORDER BY rowid").bind(sessionId).all<{title:string;detail:string}>();
    if(!rows.results.length){await send(env,chatId,"لم تجمع أي دليل بعد. انتبه للتفاصيل الصغيرة.");return;}
    await send(env,chatId,"<b>📁 دفتر الأدلة</b>\n\n"+rows.results.map((x,i)=>`${i+1}. <b>${escapeHtml(x.title)}</b>\n${escapeHtml(x.detail)}`).join("\n\n"));return;
  }
  if(data.startsWith("choose:")){
    const [,sessionId,indexText]=data.split(":"),s=await env.DB.prepare("SELECT * FROM sessions WHERE session_id=? AND status='active'").bind(sessionId).first<Session>();
    if(!s||s.user_id!==userId){await send(env,chatId,"هذا الاختيار لا يخص جلستك الحالية.");return;}
    const story=await storyById(env.DB,s.story_id),scene=story?.scenes[s.scene_id];
    const available=scene?await eligibleChoices(env,sessionId,scene.choices||[]):[];
    const choice=available[Number(indexText)];
    if(!story||!scene||!choice){await send(env,chatId,"هذا الخيار لم يعد متاحًا؛ ربما تغيّرت حالة القصة.");return;}
    if(choice.suspectId&&story.caseFile){
      const count=await env.DB.prepare("SELECT COUNT(*) n FROM session_clues WHERE session_id=?").bind(sessionId).first<{n:number}>();
      const interrogations=await env.DB.prepare("SELECT COUNT(*) n FROM session_interrogations WHERE session_id=?").bind(sessionId).first<{n:number}>();
      if((count?.n||0)<story.caseFile.minimumClues||(interrogations?.n||0)<story.caseFile.minimumInterrogations){await send(env,chatId,`لا تتسرع في الاتهام. تحتاج إلى ${story.caseFile.minimumClues} قرائن و${story.caseFile.minimumInterrogations} استجوابات على الأقل. لديك الآن ${count?.n||0} قرائن و${interrogations?.n||0} استجوابات.`);return;}
      if(choice.suspectId!==story.caseFile.correctSuspectId){await send(env,chatId,"اتهام غير صحيح. هناك تفصيل صغير لا يتفق مع روايتك. راجع القرائن وحاول مجددًا.");return;}
      const ending=await resolveCaseEnding(env,s,story);
      await send(env,chatId,`<b>أحسنت! لقد حللت القضية.</b>\n\n<b>${escapeHtml(ending.title)}</b>\n${escapeHtml(ending.text)}\n\n<b>انتهى التحقيق.</b>`);
      await finish(env,s,{text:ending.title,ending:true},story);return;
    }
    await grantChoiceEffects(env,sessionId,choice);
    await showScene(env,s,story,choice.next);
  }
}
async function publishDuePolls(env:Env){
  const due=await env.DB.prepare("SELECT * FROM sessions WHERE status='waiting_poll' AND poll_due_at<=?").bind(now()).all<Session>();
  for(const candidate of due.results){
    const claimed=await env.DB.prepare("UPDATE sessions SET status='publishing_poll',updated_at=CURRENT_TIMESTAMP WHERE session_id=? AND status='waiting_poll' AND poll_due_at<=?").bind(candidate.session_id,now()).run();
    if(!claimed.meta.changes)continue;
    const s=candidate;
    const story=await storyById(env.DB,s.story_id),scene=story?.scenes[s.pending_poll_scene||s.scene_id];
    if(!story||!scene||!scene.choices?.length){
      await env.DB.prepare("UPDATE sessions SET status='stopped',poll_id=NULL,pending_poll_scene=NULL,poll_due_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.session_id).run();
      await send(env,s.chat_id,"تعذر استكمال التصويت بسبب خلل في مسار القصة. أوقفنا الجلسة دون فقدان بيانات أخرى.");
      continue;
    }
    const available=await eligibleChoices(env,s.session_id,scene.choices);
    if(!available.length){
      await env.DB.prepare("UPDATE sessions SET status='stopped',poll_id=NULL,pending_poll_scene=NULL,poll_due_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.session_id).run();
      await send(env,s.chat_id,"لم يتبقَّ قرار صالح في هذا المشهد. أوقفنا الجلسة بدل تركها معلّقة؛ يمكنكم بدء قصة جديدة عبر /stories.");
      continue;
    }
    try{
      for(const choice of available){
        if(choice.image){
          try{await sendPhoto(env,s.chat_id,choice.image,`<b>${escapeHtml(choice.text)}</b>`);}
          catch(e){console.error("group choice image failed",e);await send(env,s.chat_id,`<b>${escapeHtml(choice.text)}</b>`);}
        } else await send(env,s.chat_id,`<b>${escapeHtml(choice.text)}</b>`);
      }
      const p=await tg(env,"sendPoll",{chat_id:s.chat_id,question:"اختر القرار الذي تريدونه:",options:available.map(c=>c.text),is_anonymous:false,allows_multiple_answers:false,open_period:Number(env.POLL_DURATION_SECONDS||60)});
      await env.DB.prepare("UPDATE sessions SET poll_id=?,poll_message_id=?,status='polling',updated_at=CURRENT_TIMESTAMP WHERE session_id=? AND status='publishing_poll'").bind(p.id,p.message_id,s.session_id).run();
    }catch(e){console.error("poll publish failed",e);await env.DB.prepare("UPDATE sessions SET status='waiting_poll',poll_due_at=?,updated_at=CURRENT_TIMESTAMP WHERE session_id=? AND status='publishing_poll'").bind(now()+60,s.session_id).run();await send(env,s.chat_id,"تعذر فتح التصويت مؤقتًا؛ سنحاول فتحه تلقائيًا بعد قليل.");}
  }
}
async function resolvePoll(env:Env,poll:{id:string;is_closed:boolean;options:{text:string;voter_count:number}[]}){
  if(!poll.is_closed)return;
  const s=await env.DB.prepare("SELECT * FROM sessions WHERE poll_id=? AND status='polling'").bind(poll.id).first<Session>();
  if(!s)return;
  const story=await storyById(env.DB,s.story_id),scene=story?.scenes[s.scene_id];
  if(!story||!scene){
    await env.DB.prepare("UPDATE sessions SET status='stopped',poll_id=NULL,pending_poll_scene=NULL,poll_due_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.session_id).run();
    await send(env,s.chat_id,"تعذر العثور على المشهد المرتبط بالتصويت. أوقفنا الجلسة لحماية مسارها.");
    return;
  }
  const available=await eligibleChoices(env,s.session_id,scene.choices||[]);
  const pollChoices=poll.options.map(option=>scene.choices?.find(choice=>choice.text===option.text)||null);
  if(pollChoices.some(choice=>!choice)){
    await env.DB.prepare("UPDATE sessions SET poll_id=NULL,status='active',updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.session_id).run();
    await send(env,s.chat_id,"تغيرت خيارات هذا المشهد منذ فتح التصويت. سنعرض المشهد مجددًا حتى تصوّتوا على الخيارات الحالية.");
    await showScene(env,s,story,s.scene_id);return;
  }
  const max=Math.max(0,...poll.options.map(o=>o.voter_count));
  const winners=poll.options.map((o,i)=>({o,i})).filter(x=>x.o.voter_count===max&&max>0);
  if(winners.length===0){
    await env.DB.prepare("UPDATE sessions SET poll_id=NULL,status='stopped',pending_poll_scene=NULL,poll_due_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.session_id).run();
    await send(env,s.chat_id,"انتهى التصويت دون أصوات، لذلك لم نختر مسارًا بالنيابة عنكم. يمكنكم بدء القصة مجددًا عبر /stories.");
    return;
  }
  if(winners.length===1){
    const selected=pollChoices[winners[0].i];
    if(selected&&!available.includes(selected)){
      await env.DB.prepare("UPDATE sessions SET poll_id=NULL,status='active',updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.session_id).run();
      await send(env,s.chat_id,"تغيّرت شروط أحد الخيارات أثناء التصويت. سنعرض القرار من جديد حتى لا يُعتمد اختيار لم يعد متاحًا.");
      await showScene(env,s,story,s.scene_id);return;
    }
    if(selected?.suspectId&&story.caseFile){
      const count=await env.DB.prepare("SELECT COUNT(*) n FROM session_clues WHERE session_id=?").bind(s.session_id).first<{n:number}>();
      const interrogations=await env.DB.prepare("SELECT COUNT(*) n FROM session_interrogations WHERE session_id=?").bind(s.session_id).first<{n:number}>();
      await env.DB.prepare("UPDATE sessions SET poll_id=NULL,status='active',updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.session_id).run();
      if((count?.n||0)<story.caseFile.minimumClues||(interrogations?.n||0)<story.caseFile.minimumInterrogations){
        await send(env,s.chat_id,"لا تتسرعوا في الاتهام؛ اجمعوا أدلة إضافية واستجوبوا المشتبه بهم قبل التصويت.");
        await showScene(env,s,story,s.scene_id);return;
      }
      if(selected.suspectId===story.caseFile.correctSuspectId){
        await showCaseResolution(env,s,story);return;
      }
      await send(env,s.chat_id,"اتهام غير صحيح. أعيدوا مراجعة القرائن؛ ما زال هناك تفصيل لا يتفق مع روايتكم.");
      await showScene(env,s,story,s.scene_id);return;
    }
  }
  if(winners.length>1&&story.caseFile&&scene.choices?.some(choice=>choice.suspectId)){
    await env.DB.prepare("UPDATE sessions SET poll_id=NULL,status='active',updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.session_id).run();
    await send(env,s.chat_id,"تعادل التصويت بين أكثر من اتهام. لن نخمن القاتل؛ راجعوا الأدلة ثم صوّتوا من جديد.");
    await showScene(env,s,story,s.scene_id);return;
  }
  let next:string;
  if(winners.length===1)next=pollChoices[winners[0].i]?.next||"";
  else if(scene.tieNext){await send(env,s.chat_id,scene.tieText||"تعادل التصويت؛ تتداخل المسارات.");next=scene.tieNext;}
  else {
    const distinct=[...new Set(winners.map(w=>pollChoices[w.i]?.next).filter(Boolean))] as string[];
    next=distinct.length===1?distinct[0]:"";
  }
  if(!next&&winners.length>1){
    await env.DB.prepare("UPDATE sessions SET poll_id=NULL,status='waiting_poll',pending_poll_scene=?,poll_due_at=?,updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.scene_id,now(),s.session_id).run();
    await send(env,s.chat_id,"تعادل التصويت بين مسارات مختلفة. لن نختار نيابةً عنكم؛ سنعيد التصويت الآن.");
    await publishDuePolls(env);
    return;
  }
  await env.DB.prepare("UPDATE sessions SET poll_id=NULL,status='active',updated_at=CURRENT_TIMESTAMP WHERE session_id=?").bind(s.session_id).run();
  if(!next){await send(env,s.chat_id,"تعذر تحديد المسار التالي. أوقفنا الجلسة لحماية تقدمكم.");await env.DB.prepare("UPDATE sessions SET status='finished' WHERE session_id=?").bind(s.session_id).run();return;}
  if(winners.length===1) await grantChoiceEffects(env,s.session_id,pollChoices[winners[0].i]!);
  await showScene(env,s,story,next);
}
async function handleUpdate(env:Env,u:TgUpdate){
  if(u.message)await onMessage(env,u.message);
  if(u.callback_query)await onCallback(env,u.callback_query);
  if(u.poll)await resolvePoll(env,u.poll);
}
async function fridayReminder(env:Env){
  if(env.FRIDAY_REMINDER_ENABLED!=="true")return;
  const day=new Date().getUTCDay();if(day!==5)return;
  const hour=new Date().getUTCHours();if(hour!==9)return;
  const key=new Date().toISOString().slice(0,10);
  const sent=await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind("friday:"+key).first<{value:string}>();if(sent)return;
  const chats=await env.DB.prepare("SELECT chat_id FROM chats").all<{chat_id:string}>();
  for(const c of chats.results)try{await send(env,c.chat_id,"تذكير الجمعة: أكثروا من الصلاة والسلام على النبي ﷺ، ولا تنسوا قراءة سورة الكهف.");}catch(e){console.error("friday reminder",e);}
  await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)").bind("friday:"+key,"sent").run();
}
export default {
  async fetch(request:Request,env:Env):Promise<Response>{
    const url=new URL(request.url);
    if(request.method==="GET"&&url.pathname==="/")return new Response("FASL bot is running.");
    if(request.method!=="POST"||url.pathname!=="/webhook")return json({ok:false,error:"Not found"},404);
    if(!env.BOT_TOKEN||!env.WEBHOOK_SECRET)return json({ok:false,error:"Missing secrets"},503);
    if(request.headers.get("X-Telegram-Bot-Api-Secret-Token")!==env.WEBHOOK_SECRET)return json({ok:false,error:"Unauthorized"},401);
    const update=await request.json() as TgUpdate;
    const claimed=await env.DB.prepare("INSERT OR IGNORE INTO processed_updates(update_id) VALUES(?)").bind(update.update_id).run();
    if(!claimed.meta.changes)return json({ok:true,deduplicated:true});
    try{await ensureSeed(env.DB);await registerTelegramCommands(env);await handleUpdate(env,update);return json({ok:true});}
    catch(e){console.error("update failed",e);await env.DB.prepare("DELETE FROM processed_updates WHERE update_id=?").bind(update.update_id).run();return json({ok:false,error:"Temporary processing failure"},500);}
  },
  async scheduled(_event:ScheduledEvent,env:Env,ctx:ExecutionContext){
    ctx.waitUntil((async()=>{await ensureSeed(env.DB);await publishDuePolls(env);await publishDailyQuote(env);await fridayReminder(env);})());
  }
};