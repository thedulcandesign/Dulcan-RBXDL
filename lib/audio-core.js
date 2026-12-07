// Audio format recognition for bytes obtained from an authorized source.
// This is a signature check, not a full media parser or an access grant.
const ascii = (b, offset, length) => String.fromCharCode(...b.subarray(offset, offset + length));
const MIME = Object.freeze({ogg:'audio/ogg',mp3:'audio/mpeg',wav:'audio/wav',flac:'audio/flac',m4a:'audio/mp4',webm:'audio/webm'});

export function detectAudio(bytes, contentType = '') {
  const b = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  if (!(b instanceof Uint8Array) || b.length < 16) return null;
  const type = contentType.split(';')[0].trim().toLowerCase();
  if (type.startsWith('text/') || type.startsWith('image/') || type.startsWith('video/') || type.includes('json')) return null;
  let ext;
  if (ascii(b,0,4)==='RIFF' && ascii(b,8,4)==='WAVE') ext='wav';
  else if (ascii(b,0,4)==='fLaC') ext='flac';
  else if (ascii(b,0,4)==='OggS' && b.length>=28 && b[4]===0 && b[26]>0) {
    const offset=27+b[26];
    if (ascii(b,offset,8)==='OpusHead' || (b[offset]===1 && ascii(b,offset+1,6)==='vorbis') || (b[offset]===127 && ascii(b,offset+1,4)==='FLAC') || ascii(b,offset,4)==='fLaC') ext='ogg';
  }
  else if (ascii(b,0,3)==='ID3' || (b[0]===255 && (b[1]&0xe0)===0xe0 && (b[1]&0x06)!==0 && (b[1]&0x18)!==0x08 && (b[2]&0xf0)!==0xf0 && (b[2]&0x0c)!==0x0c)) ext='mp3';
  // Container signatures alone cannot distinguish video from audio.
  else if (ascii(b,4,4)==='ftyp' && ['audio/mp4','audio/x-m4a'].includes(type)) ext='m4a';
  else if (b[0]===0x1a && b[1]===0x45 && b[2]===0xdf && b[3]===0xa3 && type==='audio/webm') ext='webm';
  return ext ? {extension:ext,mime:MIME[ext]} : null;
}

export function audioFilename(name, id, extension) {
  if (!Object.hasOwn(MIME, extension)) throw new Error('Unsupported format');
  const clean = String(name??'').normalize('NFKC').replace(/[^\p{L}\p{N}_ -]/gu,'').trim().replace(/\s+/g,'_').slice(0,60);
  const fallback = String(id??'').replace(/[^0-9]/g,'').slice(0,24);
  return clean ? clean+'.'+extension : (fallback ? 'audio_'+fallback : 'audio')+'.'+extension;
}

// Public download IDs are explicitly approved by the operator; a CAPTCHA is not authorization.
export function isApprovedAudioId(id, configured = '') {
  return typeof id==='string' && /^\d{1,20}$/.test(id) && !/^0+$/.test(id) &&
    String(configured).split(/[\s,]+/).includes(id);
}
