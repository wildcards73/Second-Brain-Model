import { fork } from 'node:child_process';
import type { AnalysisImage } from '../src/types/imageAnalysis.ts';

type PageResult = {text:string; visuals:string[]; image:Omit<AnalysisImage,'name'>};

// The canvas addon runs on the child process's main thread. A native exit must
// never terminate the HTTP server or be mistaken for an approved vault write.
export function renderPdfPage(bytes:Buffer, visual:number,
  moduleUrl = new URL('./documentWorker.mjs', import.meta.url)):Promise<PageResult> {
  return new Promise((resolve,reject)=>{
    const child = fork(moduleUrl, [], {
      execArgv:['--max-old-space-size=192'], serialization:'advanced',
      stdio:['ignore','ignore','ignore','ipc'],
      env:Object.fromEntries(Object.entries(process.env).filter(([key])=>
        /^(systemroot|windir|path|temp|tmp|tmpdir|home|userprofile|localappdata|appdata|programdata|lang|fontconfig_path)$/i.test(key))),
    });
    let complete=false;
    const timer=setTimeout(()=>fail('PDF rendering exceeded 30 seconds. Try another page or import a screenshot.'),30000);
    function fail(message:string){
      if(complete)return;
      complete=true;
      clearTimeout(timer);
      reject(new Error(message));
      if(child.exitCode===null && child.signalCode===null)child.kill();
    }
    child.on('error',()=>fail('Unable to start or communicate with the local PDF renderer.'));
    child.once('exit',(code,signal)=>{
      const status=signal || (code===null?'unknown':String(code)+' / 0x'+(code>>>0).toString(16));
      fail('PDF renderer exited before returning the page ('+status+'). The document draft is still open. Try another page or import a screenshot.');
    });
    child.once('message',(result:PageResult & {error?:string})=>{
      if(complete)return;
      if(result?.error)return fail(result.error);
      if(result?.image?.mimeType!=='image/jpeg' || typeof result.image.data!=='string')
        return fail('PDF renderer returned no JPEG image.');
      complete=true;
      clearTimeout(timer);
      resolve(result);
      // Let native resources shut down normally after the reply is delivered.
      const cleanup=setTimeout(()=>child.kill(),5000);
      cleanup.unref();
      child.once('exit',()=>clearTimeout(cleanup));
    });
    child.send({bytes:Uint8Array.from(bytes),ext:'pdf',inventory:true,visual},error=>{
      if(error)fail('Could not send the page to the local PDF renderer.');
    });
  });
}
