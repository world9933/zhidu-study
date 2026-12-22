export type PromptImage = {
  id:string;
  name:string;
  mime:"image/png"|"image/jpeg"|"image/webp";
  width:number;
  height:number;
  bytes:number;
};

export const MAX_IMAGE_BYTES=2_000_000;
export const MAX_IMAGES_PER_TASK=10;
export const MAX_BACKUP_BYTES=64*1024*1024;

export function isPromptImageId(value:string):boolean{return /^[a-f0-9]{64}$/.test(value);}

export function sniffImageMime(bytes:Uint8Array):PromptImage["mime"]|null {
  if(bytes.length>=8&&[137,80,78,71,13,10,26,10].every((value,index)=>bytes[index]===value))return "image/png";
  if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return "image/jpeg";
  if(bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP")return "image/webp";
  return null;
}

const SHA256_CONSTANTS=new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
]);

function rotateRight(value:number,bits:number):number {
  return (value>>>bits)|(value<<(32-bits));
}

function sha256Fallback(bytes:Uint8Array):string {
  // Web Crypto is unavailable on ordinary HTTP previews. SHA-256 still gives
  // the same content ID here, so image backups remain portable across modes.
  const length=bytes.length;
  const paddedLength=Math.ceil((length+9)/64)*64;
  const padded=new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[length]=0x80;
  const view=new DataView(padded.buffer);
  // SHA-256 stores the original bit length as two big-endian 32-bit words.
  view.setUint32(paddedLength-8,Math.floor(length/0x20000000),false);
  view.setUint32(paddedLength-4,(length*8)>>>0,false);
  const state=new Uint32Array([
    0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,
    0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19,
  ]);
  const words=new Uint32Array(64);
  for(let offset=0;offset<paddedLength;offset+=64){
    for(let index=0;index<16;index++)words[index]=view.getUint32(offset+index*4,false);
    for(let index=16;index<64;index++){
      const x=words[index-15],y=words[index-2];
      const sigma0=rotateRight(x,7)^rotateRight(x,18)^(x>>>3);
      const sigma1=rotateRight(y,17)^rotateRight(y,19)^(y>>>10);
      words[index]=(words[index-16]+sigma0+words[index-7]+sigma1)>>>0;
    }
    let [a,b,c,d,e,f,g,h]=state;
    for(let index=0;index<64;index++){
      const sum1=rotateRight(e,6)^rotateRight(e,11)^rotateRight(e,25);
      const choose=(e&f)^(~e&g);
      const first=(h+sum1+choose+SHA256_CONSTANTS[index]+words[index])>>>0;
      const sum0=rotateRight(a,2)^rotateRight(a,13)^rotateRight(a,22);
      const majority=(a&b)^(a&c)^(b&c);
      const second=(sum0+majority)>>>0;
      h=g;g=f;f=e;e=(d+first)>>>0;
      d=c;c=b;b=a;a=(first+second)>>>0;
    }
    state[0]=(state[0]+a)>>>0;state[1]=(state[1]+b)>>>0;
    state[2]=(state[2]+c)>>>0;state[3]=(state[3]+d)>>>0;
    state[4]=(state[4]+e)>>>0;state[5]=(state[5]+f)>>>0;
    state[6]=(state[6]+g)>>>0;state[7]=(state[7]+h)>>>0;
  }
  return Array.from(state,word=>word.toString(16).padStart(8,"0")).join("");
}

export async function imageDigest(bytes:Uint8Array):Promise<string>{
  const subtle=globalThis.crypto?.subtle;
  if(subtle&&typeof subtle.digest==="function"){
    const hash=await subtle.digest("SHA-256",new Uint8Array(bytes).buffer);
    return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("");
  }
  return sha256Fallback(bytes);
}
