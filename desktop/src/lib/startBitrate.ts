/**
 * WebRTC guesses your upload speed from what you're already sending. In a voice call that guess is tiny, and it only grows a few percent a second, so
 * a new screen share would stay blurry for half a minute. This passes a starting point with the next negotiation. It is only a first guess: congestion
 * control still lowers it within a second or so on a slow connection.
 */
let kbps = 0;
export const startAt = (mbps: number) => { kbps = Math.round(Math.min(6000, Math.max(800, mbps * 600))); };
export function withStartBitrate(sdp: string, rate: number) {
  return sdp.split(/(?=^m=)/m).map((s) => {
    if (!s.startsWith('m=video') || !/^a=recvonly/m.test(s)) return s;
    for (const [, pt] of s.matchAll(/^a=rtpmap:(\d+) (?:H264|VP8|VP9|AV1)\/90000/gim)) {
      const add = `x-google-start-bitrate=${rate}`, line = new RegExp(`^(a=fmtp:${pt} )(.*?)(\\r?)$`, 'm');
      s = line.test(s) ? s.replace(line, (_m, a: string, b: string, c: string) => a + [...b.split(';').filter((x) => x && !x.startsWith('x-google-start-bitrate')), add].join(';') + c) : s.replace(new RegExp(`^(a=rtpmap:${pt} .*?)(\\r?\\n)`, 'm'), `$1$2a=fmtp:${pt} ${add}$2`);
    }
    return s;
  }).join('');
}
const native = RTCPeerConnection.prototype.setRemoteDescription;
RTCPeerConnection.prototype.setRemoteDescription = function (this: RTCPeerConnection, d: RTCSessionDescriptionInit) { return (native as (d: RTCSessionDescriptionInit) => Promise<void>).call(this, kbps && d?.type === 'answer' && d.sdp ? { type: 'answer', sdp: withStartBitrate(d.sdp, kbps) } : d); } as typeof native;
