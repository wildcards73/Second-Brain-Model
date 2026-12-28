import { createHash } from 'node:crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import type { SecurityManager } from '../security.ts';
import type { VaultManager } from '../vaultManager.ts';
import { validateImage } from '../imageAnalysis.ts';
import { VisionSessionBroker } from './sessionBroker.ts';
import type { CameraCaptureEvidence } from '../../src/types/imageAnalysis.ts';

export function isVisionLoopback(req: Request) {
  return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '') &&
    /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || '') &&
    !Object.keys(req.headers).some(k=>k==='forwarded'||k.startsWith('x-forwarded-'));
}
export function visionHttpGuard(adapter: boolean) {
  return (req:Request,res:Response,next:NextFunction) => {
    res.setHeader('Cache-Control','no-store');
    if (!isVisionLoopback(req) || (adapter && (req.headers.origin || req.headers['sec-fetch-site'])) ||
      (!adapter && req.headers.origin && req.headers.origin !== 'http://'+req.headers.host) ||
      req.headers['sec-fetch-site']==='cross-site') {
      res.status(403).json({error:'Vision requires a direct loopback connection.'}); return;
    }
    if (req.method==='POST' && !req.is('application/json')) {
      res.status(415).json({error:'JSON required.'}); return;
    }
    next();
  };
}
export function installVisionRoutes(app:Express, security:SecurityManager,vault:VaultManager) {
  const broker = new VisionSessionBroker(validateImage);
  // Sweep during normal local traffic; timer is unref'ed and never keeps Node alive.
  let timer:ReturnType<typeof setInterval>|undefined;
  const ensureSweep = () => {
    if (timer) return;
    timer = setInterval(()=>{
      broker.sweep();
      if (!broker.hasGrant()) { clearInterval(timer); timer=undefined; }
    },1000);
    timer.unref();
  };
  const scope = (req:Request) => {
    const client = req.headers['x-vision-client'];
    if (typeof client!=='string'||!/^[a-f0-9-]{36}$/i.test(client)) throw new Error('Invalid workspace identity');
    const auth = req.headers.authorization;
    const vaultPath = vault.getActiveVaultConfig().vaultPath;
    const configured = security.isConfigured();
    const valid = () => {
      const current = vault.getActiveVaultConfig();
      return security.isConfigured()===configured && (!configured ? !auth : security.validateSession(auth,false)) &&
        !current.isSampleVault && current.vaultPath===vaultPath;
    };
    if (!valid()) throw new Error('Unlock and open a personal local vault first');
    return {owner:createHash('sha256').update(JSON.stringify([client,auth??'',vaultPath])).digest('hex'), valid};
  };
  const local = (fn:(req:Request)=>unknown) => (req:Request,res:Response) => {
    try { res.json(fn(req)); } catch { res.status(400).json({error:'Vision request denied or expired. Check connection and local vault.'}); }
  };
  const bridge = (fn:(req:Request)=>unknown) => (req:Request,res:Response) => {
    try { res.json(fn(req)); } catch { res.status(403).json({error:'Bridge request denied or expired. Pair again if needed.'}); }
  };
  const token = (req:Request) => req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  app.get('/api/vision/status',local(req=>broker.status(scope(req).owner)));
  app.post('/api/vision/pairing',local(req=>{const result=broker.begin(scope(req));ensureSweep();return result;}));
  app.post('/api/vision/capture',local(req=>broker.request(scope(req).owner)));
  app.post('/api/vision/inspect',local(req=>broker.requestInspection(scope(req).owner)));
  app.get('/api/vision/inspection/:id',local(req=>broker.sceneInspection(scope(req).owner,String(req.params.id))));
  app.get('/api/vision/frame/:id',local(req=>broker.frame(scope(req).owner,String(req.params.id))));
  app.post('/api/vision/stop',local(req=>{broker.stop(scope(req).owner);return {stopped:true};}));
  app.post('/vision-bridge/pair',bridge(req=>broker.pair(req.body?.code,req.body?.manifest,req.body?.identity)));
  app.post('/vision-bridge/poll',bridge(req=>broker.poll(token(req),req.body?.identity)));
  app.post('/vision-bridge/result',bridge(req=>broker.submit(token(req),req.body?.identity,req.body?.result)));
  app.post('/vision-bridge/inspect-poll',bridge(req=>broker.pollInspection(token(req),req.body?.identity)));
  app.post('/vision-bridge/inspect-result',bridge(req=>broker.submitInspection(token(req),req.body?.identity,req.body?.result)));
  app.post('/vision-bridge/disconnect',bridge(req=>{broker.disconnect(token(req),req.body?.identity);return {stopped:true};}));
  // Internal handoff only. The model service must read the exact live frame;
  // no client-supplied pixels or labels can establish camera provenance.
  const readCapture = (req:Request,id:string,inspectionId?:string):CameraCaptureEvidence => {
    if(!isVisionLoopback(req)||(req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)||
      req.headers['sec-fetch-site']==='cross-site')throw new Error('Camera analysis requires direct loopback.');
    const owner=scope(req).owner;
    const provenance=broker.captureProvenance(owner,id);
    return {provenance,scene:inspectionId?broker.sceneAnalysisEvidence(owner,id,inspectionId):undefined,readImage:()=>{
      const f=broker.frame(owner,id);
      const mimeType=f.mime;
      const ext=mimeType==='image/png'?'png':mimeType==='image/jpeg'?'jpg':'webp';
      return {name:provenance.adapterId+'-camera-'+id+'.'+ext,mimeType,data:f.data};
    }};
  };
  return {revoke:()=>broker.revoke(),readCapture};

}
