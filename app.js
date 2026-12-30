(() => {
  'use strict';
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
  const shell = $('#appShell');
  const audio = $('#audioElement');
  const modalBackdrop = $('#modalBackdrop');
  const modalContent = $('#modalContent');
  const toastStack = $('#toastStack');
  const viewNames = { overview: '概览', library: '我的音乐', playlists: '歌单', downloads: '下载中心', focus: '专注番茄钟', schedule: '日程与课表', settings: '设置' };
  const scenes = {
    seaside:{image:'url(assets/seaside.png)',label:'海风小站'},
    night: { image: "url('assets/night-coast.svg')", label: '月光海岸' },
    dawn: { image: "url('assets/dawn-train.svg')", label: '橙色清晨' },
    rain: { image: "url('assets/rain-window.svg')", label: '雨后窗边' },
    cloud: { image: "url('assets/cloud-garden.svg')", label: '云上散步' }
  };
  const defaultPlaylists = [
    { id: 'night', name: '夜航手记', subtitle: '适合窗外有月亮的时候', color: 'blue', trackIds: [] },
    { id: 'study', name: '晨光专注', subtitle: '一杯水和一段不被打扰', color: 'peach', trackIds: [] },
    { id: 'saved', name: '收藏的声音', subtitle: '留给以后再听的片段', color: 'green', trackIds: [] }
  ];
  const timerDurations = { focus: 25 * 60, short: 5 * 60, long: 15 * 60 };
  let state = {
    view: 'overview', scene: localStorage.getItem('lunaria.scene') || 'seaside', motion: localStorage.getItem('lunaria.motion') !== 'off',
    tracks: [], playlists: structuredClone(defaultPlaylists), selectedPlaylist: 'night',
    currentTrackId: null, isPlaying: false, repeat: false, shuffle: false, query: '', filter: 'all', format: 'mp3', candidates: [], queue: [], grabOnline: false,
    timerMode: 'focus', timerRemaining: timerDurations.focus, timerRunning: false, timerTick: null, weekOffset: 0,
    agenda: readJSON('lunaria.agenda', [])
  };
  function readJSON(key, fallback) { try { const value = JSON.parse(localStorage.getItem(key)); return value ?? fallback; } catch (_) { return fallback; } }
  function escapeHTML(value) { return String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char])); }
  function formatTime(seconds) { if (!Number.isFinite(seconds) || seconds < 0) return '00:00'; const mins = Math.floor(seconds / 60); const secs = Math.floor(seconds % 60); return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`; }
  function formatDateShort(date = new Date()) { return `${date.getMonth() + 1}月${date.getDate()}日`; }
  function getTrack(id) { return state.tracks.find(track => track.id === id); }
  function gradientClass(track) { return track?.gradient || ['blue', 'peach', 'green', 'violet'][Math.abs(hashCode(track?.id || 'track')) % 4]; }
  function hashCode(value) { return [...String(value)].reduce((hash, char) => ((hash << 5) - hash) + char.charCodeAt(0), 0); }
  function showToast(message, type = 'info') { const toast = document.createElement('div'); toast.className = `toast ${type}`; toast.innerHTML = `<i></i><span>${escapeHTML(message)}</span>`; toastStack.appendChild(toast); setTimeout(() => { toast.classList.add('fade-out'); setTimeout(() => toast.remove(), 300); }, 3600); }
  function openModal(content) { modalContent.innerHTML = content; modalBackdrop.hidden = false; setTimeout(() => $('.modal input, .modal textarea', modalContent)?.focus(), 40); }
  function closeModal() { modalBackdrop.hidden = true; modalContent.innerHTML = ''; }
  function trackRow(track, index, compact = false) {
    const isCurrent = track.id === state.currentTrackId;
    return `<div class="track-row ${isCurrent ? 'is-current' : ''}" data-track-id="${escapeHTML(track.id)}">
      <span class="track-index">${String(index + 1).padStart(2, '0')}</span>
      <div class="track-info"><span class="track-art ${gradientClass(track)}"><svg class="track-note"><use href="#i-play"></use></svg><svg class="track-play"><use href="#i-play"></use></svg></span><span class="track-info-text"><strong>${escapeHTML(track.title)}</strong><small>${escapeHTML(track.artist)}</small></span></div>
      ${compact ? `<span class="track-album">${escapeHTML(track.album || '本地文件')}</span><span class="track-duration">${formatTime(track.duration)}</span>` : `<span class="track-album">${escapeHTML(track.album || '本地文件')}</span><span class="track-date">${escapeHTML(track.date || '刚刚')}</span><span class="track-duration">${formatTime(track.duration)}</span>`}
      <button class="track-action" data-action="playlist" aria-label="加入歌单"><svg><use href="#i-plus"></use></svg></button>
    </div>`;
  }
  function renderLibrary() {
    let tracks = [...state.tracks];
    if (state.filter === 'favorite') tracks = tracks.filter(track => track.favorite);
    if (state.filter === 'recent') tracks = recent();
    if (state.query) { const query = state.query.toLowerCase(); tracks = tracks.filter(track => `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(query)); }
    const sort = $('#sortSelect')?.value || 'recent';
    if (sort === 'title') tracks.sort((a, b) => a.title.localeCompare(b.title));
    if (sort === 'artist') tracks.sort((a, b) => a.artist.localeCompare(b.artist));
    if (sort === 'duration') tracks.sort((a, b) => (b.duration || 0) - (a.duration || 0));
    $('#libraryList').innerHTML = tracks.map((track, index) => trackRow(track, index, false)).join('');
    $('#libraryEmpty').hidden = state.tracks.length > 0;
    $('#allCount').textContent = String(state.tracks.length).padStart(2, '0');
  }
  function renderPlaylists() {
    updateCounts();
    $('#miniLists').innerHTML=state.playlists.slice(-4).map(p=>'<button class="mini-playlist-item" data-playlist-card="'+h(p.id)+'"><span class="playlist-swatch swatch-peach"></span><span>'+h(p.name)+'</span><small>'+p.trackIds.length+'</small></button>').join('');
    const cards = $('#playlistCards');
    cards.innerHTML = state.playlists.map(list => `<button class="playlist-card ${list.id === state.selectedPlaylist ? 'selected' : ''}" data-playlist-card="${escapeHTML(list.id)}"><span class="playlist-card-cover"><svg><use href="#i-playlist"></use></svg></span><h3>${escapeHTML(list.name)}</h3><p>${escapeHTML(list.subtitle || '私人歌单')}</p><small>${list.trackIds?.length || 0} 首</small></button>`).join('');
    const selected = state.playlists.find(list => list.id === state.selectedPlaylist) || state.playlists[0];
    if (!selected) return;
    const tracks = (selected.trackIds || []).map(getTrack).filter(Boolean);
    $('#playlistDetail').innerHTML = `<div class="playlist-detail-head"><span class="playlist-detail-cover"><svg><use href="#i-playlist"></use></svg></span><div><h2>${escapeHTML(selected.name)}</h2><p>${escapeHTML(selected.subtitle || '私人歌单')} · ${tracks.length} 首歌曲</p></div><button class="outline-button" data-playlist-play="${escapeHTML(selected.id)}"><svg><use href="#i-play"></use></svg>播放全部</button></div><div class="compact-list">${tracks.length ? tracks.map((track, index) => trackRow(track, index, true)).join('') : '<div class="queue-empty">歌单还没有歌曲 · 去我的音乐添加吧</div>'}</div>`;
  }
  function updateCounts() { $('#libraryCount').textContent = String(state.tracks.length).padStart(2, '0'); $('#quickLibraryCount').textContent = `${String(state.tracks.length).padStart(2, '0')} 首歌曲`; $('#playlistCount').textContent = String(state.playlists.length).padStart(2, '0'); $('#downloadCount').textContent = String(state.queue.filter(item => ['queued','downloading','processing'].includes(item.status)).length).padStart(2, '0'); $('#queueBadge').textContent = state.queue.length; }

  function updateClock() {
    const now = new Date();
    const time = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    const weekday = now.toLocaleDateString('zh-CN', { weekday: 'short' });
    const bigDate = now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' }).replace('月', '月');
    $('#bigClock').textContent = $('#clockMode strong').textContent = time;
    $('#clockMode span').textContent = bigDate+' · '+weekday;
    $('#bigDate').textContent = `${bigDate} · ${weekday}`;
    $('.view-heading .eyebrow').textContent = `${now.toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase()} · ${now.toLocaleDateString('en-US', { day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase()}`;
  }
  function setView(view) {
    if (!viewNames[view]) return;
    if(state.view!==view)$('.main-content').scrollTop=0;
    state.view = view;
    $$('.view').forEach(section => section.classList.toggle('active', section.id === `view-${view}`));
    $$('.nav-item[data-view]').forEach(item => item.classList.toggle('active', item.dataset.view === view));
    $('#breadcrumbCurrent').textContent = viewNames[view];
    if (view === 'library') renderLibrary();
    if (view === 'playlists') renderPlaylists();
    if (view === 'focus') renderTimer();
    if (view === 'schedule') renderAgenda();
  }
  function applyScene(scene) {
    if (!scenes[scene]) return;
    state.scene = scene; shell.dataset.scene = scene; localStorage.setItem('lunaria.scene', scene);
    $('.hero-image').style.backgroundImage = scenes[scene].image;
    $('#clockMode').style.setProperty('--scene',scenes[scene].image);
    $$('.scene-option').forEach(button => button.classList.toggle('active', button.dataset.sceneChoice === scene));
    const label = $('.quick-scene small'); if (label) label.textContent = `当前 · ${scenes[scene].label}`;
  }
  function applyMotion(on) { state.motion = on; shell.dataset.motion = on ? 'on' : 'off'; localStorage.setItem('lunaria.motion', on ? 'on' : 'off'); $('#motionToggle').checked = on; }

  function setCurrentTrack(track) {
    if (!track) return;
    state.currentTrackId = track.id;
    $('#heroLikeBtn').classList.toggle('liked',track.favorite);
    $('#nowLikeBtn').classList.toggle('liked',track.favorite);
    $('.timer-note strong').textContent=track.title;
    $('#heroTrackTitle').textContent = track.title; $('#heroTrackArtist').textContent = `${track.artist} · 《${track.album || '本地音乐'}》`; $('#nowTitle').textContent = track.title; $('#nowArtist').textContent = `${track.artist} · ${track.album || '本地音乐'}`; $('#heroDuration').textContent = formatTime(track.duration); $('#playerDuration').textContent = formatTime(track.duration);
    const art = $('.now-art'); art.className = `now-art ${gradientClass(track)}`; renderRecent(); renderLibrary();
  }
  function updatePlayButtons() {
    $('.live-pill').innerHTML='<i></i>'+(state.isPlaying?'正在播放':'休息一下'); const icon = state.isPlaying ? '#i-pause' : '#i-play'; $('#heroPlayIcon').setAttribute('href', icon); $('#playerPlayIcon').setAttribute('href', icon); $('#timerPlayIcon')?.setAttribute('href', state.timerRunning ? '#i-pause' : '#i-play');
  }
  function toggleLike() { const track = getTrack(state.currentTrackId); if (!track) return; track.favorite = !track.favorite; persist(); $('#heroLikeBtn').classList.toggle('liked', track.favorite); $('#nowLikeBtn').classList.toggle('liked', track.favorite); showToast(track.favorite ? '已加入收藏' : '已取消收藏', 'success'); renderLibrary(); }
  function openNewPlaylistModal() {
    openModal(`<div class="modal-head"><div><h3>新建歌单</h3><p>给这一段心情取一个名字。</p></div><button class="tiny-icon" data-close-modal><svg><use href="#i-close"></use></svg></button></div><form class="modal-form" id="newPlaylistForm"><label>歌单名称<input name="name" required placeholder="例如：雨天写作" maxlength="24"></label><label>一句描述<textarea name="subtitle" rows="3" placeholder="适合什么时候听？"></textarea></label><div class="modal-actions"><button type="button" class="outline-button" data-close-modal>取消</button><button class="primary-button" type="submit">创建歌单</button></div></form>`);
    $('#newPlaylistForm').addEventListener('submit', event => { event.preventDefault(); const form = new FormData(event.currentTarget); const name = String(form.get('name')).trim(); if (!name) return; const id = `list-${Date.now()}`; state.playlists.push({ id, name, subtitle: String(form.get('subtitle') || '私人歌单'), color: 'violet', trackIds: [] }); state.selectedPlaylist = id; persist(); renderAll(); closeModal(); showToast(`已创建歌单「${name}」`, 'success'); setView('playlists'); });
  }
  function addTrackToPlaylist(trackId) {
    const track = getTrack(trackId); if (!track) return;
    const options = state.playlists.map(list => `<option value="${escapeHTML(list.id)}">${escapeHTML(list.name)}</option>`).join('');
    openModal(`<div class="modal-head"><div><h3>加入歌单</h3><p>把「${escapeHTML(track.title)}」收进一个喜欢的地方。</p></div><button class="tiny-icon" data-close-modal><svg><use href="#i-close"></use></svg></button></div><form class="modal-form" id="addPlaylistForm"><label>选择歌单<select name="playlist">${options}</select></label><div class="modal-actions"><button type="button" class="outline-button" data-close-modal>取消</button><button class="primary-button" type="submit">加入歌单</button></div></form>`);
    $('#addPlaylistForm').addEventListener('submit', event => { event.preventDefault(); const list = state.playlists.find(item => item.id === new FormData(event.currentTarget).get('playlist')); if (list && !list.trackIds.includes(track.id)) list.trackIds.push(track.id); persist(); renderPlaylists(); closeModal(); showToast(`已加入「${list?.name || '歌单'}」`, 'success'); });
  }
  function renderTimer() {
    const total = timerDurations[state.timerMode]; const remaining = Math.max(0, state.timerRemaining); const progress = 1 - remaining / total;
    $('#focusTimerDisplay').textContent = formatTime(remaining); $('#miniTimer').textContent = formatTime(remaining); $('.timer-note strong').textContent=getTrack(state.currentTrackId)?.title||'暂未选歌'; $('#timerModeLabel').textContent = state.timerMode === 'focus' ? '深度专注' : state.timerMode === 'short' ? '短暂休息' : '长休息'; $('#timerHint').textContent = state.timerRunning ? '保持呼吸，下一首歌会接住你。' : '准备好了吗？从一首歌开始。'; $('#timerRing').style.strokeDashoffset = String(930 * (1 - progress)); $('#miniRingProgress').style.strokeDashoffset = String(302 * (1 - progress)); $('#startTimerBtn span').textContent = state.timerRunning ? '暂停专注' : '开始专注'; updatePlayButtons(); $$('.timer-tab').forEach(button => button.classList.toggle('active', button.dataset.timerMode === state.timerMode));
  }
  function setTimerMode(mode) { state.timerMode = mode; state.timerRemaining = timerDurations[mode]; state.timerRunning = false; clearInterval(state.timerTick); renderTimer(); }
  function openScheduleModal() {
    openModal(`<div class="modal-head"><div><h3>添加安排</h3><p>为自己留一点时间。</p></div><button class="tiny-icon" data-close-modal><svg><use href="#i-close"></use></svg></button></div><form class="modal-form" id="scheduleForm"><label>日期<input type="date" name="date" required value="${selectedDay}"></label><label>标题<input name="title" required placeholder="例如：整理作品集"></label><label>时间<input name="time" type="time" value="16:30" required></label><label>地点或备注<input name="place" placeholder="例如：工作室 · 待办"></label><label>颜色<select name="color"><option value="blue">月光蓝</option><option value="peach">暖橙</option><option value="green">薄荷绿</option><option value="lavender">薰衣草紫</option></select></label><div class="modal-actions"><button type="button" class="outline-button" data-close-modal>取消</button><button class="primary-button" type="submit">保存</button></div></form>`);
    $('#scheduleForm').addEventListener('submit', event => { event.preventDefault(); const form = new FormData(event.currentTarget); state.agenda.push({ id: crypto.randomUUID(),date: String(form.get('date')), title: String(form.get('title')), time: String(form.get('time')), place: String(form.get('place') || '个人安排'), color: String(form.get('color')) }); state.agenda.sort((a, b) => a.time.localeCompare(b.time)); persist(); renderAgenda(); closeModal(); showToast('已保存的安排', 'success'); });
  }
  function showShortcuts() { openModal(`<div class="modal-head"><div><h3>快捷键</h3><p>用几个按键，让音乐更靠近你。</p></div><button class="tiny-icon" data-close-modal><svg><use href="#i-close"></use></svg></button></div><div class="shortcut-list"><div class="shortcut-row"><span>播放 / 暂停</span><kbd>Space</kbd></div><div class="shortcut-row"><span>上一首 / 下一首</span><kbd>← / →</kbd></div><div class="shortcut-row"><span>搜索</span><kbd>⌘ K</kbd></div><div class="shortcut-row"><span>回到概览</span><kbd>⌘ 1</kbd></div></div>`); }
  function bindEvents() {
    document.addEventListener('click', event => {
      const viewButton = event.target.closest('[data-view]'); if (viewButton) { setView(viewButton.dataset.view); return; }
      const viewLink = event.target.closest('[data-view-link]'); if (viewLink) { setView(viewLink.dataset.viewLink); return; }
      const trackRowEl = event.target.closest('[data-track-id]'); if (trackRowEl && !event.target.closest('[data-action]')) { playTrack(trackRowEl.dataset.trackId,trackRowEl.closest('#playlistDetail')?state.selectedPlaylist:null); return; }
      const addButton = event.target.closest('[data-action="playlist"]'); if (addButton) { addTrackToPlaylist(addButton.closest('[data-track-id]').dataset.trackId); return; }
      const card = event.target.closest('[data-playlist-card]'); if (card) { state.selectedPlaylist = card.dataset.playlistCard; setView('playlists'); return; }
      const playlistPlay = event.target.closest('[data-playlist-play]'); if (playlistPlay) { playPlaylist(playlistPlay.dataset.playlistPlay); return; }
      if (event.target.closest('[data-close-modal]') || event.target === modalBackdrop) closeModal();
    });
    document.addEventListener('keydown', event => { if(event.key==='Escape'){closeModal();$('#clockMode').hidden=true;audio.hidden=true;} if (event.target.matches('input,textarea,select,button')) return; if (event.code === 'Space') { event.preventDefault(); togglePlayback(); } if (event.key === 'ArrowRight') nextTrack(1); if (event.key === 'ArrowLeft') nextTrack(-1); if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#globalSearch').focus(); } if ((event.metaKey || event.ctrlKey) && event.key === '1') setView('overview'); });
  }
$('#sceneQuickBtn').addEventListener('click', () => { const list = Object.keys(scenes); applyScene(list[(list.indexOf(state.scene) + 1) % list.length]); showToast(`已切换到 ${scenes[state.scene].label}`, 'success'); });
  const localWeb=!!window.lunariaDesktop?.localWeb;
  const call=(op,a)=>window.lunariaDesktop.invoke(op,a);
  if(!navigator.platform.startsWith('Mac')){
    const fixKeys=()=>{for(const key of document.querySelectorAll('kbd,.nav-item small'))if(key.textContent.includes('⌘'))key.textContent=key.textContent.replaceAll('⌘','Ctrl');};
    fixKeys();
    new MutationObserver(fixKeys).observe(modalContent,{childList:true});
  }
  const fail=e=>showToast(e.message||String(e),'warn');
  let playingList=null,loading=false;
  const recent=()=>state.tracks.filter(t=>t.lastPlayed).sort((a,b)=>b.lastPlayed-a.lastPlayed);
  function persist(){
    localStorage.setItem('lunaria.agenda',JSON.stringify(state.agenda));
    if(!state.folder)return;
    const songs=Object.fromEntries(state.tracks.map(({id,duration,lastPlayed,favorite})=>[id,{duration,lastPlayed,favorite}]));
    return call('save',{folder:state.folder,current:state.currentTrackId,songs,playlists:state.playlists}).catch(fail);
  }
  async function loadLibrary(reset=false){
    const data=await call('library');
    if(reset){
      audio.pause();audio.removeAttribute('src');audio.load();audio.hidden=true;
      state.currentTrackId=null;playingList=null;
    }
    state.folder=data.folder;
    state.tracks=data.tracks;
    state.playlists=data.playlists||structuredClone(defaultPlaylists);
    if(!getTrack(state.currentTrackId)){
      state.currentTrackId=($('#resumeToggle').checked&&getTrack(data.current)?.id)||state.tracks[0]?.id;
    }
    $('#folderPathLabel').textContent=data.folder;
    const bytes=data.tracks.reduce((sum,t)=>sum+t.size,0);
    $('#storageLabel').textContent=bytes>1073741824?(bytes/1073741824).toFixed(2)+' GB':(bytes/1048576).toFixed(1)+' MB';
    renderAll();
  }
  async function importFiles(directory){
    if(loading)return;
    loading=true;
    try{
      const result=await call('import',{directory});
      if(!result)return;
      await loadLibrary();
      setView('library');
      showToast('已收进音乐库 '+result.count+' 个文件','success');
    }catch(e){fail(e);}finally{loading=false;}
  }
  async function changeFolder(){
    if(loading)return;
    try{
      if(!await call('folder'))return;
      resetSearch();$('#sourceInput').value='';state.folder='';state.queue=[];
      await loadLibrary(true);refreshGrab();
      showToast('已切换音乐库，旧文件仍留在原处。','success');
    }catch(e){fail(e);}
  }
  function renderRecent(){
    $('#recentList').innerHTML=recent().slice(0,4).map((t,i)=>trackRow(t,i,true)).join('')||
      '<div class="queue-empty">这里会记住听过的歌　<button class="text-button" data-view-link="library">去导入</button></div>';
  }
  function renderAll(){
    updateCounts();renderLibrary();renderRecent();renderPlaylists();
    const current=getTrack(state.currentTrackId);
    if(current)setCurrentTrack(current);
    else{
      for(const s of ['#nowTitle','#heroTrackTitle'])$(s).textContent='选一首喜欢的歌';
      for(const s of ['#nowArtist','#heroTrackArtist'])$(s).textContent='导入音乐，或在上方搜索';
      $('#heroDuration').textContent=$('#playerDuration').textContent='00:00';
    }
    applyScene(scenes[state.scene]?state.scene:'night');applyMotion(state.motion);
    renderTimer();renderAgenda();renderQueue();updatePlayButtons();
  }
  function playPlaylist(id){
    const list=state.playlists.find(p=>p.id===id);
    const first=list?.trackIds.map(getTrack).find(Boolean);
    if(first)playTrack(first,id);else showToast('歌单还没有可播放的歌曲。');
  }
  async function playTrack(value,list=null){
    const track=typeof value==='object'?value:getTrack(value);
    if(!track){setView('library');return;}
    playingList=list;
    if(audio.src!==track.url)audio.src=track.url;
    state.currentTrackId=track.id;
    $('#heroPlaylistLabel').textContent=state.playlists.find(p=>p.id===list)?.name||'本地音乐';
    audio.hidden=true;
    try{
      await audio.play();
      track.lastPlayed=Date.now();
      setCurrentTrack(track);persist();
    }catch(e){if(e.name!=='AbortError')showToast('无法播放，请检查文件和格式。','warn');}
  }
  function togglePlayback(){
    if(!audio.paused)audio.pause();
    else playTrack(state.currentTrackId,playingList);
  }
  function nextTrack(direction=1){
    const pool=state.playlists.find(p=>p.id===playingList)?.trackIds.map(getTrack).filter(Boolean)||state.tracks;
    if(!pool.length)return;
    const i=pool.findIndex(t=>t.id===state.currentTrackId);
    const step=state.shuffle&&pool.length>1?1+Math.floor(Math.random()*(pool.length-1)):direction;
    playTrack(pool[(i+step+pool.length)%pool.length],playingList);
  }
  function bindPlayer(){
    $('#importAudioBtn').onclick=$('#emptyImportBtn').onclick=()=>importFiles(false);
    $('#chooseFolderBtn').onclick=()=>importFiles(true);
    $('#chooseFolderSettings').onclick=changeFolder;
    $('#revealFolder').onclick=()=>call('reveal').then(err=>{if(err)showToast(err);}).catch(fail);
    $('#settingsBtn').onclick=()=>setView('settings');
    $('#newPlaylistBtn').onclick=$('#newPlaylistBtnTop').onclick=$('#quickAddBtn').onclick=openNewPlaylistModal;
    $('#resumeToggle').checked=localStorage.getItem('resume')!=='off';
    $('#resumeToggle').onchange=e=>localStorage.setItem('resume',e.target.checked?'on':'off');
    $('#heroMoreBtn').onclick=()=>getTrack(state.currentTrackId)?addTrackToPlaylist(state.currentTrackId):setView('library');
    $('#queueBtn').onclick=()=>setView('downloads');
    $('#expandPlayerBtn').onclick=()=>{
      if(audio.videoWidth)audio.hidden=!audio.hidden;
      else $('#toggleClockBtn').click();
    };
    if(window.lunariaDesktop?.windowsApp){
      $('#openWeb').hidden=false;
      $('#openWeb').onclick=()=>call('switchWeb').catch(fail);
    }
    $('#importWall').onclick=async()=>{
      try{const url=await call('wall');if(url)customScene(url,true);}catch(e){fail(e);}
    };
    $('#toggleClockBtn').onclick=()=>{$('#clockMode').hidden=false;updateClock();};
    $('#clockMode').onclick=()=>$('#clockMode').hidden=true;
    $('#showShortcutsBtn').onclick=showShortcuts;
    $('#motionToggle').onchange=e=>applyMotion(e.target.checked);
    $$('.scene-option').forEach(b=>b.onclick=()=>applyScene(b.dataset.sceneChoice));
    $$('.filter-tab').forEach(tab=>tab.onclick=()=>{
      $$('.filter-tab').forEach(b=>b.classList.toggle('active',b===tab));
      state.filter=tab.dataset.filter;renderLibrary();
    });
    $('#sortSelect').onchange=renderLibrary;
    $('#globalSearch').oninput=e=>{
      state.query=e.target.value.trim();
      if(state.view==='library')renderLibrary();
    };
    $('#globalSearch').onkeydown=e=>{
      if(e.key==='Enter'){e.preventDefault();openMusicSearch(e.target.value);}
      if(e.key==='Escape'){state.query='';e.target.value='';renderLibrary();}
    };
    audio.onplay=audio.onpause=()=>{state.isPlaying=!audio.paused;updatePlayButtons();};
    audio.onended=()=>state.repeat?playTrack(state.currentTrackId,playingList):nextTrack();
    audio.onloadedmetadata=()=>{
      const track=getTrack(state.currentTrackId);
      if(track&&isFinite(audio.duration)){track.duration=audio.duration;setCurrentTrack(track);persist();}
    };
    audio.ontimeupdate=()=>{
      const t=audio.currentTime||0,ratio=audio.duration?t/audio.duration*100:0;
      $('#heroCurrentTime').textContent=$('#playerCurrent').textContent=formatTime(t);
      $('#heroProgressLine').style.width=ratio+'%';$('#seekRange').value=ratio;
    };
    $('#heroPlayBtn').onclick=$('#playerPlayBtn').onclick=togglePlayback;
    $('#prevBtn').onclick=$('#heroPrevBtn').onclick=()=>nextTrack(-1);
    $('#nextBtn').onclick=$('#heroNextBtn').onclick=()=>nextTrack();
    $('#heroLikeBtn').onclick=$('#nowLikeBtn').onclick=toggleLike;
    for(const k of ['shuffle','repeat'])$('#'+k+'Btn').onclick=e=>e.currentTarget.classList.toggle('active',state[k]=!state[k]);
    $('#volumeRange').oninput=e=>audio.volume=Number(e.target.value)/100;
    $('#seekRange').oninput=e=>{if(audio.duration)audio.currentTime=Number(e.target.value)/100*audio.duration;};
  }
  function customScene(url,activate=false){
    scenes.custom={label:'我的背景',image:'url("'+url+'")'};
    if(activate)applyScene('custom');
  }

const sources={qq:'QQ 音乐',bili:'B 站',netease:'网易云',douyin:'抖音'};
  const h=escapeHTML;
  let cycle=0, work=[], busy=0, searching=0, issues=[], stats={}, trying=false;
  let currentQuery='', seenJobs=new Set();
  const currentURLs=()=>work.map(m=>m.url).join('\n');
  function drawSearch(){
    $('#platforms').innerHTML=Object.entries(sources).map(([key,name])=>`<button type="button" data-site="${key}" title="在浏览器中查看${name}搜索结果">${name} ↗<small>${h(stats[key]||'打开网站')}</small></button>`).join('');
    $('#matches').innerHTML=work.map((m,index)=>`<div class="match"><span>${sources[m.key]}</span><span title="${h(m.title+' '+m.author)}">${h(m.title)} · ${h(m.author)}</span><small>${h(m.phase)}</small></div>`).join('');
    const active=!!(busy||searching);
    $('#showURLs').hidden=!work.length;
    $('#searchProgress').textContent=searching?'还有 '+searching+' 个平台正在搜索…':busy?'正在识别 '+busy+' 条链接…':work.length?'已填入 '+work.length+' 条，识别出 '+state.candidates.length+' 个版本':currentQuery?'没有匹配链接，可打开平台搜索后手动粘贴。':'每个平台最多选出两条匹配结果';
    $('#stopSearch').hidden=!active;
    $('#sourceInput').readOnly=!!searching;
    $('#analyzeBtn').disabled=!!searching;
    $('#issueList').innerHTML=issues.map(x=>'<p>'+h(x)+'</p>').join('');
  }
  function resetSearch(clear=true){
    ++cycle; busy=searching=0;
    call('resetSearch').catch(fail);
    if(clear){
      work=[];stats={};currentQuery='';state.candidates=[];issues=[];
      $('#rightsConfirm').checked=false;
    }else{
      work.filter(w=>w.phase==='识别中').forEach(w=>w.phase='已停止');
      for(const k in stats)if(stats[k]==='搜索中')stats[k]='已停止';
    }
    drawSearch();renderCandidates();
    return cycle;
  }
  async function openMusicSearch(raw){
    const query=raw.trim();
    if(!query)return showToast('请输入歌名或歌手');
    if(!/[\p{L}\p{N}]/u.test(query))return showToast('试试歌名中的文字。');
    if(localWeb){
      if(!confirm('将在所选网站搜索，搜索词将发送给该网站。继续吗？'))return;
      $('#songQuery').value=query;
      setView('downloads');
      await call('openSite',{key:$('#siteToOpen').value,query}).catch(fail);
      return;
    }
    if(/https?:\/\//i.test(query)){
      setView('downloads');$('#sourceInput').value=query;return analyzeSource();
    }
    if(!confirm('搜索词将发送给 QQ 音乐、哔哩哔哩、网易云音乐和抖音，程序将尝试解析匹配链接。请先核对平台条款。继续吗？'))return;
    const id=resetSearch();
    currentQuery=query;
    $('#globalSearch').value=$('#songQuery').value=query;
    state.query='';$('.main-content').scrollTop=0;setView('downloads');$('#sourceInput').value='';
    searching=4;
    if($('#autoBrowser').checked)call('openSite',{key:$('#siteToOpen').value,query}).catch(fail);
    for(const key in sources)stats[key]='搜索中';
    drawSearch();
    await Promise.all(Object.keys(sources).map(async key=>{
      try{
        const {items,message}=await call('search',{key,query});
        if(id!==cycle)return;
        stats[key]=items.length?items.length+' 条匹配':message;
        for(const m of items){
          if(work.some(old=>old.url===m.url))continue;
          m.phase='识别中';work.push(m);
          $('#sourceInput').value=currentURLs();
          analyze(m.url,id,m);
        }
      }catch(e){if(id===cycle)stats[key]='暂不可用';}
      finally{if(id===cycle){--searching;drawSearch();renderCandidates();}}
    }));
  }
  function analyzeSource(){
    const raw=$('#sourceInput').value.trim();
    if(!raw)return showToast('请先粘贴链接或搜索歌名。');
    if(!window.lunariaDesktop.check && !confirm('将访问链接指向的网站。请确认链接可信、无私密参数，且你获准解析该内容。继续吗？'))return;
    const id=resetSearch();
    return analyze(raw,id);
  }
  async function analyze(text,id,match){
    ++busy;drawSearch();renderCandidates();
    const prefix=match?sources[match.key]+' · '+match.title+'　':'';
    try{
      const result=await call('analyze',{text});
      if(id!==cycle)return;
      if(match)match.phase=result.items.length?'已识别':'未识别';
      for(const item of result.items){
        if(!item.modes?.length || state.candidates.some(c=>c.id===item.id))continue;
        state.candidates.push({...item,selected:false,mode:item.modes.includes(state.format)?state.format:item.default_mode});
      }
      for(const err of result.errors)issues.push(prefix+(match?'':err.url+' ')+err.message);
      for(const warning of result.warnings)issues.push(prefix+warning);
    }catch(e){
      if(id!==cycle)return;
      if(match)match.phase='未识别';
      issues.push(prefix+e.message);
    }finally{
      if(id===cycle){--busy;drawSearch();renderCandidates();}
    }
  }
  function updateChosen(){
    const total=state.candidates.filter(c=>c.selected).length;
    $('#enqueue').disabled=!total||trying;
    $('#enqueue').textContent=trying?'正在加入…':total?'下载所选 · '+total:'下载所选';
    $('#selectAll').textContent=total&&total===state.candidates.length?'取消全选':'全选';
  }
  function renderCandidates(){
    const list=state.candidates;
    const active=busy||searching;
    $('#candidateCount').textContent=list.length+' 项';
    $('#candidateTitle').textContent=list.length?'挑一个喜欢的版本':active?'正在寻找版本…':issues.length||currentQuery?'暂时没有可用版本':'等待一个链接';
    $('#candidateList').innerHTML=list.map(c=>`<div class="choice">
      <label><input type="checkbox" data-pick="${h(c.id)}" ${c.selected?'checked':''}><span><b>${h(c.title)}</b><small>${h([c.platform_label,c.author,c.part_label,c.duration?formatTime(c.duration):''].filter(Boolean).join(' · '))}</small></span></label>
      <select aria-label="${h(c.title)} 格式" data-mode="${h(c.id)}">${c.modes.map(x=>`<option value="${h(x)}" ${c.mode===x?'selected':''}>${h(x.toUpperCase())}</option>`).join('')}</select></div>`).join('') ||
      `<div class="candidate-empty"><span>✦</span><p>${active?'识别成功的版本会陆续出现在这里':issues.length||currentQuery?'可以更换关键词或手动添加链接':'输入歌名，或粘贴你有权保存的媒体链接'}</p></div>`;
    updateChosen();
  }
  async function enqueue(){
    if(trying)return;
    const confirmed=$('#rightsConfirm').checked;
    if(!confirmed){$('#rightsConfirm').scrollIntoView({block:'center'});$('#rightsConfirm').focus();return showToast('请确认你有权保存所选内容。','warn');}
    const items=state.candidates.filter(c=>c.selected).map(c=>({candidate_id:c.id,mode:c.mode}));
    if(!items.length)return;
    if(items.length>50)return showToast('每次最多下载 50 项。');
    trying=true;updateChosen();
    try{
      await call('download',{items,confirmed});
      state.candidates=state.candidates.filter(c=>!items.some(i=>i.candidate_id===c.id));
      $('#rightsConfirm').checked=false;
      showToast(items.length+' 项已加入队列','success');
      await pollQueue();
    }catch(e){fail(e);}
    finally{trying=false;renderCandidates();}
  }
  function status(text,ok){
    state.grabOnline=ok;
    $('#connectionNote').textContent=text;
    $('#grabStatus span:last-child').textContent=ok?'MediaGrab 已就绪':'本地播放可用';
    for(const el of $$('#noteLight,#grabStatus .status-light'))el.className='status-light '+(ok?'online':'offline');
  }
  async function refreshGrab(){
    if(localWeb)return;
    try{
      const v=await call('health');
      status('Python '+v.python+' · FFmpeg '+v.ffmpeg.split('-')[0]+' · yt-dlp '+v.yt_dlp,true);
      await pollQueue();
    }catch(e){status(e.message,false);}
  }
  let polling=false;
  async function pollQueue(){
    if(polling)return;
    polling=true;
    try{
      const data=await call('state');
      state.queue=data.jobs;renderQueue();updateCounts();
      const done=state.queue.filter(x=>x.status==='completed'&&!seenJobs.has(x.id));
      if(done.length){
        await loadLibrary();
        done.forEach(x=>seenJobs.add(x.id));
        showToast('已保存到音乐库 · '+done[0].filename,'success');
      }
    }catch(e){status(e.message,false);}finally{polling=false;}
  }
  function renderQueue(){
    const labels={queued:'排队中',downloading:'下载中',processing:'转换中',completed:'已保存',failed:'失败',canceled:'已取消'};
    $('#downloadQueue').innerHTML=state.queue.map(job=>{
      const active=['queued','downloading','processing'].includes(job.status);
      return `<div class="job"><div><b>${h(job.title)}</b><small>${h(job.mode.toUpperCase())} · ${h(labels[job.status])} ${h(job.error||job.filename||job.phase||'')}</small>
      ${active?`<progress max="100" value="${Number(job.progress)||0}"></progress> ${Math.round(job.progress)}%`:''}</div>
      ${active?`<button class="text-button" data-cancel="${h(job.id)}">取消</button>`:job.status==='completed'?'<button class="text-button" data-view-link="library">查看</button>':''}</div>`;
    }).join('')||'<div class="queue-empty">还没有下载任务</div>';
  }
  function bindGrab(){
    drawSearch();renderCandidates();
    $('#autoBrowser').checked=localStorage.getItem('autoBrowser')==='on';
    $('#autoBrowser').onchange=e=>localStorage.setItem('autoBrowser',e.target.checked?'on':'off');
    $('#siteToOpen').value=localStorage.getItem('siteToOpen')||'bili';
    $('#siteToOpen').onchange=e=>localStorage.setItem('siteToOpen',e.target.value);
    $('#across').onsubmit=e=>{e.preventDefault();openMusicSearch($('#songQuery').value);};
    $('#platforms').onclick=e=>{
      const key=e.target.closest('[data-site]')?.dataset.site;
      if(key && confirm('将在浏览器中打开所选网站并发送搜索词。继续吗？'))call('openSite',{key,query:$('#songQuery').value.trim()}).catch(fail);
    };
    $('#stopSearch').onclick=()=>resetSearch(false);
    $('#refreshGrabBtn').onclick=refreshGrab;
    $('#analyzeBtn').onclick=analyzeSource;
    $('#pasteLinkBtn').onclick=async()=>{
      try{
        const text=await call('paste');
        if(!/https?:\/\//i.test(text))return showToast('剪贴板里没有链接。');
        if(searching)resetSearch(false);
        $('#sourceInput').value=text;$('#sourceInput').focus();
      }catch{showToast('请用粘贴快捷键把链接粘贴到输入框。');$('#sourceInput').focus();}
    };
    $('#candidateList').onchange=e=>{
      const {pick,mode}=e.target.dataset;
      const item=state.candidates.find(c=>c.id===(pick||mode));
      if(!item)return;
      if(pick)item.selected=e.target.checked;
      if(mode)item.mode=e.target.value;
      updateChosen();
    };
    $('#enqueue').onclick=enqueue;
    $('#showURLs').onclick=()=>{ $('#sourceInput').scrollIntoView({behavior:'smooth',block:'center'});$('#sourceInput').focus(); };
    $('#selectAll').onclick=()=>{
      const choose=state.candidates.some(c=>!c.selected);
      state.candidates.forEach(c=>c.selected=choose);renderCandidates();
    };
    $$('.segment').forEach(b=>b.onclick=()=>{
      state.format=b.dataset.format;
      $$('.segment').forEach(s=>s.classList.toggle('active',s===b));
      state.candidates.forEach(c=>{if(c.modes.includes(state.format))c.mode=state.format;});
      renderCandidates();
    });
    $('#downloadQueue').onclick=e=>{if(e.target.dataset.cancel)call('cancel',{id:e.target.dataset.cancel}).then(pollQueue).catch(fail);};
    $('#clearQueueBtn').onclick=()=>call('clear').then(pollQueue).catch(fail);
    setInterval(()=>{if(state.grabOnline && (state.view==='downloads'||state.queue.some(j=>['queued','downloading','processing'].includes(j.status))))pollQueue();},1200);
  }

const dateKey=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  function week(offset){
    const start=new Date();start.setHours(12,0,0,0);
    start.setDate(start.getDate()-(start.getDay()+6)%7+7*offset);
    return Array.from({length:7},(_,i)=>{const d=new Date(start);d.setDate(d.getDate()+i);return dateKey(d);});
  }
  let selectedDay=dateKey(new Date());
  const study=readJSON('lunaria.study',[]);
  function studyStats(){
    const today=study.filter(t=>dateKey(new Date(t))===dateKey(new Date()));
    $('.focus-streak strong').textContent=study.filter(t=>week(0).includes(dateKey(new Date(t)))).length*25+' 分钟';
    $('.focus-stat strong').textContent=today.length;
    $('.focus-timeline').innerHTML=today.slice(-4).reverse().map(t=>'<p>'+new Date(t).toTimeString().slice(0,5)+'　完成 25 分钟专注</p>').join('');
  }
  function toggleTimer(){
    if(state.timerRunning){clearInterval(state.timerTick);state.timerRunning=false;renderTimer();return;}
    if(!state.timerRemaining)state.timerRemaining=timerDurations[state.timerMode];
    const end=Date.now()+state.timerRemaining*1000;
    state.timerRunning=true;
    if(!state.isPlaying && state.currentTrackId)togglePlayback();
    renderTimer();
    state.timerTick=setInterval(()=>{
      state.timerRemaining=Math.max(0,Math.ceil((end-Date.now())/1000));
      if(!state.timerRemaining){
        clearInterval(state.timerTick);state.timerRunning=false;
        if(state.timerMode==='focus'){
          study.push(Date.now());localStorage.setItem('lunaria.study',JSON.stringify(study));studyStats();
          showToast('已完成 25 分钟，休息一会儿吧。','success');
        }else showToast('休息结束了。');
      }
      renderTimer();
    },250);
  }
  function events(day){
    const weekday=new Date(day+'T12:00:00').getDay()||7;
    return state.agenda.filter(x=>x.date===day||Number(x.weekday)===weekday).sort((a,b)=>a.time.localeCompare(b.time));
  }
  function updateWeekRange(){
    const days=week(state.weekOffset);
    if(!days.includes(selectedDay))selectedDay=days[0];
    $('#weekRange').textContent=days[0].replaceAll('-','.')+' — '+days[6].slice(5).replace('-','.');
    $('#weekRange+span').textContent='点选日期查看当天安排';
    $('.week-days').innerHTML=days.map((day,i)=>`<button data-day="${day}" class="${day===selectedDay?'today-col':''}">周${'一二三四五六日'[i]}<small>${day.slice(-2)}</small></button>`).join('');
    $('#scheduleGrid').innerHTML=days.map(day=>`<div data-day="${day}">${events(day).map(x=>`<button class="course event-${h(x.color)}" title="${h(x.place)}"><small>${h(x.time)}</small>${h(x.title)}</button>`).join('')}</div>`).join('');
    const today=events(dateKey(new Date()));
    $('.quick-schedule strong').textContent='今天有 '+today.length+' 个安排';
    const next=today.find(t=>t.time>=new Date().toTimeString().slice(0,5));
    $('.quick-schedule small').textContent=next?next.time+' · '+next.title:'看看这一周';
  }
  function renderAgenda(){
    updateWeekRange();
    const rows=events(selectedDay);
    $('.agenda-panel h3').textContent=selectedDay;
    $('.agenda-count').textContent=rows.length+' 项';
    $('.agenda-list').innerHTML=rows.map(x=>`<div class="agenda-item"><time>${h(x.time)}</time><span class="agenda-bar ${h(x.color)}"></span><div><strong>${h(x.title)}</strong><small>${h(x.place)} ${x.weekday?'· 每周':''}</small></div><button class="tiny-icon" title="删除安排" data-remove="${h(x.id)}">×</button></div>`).join('')||'<div class="queue-empty">这一天留给自己</div>';
  }
  const sample=[{weekday:1,time:'09:00',title:'合唱课',place:'音乐教室'},{date:dateKey(new Date()),time:'15:20',title:'去图书馆'}];
  async function importSchedule(e){
    const file=e.target.files[0];if(!file)return;
    try{
      const source=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
      const rows=Array.isArray(source)?source:source.events||source.agenda;
      if(!rows?.length)throw Error();
      const parsed=rows.map((x,i)=>{
        const time=String(x.time||x.start||''),day=Number(x.weekday),title=String(x.title||x.name||'').trim();
        const date=x.date||selectedDay;
        if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!title || (x.weekday!=null?!/^[1-7]$/.test(day):dateKey(new Date(date+'T12:00:00'))!==date))throw Error();
        return {id:crypto.randomUUID(),time,title,place:String(x.place||x.location||''),date:day?null:date,weekday:day||null,color:['blue','green','peach','lavender'][i%4]};
      });
      state.agenda.push(...parsed);persist();renderAgenda();showToast('已添加 '+parsed.length+' 项安排','success');
    }catch{showToast('请按示例提供 JSON 课表，时间格式为 09:00。','warn');}
    e.target.value='';
  }
  function bindDay(){
    studyStats();
    $('#startTimerBtn').onclick=toggleTimer;
    $('#resetTimerBtn').onclick=()=>setTimerMode(state.timerMode);
    $('#skipTimerBtn').onclick=()=>setTimerMode(state.timerMode==='focus'?'short':'focus');
    $('#miniTimerBtn').onclick=()=>{setView('focus');if(!state.timerRunning)toggleTimer();};
    $$('.timer-tab').forEach(t=>t.onclick=()=>setTimerMode(t.dataset.timerMode));
    $('#focusPlaylistBtn').onclick=()=>setView('playlists');
    $('#importScheduleBtn').onclick=()=>$('#scheduleFile').click();
    $('#scheduleFile').accept='.json';$('#scheduleFile').onchange=importSchedule;
    $('#sampleSchedule').onclick=()=>openModal('<h3>课表 JSON 示例</h3><p>weekday 从周一 1 到周日 7，每周重复。date 表示指定日期。</p><pre>'+h(JSON.stringify(sample,null,2))+'</pre><button class="primary-button" data-close-modal>知道了</button>');
    $('#addScheduleBtn').onclick=openScheduleModal;
    $('#prevWeekBtn').onclick=()=>{--state.weekOffset;renderAgenda();};
    $('#nextWeekBtn').onclick=()=>{++state.weekOffset;renderAgenda();};
    $('#todayWeekBtn').onclick=()=>{selectedDay=dateKey(new Date());state.weekOffset=0;renderAgenda();};
    $('#view-schedule').addEventListener('click',e=>{
      const day=e.target.closest('[data-day]')?.dataset.day;
      if(day){selectedDay=day;renderAgenda();}
      const id=e.target.dataset.remove;
      if(id&&confirm('删除这个安排？每周重复的课程会一起移除。')){
        state.agenda=state.agenda.filter(x=>x.id!==id);persist();renderAgenda();
      }
    });
  }

function daily(){
    const quotes=window.LUNARIA_QUOTES;
    const day=dateKey(new Date());
    let quote=readJSON('daily',null);
    if(quote?.date!==day){
      quote={date:day,text:quotes[Math.floor(Math.random()*quotes.length)]};
      localStorage.setItem('daily',JSON.stringify(quote));
    }
    for(const el of $$('#loginQuote,#view-overview .heading-sub,#clockMode small,.agenda-quote p'))el.textContent=quote.text;
  }
  let started=false;
  async function enter(name){
    if(started)return;
    started=true;
    $('#loginGate').hidden=true;shell.hidden=false;shell.inert=false;
    const hour=new Date().getHours();
    $('#view-overview h1').textContent=hour<6?'夜深了，留一盏小灯。':hour<12?'早安，听见风了吗？':hour<18?'午后，和海风听首歌。':'今晚，让声音穿过云层。';
    $('.avatar').textContent=Array.from(name)[0];$('.profile-chip span').textContent=name;
    audio.volume=.76;bindEvents();bindPlayer();bindDay();bindGrab();
    updateClock();setInterval(updateClock,1000);setInterval(()=>{daily();studyStats();renderAgenda();},60000);
    renderAll();
    try{await loadLibrary();}catch(e){fail(e);setView('settings');}
    await refreshGrab();
  }
  async function init(){
    daily();
    $('#loginForm').onsubmit=async e=>{
      e.preventDefault();
      try{
        const name=await call('login',{name:$('#loginName').value.trim(),remember:$('#rememberLogin').checked});
        await enter(name);
      }catch(e){$('#loginError').textContent=e.message;}
    };
    const profile=await call('profile');
    if(profile.wall)customScene(profile.wall);
    if(profile.name)await enter(profile.name);
  }
  const boot=init().catch(e=>{$('#loginError').textContent=e.message;console.error(e.message);});
  if(window.lunariaDesktop?.check)window.searchTest=async query=>{
    $('#autoBrowser').checked=false;
    await openMusicSearch(query);
    for(let i=0;i<50 && busy;i++)await new Promise(r=>setTimeout(r,100));
    return {stats,hosts:work.map(m=>new URL(m.url).hostname),links:$('#sourceInput').value.split('\n').length,items:state.candidates.length};
  };
  if(window.lunariaDesktop?.check)window.checkLunaria=async()=>{
    await boot;
    if(window.LUNARIA_QUOTES.length!==365||!shell.inert||started)throw Error('login or quotes');
    const profile=await call('login',{name:'离线自检',remember:false});
    await enter(profile);
    if(!state.grabOnline || !state.folder)throw Error($('#connectionNote').textContent);
    const self=state.tracks.find(t=>t.title==='Lunaria Self Check');
    if(!self)throw Error('local file not found');
    await playTrack(self);
    if(!(audio.duration>0))throw Error('local playback failed');
    audio.pause();
    for(const view of Object.keys(viewNames)){
      setView(view);
      if(!$('#view-'+view).classList.contains('active'))throw Error(view);
    }
    await persist();
    setView('downloads');
    $('#sourceInput').value='http://127.0.0.1:1/self-test.mp4';
    await analyzeSource();
    if(state.candidates.length!==1||state.candidates[0].modes.length!==2||state.queue.length)throw Error('analysis');
    const chosen=$('#candidateList input[data-pick]');
    chosen.click();
    if($('#enqueue').disabled||!state.candidates[0].selected)throw Error('select');
    chosen.click();
    if(!$('#enqueue').disabled||state.candidates[0].selected)throw Error('unselect');
    return {playbackSeconds:audio.duration,views:Object.keys(viewNames).length,formats:state.candidates[0].modes,quotes:new Set(window.LUNARIA_QUOTES).size};
  };
})();
