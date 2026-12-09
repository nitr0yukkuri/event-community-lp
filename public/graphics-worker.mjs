let engine, running=false, paused=false, timer, failed=false, ready=false, pendingFirst=false, missed=0, settings={width:1,height:1,count:160};
const sendError=()=>{if(failed)return;failed=true;running=false;clearTimeout(timer);self.postMessage({type:'error'});};
function schedule(){if(!running||paused||failed)return;clearTimeout(timer);timer=setTimeout(frame,33);}
function frame(){
 if(!running||paused||failed)return;
 try{
  if(!engine.healthy())throw Error('gpu lost');
  // A successfully submitted first frame is not ready until its GPU work completes.
  if(!ready&&pendingFirst){
   if(!engine.first_frame_complete()){schedule();return;}
   ready=true;self.postMessage({type:'ready'});
  }
  const drawn=engine.frame(performance.now()/1000);
  if(drawn){missed=0;pendingFirst=true;}else if(++missed>=30){throw Error('surface unavailable');}
  schedule();
 }catch{sendError();}
}
self.onmessage=async({data})=>{
 try{
  if(data.type==='init'){
   if(engine||running||!self.navigator.gpu)throw Error('worker WebGPU unavailable');
   settings={width:data.width,height:data.height,count:data.count};
   const {default:init,Renderer}=await import('/wasm/graphics.js');await init();
   engine=await Renderer.create(data.canvas,settings.width,settings.height);
   engine.resize(settings.width,settings.height);engine.set_count(settings.count);
   running=true;frame();
  }else if(data.type==='resize'){settings.width=data.width;settings.height=data.height;engine?.resize(data.width,data.height);}
  else if(data.type==='count'){settings.count=data.count;engine?.set_count(data.count);}
  else if(data.type==='pause'){if(paused===Boolean(data.paused))return;paused=Boolean(data.paused);clearTimeout(timer);if(!paused)schedule();}
 }catch{sendError();}
};
