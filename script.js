/* ISEKAI SYSTEM — lightweight, progressive-enhancement interactions */
(()=>{
  'use strict';
  const $=(s,root=document)=>root.querySelector(s);
  const $$=(s,root=document)=>Array.from(root.querySelectorAll(s));
  const reduce=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const finePointer=window.matchMedia?.('(pointer: fine)').matches ?? false;

  // Scroll progress is cosmetic; keep it passive and safe on short pages.
  const progress=$('.progress-line');
  let scrollTick=false;
  const updateProgress=()=>{
    if(!progress)return;
    const max=document.documentElement.scrollHeight-window.innerHeight;
    progress.style.width=(max>0?Math.min(100,window.scrollY/max*100):0)+'%';
    scrollTick=false;
  };
  addEventListener('scroll',()=>{if(!scrollTick){scrollTick=true;requestAnimationFrame(updateProgress)}},{passive:true});
  updateProgress();

  // Reveal content progressively; show it immediately if the API is unavailable.
  const reveal=$$('.reveal');
  if('IntersectionObserver' in window){
    const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{
      if(entry.isIntersecting){entry.target.classList.add('visible');observer.unobserve(entry.target)}
    }),{threshold:.1});
    reveal.forEach(el=>observer.observe(el));
  }else reveal.forEach(el=>el.classList.add('visible'));

  // Mobile navigation: button works with touch, keyboard and assistive technology.
  const toggle=$('.menu-toggle'),nav=$('.topbar nav');
  if(toggle&&nav){
    toggle.addEventListener('click',()=>{
      const open=nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded',String(open));
      toggle.setAttribute('aria-label',open?'Close navigation':'Open navigation');
    });
    $$('a',nav).forEach(a=>a.addEventListener('click',()=>{
      nav.classList.remove('open');toggle.setAttribute('aria-expanded','false');
      toggle.setAttribute('aria-label','Open navigation');
    }));
    addEventListener('keydown',e=>{if(e.key==='Escape'){nav.classList.remove('open');toggle.setAttribute('aria-expanded','false')}});
  }

  // Pointer lighting and restrained card tilt only on fine-pointer devices.
  const glow=$('.pointer-glow');
  if(finePointer&&!reduce&&glow){
    addEventListener('pointermove',e=>{glow.style.left=e.clientX+'px';glow.style.top=e.clientY+'px'},{passive:true});
    $$('.feature-card').forEach(card=>{
      card.addEventListener('pointermove',e=>{
        const r=card.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;
        card.style.transform='perspective(900px) rotateY('+(x*4)+'deg) rotateX('+(-y*4)+'deg) translateY(-4px)';
      });
      card.addEventListener('pointerleave',()=>card.style.removeProperty('transform'));
    });
  }

  // Death-screen intro: session-only dismissal; never blocks links or page content.
  const intro=$('#horrorIntro'),accept=$('#acceptSystem');
  if(intro&&accept){
    const dismiss=()=>{
      intro.classList.add('dismissed');document.body.classList.add('system-awakened');
      try{sessionStorage.setItem('isekai-awakened','1')}catch(_){}
    };
    try{if(sessionStorage.getItem('isekai-awakened')==='1')intro.classList.add('dismissed')}catch(_){}
    accept.addEventListener('click',dismiss);
    addEventListener('keydown',e=>{if(e.key==='Enter'&&!intro.classList.contains('dismissed')&&e.target===document.body)dismiss()});
  }

  // Canvas effects are capped for mobile, paused in background tabs, and skipped for reduced motion.
  const setupCanvas=(canvasId,kind)=>{
    const canvas=$('#'+canvasId);
    if(!canvas||reduce)return;
    const ctx=canvas.getContext?.('2d');
    if(!ctx)return;
    let w=0,h=0,dpr=1,items=[],raf=0,last=0,scrollEnergy=0,lastY=scrollY;
    const resize=()=>{
      dpr=Math.min(devicePixelRatio||1,1.25);w=innerWidth;h=innerHeight;
      canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
      ctx.setTransform(dpr,0,0,dpr,0,0);
      const count=kind==='rain'?Math.min(24,Math.floor(w/24)):Math.min(34,Math.floor(w/30));
      items=Array.from({length:count},()=>({
        x:Math.random()*w,y:Math.random()*h,
        size:Math.random()*(kind==='rain'?1.1:1.6)+.4,
        speed:Math.random()*(kind==='rain'?1.0:.38)+.18,
        length:Math.random()*20+7,alpha:Math.random()*.22+.06,
        drift:(Math.random()-.5)*.2,phase:Math.random()*6
      }));
    };
    const onScroll=()=>{
      if(kind!=='rain')return;
      scrollEnergy=Math.min(18,scrollEnergy+Math.abs(scrollY-lastY)*.12);lastY=scrollY;
    };
    const draw=t=>{
      raf=0;
      if(document.hidden)return;
      const dt=Math.min(2,(t-last)/16.67||1);last=t;
      ctx.clearRect(0,0,w,h);
      for(const p of items){
        if(kind==='rain'){
          const speed=p.speed+scrollEnergy*.18;p.y+=speed*dt;
          p.x+=Math.sin(t*.001+p.phase)*.1*dt;
          const tail=Math.min(p.length+scrollEnergy*1.25,65);
          const gradient=ctx.createLinearGradient(p.x,p.y-tail,p.x,p.y);
          gradient.addColorStop(0,'rgba(150,5,20,0)');
          gradient.addColorStop(.72,'rgba(205,20,38,'+(p.alpha*.5)+')');
          gradient.addColorStop(1,'rgba(255,85,95,'+(p.alpha+scrollEnergy*.004)+')');
          ctx.strokeStyle=gradient;ctx.lineWidth=p.size;ctx.beginPath();ctx.moveTo(p.x,p.y-tail);ctx.lineTo(p.x,p.y);ctx.stroke();
        }else{
          ctx.fillStyle='rgba(211,35,49,'+p.alpha+')';ctx.beginPath();ctx.arc(p.x,p.y,p.size,0,Math.PI*2);ctx.fill();
          p.x+=p.drift*dt;
        }
        p.y+=kind==='rain'?0:p.speed*dt;
        if(p.y>h+70){p.y=-Math.random()*80;p.x=Math.random()*w}
        if(p.x<-5||p.x>w+5)p.x=Math.random()*w;
      }
      scrollEnergy*=.9;
      raf=requestAnimationFrame(draw);
    };
    const start=()=>{if(!raf&&!document.hidden)raf=requestAnimationFrame(draw)};
    const stop=()=>{if(raf)cancelAnimationFrame(raf);raf=0;ctx.clearRect(0,0,w,h)};
    resize();addEventListener('resize',resize,{passive:true});
    if(kind==='rain')addEventListener('scroll',onScroll,{passive:true});
    document.addEventListener('visibilitychange',()=>document.hidden?stop():start());
    start();
  };
  setupCanvas('bloodParticles','particles');
  setupCanvas('bloodRain','rain');

  // Load the compressed artwork payload once, then reuse it for hero, intro and scroll scene.\n  const cinematic=$('.cinematic-image');\n  if(cinematic){\n    fetch(cinematic.dataset.cinematicSrc).then(r=>{if(!r.ok)throw Error('artwork unavailable');return r.text()}).then(encoded=>{\n      const raw=atob(encoded.trim()),bytes=new Uint8Array(raw.length);\n      for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);\n      const url=URL.createObjectURL(new Blob([bytes],{type:'image/webp'}));\n      cinematic.src=url;document.documentElement.style.setProperty('--cinematic-art','url("'+url+'")');\n    }).catch(()=>{cinematic.src='assets/concept/1795943367223.png'});\n  }\n\n  // Artwork parallax follows scroll gently; static on touch and reduced-motion devices.\n  const cinematicImage=$('.cinematic-image');\n  if(cinematicImage&&!reduce&&finePointer&&'IntersectionObserver' in window){\n    let visible=false,parallaxTick=false;\n    const section=$('.cinematic-scroll');\n    const io=new IntersectionObserver(entries=>{visible=entries.some(e=>e.isIntersecting)},{rootMargin:'100px'});\n    if(section)io.observe(section);\n    addEventListener('scroll',()=>{if(!visible||parallaxTick)return;parallaxTick=true;requestAnimationFrame(()=>{const r=section.getBoundingClientRect();const offset=Math.max(-16,Math.min(16,(innerHeight/2-(r.top+r.height/2))*.025));cinematicImage.style.transform='translate3d(0,'+offset+'px,0)';parallaxTick=false})},{passive:true});\n  }\n\n  // Subtle cursor-following glass highlight; no tilt or pointer work on touch screens.
  if(finePointer&&!reduce){
    $$('.feature-card,.doc-card').forEach(el=>el.addEventListener('pointermove',e=>{
      const r=el.getBoundingClientRect();
      el.style.setProperty('--mx',(e.clientX-r.left)+'px');
      el.style.setProperty('--my',(e.clientY-r.top)+'px');
    },{passive:true}));
  }
})();
