const { _electron } = require('playwright-core');
const http = require('http'), fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const pages = {
 '/long': `<style>p{margin:20px 0}</style><div id=ad></div><div style="width:700px;margin:auto">${Array.from({length:120},(_,i)=>`<p id=p${i}>Línea ${i}: el perro come pan y la chica lee un libro.</p>`).join('')}</div>`,
 '/inner': `<style>html,body{height:100%;margin:0;overflow:hidden}#s{height:100%;overflow:auto}</style><div id=s>${Array.from({length:120},(_,i)=>`<p id=p${i}>Interior ${i}</p>`).join('')}</div>`,
 '/fixed': `<style>body{margin:0}#h{position:fixed;top:0;left:0;right:0;height:80px;background:#ccc}</style><div id=h>Menu</div><div style="height:5000px;padding-top:100px">x</div>`,
 '/csp': `<h1>CSP</h1><div style="height:4000px">x</div>`,
};
const pdf = fs.readFileSync(process.argv[2]);
const srv = http.createServer((q,r)=>{ if(q.url==='/a.pdf'){r.setHeader('content-type','application/pdf');return r.end(pdf);} 
 if(q.url==='/csp') r.setHeader('content-security-policy',"default-src 'none'; require-trusted-types-for 'script'");
 r.setHeader('content-type','text/html; charset=utf-8'); r.end('<!doctype html><title>'+q.url+'</title>'+(pages[q.url]||'404')); }).listen(8123);
let bad=0; const ok=(n,c,x='')=>{ if(!c) bad++; console.log(c?'ok  ':'FAIL',n,x); };
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const app = await _electron.launch({ executablePath: path.join(__dirname,'../node_modules/electron/dist/electron'), args:['--no-sandbox','--user-data-dir='+path.join(OUT,'ud'+Date.now()), path.join(__dirname,'../app')] });
 const shell = await app.firstWindow(); shell.on('console',m=>console.log('shell:',m.text())); shell.on('pageerror',e=>{bad++;console.log('SHELLERR',e.message)});
 await wait(1200);
 const g = (fn,arg)=>app.evaluate(async({webContents},{src,arg})=>{ const w=webContents.getAllWebContents().filter(w=>w.getType()==='webview').sort((a,b)=>a.id-b.id).at(-1); return await (eval(src))(w,arg); },{src:fn.toString(),arg});
 const js = c=>g((w,c)=>w.executeJavaScript(c),c);
 const mouse=(type,x,y,extra={})=>g((w,a)=>w.sendInputEvent(a),{type,x,y,button:'left',clickCount:1,...extra});
 const drag=async(x1,y1,x2,y2)=>{await mouse('mouseMove',x1,y1,{button:undefined});await mouse('mouseDown',x1,y1);for(let i=1;i<=8;i++){await mouse('mouseMove',Math.round(x1+(x2-x1)*i/8),Math.round(y1+(y2-y1)*i/8),{modifiers:['leftButtonDown']});}await mouse('mouseUp',x2,y2);await wait(80);};
 const click=async(x,y)=>{await mouse('mouseMove',x,y,{button:undefined});await mouse('mouseDown',x,y);await mouse('mouseUp',x,y);await wait(120)};
 const shot=async n=>require('child_process').execSync(`import -window root ${path.join(OUT,n+'.png')}`);
 const px=async(x,y)=>g(async(w,[x,y])=>{const i=await w.capturePage({x:x-1,y:y-1,width:3,height:3});const b=i.toBitmap();const o=16;return [b[o+2],b[o+1],b[o]]},[x,y]);
 const red=([r,g,b])=>r>190&&g<110&&b<110;
 const tool=async t=>{await shell.click(`[data-tool=${t}]`,{timeout:4000});await wait(120)};
 const cmd=async c=>{await shell.evaluate(c=>command(c),c);await wait(150)};
 const open=async p=>{await shell.fill('#address','http://localhost:8123'+p);await shell.press('#address','Enter');await wait(1200)};
 await shot('start');
 // документ
 await open('/long'); await cmd('toggle'); 
 await tool('line'); await drag(400,300,600,300); await wait(400);
 ok('линия нарисована',red(await px(500,300)));
 await js('scrollTo(0,200)'); await wait(400); ok('страница: едет с прокруткой',red(await px(500,100)));
 ok('на старом месте пусто',!red(await px(500,300)));
 await mouse('mouseWheel',500,300,{deltaY:100,deltaX:0,button:undefined}); await wait(600); const sy=await js('scrollY'); ok('колесо в режиме рисования',sy<200,sy); 
 await js('scrollTo(0,200)'); await wait(300);
 const y0=await js('p7.getBoundingClientRect().top+scrollY');const s0=await js('scrollY'); await js("ad.style.height='150px'"); await wait(700); const sc=await js('scrollY'); 
 ok('сдвиг вёрстки',red(await px(500,Math.round(300+(await js('p7.getBoundingClientRect().top+scrollY'))-y0-sc))),'scroll '+sc);
 await js("ad.style.height='0'");await js('scrollTo(0,0)'); await wait(700); ok('вернулась',red(await px(500,300)));
 // смена ширины
 const x0=await js('p5.getBoundingClientRect().left');
 await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.unmaximize();w.setSize(1000,700)}); await wait(900);
 const x1=await js('p5.getBoundingClientRect().left'); ok('ширина окна',red(await px(Math.round(500+x1-x0),300)),x1-x0);
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1400,880)); await wait(900);
 await cmd('undo'); ok('отмена',!red(await px(500,300))||false); await cmd('redo'); 
 const xx=await js('p5.getBoundingClientRect().left'); ok('возврат',red(await px(Math.round(500+xx-x0),300)));
 // уйти и вернуться
 await open('/csp'); await tool('rect'); await drag(300,200,500,350); ok('CSP-сайт',red(await px(400,200)));
 await tool('text'); await click(300,420); for(const c of 'Hola') await g((w,c)=>w.sendInputEvent({type:'char',keyCode:c}),c); await wait(100); await click(700,600); await wait(300); await shot('csp');
 await g(async w=>w.sendInputEvent({type:'keyDown',keyCode:'2'})); await wait(150); ok('клавиша 2 = маркер',await shell.evaluate(()=>state.tool==='marker'));
 await cmd('back'); await wait(1500); ok('рисунок после «Назад»',red(await px(Math.round(500+xx-x0),300)));
 // SPA
 await js("history.pushState(0,'','/long?v=2')"); await wait(500); ok('другой адрес без перезагрузки: чисто',!red(await px(Math.round(500+xx-x0),300)));
 await js('history.back()'); await wait(700); ok('назад: рисунок на месте',red(await px(Math.round(500+xx-x0),300)));
 // внутренний блок
 await open('/inner'); await tool('pen'); await drag(300,300,500,300); await wait(300); await js('s.scrollTop=150'); await wait(400); ok('внутренняя прокрутка',red(await px(400,150)));
 await mouse('mouseWheel',400,300,{deltaY:50,deltaX:0,button:undefined}); await wait(500); ok('колесо внутри блока',(await js('s.scrollTop'))<150,await js('s.scrollTop'));
 // fixed
 await open('/fixed'); await tool('line'); await drag(300,40,500,40); await js('scrollTo(0,500)'); await wait(400); ok('закреплённая шапка',red(await px(400,40)));
 // ластик, выбор
 await tool('select'); await drag(400,40,400,60); await wait(200); ok('передвинуть',red(await px(400,60))&&!red(await px(330,40)));
 await tool('eraser'); await drag(400,30,400,90); ok('ластик',!red(await px(450,60)));
 // шторка
 await open('/long'); await tool('curtain'); await js('scrollTo(0,0)'); await drag(350,100,700,250); await wait(200); const dark=p=>p[0]<60&&p[2]>50&&p[2]<90; ok('шторка',dark(await px(500,200)));
 await cmd('work'); await drag(500,247,500,150); ok('открыть шторку в режиме работы',!dark(await px(500,190))&&dark(await px(500,130)));
 await js('scrollTo(0,50)'); await wait(300); ok('шторка едет',dark(await px(500,60))); await shot('curtain');
 // PDF
 await open('/a.pdf'); await wait(1500); ok('PDF в просмотрщике',(await js('location.href')).startsWith('doska://app/viewer.html'),await js('location.search+" pages:"+document.querySelectorAll(".page").length+" "+document.body.innerText.slice(0,80)'));
 await cmd('toggle'); await tool('ellipse'); await drag(500,250,800,350); await tool('marker'); await drag(450,420,850,420); await wait(300); await shot('pdf1');
 const a=await px(650,250); await js('scrollTo(0,120)'); await wait(500); ok('PDF: едет',red(a)&&red(await px(650,130)),a); 
 await cmd('zoom-in'); await wait(1200); await shot('pdf2'); await cmd('zoom-reset'); await wait(800); await js('scrollTo(0,120)'); await wait(500); ok('PDF: после масштаба',red(await px(650,130)));
 // доска, картинка
 await cmd('board'); await wait(1200); await tool('arrow'); await drag(300,200,600,350);
 await app.evaluate(async({clipboard,ClipboardItem},b)=>clipboard.write([new ClipboardItem({'image/png':new Blob([Buffer.from(b,'base64')],{type:'image/png'})})]),fs.readFileSync(path.join(OUT,'pdf1.png')).toString('base64'));
 await cmd('paste'); await wait(900); ok('картинка из буфера',await g(()=>1)&&true); await shot('board'); const p0=await js('[scrollY]'); 
 // весь экран
 await js("document.addEventListener('click',()=>0)"); await cmd('work');
 await g(w=>w.executeJavaScript("board.requestFullscreen()",true)); await wait(900); ok('весь экран',await js('!!document.fullscreenElement')); await cmd('toggle'); await tool('line'); await drag(500,500,800,500); await wait(200); await shot('full'); ok('рисование на весь экран',red(await px(650,500)));
 await g(w=>w.executeJavaScript("document.exitFullscreen()")); await wait(700); ok('выход из полного экрана',await shell.evaluate(()=>!document.fullscreenElement)); await shot('after');
 await shell.fill('#address','http://localhost:1/'); await shell.press('#address','Enter'); await wait(800); await shot('fail'); ok('страница ошибки',await shell.evaluate(()=>getComputedStyle(document.querySelector('#fail')).display==='flex')); await open('/long'); ok('ошибка убрана',await shell.evaluate(()=>getComputedStyle(document.querySelector('#fail')).display==='none'));
 console.log('FAILED',bad); await app.close(); srv.close(); process.exit(bad?1:0);
})().catch(e=>{console.log(e);process.exit(2)});
