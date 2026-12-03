const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
const state = { user:null, view:'dashboard', viewStack:[], personnel:[], attendance:[], expenses:[], users:[], charts:[], cameraStream:null, cameraMode:null, cameraPersonnelId:null, cameraProject:null, cameraCloseTimer:null, syncTimer:null, expenseFilterResponsibleId:'', expenseFilterProject:'', expenseMovementType:'TODOS', expenseSearchText:'', personnelLayout:'list', renderingView:false, queuedViewRender:false };
const STATUS = {
  ASISTENCIA:{symbol:'✓',label:'Asistencia',cls:'asistencia'}, FALTA:{symbol:'✕',label:'Falta',cls:'falta'}, RETARDO:{symbol:'R',label:'Retardo',cls:'retardo'},
  PERMISO:{symbol:'P',label:'Permiso',cls:'permiso'}, INCAPACIDAD:{symbol:'I',label:'Incapacidad',cls:'incapacidad'}, DESCANSO:{symbol:'D',label:'Descanso',cls:'descanso'}, VACACIONES:{symbol:'V',label:'Vacaciones',cls:'vacaciones'},
  PENDIENTE:{symbol:'…',label:'Pendiente de asistencia',cls:'pendiente'}, OTRO_PROYECTO:{symbol:'↗',label:'En otro proyecto',cls:'otro-proyecto'}, BAJA:{symbol:'B',label:'Baja del proyecto',cls:'baja'}, FUTURO:{symbol:'—',label:'Fuera del periodo laboral',cls:'future'}
};
const ATTENDANCE_INPUT_STATUSES=['ASISTENCIA','FALTA','RETARDO','PERMISO'];
const ROLE_LABEL = {admin:'Administrador general',personal_admin:'Administrador de personal',jefe:'Jefe',responsable:'Responsable',consulta:'Consulta autorizada',checador:'Checador'};
const NAV = [
  {id:'dashboard',label:'Panel general',icon:'▦',roles:['admin','personal_admin','jefe','responsable','consulta','checador']},
  {id:'personnel',label:'Personal',icon:'♙',roles:['admin','personal_admin','jefe','responsable']},
  {id:'checker',label:'Checador facial',icon:'◎',roles:['admin','personal_admin','responsable','checador']},
  {id:'attendance',label:'Asistencia',icon:'▤',roles:['admin','personal_admin','jefe','responsable']},
  {id:'expenses',label:'Finanzas',icon:'＄',roles:['admin','jefe','responsable','consulta','checador']},
  {id:'reports',label:'Reportes',icon:'▥',roles:['admin','personal_admin','jefe','responsable']},
  {id:'users',label:'Usuarios y permisos',icon:'⚙',roles:['admin']},
  {id:'trash',label:'Eliminados',icon:'▣',roles:['admin','personal_admin','responsable']}
];
function canAccessView(view,user=state.user){const item=NAV.find(n=>n.id===view);if(!item||!user||!item.roles.includes(user.role))return false;return !(view==='expenses'&&user.role==='checador'&&user.can_register_expenses!==true);}
function navLabel(item){return state.user?.role==='checador'&&item?.id==='expenses'?'Mis fondos':(item?.label||'PERSONAL CÓBANO');}
function localDate(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function mexicoDate(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Mexico_City',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const v=Object.fromEntries(parts.map(x=>[x.type,x.value]));return `${v.year}-${v.month}-${v.day}`;}
function saturdayFridayRange(isoDate=localDate()){
  const [y,m,d]=isoDate.split('-').map(Number);
  const start=new Date(Date.UTC(y,m-1,d,12));
  const offset=(start.getUTCDay()+1)%7; // Saturday=0; Sunday=1; Friday=6.
  start.setUTCDate(start.getUTCDate()-offset);
  const end=new Date(start);end.setUTCDate(end.getUTCDate()+6);
  const fmt=x=>`${x.getUTCFullYear()}-${String(x.getUTCMonth()+1).padStart(2,'0')}-${String(x.getUTCDate()).padStart(2,'0')}`;
  return {start:fmt(start),end:fmt(end)};
}
function prettyDate(isoDate){return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString('es-MX',{weekday:'long',day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).replace('.', '');}
function money(v){return new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(v||0));}
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function toast(message,type=''){const el=document.createElement('div');el.className=`toast ${type}`;el.textContent=message;$('#toastRoot').appendChild(el);setTimeout(()=>el.remove(),3800);}
async function api(url,options={}){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),25000);
  const opts={credentials:'same-origin',...options,signal:options.signal||controller.signal,headers:{...(options.body instanceof FormData?{}:{'Content-Type':'application/json'}),...(options.headers||{})}};
  try{
    const res=await fetch(url,opts); let data={};
    const ct=res.headers.get('content-type')||'';
    if(ct.includes('application/json')) data=await res.json();
    if(!res.ok){if(res.status===401){showLogin();}throw new Error(data.error||`Error ${res.status}`);}
    return data;
  }catch(error){
    if(error.name==='AbortError')throw new Error('El servidor tardó más de 25 segundos en responder. Intenta nuevamente; si continúa, revisa la conexión del servidor.');
    throw error;
  }finally{clearTimeout(timeout);}
}
// Mark edited forms so the 30-second background sync never clears unsaved fields.
document.addEventListener('input',e=>{const form=e.target.closest?.('#content form');if(form)form.dataset.dirty='true';});
document.addEventListener('change',e=>{const form=e.target.closest?.('#content form');if(form)form.dataset.dirty='true';});
function showLogin(){clearInterval(state.syncTimer);state.user=null;state.viewStack=[];$('#appView').classList.add('hidden');$('#loginView').classList.remove('hidden');$('#loginPassword').value='';}
function showApp(user){state.user=user;$('#loginView').classList.add('hidden');$('#appView').classList.remove('hidden');$('#userNameSide').textContent=user.name;$('#userRoleSide').textContent=ROLE_LABEL[user.role]||user.role;$('#userAvatar').textContent=(user.name||'C').trim().charAt(0).toUpperCase();$('#topAvatar').textContent=(user.name||'C').trim().charAt(0).toUpperCase();renderNav();const requestedView=new URLSearchParams(location.search).get('view');const initialView=canAccessView(requestedView,user)?requestedView:'dashboard';state.viewStack=[initialView];history.replaceState({cobano:true,view:initialView},'',`/?view=${encodeURIComponent(initialView)}`);navigate(initialView,{history:false});clearInterval(state.syncTimer);state.syncTimer=setInterval(()=>{if(state.user)refreshCurrent().catch(()=>{});},30000);}
function renderNav(){
  $('#mainNav').innerHTML=NAV.filter(n=>canAccessView(n.id)).map(n=>`<button class="nav-btn ${state.view===n.id?'active':''}" data-view="${n.id}"><span class="nav-icon">${n.icon}</span>${navLabel(n)}</button>`).join('');
  $$('.nav-btn').forEach(b=>b.addEventListener('click',()=>{navigate(b.dataset.view);$('#appView').classList.remove('mobile-menu-open');}));
}
function navigate(view,options={}){
  if(!canAccessView(view))view='dashboard';
  if(view===state.view&&options.history!==false&&options.force!==true)return;
  state.view=view;
  if(options.history!==false){
    state.viewStack.push(view);
    history.pushState({cobano:true,view},'',`/?view=${encodeURIComponent(view)}`);
  }
  renderNav();
  const item=NAV.find(n=>n.id===view);
  $('#pageTitle').textContent=navLabel(item);
  renderActiveView();
}

// Evita que dos módulos escriban al mismo tiempo sobre el contenedor #content.
// Si el usuario cambia de módulo durante una carga, solo se renderiza la última selección.
function renderActiveView(){
  if(state.renderingView){
    state.queuedViewRender=true;
    return;
  }
  state.renderingView=true;
  const requestedView=state.view;
  renderView().catch(error=>{
    // No mostrar errores tardíos de una pantalla que el usuario ya abandonó.
    if(requestedView!==state.view)return;
    const root=$('#content');
    if(root)root.innerHTML=`<div class="panel"><div class="empty-state"><strong>No se pudo cargar este módulo.</strong>${esc(error.message||'Error de conexión')}<div style="margin-top:12px"><button class="btn primary" id="retryView">Reintentar</button></div></div></div>`;
    $('#retryView')?.addEventListener('click',()=>renderActiveView());
    toast(error.message,'error');
  }).finally(()=>{
    state.renderingView=false;
    if(state.queuedViewRender){
      state.queuedViewRender=false;
      if(state.user)renderActiveView();
    }
  });
}

async function renderView(){
  const root=$('#content');
  if(!root)return;
  root.innerHTML='<div class="empty-state">Cargando información…</div>';
  if(state.view==='dashboard') return renderDashboard(root);
  if(state.view==='personnel') return renderPersonnel(root);
  if(state.view==='checker') return renderChecker(root);
  if(state.view==='attendance') return renderAttendance(root);
  if(state.view==='expenses') return renderExpenses(root);
  if(state.view==='reports') return renderReports(root);
  if(state.view==='users') return renderUsers(root);
  if(state.view==='trash') return renderTrash(root);
}

async function refreshCurrent(){
  if(!state.user||state.renderingView)return;
  // Do not replace a view while someone is editing a form: that would erase unsaved input.
  const root=$('#content');
  if(!root)return;
  const activeForm=root.querySelector('form');
  if(activeForm && (activeForm.dataset.dirty==='true' || activeForm.contains(document.activeElement))) return;
  state.renderingView=true;
  try{
    const view=state.view;
    if(view==='dashboard') await renderDashboard(root,true);
    else if(view==='personnel') await renderPersonnel(root,true);
    else if(view==='attendance') await renderAttendance(root,true);
    else if(view==='expenses') await renderExpenses(root,state.expenseFilterResponsibleId);
    else if(view==='reports') await renderReports(root,true);
    else if(view==='trash') await renderTrash(root,true);
  }finally{
    state.renderingView=false;
    if(state.queuedViewRender){
      state.queuedViewRender=false;
      if(state.user)renderActiveView();
    }
  }
}
function pageHead(title,desc,actions=''){return `<div class="page-head"><div><h2>${title}</h2><p>${desc}</p></div><div class="head-actions">${actions}</div></div>`;}
function statCard(label,value,note,icon){return `<div class="stat-card"><span class="stat-icon">${icon}</span><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-note">${note||''}</div></div>`;}
function statusPill(code){const s=STATUS[code]||{symbol:'?',label:code,cls:''};return `<span class="status ${s.cls}"><span class="symbol">${s.symbol}</span>${s.label}</span>`;}
function emptyRow(cols,msg='No hay registros para mostrar.'){return `<tr><td colspan="${cols}"><div class="empty-state"><strong>${msg}</strong>Los datos aparecerán aquí cuando se registren.</div></td></tr>`;}

function pushKeyToBytes(value){
  const padding='='.repeat((4-value.length%4)%4);
  const raw=atob((value+padding).replace(/-/g,'+').replace(/_/g,'/'));
  const out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
  return out;
}
async function refreshPushButton(){
  const button=$('#pushNotificationsBtn');if(!button)return;
  if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)){
    button.disabled=true;button.textContent='Push no disponible en este navegador';button.dataset.active='false';return;
  }
  try{
    const registration=await navigator.serviceWorker.getRegistration('/');
    const subscription=registration?await registration.pushManager.getSubscription():null;
    button.dataset.active=subscription?'true':'false';
    button.textContent=subscription?'Desactivar en este dispositivo':'Activar notificaciones en este dispositivo';
  }catch{
    button.dataset.active='false';button.textContent='Activar notificaciones en este dispositivo';
  }
}
async function togglePushNotifications(){
  const button=$('#pushNotificationsBtn'),active=button?.dataset.active==='true';
  if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))
    throw new Error('Este navegador no admite notificaciones push. Actualiza Chrome o Safari.');
  if(active){
    const registration=await navigator.serviceWorker.ready;
    const subscription=await registration.pushManager.getSubscription();
    if(subscription){
      await api('/api/push/unsubscribe',{method:'POST',body:JSON.stringify({endpoint:subscription.endpoint})});
      await subscription.unsubscribe();
    }
    toast('Notificaciones desactivadas en este dispositivo.','success');return;
  }
  const isIOS=/iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone=window.matchMedia?.('(display-mode: standalone)').matches||navigator.standalone===true;
  if(isIOS&&!standalone)
    throw new Error('En iPhone/iPad primero abre PERSONAL CÓBANO en Safari, pulsa Compartir y selecciona “Agregar a pantalla de inicio”. Después abre el icono e inténtalo de nuevo.');
  if(Notification.permission==='denied')
    throw new Error('Las notificaciones están bloqueadas en el navegador. Actívalas en los ajustes del sitio y vuelve a intentarlo.');
  let permission=Notification.permission;
  if(permission!=='granted')permission=await Notification.requestPermission();
  if(permission!=='granted')throw new Error('No se concedió permiso para enviar notificaciones.');
  const config=await api('/api/push/config');
  if(!config.enabled||!config.publicKey)throw new Error('El servidor todavía no tiene configuradas las notificaciones push.');
  const registration=await navigator.serviceWorker.ready;
  let subscription=await registration.pushManager.getSubscription();
  if(!subscription)subscription=await registration.pushManager.subscribe({
    userVisibleOnly:true,applicationServerKey:pushKeyToBytes(config.publicKey)
  });
  await api('/api/push/subscribe',{method:'POST',body:JSON.stringify(subscription.toJSON())});
  toast('Notificaciones push activadas en este dispositivo.','success');
}
async function renderDashboard(root,quiet=false){
  const d=await api('/api/dashboard');
  const role=state.user.role;
  const canSeeAlerts=['admin','personal_admin','jefe'].includes(role);
  const canSeeResponsibleAnnouncements=role==='responsable';
  const canSeeCheckerFunds=role==='checador'&&state.user.can_register_expenses===true;
  const canSendAnnouncements=['admin','jefe'].includes(role);
  const canResetSystem=role==='admin';
  const negativeAlerts=canSeeAlerts?(d.negativeBalanceAlerts||[]):[];
  const notifications=canSeeAlerts||canSeeResponsibleAnnouncements||canSeeCheckerFunds?(d.notifications||[]):[];
  const negativePanel=negativeAlerts.length?'<div class="panel alert-panel"><div class="panel-head"><div><h3>Se necesita enviar fondos</h3><p>Responsables cuyo saldo acumulado ya es negativo.</p></div><span class="status falta">'+negativeAlerts.length+' alertas</span></div><div class="notification-list">'+negativeAlerts.map(x=>'<div class="notification-item negative"><span class="notification-icon">!</span><div><b>Se necesita enviar dinero a '+esc(x.responsible_name)+'</b><p>Saldo negativo: <strong>'+money(Math.abs(x.balance))+'</strong>. Revisa sus gastos y registra el depósito cuando se entregue.</p></div></div>').join('')+'</div></div>':'';
  const notificationPanel=canSeeAlerts?'<div class="panel"><div class="panel-head"><div><h3>Avisos y alertas administrativas</h3><p>Alertas de operación y avisos generales asignados a tu cuenta.</p></div><div class="notification-actions"><button type="button" class="btn secondary small" id="pushNotificationsBtn" data-active="false">Activar notificaciones en este dispositivo</button>'+(d.unreadNotifications?'<button class="btn secondary small" id="readAllNotifications">Marcar todas como leídas ('+d.unreadNotifications+')</button>':'')+'</div></div><div class="notification-list" id="dashboardNotifications">'+(notifications.length?notifications.map(n=>'<div class="notification-item '+(n.type==='SALDO_NEGATIVO'?'negative':'')+' '+(n.read_at?'read':'')+'"><span class="notification-icon">'+(n.type==='AVISO_GENERAL'?'▣':n.type==='BAJA_PROYECTO'?'B':n.type==='VACACIONES'?'V':n.type==='DESCANSO'?'D':n.type==='INCAPACIDAD'?'I':n.type==='CAMBIO_PROYECTO'?'↗':n.type==='SALDO_NEGATIVO'?'$':n.type==='ASISTENCIA_CHECADOR'?'✓':'•')+'</span><div class="notification-copy"><b>'+esc(n.title)+'</b><p>'+esc(n.message)+'</p><small>'+esc(new Date(n.created_at).toLocaleString('es-MX'))+'</small></div>'+(n.read_at?'':'<button class="btn small secondary" data-read-notification="'+n.id+'">Marcar leída</button>')+'<button class="btn small secondary" data-resolve-notification="'+n.id+'">Marcar atendida ✓</button></div>').join(''):'<div class="empty-state">No hay avisos pendientes.</div>')+'</div></div>':'';
  const responsibleNoticePanel=canSeeResponsibleAnnouncements?'<div class="panel"><div class="panel-head"><div><h3>Avisos de la empresa</h3><p>Mensajes enviados por el Administrador general o Jefe.</p></div><button type="button" class="btn secondary small" id="pushNotificationsBtn" data-active="false">Activar notificaciones</button></div><div class="notification-list">'+(notifications.length?notifications.map(n=>'<div class="notification-item '+(n.read_at?'read':'')+'"><span class="notification-icon">▣</span><div class="notification-copy"><b>'+esc(n.title)+'</b><p>'+esc(n.message)+'</p><small>'+esc(new Date(n.created_at).toLocaleString('es-MX'))+'</small></div>'+(n.read_at?'':'<button class="btn small secondary" data-read-notification="'+n.id+'">Marcar leída</button>')+'</div>').join(''):'<div class="empty-state">No hay avisos nuevos.</div>')+'</div></div>':'';
  const checkerFundsNotificationPanel=canSeeCheckerFunds?'<div class="panel"><div class="panel-head"><div><h3>Notificaciones de fondos</h3><p>Tu responsable te avisa aquí cuando te entrega dinero para gastos.</p></div><button class="btn primary small" data-go="expenses">Ver mis fondos</button></div><div class="notification-list">'+(notifications.length?notifications.map(n=>'<div class="notification-item '+(n.read_at?'read':'')+'"><span class="notification-icon">＄</span><div class="notification-copy"><b>'+esc(n.title)+'</b><p>'+esc(n.message)+'</p><small>'+esc(new Date(n.created_at).toLocaleString('es-MX'))+'</small></div>'+(n.read_at?'':'<button class="btn small secondary" data-read-notification="'+n.id+'">Marcar leída</button>')+'</div>').join(''):'<div class="empty-state">Todavía no tienes entregas de fondos.</div>')+'</div></div>':'';
  const canOpenPeople=['admin','personal_admin','jefe','responsable'].includes(role);
  const peopleCard=canOpenPeople?'<button type="button" class="stat-card stat-card-button" id="openActivePersonnel"><span class="stat-icon">♙</span><div class="stat-label">Personal activo</div><div class="stat-value">'+d.peopleCount+'</div><div class="stat-note">Pulsa para ver trabajadores disponibles por proyecto ↗</div></button>':(role==='checador'?statCard('Personal de mis proyectos',d.peopleCount,'Trabajadores en proyectos autorizados','♙'):statCard('Personal','—','No disponible para este perfil','♙'));
  const expenseSummary=d.expenseSummary?'<div class="grid stats-grid dashboard-finance-summary">'+statCard('Ingresos acumulados',money(d.expenseSummary.income),'Ingresos registrados','＋')+statCard('Gastos acumulados',money(d.expenseSummary.egress),'Egresos registrados','−')+statCard('Saldo acumulado',money(d.expenseSummary.balance),d.expenseSummary.balance<0?'Saldo negativo: se utilizó dinero propio o falta reponer fondos':'Saldo disponible',d.expenseSummary.balance<0?'!':'$')+'</div>':'';
  const announcementPanel=canSendAnnouncements?'<div class="panel"><div class="panel-head"><div><h3>Enviar aviso a todos los responsables</h3><p>El mensaje aparecerá en el Panel general de cada responsable.</p></div></div><form id="announcementForm" class="form-grid"><label class="span-2">Título del aviso<input name="title" maxlength="120" required placeholder="Ej. Aviso de operación semanal"/></label><label class="span-2">Mensaje<textarea name="message" rows="3" maxlength="1800" required placeholder="Escribe la información que deben recibir todos los responsables."></textarea></label><div class="span-2 form-actions"><button type="submit" class="btn primary">Enviar aviso a responsables</button></div></form></div>':'';
  const resetPanel=canResetSystem?'<div class="panel reset-panel"><div class="panel-head"><div><h3>Preparar entrega / reiniciar sistema</h3><p>Descarga un respaldo completo y limpia los datos operativos, conservando tu cuenta de Administrador general.</p></div><button class="btn danger" id="openSystemReset">Reiniciar datos</button></div><small class="field-hint">El reinicio elimina personal, asistencias, gastos, proyectos, checadores, usuarios secundarios, notificaciones e historial. Esta opción no está disponible para el rol JEFE.</small></div>':'';
  root.innerHTML=`${pageHead(`Hola, ${esc(state.user.name.split(' ')[0])}`,`Resumen de PERSONAL CÓBANO · ${new Date().toLocaleDateString('es-MX',{dateStyle:'full'})}`)}
  <div class="grid stats-grid">${peopleCard}${statCard('Asistencias de hoy',d.attendanceToday,'Asistencia y retardo registrados','✓')}${statCard('Tu perfil',ROLE_LABEL[role],'Nivel de acceso actual','◉')}</div>
  ${expenseSummary}
  ${negativePanel}
  <div class="grid two-col"><div class="panel"><div class="panel-head"><div><h3>Accesos rápidos</h3><p>Continúa con las tareas principales</p></div></div><div class="grid three-col"><button class="btn secondary" data-go="personnel">＋ Registrar personal</button>${role==='jefe'?'<button class="btn secondary" data-go="attendance">▤ Ver asistencia</button>':'<button class="btn secondary" data-go="checker">◎ Checar asistencia</button>'}${role==='checador'?(canSeeCheckerFunds?'<button class="btn secondary" data-go="expenses">＄ Mis fondos</button>':''):'<button class="btn secondary" data-go="expenses">＄ Registrar movimiento</button>'}</div></div>
  <div class="panel"><div class="panel-head"><div><h3>Sincronización</h3><p>Información almacenada en la base de datos central</p></div><span class="status asistencia">● Activa</span></div><div class="inline-stats"><div><b>30 s</b>Actualización automática de vistas</div><div><b>Servidor</b>Datos centralizados</div></div></div></div>
  ${announcementPanel}
  ${notificationPanel}
  ${responsibleNoticePanel}
  ${checkerFundsNotificationPanel}
  ${resetPanel}
  <div class="notice warning" style="margin-top:2px"><b>Importante:</b> el reconocimiento facial compara el rostro capturado con la plantilla registrada. Esta versión no incorpora prueba de vida certificada; no debe ser el único control antifraude en un proceso laboral definitivo.</div>`;
  $$('[data-go]',root).forEach(b=>b.addEventListener('click',()=>navigate(b.dataset.go)));
  $('#openActivePersonnel')?.addEventListener('click',openActivePersonnelModal);
  $('#pushNotificationsBtn')?.addEventListener('click',async(e)=>{const button=e.currentTarget;button.disabled=true;try{await togglePushNotifications();}catch(error){toast(error.message,'error');}finally{button.disabled=false;await refreshPushButton();}});
  if($('#pushNotificationsBtn'))refreshPushButton();
  $('#announcementForm')?.addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector('button[type=submit]'),data=Object.fromEntries(new FormData(form).entries());button.disabled=true;button.textContent='Enviando…';try{const result=await api('/api/announcements',{method:'POST',body:JSON.stringify(data)});toast(`Aviso enviado a ${result.recipients} responsable(s).`);form.reset();}catch(error){toast(error.message,'error');}finally{button.disabled=false;button.textContent='Enviar aviso a responsables';}});
  $('#openSystemReset')?.addEventListener('click',openAdminResetModal);
  $('#readAllNotifications')?.addEventListener('click',async()=>{try{await api('/api/notifications/read-all',{method:'POST'});await renderDashboard(root,true);}catch(e){toast(e.message,'error');}});
  $$('[data-read-notification]',root).forEach(b=>b.addEventListener('click',async()=>{try{await api(`/api/notifications/${b.dataset.readNotification}/read`,{method:'PATCH'});await renderDashboard(root,true);}catch(e){toast(e.message,'error');}}));
  $$('[data-resolve-notification]',root).forEach(b=>b.addEventListener('click',async()=>{if(!confirm('¿Marcar este aviso como atendido?'))return;try{await api(`/api/notifications/${b.dataset.resolveNotification}/resolve`,{method:'PATCH'});toast('Aviso marcado como atendido.');await renderDashboard(root,true);}catch(e){toast(e.message,'error');}}));
}
async function openAdminResetModal(){
  if(state.user?.role!=='admin')return toast('Solo el Administrador general puede reiniciar el sistema.','error');
  const modal=$('#modalRoot');
  modal.innerHTML='<div class="modal-backdrop" id="systemResetBackdrop"><div class="modal modal-wide" role="dialog" aria-modal="true"><div class="modal-head"><div><h3>Reinicio total de PERSONAL CÓBANO</h3><p class="muted">Acción exclusiva del Administrador general</p></div><button type="button" class="modal-close" id="closeSystemReset">×</button></div><div class="notice warning"><b>Esta acción es destructiva.</b> Se eliminarán trabajadores, asistencias, gastos, proyectos, cuentas secundarias, checadores, notificaciones e historial. Tu cuenta actual de Administrador general se conservará.</div><div class="panel" style="margin-top:14px"><div class="panel-head"><div><h3>1. Descargar respaldo completo</h3><p>Incluye tablas de datos y archivos privados: fotografías, IMSS, constancias fiscales, INE y comprobantes.</p></div></div><button type="button" class="btn primary" id="downloadSystemBackup">↓ Descargar respaldo antes de reiniciar</button><div id="backupStatus" class="field-hint" style="margin-top:8px">El reinicio permanecerá bloqueado hasta que descargues el respaldo.</div></div><form id="systemResetForm" class="form-grid" style="margin-top:14px"><label class="span-2">2. Escribe exactamente esta frase para confirmar:<b>REINICIAR PERSONAL CÓBANO</b><input id="systemResetPhrase" autocomplete="off" placeholder="Escribe la frase de confirmación" disabled required/></label><div class="span-2 form-actions"><button type="button" class="btn secondary" id="cancelSystemReset">Cancelar</button><button type="submit" class="btn danger" id="confirmSystemReset" disabled>Reiniciar definitivamente</button></div></form></div></div>';
  let backupDownloaded=false,backupToken='';
  const phrase='REINICIAR PERSONAL CÓBANO';
  const close=()=>{modal.innerHTML='';};
  $('#closeSystemReset').addEventListener('click',close);
  $('#cancelSystemReset').addEventListener('click',close);
  $('#systemResetBackdrop').addEventListener('click',e=>{if(e.target.id==='systemResetBackdrop')close();});
  const phraseInput=$('#systemResetPhrase'),confirmButton=$('#confirmSystemReset');
  const refreshConfirm=()=>{confirmButton.disabled=!(backupDownloaded&&phraseInput.value===phrase);};
  phraseInput.addEventListener('input',refreshConfirm);
  $('#downloadSystemBackup').addEventListener('click',async e=>{
    const button=e.currentTarget,old=button.textContent;
    button.disabled=true;button.textContent='Generando respaldo…';
    try{
      const response=await fetch('/api/admin/reset/backup',{credentials:'same-origin'});
      if(!response.ok){let message='No fue posible generar el respaldo.';try{const data=await response.json();message=data.error||message;}catch{}throw new Error(message);}
      backupToken=String(response.headers.get('X-Cobano-Backup-Token')||'');
      if(!/^[a-f0-9]{64}$/.test(backupToken))throw new Error('El servidor no confirmó el respaldo de esta sesión. No se habilitó el reinicio.');
      const blob=await response.blob();
      if(!blob.size)throw new Error('El respaldo está vacío. El reinicio fue cancelado.');
      const url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download='PERSONAL_COBANO_RESPALDO_'+mexicoDate()+'.json';
      document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
      backupDownloaded=true;phraseInput.disabled=false;
      $('#backupStatus').textContent='Respaldo descargado. Guárdalo en un lugar seguro antes de continuar.';
      $('#backupStatus').className='status asistencia';
      toast('Respaldo descargado. Ya puedes confirmar el reinicio.');
      refreshConfirm();
    }catch(error){toast(error.message,'error');}
    finally{button.disabled=false;button.textContent=old;}
  });
  $('#systemResetForm').addEventListener('submit',async e=>{
    e.preventDefault();
    if(!backupDownloaded)return toast('Primero descarga el respaldo completo.','error');
    if(phraseInput.value!==phrase)return toast('La frase de confirmación no coincide.','error');
    if(!confirm('Última confirmación: ¿quieres eliminar los datos operativos y las cuentas secundarias? Tu cuenta de Administrador general se conservará.'))return;
    confirmButton.disabled=true;confirmButton.textContent='Reiniciando…';
    try{
      const result=await api('/api/admin/reset',{method:'POST',body:JSON.stringify({confirmation:phrase,backup_token:backupToken})});
      close();
      state.personnel=[];state.attendance=[];state.expenses=[];state.users=[];state.charts.forEach(chart=>chart.destroy());state.charts=[];
      toast('Reinicio completado. Se conservó tu cuenta de Administrador general.');
      await api('/api/auth/me').then(x=>{state.user=x.user;});
      navigate('dashboard',{history:false,force:true});
      if(result.storage_cleanup_errors)toast('Los datos se reiniciaron, pero algunos archivos privados requieren revisión de almacenamiento. Conserva el respaldo.','error');
    }catch(error){toast(error.message,'error');confirmButton.disabled=false;confirmButton.textContent='Reiniciar definitivamente';}
  });
}
async function openActivePersonnelModal(){
  const modal=$('#modalRoot');
  modal.innerHTML=`<div class="modal-backdrop"><div class="modal modal-wide"><div class="modal-head"><div><h3>Personal activo trabajando</h3><p class="muted">Consulta general y filtra la plantilla por proyecto.</p></div><button class="modal-close" id="closeActivePersonnel">×</button></div><div class="toolbar"><label class="field-label">Proyecto<select id="activeProjectFilter" class="filter-select"><option value="">Todos los proyectos</option></select></label><span class="chip" id="activePeopleCount">Cargando…</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Trabajador</th><th>Puesto</th><th>Proyecto</th><th>Responsable</th></tr></thead><tbody id="activePeopleRows"></tbody></table></div></div></div>`;
  const close=()=>{modal.innerHTML='';};$('#closeActivePersonnel').addEventListener('click',close);$('.modal-backdrop',modal).addEventListener('click',e=>{if(e.target.classList.contains('modal-backdrop'))close();});
  const select=$('#activeProjectFilter');
  const load=async()=>{try{const data=await api(`/api/dashboard/active-personnel${select.value?`?project=${encodeURIComponent(select.value)}`:''}`);if(!select.dataset.loaded){select.innerHTML='<option value="">Todos los proyectos</option>'+data.projects.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('');select.dataset.loaded='true';}$('#activePeopleCount').textContent=`${data.people.length} trabajadores`;$('#activePeopleRows').innerHTML=data.people.length?data.people.map(p=>`<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.position||'—')}</td><td>${esc(p.project||'Sin proyecto')}</td><td>${esc(p.responsible_name||'—')}</td></tr>`).join(''):emptyRow(4,'No hay personal activo en este filtro.');}catch(e){toast(e.message,'error');}};
  select.addEventListener('change',load);await load();
}
async function getPersonnel(){state.personnel=await api('/api/personnel');return state.personnel;}
async function getResponsibleUsers(){if(state.user.role==='admin')state.users=await api('/api/users');return state.users.filter(u=>u.role==='responsable'&&u.active);}
async function renderPersonnel(root){
  const people=await api(`/api/personnel?date=${encodeURIComponent(mexicoDate())}`);
  let initialProjects=[];
  if(state.user.role==='responsable')initialProjects=(await api('/api/projects')).projects.map(x=>x.project);
  let responsibleOptions='';
  if(['admin','jefe'].includes(state.user.role)){
    const users=state.user.role==='admin'?(state.users.length?state.users:await api('/api/users')):(await api('/api/finance/filters')).responsibles;
    if(state.user.role==='admin')state.users=users;
    responsibleOptions=users.filter(u=>u.role==='responsable'&&u.active&&!u.deleted_at).map(u=>`<option value="${u.id}">${esc(u.name)}</option>`).join('');
  }
  const addButton=`<button type="button" class="btn primary" id="togglePersonForm">＋ Agregar registro personal</button>`;
  root.innerHTML=`${pageHead('Personal','Consulta el directorio y agrega trabajadores cuando lo necesites.',addButton)}
  <div class="panel hidden" id="personFormPanel"><div class="panel-head"><div><h3>Nuevo registro de personal</h3><p>Completa los datos básicos y registra el rostro posteriormente.</p></div><button type="button" class="btn secondary small" id="closePersonForm">Cerrar</button></div>
  <form id="personForm" class="form-grid">
    <label>Nombre completo<input name="name" required placeholder="Nombre y apellidos" /></label>
    ${['admin','jefe'].includes(state.user.role)?`<label class="span-2">Responsable<select name="responsible_user_id" id="personOwner" required><option value="">Selecciona responsable primero</option>${responsibleOptions}</select></label>`:''}
    <label>Proyecto<select id="personProject" name="project" required><option value="">${['admin','jefe'].includes(state.user.role)?'Selecciona responsable primero':'Selecciona proyecto asignado'}</option>${[...new Set(initialProjects)].sort().map(x=>`<option value="${esc(x)}" ${initialProjects.length===1?'selected':''}>${esc(x)}</option>`).join('')}</select><small class="field-hint">Los proyectos se asignan desde Usuarios y permisos.</small></label>
    <label>Puesto o actividad<input name="position" placeholder="Ej. Ayudante, operador" /></label>
    <label>Teléfono<input name="phone" placeholder="Teléfono (opcional)" /></label>
    <label>CURP<input name="curp" maxlength="18" placeholder="CURP (opcional)" /></label>
    <label>Fecha de ingreso<input name="hired_on" type="date" /></label>
    <label class="span-2">Fotografía de perfil (opcional)<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" /></label>
    <div class="span-2 form-actions"><button class="btn primary" type="submit">Guardar trabajador</button></div>
  </form></div>
  <div class="panel"><div class="panel-head"><div><h3>Directorio personal</h3><p>Consulta la fotografía, proyecto, responsable y situación de cada trabajador.</p></div><span class="chip">${people.filter(p=>p.active).length} activos</span></div>
    <div class="toolbar"><input id="personSearch" class="search-input" placeholder="Buscar trabajador o proyecto…"/><select id="personFilter" class="filter-select"><option value="active">Personal activo</option><option value="all">Todos</option><option value="inactive">Inactivos y bajas</option></select><div class="layout-switch" role="group"><button type="button" class="btn small ${state.personnelLayout==='list'?'primary':'secondary'}" data-person-layout="list">☷ Listado</button><button type="button" class="btn small ${state.personnelLayout==='cards'?'primary':'secondary'}" data-person-layout="cards">▦ Iconos</button></div></div>
    <div id="personListView" class="table-wrap"><table class="data-table"><thead><tr><th>Trabajador</th><th>Proyecto</th><th>Responsable</th><th>Estatus</th><th>Rostro</th><th>Acciones</th></tr></thead><tbody id="personRows"></tbody></table></div>
    <div id="personCardsView" class="person-card-grid hidden"></div>
  </div>`;
  const formPanel=$('#personFormPanel');
  const showForm=show=>{formPanel.classList.toggle('hidden',!show);$('#togglePersonForm').textContent=show?'× Cerrar registro':'＋ Agregar registro personal';if(show)formPanel.scrollIntoView({behavior:'smooth',block:'start'});};
  $('#togglePersonForm').addEventListener('click',()=>showForm(formPanel.classList.contains('hidden')));
  $('#closePersonForm').addEventListener('click',()=>showForm(false));
  const personProject=$('#personProject');
  const refreshPersonProjects=async ownerId=>{
    try{
      const canChooseOwner=['admin','jefe'].includes(state.user.role);
      const url=canChooseOwner?`/api/projects?responsible_id=${encodeURIComponent(ownerId||'')}`:'/api/projects';
      if(canChooseOwner&&!ownerId){personProject.innerHTML='<option value="">Selecciona responsable primero</option>';return;}
      const data=await api(url),names=[...new Set((data.projects||[]).map(x=>x.project).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
      personProject.innerHTML='<option value="">'+(names.length?'Selecciona proyecto':'Sin proyectos asignados')+'</option>'+names.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('');
      if(names.length===1)personProject.value=names[0];
      if(!names.length)toast('Este responsable no tiene proyectos asignados. Agrégalos desde Usuarios y permisos.','error');
    }catch(err){toast(err.message,'error');}
  };
  $('#personOwner')?.addEventListener('change',e=>refreshPersonProjects(e.target.value));
  $('#personForm').addEventListener('submit',async e=>{
    e.preventDefault();const form=e.currentTarget,submitButton=form.querySelector('button[type=submit]');
    if(submitButton.disabled)return;
    const fd=new FormData(form),obj={};for(const [k,v] of fd.entries()){if(!(v instanceof File))obj[k]=v;}
    obj.project=String(obj.project||'').trim();if(!obj.project)return toast('Selecciona uno de los proyectos asignados al responsable.','error');
    submitButton.disabled=true;submitButton.textContent='Guardando…';
    try{
      const created=await api('/api/personnel',{method:'POST',body:JSON.stringify(obj)});
      const photo=fd.get('photo');
      if(photo instanceof File&&photo.size){const uploadData=new FormData();uploadData.append('file',photo);await api(`/api/personnel/${created.id}/photo`,{method:'POST',body:uploadData});}
      toast('Trabajador registrado correctamente.');await renderPersonnel(root);
    }catch(err){submitButton.disabled=false;submitButton.textContent='Guardar trabajador';toast(`${err.message} Tus datos siguen en el formulario.`,'error');}
  });
  const statusFor=p=>p.terminated_on?'BAJA':(p.current_status||(!p.active?'INACTIVO':'ACTIVO'));
  const pillFor=p=>{const code=statusFor(p);const labels={ACTIVO:'Activo',VACACIONES:'Vacaciones',DESCANSO:'Descanso',INCAPACIDAD:'Incapacidad',BAJA:'Baja del proyecto',INACTIVO:'Inactivo'};const cls={ACTIVO:'asistencia',VACACIONES:'vacaciones',DESCANSO:'descanso',INCAPACIDAD:'incapacidad',BAJA:'baja',INACTIVO:'falta'};return `<span class="status ${cls[code]||'pendiente'}">${labels[code]||code}</span>`;};
  const actionHtml=p=>`${p.active?`<button class="btn small secondary" data-transfer-person="${p.id}">Cambio de proyecto</button><button class="btn small secondary" data-person-period="${p.id}">Programar descanso / vacaciones</button><button class="btn small danger" data-terminate-person="${p.id}">Dar de baja</button>`:`<button class="btn small secondary" data-edit-termination="${p.id}">Corregir baja</button><button class="btn small teal" data-reactivate-person="${p.id}">Reactivar</button>`}<button class="btn small secondary" data-face="${p.id}" ${!p.active?'disabled':''}>Registrar rostro</button><button class="btn small danger" data-delete-person="${p.id}">Eliminar</button><button class="btn small secondary" data-documents-person="${p.id}">Documentos</button>${p.has_face?`<button class="icon-action" data-delete-face="${p.id}" title="Eliminar plantilla facial">⌫</button>`:''}`;
  const bindActions=()=>{
    $$('[data-documents-person]').forEach(b=>b.addEventListener('click',()=>openPersonnelDocumentsModal(people.find(x=>x.id===Number(b.dataset.documentsPerson)))));
    $$('[data-person-period]').forEach(b=>b.addEventListener('click',()=>openPersonnelPeriodModal(people.find(x=>x.id===Number(b.dataset.personPeriod)),root)));
    $$('[data-face]').forEach(b=>b.addEventListener('click',()=>openCamera('enroll',Number(b.dataset.face))));
    $$('[data-delete-face]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('¿Eliminar la plantilla facial de este trabajador?'))return;try{await api(`/api/personnel/${b.dataset.deleteFace}/face`,{method:'DELETE'});toast('Plantilla facial eliminada.');renderPersonnel(root);}catch(e){toast(e.message,'error');}}));
    $$('[data-transfer-person]').forEach(b=>b.addEventListener('click',()=>openTransferModal(people.find(x=>x.id===Number(b.dataset.transferPerson)),root)));
    $$('[data-delete-person]').forEach(b=>b.addEventListener('click',async()=>{const person=people.find(x=>x.id===Number(b.dataset.deletePerson));if(!person)return;if(!confirm(`¿Enviar a ${person.name} a Eliminados? Podrás restaurarlo durante 7 días.`))return;const reason=prompt('Motivo (opcional):','');if(reason===null)return;try{await api(`/api/personnel/${person.id}`,{method:'DELETE',body:JSON.stringify({reason})});toast(`${person.name} se envió a Eliminados durante 7 días.`);await renderPersonnel(root);}catch(e){toast(e.message,'error');}}));
    $$('[data-terminate-person]').forEach(b=>b.addEventListener('click',async()=>{const p=people.find(x=>x.id===Number(b.dataset.terminatePerson));const date=prompt(`Fecha de baja del proyecto para ${p.name} (AAAA-MM-DD):`,mexicoDate());if(!date)return;const reason=prompt('Motivo de la baja (opcional):','');if(reason===null)return;try{await api(`/api/personnel/${p.id}/terminate`,{method:'POST',body:JSON.stringify({terminated_on:date,reason})});toast(`${p.name} quedó dado de baja desde ${date}.`);await renderPersonnel(root);}catch(e){toast(e.message,'error');}}));
    $$('[data-edit-termination]').forEach(b=>b.addEventListener('click',async()=>{const p=people.find(x=>x.id===Number(b.dataset.editTermination));const date=prompt(`Corregir fecha de baja de ${p.name} (AAAA-MM-DD):`,p.terminated_on||mexicoDate());if(!date)return;const reason=prompt('Corregir motivo de la baja (opcional):',p.termination_note||'');if(reason===null)return;try{await api(`/api/personnel/${p.id}/terminate`,{method:'POST',body:JSON.stringify({terminated_on:date,reason})});toast('Baja corregida; el administrador recibió una notificación.');await renderPersonnel(root);}catch(e){toast(e.message,'error');}}));
    $$('[data-reactivate-person]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('¿Reactivar a este trabajador en el proyecto?'))return;try{await api(`/api/personnel/${b.dataset.reactivatePerson}/reactivate`,{method:'POST',body:JSON.stringify({})});toast('Trabajador reactivado. El administrador recibió una notificación.');await renderPersonnel(root);}catch(e){toast(e.message,'error');}}));
  };
  const draw=()=>{
    const q=$('#personSearch').value.toLowerCase(),f=$('#personFilter').value;
    const rows=people.filter(p=>(f==='all'||(f==='active'?p.active:!p.active))&&`${p.name} ${p.project||''} ${p.responsible_name||''}`.toLowerCase().includes(q));
    $('#personRows').innerHTML=rows.length?rows.map(p=>`<tr><td><div class="person-cell">${p.photo_url?`<img class="person-pic" src="${p.photo_url}" alt="Fotografía de ${esc(p.name)}"/>`:`<div class="person-pic">${esc(p.name.charAt(0).toUpperCase())}</div>`}<div><b>${esc(p.name)}</b><small>${esc(p.position||'Sin puesto')}</small></div></div></td><td>${esc(p.project||'—')}</td><td>${esc(p.responsible_name||'—')}</td><td>${pillFor(p)}</td><td>${p.has_face?'<span class="status asistencia">✓ Registrado</span>':'<span class="status retardo">Pendiente</span>'}</td><td><div class="action-row">${actionHtml(p)}</div></td></tr>`).join(''):emptyRow(6);
    $('#personCardsView').innerHTML=rows.length?rows.map(p=>`<article class="person-card"><div class="person-card-photo">${p.photo_url?`<img src="${p.photo_url}" alt="${esc(p.name)}"/>`:`<span>${esc(p.name.charAt(0).toUpperCase())}</span>`}</div><div class="person-card-body"><div class="person-card-title"><b>${esc(p.name)}</b>${pillFor(p)}</div><p>${esc(p.position||'Sin puesto')}</p><dl><div><dt>Proyecto</dt><dd>${esc(p.project||'—')}</dd></div><div><dt>Responsable</dt><dd>${esc(p.responsible_name||'—')}</dd></div></dl><div class="person-card-actions">${actionHtml(p)}</div></div></article>`).join(''):'<div class="empty-state">No hay trabajadores en este filtro.</div>';
    const cards=state.personnelLayout==='cards';$('#personListView').classList.toggle('hidden',cards);$('#personCardsView').classList.toggle('hidden',!cards);
    $$('[data-person-layout]').forEach(b=>b.classList.toggle('primary',b.dataset.personLayout===state.personnelLayout));
    bindActions();
  };
  $('#personSearch').addEventListener('input',draw);$('#personFilter').addEventListener('change',draw);
  $$('[data-person-layout]').forEach(b=>b.addEventListener('click',()=>{state.personnelLayout=b.dataset.personLayout;draw();}));
  draw();
}
async function openPersonnelDocumentsModal(person){
  if(!person)return;
  const modal=$('#modalRoot');
  const docs=[
    {type:'imss',label:'IMSS',hint:'Documento o constancia del IMSS'},
    {type:'constancia_fiscal',label:'Constancia fiscal',hint:'Constancia de situación fiscal'},
    {type:'ine_frente',label:'INE — frente',hint:'Parte frontal de la identificación'},
    {type:'ine_reverso',label:'INE — reverso',hint:'Parte posterior de la identificación'}
  ];
  const draw=async()=>{
    const status=await api(`/api/personnel/${person.id}/documents`);
    modal.innerHTML=`<div class="modal-backdrop" id="personDocsBackdrop"><div class="modal modal-wide"><div class="modal-head"><div><h3>Documentos del trabajador</h3><p class="muted">${esc(person.name)} · ${esc(person.project||'Sin proyecto')}</p></div><button type="button" class="modal-close" id="closePersonDocs">×</button></div>
      <div class="notice">Los documentos se guardan en almacenamiento privado. Solo los perfiles autorizados pueden consultarlos; no se muestran en el directorio de Personal.</div>
      <div class="document-list">${docs.map(d=>`<div class="document-row"><div class="document-info"><b>${d.label}</b><small>${d.hint}</small></div><div class="document-actions">${status[d.type]?`<a class="btn small secondary" href="/api/personnel/${person.id}/documents/${d.type}" target="_blank" rel="noopener">Ver archivo ↗</a>`:'<span class="status retardo">Pendiente</span>'}<input type="file" id="personDocFile_${d.type}" accept="application/pdf,image/jpeg,image/png,image/webp" class="document-file"/><button type="button" class="btn small primary" data-upload-person-doc="${d.type}">${status[d.type]?'Reemplazar':'Subir'}</button></div></div>`).join('')}</div>
      <div class="form-actions"><button type="button" class="btn secondary" id="closePersonDocsBottom">Cerrar</button></div>
    </div></div>`;
    const close=()=>{modal.innerHTML='';};
    $('#closePersonDocs').addEventListener('click',close);
    $('#closePersonDocsBottom').addEventListener('click',close);
    $('#personDocsBackdrop').addEventListener('click',e=>{if(e.target.id==='personDocsBackdrop')close();});
    $$('[data-upload-person-doc]',modal).forEach(button=>button.addEventListener('click',async()=>{
      const type=button.dataset.uploadPersonDoc,input=$('#personDocFile_'+type,modal),file=input?.files?.[0];
      if(!file)return toast('Selecciona primero el documento que deseas subir.','error');
      const form=new FormData();form.append('file',file);
      button.disabled=true;button.textContent='Subiendo…';
      try{
        await api(`/api/personnel/${person.id}/documents/${type}`,{method:'POST',body:form});
        toast('Documento guardado de forma privada.');
        await draw();
      }catch(error){toast(error.message,'error');button.disabled=false;button.textContent=status[type]?'Reemplazar':'Subir';}
    }));
  };
  try{await draw();}catch(error){toast(error.message,'error');modal.innerHTML='';}
}
async function openPersonnelPeriodModal(person,root){
  if(!person)return;
  const modal=$('#modalRoot');
  const today=mexicoDate();
  try{
    const periods=await api(`/api/personnel/status-periods?personnel_id=${person.id}`);
    modal.innerHTML=`<div class="modal-backdrop" id="personPeriodBackdrop"><div class="modal modal-wide"><div class="modal-head"><div><h3>Programar descanso o ausencia</h3><p class="muted">${esc(person.name)} · ${esc(person.project||'Sin proyecto')}</p></div><button class="modal-close" id="closePersonPeriod">×</button></div>
      <div class="notice">El sistema marcará automáticamente cada día del rango como descanso, vacaciones o incapacidad en Asistencia y en los reportes.</div>
      <form id="personPeriodForm" class="form-grid"><label>Tipo<select name="status"><option value="DESCANSO">Descanso</option><option value="VACACIONES">Vacaciones</option><option value="INCAPACIDAD">Incapacidad</option></select></label><label>Fecha inicial<input name="start_date" type="date" value="${today}" required/></label><label>Fecha final<input name="end_date" type="date" value="${today}" required/></label><label class="span-2">Observaciones<input name="note" placeholder="Motivo u observación (opcional)"/></label><div class="span-2 form-actions"><button type="submit" class="btn primary">Guardar periodo</button></div></form>
      <div class="panel-head" style="margin-top:18px"><div><h3>Periodos programados</h3><p>Los rangos incluyen fecha inicial y fecha final.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Tipo</th><th>Desde</th><th>Hasta</th><th>Observaciones</th><th></th></tr></thead><tbody id="personPeriodRows">${periods.length?periods.map(x=>`<tr><td>${statusPill(x.status)}</td><td>${esc(x.start_date)}</td><td>${esc(x.end_date)}</td><td>${esc(x.note||'—')}</td><td><button class="btn small danger" data-cancel-person-period="${x.id}">Cancelar</button></td></tr>`).join(''):'<tr><td colspan="5"><div class="empty-state">No hay descansos o ausencias programadas.</div></td></tr>'}</tbody></table></div></div></div>`;
    const close=()=>modal.innerHTML='';$('#closePersonPeriod').addEventListener('click',close);$('#personPeriodBackdrop').addEventListener('click',e=>{if(e.target.id==='personPeriodBackdrop')close();});
    $('#personPeriodForm').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget,data=Object.fromEntries(new FormData(form).entries()),btn=form.querySelector('button[type=submit]');if(data.end_date<data.start_date)return toast('La fecha final no puede ser anterior a la inicial.','error');btn.disabled=true;btn.textContent='Guardando…';try{await api(`/api/personnel/${person.id}/periods`,{method:'POST',body:JSON.stringify(data)});toast('Periodo programado. Los días se reflejarán automáticamente en Asistencia.');close();await renderPersonnel(root);}catch(err){toast(err.message,'error');btn.disabled=false;btn.textContent='Guardar periodo';}});
    $$('[data-cancel-person-period]',modal).forEach(b=>b.addEventListener('click',async()=>{if(!confirm('¿Cancelar este periodo programado?'))return;try{await api(`/api/personnel/status-periods/${b.dataset.cancelPersonPeriod}`,{method:'DELETE'});toast('Periodo cancelado.');close();await renderPersonnel(root);}catch(err){toast(err.message,'error');}}));
  }catch(err){toast(err.message,'error');}
}

async function openTransferModal(person,root){
  try{
    const options=await api('/api/personnel/transfer-options');
    const owners=options.responsibles.filter(x=>x.id!==Number(person.responsible_user_id));
    $('#modalRoot').innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-head"><div><h3>Cambio de proyecto y responsable</h3><p class="muted">${esc(person.name)} dejará de aparecer en tu listado y se integrará al equipo seleccionado.</p></div><button class="modal-close" id="closeTransfer">×</button></div><form id="transferForm" class="form-grid"><label class="span-2">Nuevo responsable<select name="to_responsible_id" id="transferOwner" required><option value="">Selecciona responsable</option>${options.responsibles.map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label><label class="span-2">Proyecto del responsable destino<select name="to_project" id="existingTransferProject" class="filter-select" required><option value="">Selecciona primero al responsable</option></select></label><label>Fecha efectiva<input type="date" name="effective_date" value="${mexicoDate()}" required/></label><div class="span-2 notice">Solo aparecen proyectos asignados a la cuenta del responsable destino. Si necesita otro proyecto, el administrador debe agregarlo desde Usuarios y permisos.</div><div class="span-2 form-actions"><button class="btn secondary" type="button" id="cancelTransfer">Cancelar</button><button class="btn primary" type="submit">Confirmar cambio</button></div></form></div></div>`;
    const close=()=>$('#modalRoot').innerHTML='';$('#closeTransfer').addEventListener('click',close);$('#cancelTransfer').addEventListener('click',close);
    $('#transferOwner').addEventListener('change',e=>{const target=e.target.value,select=$('#existingTransferProject');if(!target){select.innerHTML='<option value="">Selecciona primero al responsable</option>';return;}const names=options.projects_by_responsible?.[String(target)]||[];select.innerHTML='<option value="">'+(names.length?'Selecciona proyecto':'El responsable no tiene proyectos asignados')+'</option>'+names.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('');if(names.length===1)select.value=names[0];});
    $('#transferForm').addEventListener('submit',async e=>{e.preventDefault();const fd=new FormData(e.currentTarget);const project=String(fd.get('to_project')||'').trim();if(!project)return toast('Selecciona un proyecto del responsable destino.','error');const button=e.currentTarget.querySelector('button[type=submit]');button.disabled=true;button.textContent='Transfiriendo…';try{await api(`/api/personnel/${person.id}/transfer`,{method:'POST',body:JSON.stringify({to_responsible_id:fd.get('to_responsible_id'),to_project:project,effective_date:fd.get('effective_date')})});close();toast('Cambio realizado. El nuevo responsable ya puede ver al trabajador.');await renderPersonnel(root);}catch(err){button.disabled=false;button.textContent='Confirmar cambio';toast(err.message,'error');}});
  }catch(e){toast(e.message,'error');}
}

async function loadCheckerRoster(project,root=$('#content')){
  if(!project){$('#checkerPendingRows',root).innerHTML=emptyRow(3,'Selecciona un proyecto.');$('#checkerDoneRows',root).innerHTML=emptyRow(3);return;}
  try{
    const data=await api(`/api/checker/roster?project=${encodeURIComponent(project)}`);
    const pending=data.people.filter(p=>!p.checked_in&&['PENDIENTE','ACTIVO'].includes(p.status_code));
    const done=data.people.filter(p=>p.checked_in);
    const unavailable=data.people.filter(p=>!p.checked_in&&!['PENDIENTE','ACTIVO'].includes(p.status_code));
    const row=p=>`<tr class="${p.checked_in?'checker-done-row':''}"><td><button type="button" class="checker-name-button" data-manual-checkin="${p.id}" ${p.checked_in||!p.can_checkin?'disabled':''}>${esc(p.name)}</button>${p.position?`<small class="muted-cell">${esc(p.position)}</small>`:''}</td><td>${esc(p.project||'—')}</td><td>${p.checked_in?`<span class="status asistencia">✓ Ya pasó lista · ${esc(p.entry_time||'')}</span>`:p.can_checkin?'<span class="status pendiente">Pendiente</span>':statusPill(p.status_code)}</td></tr>`;
    $('#checkerRosterCount',root).textContent=`${done.length} de ${data.people.length} registrados`;
    $('#checkerPendingRows',root).innerHTML=pending.length?pending.map(row).join('')+(unavailable.length?unavailable.map(row).join(''):''):emptyRow(3,'No hay pendientes de asistencia.');
    $('#checkerDoneRows',root).innerHTML=done.length?done.map(row).join(''):emptyRow(3,'Todavía no se ha registrado asistencia.');
    $$('[data-manual-checkin]',root).forEach(btn=>btn.addEventListener('click',async()=>{
      const p=data.people.find(x=>x.id===Number(btn.dataset.manualCheckin));
      if(!p||btn.disabled)return;
      if(!confirm(`¿Registrar manualmente la entrada de ${p.name}?`))return;
      btn.disabled=true;btn.textContent='Registrando…';
      try{
        await api('/api/attendance',{method:'POST',body:JSON.stringify({personnel_id:p.id,attendance_date:mexicoDate(),status:'ASISTENCIA',note:'Registro manual desde listado del checador'})});
        toast(`Asistencia manual registrada: ${p.name}.`);await loadCheckerRoster(project,root);
      }catch(e){toast(e.message,'error');btn.disabled=false;btn.textContent=p.name;}
    }));
  }catch(e){toast(e.message,'error');}
}
async function renderChecker(root){
  const projectData=await api('/api/projects');
  const projectNames=[...new Set((projectData.projects||[]).map(x=>x.project).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
  const projectSelector=projectNames.length>1?`<label class="field-label">Proyecto para checar<select id="checkerProject" class="filter-select"><option value="">Selecciona proyecto</option>${projectNames.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('')}</select></label>`:projectNames.length===1?`<div class="notice">Proyecto asignado automáticamente: <b>${esc(projectNames[0])}</b><input type="hidden" id="checkerProject" value="${esc(projectNames[0])}"/></div>`:'<div class="notice warning">No hay proyectos autorizados para esta cuenta. Solicita al administrador que asigne al menos uno.</div>';
  root.innerHTML=`${pageHead('Checador facial','Registra asistencia por reconocimiento facial o seleccionando manualmente el nombre si la cámara no lo identifica.')}
  <div class="grid two-col"><div class="panel"><div class="panel-head"><div><h3>Registro con reconocimiento facial</h3><p>El sistema compara el rostro con las plantillas del proyecto seleccionado.</p></div><span class="status asistencia">Cámara</span></div>
  ${projectSelector}<div class="camera-stage"><div class="camera-placeholder"><div style="font-size:36px;margin-bottom:10px">◎</div><b>Cámara lista para iniciar</b>Presiona el botón para activar la cámara del dispositivo.</div></div><div class="form-actions"><button class="btn primary full" id="startCheckin" ${!projectNames.length?'disabled':''}>Activar cámara y checar entrada</button></div></div>
  <div class="panel"><div class="panel-head"><div><h3>Alcance de esta cuenta</h3><p>Solo aparecen los trabajadores de los proyectos autorizados.</p></div></div><div class="stack"><div class="notice"><b>1. Identificación.</b> El rostro se compara con las plantillas del proyecto seleccionado.</div><div class="notice"><b>2. Registro.</b> La asistencia se guarda en el expediente y se refleja al responsable.</div><div class="notice"><b>3. Respaldo manual.</b> Si la cámara no reconoce a alguien, pulsa su nombre en la lista inferior para registrar la entrada manualmente.</div></div><div class="notice warning"><b>Limitación:</b> esta versión no incorpora prueba de vida robusta. No debe ser el único mecanismo contra suplantación.</div></div></div>
  <div class="grid two-col checker-roster-grid"><div class="panel"><div class="panel-head"><div><h3>Personal pendiente</h3><p>Presiona el nombre para registrar entrada manual si no lo reconoce la cámara.</p></div><span class="chip" id="checkerRosterCount">0 de 0</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Trabajador</th><th>Proyecto</th><th>Estado</th></tr></thead><tbody id="checkerPendingRows">${emptyRow(3,'Selecciona un proyecto.')}</tbody></table></div></div><div class="panel checker-done-panel"><div class="panel-head"><div><h3>Ya pasó lista</h3><p>Los trabajadores registrados aparecen aquí en verde.</p></div><span class="status asistencia">✓ Registrados</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Trabajador</th><th>Proyecto</th><th>Estado</th></tr></thead><tbody id="checkerDoneRows">${emptyRow(3)}</tbody></table></div></div></div>`;
  const projectInput=$('#checkerProject');
  const reload=()=>loadCheckerRoster(projectInput?.value||'',root);
  projectInput?.addEventListener('change',reload);
  $('#startCheckin').addEventListener('click',()=>{const project=projectInput?.value||'';if(!project)return toast('Selecciona el proyecto antes de activar la cámara.','error');openCamera('checkin',null,project);});
  if(projectNames.length===1)await loadCheckerRoster(projectNames[0],root);
}
async function renderAttendance(root){
  await getPersonnel();
  const isChief=state.user.role==='jefe';
  const attendanceFilters=isChief?await api('/api/finance/filters'):null;
  const responsibleOptions=isChief?(attendanceFilters.responsibles||[]).filter(x=>x.role==='responsable').map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join(''):'';
  const today=mexicoDate(),month=today.slice(0,7);
  const people=state.personnel.filter(p=>p.active||p.terminated_on);
  const projects=[...new Set(people.map(p=>String(p.project||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
  const editable=Object.entries(STATUS).filter(([k])=>ATTENDANCE_INPUT_STATUSES.includes(k));
  const canEditAttendance=['admin','personal_admin','responsable'].includes(state.user.role);
  const canDelete=canEditAttendance;
  root.innerHTML=`${pageHead('Asistencia','Vista del día y concentrado quincenal o mensual con simbología. Los descansos, vacaciones e incapacidades se programan desde Personal.')}
    ${isChief?`<div class="panel"><div class="toolbar"><label class="field-label">Responsable<select id="attendanceResponsibleFilter" class="filter-select"><option value="">Todos los responsables</option>${responsibleOptions}</select></label><span class="field-hint">El filtro se aplica a la asistencia diaria, concentrado y exportación.</span></div></div>`:''}
    <div class="panel"><div class="panel-head"><div><h3>Asistencia del día</h3><p>Solo se muestran los registros y pendientes de la fecha seleccionada.</p></div><label class="field-label">Fecha<input type="date" id="dailyDate" class="filter-select" value="${today}" max="${today}"/></label></div>
      <div class="toolbar"><label class="field-label">Proyecto<select id="dailyProject" class="filter-select"><option value="">Todos mis proyectos</option>${projects.map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select></label><div class="inline-stats" id="dailyStats"></div></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Trabajador</th><th>Proyecto</th><th>Responsable</th><th>Hora</th><th>Estatus</th><th>Acción</th></tr></thead><tbody id="dailyAttendanceRows"></tbody></table></div>
    </div>
    <div class="panel"><div class="panel-head"><div><h3>Concentrado de asistencia</h3><p>Una fila por trabajador y una columna por día. Asistencia y retardo cuentan como días trabajados.</p></div><div class="head-actions"><button class="btn secondary small" id="printAttendance">Imprimir</button>${canDelete?'<button class="btn danger small" id="deleteAttendancePeriod">Enviar periodo a Eliminados</button>':''}</div></div>
      <div class="toolbar attendance-period-toolbar"><label class="field-label">Mes<input type="month" id="attendanceMonth" value="${month}" class="filter-select"/></label><label class="field-label">Vista<select id="attendanceRange" class="filter-select"><option value="q1">Primera quincena (1–15)</option><option value="q2">Segunda quincena (16–fin)</option><option value="month">Mes completo</option></select></label><label class="field-label">Proyecto<select id="matrixProject" class="filter-select"><option value="">Todos los proyectos</option>${projects.map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select></label><input id="matrixSearch" class="search-input" placeholder="Buscar trabajador…"/></div>
      <div class="inline-stats" id="matrixSummary"></div><div class="attendance-matrix-scroll"><table class="attendance-matrix"><thead id="attendanceMatrixHead"></thead><tbody id="attendanceMatrixBody"></tbody></table></div>
      <div class="attendance-matrix-help">Pulsa un símbolo para corregir o registrar ese día. Los descansos, vacaciones e incapacidades se programan desde Personal. La baja se marca una sola vez, en su fecha efectiva.</div>
    </div>
    <div class="panel"><div class="panel-head"><div><h3>Simbología</h3><p>Los estados especiales se cargan automáticamente desde los periodos programados en Personal.</p></div></div><div class="legend-grid">${[['ASISTENCIA','✓'],['RETARDO','R'],['FALTA','✕'],['PENDIENTE','…'],['DESCANSO','D'],['VACACIONES','V'],['INCAPACIDAD','I'],['BAJA','B']].map(([k,sym])=>`<div class="legend-item"><div class="legend-symbol ${STATUS[k]?.cls||k.toLowerCase()}" style="background:${statusBg(k)};color:${statusFg(k)}">${sym}</div><div><b>${STATUS[k]?.label||'Baja del proyecto'}</b><small>${k}</small></div></div>`).join('')}</div></div>`;

  let dailyRows=[];
  let matrixRecords=[];
  let matrixPeriods=[];
  let matrixPeople=[];
  let matrixStart='',matrixEnd='',matrixDays=[];
  const plusDays=(iso,days)=>{const d=new Date(`${iso}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+days);return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;};
  const fmtDay=iso=>iso.slice(8,10);
  const monthBounds=()=>{const m=$('#attendanceMonth').value;if(!/^\d{4}-\d{2}$/.test(m))throw new Error('Selecciona un mes válido.');const [y,mo]=m.split('-').map(Number);const last=new Date(Date.UTC(y,mo,0,12)).getUTCDate();const q=$('#attendanceRange').value;const from=q==='q2'?`${m}-16`:`${m}-01`;const to=q==='q1'?`${m}-15`:`${m}-${String(last).padStart(2,'0')}`;return {from,to,last};};
  const statusForDay=(person,date,record)=>{
    const termination=person.terminated_on?String(person.terminated_on).slice(0,10):null;
    // La baja se representa una sola vez, en su fecha efectiva; los días posteriores quedan fuera del periodo laboral.
    if(termination&&date===termination)return 'BAJA';
    if(termination&&date>termination)return 'FUTURO';
    if(record)return record.status;
    const p=matrixPeriods.find(x=>Number(x.personnel_id)===Number(person.id)&&x.start_date<=date&&x.end_date>=date);
    if(p)return p.status;
    if(person.hired_on&&date<String(person.hired_on).slice(0,10))return 'FUTURO';
    if(date>today)return 'FUTURO';
    if(date===today)return 'PENDIENTE';
    return 'FALTA';
  };
  const symbolFor=code=>code==='FUTURO'?'—':(STATUS[code]?.symbol||'—');
  const openAttendanceEditor=(person,date,record=null)=>{
    const isEdit=!!record,modal=$('#modalRoot');
    modal.innerHTML=`<div class="modal-backdrop" id="attendanceCellBackdrop"><div class="modal"><div class="modal-head"><div><h3>${isEdit?'Corregir asistencia':'Registrar asistencia manual'}</h3><p class="muted">${esc(person.name)} · ${esc(date)} · ${esc(person.project||'Sin proyecto')}</p></div><button class="modal-close" id="closeAttendanceCell">×</button></div>
      ${isEdit?'<div class="notice warning">Esta corrección quedará registrada y se notificará al administrador.</div>':''}
      <form id="attendanceCellForm" class="form-grid"><label class="span-2">Trabajador<input value="${esc(person.name)}" readonly/><input type="hidden" name="personnel_id" value="${person.id}"/></label><label>Fecha<input type="date" name="attendance_date" value="${date}" max="${today}" required/></label><label>Estatus<select name="status">${editable.map(([k,v])=>`<option value="${k}" ${(record?.status||'ASISTENCIA')===k?'selected':''}>${v.symbol} — ${v.label}</option>`).join('')}</select></label><label>Hora de entrada<input type="time" name="entry_time" value="${esc(record?.entry_time||'')}"/></label>${isEdit?'<label class="span-2">Motivo obligatorio de la corrección<textarea name="correction_reason" required rows="2" placeholder="Indica qué dato estaba equivocado."></textarea></label>':'<label class="span-2">Observaciones<input name="note" placeholder="Observaciones opcionales"/></label>'}<div class="span-2 form-actions"><button type="button" id="cancelAttendanceCell" class="btn secondary">Cancelar</button><button type="submit" class="btn primary">${isEdit?'Guardar corrección':'Registrar asistencia'}</button></div></form></div></div>`;
    const close=()=>modal.innerHTML='';$('#closeAttendanceCell').addEventListener('click',close);$('#cancelAttendanceCell').addEventListener('click',close);$('#attendanceCellBackdrop').addEventListener('click',e=>{if(e.target.id==='attendanceCellBackdrop')close();});
    $('#attendanceCellForm').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget,obj=Object.fromEntries(new FormData(form).entries()),btn=form.querySelector('button[type=submit]');if(isEdit&&!String(obj.correction_reason||'').trim())return toast('Indica el motivo de la corrección.','error');btn.disabled=true;btn.textContent='Guardando…';try{if(isEdit)await api(`/api/attendance/${record.id}`,{method:'PATCH',body:JSON.stringify(obj)});else await api('/api/attendance',{method:'POST',body:JSON.stringify(obj)});close();toast(isEdit?'Asistencia corregida; el administrador recibió un aviso.':'Asistencia registrada.');await loadDaily();await loadMatrix();}catch(err){toast(err.message,'error');btn.disabled=false;btn.textContent=isEdit?'Guardar corrección':'Registrar asistencia';}});
  };
  async function loadDaily(){
    const date=$('#dailyDate').value||today,project=$('#dailyProject').value;
    const responsibleId=$('#attendanceResponsibleFilter')?.value||'';
    dailyRows=await api(`/api/attendance/overview?date=${encodeURIComponent(date)}${project?`&project=${encodeURIComponent(project)}`:''}${responsibleId?`&responsible_user_id=${encodeURIComponent(responsibleId)}`:''}`);
    const counts={ASISTENCIA:0,RETARDO:0,FALTA:0,PENDIENTE:0,DESCANSO:0,VACACIONES:0,INCAPACIDAD:0,BAJA:0,OTRO_PROYECTO:0};dailyRows.forEach(x=>counts[x.status_code]=(counts[x.status_code]||0)+1);
    $('#dailyStats').innerHTML=`<span><b>${counts.ASISTENCIA+counts.RETARDO}</b> Asistencias</span><span><b>${counts.FALTA}</b> Faltas</span><span><b>${counts.PENDIENTE}</b> Pendientes</span><span><b>${counts.DESCANSO+counts.VACACIONES+counts.INCAPACIDAD}</b> Ausencias programadas</span>`;
    $('#dailyAttendanceRows').innerHTML=dailyRows.length?dailyRows.map(x=>{const person=people.find(p=>Number(p.id)===Number(x.id));const action=x.attendance_id?(canEditAttendance?`<button class="btn small secondary" data-daily-edit="${x.attendance_id}">Corregir</button>${canDelete?`<button class="btn small danger" data-daily-delete="${x.attendance_id}">Eliminar</button>`:''}`:'Consulta'):((canEditAttendance&&['PENDIENTE','FALTA'].includes(x.status_code)&&person)?`<button class="btn small primary" data-daily-add="${x.id}">Registrar</button>`:'—');return `<tr><td><b>${esc(x.name)}</b></td><td>${esc(x.project||'—')}</td><td>${esc(x.responsible_name||'—')}</td><td>${esc(x.entry_time||'—')}</td><td>${statusPill(x.status_code)}</td><td>${action}</td></tr>`;}).join(''):'<tr><td colspan="6"><div class="empty-state">No hay personas en la fecha seleccionada.</div></td></tr>';
    $$('[data-daily-edit]').forEach(b=>b.addEventListener('click',()=>{const record=state.attendance.find(r=>Number(r.id)===Number(b.dataset.dailyEdit));const row=dailyRows.find(x=>Number(x.attendance_id)===Number(b.dataset.dailyEdit));const person=people.find(p=>Number(p.id)===Number(row?.id));if(row&&person)openAttendanceEditor(person,date,{id:Number(row.attendance_id),personnel_id:Number(person.id),attendance_date:date,entry_time:row.entry_time,status:row.attendance_status});}));
    $$('[data-daily-add]').forEach(b=>b.addEventListener('click',()=>{const person=people.find(p=>Number(p.id)===Number(b.dataset.dailyAdd));if(person)openAttendanceEditor(person,date,null);}));
    $$('[data-daily-delete]').forEach(b=>b.addEventListener('click',async()=>{const id=Number(b.dataset.dailyDelete);if(!confirm('¿Enviar este registro de asistencia a Eliminados? Podrás restaurarlo durante 7 días.'))return;const reason=prompt('Motivo (opcional):','');if(reason===null)return;try{await api(`/api/attendance/${id}`,{method:'DELETE',body:JSON.stringify({reason})});toast('Asistencia enviada a Eliminados.');await loadDaily();await loadMatrix();}catch(e){toast(e.message,'error');}}));
  }
  async function loadMatrix(){
    const range=monthBounds();matrixStart=range.from;matrixEnd=range.to;
    const selectedProject=$('#matrixProject').value,search=$('#matrixSearch').value.trim().toLowerCase(),selectedResponsible=$('#attendanceResponsibleFilter')?.value||'';
    const responsibleId=$('#attendanceResponsibleFilter')?.value||'';
    const results=await Promise.all([api(`/api/attendance?from=${matrixStart}&to=${matrixEnd}${responsibleId?`&responsible_user_id=${encodeURIComponent(responsibleId)}`:''}`),api(`/api/personnel/status-periods?from=${matrixStart}&to=${matrixEnd}`)]);
    matrixRecords=results[0];state.attendance=matrixRecords;matrixPeriods=results[1];
    matrixDays=[];for(let d=matrixStart;d<=matrixEnd;d=plusDays(d,1))matrixDays.push(d);
    matrixPeople=people.filter(p=>{const hired=!p.hired_on||String(p.hired_on).slice(0,10)<=matrixEnd;const terminated=!p.terminated_on||String(p.terminated_on).slice(0,10)>=matrixStart;const inScope=!!p.active||!!p.terminated_on;const projectOk=!selectedProject||p.project===selectedProject;const searchOk=!search||`${p.name} ${p.project||''} ${p.responsible_name||''}`.toLowerCase().includes(search);const responsibleOk=!selectedResponsible||String(p.responsible_user_id)===selectedResponsible;return hired&&terminated&&inScope&&projectOk&&searchOk&&responsibleOk;});
    const recordMap=new Map(matrixRecords.map(x=>[`${x.personnel_id}:${x.attendance_date}`,x]));
    let worked=0,missing=0,off=0;
    const daysHeader=matrixDays.map(d=>`<th><span>${fmtDay(d)}</span><small>${['D','L','M','M','J','V','S'][new Date(`${d}T12:00:00Z`).getUTCDay()]}</small></th>`).join('');
    $('#attendanceMatrixHead').innerHTML=`<tr><th class="matrix-name-col">Trabajador</th>${daysHeader}<th class="matrix-total-col">Trabajados</th></tr>`;
    $('#attendanceMatrixBody').innerHTML=matrixPeople.length?matrixPeople.map(person=>{
      let personWorked=0;const cells=matrixDays.map(date=>{const record=recordMap.get(`${person.id}:${date}`)||null,code=statusForDay(person,date,record);if(['ASISTENCIA','RETARDO'].includes(code)){personWorked++;worked++;}if(['FALTA','PENDIENTE'].includes(code))missing++;if(['DESCANSO','VACACIONES','INCAPACIDAD','BAJA'].includes(code))off++;const canEdit=canEditAttendance&&date<=today&&!['DESCANSO','VACACIONES','INCAPACIDAD','BAJA','FUTURO'].includes(code);const symbol=symbolFor(code);return `<td><button type="button" class="matrix-cell ${STATUS[code]?.cls||'future'}" data-matrix-person="${person.id}" data-matrix-date="${date}" ${!canEdit?'disabled':''} title="${esc(date)} · ${esc(STATUS[code]?.label||code)}">${symbol}</button></td>`;}).join('');
      return `<tr><th class="matrix-name-col"><b>${esc(person.name)}</b><small>${esc(person.project||'')}</small></th>${cells}<td class="matrix-total-col"><b>${personWorked}</b></td></tr>`;
    }).join(''):`<tr><td colspan="${matrixDays.length+2}"><div class="empty-state">No hay personal en este periodo.</div></td></tr>`;
    $('#matrixSummary').innerHTML=`<span><b>${matrixPeople.length}</b> Trabajadores</span><span><b>${worked}</b> Días trabajados</span><span><b>${missing}</b> Faltas / pendientes</span><span><b>${off}</b> Descansos, vacaciones, incapacidades o bajas</span><span class="muted-cell">${matrixStart} al ${matrixEnd}</span>`;
    $$('[data-matrix-person]').forEach(b=>b.addEventListener('click',()=>{const person=people.find(p=>Number(p.id)===Number(b.dataset.matrixPerson));const date=b.dataset.matrixDate;const record=recordMap.get(`${person.id}:${date}`)||null;if(person)openAttendanceEditor(person,date,record);}));
  }
  const refreshAll=async()=>{await loadDaily();await loadMatrix();};
  $('#attendanceResponsibleFilter')?.addEventListener('change',refreshAll);
  $('#dailyDate').addEventListener('change',loadDaily);$('#dailyProject').addEventListener('change',loadDaily);
  ['attendanceMonth','attendanceRange','matrixProject'].forEach(id=>$('#'+id).addEventListener('change',loadMatrix));let matrixSearchTimer=null;$('#matrixSearch').addEventListener('input',()=>{clearTimeout(matrixSearchTimer);matrixSearchTimer=setTimeout(loadMatrix,300);});
  $('#printAttendance').addEventListener('click',()=>window.print());
  $('#deleteAttendancePeriod')?.addEventListener('click',async()=>{if(!confirm(`¿Enviar todos los registros del periodo ${matrixStart} al ${matrixEnd} a Eliminados? Podrás restaurarlos durante 7 días.`))return;const reason=prompt('Motivo obligatorio para enviar el periodo a Eliminados:','Corrección de registros del periodo');if(reason===null)return;if(!reason.trim())return toast('Escribe un motivo para continuar.','error');try{const result=await api('/api/attendance/period',{method:'DELETE',body:JSON.stringify({from:matrixStart,to:matrixEnd,reason})});toast(`${result.deleted} registros enviados a Eliminados durante 7 días. Se avisó al administrador.`);await refreshAll();}catch(e){toast(e.message,'error');}});
  await refreshAll();
}
function statusBg(k){return ({ASISTENCIA:'#e9f6ee',FALTA:'#fff0f0',RETARDO:'#fff3e5',PERMISO:'#edf3ff',INCAPACIDAD:'#f2edfa',DESCANSO:'#eff1f4',VACACIONES:'#e5f5f3',PENDIENTE:'#fff8e5',OTRO_PROYECTO:'#eef4fb',BAJA:'#fae9e9'})[k];}
function statusFg(k){return ({ASISTENCIA:'#21865b',FALTA:'#b33d3d',RETARDO:'#b86c1e',PERMISO:'#426eb6',INCAPACIDAD:'#7955aa',DESCANSO:'#707b89',VACACIONES:'#168278',PENDIENTE:'#9a7416',OTRO_PROYECTO:'#426b98',BAJA:'#9e3434'})[k];}
function renderResponsibleCheckerFunds(funds){
 const checkers=funds.checkers||[],eligible=checkers.filter(x=>x.active&&x.can_register_expenses);
 const rows=checkers.length?checkers.map(x=>'<tr><td><b>'+esc(x.name)+'</b><small style="display:block;color:#8795a6">'+(x.can_register_expenses?'Gastos autorizados':'Solo asistencia')+'</small></td><td>'+money(x.total_received)+'</td><td>'+money(x.total_spent)+'</td><td><b>'+money(x.available)+'</b></td></tr>').join(''):'<tr><td colspan="4">No tienes checadores asignados.</td></tr>';
 let form='';
 if(eligible.length){
  const opts=eligible.map(x=>'<option value="'+x.id+'">'+esc(x.name)+'</option>').join('');
  const first=eligible[0].projects||[];
  const pOpts=first.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join('');
  form='<form id="checkerFundTransferForm" class="form-grid" style="margin-top:16px"><div class="span-2"><b>Entregar dinero a un checador</b><small class="field-hint">Elige un usuario autorizado y uno de sus proyectos.</small></div><label>Checador<select id="checkerFundRecipient" name="checker_user_id" required>'+opts+'</select></label><label>Proyecto<select id="checkerFundProject" name="project" required>'+pOpts+'</select></label><label>Importe (MXN)<input name="amount" type="number" min="0.01" step="0.01" required placeholder="500.00"/></label><label>Fecha<input name="transfer_date" type="date" value="'+mexicoDate()+'" required/></label><label class="span-2">Concepto<input name="description" maxlength="240" placeholder="Ej. fondo de operación del proyecto"/></label><div class="span-2 form-actions"><button class="btn primary" type="submit">＋ Entregar fondos</button></div></form>';
 }else form='<div class="notice warning" style="margin-top:12px">No hay checadores autorizados para registrar gastos. El administrador puede activar el permiso desde Usuarios y permisos.</div>';
 const transferRows=(funds.transfers||[]).slice(0,30).map(x=>'<tr><td>'+esc(x.transfer_date)+'</td><td>'+esc(x.checker_name)+'</td><td>'+esc(x.project)+'</td><td>'+money(x.amount)+'</td></tr>').join('')||'<tr><td colspan="4">Todavía no hay entregas de fondos.</td></tr>';
 return '<div class="panel" id="checkerFundsManager"><div class="panel-head"><div><h3>Dinero compartido con checadores</h3><p>Entrega fondos y revisa cuánto recibió y comprobó cada persona.</p></div><span class="chip">'+eligible.length+' autorizados</span></div>'+
 '<div class="grid stats-grid"><div class="stat-card"><div class="stat-label">Fondos entregados</div><div class="stat-value">'+money(funds.total_assigned||0)+'</div></div><div class="stat-card"><div class="stat-label">Comprobados por checadores</div><div class="stat-value">'+money(funds.total_spent||0)+'</div></div><div class="stat-card"><div class="stat-label">Sin comprobar</div><div class="stat-value">'+money(funds.total_available||0)+'</div></div><div class="stat-card"><div class="stat-label">Disponible para compartir</div><div class="stat-value">'+money(funds.responsible_available||0)+'</div></div></div>' +
 '<div class="table-wrap"><table class="data-table"><thead><tr><th>Checador</th><th>Recibido</th><th>Gastado</th><th>Disponible</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+form+
 '<div class="panel-head" style="margin-top:18px"><div><h3>Entregas recientes</h3><p>Historial de fondos compartidos.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Fecha</th><th>Checador</th><th>Proyecto</th><th>Importe</th></tr></thead><tbody>'+transferRows+'</tbody></table></div>'+
 '<div class="notice" style="margin-top:12px">Cuando entregas $500, tu saldo disponible disminuye $500. Si el checador gasta $80, su saldo baja a $420. Ese gasto se muestra en tu estado de cuenta, pero no se descuenta otra vez de tu saldo general.</div></div>';
}
function bindCheckerFundTransferForm(root,funds){
  const form=$('#checkerFundTransferForm',root);
  if(!form)return;
  const recipient=$('#checkerFundRecipient',form),project=$('#checkerFundProject',form);
  const updateProjects=()=>{
    if(!recipient||!project)return;
    const checker=(funds.checkers||[]).find(x=>String(x.id)===recipient.value);
    const projects=checker?.projects||[];
    project.innerHTML=projects.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join('')||'<option value="">Sin proyectos asignados</option>';
  };
  recipient?.addEventListener('change',updateProjects);
  updateProjects();
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(form.dataset.submitting==='true')return;
    const button=form.querySelector('button[type=submit]');
    const oldLabel=button.textContent;
    const fd=new FormData(form);
    form.dataset.submitting='true';
    button.disabled=true;
    button.textContent='Enviando…';
    try{
      await api('/api/checker-funds/transfers',{
        method:'POST',
        body:JSON.stringify(Object.fromEntries(fd.entries()))
      });
      toast('Fondos entregados correctamente. Finanzas permanecerá abierta.');
      try{
        await refreshResponsibleCheckerFunds(root);
      }catch(refreshError){
        console.error('La entrega se guardó, pero no se pudo actualizar el resumen de fondos:',refreshError);
        toast('La entrega quedó guardada. No vuelvas a enviar la misma entrega; recarga Finanzas para actualizar el saldo.','error');
        button.textContent='Entrega guardada';
      }
    }catch(err){
      delete form.dataset.submitting;
      button.disabled=false;
      button.textContent=oldLabel;
      toast(err.message,'error');
    }
  });
}
async function refreshResponsibleCheckerFunds(root){
  const currentPanel=$('#checkerFundsManager',root);
  if(!currentPanel)return;
  const funds=await api('/api/checker-funds');
  currentPanel.outerHTML=renderResponsibleCheckerFunds(funds);
  bindCheckerFundTransferForm(root,funds);
}
async function renderCheckerExpenses(root){
 const results=await Promise.all([api('/api/checker-funds'),api('/api/expenses'),api('/api/projects')]);
 const funds=results[0],rows=results[1],projectData=results[2];
 const projects=(projectData.projects||[]).map(x=>typeof x==='string'?x:(x.project_name||x.project||'')).filter(Boolean);
 const available=Number(funds.available||0);
 const categories=['Combustible','Alimentación','Hospedaje','Transporte','Herramientas','Materiales','Mantenimiento','Papelería','Otros'];
 const transfers=(funds.transfers||[]).map(x=>'<tr><td>'+esc(x.transfer_date)+'</td><td>'+esc(x.project)+'</td><td>'+esc(x.description||'Fondos entregados por el responsable')+'</td><td>'+money(x.amount)+'</td></tr>').join('')||'<tr><td colspan="4">Aún no recibes fondos.</td></tr>';
 const projectOptions=projects.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join('');
 const categoryOptions=categories.map(x=>'<option>'+x+'</option>').join('');
 let form=available>0.009?'<form id="checkerExpenseForm" class="form-grid"><label>Fecha<input name="expense_date" type="date" value="'+mexicoDate()+'" required/></label><label>Proyecto<select name="project" required><option value="">Selecciona proyecto</option>'+projectOptions+'</select></label><label>Categoría<select name="category" required>'+categoryOptions+'</select></label><label>Importe (MXN)<input name="amount" type="number" min="0.01" max="'+available.toFixed(2)+'" step="0.01" required placeholder="0.00"/></label><label class="span-2">Descripción<input name="description" maxlength="240" required placeholder="Ej. combustible para recorrido"/></label><label>Forma de pago<select name="payment_method"><option value="">Selecciona</option><option>Efectivo</option><option>Tarjeta</option><option>Transferencia</option><option>Otro</option></select></label><label>Ticket o comprobante<input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf"/></label><label class="span-2">Observaciones<input name="notes" placeholder="Opcional"/></label><div class="span-2 form-actions"><button class="btn primary" type="submit">− Guardar gasto</button></div></form>':'<div class="notice warning">No tienes saldo disponible. Solicita una nueva entrega a tu responsable.</div>';
 const expenseRows=rows.map(x=>'<tr><td>'+esc(x.expense_date)+'</td><td>'+esc(x.project||'—')+'</td><td>'+esc(x.category)+'</td><td>'+esc(x.description)+'</td><td><b class="egress-text">−'+money(x.amount)+'</b></td><td>'+(x.receipt_url?'<a class="receipt-link" href="'+x.receipt_url+'" target="_blank" rel="noopener">Ver comprobante ↗</a>':'—')+'</td></tr>').join('')||'<tr><td colspan="6">Todavía no registras gastos.</td></tr>';
 root.innerHTML=pageHead('Finanzas · Mis fondos','Registra los gastos pagados con los fondos que te entregó tu responsable.')+
 '<div class="grid stats-grid"><div class="stat-card"><div class="stat-label">Dinero recibido</div><div class="stat-value">'+money(funds.total_received)+'</div></div><div class="stat-card"><div class="stat-label">Gastos comprobados</div><div class="stat-value">'+money(funds.total_spent)+'</div></div><div class="stat-card"><div class="stat-label">Saldo disponible</div><div class="stat-value">'+money(available)+'</div></div></div>'+
 '<div class="panel"><div class="panel-head"><div><h3>Fondos que te entregaron</h3><p>Historial de entregas de tu responsable.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Fecha</th><th>Proyecto</th><th>Concepto</th><th>Recibido</th></tr></thead><tbody>'+transfers+'</tbody></table></div></div>'+
 '<div class="panel expense-form-panel"><div class="panel-head"><div><h3>Registrar gasto</h3><p>El importe se descontará de tu saldo disponible.</p></div><span class="chip">Disponible: '+money(available)+'</span></div>'+form+'</div>'+
 '<div class="panel"><div class="panel-head"><div><h3>Mis gastos</h3><p>Movimientos registrados con tus fondos.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Fecha</th><th>Proyecto</th><th>Categoría</th><th>Descripción</th><th>Importe</th><th>Comprobante</th></tr></thead><tbody>'+expenseRows+'</tbody></table></div></div>';
 const frm=$('#checkerExpenseForm');
 frm?.addEventListener('submit',async e=>{
  e.preventDefault();const button=frm.querySelector('button[type=submit]'),fd=new FormData(frm);
  if(Number(fd.get('amount'))>available+0.009)return toast('El gasto supera tu saldo disponible.','error');
  button.disabled=true;button.textContent='Guardando…';
  try{await api('/api/expenses',{method:'POST',body:fd});toast('Gasto registrado y descontado de tus fondos.');await renderCheckerExpenses(root);}
  catch(err){toast(err.message,'error');button.disabled=false;button.textContent='− Guardar gasto';}
 });
}
async function renderExpenses(root, preferredResponsibleId=''){
  if(state.user.role==='checador')return renderCheckerExpenses(root);
  const checkerFunds=state.user.role==='responsable'?await api('/api/checker-funds'):null;
  const preservedResponsible=String(preferredResponsibleId||state.expenseFilterResponsibleId||$('#expenseResponsible')?.value||'');
  state.expenses=await api('/api/expenses');
  const isAdmin=state.user.role==='admin';
  const isChief=state.user.role==='jefe';
  const canViewAll=isAdmin||isChief||state.user.can_view_all_expenses===true;
  const canCreate=['admin','jefe','responsable'].includes(state.user.role);
  let responsibleUsers=[];
  let initialExpenseProjects=[];
  let financeFilters=null;
  if(isAdmin){
    const users=await api('/api/users');
    responsibleUsers=users.filter(u=>u.role==='responsable'&&u.active);
  }else if(isChief){
    financeFilters=await api('/api/finance/filters');
    responsibleUsers=(financeFilters.responsibles||[]).filter(u=>['responsable','jefe'].includes(u.role));
    initialExpenseProjects=financeFilters.projects||[];
  }else if(state.user.role==='responsable'){
    initialExpenseProjects=(await api('/api/projects')).projects.map(x=>x.project);
  }
  const week=saturdayFridayRange(mexicoDate());
  const incomeCategories=['Fondo recibido','Anticipo','Reembolso','Devolución','Otro ingreso'];
  const expenseCategories=['Combustible','Alimentación','Hospedaje','Transporte','Herramientas','Materiales','Mantenimiento','Papelería','Otros'];
  const weekLabel=`${prettyDate(week.start)} – ${prettyDate(week.end)}`;
  const responsibleMode=state.user.role==='responsable';
  const sharedCheckers=responsibleMode?(checkerFunds.checkers||[]).filter(x=>Number(x.total_received||0)>0):[];
  const sharedFundsMarkup=responsibleMode?`<div class="expense-shared-block">
    <div class="expense-shared-heading"><span>COMPARTIDO CON CHECADORES</span><b>${money(checkerFunds.total_available||0)} disponible</b></div>
    <div class="expense-shared-list">${sharedCheckers.length?sharedCheckers.map(x=>`<div class="expense-shared-item"><div class="expense-shared-person"><b>${esc(x.name)}</b><small>Recibió ${money(x.total_received)} · Gastó ${money(x.total_spent)}</small></div><div class="expense-shared-balance"><b>${money(x.available)}</b><small>restante</small></div></div>`).join(''):'<div class="expense-shared-empty">Todavía no has compartido fondos con ningún checador.</div>'}</div>
  </div>`:'';
  root.innerHTML=`${pageHead('Finanzas','Control semanal de ingresos, gastos y saldo por responsable.',`<button class="btn primary small" id="exportCurrentWeek">↓ Descargar semana actual</button><button class="btn secondary small" id="exportAllWeeks">↓ Descargar todas las semanas</button>`)}
    <div class="expense-week-banner"><div><span>PERIODO DE CONTROL</span><strong id="expenseWeekRange">${weekLabel}</strong><small>La semana comienza el sábado y cierra el viernes. El sábado siguiente inicia un nuevo periodo.</small></div><div class="week-calendar-icon">▦</div></div>
    <div class="expense-hero panel">
      <div class="expense-hero-top"><div><span class="expense-eyebrow">SALDO ACUMULADO AL CIERRE DE LA SEMANA</span><p class="expense-hero-note">Ingresos recibidos menos gastos registrados desde el inicio del control</p></div><span class="expense-wallet-icon">＄</span></div>
      <div class="expense-balance" id="expenseBalance">${money(0)}</div>
      <div class="expense-balance-caption" id="expenseBalanceCaption">Calculando saldo…</div>
      ${sharedFundsMarkup}
      <div class="expense-summary-row"><div><span>INGRESOS DE LA SEMANA</span><b class="income-text" id="expenseWeekIncome">${money(0)}</b></div><div><span>GASTOS DE LA SEMANA</span><b class="egress-text" id="expenseWeekEgress">${money(0)}</b></div><div><span>SALDO DE LA SEMANA</span><b id="expenseWeekNet">${money(0)}</b></div></div>
    </div>
    <div class="expense-filters panel">
      <div class="toolbar expense-toolbar">${canViewAll?`<label class="field-label">Responsable<select id="expenseResponsible" class="filter-select"><option value="">Todos los responsables y jefes</option>${responsibleUsers.map(u=>`<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>`:''}${isChief?`<label class="field-label">Proyecto<select id="expenseProjectFilter" class="filter-select"><option value="">Todos los proyectos</option>${initialExpenseProjects.map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select></label>`:''}<span class="expense-filter-caption">Vista de movimientos: ${weekLabel}</span><button class="btn secondary small" id="printExpenses">Imprimir semana</button></div>
      <div class="expense-filter-tabs" role="group" aria-label="Filtrar movimientos"><button class="active" data-expense-type="TODOS">Todos</button><button data-expense-type="INGRESO">Ingresos</button><button data-expense-type="EGRESO">Gastos</button></div>
    </div>
    ${canCreate?`<div class="panel expense-form-panel"><div class="panel-head"><div><h3>Registrar movimiento</h3><p>Captura cada ingreso recibido o gasto realizado durante la semana.</p></div></div>
      <form id="expenseForm" class="form-grid" enctype="multipart/form-data">
        ${isChief?'<input type="hidden" name="movement_type" value="EGRESO"/>':`<label>Tipo de movimiento<select name="movement_type" id="movementType" required><option value="EGRESO">− Gasto</option><option value="INGRESO">＋ Ingreso</option></select></label>`}
        <label>Fecha<input type="date" name="expense_date" value="${localDate()}" required/></label>
        ${isAdmin?`<label class="span-2">Responsable<select name="responsible_user_id" id="expenseEntryResponsible" required><option value="">Selecciona responsable</option>${responsibleUsers.map(u=>`<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>`:`<label class="span-2">Responsable<input value="${esc(state.user.name)}" readonly aria-readonly="true"/><small class="field-hint">Se asigna automáticamente desde tu cuenta.</small></label>`}
        <label>Proyecto<select name="project" id="expenseProject" ${isChief?'':'required'}><option value="">${isChief?'Sin proyecto / gasto general':isAdmin?'Selecciona responsable primero':'Selecciona proyecto asignado'}</option>${[...new Set(initialExpenseProjects)].sort().map(x=>`<option value="${esc(x)}" ${initialExpenseProjects.length===1?'selected':''}>${esc(x)}</option>`).join('')}</select><small class="field-hint">${isChief?'Puedes registrar un gasto general sin asignar proyecto.':'Solo aparecen proyectos asignados a la cuenta del responsable.'}</small></label>
        <label>Categoría<select name="category" id="movementCategory" required>${expenseCategories.map(x=>`<option>${x}</option>`).join('')}</select></label>
        <label>Descripción<input name="description" required placeholder="Ej. combustible, alimentación o anticipo recibido"/></label>
        <label>Importe (MXN)<input name="amount" type="number" step="0.01" min="0.01" required placeholder="0.00"/></label>
        <label>Forma de pago<select name="payment_method"><option value="">Selecciona</option><option>Efectivo</option><option>Tarjeta</option><option>Transferencia</option><option>Otro</option></select></label>
        <label class="span-2">Ticket o comprobante (opcional)<input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf"/></label>
        <label class="span-2">Observaciones<input name="notes" placeholder="Ej. fondo entregado para viáticos o gasto cubierto con dinero propio"/></label>
        <div class="span-2 form-actions"><button class="btn primary" type="submit">Guardar movimiento</button></div>
      </form>
      <div class="notice" style="margin-top:12px">El responsable se asigna automáticamente desde su sesión. El importe se captura como número positivo: los ingresos suman y los gastos restan. Si el saldo queda negativo, significa que se utilizó dinero propio o que existe un faltante por aclarar.</div>
    </div>`:''}
    <div class="grid two-col expense-charts-grid"><div class="panel"><div class="panel-head"><div><h3>Ingresos vs. gastos</h3><p>Movimientos del periodo sábado a viernes</p></div></div><div class="chart-wrap"><canvas id="cashFlowChart"></canvas></div></div><div class="panel"><div class="panel-head"><div><h3>Distribución de gastos</h3><p>Gastos por categoría de esta semana</p></div></div><div class="chart-wrap"><canvas id="expenseCategoryChart"></canvas></div></div></div>
    ${canViewAll?`<div class="panel"><div class="panel-head"><div><h3>Reporte por responsable</h3><p>Comparativo semanal de dinero recibido, gastos y saldo acumulado.</p></div></div><div class="chart-wrap"><canvas id="responsibleExpenseChart"></canvas></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Responsable</th><th>Ingresos semana</th><th>Gastos semana</th><th>Saldo acumulado</th></tr></thead><tbody id="responsibleExpenseRows"></tbody></table></div></div>`:`<div class="panel"><div class="panel-head"><div><h3>Mi resumen</h3><p>Solo aparecen tus propios movimientos y saldo.</p></div></div><div class="inline-stats" id="myExpenseSummary"></div></div>`}
    <div class="panel"><div class="panel-head"><div><h3>Movimientos de la semana</h3><p>${canViewAll?'Vista general de responsables autorizados.':'Solo tus ingresos y gastos.'}</p></div><input id="expenseSearch" class="search-input" placeholder="Buscar movimiento…"/></div><div class="table-wrap"><table class="data-table"><thead><tr>${canViewAll?'<th>Responsable / Jefe</th>':''}<th>Fecha</th><th>Tipo de movimiento</th><th>Proyecto</th><th>Categoría</th><th>Descripción</th><th>Importe</th><th>Comprobante</th>${(isAdmin||state.user.role==='responsable')?'<th>Acción</th>':''}</tr></thead><tbody id="expenseRows"></tbody></table></div></div>`;

  const expenseResponsibleSelect=$('#expenseResponsible');
  if(expenseResponsibleSelect && preservedResponsible && [...expenseResponsibleSelect.options].some(o=>o.value===preservedResponsible))expenseResponsibleSelect.value=preservedResponsible;
  if(isAdmin&&$('#expenseEntryResponsible')&&expenseResponsibleSelect?.value)$('#expenseEntryResponsible').value=expenseResponsibleSelect.value;
  state.expenseFilterResponsibleId=expenseResponsibleSelect?.value||'';
  if($('#expenseProjectFilter')&&state.expenseFilterProject)$('#expenseProjectFilter').value=state.expenseFilterProject;
  let activeType=state.expenseMovementType||'TODOS';
  if($('#expenseSearch'))$('#expenseSearch').value=state.expenseSearchText||'';
  $$('[data-expense-type]').forEach(b=>b.classList.toggle('active',b.dataset.expenseType===activeType));
  const getVisibleRows=()=>{
    const responsibleId=canViewAll?$('#expenseResponsible')?.value||'':'';
    const project=isChief?$('#expenseProjectFilter')?.value||'':'';
    return state.expenses.filter(e=>e.expense_date<=week.end&&(!responsibleId||String(e.responsible_user_id)===responsibleId)&&(!project||String(e.project||'')===project));
  };
  const amountBy=(rows,type)=>rows.filter(e=>e.movement_type===type).reduce((sum,e)=>sum+Number(e.amount),0);
  const escDate=d=>String(d||'').slice(0,10);
  const updateCharts=(weekRows,responsibleGroups)=>{
    state.charts.forEach(c=>c.destroy());state.charts=[];
    if(!window.Chart)return;
    const daily={};
    weekRows.forEach(e=>{const day=escDate(e.expense_date);daily[day]??={income:0,egress:0};daily[day][e.movement_type==='INGRESO'?'income':'egress']+=Number(e.amount);});
    const days=Object.keys(daily).sort();
    const cf=$('#cashFlowChart');
    if(cf)state.charts.push(new Chart(cf,{type:'bar',data:{labels:days.map(d=>`${d.slice(8,10)}/${d.slice(5,7)}`),datasets:[{label:'Ingresos',data:days.map(d=>daily[d].income),backgroundColor:'#289b72',borderRadius:5},{label:'Gastos',data:days.map(d=>daily[d].egress),backgroundColor:'#df6868',borderRadius:5}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:'bottom'}},scales:{y:{beginAtZero:true}}}}));
    const cats={};weekRows.filter(e=>e.movement_type==='EGRESO').forEach(e=>cats[e.category]=(cats[e.category]||0)+Number(e.amount));
    const cat=$('#expenseCategoryChart');
    if(cat)state.charts.push(new Chart(cat,{type:'doughnut',data:{labels:Object.keys(cats),datasets:[{data:Object.values(cats),backgroundColor:['#1e8e66','#f2b84b','#4b83c4','#8e74b5','#dc7c55','#53a7a2','#8b9aa9','#d76d8b'],borderWidth:2,borderColor:'#fff'}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:'bottom'}}}}));
    const rc=$('#responsibleExpenseChart');
    if(rc)state.charts.push(new Chart(rc,{type:'bar',data:{labels:responsibleGroups.map(g=>g.name),datasets:[{label:'Ingresos de la semana',data:responsibleGroups.map(g=>g.weekIncome),backgroundColor:'#289b72'},{label:'Gastos de la semana',data:responsibleGroups.map(g=>g.weekEgress),backgroundColor:'#df6868'}]},options:{responsive:true,maintainAspectRatio:false,indexAxis:'y',plugins:{legend:{position:'bottom'}},scales:{x:{beginAtZero:true}}}}));
  };
  const draw=()=>{
    const allRows=getVisibleRows();
    const weekRows=allRows.filter(e=>e.expense_date>=week.start&&e.expense_date<=week.end);
    const responsibleMode=state.user.role==='responsable';
    // Consolidated balance: transfers are internal allocations, not expenses.
    // Every actual checker expense is already present in allRows and reduces the total once.
    const weekIncome=amountBy(weekRows,'INGRESO');
    const weekEgress=amountBy(weekRows,'EGRESO');
    const weekNet=weekIncome-weekEgress;
    const totalIncome=amountBy(allRows,'INGRESO');
    const totalEgress=amountBy(allRows,'EGRESO');
    const balance=totalIncome-totalEgress;
    $('#expenseBalance').textContent=money(balance);$('#expenseBalance').className=`expense-balance ${balance<0?'negative':'positive'}`;
    $('#expenseBalanceCaption').textContent=responsibleMode?`Total consolidado: incluye ${money(checkerFunds.total_available||0)} que sigue disponible en checadores. Cada gasto reduce este total una sola vez.`:!allRows.length?'Aún no hay movimientos. Registra un ingreso o gasto para comenzar.':balance<0?`Saldo negativo de ${money(Math.abs(balance))}. Se ha utilizado dinero propio o falta registrar un ingreso.`:`Disponible: ${money(balance)}. Los ingresos recibidos superan los gastos.`;
    $('#expenseWeekIncome').textContent=money(weekIncome);$('#expenseWeekEgress').textContent=money(weekEgress);$('#expenseWeekNet').textContent=money(weekNet);$('#expenseWeekNet').className=weekNet<0?'egress-text':'income-text';
    const groupMap=new Map();
    allRows.forEach(e=>{
      if(!groupMap.has(e.responsible_user_id))groupMap.set(e.responsible_user_id,{id:e.responsible_user_id,name:e.responsible_name,income:0,egress:0,weekIncome:0,weekEgress:0});
      const g=groupMap.get(e.responsible_user_id);const inWeek=e.expense_date>=week.start&&e.expense_date<=week.end;
      if(e.movement_type==='INGRESO'){g.income+=Number(e.amount);if(inWeek)g.weekIncome+=Number(e.amount);}
      else{g.egress+=Number(e.amount);if(inWeek)g.weekEgress+=Number(e.amount);}
    });
    const groups=[...groupMap.values()].sort((a,b)=>a.name.localeCompare(b.name));
    if(canViewAll){$('#responsibleExpenseRows').innerHTML=groups.length?groups.map(g=>`<tr><td><b>${esc(g.name)}</b></td><td class="income-text">${money(g.weekIncome)}</td><td class="egress-text">${money(g.weekEgress)}</td><td class="${g.income-g.egress<0?'egress-text':'income-text'}"><b>${money(g.income-g.egress)}</b></td></tr>`).join(''):emptyRow(4);}
    else {$('#myExpenseSummary').innerHTML=`<div><b>${money(weekIncome)}</b>Ingresos de la semana</div><div><b>${money(weekEgress)}</b>Gastos de la semana</div><div><b>${responsibleMode?money(checkerFunds.total_spent||0):money(0)}</b>Gastos comprobados por checadores</div><div><b class="${balance<0?'egress-text':'income-text'}">${money(balance)}</b>Saldo total consolidado</div>`;}
    updateCharts(weekRows,groups);
    const q=$('#expenseSearch').value.toLowerCase();
    const rows=weekRows.filter(e=>(activeType==='TODOS'||e.movement_type===activeType)&&`${e.project||''} ${e.category} ${e.description} ${e.responsible_name||''}`.toLowerCase().includes(q));
    $('#expenseRows').innerHTML=rows.length?rows.map(e=>`<tr>${canViewAll?`<td>${esc(e.responsible_name)}</td>`:''}<td>${esc(e.expense_date)}</td><td><span class="movement-pill ${e.movement_type==='INGRESO'?'income':'egress'}">${e.movement_type==='INGRESO'?'＋ INGRESO':'− GASTO'}</span></td><td>${esc(e.project||'—')}</td><td>${esc(e.category)}</td><td>${esc(e.description)}${e.checker_user_id?`<small style="display:block;color:#8795a6">Capturado por: ${esc(e.checker_name||'Checador')}</small>`:''}</td><td><b class="${e.movement_type==='INGRESO'?'income-text':'egress-text'}">${e.movement_type==='INGRESO'?'+':'−'}${money(e.amount)}</b></td><td>${e.receipt_url?`<a class="receipt-link" href="${e.receipt_url}" target="_blank" rel="noopener">Ver archivo ↗</a>`:'—'}</td>${(isAdmin||state.user.role==='responsable')?`<td><button class="btn small danger" data-delete-expense="${e.id}">Eliminar</button></td>`:''}</tr>`).join(''):emptyRow(canViewAll?9:8,'No hay movimientos en esta semana.');
    $$('[data-delete-expense]').forEach(b=>b.addEventListener('click',async()=>{const id=Number(b.dataset.deleteExpense);if(!confirm('¿Enviar este movimiento a Eliminados? Podrás restaurarlo durante 7 días.'))return;const reason=prompt('Motivo (opcional):','');if(reason===null)return;try{await api(`/api/expenses/${id}`,{method:'DELETE',body:JSON.stringify({reason})});toast('Movimiento enviado a Eliminados; el saldo se recalculó.');await renderExpenses(root,state.expenseFilterResponsibleId);}catch(e){toast(e.message,'error');}}));
  };
  if(checkerFunds){
    // Insertar el panel antes de enlazar los controles de entrega.
    root.insertAdjacentHTML('beforeend',renderResponsibleCheckerFunds(checkerFunds));
    bindCheckerFundTransferForm(root,checkerFunds);
  }
  $('#expenseResponsible')?.addEventListener('change',()=>{state.expenseFilterResponsibleId=$('#expenseResponsible').value||'';const entry=$('#expenseEntryResponsible');if(entry)entry.value=state.expenseFilterResponsibleId;draw();});$('#expenseProjectFilter')?.addEventListener('change',()=>{state.expenseFilterProject=$('#expenseProjectFilter').value||'';draw();});$('#expenseEntryResponsible')?.addEventListener('change',()=>{if(isAdmin){state.expenseFilterResponsibleId=$('#expenseEntryResponsible').value||'';if($('#expenseResponsible'))$('#expenseResponsible').value=state.expenseFilterResponsibleId;draw();}});$('#expenseSearch').addEventListener('input',()=>{state.expenseSearchText=$('#expenseSearch').value;draw();});
  $$('[data-expense-type]').forEach(b=>b.addEventListener('click',()=>{activeType=b.dataset.expenseType;state.expenseMovementType=activeType;$$('[data-expense-type]').forEach(x=>x.classList.toggle('active',x===b));draw();}));
  $('#printExpenses').addEventListener('click',()=>window.print());
  const exportFile=async(period)=>{
    const rid=canViewAll?$('#expenseResponsible')?.value||'':'';
    const project=isChief?$('#expenseProjectFilter')?.value||'':'';
    const button=period==='week'?$('#exportCurrentWeek'):$('#exportAllWeeks');
    const oldText=button.textContent;button.disabled=true;button.textContent='Generando…';
    try{
      const response=await fetch(`/api/expenses/export.xlsx?period=${encodeURIComponent(period)}${rid?`&responsible_user_id=${encodeURIComponent(rid)}`:''}${project?`&project=${encodeURIComponent(project)}`:''}`,{credentials:'same-origin'});
      if(!response.ok){const data=await response.json();throw new Error(data.error||'No se pudo exportar el reporte.');}
      const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=period==='week'?`PERSONAL_COBANO_SEMANA_${week.start}.xlsx`:'PERSONAL_COBANO_TODAS_LAS_SEMANAS.xlsx';a.click();URL.revokeObjectURL(url);toast(period==='week'?'Estado de cuenta de la semana descargado.':'Historial de todas las semanas descargado.');
    }catch(e){toast(e.message,'error');}finally{button.disabled=false;button.textContent=oldText;}
  };
  $('#exportCurrentWeek').addEventListener('click',()=>exportFile('week'));
  $('#exportAllWeeks').addEventListener('click',()=>exportFile('all'));
  const form=$('#expenseForm');
  if(form){
    const projectSelect=$('#expenseProject');
    const refreshExpenseProjects=async ownerId=>{
      try{
        if(isAdmin&&!ownerId){projectSelect.innerHTML='<option value="">Selecciona responsable primero</option>';return;}
        const data=await api(isAdmin?`/api/projects?responsible_id=${encodeURIComponent(ownerId)}`:'/api/projects');
        const names=[...new Set((data.projects||[]).map(x=>x.project).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
        projectSelect.innerHTML='<option value="">'+(names.length?'Selecciona proyecto':'Sin proyectos asignados')+'</option>'+names.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('');
        if(names.length===1)projectSelect.value=names[0];
        if(!names.length)toast('Este responsable no tiene proyectos asignados. Agrégalos desde Usuarios y permisos.','error');
      }catch(err){toast(err.message,'error');}
    };
    $('#expenseEntryResponsible')?.addEventListener('change',e=>refreshExpenseProjects(e.target.value));
    const type=$('#movementType'),category=$('#movementCategory');
    type?.addEventListener('change',()=>{const list=type.value==='INGRESO'?incomeCategories:expenseCategories;category.innerHTML=list.map(x=>`<option>${x}</option>`).join('');$('#expenseForm button[type=submit]').textContent=type.value==='INGRESO'?'＋ Guardar ingreso':'− Guardar gasto';});
    form.addEventListener('submit',async e=>{e.preventDefault();const submit=form.querySelector('button[type=submit]');const data=new FormData(form);if(!isChief&&!String(data.get('project')||'').trim())return toast('Selecciona uno de los proyectos asignados al responsable.','error');const savedResponsible=isAdmin?String(data.get('responsible_user_id')||''):'';if(isAdmin&&savedResponsible)state.expenseFilterResponsibleId=savedResponsible;submit.disabled=true;try{await api('/api/expenses',{method:'POST',body:data});toast(data.get('movement_type')==='INGRESO'?'Ingreso registrado correctamente.':'Gasto registrado correctamente.');await renderExpenses(root,savedResponsible||state.expenseFilterResponsibleId);}catch(err){toast(err.message,'error');submit.disabled=false;}});
  }
  draw();
}
async function renderTrash(root){
  const data=await api('/api/trash');
  const items=data.items||[];
  const labels={personnel:'Personal',attendance:'Asistencia',expenses:'Finanzas'};
  root.innerHTML=`${pageHead('Eliminados','Los registros permanecen aquí durante 7 días. Puedes restaurarlos o eliminarlos definitivamente.')}
    <div class="panel"><div class="panel-head"><div><h3>Papelera de registros</h3><p>Después de 7 días, se eliminan automáticamente cuando el servidor está activo o vuelve a iniciar.</p></div><span class="chip">${items.length} elementos</span></div>
    <div class="toolbar"><label class="field-label">Tipo<select id="trashFilter" class="filter-select"><option value="all">Todos</option><option value="personnel">Personal</option><option value="attendance">Asistencia</option><option value="expenses">Finanzas</option></select></label><span class="muted-cell">Tiempo de recuperación: 7 días desde la eliminación</span></div>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Tipo</th><th>Registro</th><th>Responsable</th><th>Fecha de eliminación</th><th>Motivo</th><th>Tiempo restante</th><th>Acciones</th></tr></thead><tbody id="trashRows"></tbody></table></div></div>`;
  const draw=()=>{
    const filter=$('#trashFilter').value;
    const visible=items.filter(x=>filter==='all'||x.type===filter);
    $('#trashRows').innerHTML=visible.length?visible.map(x=>`<tr><td><span class="trash-type-pill ${x.type}">${labels[x.type]||x.type}</span></td><td><b>${esc(x.title)}</b><small style="display:block;color:#8291a3;margin-top:3px">${esc(x.subtitle||'')}</small></td><td>${esc(x.responsible_name||'—')}</td><td>${esc(new Date(x.deleted_at).toLocaleString('es-MX'))}</td><td>${esc(x.delete_reason||'—')}</td><td><b class="${x.days_left<=1?'trash-expiring':''}">${x.days_left} día(s)</b></td><td><div class="action-row"><button class="btn small teal" data-trash-restore="${x.type}:${x.id}">Restaurar</button><button class="btn small danger" data-trash-delete="${x.type}:${x.id}">Eliminar definitivo</button></div></td></tr>`).join(''):emptyRow(7,'No hay elementos en Eliminados.');
    $$('[data-trash-restore]').forEach(b=>b.addEventListener('click',async()=>{const [type,id]=b.dataset.trashRestore.split(':');if(!confirm('¿Restaurar este elemento? Volverá a aparecer en su módulo original.'))return;try{await api(`/api/trash/${type}/${id}/restore`,{method:'POST',body:JSON.stringify({})});toast('Elemento restaurado correctamente.');await renderTrash(root);}catch(e){toast(e.message,'error');}}));
    $$('[data-trash-delete]').forEach(b=>b.addEventListener('click',async()=>{const [type,id]=b.dataset.trashDelete.split(':');const warning=type==='personnel'?' Esto también elimina el historial de asistencias, descansos, vacaciones e incapacidades asociado al trabajador.':'';if(!confirm('Esta acción elimina definitivamente el elemento y ya no se podrá recuperar.'+warning+' ¿Continuar?'))return;const word=prompt('Escribe ELIMINAR para confirmar:');if(word!=='ELIMINAR')return;try{await api(`/api/trash/${type}/${id}`,{method:'DELETE',body:JSON.stringify({})});toast('Elemento eliminado definitivamente.');await renderTrash(root);}catch(e){toast(e.message,'error');}}));
  };
  $('#trashFilter').addEventListener('change',draw);draw();
}

async function renderReports(root){
  await getPersonnel();
  const isChief=state.user.role==='jefe';
  const filters=isChief?await api('/api/finance/filters'):null;
  const responsibleOptions=isChief?(filters.responsibles||[]).filter(x=>x.role==='responsable').map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join(''):'';
  const projectOptions=isChief?(filters.projects||[]).map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join(''):'';
  const month=localDate().slice(0,7);
  root.innerHTML=`${pageHead('Reportes de asistencia','Genera concentrados quincenales y mensuales con simbología y gráficas.')}
  <div class="panel"><div class="panel-head"><div><h3>Exportación de asistencia a Excel</h3><p>El archivo incluye asistencia diaria, resumen por trabajador, simbología y gráficas nativas de Excel.</p></div></div>
  <div class="toolbar">
    <label class="field-label">Mes de consulta<input id="reportMonth" type="month" value="${month}" class="filter-select"/></label>
    <label class="field-label">Periodo<select id="reportPeriod" class="filter-select"><option value="month">Mes completo</option><option value="q1">Primera quincena (1–15)</option><option value="q2">Segunda quincena (16–fin de mes)</option></select></label>
    ${isChief?`<label class="field-label">Responsable<select id="reportResponsible"><option value="">Todos los responsables</option>${responsibleOptions}</select></label><label class="field-label">Proyecto<select id="reportProject"><option value="">Todos los proyectos</option>${projectOptions}</select></label>`:''}
    <button id="exportExcel" class="btn primary">↓ Descargar Excel</button><button id="printReport" class="btn secondary">Imprimir / Guardar PDF</button>
  </div><div class="notice">El Excel se construye con los datos que tu usuario tiene permiso de consultar. Las asistencias y los retardos cuentan como días trabajados; los demás estatus se reportan por separado.</div></div>
  <div class="grid stats-grid"><div id="reportStats"></div></div>
  <div class="grid two-col"><div class="panel"><div class="panel-head"><div><h3>Distribución de estatus</h3><p>Proporción del periodo seleccionado</p></div></div><div class="chart-wrap"><canvas id="statusChart"></canvas></div></div><div class="panel"><div class="panel-head"><div><h3>Resumen por estatus</h3><p>Cantidad registrada por código</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Símbolo</th><th>Estatus</th><th>Registros</th></tr></thead><tbody id="reportStatusRows"></tbody></table></div></div></div>`;
  const bounds=()=>{
    const m=$('#reportMonth').value;
    if(!/^\\d{4}-\\d{2}$/.test(m))throw new Error('Selecciona un mes válido.');
    const [y,mo]=m.split('-').map(Number),last=new Date(Date.UTC(y,mo,0,12)).getUTCDate(),period=$('#reportPeriod').value;
    const from=period==='q2'?`${m}-16`:`${m}-01`,to=period==='q1'?`${m}-15`:`${m}-${String(last).padStart(2,'0')}`;
    return {from,to};
  };
  const filterQuery=()=>{
    const responsible=$('#reportResponsible')?.value||'',project=$('#reportProject')?.value||'';
    return `${responsible?`&responsible_user_id=${encodeURIComponent(responsible)}`:''}${project?`&project=${encodeURIComponent(project)}`:''}`;
  };
  const loadStats=async()=>{
    try{
      const {from,to}=bounds(),res=await api(`/api/attendance?from=${from}&to=${to}${filterQuery()}`);
      state.attendance=Array.isArray(res)?res:[];
      const counts=Object.fromEntries(Object.keys(STATUS).map(k=>[k,0]));
      state.attendance.forEach(r=>counts[r.status]=(counts[r.status]||0)+1);
      const work=counts.ASISTENCIA+counts.RETARDO;
      $('#reportStats').innerHTML=`${statCard('Días trabajados',work,'Asistencia + retardo','✓')}${statCard('Faltas',counts.FALTA,'En el periodo consultado','✕')}${statCard('Permisos e incapacidades',counts.PERMISO+counts.INCAPACIDAD,'Justificaciones registradas','P')}${statCard('Descansos y vacaciones',counts.DESCANSO+counts.VACACIONES,'Días separados del trabajo','D')}`;
      $('#reportStatusRows').innerHTML=Object.entries(STATUS).map(([k,s])=>`<tr><td><b class="symbol">${s.symbol}</b></td><td>${s.label}</td><td>${counts[k]||0}</td></tr>`).join('');
      drawStatusChart(counts);
    }catch(e){toast(e.message,'error');}
  };
  $('#reportMonth').addEventListener('change',loadStats);
  $('#reportPeriod').addEventListener('change',loadStats);
  $('#reportResponsible')?.addEventListener('change',loadStats);
  $('#reportProject')?.addEventListener('change',loadStats);
  await loadStats();
  $('#exportExcel').addEventListener('click',async()=>{
    try{
      const m=$('#reportMonth').value;if(!m)return toast('Selecciona el mes que deseas exportar.','error');
      const period=$('#reportPeriod').value;
      const res=await fetch(`/api/reports/export.xlsx?month=${encodeURIComponent(m)}&period=${encodeURIComponent(period)}${filterQuery()}`,{credentials:'same-origin'});
      if(!res.ok){const d=await res.json();throw new Error(d.error||'No se pudo exportar.');}
      const blob=await res.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`PERSONAL_COBANO_ASISTENCIA_${m}_${period.toUpperCase()}.xlsx`;a.click();URL.revokeObjectURL(url);toast('Archivo Excel generado.');
    }catch(e){toast(e.message,'error');}
  });
  $('#printReport').addEventListener('click',()=>window.print());
}
function drawStatusChart(counts){state.charts.forEach(c=>c.destroy());state.charts=[];const el=$('#statusChart');if(!el||!window.Chart)return;const keys=Object.keys(STATUS);const chart=new Chart(el,{type:'doughnut',data:{labels:keys.map(k=>STATUS[k].label),datasets:[{data:keys.map(k=>counts[k]||0),backgroundColor:['#4d9b72','#c44747','#d88b3a','#547fbd','#8a70b5','#9aa4af','#269b91'],borderWidth:2,borderColor:'#fff'}]},options:{maintainAspectRatio:false,plugins:{legend:{position:'bottom',labels:{boxWidth:10,font:{size:10}}}}}});state.charts.push(chart);}
async function renderUsers(root){
  const isAdmin=state.user.role==='admin';
  state.users=await api('/api/users');
  const responsibleUsers=state.users.filter(u=>u.role==='responsable'&&u.active&&!u.deleted_at);
  const roleOptions=isAdmin?`<option value="responsable">Responsable</option><option value="jefe">Jefe</option><option value="personal_admin">Administrador de personal</option><option value="consulta">Consulta autorizada</option><option value="checador">Checador</option><option value="admin">Administrador general</option>`:`<option value="checador" selected>Checador de mis proyectos</option>`;
  root.innerHTML=`${pageHead('Usuarios y permisos',isAdmin?'Crea responsables con sus proyectos y cuentas de checador por proyecto.':'Crea cuentas de checador para tus proyectos y consulta los dispositivos que tienes asignados.')}
  <div class="panel"><div class="panel-head"><div><h3>Crear cuenta de acceso</h3><p>${isAdmin?'Al crear un responsable registra aquí todos sus proyectos. Al crear un checador, selecciona los proyectos que podrá revisar.':'Crea una cuenta de checador y asígnale uno o varios de tus proyectos.'}</p></div></div>
  <form id="userForm" class="form-grid">
    <label>Nombre completo<input name="name" required placeholder="Nombre del usuario"/></label>
    <label>Correo electrónico<input name="email" type="email" required placeholder="correo@empresa.com"/></label>
    <label>Contraseña inicial<input name="password" type="password" minlength="8" required placeholder="Mínimo 8 caracteres"/></label>
    <label>Rol<select name="role" id="newUserRole" ${!isAdmin?'disabled':''}>${roleOptions}</select>${!isAdmin?'<input type="hidden" name="role" value="checador"/>':''}</label>
    ${isAdmin?`<div id="responsibleProjectAssignment" class="span-2 hidden"><div class="field-label" style="margin-bottom:8px">Proyectos de este responsable</div><p class="field-hint">Registra aquí los proyectos que tendrá asignados desde el inicio.</p><div class="form-grid project-create-row"><label class="span-2">Nombre del proyecto<input id="newResponsibleProjectInput" placeholder="Ej. Línea Culiacán–Mazatlán" maxlength="120"/></label><div class="form-actions"><button class="btn secondary" type="button" id="addResponsibleProject">＋ Agregar proyecto</button></div></div><div id="responsibleProjectChips" class="project-assignment-list"></div></div>`:''}
    <div id="checkerAssignment" class="span-2 hidden"><div class="field-label" style="margin-bottom:8px">Proyectos autorizados para este checador</div>${isAdmin?`<label class="field-label">Responsable propietario<select id="checkerOwner" class="filter-select"><option value="">Selecciona responsable</option>${responsibleUsers.map(u=>`<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></label>`:`<div class="notice" style="margin-bottom:10px">Responsable: <b>${esc(state.user.name)}</b>. Solo aparecen los proyectos que registraste al crear tu cuenta.</div>`}<div id="checkerProjectOptions" class="project-assignment-list"><span class="muted">${isAdmin?'Selecciona un responsable para cargar sus proyectos.':'Cargando tus proyectos…'}</span></div><small class="field-hint">Si el responsable tiene un proyecto, se asignará automáticamente. Si tiene varios, marca los que este checador podrá revisar.</small>${isAdmin?`<div class="notice" style="margin-top:12px"><label style="display:flex;align-items:flex-start;gap:9px;font-weight:650"><input type="checkbox" name="can_register_expenses" style="margin-top:2px"/> Autorizar que este checador registre gastos</label><small class="field-hint">Al activarlo, el responsable podrá entregarle fondos desde Finanzas. El checador solo podrá gastar el saldo que reciba.</small></div>`:''}</div>
    ${isAdmin?`<div class="span-2" id="userSpecialPermissions"><div class="field-label" style="margin-bottom:8px">Permisos especiales</div><div class="toolbar"><label><input type="checkbox" name="can_view_all_expenses"/> Puede consultar gastos de todos</label><label><input type="checkbox" name="can_download_receipts"/> Puede descargar comprobantes generales</label></div></div>`:''}
    <div class="span-2 form-actions"><button class="btn primary" type="submit">Crear usuario</button></div>
  </form></div>
  <div class="panel"><div class="panel-head"><div><h3>${isAdmin?'Usuarios registrados':'Mis cuentas de checador'}</h3><p>${isAdmin?'Puedes editar datos, proyectos, permisos, restablecer contraseñas o eliminar cuentas. El historial de las cuentas eliminadas se conserva.':'Puedes editar, suspender o eliminar las cuentas de checador de tu equipo.'}</p></div></div>
  <div class="table-wrap"><table class="data-table"><thead><tr><th>Usuario</th><th>Rol</th>${isAdmin?'<th>Responsable propietario</th>':''}<th>Proyectos asignados</th>${isAdmin?'<th>Registrar gastos</th><th>Consulta gastos de todos</th><th>Descargar comprobantes</th>':''}<th>Estado</th><th>Acción</th></tr></thead><tbody id="userRows"></tbody></table></div></div>`;

  const roleSelect=$('#newUserRole'),checkerWrap=$('#checkerAssignment'),projectBox=$('#checkerProjectOptions'),responsibleWrap=$('#responsibleProjectAssignment');
  const responsibleProjects=[];
  const drawResponsibleProjects=()=>{
    const box=$('#responsibleProjectChips');if(!box)return;
    box.innerHTML=responsibleProjects.length?responsibleProjects.map((name,i)=>`<span class="project-chip"><b>${esc(name)}</b><button type="button" data-remove-res-project="${i}" aria-label="Quitar ${esc(name)}">×</button></span>`).join(''):'<span class="muted">Todavía no has agregado proyectos.</span>';
    $$('[data-remove-res-project]').forEach(b=>b.addEventListener('click',()=>{responsibleProjects.splice(Number(b.dataset.removeResProject),1);drawResponsibleProjects();}));
  };
  if(isAdmin){
    $('#addResponsibleProject').addEventListener('click',()=>{
      const input=$('#newResponsibleProjectInput'),name=String(input.value||'').trim();
      if(!name)return toast('Escribe el nombre del proyecto.','error');
      if(name.length>120)return toast('El proyecto debe tener máximo 120 caracteres.','error');
      if(responsibleProjects.some(x=>x.toLocaleLowerCase('es')===name.toLocaleLowerCase('es')))return toast('Ese proyecto ya está agregado.','error');
      responsibleProjects.push(name);input.value='';drawResponsibleProjects();
    });
    $('#newResponsibleProjectInput').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('#addResponsibleProject').click();}});
  }
  async function loadCheckerProjects(){
    if(roleSelect.value!=='checador'){checkerWrap?.classList.add('hidden');return;}
    checkerWrap?.classList.remove('hidden');
    const ownerId=isAdmin?$('#checkerOwner')?.value:'';
    if(isAdmin&&!ownerId){projectBox.innerHTML='<span class="muted">Selecciona al responsable para cargar sus proyectos.</span>';return;}
    projectBox.innerHTML='<span class="muted">Cargando proyectos…</span>';
    try{
      const data=await api(`/api/projects${isAdmin?`?responsible_id=${encodeURIComponent(ownerId)}`:''}`);
      const names=[...new Set((data.projects||[]).map(x=>x.project).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
      if(!names.length){projectBox.innerHTML='<div class="notice warning">Este responsable todavía no tiene proyectos asignados. Agrega sus proyectos al crear su cuenta de Responsable.</div>';return;}
      projectBox.innerHTML=names.map(name=>`<label class="project-assignment-option"><input type="checkbox" name="project_names" value="${esc(name)}" ${names.length===1?'checked':''}/><span><b>${esc(name)}</b><small>${names.length===1?'Se asignará automáticamente':'Permitir que este checador registre asistencia en este proyecto'}</small></span></label>`).join('');
    }catch(e){projectBox.innerHTML=`<span class="form-error">${esc(e.message)}</span>`;}
  }
  const updateRoleSections=async()=>{
    responsibleWrap?.classList.toggle('hidden',roleSelect.value!=='responsable');
    if(roleSelect.value==='checador')await loadCheckerProjects();else checkerWrap?.classList.add('hidden');
    if(isAdmin)$('#userSpecialPermissions')?.classList.toggle('hidden',roleSelect.value==='checador'||roleSelect.value==='responsable');
  };
  roleSelect.addEventListener('change',updateRoleSections);$('#checkerOwner')?.addEventListener('change',loadCheckerProjects);await updateRoleSections();
  $('#userForm').addEventListener('submit',async e=>{
    e.preventDefault();const form=e.currentTarget,fd=new FormData(form),obj=Object.fromEntries(fd.entries());obj.role=roleSelect.value;
    if(obj.role==='responsable'){obj.project_names=[...responsibleProjects];if(!obj.project_names.length)return toast('Agrega al menos un proyecto para este responsable.','error');}
    if(obj.role==='checador'){obj.project_names=fd.getAll('project_names');if(isAdmin){obj.checker_owner_id=$('#checkerOwner').value;obj.can_register_expenses=fd.has('can_register_expenses');}if(!obj.project_names.length)return toast('Selecciona al menos un proyecto para el checador.','error');}
    if(isAdmin){obj.can_view_all_expenses=fd.has('can_view_all_expenses');obj.can_download_receipts=fd.has('can_download_receipts');}
    const button=form.querySelector('button[type=submit]');button.disabled=true;button.textContent='Creando…';
    try{await api('/api/users',{method:'POST',body:JSON.stringify(obj)});toast(obj.role==='responsable'?'Responsable creado con sus proyectos asignados.':obj.role==='checador'?'Cuenta de checador creada con sus proyectos autorizados.':'Usuario creado.');await renderUsers(root);}
    catch(err){toast(err.message,'error');button.disabled=false;button.textContent='Crear usuario';}
  });

  const visibleUsers=state.users.filter(u=>!u.deleted_at); // deleted accounts are archived in the database but removed from this list
  $('#userRows').innerHTML=visibleUsers.map(u=>{
    const projects=u.role==='responsable'?(u.responsible_projects||[]):u.role==='checador'?(u.checker_projects||[]):[];
    const status=u.deleted_at?'<span class="status falta">Eliminado</span>':u.active?'<span class="status asistencia">Activo</span>':'<span class="status falta">Suspendido</span>';
    const actions=u.deleted_at?'<span class="muted-cell">Sin acciones</span>':`<div class="action-row"><button class="btn small secondary" data-edit-user="${u.id}">Editar</button>${u.role!=='admin'?`<button class="btn small ${u.active?'danger':'teal'}" data-user-toggle="${u.id}" data-active="${u.active}">${u.active?'Suspender':'Activar'}</button><button class="btn small secondary" data-reset="${u.id}">Contraseña</button><button class="btn small danger" data-delete-user="${u.id}">Eliminar</button>`:''}</div>`;
    return `<tr><td><b>${esc(u.name)}</b><small style="display:block;color:#8b99a8;margin-top:3px">${esc(u.email)}</small></td><td><span class="role-tag">${ROLE_LABEL[u.role]||u.role}</span></td>${isAdmin?`<td>${esc(u.checker_owner_name||'—')}</td>`:''}<td>${projects.map(x=>`<span class="chip">${esc(x)}</span>`).join(' ')||'—'}</td>${isAdmin?`<td>${u.role==='checador'?`<label class="permission-inline"><input type="checkbox" data-perm="can_register_expenses" data-user="${u.id}" ${u.can_register_expenses?'checked':''} ${u.deleted_at?'disabled':''}/> Autorizado</label>`:'—'}</td><td><input type="checkbox" data-perm="can_view_all_expenses" data-user="${u.id}" ${u.can_view_all_expenses?'checked':''} ${u.role==='admin'||u.deleted_at?'disabled':''}/></td><td><input type="checkbox" data-perm="can_download_receipts" data-user="${u.id}" ${u.can_download_receipts?'checked':''} ${u.role==='admin'||u.deleted_at?'disabled':''}/></td>`:''}<td>${status}</td><td>${actions}</td></tr>`;
  }).join('')||emptyRow(isAdmin?9:5,'Todavía no hay cuentas registradas.');

  $$('[data-perm]').forEach(ch=>ch.addEventListener('change',async()=>{const u=state.users.find(x=>x.id===Number(ch.dataset.user));const val={can_view_all_expenses:u.can_view_all_expenses,can_download_receipts:u.can_download_receipts};if(u.role==='checador')val.can_register_expenses=u.can_register_expenses;val[ch.dataset.perm]=ch.checked;try{await api(`/api/users/${u.id}`,{method:'PATCH',body:JSON.stringify(val)});u[ch.dataset.perm]=ch.checked;toast(ch.dataset.perm==='can_register_expenses'?'Permiso de gastos actualizado.':'Permiso actualizado.');}catch(e){ch.checked=!ch.checked;toast(e.message,'error');}}));
  $$('[data-add-projects]').forEach(b=>b.addEventListener('click',async()=>{const user=state.users.find(x=>x.id===Number(b.dataset.addProjects));const raw=prompt(`Agrega uno o varios proyectos para ${user?.name||'este responsable'}. Separa los nombres con comas:`);if(raw===null||!raw.trim())return;const names=[...new Set(raw.split(',').map(x=>x.trim()).filter(Boolean))];try{for(const project_name of names)await api('/api/projects',{method:'POST',body:JSON.stringify({responsible_user_id:user.id,project_name})});toast(`${names.length} proyecto(s) agregado(s).`);await renderUsers(root);}catch(e){toast(e.message,'error');}}));
  $$('[data-user-toggle]').forEach(b=>b.addEventListener('click',async()=>{try{await api(`/api/users/${b.dataset.userToggle||b.dataset.user}`,{method:'PATCH',body:JSON.stringify({active:b.dataset.active!=='true'})});toast('Estado de usuario actualizado.');await renderUsers(root);}catch(e){toast(e.message,'error');}}));
  $$('[data-reset]').forEach(b=>b.addEventListener('click',async()=>{const pw=prompt('Escribe una nueva contraseña (mínimo 8 caracteres):');if(!pw)return;if(pw.length<8)return toast('La contraseña debe tener al menos 8 caracteres.','error');try{await api(`/api/users/${b.dataset.reset}`,{method:'PATCH',body:JSON.stringify({password:pw})});toast('Contraseña actualizada.');}catch(e){toast(e.message,'error');}}));

  async function openEditUser(user){
    let projects=[...(user.responsible_projects||[])];
    let ownerId=Number(user.checker_owner_id||0);
    const modal=$('#modalRoot');
    modal.innerHTML=`<div class="modal-backdrop" id="editUserBackdrop"><div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="editUserTitle"><div class="modal-head"><h3 id="editUserTitle">Editar usuario</h3><button type="button" class="modal-close" id="closeEditUser" aria-label="Cerrar">×</button></div><form id="editUserForm" class="form-grid">
      <label>Nombre completo<input name="name" required maxlength="160" value="${esc(user.name)}"/></label>
      <label>Correo electrónico<input name="email" type="email" required value="${esc(user.email)}"/></label>
      <label class="span-2">Nueva contraseña (opcional)<input name="password" type="password" minlength="8" placeholder="Déjalo vacío para conservar la actual"/><small class="field-hint">Si la cambias, debe tener al menos 8 caracteres.</small></label>
      <div class="span-2"><span class="field-label">Rol actual</span><div class="notice"><b>${esc(ROLE_LABEL[user.role]||user.role)}</b><br>El rol no se modifica desde esta ventana para conservar el historial y las relaciones de la cuenta. Si requiere otro rol, crea una cuenta nueva.</div></div>
      ${user.role==='responsable'&&isAdmin?`<div class="span-2"><div class="field-label">Proyectos asignados</div><p class="field-hint">Puedes agregar proyectos o quitar los que no tengan trabajadores ni checadores relacionados.</p><div class="project-create-row"><label>Nuevo proyecto<input id="editResponsibleProjectInput" maxlength="120" placeholder="Nombre del proyecto"/></label><button type="button" class="btn secondary" id="editAddResponsibleProject">＋ Agregar</button></div><div id="editResponsibleProjectChips" class="project-assignment-list"></div></div>`:''}
      ${user.role==='checador'?`<div class="span-2"><div class="field-label">Proyectos autorizados para este checador</div>${isAdmin?`<label>Responsable propietario<select id="editCheckerOwner" class="filter-select">${responsibleUsers.map(u=>`<option value="${u.id}" ${Number(user.checker_owner_id)===u.id?'selected':''}>${esc(u.name)}</option>`).join('')}</select></label>`:`<div class="notice">Responsable: <b>${esc(state.user.name)}</b></div>`}<div id="editCheckerProjects" class="project-assignment-list"><span class="muted">Cargando proyectos…</span></div></div>`:''}
      ${isAdmin&&user.role==='checador'?`<div class="span-2 notice"><label style="display:flex;align-items:flex-start;gap:9px;font-weight:650"><input type="checkbox" name="can_register_expenses" ${user.can_register_expenses?'checked':''} style="margin-top:2px"/> Autorizar que este checador registre gastos</label><small class="field-hint">Solo podrá registrar egresos con los fondos que le entregue su responsable.</small></div>`:''}
       ${isAdmin&&user.role!=='admin'&&user.role!=='checador'?`<div class="span-2"><div class="field-label">Permisos financieros</div><div class="toolbar"><label><input type="checkbox" name="can_view_all_expenses" ${user.can_view_all_expenses?'checked':''}/> Puede consultar gastos de todos</label><label><input type="checkbox" name="can_download_receipts" ${user.can_download_receipts?'checked':''}/> Puede descargar comprobantes generales</label></div></div>`:''}
      <div class="span-2 form-actions"><button type="button" class="btn secondary" id="cancelEditUser">Cancelar</button><button type="submit" class="btn primary">Guardar cambios</button></div>
    </form></div></div>`;
    const close=()=>{modal.innerHTML='';};
    $('#closeEditUser').addEventListener('click',close);$('#cancelEditUser').addEventListener('click',close);
    $('#editUserBackdrop').addEventListener('click',e=>{if(e.target.id==='editUserBackdrop')close();});
    const drawEditProjects=()=>{
      const box=$('#editResponsibleProjectChips');if(!box)return;
      box.innerHTML=projects.length?projects.map((x,i)=>`<span class="project-chip"><b>${esc(x)}</b><button type="button" data-edit-remove-project="${i}" aria-label="Quitar ${esc(x)}">×</button></span>`).join(''):'<span class="muted">No hay proyectos asignados.</span>';
      $$('[data-edit-remove-project]').forEach(b=>b.addEventListener('click',()=>{projects.splice(Number(b.dataset.editRemoveProject),1);drawEditProjects();}));
    };
    if(user.role==='responsable'&&isAdmin){
      drawEditProjects();
      $('#editAddResponsibleProject').addEventListener('click',()=>{const input=$('#editResponsibleProjectInput'),name=String(input.value||'').trim();if(!name)return toast('Escribe el nombre del proyecto.','error');if(name.length>120)return toast('Máximo 120 caracteres.','error');if(projects.some(x=>x.toLowerCase()===name.toLowerCase()))return toast('Ese proyecto ya está en la lista.','error');projects.push(name);input.value='';drawEditProjects();});
      $('#editResponsibleProjectInput').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('#editAddResponsibleProject').click();}});
    }
    async function loadEditCheckerProjects(){
      const currentOwner=isAdmin?Number($('#editCheckerOwner').value):ownerId;
      const box=$('#editCheckerProjects');if(!box)return;
      box.innerHTML='<span class="muted">Cargando proyectos…</span>';
      try{
        const data=await api(isAdmin?`/api/projects?responsible_id=${encodeURIComponent(currentOwner)}`:'/api/projects');
        const names=[...new Set((data.projects||[]).map(x=>x.project).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
        if(!names.length){box.innerHTML='<span class="muted">El responsable no tiene proyectos activos.</span>';return;}
        const selected=currentOwner===Number(user.checker_owner_id)?(user.checker_projects||[]):[];
        box.innerHTML=names.map(name=>`<label class="project-assignment-option"><input type="checkbox" name="edit_project_names" value="${esc(name)}" ${selected.includes(name)?'checked':''}/><span><b>${esc(name)}</b></span></label>`).join('');
      }catch(e){box.innerHTML=`<span class="form-error">${esc(e.message)}</span>`;}
    }
    if(user.role==='checador'){
      if(isAdmin)$('#editCheckerOwner').addEventListener('change',loadEditCheckerProjects);
      await loadEditCheckerProjects();
    }
    $('#editUserForm').addEventListener('submit',async e=>{
      e.preventDefault();const form=e.currentTarget,fd=new FormData(form),obj={name:String(fd.get('name')||'').trim(),email:String(fd.get('email')||'').trim()};
      const password=String(fd.get('password')||'');if(password)obj.password=password;
      if(isAdmin&&user.role==='responsable')obj.responsible_project_names=projects;
      if(user.role==='checador'){
        if(isAdmin)obj.checker_owner_id=Number($('#editCheckerOwner').value);
        obj.project_names=fd.getAll('edit_project_names');
        if(!obj.project_names.length)return toast('Selecciona al menos un proyecto para el checador.','error');
      }
      if(isAdmin&&user.role==='checador')obj.can_register_expenses=fd.has('can_register_expenses');
      if(isAdmin&&user.role!=='admin'&&user.role!=='checador'){obj.can_view_all_expenses=fd.has('can_view_all_expenses');obj.can_download_receipts=fd.has('can_download_receipts');}
      const button=form.querySelector('button[type=submit]');button.disabled=true;button.textContent='Guardando…';
      try{await api(`/api/users/${user.id}`,{method:'PATCH',body:JSON.stringify(obj)});close();toast('Usuario actualizado correctamente.');await renderUsers(root);}
      catch(err){toast(err.message,'error');button.disabled=false;button.textContent='Guardar cambios';}
    });
  }
  $$('[data-edit-user]').forEach(b=>b.addEventListener('click',()=>{const u=state.users.find(x=>x.id===Number(b.dataset.editUser));if(u&&!u.deleted_at)openEditUser(u);}));
  $$('[data-delete-user]').forEach(b=>b.addEventListener('click',async()=>{
    const u=state.users.find(x=>x.id===Number(b.dataset.deleteUser));if(!u)return;
    const answer=confirm(`¿Eliminar la cuenta de ${u.name} (${u.email})?\n\nSe bloqueará su acceso y dejará de aparecer como usuario activo. Se conservarán sus trabajadores, asistencias, gastos y registros históricos para no perder información.`);
    if(!answer)return;
    try{await api(`/api/users/${u.id}`,{method:'DELETE'});toast('Cuenta eliminada. El historial se conservó.');await renderUsers(root);}
    catch(e){toast(e.message,'error');}
  }));
  $$('[data-perm]').forEach(ch=>ch.addEventListener('change',async()=>{const u=state.users.find(x=>x.id===Number(ch.dataset.user));const val={can_view_all_expenses:u.can_view_all_expenses,can_download_receipts:u.can_download_receipts};if(u.role==='checador')val.can_register_expenses=u.can_register_expenses;val[ch.dataset.perm]=ch.checked;try{await api(`/api/users/${u.id}`,{method:'PATCH',body:JSON.stringify(val)});u[ch.dataset.perm]=ch.checked;toast(ch.dataset.perm==='can_register_expenses'?'Permiso de gastos actualizado.':'Permiso actualizado.');}catch(e){ch.checked=!ch.checked;toast(e.message,'error');}}));
  $$('[data-add-projects]').forEach(b=>b.addEventListener('click',async()=>{const user=state.users.find(x=>x.id===Number(b.dataset.addProjects));const raw=prompt(`Agrega uno o varios proyectos para ${user?.name||'este responsable'}. Separa los nombres con comas:`);if(raw===null||!raw.trim())return;const names=[...new Set(raw.split(',').map(x=>x.trim()).filter(Boolean))];try{for(const project_name of names)await api('/api/projects',{method:'POST',body:JSON.stringify({responsible_user_id:user.id,project_name})});toast(`${names.length} proyecto(s) agregado(s).`);await renderUsers(root);}catch(e){toast(e.message,'error');}}));
  $$('[data-user-toggle]').forEach(b=>b.addEventListener('click',async()=>{const id=b.dataset.userToggle;try{await api(`/api/users/${id}`,{method:'PATCH',body:JSON.stringify({active:b.dataset.active!=='true'})});toast('Estado de usuario actualizado.');await renderUsers(root);}catch(e){toast(e.message,'error');}}));
  $$('[data-reset]').forEach(b=>b.addEventListener('click',async()=>{const pw=prompt('Escribe una nueva contraseña (mínimo 8 caracteres):');if(!pw)return;if(pw.length<8)return toast('La contraseña debe tener al menos 8 caracteres.','error');try{await api(`/api/users/${b.dataset.reset}`,{method:'PATCH',body:JSON.stringify({password:pw})});toast('Contraseña actualizada.');}catch(e){toast(e.message,'error');}}));
}

async function ensureFaceModels(){
  if(!window.faceapi)throw new Error('No se pudo cargar el componente facial. Verifica la conexión a internet.');
  if(window.__cobanoFaceModels)return;
  const base='https://cdn.jsdelivr.net/gh/justadudewhohacks/face-api.js@master/weights';
  await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(base),faceapi.nets.faceLandmark68Net.loadFromUri(base),faceapi.nets.faceRecognitionNet.loadFromUri(base)]);
  window.__cobanoFaceModels=true;
}
async function openCamera(mode,personnelId=null,project=null){
  stopCamera();state.cameraMode=mode;state.cameraPersonnelId=personnelId;state.cameraProject=project;
  $('#modalRoot').innerHTML=`<div class="modal-backdrop"><div class="modal"><div class="modal-head"><div><h3>${mode==='enroll'?'Registrar plantilla facial':'Checador facial'}</h3><p class="muted" style="margin:5px 0 0;font-size:11px">${mode==='enroll'?'Alinea el rostro del trabajador en el centro de la cámara.':`Proyecto: ${esc(project||'')}. Mira directamente a la cámara para validar tu identidad.`}</p></div><button class="modal-close" id="closeCamera">×</button></div><div class="camera-stage"><video id="cameraVideo" autoplay muted playsinline></video><div id="cameraLoading" class="camera-placeholder"><b>Preparando cámara…</b>Permite el acceso a la cámara cuando el navegador lo solicite.</div></div>${mode==='enroll'?'<label style="display:flex;align-items:flex-start;gap:9px;font-size:11px;color:#526579;margin-top:12px"><input id="faceConsent" type="checkbox" style="margin-top:2px"/> Confirmo que el trabajador recibió y aceptó el aviso de privacidad y otorgó consentimiento informado para registrar su plantilla facial.</label>':''}<div class="notice warning" style="margin-top:12px">El reconocimiento compara rasgos faciales, pero esta versión no incorpora una prueba de vida robusta. No uses el sistema como único mecanismo de validación contra suplantación.</div><div id="cameraMessage" class="form-error"></div><div class="form-actions"><button class="btn secondary" id="cancelCamera">Cancelar</button><button class="btn primary" id="scanFace" disabled>${mode==='enroll'?'Guardar rostro':'Registrar entrada'}</button></div></div></div>`;
  $('#closeCamera').addEventListener('click',closeCamera);$('#cancelCamera').addEventListener('click',closeCamera);$('#scanFace').addEventListener('click',scanFace);
  try{
    await ensureFaceModels();
    state.cameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640},height:{ideal:480}},audio:false});
    const video=$('#cameraVideo');video.srcObject=state.cameraStream;await video.play();$('#cameraLoading').classList.add('hidden');$('#scanFace').disabled=false;
  }catch(e){$('#cameraMessage').textContent=e.message||'No fue posible acceder a la cámara. Usa HTTPS o localhost y verifica los permisos.';$('#cameraLoading').innerHTML='<b>No se pudo iniciar la cámara</b>Verifica los permisos del navegador y que la página use HTTPS o localhost.';}
}
async function scanFace(){
  const btn=$('#scanFace'),msg=$('#cameraMessage');btn.disabled=true;btn.textContent='Analizando…';msg.textContent='';
  try{
    const video=$('#cameraVideo');
    const result=await faceapi.detectSingleFace(video,new faceapi.TinyFaceDetectorOptions({inputSize:320,scoreThreshold:.5})).withFaceLandmarks().withFaceDescriptor();
    if(!result)throw new Error('No se detectó un rostro claro. Mira al frente, mejora la iluminación e inténtalo nuevamente.');
    const descriptor=Array.from(result.descriptor);
    if(state.cameraMode==='enroll'){
      if(!$('#faceConsent')?.checked) throw new Error('Debes confirmar que existe consentimiento informado antes de guardar la plantilla facial.');
      await api(`/api/personnel/${state.cameraPersonnelId}/face`,{method:'POST',body:JSON.stringify({descriptor,consent:true})});
      toast('Plantilla facial guardada.');closeCamera();renderPersonnel($('#content'));
    }else{
      const response=await api('/api/attendance/face-checkin',{method:'POST',body:JSON.stringify({descriptor,date:mexicoDate(),project:state.cameraProject})});
      stopCamera();
      msg.className='face-success-card';
      msg.innerHTML=`<span class="face-success-icon">✓</span><div><strong>ASISTENCIA REGISTRADA</strong><h2>${esc(response.personnel_name)}</h2><p>Entrada: ${esc(response.entry_time)} · ${esc(response.date || localDate())}</p><small>Este resultado se cerrará automáticamente en 8 segundos.</small></div>`;
      btn.textContent='Registro completado';btn.disabled=true;
      toast(`Asistencia de ${response.personnel_name} registrada.`);
      if(state.view==='checker'&&state.cameraProject)await loadCheckerRoster(state.cameraProject,$('#content'));
      clearTimeout(state.cameraCloseTimer);state.cameraCloseTimer=setTimeout(closeCamera,8000);
    }
  }catch(e){msg.textContent=e.message;btn.disabled=false;btn.textContent=state.cameraMode==='enroll'?'Guardar rostro':'Registrar entrada';}
}
function stopCamera(){if(state.cameraStream){state.cameraStream.getTracks().forEach(t=>t.stop());state.cameraStream=null;}}
function closeCamera(){clearTimeout(state.cameraCloseTimer);state.cameraCloseTimer=null;stopCamera();$('#modalRoot').innerHTML='';}

$('#loginForm').addEventListener('submit',async e=>{e.preventDefault();$('#loginError').textContent='';try{const data=await api('/api/auth/login',{method:'POST',body:JSON.stringify({email:$('#loginEmail').value,password:$('#loginPassword').value})});showApp(data.user);}catch(err){$('#loginError').textContent=err.message;}});
$('#logoutBtn').addEventListener('click',async()=>{if(['admin','personal_admin'].includes(state.user?.role)&&'serviceWorker' in navigator){try{const registration=await navigator.serviceWorker.getRegistration();const subscription=await registration?.pushManager.getSubscription();if(subscription){await api('/api/push/unsubscribe',{method:'POST',body:JSON.stringify({endpoint:subscription.endpoint})});await subscription.unsubscribe();}}catch{}}try{await api('/api/auth/logout',{method:'POST'});}catch{}showLogin();});
$('#mobileMenu').addEventListener('click',()=>$('#appView').classList.toggle('mobile-menu-open'));
$('#mobileBackBtn').addEventListener('click',()=>{if(state.viewStack.length>1)history.back();else if(state.view!=='dashboard')navigate('dashboard');else $('#appView').classList.remove('mobile-menu-open');});
// Native browser/system back and iOS edge-swipe trigger popstate because each module is a history entry.
window.addEventListener('popstate',event=>{if(!state.user)return;const target=event.state?.cobano?event.state.view:(new URLSearchParams(location.search).get('view')||'dashboard');const idx=state.viewStack.lastIndexOf(target);state.viewStack=idx>=0?state.viewStack.slice(0,idx+1):[target];navigate(target,{history:false,force:true});$('#appView').classList.remove('mobile-menu-open');});
(async()=>{try{const me=await api('/api/auth/me');showApp(me.user);}catch{showLogin();}})();


// Instalación como aplicación web progresiva (PWA) en Android y navegadores compatibles.
let deferredInstallPrompt=null;
const installButtons=()=>$$('#installAppBtn, #installLoginBtn');
window.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault();deferredInstallPrompt=event;
  installButtons().forEach(btn=>{btn.classList.remove('hidden');btn.textContent='↓ Instalar app';});
});
if(window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone===true){installButtons().forEach(btn=>btn.classList.add('hidden'));}
window.addEventListener('appinstalled',()=>{
  deferredInstallPrompt=null;installButtons().forEach(btn=>btn.classList.add('hidden'));
  toast('PERSONAL CÓBANO quedó instalada en este dispositivo.');
});
if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('/service-worker.js').catch(err=>console.warn('No se pudo registrar el modo instalable:',err)));}
document.addEventListener('click',async event=>{
  const btn=event.target.closest?.('#installAppBtn, #installLoginBtn');if(!btn)return;
  if(deferredInstallPrompt){deferredInstallPrompt.prompt();const choice=await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;if(choice?.outcome==='accepted')installButtons().forEach(x=>x.classList.add('hidden'));return;}
  const isIOS=/iphone|ipad|ipod/i.test(navigator.userAgent);
  alert(isIOS?'Para instalar PERSONAL CÓBANO en iPhone: abre este sitio en Safari, pulsa Compartir y selecciona “Agregar a pantalla de inicio”.':'Para instalar PERSONAL CÓBANO: abre el menú ⋮ del navegador y selecciona “Instalar aplicación” o “Agregar a pantalla principal”.');
});
