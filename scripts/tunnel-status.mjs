// cloudflared prints the issued address on its own row in the success banner.
export function watchTunnelStatus() {
  let banner = false, registered = false, announced = false;
  let origin;
  return line => {
    if (announced) return;
    const message = line.replace(/^.*?\bINF\s+/, '').trim();
    if (/Your (?:protected )?quick Tunnel has been created!/i.test(message)) banner = true;
    if (banner) {
      const issued = /^(?:\|\s*)?(https:\/\/(?!api\.)[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com)\/?\s*(?:\|)?$/i.exec(message);
      if (issued) origin = new URL(issued[1]).origin;
    }
    if (/^Registered tunnel connection\b/i.test(message)) registered = true;
    if (origin && registered) { announced = true; return origin; }
  };
}
