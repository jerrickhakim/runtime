export async function checkSocket({UpgradedSocket,Buffer}) {
 const output=[];const socket=new UpgradedSocket({send:bytes=>output.push(bytes),closed:()=>{}})
 const backing=Buffer.from([99,1,2,88]); const part=backing.subarray(1,3)
 await new Promise((resolve,reject)=>{socket.on('error',reject);socket.cork();socket.write(part);socket.write('é');socket.write(Buffer.alloc(0));socket.end(resolve)})
 const joined=Array.from(output).flatMap(x=>Array.from(x));part.fill(9)
 if(JSON.stringify(joined)!=='[1,2,195,169]' || output.some(x=>x.includes(9)))throw Error('Corked stream content or ownership failed')
}
export function makeOps({UpgradedSocket,Buffer,files}) {
 const ops=[]
 for(const size of [64,4096,65536,1048576]) {
  const payload=Buffer.alloc(size,7), header=Buffer.from([129,126,0,1]);const chunks=[{chunk:header},{chunk:payload}]
  let output;const socket=new UpgradedSocket({send:bytes=>output=bytes,closed:()=>{}})
  ops.push({name:`websocket writev: ${size} byte payload`,n:16,run:()=>{socket._writev(chunks,()=>{});return output},verify:x=>x.length===size+4&&x[0]===129&&x[4]===7&&x.at(-1)===7&&x.buffer!==payload.buffer})
 }
 // Same 1 MiB output, increasingly fragmented writes. Reset included in every operation; bounded state.
 for(const count of [1,16,64,256]) {
  const tree=files({'/out':new Uint8Array(0)}),chunk=new Uint8Array(1048576/count).fill(7)
  ops.push({name:`memory append: 1 MiB in ${count} chunks`,n:2,run:()=>{let result=tree.send('write','/out',{bytes:chunk});for(let i=1;i<count;i++)result=tree.send('write','/out',{bytes:chunk,append:true});return result.status},verify:status=>{const read=tree.send('read','/out');return status===200&&read.body.length===1048576&&read.body[0]===7&&read.body.at(-1)===7}})
 }
 return ops
}
