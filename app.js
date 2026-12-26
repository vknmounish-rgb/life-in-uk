(() => {
  'use strict';

  const SUPABASE_URL = 'https://xjgdybwdjpnfqehsrofq.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_aKn5YLJHPcbgRk8YujDRgg_ZbfeK2w2';
  const BANK_VERSION = 'lifeuk-1044-v1';
  const PASS_MARK = 18;
  const TEST_MINUTES = 45;
  const QUESTIONS = Array.isArray(window.LIFE_UK_QUESTIONS) ? window.LIFE_UK_QUESTIONS : [];
  const TOPICS = [
    {name:'UK nations & places',icon:'⌖',tint:'#edf3ff',color:'#4877c6',desc:'Countries, capitals and geography'},
    {name:'Government & law',icon:'⚖',tint:'#eaf7f0',color:'#23865c',desc:'Parliament, voting and the law'},
    {name:'British history',icon:'◷',tint:'#fbf4e8',color:'#b18442',desc:'People, events and key dates'},
    {name:'Culture & traditions',icon:'✦',tint:'#f3effd',color:'#826cb9',desc:'Literature, festivals and sport'},
    {name:'Science & inventions',icon:'⌘',tint:'#eaf5f8',color:'#3d8498',desc:'Discoveries and inventors'},
    {name:'Everyday life & society',icon:'♡',tint:'#fbefee',color:'#b46e69',desc:'Public services and daily life'}
  ];
  const $ = id => document.getElementById(id);
  const blankState = () => ({answeredIds:[],history:[],activeTest:null,cycles:0,bestScore:null,lastReview:[]});
  let supabase = null;
  let currentUser = null;
  let profile = {question_cycle:1,display_name:''};
  let state = blankState();
  let savedReports = [];
  let selectedAnswer = null;
  let timerInterval = null;
  let toastTimeout = null;
  let sourceInfo = null;
  let bankSearchResults = [];
  let cloudLoaded = false;
  let loadingUserId = null;
  let saving = Promise.resolve();

  function toast(message) {
    const node = $('toast');
    if (!node) return;
    node.textContent = message;
    node.classList.add('show');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => node.classList.remove('show'), 3800);
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  }

  function localCacheKey() { return currentUser ? `lifeuk-cloud-cache-${currentUser.id}` : 'lifeuk-cloud-cache-guest'; }
  function cacheState() {
    if (!currentUser) return;
    try { localStorage.setItem(localCacheKey(), JSON.stringify(state)); } catch { /* cloud remains the primary store */ }
  }
  function setAuthMessage(message, isError=false) {
    const node=$('auth-message');
    if (!node) return;
    node.textContent=message;
    node.classList.toggle('error',!!isError);
    node.hidden=!message;
  }
  function authBusy(busy) {
    $('auth-submit').disabled=busy;
    $('auth-submit').textContent=busy?'Please wait…':($('auth-mode').value==='signup'?'Create account':'Sign in');
  }
  function showAuthGate(message='') {
    $('auth-gate').hidden=false;
    $('app-shell').hidden=true;
    $('auth-loading').hidden=true;
    if(message) setAuthMessage(message,false);
  }
  function showAuthLoading() {
    $('auth-loading').hidden=false;
    $('auth-gate').hidden=true;
    $('app-shell').hidden=true;
  }
  function showApp() {
    $('auth-loading').hidden=true;
    $('auth-gate').hidden=true;
    $('app-shell').hidden=false;
  }
  function setAuthMode(mode) {
    $('auth-mode').value=mode;
    const signup=mode==='signup';
    $('auth-name-wrap').hidden=!signup;
    $('auth-title').textContent=signup?'Create your free account':'Welcome back';
    $('auth-subtitle').textContent=signup?'Your scores and answered questions will follow you between devices.':'Sign in to continue your own private learning journey.';
    $('auth-submit').textContent=signup?'Create account':'Sign in';
    $('auth-mode-signin').classList.toggle('active',!signup);
    $('auth-mode-signup').classList.toggle('active',signup);
    $('auth-name').required=signup;
    setAuthMessage('');
  }

  async function submitAuth(event) {
    event.preventDefault();
    const mode=$('auth-mode').value;
    const email=$('auth-email').value.trim().toLowerCase();
    const password=$('auth-password').value;
    const displayName=$('auth-name').value.trim();
    if(!email || password.length<8){setAuthMessage('Enter a valid email and a password with at least 8 characters.',true);return;}
    authBusy(true);setAuthMessage('');
    try {
      if(mode==='signup') {
        const {data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:displayName},emailRedirectTo:window.location.origin+window.location.pathname}});
        if(error) throw error;
        if(data.session) {
          await loadUserData(data.user);
        } else {
          setAuthMessage('Account created. Check your email for the confirmation link, then return here to sign in.');
        }
      } else {
        const {data,error}=await supabase.auth.signInWithPassword({email,password});
        if(error) throw error;
        await loadUserData(data.user);
      }
    } catch(error) {
      setAuthMessage(error.message||'Could not authenticate. Check your details and try again.',true);
    } finally { authBusy(false); }
  }

  async function requestPasswordReset() {
    const email=$('auth-email').value.trim().toLowerCase();
    if(!email){setAuthMessage('Enter your email address first.',true);return;}
    try {
      const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:window.location.href.split('#')[0]});
      if(error) throw error;
      setAuthMessage('Password reset instructions have been sent if this email has an account.');
    } catch(error) {setAuthMessage(error.message||'Could not request a password reset.',true);}
  }

  async function signOut() {
    if(state.activeTest && !confirm('Sign out? Your active test is saved and can be resumed after signing in again.')) return;
    const {error}=await supabase.auth.signOut();
    if(error){toast(error.message);return;}
    currentUser=null;profile={question_cycle:1,display_name:''};state=blankState();savedReports=[];cloudLoaded=false;clearInterval(timerInterval);showAuthGate('You have signed out.');
  }

  function normalizeAttempt(row) {
    const snapshot=Array.isArray(row.review_snapshot)?row.review_snapshot:[];
    return {
      id:row.id,date:row.completed_at||row.started_at,total:row.question_count||24,answered:row.answered_count||0,
      correct:row.correct_count||0,percent:Number(row.score_percent)||0,passed:!!row.passed,topic:row.topic||null,
      mode:row.mode||'mock',timedOut:false,durationSeconds:row.duration_seconds||0,cycleNumber:row.cycle_number||1,
      review:snapshot,questionIds:Array.isArray(row.question_ids)?row.question_ids:[]
    };
  }

  async function loadUserData(user) {
    if(!user) return;
    if(loadingUserId===user.id && !cloudLoaded) return;
    loadingUserId=user.id;
    showAuthLoading();
    currentUser=user;
    try {
      const suggestedName=user.user_metadata?.display_name||user.email?.split('@')[0]||'Learner';
      const {data:profileRow,error:profileError}=await supabase.from('lifeuk_profiles').upsert({
        user_id:user.id,display_name:suggestedName,updated_at:new Date().toISOString()
      },{onConflict:'user_id',ignoreDuplicates:true}).select('*').maybeSingle();
      if(profileError) throw profileError;
      if(profileRow) profile=profileRow;
      else {
        const {data,error}=await supabase.from('lifeuk_profiles').select('*').eq('user_id',user.id).maybeSingle();
        if(error) throw error;
        profile=data||{user_id:user.id,display_name:suggestedName,question_cycle:1};
      }

      const cycle=Number(profile.question_cycle)||1;
      const [progressResponse,attemptResponse,activeResponse,reportResponse]=await Promise.all([
        supabase.from('lifeuk_question_progress').select('question_id,selected_index,is_correct,attempt_id,answered_at').eq('cycle_number',cycle),
        supabase.from('lifeuk_attempts').select('*').not('completed_at','is',null).order('completed_at',{ascending:false}).limit(1000),
        supabase.from('lifeuk_attempts').select('*').is('completed_at',null).order('started_at',{ascending:false}).limit(1).maybeSingle(),
        supabase.from('lifeuk_saved_reports').select('id,title,created_at,report_data').order('created_at',{ascending:false}).limit(30)
      ]);
      for(const response of [progressResponse,attemptResponse,activeResponse,reportResponse]) if(response.error) throw response.error;

      state=blankState();
      state.answeredIds=(progressResponse.data||[]).map(row=>row.question_id);
      state.history=(attemptResponse.data||[]).map(normalizeAttempt);
      state.bestScore=state.history.length?Math.max(...state.history.map(a=>a.percent)):null;
      state.cycles=Math.max(0,cycle-1);
      savedReports=reportResponse.data||[];
      const active=activeResponse.data;
      if(active && Array.isArray(active.question_ids) && active.question_ids.length) {
        const answers=active.answers&&typeof active.answers==='object'?{...active.answers}:{};
        (progressResponse.data||[]).filter(row=>row.attempt_id===active.id).forEach(row=>{answers[row.question_id]=row.selected_index;});
        const validIds=active.question_ids.filter(id=>QUESTIONS.some(q=>q.id===id));
        if(validIds.length) {
          const firstUnanswered=validIds.findIndex(id=>!Object.prototype.hasOwnProperty.call(answers,id));
          const elapsed=Math.max(0,Date.now()-new Date(active.started_at).getTime());
          const deadline=Date.now()+Math.max(0,TEST_MINUTES*60*1000-elapsed);
          state.activeTest={ids:validIds,answers,currentIndex:firstUnanswered<0?0:firstUnanswered,startedAt:new Date(active.started_at).getTime(),deadline,topic:active.topic||null,mode:active.mode||'mock',attemptRowId:active.id,cycleNumber:active.cycle_number||cycle};
        }
      }
      cloudLoaded=true;
      cacheState();
      $('account-name').textContent=profile.display_name||user.email||'Your account';
      $('account-email').textContent=user.email||'';
      $('account-avatar').textContent=(profile.display_name||user.email||'UK').trim().slice(0,2).toUpperCase();
      $('sidebar-account').hidden=false;
      showApp();
      initializeWorkspace();
      loadingUserId=null;
      toast(`Signed in as ${user.email}. Your private progress is synced.`);
    } catch(error) {
      console.error('Life UK cloud load failed:',error);
      currentUser=null;cloudLoaded=false;loadingUserId=null;
      showAuthGate(`Could not load your private learning data: ${error.message||'Database connection error'}`);
    }
  }

  function serializeReview(test) {
    return test.ids.map(id=>{
      const q=QUESTIONS.find(item=>item.id===id);
      if(!q)return null;
      const selected=Object.prototype.hasOwnProperty.call(test.answers,id)?test.answers[id]:null;
      return {question_id:q.id,topic:q.topic,question:q.q,options:q.a,correct_index:q.c,selected_index:selected,explanation:q.e,is_correct:selected===q.c};
    }).filter(Boolean);
  }

  function queueCloud(task) {
    saving=saving.then(task).catch(error=>{console.error('Cloud save failed:',error);toast(`Could not sync progress: ${error.message||'try again'}`);});
    return saving;
  }

  async function saveActiveAttempt() {
    if(!currentUser||!state.activeTest?.attemptRowId)return;
    const test=state.activeTest;
    const review=serializeReview(test);
    const answered=Object.keys(test.answers).length;
    const correct=review.filter(x=>x.selected_index!==null&&x.is_correct).length;
    const {error}=await supabase.from('lifeuk_attempts').update({
      answers:test.answers,answered_count:answered,correct_count:correct,
      score_percent:answered?Math.round(correct/answered*100):0,
      review_snapshot:review,duration_seconds:Math.max(0,Math.floor((Date.now()-test.startedAt)/1000))
    }).eq('id',test.attemptRowId);
    if(error)throw error;
  }

  function shuffle(items) {
    const result=items.slice();
    for(let i=result.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[result[i],result[j]]=[result[j],result[i]];}
    return result;
  }
  function unseenQuestions(topic=null) {
    const used=new Set(state.answeredIds);
    return QUESTIONS.filter(q=>!used.has(q.id)&&(!topic||q.topic===topic));
  }

  async function startTest(topic=null,count=24) {
    if(!currentUser||!cloudLoaded){showAuthGate('Sign in to start and save your personal tests.');return;}
    if(!QUESTIONS.length){toast('The question bank could not load. Refresh the page and try again.');return;}
    if(state.activeTest){showView('test');renderQuestion();startTimer();return;}
    let pool=unseenQuestions(topic);
    if(!pool.length){
      if(topic&&unseenQuestions().length){toast('You have answered every fresh question in this topic. Try a random test or another topic.');return;}
      const nextCycle=(Number(profile.question_cycle)||1)+1;
      const {error}=await supabase.from('lifeuk_profiles').update({question_cycle:nextCycle,updated_at:new Date().toISOString()}).eq('user_id',currentUser.id);
      if(error){toast(`Could not start a new question cycle: ${error.message}`);return;}
      profile.question_cycle=nextCycle;state.answeredIds=[];state.cycles=nextCycle-1;
      pool=QUESTIONS.filter(q=>!topic||q.topic===topic);
      toast(`All ${QUESTIONS.length.toLocaleString('en-GB')} questions completed. Your new personal cycle has started.`);
    }
    const selected=shuffle(pool).slice(0,Math.min(count,pool.length));
    const startedAt=new Date();
    const test={ids:selected.map(q=>q.id),answers:{},currentIndex:0,startedAt:startedAt.getTime(),deadline:startedAt.getTime()+TEST_MINUTES*60*1000,topic:topic||null,mode:count===10?'quick':(topic?'topic':'mock'),attemptRowId:null,cycleNumber:profile.question_cycle||1};
    const {data,error}=await supabase.from('lifeuk_attempts').insert({
      user_id:currentUser.id,started_at:startedAt.toISOString(),topic:topic||null,mode:test.mode,
      question_count:selected.length,cycle_number:test.cycleNumber,question_ids:test.ids,answers:{},
      question_bank_version:BANK_VERSION
    }).select('id').single();
    if(error){toast(`Could not create your test: ${error.message}`);return;}
    test.attemptRowId=data.id;state.activeTest=test;cacheState();
    showView('test');renderQuestion();startTimer();
  }

  function activeQuestion(){if(!state.activeTest)return null;const id=state.activeTest.ids[state.activeTest.currentIndex];return QUESTIONS.find(q=>q.id===id)||null;}
  function renderQuestion(){
    const test=state.activeTest;if(!test){showView('home');return;}
    const q=activeQuestion();if(!q){finishTest(true);return;}
    selectedAnswer=Object.prototype.hasOwnProperty.call(test.answers,q.id)?test.answers[q.id]:null;
    const total=test.ids.length,saved=Object.keys(test.answers).length,index=test.currentIndex;
    $('test-mode-label').textContent=test.mode==='quick'?'QUICK PRACTICE':test.mode==='topic'?'TOPIC PRACTICE':'FULL MOCK TEST';
    $('test-title').textContent=test.topic?`${test.topic} practice`:test.mode==='quick'?'10-question warm-up':'Your random practice test';
    $('test-subtitle').textContent=`${total} questions selected from your personal unanswered bank. Your session is saved to your account.`;
    $('question-number').textContent=`QUESTION ${String(index+1).padStart(2,'0')} OF ${total}`;
    $('question-topic').textContent=q.topic;$('question-text').textContent=q.q;
    $('test-progress-text').innerHTML=`${String(index+1).padStart(2,'0')} <small>/ ${total}</small>`;
    $('test-progress-fill').style.width=`${(saved/total)*100}%`;
    $('test-answered-count').textContent=`${saved} of ${total} answers saved`;
    $('question-hint').textContent=selectedAnswer===null?'Select an answer to continue.':'Answer selected. Save it to move on.';
    $('save-answer').disabled=selectedAnswer===null;
    $('save-answer').innerHTML=index===total-1?'Finish test <span>✓</span>':'Save answer <span>→</span>';
    $('skip-question').textContent=index===total-1?'Finish without answer':'Skip';
    const list=$('answer-list');list.innerHTML='';
    q.a.forEach((answer,i)=>{
      const button=document.createElement('button');button.type='button';button.className='answer-option'+(selectedAnswer===i?' selected':'');button.setAttribute('aria-pressed',selectedAnswer===i?'true':'false');
      const letter=document.createElement('span');letter.className='choice-letter';letter.textContent=String.fromCharCode(65+i);
      const label=document.createElement('span');label.textContent=answer;button.append(letter,label);
      button.addEventListener('click',()=>{selectedAnswer=i;[...list.children].forEach((child,n)=>{child.classList.toggle('selected',n===i);child.setAttribute('aria-pressed',n===i?'true':'false');});$('save-answer').disabled=false;$('question-hint').textContent='Answer selected. Save it to move on.';});
      list.appendChild(button);
    });
  }

  async function saveAnswer(){
    const test=state.activeTest,q=activeQuestion();if(!test||!q||selectedAnswer===null)return;
    const selected=selectedAnswer;test.answers[q.id]=selected;
    if(!state.answeredIds.includes(q.id))state.answeredIds.push(q.id);
    const next=test.ids.findIndex((id,i)=>i>test.currentIndex&&!Object.prototype.hasOwnProperty.call(test.answers,id));
    if(next>=0)test.currentIndex=next;else{const remaining=test.ids.findIndex(id=>!Object.prototype.hasOwnProperty.call(test.answers,id));if(remaining>=0)test.currentIndex=remaining;}
    selectedAnswer=null;cacheState();renderStats();renderTopics();
    try {
      const progress={user_id:currentUser.id,question_id:q.id,cycle_number:test.cycleNumber,selected_index:selected,is_correct:selected===q.c,attempt_id:test.attemptRowId,answered_at:new Date().toISOString()};
      const {error:progressError}=await supabase.from('lifeuk_question_progress').upsert(progress,{onConflict:'user_id,question_id,cycle_number'});
      if(progressError)throw progressError;
      await saveActiveAttempt();
    } catch(error) {toast(`Your answer is on this screen but could not sync: ${error.message||'try again'}`);return;}
    if(Object.keys(test.answers).length===test.ids.length)await finishTest(false);else renderQuestion();
  }

  async function skipQuestion(){
    const test=state.activeTest;if(!test)return;
    const next=test.ids.findIndex((id,i)=>i>test.currentIndex&&!Object.prototype.hasOwnProperty.call(test.answers,id));
    if(next>=0){test.currentIndex=next;selectedAnswer=null;renderQuestion();return;}
    const left=test.ids.findIndex(id=>!Object.prototype.hasOwnProperty.call(test.answers,id));
    if(left>=0){test.currentIndex=left;selectedAnswer=null;renderQuestion();return;}
    await finishTest(false);
  }

  function startTimer(){clearInterval(timerInterval);updateTimer();timerInterval=setInterval(updateTimer,1000);}
  function updateTimer(){
    const test=state.activeTest;if(!test){clearInterval(timerInterval);return;}
    const seconds=Math.max(0,Math.floor((test.deadline-Date.now())/1000));
    $('timer').textContent=`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
    $('timer').style.color=seconds<300?'#bd625d':'';
    if(seconds<=0)finishTest(true);
  }

  async function finishTest(timedOut){
    const test=state.activeTest;if(!test)return;clearInterval(timerInterval);
    const answered=test.ids.filter(id=>Object.prototype.hasOwnProperty.call(test.answers,id));
    const correct=answered.filter(id=>{const q=QUESTIONS.find(item=>item.id===id);return q&&q.c===test.answers[id];}).length;
    const percent=answered.length?Math.round(correct/answered.length*100):0;
    const passed=answered.length===test.ids.length&&test.ids.length===24&&correct>=PASS_MARK;
    const review=serializeReview(test);
    const durationSeconds=Math.max(0,Math.floor((Date.now()-test.startedAt)/1000));
    const result={id:test.attemptRowId,date:new Date().toISOString(),total:test.ids.length,answered:answered.length,correct,percent,passed,topic:test.topic,mode:test.mode,timedOut,durationSeconds,cycleNumber:test.cycleNumber,review,questionIds:test.ids};
    try {
      const {error}=await supabase.from('lifeuk_attempts').update({
        completed_at:new Date().toISOString(),answered_count:answered.length,correct_count:correct,score_percent:percent,
        passed,duration_seconds:durationSeconds,answers:test.answers,review_snapshot:review
      }).eq('id',test.attemptRowId);
      if(error)throw error;
    } catch(error){toast(`Test result could not be saved to the cloud: ${error.message||'try again'}`);return;}
    state.history.unshift(result);state.bestScore=state.bestScore===null?percent:Math.max(state.bestScore,percent);state.lastReview=review.map(item=>({question:{id:item.question_id,topic:item.topic,q:item.question,a:item.options,c:item.correct_index,e:item.explanation},selected:item.selected_index}));state.activeTest=null;cacheState();
    $('results-icon').textContent=passed?'✓':(timedOut?'◷':'↗');
    $('results-title').textContent=passed?'You reached the pass target.':'Good work. Keep building your score.';
    $('results-summary').textContent=timedOut?'Time is up. Review the answers you completed and keep practising.':`You answered ${answered.length} of ${test.ids.length} questions. ${passed?'You met the 75% practice target.':'Aim for 18 correct in a full 24-question practice test.'} Answered questions will not appear again until your question cycle resets.`;
    $('score-percent').textContent=`${percent}%`;$('score-fraction').textContent=`${correct} / ${answered.length}`;$('score-pass').textContent=passed?'Target reached':'Keep practising';
    $('review-list').hidden=true;$('review-list').innerHTML='';
    showView('results');$('new-test').textContent=unseenQuestions().length?'Start next test →':'Start a fresh cycle →';renderStats();
  }

  function renderReview(){
    const list=$('review-list');if(!state.lastReview?.length)return;list.hidden=false;list.innerHTML='';
    state.lastReview.forEach((item,index)=>{
      const q=item.question||{};const correct=item.selected===q.c,card=document.createElement('article');card.className='review-item';
      const badge=document.createElement('span');badge.className='review-badge '+(correct?'correct':'incorrect');badge.textContent=item.selected===null?'Not answered':correct?'Correct':'Incorrect';
      const title=document.createElement('strong');title.textContent=`${index+1}. ${q.q}`;
      const answer=document.createElement('p');answer.textContent=`Your answer: ${item.selected===null?'Not answered':q.a[item.selected]}. Correct answer: ${q.a[q.c]}. ${q.e}`;
      card.append(badge,title,answer);list.appendChild(card);
    });
    list.scrollIntoView({behavior:'smooth',block:'start'});
  }

  function renderStats(){
    const used=state.answeredIds.length,remaining=Math.max(0,QUESTIONS.length-used);
    $('stat-total').textContent=QUESTIONS.length.toLocaleString('en-GB');$('stat-answered').textContent=used.toLocaleString('en-GB');$('stat-remaining').textContent=remaining.toLocaleString('en-GB');$('stat-best').textContent=state.bestScore===null?'—':`${state.bestScore}%`;
    $('nav-bank-count').textContent=QUESTIONS.length.toLocaleString('en-GB');
  }
  function renderTopics(){
    const grid=$('topic-grid');grid.innerHTML='';
    TOPICS.forEach(topic=>{
      const all=QUESTIONS.filter(q=>q.topic===topic.name),done=all.filter(q=>state.answeredIds.includes(q.id)).length;
      const button=document.createElement('button');button.className='topic-card';button.type='button';
      const icon=document.createElement('span');icon.className='topic-symbol';icon.style.background=topic.tint;icon.style.color=topic.color;icon.textContent=topic.icon;
      const copy=document.createElement('span');copy.className='topic-copy';const strong=document.createElement('strong');strong.textContent=topic.name;const small=document.createElement('small');small.textContent=topic.desc;copy.append(strong,small);
      const count=document.createElement('span');count.className='topic-progress';count.textContent=`${all.length-done} left`;
      const arrow=document.createElement('span');arrow.className='topic-arrow';arrow.textContent='›';button.append(icon,copy,count,arrow);button.addEventListener('click',()=>startTest(topic.name,24));grid.appendChild(button);
    });
  }
  function renderProgress(){
    const used=state.answeredIds.length,attempts=state.history.length,avg=attempts?Math.round(state.history.reduce((a,h)=>a+h.percent,0)/attempts):0;
    $('progress-overview').innerHTML=`<article class="progress-tile"><strong>${used.toLocaleString('en-GB')} / ${QUESTIONS.length.toLocaleString('en-GB')}</strong><span>Unique questions answered this cycle</span></article><article class="progress-tile"><strong>${attempts}</strong><span>Practice sessions completed</span></article><article class="progress-tile"><strong>${attempts?avg+'%':'—'}</strong><span>Average test score</span></article>`;
    const topicList=$('topic-progress-list');topicList.innerHTML='';
    TOPICS.forEach(topic=>{const all=QUESTIONS.filter(q=>q.topic===topic.name),done=all.filter(q=>state.answeredIds.includes(q.id)).length,row=document.createElement('div');row.className='topic-progress-row';row.innerHTML=`<strong>${escapeHtml(topic.name)}</strong><div class="track"><span style="width:${all.length?done/all.length*100:0}%"></span></div><small>${done}/${all.length}</small>`;topicList.appendChild(row);});
    const history=$('history-list');history.innerHTML='';
    if(!attempts){history.innerHTML='<div class="empty-state">Your completed sessions will appear here.</div>';return;}
    state.history.slice(0,8).forEach(h=>{const row=document.createElement('div');row.className='history-item';const left=document.createElement('span');const title=document.createElement('strong');title.textContent=h.topic||'Random practice test';const date=document.createElement('small');date.textContent=new Date(h.date).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'});left.append(title,date);const score=document.createElement('span');score.className='history-score';score.textContent=`${h.percent}%`;row.append(left,score);history.appendChild(row);});
  }

  function renderBank(){
    const search=$('bank-search').value.trim().toLowerCase(),topic=$('bank-topic').value;
    const results=QUESTIONS.filter(q=>(topic==='all'||q.topic===topic)&&(!search||`${q.q} ${q.topic} ${q.a.join(' ')} ${q.e}`.toLowerCase().includes(search)));
    $('bank-count').textContent=`${results.length.toLocaleString('en-GB')} of ${QUESTIONS.length.toLocaleString('en-GB')} questions`;
    const list=$('bank-list');list.innerHTML='';
    results.slice(0,100).forEach((q,index)=>{const card=document.createElement('article');card.className='bank-question';const top=document.createElement('div');top.className='bank-question-top';const tag=document.createElement('span');tag.textContent=q.topic;const status=document.createElement('small');status.textContent=state.answeredIds.includes(q.id)?'Answered this cycle':'Fresh question';top.append(tag,status);const title=document.createElement('strong');title.textContent=`${index+1}. ${q.q}`;const answer=document.createElement('p');answer.textContent=`Answer: ${q.a[q.c]}. ${q.e}`;card.append(top,title,answer);list.appendChild(card);});
    if(results.length>100){const note=document.createElement('div');note.className='empty-state';note.textContent='Showing the first 100 matches. Refine your search to see more.';list.appendChild(note);}
    if(!results.length)list.innerHTML='<div class="empty-state">No questions match that search.</div>';
  }

  function buildReport(){
    const attempts=state.history;
    const totalTests=attempts.length;
    const completedQuestions=attempts.reduce((sum,h)=>sum+(h.answered||0),0);
    const totalCorrect=attempts.reduce((sum,h)=>sum+(h.correct||0),0);
    const accuracy=completedQuestions?Math.round(totalCorrect/completedQuestions*100):0;
    const average=totalTests?Math.round(attempts.reduce((sum,h)=>sum+(h.percent||0),0)/totalTests):0;
    const best=totalTests?Math.max(...attempts.map(h=>h.percent||0)):0;
    const fullTests=attempts.filter(h=>h.total===24);
    const passed=fullTests.filter(h=>h.passed).length;
    const passRate=fullTests.length?Math.round(passed/fullTests.length*100):0;
    const topicStats={};
    for(const topic of TOPICS){topicStats[topic.name]={answered:0,correct:0};}
    for(const attempt of attempts){
      for(const item of attempt.review||[]){
        const topic=item.topic||item.question?.topic;
        if(!topicStats[topic])topicStats[topic]={answered:0,correct:0};
        if(item.selected_index!==null&&item.selected_index!==undefined){topicStats[topic].answered++;if(item.is_correct??(item.selected_index===item.correct_index))topicStats[topic].correct++;}
      }
    }
    return {createdAt:new Date().toISOString(),totalTests,completedQuestions,totalCorrect,accuracy,average,best,fullTests:fullTests.length,passed,passRate,topicStats,attempts:attempts.slice(0,100).map(h=>({date:h.date,topic:h.topic,mode:h.mode,total:h.total,answered:h.answered,correct:h.correct,percent:h.percent,passed:h.passed,durationSeconds:h.durationSeconds||0}))};
  }
  function renderReport(){
    const report=buildReport();
    $('report-overview').innerHTML=[
      ['Tests completed',report.totalTests],['Average score',`${report.average}%`],['Best score',`${report.best}%`],['Question accuracy',`${report.accuracy}%`],['Mock tests passed',`${report.passed}/${report.fullTests}`],['Mock pass rate',`${report.passRate}%`]
    ].map(([label,value])=>`<article class="progress-tile"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(label)}</span></article>`).join('');
    const topicList=$('report-topic-list');topicList.innerHTML='';
    TOPICS.forEach(topic=>{
      const row=report.topicStats[topic.name]||{answered:0,correct:0};
      const pct=row.answered?Math.round(row.correct/row.answered*100):0;
      const node=document.createElement('div');node.className='report-topic-row';
      node.innerHTML=`<strong>${escapeHtml(topic.name)}</strong><div class="track"><span style="width:${pct}%"></span></div><small>${row.correct}/${row.answered} · ${pct}%</small>`;topicList.appendChild(node);
    });
    const sessions=$('report-session-list');sessions.innerHTML='';
    if(!report.attempts.length)sessions.innerHTML='<div class="empty-state">Complete a test to start building your report.</div>';
    report.attempts.forEach(item=>{
      const row=document.createElement('div');row.className='history-item';
      const left=document.createElement('span'),title=document.createElement('strong'),date=document.createElement('small');
      title.textContent=item.topic|| (item.mode==='quick'?'Quick practice':'Random mock test');
      date.textContent=new Date(item.date).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'});
      left.append(title,date);const score=document.createElement('span');score.className='history-score';score.textContent=`${item.percent}%`;row.append(left,score);sessions.appendChild(row);
    });
    const saved=$('saved-report-list');saved.innerHTML='';
    if(!savedReports.length)saved.innerHTML='<div class="empty-state">Saved reports will appear here.</div>';
    savedReports.forEach(item=>{
      const row=document.createElement('div');row.className='history-item';
      const left=document.createElement('span'),title=document.createElement('strong'),date=document.createElement('small');
      title.textContent=item.title;date.textContent=new Date(item.created_at).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'});left.append(title,date);row.append(left);saved.append(row);
    });
  }
  async function saveReport(){
    const report=buildReport();
    if(!report.totalTests){toast('Complete at least one test before saving a report.');return;}
    const {data,error}=await supabase.from('lifeuk_saved_reports').insert({user_id:currentUser.id,title:`Learning report — ${new Date().toLocaleDateString('en-GB')}`,period_start:state.history.length?state.history[state.history.length-1].date:null,period_end:new Date().toISOString(),report_data:report}).select('id,title,created_at,report_data').single();
    if(error){toast(`Could not save report: ${error.message}`);return;}
    savedReports.unshift(data);renderReport();toast('Your report has been saved to your account.');
  }
  function exportReport(){
    const report=buildReport();
    const rows=[['Life in the UK learning report'],['Account',currentUser?.email||''],['Generated',report.createdAt],['Tests completed',report.totalTests],['Average score',report.average+'%'],['Best score',report.best+'%'],['Question accuracy',report.accuracy+'%'],['Mock tests passed',`${report.passed}/${report.fullTests}`],[],['Topic','Correct','Answered','Accuracy']];
    for(const topic of TOPICS){const v=report.topicStats[topic.name]||{answered:0,correct:0};rows.push([topic.name,v.correct,v.answered,v.answered?Math.round(v.correct/v.answered*100)+'%':'—']);}
    rows.push([],['Date','Session','Score','Correct','Answered','Pass']);
    for(const attempt of report.attempts)rows.push([attempt.date,attempt.topic||attempt.mode,attempt.percent+'%',attempt.correct,attempt.answered,attempt.passed?'Yes':'No']);
    const csv=rows.map(row=>row.map(cell=>`"${String(cell??'').replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download='life-in-the-uk-learning-report.csv';link.click();URL.revokeObjectURL(url);
  }

  async function resetProgress(){
    if(!confirm('Reset your answered questions and test history for this account? Saved report copies will remain. This only affects your account.'))return;
    const [progressDelete,attemptDelete]=await Promise.all([
      supabase.from('lifeuk_question_progress').delete().eq('user_id',currentUser.id),
      supabase.from('lifeuk_attempts').delete().eq('user_id',currentUser.id)
    ]);
    if(progressDelete.error||attemptDelete.error){toast(`Could not reset progress: ${(progressDelete.error||attemptDelete.error).message}`);return;}
    const nextCycle=(Number(profile.question_cycle)||1)+1;
    const {error}=await supabase.from('lifeuk_profiles').update({question_cycle:nextCycle,updated_at:new Date().toISOString()}).eq('user_id',currentUser.id);
    if(error){toast(`Progress rows were removed but the cycle update failed: ${error.message}`);return;}
    profile.question_cycle=nextCycle;state=blankState();cacheState();renderStats();renderTopics();renderProgress();renderReport();toast('Your account progress has been reset. Saved reports remain available.');
  }

  function showView(name){
    if(state.activeTest&&name!=='test'){toast('Finish or leave your active session before changing pages.');return;}
    document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
    const view=$(`view-${name}`);if(view)view.classList.add('active');
    document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.view===name));
    const labels={home:'Dashboard',test:'Practice session',results:'Your results',progress:'My progress',report:'My report',bank:'Question bank',sources:'Sources & updates'};
    $('topbar-page').textContent=labels[name]||'Dashboard';
    if(name==='progress')renderProgress();if(name==='bank')renderBank();if(name==='report')renderReport();
    window.scrollTo({top:0,behavior:'smooth'});
  }

  function bindNavigation(){
    document.querySelectorAll('[data-view]').forEach(el=>el.addEventListener('click',()=>showView(el.dataset.view)));
    document.querySelectorAll('[data-action]').forEach(el=>el.addEventListener('click',()=>{
      const action=el.dataset.action;
      if(action==='start-test')startTest(null,24);
      if(action==='quick-practice')startTest(null,10);
      if(action==='leave-test'){
        const dialog=$('leave-dialog');if(typeof dialog.showModal==='function')dialog.showModal();else if(confirm('Leave this session? Your progress is saved.'))showView('home');
      }
    }));
    $('leave-dialog').addEventListener('close',()=>{if($('leave-dialog').returnValue==='leave')showView('home');});
    $('mobile-menu').addEventListener('click',()=>$('sidebar').classList.toggle('open'));
    document.querySelectorAll('.nav-item').forEach(el=>el.addEventListener('click',()=>$('sidebar').classList.remove('open')));
    $('save-answer').addEventListener('click',saveAnswer);$('skip-question').addEventListener('click',skipQuestion);
    $('new-test').addEventListener('click',()=>startTest(null,24));$('review-answers').addEventListener('click',renderReview);
    $('bank-search').addEventListener('input',renderBank);$('bank-topic').addEventListener('change',renderBank);
    $('reset-progress').addEventListener('click',resetProgress);$('refresh-sources').addEventListener('click',()=>refreshSources(true));
    $('report-save').addEventListener('click',saveReport);$('report-export').addEventListener('click',exportReport);$('report-print').addEventListener('click',()=>window.print());
    $('account-signout').addEventListener('click',signOut);
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&state.activeTest)queueCloud(saveActiveAttempt);});
  }

  async function refreshSources(force=false){
    const saved=JSON.parse(localStorage.getItem('life-uk-source-check')||'null');
    if(!force&&saved&&Date.now()-saved.checkedAt<6*60*60*1000){showSourceInfo(saved);return;}
    $('source-indicator').innerHTML='<span class="source-pulse"></span><span>Checking official source…</span>';
    try{
      const response=await fetch('https://www.gov.uk/api/content/life-in-the-uk-test',{headers:{'Accept':'application/json'},cache:'no-store'});
      if(!response.ok)throw new Error(`GOV.UK returned ${response.status}`);
      const data=await response.json();
      const info={checkedAt:Date.now(),sourceUpdatedAt:data.public_updated_at||null,apiUpdatedAt:data.updated_at||null,title:data.title||'Life in the UK Test',url:'https://www.gov.uk/life-in-the-uk-test'};
      localStorage.setItem('life-uk-source-check',JSON.stringify(info));showSourceInfo(info);
    }catch(error){const fallback=saved||{checkedAt:null,sourceUpdatedAt:null,title:'Life in the UK Test',url:'https://www.gov.uk/life-in-the-uk-test',error:true};fallback.error=true;showSourceInfo(fallback);if(force)toast('Could not reach GOV.UK right now. Your practice questions are still available.');}
  }
  function showSourceInfo(info){
    sourceInfo=info;
    const checked=info.checkedAt?new Date(info.checkedAt).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'}):'Not checked in this browser yet';
    const updated=info.sourceUpdatedAt?new Date(info.sourceUpdatedAt).toLocaleDateString('en-GB',{dateStyle:'long'}):'not provided';
    const apiUpdated=info.apiUpdatedAt?new Date(info.apiUpdatedAt).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'}):null;
    $('source-status-title').textContent=info.error?'Live check unavailable':'Official source reachable';
    $('source-status-description').textContent=info.error?'Could not reach GOV.UK just now. Your saved question bank and scheduled source checks remain available.':`GOV.UK public update: ${updated}.${apiUpdated?' API record updated: '+apiUpdated+'.':''}`;
    $('source-last-checked').textContent=`Checked from this browser: ${checked}`;
    $('source-indicator').innerHTML=info.error?'<span class="source-pulse" style="background:#d7a14a"></span><span>Offline fallback</span>':'<span class="source-pulse"></span><span>Official source reachable</span>';
  }

  function initializeWorkspace(){
    $('today-label').textContent=new Date().toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'});
    $('topic-total').textContent=`${TOPICS.length} TOPICS`;
    $('stat-total').textContent=QUESTIONS.length.toLocaleString('en-GB');
    $('nav-bank-count').textContent=QUESTIONS.length.toLocaleString('en-GB');
    $('bank-topic').innerHTML='<option value="all">All topics</option>';
    TOPICS.forEach(topic=>{const opt=document.createElement('option');opt.value=topic.name;opt.textContent=topic.name;$('bank-topic').appendChild(opt);});
    renderStats();renderTopics();renderProgress();renderBank();renderReport();bindNavigation();
    if(state.activeTest){const test=state.activeTest,valid=test.ids.every(id=>QUESTIONS.some(q=>q.id===id));if(valid&&test.ids.length){if(test.deadline<=Date.now())finishTest(true);else{showView('test');renderQuestion();startTimer();}}else{state.activeTest=null;}}
    refreshSources(false);
  }

  async function boot(){
    if(!window.supabase?.createClient){showAuthGate('The secure sign-in service did not load. Refresh the page or check your connection.');return;}
    supabase=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
    $('auth-form').addEventListener('submit',submitAuth);
    $('auth-mode-signin').addEventListener('click',()=>setAuthMode('signin'));
    $('auth-mode-signup').addEventListener('click',()=>setAuthMode('signup'));
    $('auth-reset').addEventListener('click',requestPasswordReset);
    supabase.auth.onAuthStateChange((event,session)=>{
      if(event==='SIGNED_OUT'){currentUser=null;profile={question_cycle:1,display_name:''};state=blankState();savedReports=[];cloudLoaded=false;showAuthGate();}
      else if(session?.user&&(!currentUser||currentUser.id!==session.user.id||!cloudLoaded))setTimeout(()=>loadUserData(session.user),0);
    });
    const {data,error}=await supabase.auth.getSession();
    if(error){showAuthGate(error.message);return;}
    if(data.session?.user)await loadUserData(data.session.user);else{setAuthMode('signin');showAuthGate();}
  }

  window.addEventListener('beforeunload',()=>{if(state.activeTest)cacheState();});
  document.addEventListener('DOMContentLoaded',boot);
})();