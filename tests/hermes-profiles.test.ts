import {checkListAnswer} from '../server/tutorAssessment.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createSecondBrainApp } from '../server/appFactory.ts';
import { HermesControl } from '../server/hermesControl.ts';
import { defaultResearchControls } from '../src/types/research.ts';
import { LocalBrainDatabase } from '../server/db.ts';
import { parseToolInventory, scopeProblem } from '../server/hermesToolScope.ts';

const indexingLesson='Correct answer! You started with five test scores and added one new score of 100 so the count became six. This confirms you understand how we track the size of our data structure in memory.\n\nNow that you can count items, let\'s see how to find specific ones inside the list. AI models process data point by point, so knowing exactly where an item sits is essential. In Python lists the first position is always called index zero instead of one. For your example scores of 80 90 75 85 and 95 the number 80 is at index zero while 95 is at index four.\n\nMy next task asks you to identify the test score value that sits at index zero in this list. Please reply with that number when you are ready.';

test('list feedback keeps the same example and declines ambiguous questions',()=>{
  const result=checkListAnswer(indexingLesson,'90')!;
  assert.equal(result.correct,false);
  assert.equal(result.expected,80);
  assert.match(result.correction,/90 appears at index 1/);
  assert.match(result.correction,/\[80, 90, 75, 85, 95\]/);
  assert.equal(checkListAnswer(result.correction,'80')?.correct,true);
  assert.equal(checkListAnswer('Consider this new list containing three items - [42, 17, 88]. What value sits at index zero? Please tell me the number you see there.','42')?.correct,true);
  assert.equal(checkListAnswer('[-2, 0, 33]. What value is at index 1?','0')?.correct,true);
  assert.equal(checkListAnswer(indexingLesson,'Can you explain 90?'),undefined);
  for(const q of ['[3, 5] and [1, 2]. What value is at index 0?', '[2, 3]. What value is at index 5?', '[8, 9]. Reverse it. What value is at index 0?', '[5, 6]. What is the length?', 'What value is at index 0?'])
    assert.equal(checkListAnswer(q,'2'),undefined);
});

const names = ['get_system_status','search_knowledge','get_note','list_folders','create_note','update_note'];
const web = {name:'web',enabled:true,tools:['web_search','web_extract']};
const mobile = {name:'mobile_device',enabled:true,tools:['mobile_location']};
const envelope = (rows:unknown[])=>({object:'list',platform:'api_server',data:rows});
test('Profile-observed scope tolerates absent dynamic MCP metadata but not unrelated reported tools',()=>{
  assert.match(scopeProblem('research',parseToolInventory(envelope([web])),true)!,/required Second Brain/);
  assert.equal(scopeProblem('profile_research',parseToolInventory(envelope([web])),true),undefined);
  assert.match(scopeProblem('profile_research',parseToolInventory(envelope([web,mobile])),true)!,/unrelated tools/);
  assert.match(scopeProblem('profile_research',parseToolInventory(envelope([web,{name:'other',enabled:true,tools:[]}])) )!,/unrelated enabled toolset/);
  assert.match(scopeProblem('profile_knowledge',parseToolInventory(envelope([web])),false)!,/unrelated tools/);
});

test('Profile-specific routes and credentials survive queue, stop, approval, SSE, storage receipt, and watchdog restart',async()=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sb-profiles-'));
  const prior = {...process.env};
  delete process.env.SECOND_BRAIN_MASTER_PASSWORD;
  delete process.env.SECOND_BRAIN_VAULT_PATH;
  let researchRows: unknown[]=[web,mobile];
  let organizerRows: unknown[]=[];
  let researchEvents = true;
  let webTutorMobile=true;
  let tutorTools=true;
  let serial=0;
  const traffic: {route:string; auth:string; method:string; body:any}[]=[];
  const states=new Map<string,{status:string;session:string;approval?:boolean;output?:string}>();
  const streams=new Map<string,http.ServerResponse>();
  function gatewayHandler(mode:'shared'|'standalone') {
    return async (req:http.IncomingMessage,res:http.ServerResponse)=>{
      const route=req.url||'';
      const name = route.startsWith('/p/learning-research/v1/')?'learning-research':route.startsWith('/p/learning-agent/v1/')?'learning-agent':mode==='standalone'?'development':route.startsWith('/p/research/v1/')?'research':route.startsWith('/p/knowledge-organizer/v1/')?'knowledge-organizer':'default';
      const base = ['research','knowledge-organizer','learning-agent','learning-research'].includes(name)?'/p/'+name+'/v1':'/v1';
      const auth = req.headers.authorization||'';
      const key=name==='learning-research'?'tutor-web-key':name==='learning-agent'?'learning-key':name==='research'?'research-key':name==='development'?'dev-key':name==='knowledge-organizer'?'organizer-key':'default-key';
      let raw='';for await(const chunk of req) raw+=chunk;
      const body=raw?JSON.parse(raw):{};
      traffic.push({route,auth,method:req.method||'',body});
      const answer=(payload:unknown,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(payload));};
      if(auth!=='Bearer '+key)return answer({},401);
      if(route===base+'/capabilities')return answer({features:{run_submission:true,run_status:true,run_stop:true,run_approval:true,run_events_sse:name==='research'?researchEvents:true}});
      if(route===base+'/toolsets')return answer(envelope(name==='learning-research'?(webTutorMobile?[web,mobile]:[web]):name==='learning-agent'?(tutorTools?[web,mobile]:[]):name==='research'?researchRows:name==='knowledge-organizer'?organizerRows:[web,mobile]));
      if(route===base+'/runs'&&req.method==='POST') {
        const id='run-'+(++serial);states.set(name+'/'+id,{status:'running',session:body.session_id});
        return answer({run_id:id,status:'started',session_id:body.session_id},202);
      }
      const match=route.slice(base.length).match(/^\/runs\/(run-\d+)(?:\/(stop|events|approval))?$/);
      if(!match)return answer({},404);
      const id=match[1], ref=name+'/'+id, state=states.get(ref);
      if(!state)return answer({},404);
      if(match[2]==='events'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');streams.set(ref,res);return;}
      if(match[2]==='stop'){state.status='stopping';return answer({status:'stopping'});}
      if(match[2]==='approval'){state.status='running';state.approval=false;return answer({status:'running'});}
      return answer({run_id:id,status:state.status,session_id:state.session,output:state.output||'Test output',pending_controls:state.approval?[{kind:'approval',prompt_id:'review-1',execution_generation:2,description:'Fictional approval'}]:[]});
    };
  }
  const shared=http.createServer(gatewayHandler('shared')), standalone=http.createServer(gatewayHandler('standalone'));
  await new Promise<void>(r=>shared.listen(0,'127.0.0.1',r));
  await new Promise<void>(r=>standalone.listen(0,'127.0.0.1',r));
  const addr=shared.address();const addr2=standalone.address();assert(addr&&typeof addr!=='string'&&addr2&&typeof addr2!=='string');
  process.env.HERMES_API_BASE_URL='http://127.0.0.1:'+addr.port+'/v1';
  process.env.HERMES_API_KEY='default-key';
  const services=createSecondBrainApp({dataDir:dir,envFilePath:path.join(dir,'.env')});
  const {app,db,vault,security}=services;
  let control=services.hermesControl;
  vault.switchToBlankVault();
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
  const address=server.address();assert(address&&typeof address!=='string');
  const local='http://127.0.0.1:'+address.port;
  const api=(route:string,body?:object,headers:Record<string,string>={})=>fetch(local+'/api/'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})});
  let client:Client|undefined;
  let orgClient:Client|undefined;
  try {
    assert.equal((await api('hermes/profiles')).status,200);
    const register={name:'research',label:'Research Agent',purpose:'research',routing:'shared',key:'research-key'};
    assert.equal((await api('hermes/profiles',register,{Origin:'https://bad.invalid'})).status,403);
    assert.equal((await api('hermes/profiles',{...register,name:'../default'})).status,400);
    assert.equal((await api('hermes/profiles',{...register,key:'default-key'})).status,400);
    const researchResponse=await api('hermes/profiles',register);assert.equal(researchResponse.status,201);
    const research=await researchResponse.json();
    assert.equal(research.endpoint,'http://127.0.0.1:'+addr.port+'/p/research/v1');
    assert(!JSON.stringify(research).includes('research-key'));
    const dev=await (await api('hermes/profiles',{name:'development',label:'Game Development',purpose:'development',routing:'standalone',port:addr2.port,key:'dev-key'})).json();
    assert.equal(dev.endpoint,'http://127.0.0.1:'+addr2.port+'/v1');
    assert.equal((await api('hermes/profiles',{...register,name:'different',routing:'standalone',port:addr.port})).status,400);
    const profileList=await api('hermes/profiles').then(r=>r.json());assert.equal(profileList.profiles.length,3);
    assert(!JSON.stringify(profileList).includes('research-key')&&!JSON.stringify(profileList).includes('dev-key'));
    assert.equal((await api('hermes/profiles/'+research.id+'/key',{confirmed:true,key:'default-key'})).status,400);
    const rotated=await api('hermes/profiles/'+research.id+'/key',{confirmed:true,key:'research-key'});assert.equal(rotated.status,200);assert(!(await rotated.text()).includes('research-key'));
    const pref=await api('hermes/profiles/research-default',{profileId:research.id}).then(r=>r.json());assert.equal(pref.researchDefault,research.id);
    assert.equal((await api('hermes/profiles/research-default',{profileId:dev.id})).status,400);
    const cap=await api('hermes/capabilities?profileId='+research.id).then(r=>r.json());assert.equal(cap.profileId,research.id);assert.equal(cap.inventory.toolNames.length,3);
    assert.equal((await api('hermes/capabilities?profileId=no-such')).status,409);
    await control.capabilities(dev.id);
    const tutor=await api('hermes/profiles',{name:'learning-agent',label:'Learning Agent',purpose:'learning',routing:'shared',key:'learning-key'}).then(r=>r.json());
    assert.equal(tutor.purpose,'learning');
    assert.equal(tutor.endpoint,'http://127.0.0.1:'+addr.port+'/p/learning-agent/v1');
    assert(!JSON.stringify(tutor).includes('learning-key'));
    const lesson={prompt:'Teach tokens',profileId:tutor.id,toolScope:'tutor'};
    assert.throws(()=>control.queue({...lesson,toolScope:'unrestricted'}),/text-only/);
    assert.throws(()=>control.queue({...lesson,profileId:research.id}),/text-only/);
    assert.throws(()=>control.queue({...lesson,workingFolder:'Documents'}),/text-only/);
    assert.throws(()=>control.queue({...lesson,research:defaultResearchControls()}),/text-only/);
    assert.throws(()=>control.queue({...lesson,continueTaskId:'previous'}),/fresh/);
    assert.match(scopeProblem('tutor',{available:false,enabledToolsets:[],toolNames:[]})!,/inventory/);
    assert.match(scopeProblem('tutor',parseToolInventory(envelope([{name:'unknown',enabled:true,tools:[]}])) )!,/blocked/);
    const study=control.queue(lesson);
    await assert.rejects(control.start(study.id,true),/Learning Agent blocked/);
    assert(!traffic.some(t=>t.route==='/p/learning-agent/v1/runs'));
    tutorTools=false;
    const tutorRun=await control.start(study.id,true);
    assert.equal(tutorRun.admittedToolCount,0);
    const tutorSubmission=traffic.find(t=>t.route==='/p/learning-agent/v1/runs')!;
    assert.equal(tutorSubmission.auth,'Bearer learning-key');
    assert.match(tutorSubmission.body.input,/Never call tools/);
    assert.ok(tutorSubmission.body.input.endsWith(lesson.prompt));
    assert(!tutorSubmission.body.input.includes('learning-key'));
    states.get('learning-agent/'+tutorRun.runId)!.status='completed';
    assert.equal((await control.list(study.id)).tasks.find(t=>t.id===study.id)?.status,'completed');
    const lessonVault=control.lessons().vault;
    const follow={...lesson,prompt:'Six items',lessonVault,tutorParentId:study.id};
    assert.throws(()=>control.queue({...follow,lessonVault:'other'}),/vault/);
    assert.throws(()=>control.queue({...follow,profileId:dev.id,toolScope:'unrestricted'}),/lesson/);
    const reply=control.queue(follow);
    assert.notEqual(reply.sessionId,study.sessionId);
    assert.throws(()=>control.queue({...follow,tutorParentId:reply.id}),/complete Standard Tutor/);
    assert.throws(()=>control.remove(study.id,true),/lesson replies/);
    tutorTools=true;
    await assert.rejects(control.start(reply.id,true),/Learning Agent blocked/);
    tutorTools=false;
    const answer=await control.start(reply.id,true);
    const sent=traffic.filter(t=>t.route==='/p/learning-agent/v1/runs').at(-1)!;
    assert.ok(sent.body.input.includes('Teach tokens')&&sent.body.input.includes('Test output'));
    assert.ok(sent.body.input.endsWith('Six items'));
    states.get('learning-agent/'+answer.runId)!.output=indexingLesson;
    states.get('learning-agent/'+answer.runId)!.status='completed';
    await control.list(reply.id);
    const restarted=new HermesControl(db,security,vault);
    assert.deepEqual(restarted.lessons(reply.id).turns.map(t=>t.id),[study.id,reply.id]);
    const localHistory=await api('hermes/lessons?id='+reply.id).then(r=>r.json());
    assert.equal(localHistory.turns.length,2);
    assert(!JSON.stringify(localHistory).includes('learning-key'));
    const retry=restarted.queue({...follow,prompt:'90',tutorParentId:reply.id});
    const count=()=>traffic.filter(t=>t.route==='/p/learning-agent/v1/runs').length;
    const before=count();
    const feedback=await restarted.start(retry.id,true);
    assert.equal(feedback.status,'completed');
    assert.equal(feedback.localAssessment,true);
    assert.equal(count(),before);
    assert.match(feedback.output!,/Not quite/);
    const corrected=restarted.queue({...follow,prompt:'80',tutorParentId:feedback.id});
    const correct=await restarted.start(corrected.id,true);
    assert.match(traffic.filter(t=>t.route==='/p/learning-agent/v1/runs').at(-1)!.body.input,/confirmed the answer 80 at index 0/);
    states.get('learning-agent/'+correct.runId)!.status='completed';
    await restarted.list(corrected.id);
    restarted.stopResearchWatchdog();
    const online=await api('hermes/profiles',{name:'learning-research',label:'Research Tutor',purpose:'learning_web',routing:'shared',key:'tutor-web-key'}).then(r=>r.json());
    const webLesson={profileId:online.id,toolScope:'tutor_web',prompt:'Explain Python lists'};
    assert.throws(()=>control.queue({...webLesson,profileId:tutor.id}),/matching/);
    assert.throws(()=>control.queue({...webLesson,toolScope:'unrestricted'}),/matching/);
    assert.throws(()=>control.queue({...webLesson,workingFolder:'folder'}),/matching/);
    const job=control.queue(webLesson);
    await assert.rejects(control.start(job.id,true),/web approval/);
    await assert.rejects(control.start(job.id,true,true),/Research Tutor blocked/);
    assert(!traffic.some(t=>t.route==='/p/learning-research/v1/runs'));
    webTutorMobile=false;
    await assert.rejects(control.start(job.id,true),/web approval/);
    const webRun=await control.start(job.id,true,true);
    const webRequest=traffic.find(t=>t.route==='/p/learning-research/v1/runs')!;
    assert.equal(webRequest.auth,'Bearer tutor-web-key');
    assert.match(webRequest.body.input,/WEB APPROVED FOR THIS TASK/);
    assert.equal(webRun.admittedToolCount,2);
    assert.throws(()=>control.lessons(job.id),/unavailable/);
    assert.throws(()=>control.queue({...follow,tutorParentId:job.id}),/complete Standard Tutor/);
    states.get('learning-research/'+webRun.runId)!.status='completed';
    assert.equal((await control.list(job.id)).tasks.find(t=>t.id===job.id)?.status,'completed');
    const queued=control.queue({prompt:'Research a fictional topic.',profileId:research.id,toolScope:'profile_research',research:defaultResearchControls()});
    assert.equal(queued.profileLabel,'Research Agent');
    assert.equal((await api('hermes/profiles/'+research.id+'/remove',{confirmed:true})).status,409);
    assert.throws(()=>control.queue({prompt:'Invalid scope',profileId:dev.id,toolScope:'profile_research',research:defaultResearchControls()}),/matching registered profile/);
    await assert.rejects(control.start(queued.id,true),/unrelated tools/);
    researchRows=[web];
    researchEvents=false;await assert.rejects(control.start(queued.id,true),/event support/);researchEvents=true;
    await assert.rejects(control.start(queued.id,true),/Required vault storage/);
    const {token}=await api('mcp/rotate-token',{}).then(r=>r.json());
    const enabled=await fetch(local+'/api/mcp/config',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:true,readOnly:false,allowedTools:names})});
    assert.equal(enabled.status,200);
    client=new Client({name:'profiles-test',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(local+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
    const call=async(name:string,args:Record<string,unknown>)=>{
      const result=await client!.callTool({name,arguments:args});assert(!result.isError,JSON.stringify(result));
      return JSON.parse((result.content as {text:string}[])[0].text);
    };
    const admit=await control.start(queued.id,true);
    assert.equal(admit.profileId,research.id);assert.equal(admit.admittedToolCount,2);
    const ref='research/'+admit.runId;const waitFor=async(fn:()=>boolean)=>{
      for(let i=0;i<100&&!fn();i++)await new Promise(r=>setTimeout(r,20));assert(fn());
    };
    await waitFor(()=>streams.has(ref));
    streams.get(ref)!.write('event: tool.started\ndata: {"tool":"web_search","preview":"private research args"}\n\n');
    await waitFor(()=>Boolean((db.db.prepare('SELECT observed_tools_json FROM hermes_research_guards WHERE task_id=?').get(queued.id) as any).observed_tools_json.includes('web_search')));
    const saved=await call('create_note',{title:'Profile research test',text:'A verified fictional note.',researchTaskId:queued.id});
    await call('get_note',{id:saved.docId,researchTaskId:queued.id});
    states.get(ref)!.status='completed';
    const result=(await control.list(queued.id)).tasks.find(t=>t.id===queued.id)!;
    assert.equal(result.status,'completed');assert.equal(result.storageVerification?.status,'verified');
    assert.deepEqual(result.researchProgress?.observedTools,['web_search']);
    assert.throws(()=>control.queue({prompt:'Wrong continuation',profileId:dev.id,continueTaskId:queued.id}),/original profile/);

    const knowledge = await (await api('hermes/profiles',{name:'knowledge-organizer',label:'Knowledge Organizer',purpose:'knowledge',routing:'shared',key:'organizer-key'})).json();
    const orgControls = {...defaultResearchControls(),requireStorage:false,saveProgress:false,allowedDomains:[],checkExisting:true,stopWhenDone:true};
    const orgInput = {prompt:'Review notes only.',profileId:knowledge.id,toolScope:'profile_organizer',research:orgControls};
    assert.throws(()=>control.queue({...orgInput,research:{...orgControls,requireStorage:true}}),/read-only/);
    assert.throws(()=>control.queue({...orgInput,workingFolder:'C:/files'}),/read-only/);
    assert.throws(()=>control.queue({...orgInput,profileId:research.id}),/matching registered profile/);
    const org = control.queue(orgInput);
    await assert.rejects(control.start(org.id,true),/Organizer token/);
    const orgTokenResponse=await api('mcp/organizer/rotate-token',{});assert.equal(orgTokenResponse.status,200);
    const {token:orgToken}=await orgTokenResponse.json();
    orgClient=new Client({name:'organizer-test',version:'1'});await orgClient.connect(new StreamableHTTPClientTransport(new URL(local+'/mcp/organizer'),{requestInit:{headers:{Authorization:'Bearer '+orgToken}}}));
    const orgCall=async(name:string,args:Record<string,unknown>={})=>orgClient!.callTool({name,arguments:args});
    organizerRows=[web];await assert.rejects(control.start(org.id,true),/unrelated tools/);
    organizerRows=[{name:'mcp-second_brain',enabled:true,tools:['mcp__second_brain__create_note']}];
    await assert.rejects(control.start(org.id,true),/unrelated tools/);
    organizerRows=[{name:'tool_search',enabled:true,tools:['tool_search','tool_describe','tool_call']}];
    const orgRun = await control.start(org.id,true);
    const orgRef='knowledge-organizer/'+orgRun.runId;
    const submission=traffic.find(t=>t.route==='/p/knowledge-organizer/v1/runs'&&t.method==='POST');
    assert.equal(submission?.auth,'Bearer organizer-key');
    assert.match(JSON.stringify(submission?.body),/READ-ONLY REVIEW/);
    assert.match(JSON.stringify(submission?.body),/list_notes/);assert.match(JSON.stringify(submission?.body),new RegExp(org.id));
    await waitFor(()=>streams.has(orgRef));
    streams.get(orgRef)!.write('event: tool.started\ndata: {"tool":"tool_describe"}\n\n');
    streams.get(orgRef)!.write('event: tool.started\ndata: {"tool":"mcp__second_brain__list_notes"}\n\n');
    await waitFor(()=>Boolean((db.db.prepare('SELECT observed_tools_json FROM hermes_research_guards WHERE task_id=?').get(org.id) as any).observed_tools_json.includes('list_notes')));
    // A forged model response and observed tool names alone are not evidence.
    states.get(orgRef)!.status='completed';
    const orgResult=(await control.list(org.id)).tasks.find(t=>t.id===org.id)!;
    assert.equal(orgResult.status,'failed');assert.equal(orgResult.organizerVerification?.status,'missing');assert.equal(orgResult.storageVerification,undefined);
    assert.deepEqual(orgResult.researchProgress?.observedTools,['tool_describe','mcp__second_brain__list_notes']);
    const realOrg=control.queue(orgInput);
    assert((await orgCall('get_system_status',{organizerTaskId:realOrg.id})).isError);
    const realOrgRun=await control.start(realOrg.id,true);
    const realRef='knowledge-organizer/'+realOrgRun.runId;
    assert((await orgCall('get_system_status',{organizerTaskId:org.id})).isError);
    // Before binding, active reviews reject omissions even with an optional cached schema.
    const missingIdResult=await orgCall('list_notes',{limit:5});
    assert(missingIdResult.isError);
    assert((await orgCall('get_note',{id:saved.docId})).isError);
    assert((await orgCall('list_folders')).isError);
    assert((await orgCall('search_knowledge',{query:'Profile research'})).isError);
    assert((await orgCall('get_system_status',{})).isError);
    const noEvidence=(await control.list(realOrg.id)).tasks.find(t=>t.id===realOrg.id)!.organizerVerification!;
    assert.equal(noEvidence.status,'missing');assert.equal(noEvidence.inventoryNoteCount,0);assert.deepEqual(noEvidence.readNoteIds,[]);
    assert.deepEqual(new Set(noEvidence.rejectedUnlinkedTools),new Set(['get_system_status','list_notes','get_note','list_folders','search_knowledge']));
    const statusResult=await orgCall('get_system_status',{organizerTaskId:realOrg.id});
    assert(!statusResult.isError);
    assert.equal(JSON.parse((statusResult.content as {text:string}[])[0].text).organizerTaskId,realOrg.id);
    assert.equal(JSON.parse((statusResult.content as {text:string}[])[0].text).reviewSessionBound,true);
    // Schemas stay stable across idle and active reviews; binding is enforced in the handler.
    const activeSchemas=(await orgClient.listTools()).tools;
    assert(activeSchemas.every(t=>!t.inputSchema.required?.includes('organizerTaskId')));
    assert((await orgCall('list_notes',{organizerTaskId:org.id,limit:5})).isError);
    assert(!(await orgCall('list_notes',{limit:5})).isError);
    assert(!(await orgCall('get_note',{id:saved.docId})).isError);
    assert(!(await orgCall('list_folders')).isError);
    assert(!(await orgCall('search_knowledge',{query:'Profile research'})).isError);
    assert(!(await orgCall('get_system_status')).isError);
    assert((await orgCall('get_note',{organizerTaskId:realOrg.id,id:'note-1000000000000-x'})).isError);
    const activeEvidence=(await control.list(realOrg.id)).tasks.find(t=>t.id===realOrg.id)!.organizerVerification!;
    assert.equal(activeEvidence.status,'partial');assert.equal(activeEvidence.sessionBound,true);assert.deepEqual(activeEvidence.readNoteIds,[saved.docId]);
    states.get(realRef)!.output='Recommend tags for '+saved.docId;states.get(realRef)!.status='completed';
    const valid=(await control.list(realOrg.id)).tasks.find(t=>t.id===realOrg.id)!;
    assert.equal(valid.status,'completed');assert.equal(valid.organizerVerification?.status,'verified');assert.equal(valid.organizerVerification?.sessionBound,true);assert.equal(valid.organizerVerification?.inventoryNoteCount,1);
    assert(!(await orgCall('list_notes',{limit:5})).isError); // standalone reads still work once no task is active
    assert((await orgCall('get_note',{organizerTaskId:realOrg.id,id:saved.docId})).isError); // terminal receipt cannot be retroactively changed
    // Opt-in workflow: verified research queues exactly one fresh review, but
    // does not submit anything to Hermes or grant Organizer write access.
    const handoffInput={prompt:'Research another fictional topic.',profileId:research.id,toolScope:'profile_research',research:defaultResearchControls(),organizerHandoffProfileId:knowledge.id};
    assert.throws(()=>control.queue({...handoffInput,organizerHandoffProfileId:dev.id}),/dedicated Knowledge Organizer/);
    assert.throws(()=>control.queue({...handoffInput,toolScope:'unrestricted'}),/dedicated verified research/);
    const handoffParent=control.queue(handoffInput);
    assert.equal(handoffParent.organizerHandoff?.status,'waiting');
    const parentRun=await control.start(handoffParent.id,true);
    const handoffNote=await call('create_note',{title:'Handoff test note',text:'New fictional findings for the Organizer.',researchTaskId:handoffParent.id});
    await call('get_note',{id:handoffNote.docId,researchTaskId:handoffParent.id});
    const beforeHandoff=serial;
    states.get('research/'+parentRun.runId)!.status='completed';
    const handed=await control.list(handoffParent.id);
    const parent=handed.tasks.find(t=>t.id===handoffParent.id)!;
    assert.equal(parent.status,'completed');assert.equal(parent.organizerHandoff?.status,'queued');
    const child=handed.tasks.find(t=>t.id===parent.organizerHandoff?.taskId)!;
    assert.equal(child.status,'queued');assert.equal(child.toolScope,'profile_organizer');assert.equal(child.profileId,knowledge.id);
    assert.deepEqual(child.researchSource,{taskId:parent.id,noteId:handoffNote.docId});
    assert.notEqual(child.sessionId,parent.sessionId);assert(!child.continuedFrom);assert(!child.research?.requireStorage);
    assert.equal(serial,beforeHandoff);assert.equal((await control.list()).tasks.filter(t=>t.researchSource?.taskId===parent.id).length,1);
    assert.throws(()=>control.remove(parent.id,true),/Keep the research receipt/);
    await assert.rejects(control.start(child.id,false),/Explicit agent execution confirmation/);
    const changedPath=path.join(vault.getActiveVaultConfig().vaultPath,handoffNote.relativePath);
    const originalNote=fs.readFileSync(changedPath,'utf8');fs.appendFileSync(changedPath,'\nexternal edit');
    await assert.rejects(control.start(child.id,true),/research note or vault changed/);
    fs.writeFileSync(changedPath,originalNote);assert.equal(serial,beforeHandoff);
    const childRun=await control.start(child.id,true);
    assert.equal(serial,beforeHandoff+1);
    const childSubmission=traffic.filter(t=>t.route==='/p/knowledge-organizer/v1/runs'&&t.method==='POST').at(-1)!;
    assert(childSubmission.body.input.includes(handoffNote.docId));assert(!childSubmission.body.input.includes('New fictional findings'));
    assert(!(await orgCall('get_system_status',{organizerTaskId:child.id})).isError);
    assert(!(await orgCall('list_notes')).isError);
    assert(!(await orgCall('get_note',{id:handoffNote.docId})).isError);
    states.get('knowledge-organizer/'+childRun.runId)!.output='Review '+handoffNote.docId;
    states.get('knowledge-organizer/'+childRun.runId)!.status='completed';
    assert.equal((await control.list(child.id)).tasks.find(t=>t.id===child.id)!.status,'completed');
    const missing=control.queue(handoffInput);const missingRun=await control.start(missing.id,true);
    states.get('research/'+missingRun.runId)!.status='completed';
    const skipped=await control.list(missing.id);assert.equal(skipped.tasks.find(t=>t.id===missing.id)!.organizerHandoff?.status,'skipped');
    assert(!skipped.tasks.some(t=>t.researchSource?.taskId===missing.id));
    // A completed, verified task without an initial handoff can queue one locally.
    const reviewRoute='hermes/tasks/'+queued.id+'/organizer-review';
    const confirmReview={profileId:knowledge.id,confirmed:true};
    const submissions=serial;
    assert.equal((await api(reviewRoute,{profileId:knowledge.id})).status,400);
    assert.equal((await api(reviewRoute,confirmReview,{Origin:'https://example.org'})).status,403);
    assert.equal((await api(reviewRoute,{...confirmReview,profileId:dev.id})).status,400);
    assert.equal((await api('hermes/tasks/'+missing.id+'/organizer-review',confirmReview)).status,409);
    const savedPath=path.join(vault.getActiveVaultConfig().vaultPath,saved.relativePath);
    const content=fs.readFileSync(savedPath);
    try {
      fs.appendFileSync(savedPath,'\nchanged');
      const stale=await api(reviewRoute,confirmReview);
      assert.equal((await stale.json()).organizerHandoff.status,'skipped');
    } finally { fs.writeFileSync(savedPath,content); }
    const manualRetry=await api(reviewRoute,confirmReview);
    assert.equal((await manualRetry.json()).organizerHandoff.status,'queued');
    assert.equal((await api(reviewRoute,confirmReview)).status,409);
    const children=(await control.list()).tasks.filter(t=>t.researchSource?.taskId===queued.id);
    assert.equal(children.length,1);
    assert.equal(children[0].status,'queued');
    assert.equal(children[0].researchSource?.noteId,saved.docId);
    assert.equal(serial,submissions);
    const forgedOrg=control.queue(orgInput);
    const forgedRun=await control.start(forgedOrg.id,true);const forgedRef='knowledge-organizer/'+forgedRun.runId;
    assert((await orgCall('list_notes')).isError); // new task cannot inherit the old binding
    assert(!(await orgCall('get_system_status',{organizerTaskId:forgedOrg.id})).isError);
    assert(!(await orgCall('list_notes')).isError);
    assert(!(await orgCall('get_note',{id:saved.docId})).isError);
    states.get(forgedRef)!.output='Recommend for '+saved.docId+' and note-1000000000000-x';states.get(forgedRef)!.status='completed';
    const forged=(await control.list(forgedOrg.id)).tasks.find(t=>t.id===forgedOrg.id)!;
    assert.equal(forged.status,'failed');assert.deepEqual(forged.organizerVerification?.unknownNoteIds,['note-1000000000000-x']);
    // The binding cannot survive rotation to a different Organizer credential.
    const rotatedOrg=control.queue(orgInput);
    const rotatedRun=await control.start(rotatedOrg.id,true);
    const rotatedRef='knowledge-organizer/'+rotatedRun.runId;
    assert(!(await orgCall('get_system_status',{organizerTaskId:rotatedOrg.id})).isError);
    const replacement=await (await api('mcp/organizer/rotate-token',{})).json();
    await orgClient.close();
    orgClient=new Client({name:'rotated-organizer-test',version:'1'});
    await orgClient.connect(new StreamableHTTPClientTransport(new URL(local+'/mcp/organizer'),{requestInit:{headers:{Authorization:'Bearer '+replacement.token}}}));
    assert((await orgCall('list_notes')).isError);
    assert((await orgCall('get_system_status',{organizerTaskId:rotatedOrg.id})).isError);
    states.get(rotatedRef)!.status='completed';
    assert.equal((await control.list(rotatedOrg.id)).tasks.find(t=>t.id===rotatedOrg.id)!.status,'failed');
    const expiredOrg=control.queue(orgInput);
    const expiredRun=await control.start(expiredOrg.id,true);
    const expiredRef='knowledge-organizer/'+expiredRun.runId;
    assert(!(await orgCall('get_system_status',{organizerTaskId:expiredOrg.id})).isError);
    // Simulate a vault switch without modifying any real user's vault.
    const originalVault= db.getConfig('vaultPath')!;
    const differentVault=path.join(dir,'different-vault');
    fs.mkdirSync(differentVault);
    db.setConfig('vaultPath',differentVault);
    try { assert((await orgCall('list_notes')).isError); }
    finally { db.setConfig('vaultPath',originalVault); }
    db.db.prepare('UPDATE hermes_research_guards SET deadline_ms=? WHERE task_id=?').run(Date.now()-1,expiredOrg.id);
    assert((await orgCall('list_notes')).isError);
    states.get(expiredRef)!.status='completed';
    assert.equal((await control.list(expiredOrg.id)).tasks.find(t=>t.id===expiredOrg.id)!.status,'failed');
    const unsafeOrg=control.queue(orgInput);
    const unsafeOrgRun=await control.start(unsafeOrg.id,true);
    const unsafeRef='knowledge-organizer/'+unsafeOrgRun.runId;
    assert(!(await orgCall('get_system_status',{organizerTaskId:unsafeOrg.id})).isError);
    await waitFor(()=>streams.has(unsafeRef));
    streams.get(unsafeRef)!.write('event: tool.started\ndata: {"tool":"tool_call"}\n\n');
    await waitFor(()=>Boolean((db.db.prepare('SELECT out_of_scope_tool FROM hermes_research_guards WHERE task_id=?').get(unsafeOrg.id) as any).out_of_scope_tool));
    assert((await orgCall('list_notes')).isError); // stopped review cannot collect additional reads
    await control.tickResearchWatchdog();
    assert.equal(states.get(unsafeRef)!.status,'stopping');
    states.get(unsafeRef)!.status='completed';
    assert.equal((await control.list(unsafeOrg.id)).tasks.find(t=>t.id===unsafeOrg.id)!.status,'failed');
    // Observed unrelated tool: reactive stop targets named profile, including after restart.
    const bad=control.queue({prompt:'Research another topic.',profileId:research.id,toolScope:'profile_research',research:defaultResearchControls()});
    const badRun=await control.start(bad.id,true);const badRef='research/'+badRun.runId;
    await waitFor(()=>streams.has(badRef));
    streams.get(badRef)!.write('event: tool.started\ndata: {"tool":"mobile_location"}\n\n');
    await waitFor(()=>Boolean((db.db.prepare('SELECT out_of_scope_tool FROM hermes_research_guards WHERE task_id=?').get(bad.id) as any).out_of_scope_tool));
    control.stopResearchWatchdog();
    security.setupMasterPassword({password:'example test password only'});
    security.lock();
    control=new HermesControl(db,security,vault);
    await control.tickResearchWatchdog();
    assert.equal(states.get(badRef)!.status,'stopping');
    assert(traffic.some(t=>t.route==='/p/research/v1/runs/'+badRun.runId+'/stop'&&t.auth==='Bearer research-key'));
    assert.equal(security.isLocked(),true);
    security.unlock('example test password only');states.get(badRef)!.status='completed';
    const rejected=(await control.list(bad.id)).tasks.find(t=>t.id===bad.id)!;
    assert.equal(rejected.status,'failed');assert.equal(rejected.researchProgress?.outOfScopeTool,'mobile_location');
    // Standalone route and continuation use only the registered key/endpoint.
    const d=control.queue({prompt:'Develop fictional project.',profileId:dev.id});
    const started=await control.start(d.id,true);const dref='development/'+started.runId;
    states.get(dref)!.status='waiting_for_approval';states.get(dref)!.approval=true;
    const pending=(await control.list(d.id)).tasks.find(t=>t.id===d.id)!;assert.equal(pending.approvals.length,1);
    await control.approval(d.id,{confirmed:true,choice:'deny',requestId:'review-1',generation:2});
    const eventResponse=await control.events(d.id,AbortSignal.timeout(1000));assert.equal(eventResponse.status,200);await eventResponse.body?.cancel();
    states.get(dref)!.status='completed';await control.list(d.id);
    assert.throws(()=>control.queue({prompt:'Wrong route',continueTaskId:d.id}),/original profile/);
    const continuation=control.queue({prompt:'Continue',profileId:dev.id,continueTaskId:d.id});assert.equal(continuation.sessionId,d.sessionId);
    await control.start(continuation.id,true);await control.stop(continuation.id,true);
    assert(traffic.some(t=>t.route.endsWith('/approval')&&t.auth==='Bearer dev-key'));
    assert(traffic.some(t=>t.route.endsWith('/stop')&&t.auth==='Bearer dev-key'));
    const history=JSON.stringify(db.db.prepare('SELECT payload FROM hermes_tasks').all());assert(!history.includes('research-key')&&!history.includes('dev-key'));
    assert(traffic.filter(t=>t.route.startsWith('/p/research/')).every(t=>t.auth==='Bearer research-key'));
    assert(!traffic.some(t=>t.route==='/v1/runs'&&t.auth==='Bearer default-key'));
  }finally {
    services.hermesControl.stopResearchWatchdog();control.stopResearchWatchdog();await orgClient?.close();await client?.close();
    for(const x of streams.values())x.end();
    server.closeAllConnections();shared.closeAllConnections();standalone.closeAllConnections();
    await Promise.all([server,shared,standalone].map(s=>new Promise<void>(r=>s.close(()=>r()))));
    db.db.close();fs.rmSync(dir,{recursive:true,force:true});
    for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);
  }
});

test('Existing watchdog rows migrate to the default profile without losing state',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sb-profile-migration-'));
  let db=new LocalBrainDatabase(dir);
  try {
    db.db.exec(`DROP TABLE hermes_research_guards; CREATE TABLE hermes_research_guards (
      task_id TEXT PRIMARY KEY REFERENCES hermes_tasks(id) ON DELETE CASCADE, run_id TEXT NOT NULL, gateway_base TEXT NOT NULL, deadline_ms INTEGER NOT NULL,
      max_tool_calls INTEGER NOT NULL, observed_tool_calls INTEGER NOT NULL DEFAULT 0, telemetry TEXT NOT NULL, settled INTEGER NOT NULL DEFAULT 0,
      stop_reason TEXT, stop_requested_at TEXT,last_attempt_ms INTEGER NOT NULL DEFAULT 0,gateway_status TEXT,warning TEXT);
      INSERT INTO hermes_tasks VALUES ('old','running','run-1','{}','2026-01-01','2026-01-01');
      INSERT INTO hermes_research_guards(task_id,run_id,gateway_base,deadline_ms,max_tool_calls,observed_tool_calls,telemetry)
      VALUES('old','run-1','http://127.0.0.1:8642/v1',1234,25,9,'observing');`);
    db.db.close();db=new LocalBrainDatabase(dir);
    const row=db.db.prepare('SELECT * FROM hermes_research_guards WHERE task_id=?').get('old') as any;
    assert.equal(row.profile_id,'default');assert.equal(row.observed_tool_calls,9);assert.equal(row.observed_tools_json,'[]');assert.equal(row.scope_mode,null);
  }finally{db.db.close();fs.rmSync(dir,{recursive:true,force:true});}
});
