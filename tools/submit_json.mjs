// Pipe UTF-8 JSON from the player's own program. No command is executed by this tool.
import {hubClient} from './hub-client.mjs';
import {readBudget} from './output-budget.mjs';

async function main(){
 const [quest_id,field,language,request_id,...extra]=process.argv.slice(2);
 if(!['artifact','evidence','record'].includes(field)||!request_id||extra.length)
   throw Error('Usage: node tools/submit_json.mjs QUEST_ID artifact|evidence|record LANGUAGE REQUEST_ID');
 const hub=hubClient({maxReadBytes:readBudget()});
 if(!hub.has('sdr_quest_submit'))throw Error('SDR_HUB_URL_REQUIRED');
 let source='';
 process.stdin.setEncoding('utf8');
 for await(const chunk of process.stdin){
   source+=chunk;
   if(source.length>524288)throw Error('SUBMISSION_TOO_LARGE');
 }
 let data;
 try{data=JSON.parse(source.trim())}catch{throw Error('INVALID_JSON')}
 const body={quest_id,language,request_id,[field]:data};
 if(Buffer.byteLength(JSON.stringify(body))>524288)throw Error('SUBMISSION_TOO_LARGE');
 const result=await hub.call('sdr_quest_submit',body);
 const json=JSON.stringify(result.data);
 console.log(hub.secret?json.split(hub.secret).join('[redacted]'):json);
 if(result.isError)process.exitCode=1;
}
main().catch(err=>{
 console.error(/^[A-Z_]+$|^Usage: /.test(err.message)?err.message:'SUBMISSION_FAILED');
 process.exitCode=1;
});
