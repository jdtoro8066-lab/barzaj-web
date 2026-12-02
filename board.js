'use strict';
const $ = id => document.getElementById(id);
const api = window.desktop;
const workspace = $('workspace');
const world = $('world');
const defaults = {provider:'local',endpoint:'http://localhost:11434/v1',model:'',imageModel:'',repo:''};
const viewport = {x:0,y:0,zoom:1};
const cache = new Map();
let state = {items:[],settings:{...defaults}};
let layerBeingDragged;
let selected, drag, activePanel = null, plan;
let messages = [];
let undo = [];

let connectionCheck=0;
async function prepareLocalChat() {
  const check=++connectionCheck;
  const {provider,endpoint,model}=state.settings;
  const label=$('local-status');
  label.textContent='';
  if(activePanel!=='ai' || provider!=='local' ||
     !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):11434\/v1\/?$/i.test(endpoint)) return;
  label.textContent='Conectando con Ollama…';
  try {
    const models=await api['ollama-models'](endpoint);
    if(check!==connectionCheck) return;
    const chosen=model || models[0];
    if(!models.includes(chosen)) {
      label.textContent=models.length?'Ollama conectado. Elige un modelo instalado: '+models.join(', '):'Ollama conectado. Instala un modelo para conversar.';
      return;
    }
    if(!model) { $('model').value=state.settings.model=chosen; save(); }
    label.textContent='Ollama conectado. Cargando '+chosen+'…';
    const ready=await api['ollama-warm'](endpoint,chosen).catch(()=>false);
    if(check===connectionCheck) label.textContent=ready?'Ollama conectado · '+chosen+' listo.':'Ollama conectado. No se pudo precargar el modelo.';
  } catch {
    if(check===connectionCheck) label.textContent='Ollama no respondió. Comprueba que Ollama esté abierto y permita solicitudes desde este sitio.';
  }
}
function status(message) { $('status').textContent = message; }
function report(error) { status(error.message.replace(/^Error invoking remote method '[^']+': Error: /,'')); }
function run(action) { return (...args) => Promise.resolve().then(()=>action(...args)).catch(report); }
function save() {
  api.save(state).then(()=>status('Guardado en este navegador')).catch(report);
}
function remember() {
  undo.push(JSON.stringify(state.items));
  if(undo.length>40) undo.shift();
}
function commit(change) { remember(); change(); render(); save(); }
function button(label, action, title=label) {
  const node = document.createElement('button');
  node.textContent=label;
  node.title=title;
  node.setAttribute('aria-label',title);
  node.onclick=run(action);
  return node;
}
function node(tag, text, className='') {
  const element=document.createElement(tag);
  element.textContent=text;
  element.className=className;
  return element;
}
function camera() {
  world.style.transform='translate('+viewport.x+'px,'+viewport.y+'px) scale('+viewport.zoom+')';
  $('reset').textContent=Math.round(100*viewport.zoom)+' %';
}
function zoom(factor,x=workspace.clientWidth/2,y=workspace.clientHeight/2) {
  const next=Math.max(.08,Math.min(4,viewport.zoom*factor));
  viewport.x=x-(x-viewport.x)*next/viewport.zoom;
  viewport.y=y-(y-viewport.y)*next/viewport.zoom;
  viewport.zoom=next;
  camera();
}
function center(item) {
  viewport.x=workspace.clientWidth/2-(item.x+item.w/2)*viewport.zoom;
  viewport.y=workspace.clientHeight/2-(item.y+item.h/2)*viewport.zoom;
  camera();
}
function select(item) { selected=item?.id; render(); }
function applyGeometry(element,item) {
  Object.assign(element.style,{left:item.x+'px',top:item.y+'px',width:item.w+'px',height:item.h+'px'});
}
function render() {
  const scroll=$('layers').parentElement.scrollTop;
  world.replaceChildren();
  $('layers').replaceChildren();
  $('sections').replaceChildren();
  $('empty').hidden=state.items.some(item=>!item.hidden);
  state.items.forEach(item=>{
    if(item.kind==='section') $('sections').append(button(item.name,()=>{select(item);center(item);}));
    if(item.hidden) return;
    const element=node('article','', ['item',item.kind,item.locked?'locked':'',item.id===selected?'selected':''].join(' '));
    element.dataset.id=item.id;
    if (item.joined) {
      element.classList.add('joined');
      element.title = item.name;
    }
    applyGeometry(element,item);
    if (!item.joined) element.append(node('strong',item.name));
    if(item.kind==='note') element.append(node('p',item.body || ''));
    if(item.kind==='file') {
      if(item.preview) {
        const media=node('div','','media');
        const image=document.createElement('img');
        image.alt=item.name;
        image.loading='lazy';
        const rotation=((item.rotation||0)%360+360)%360;
        if(rotation) image.dataset.rotation=String(rotation);
        if(!cache.has(item.preview)) cache.set(item.preview,api['asset-url'](item.preview));
        cache.get(item.preview).then(url=>{image.src=url;}).catch(report);
        image.onerror=()=>media.replaceWith(node('div','Vista previa no disponible','filetype'));
        media.append(image);
        element.append(media);
      } else element.append(node('div',item.original.split('.').pop().toUpperCase(),'filetype'));
    }
    if(!item.locked) element.append(node('div','','resize'));
    world.append(element);
  });
  [...state.items].reverse().forEach(item=>{
    const layer=node('div','','layer');
    const pick=button(item.name,()=>{select(item);center(item);});
    pick.className='pick'+(item.id===selected?' active':'');
    if(item.kind==='file'&&!item.locked&&!item.hidden) {
      pick.draggable=true;
      pick.title='Arrastra esta capa al lienzo para moverla';
      pick.addEventListener('dragstart',event=>{
        layerBeingDragged=item.id;
        event.dataTransfer.effectAllowed='move';
        event.dataTransfer.setData('application/x-barzaj-layer',item.id);
      });
      pick.addEventListener('dragend',()=>{layerBeingDragged=undefined;});
    }
    layer.append(pick,button(item.hidden?'○':'◉',()=>commit(()=>{item.hidden=!item.hidden;}),item.hidden?'Mostrar':'Ocultar'),
      button(item.locked?'🔒':'◇',()=>commit(()=>{item.locked=!item.locked;}),item.locked?'Desbloquear':'Bloquear'));
    $('layers').append(layer);
  });
  $('layers').parentElement.scrollTop=scroll;
  inspector();
}
function deleteLayer(item) {
  if (!item || item.locked) return;
  commit(()=>{
    state.items=state.items.filter(layer=>layer.id!==item.id);
    selected=null;
  });
}
function canRotate(item) {
  return Boolean(item&&item.kind==='file'&&item.preview&&!item.locked);
}
function rotateLayer(item) {
  if (!canRotate(item)) return;
  const next=((item.rotation||0)+90)%360;
  commit(()=>{item.rotation=next;});
  status('Orientación de imagen: '+next+'°');
}
function inspector() {
  const item=state.items.find(item=>item.id===selected);
  $('right').hidden=!item&&!activePanel;
  $('delete-layer').disabled=!item||item.locked;
  $('rotate-image').disabled=!canRotate(item);
  $('improve-image').disabled=item?.kind!=='file'||!item.preview;
  $('ai-toggle').setAttribute('aria-pressed',String(activePanel==='ai'));
  $('image-toggle').setAttribute('aria-pressed',String(activePanel==='image'));
  $('panel-title').textContent=activePanel==='image'?'Chat de imágenes':activePanel==='ai'?'IA':'Propiedades';
  $('ai-panel').hidden=activePanel!=='ai';
  $('image-panel').hidden=activePanel!=='image';
  const panel=$('inspector');
  panel.replaceChildren();
  if(!item) return;
  function field(label,tag,value,update) {
    const wrapper=node('label',label);
    const input=document.createElement(tag);
    input.value=value;
    input.disabled=item.locked;
    input.onchange=()=>{const next=input.value;commit(()=>update(next));};
    wrapper.append(input);
    panel.append(wrapper);
  }
  field('Nombre','input',item.name,value=>{item.name=value.trim()||item.name;});
  if(item.kind==='note') field('Texto','textarea',item.body,value=>{item.body=value;});
  const row=node('div','','row');
  function reorder(step) {
    const old=state.items.indexOf(item);
    const next=old+step;
    if(next<0||next>=state.items.length) return;
    commit(()=>{state.items.splice(old,1);state.items.splice(next,0,item);});
  }
  row.append(button('↑',()=>reorder(1),'Subir capa'),button('↓',()=>reorder(-1),'Bajar capa'));
  const remove=button('Eliminar',()=>deleteLayer(item));
  remove.disabled=item.locked;
  row.append(remove);
  if(item.kind==='file') {
    const rotate=button('↻ Cambiar orientación',()=>rotateLayer(item),'Rotar imagen 90°');
    rotate.disabled=!canRotate(item);
    row.append(rotate);
    row.append(button('Descargar original',async()=>{if(await api.download(item.asset,item.original)) status('Original guardado.');}));
    const attach=button('Adjuntar vista previa',async()=>{
      const {files,errors}=await api.import(true);
      if(errors.length) status(errors.join(' · '));
      if(files.length) commit(()=>{item.preview=files[0].id;});
    });
    attach.disabled=item.locked;
    attach.dataset.browserPreview='true';
    row.append(attach);
  }
  panel.append(row);
}
function make(kind,index=0) {
  return {id:crypto.randomUUID(),kind,name:kind==='section'?'Nueva sección':'Nueva nota',body:'',
    x:(workspace.clientWidth*.25-viewport.x)/viewport.zoom+index*26,
    y:(workspace.clientHeight*.22-viewport.y)/viewport.zoom+index*26,
    w:kind==='section'?560:260,h:kind==='section'?360:175,hidden:false,locked:false};
}
function addFiles(files) {
  if(!files.length) return;
  commit(()=>files.forEach((file,index)=>{
    const item={...make('file',index),name:file.name,asset:file.id,original:file.name,preview:file.preview,w:300,h:230};
    state.items.push(item);selected=item.id;
  }));
}
if(api) {
  $('section').onclick=()=>commit(()=>{const item=make('section');state.items.unshift(item);selected=item.id;});
  $('note').onclick=()=>commit(()=>{const item=make('note');state.items.push(item);selected=item.id;});
  $('import').onclick=run(async()=>{
    const {files,errors}=await api.import(false);
    addFiles(files);
    if(errors.length) status(errors.join(' · '));
  });
  const togglePanel=panel=>{activePanel=activePanel===panel?null:panel;inspector();prepareLocalChat();};
  $('ai-toggle').onclick=()=>togglePanel('ai');
  $('image-toggle').onclick=()=>togglePanel('image');
  $('delete-layer').onclick=()=>deleteLayer(state.items.find(item=>item.id===selected));
  const improveDialog=$('improve-dialog');
  const improveRun=$('improve-run');
  const improveClose=$('improve-close');
  let sourceForImprovement;
  $('improve-image').onclick=()=>{
    sourceForImprovement=state.items.find(item=>item.id===selected && item.preview);
    if(!sourceForImprovement) return;
    $('improve-name').textContent=sourceForImprovement.name;
    $('improve-progress').textContent='La mejora se aplica en la misma capa. Ctrl+Z restaura la imagen anterior.';
    improveDialog.showModal();
  };
  improveClose.onclick=()=>improveDialog.close();
  improveDialog.addEventListener('cancel',event=>{
    if(improveRun.disabled) event.preventDefault();
  });
  improveRun.onclick=run(async()=>{
    const item=sourceForImprovement;
    if(!item || improveRun.disabled) return;
    const progress=$('improve-progress');
    const mode=$('improve-mode');
    const [method, scale]=mode.value.split(':');
    const factor=Number(scale);
    improveRun.disabled=improveClose.disabled=mode.disabled=true;
    progress.textContent=method==='quality'?'Ampliando y ajustando la nitidez…':'Cargando el modelo de NextGenUp…';
    try {
      const original=await api['asset-blob'](item.asset);
      const isRaster=original.type.startsWith('image/');
      const source=isRaster ? original : await api['asset-blob'](item.preview);
      const png=await window.improveBarzajImage(source,method,factor,percent=>{
        progress.textContent='Procesando imagen · '+percent+' %';
      });
      const name=(item.original||item.name).replace(/\.[^.]+$/,'');
      const suffix=factor===1?'mejorada':factor+'x';
      const file=await api['store-file'](new File([png],name+'-'+suffix+'.png',{type:'image/png'}));
      commit(()=>{
        item.preview=file.preview;
        if(isRaster) {
          item.asset=file.id;
          item.original=file.name;
        }
      });
      improveDialog.close();
    } catch(error) {
      progress.textContent=error.message;
    } finally {
      improveRun.disabled=improveClose.disabled=mode.disabled=false;
    }
  });
  $('rotate-image').onclick=()=>rotateLayer(state.items.find(item=>item.id===selected));
  $('minus').onclick=()=>zoom(1/1.2);
  $('plus').onclick=()=>zoom(1.2);
  $('reset').onclick=()=>{Object.assign(viewport,{x:0,y:0,zoom:1});camera();};
  workspace.addEventListener('wheel',e=>{
    if(e.target.closest('footer')) return;
    e.preventDefault(); const rect=workspace.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY*.0015),e.clientX-rect.left,e.clientY-rect.top);
  },{passive:false});
  workspace.addEventListener('dragover',event=>{
    if(!layerBeingDragged) return;
    event.preventDefault();
    event.dataTransfer.dropEffect='move';
  });
  workspace.addEventListener('drop',event=>{
    if(!layerBeingDragged) return;
    event.preventDefault();
    const item=state.items.find(entry=>entry.id===layerBeingDragged);
    layerBeingDragged=undefined;
    if(!item||item.locked||item.hidden) return;
    const rect=workspace.getBoundingClientRect();
    commit(()=>{
      item.x=(event.clientX-rect.left-viewport.x)/viewport.zoom-item.w/2;
      item.y=(event.clientY-rect.top-viewport.y)/viewport.zoom-item.h/2;
      selected=item.id;
    });
  });
  workspace.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('footer')) return;
    const element=e.target.closest('.item');
    const item=state.items.find(item=>item.id===element?.dataset.id);
    const resize=e.target.classList.contains('resize');
    select(item);
    if(item?.locked) return;
    const fresh=[...world.children].find(el=>el.dataset.id===item?.id);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,item,fresh,resize,start:item?{...item}:{...viewport},before:item?JSON.stringify(state.items):null};
    workspace.setPointerCapture(e.pointerId);
    if(item?.kind==='file'&&!resize) fresh?.classList.add('moving-image');
    workspace.classList.add('dragging');
  });
  workspace.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.id) return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!drag.item) {viewport.x=drag.start.x+dx;viewport.y=drag.start.y+dy;camera();return;}
    if(drag.resize) {
      drag.item.w=Math.max(125,drag.start.w+dx/viewport.zoom);
      drag.item.h=Math.max(80,drag.start.h+dy/viewport.zoom);
    } else {
      drag.item.x=drag.start.x+dx/viewport.zoom;
      drag.item.y=drag.start.y+dy/viewport.zoom;
    }
    applyGeometry(drag.fresh,drag.item);
  });
  function finishDrag() {
    if(drag?.item && drag.before!==JSON.stringify(state.items)) {
      undo.push(drag.before);
      if(undo.length>40) undo.shift();
      save();
    }
    drag?.fresh?.classList.remove('moving-image');
    drag=null;
    workspace.classList.remove('dragging');
  }
  workspace.addEventListener('pointerup',finishDrag);
  workspace.addEventListener('pointercancel',finishDrag);
  workspace.addEventListener('lostpointercapture',finishDrag);
  document.addEventListener('keydown',e=>{
    if(e.target.closest?.('input, textarea, select, [contenteditable], dialog')) return;
    if(e.key==='Delete'&&!e.ctrlKey&&!e.metaKey&&!e.altKey) {
      const item=state.items.find(item=>item.id===selected);
      if(item&&!item.locked) { e.preventDefault();deleteLayer(item); }
      return;
    }
    if(!((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z')||!undo.length) return;
    e.preventDefault();state.items=JSON.parse(undo.pop());render();save();
  });
  $('update').onclick=run(async()=>{
    status('Consultando actualizaciones de Barzaj…');
    status(await api['check-update']());
  });
  api.onUpdateReady?.(message=>{
    if(!message.startsWith('No se aplicó')) $('update').textContent='Actualización lista';
    status(message);
  });
}
const settingsFields=['provider','endpoint','model','imageModel'];
const providerUrls={local:defaults.endpoint,openai:'https://api.openai.com/v1',gemini:'https://generativelanguage.googleapis.com/v1beta/openai'};
const instructions='Responde en español. Para editar el tablero responde únicamente un JSON con {"actions":[...]} y sin bloques Markdown. Una acción tiene op y, excepto note/section, id existente. Operaciones: move con x,y absolutos; resize con w,h; rename con name; edit con body para notas; visibility con hidden booleano; lock con locked booleano; order con index; note o section con name, body, x,y opcionales; remove. Respeta capas bloqueadas. Si piden conversar, responde normalmente.';
function inventory() {
  return state.items.map(({id,kind,name,body,x,y,w,h,locked,hidden},index)=>({id,kind,name,body,x,y,w,h,locked,hidden,index}));
}
function chat(label,message) {
  $('chat').append(node('p',label+' · '+message));
  $('chat').scrollTop=$('chat').scrollHeight;
}
function propose(raw) {
  const actions=JSON.parse(raw.trim().replace(/^\x60{3}(json)?\s*/i,'').replace(/\s*\x60{3}$/,'')).actions;
  if(!Array.isArray(actions)||!actions.length||actions.length>100) throw Error('Se esperaba un JSON con una lista de acciones.');
  plan=actions;
  $('apply').hidden=false;
  chat('Propuesta',actions.map(action=>action.op+' · '+(action.name||state.items.find(item=>item.id===action.id)?.name||'')).join('\n'));
}
function changeBoard(actions) {
  const items=structuredClone(state.items);
  const number=(value,min,max)=>{
    if(!Number.isFinite(value)||value<min||value>max) throw Error('Valor numérico fuera de rango.');
    return value;
  };
  const string=value=>{
    if(typeof value!=='string'||value.length>10000) throw Error('Texto inválido.');
    return value;
  };
  const flag=value=>{
    if(typeof value!=='boolean') throw Error('Se esperaba verdadero o falso.');
    return value;
  };
  for(const action of actions) {
    const item=items.find(item=>item.id===action.id);
    if(action.op==='note'||action.op==='section') {
      const created=make(action.op);
      if(action.name!==undefined) created.name=string(action.name);
      if(action.body!==undefined&&action.op==='note') created.body=string(action.body);
      if(action.x!==undefined) created.x=number(action.x,-1e7,1e7);
      if(action.y!==undefined) created.y=number(action.y,-1e7,1e7);
      if(action.op==='section') items.unshift(created); else items.push(created);
      continue;
    }
    if(!item) throw Error('Una capa indicada ya no existe.');
    if(item.locked&&!['lock','visibility'].includes(action.op)) throw Error('La capa '+item.name+' está bloqueada.');
    switch(action.op) {
      case 'move': item.x=number(action.x,-1e7,1e7);item.y=number(action.y,-1e7,1e7);break;
      case 'resize': item.w=number(action.w,125,20000);item.h=number(action.h,80,20000);break;
      case 'rename': item.name=string(action.name);break;
      case 'edit':
        if(item.kind!=='note') throw Error('Solo las notas se pueden editar como texto.');
        item.body=string(action.body);break;
      case 'visibility': item.hidden=flag(action.hidden);break;
      case 'lock': item.locked=flag(action.locked);break;
      case 'order': {
        const index=Math.trunc(number(action.index,0,items.length-1));
        items.splice(items.indexOf(item),1);
        items.splice(index,0,item);break;
      }
      case 'remove': items.splice(items.indexOf(item),1);break;
      default: throw Error('Acción desconocida.');
    }
  }
  commit(()=>{state.items=items;});
  plan=null;
  $('apply').hidden=true;
}
if(api) {
  for(const field of settingsFields) {
    $(field).onchange=()=>{
      state.settings[field]=$(field).value.trim();
      if(field==='provider'||field==='endpoint') {
        $('key').value='';
        messages=[];
      }
      if(field==='provider'&&providerUrls[$(field).value]) {
        $('endpoint').value=state.settings.endpoint=providerUrls[$(field).value];
      }
      save();
      if(field!=='imageModel') prepareLocalChat();
    };
  }
  async function request(buttonId,task) {
    const trigger=$(buttonId);
    trigger.disabled=true;
    try {await api.key($('key').value);await task();}
    finally {trigger.disabled=false;}
  }
  $('include-board').onchange=()=>{messages=[];};
  $('send').onclick=run(()=>request('send',async()=>{
    const content=$('prompt').value.trim();
    if(!content||!state.settings.model) throw Error('Escribe un mensaje y el nombre del modelo.');
    const include=$('include-board').checked;
    const system={role:'system',content:include
      ? instructions+' Estado del tablero: '+JSON.stringify(inventory())
      : 'Responde en español. El estado del tablero solo está disponible al activar Incluir tablero.'};
    const message={role:'user',content};
    chat('Tú',content);
    $('ai-progress').textContent=state.settings.provider==='local'?'Esperando a Ollama…':'Esperando al proveedor de IA…';
    try {
      const reply=await api.ai(state.settings,[system,...messages,message],false);
      if(include===$('include-board').checked) messages=[...messages,message,{role:'assistant',content:reply}].slice(-12);
      if(include&&/^\s*(?:\{|\x60{3})/.test(reply)&&reply.includes('"actions"')) propose(reply);
      else chat('IA',reply);
    } catch(error) {
      chat('Error',error.message.replace(/^Error invoking remote method '[^']+': Error: /,''));
      throw error;
    } finally {$('ai-progress').textContent='';}
  }));
  $('apply').onclick=run(()=>changeBoard(plan));
  function imageChat(text) {
    const log=$('image-chat');
    log.append(node('p',text));
    log.scrollTop=log.scrollHeight;
  }
  async function generateImage(produce) {
    const prompt=$('image-prompt').value.trim();
    if(!prompt) throw Error('Escribe una instrucción en el chat de imágenes.');
    imageChat('Tú · '+prompt);
    try {
      const files=await produce(prompt);
      addFiles(files);
      imageChat(files.length===1?'Imagen añadida al tablero.':files.length+' imágenes añadidas al tablero.');
    } catch(error) {
      imageChat(error.message.replace(/^Error invoking remote method '[^']+': Error: /,''));
      throw error;
    }
  }
  $('generate').onclick=run(()=>request('generate',async()=>{
    if(!state.settings.imageModel) throw Error('Configura el proveedor en IA y escribe el modelo de imágenes.');
    await generateImage(async prompt=>[await api.ai(state.settings,[{role:'user',content:prompt}],true)]);
  }));
  api.onHordeProgress?.(message=>{$('horde-progress').textContent=message;});
  $('horde-generate').onclick=run(async()=>{
    const button=$('horde-generate');
    const cancel=$('horde-cancel');
    button.disabled=true;
    cancel.hidden=false;
    cancel.disabled=false;
    try {
      await generateImage(async prompt=>[await api['horde-generate'](prompt)]);
      $('horde-progress').textContent='Imagen añadida al tablero.';
    } catch(error) {
      $('horde-progress').textContent='La generación se detuvo. Consulta el mensaje en el chat de imágenes.';
      throw error;
    } finally {button.disabled=false;cancel.hidden=true;}
  });
  $('horde-cancel').onclick=run(async()=>{
    if(await api['horde-cancel']()) {
      $('horde-cancel').disabled=true;
      $('horde-progress').textContent='Cancelando solicitud…';
    }
  });
  $('flow').onclick=run(()=>api.flow());
  $('flow-activate').onclick=run(async()=>{
    await api['flow-copy-code']();
    $('flow-help').textContent='En la pestaña de tu proyecto, abre la extensión y pulsa Conectar este proyecto.';
    status('Código preparado para la extensión de Flow.');
  });
  let receivingFlow=false;
  let readingFlow=false;
  async function readFlow() {
    if (readingFlow || !receivingFlow) return;
    readingFlow=true;
    try {
      const {connected,files}=await api['flow-sync-state']();
      if (receivingFlow) $('flow-sync-state').textContent=connected
        ? 'Deja abierto el proyecto. Genera en Flow para recibir las imágenes aquí.'
        : 'Esperando el proyecto conectado en Edge o Chrome.';
      if (files.length) {addFiles(files);imageChat(files.length+' imagen(es) recibidas desde Flow.');}
    } finally {readingFlow=false;}
  }
  $('flow-sync').onclick=run(async()=>{
    await api['flow-sync'](!receivingFlow);
    receivingFlow=!receivingFlow;
    $('flow-sync').textContent=receivingFlow?'Pausar recepción':'Recibir imágenes de Flow';
    $('flow-sync').setAttribute('aria-pressed',String(receivingFlow));
    $('flow-sync-state').textContent=receivingFlow?'Comprobando conexión…':'Recepción pausada.';
    await readFlow();
  });
  setInterval(run(readFlow),1200);
  $('flow-generate').onclick=run(async()=>{
    const button=$('flow-generate');
    button.disabled=true;
    $('flow-cancel').hidden=false;
    try {
      status('Esperando las imágenes de Google Flow…');
      await generateImage(prompt=>api['flow-generate'](prompt));
    } finally {button.disabled=false;$('flow-cancel').hidden=true;}
  });
  $('flow-cancel').onclick=run(()=>api['flow-cancel']());
  $('copy').onclick=run(async()=>{
    await api['copy-text'](instructions+'\nEstado del tablero:\n'+JSON.stringify(inventory(),null,2));
    status('Copia lista para pegar en ChatGPT u otro chat.');
  });
  $('paste').onclick=run(async()=>propose(await api['read-text']()));
  $('reference').onclick=run(()=>request('reference',async()=>{
    const item=state.items.find(item=>item.id===selected);
    if(!item?.preview||!state.settings.model) throw Error('Selecciona una capa con vista previa y configura un modelo de visión.');
    if(!window.confirm('La vista previa de esta capa se enviará al proveedor configurado. ¿Continuar?')) return;
    status('Analizando referencia…');
    const reply=await api['reference'](state.settings,item.preview,$('image-prompt').value.trim());
    $('image-prompt').value=reply;
    imageChat('Referencia · '+reply);
    status('Instrucción visual preparada.');
  }));
  async function loadScenarios() {
    const response = await fetch('escenarios.json');
    if (!response.ok) throw Error('No se pudieron cargar los escenarios.');
    return response.json();
  }

  async function joinSavedScenarios(items) {
    if (!items.some(item => !item.joined && /^escenarios\/0[1-6]_[\w]+-(Referencia|Fondo|Piso)\.png$/.test(item.asset || ''))) {
      return false;
    }
    const preset = new Map((await loadScenarios()).filter(item => item.joined).map(item => [item.id, item]));
    const current = new Map(items.map(item => [item.id, item]));
    for (const [first, last] of [[2, 7], [9, 14], [15, 20]]) {
      const ids = Array.from({ length: last - first + 1 }, (_, i) => 'barzaj-miro-' + (first + i));
      const anchor = ids.find(id => current.has(id));
      if (!anchor) continue;
      const dx = current.get(anchor).x - preset.get(anchor).x;
      const dy = current.get(anchor).y - preset.get(anchor).y;
      for (const id of ids) {
        const item = current.get(id);
        if (!item || item.joined) continue;
        const layout = preset.get(id);
        Object.assign(item, { x: layout.x + dx, y: layout.y + dy, w: layout.w, h: layout.h, joined: true });
      }
    }
    return true;
  }

  function showScenarios(section) {
    viewport.zoom = Math.max(.08, Math.min(.8, (workspace.clientWidth - 32) / section.w));
    viewport.x = 16 - section.x * viewport.zoom;
    viewport.y = 16 - section.y * viewport.zoom;
    camera();
  }

  $('scenarios').onclick = run(async () => {
    const existing = state.items.find(item => item.id === 'barzaj-miro-1');
    if (existing) {
      showScenarios(existing);
      return;
    }
    const items = await loadScenarios();
    if (state.items.some(item => item.id === 'barzaj-miro-1')) return;
    const top = state.items.reduce((bottom, item) => Math.max(bottom, item.y + item.h + 100), 0);
    for (const item of items) item.y += top;
    commit(() => {
      const existingIds = new Set(state.items.map(item => item.id));
      state.items.push(...items.filter(item => !existingIds.has(item.id)));
    });
    showScenarios(items[0]);
  });

  function downloadBlob(file, filename) {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function exportBoard(buttonId, exporter, filename, progressLabel, readyLabel) {
    $(buttonId).onclick = run(async () => {
      const trigger = $(buttonId);
      trigger.disabled = true;
      try {
        const file = await exporter(structuredClone(state.items),
          id => api['asset-blob'](id), (current, total) => status(progressLabel + ' · ' + Math.floor(100 * current / total) + ' %'));
        downloadBlob(file, filename);
        status(readyLabel);
      } finally {
        trigger.disabled = false;
      }
    });
  }

  exportBoard('export-psb', window.exportBarzajPsb, 'Barzaj-El-Octavo-Nombre.psb', 'Exportando PSB', 'PSB listo para descargar.');
  exportBoard('export-pdf', window.exportBarzajPdf, 'Barzaj-El-Octavo-Nombre.pdf', 'Generando PDF', 'PDF listo para descargar.');

  api.load().then(async saved=>{
    if (saved) {
      const retired = new Set(Array.from({ length: 8 }, (_, i) => 'barzaj-miro-' + (i + 21)));
      const items = saved.items.filter(item => !retired.has(item.id));
      state = {items,settings:{...defaults,...saved.settings}};
      try {
        const joined = await joinSavedScenarios(items);
        if (joined || items.length !== saved.items.length) await api.save(state);
      } catch (error) {
        report(error);
      }
    }
    else {
      try {
        state.items = await loadScenarios();
        await api.save(state);
      } catch (error) {
        report(error);
      }
    }
    for(const field of settingsFields) $(field).value=state.settings[field];
    render();
    prepareLocalChat();
    const route = state.items.find(item => item.id === 'barzaj-miro-1');
    if (route) showScenarios(route);
    $('section').disabled=$('note').disabled=$('import').disabled=$('scenarios').disabled=$('export-psb').disabled=$('export-pdf').disabled=false;
  }).catch(report);
}
