'use strict';
/* Mreža: WebSocket, reconnect, spremanje tokena. Stanje igre dolazi isključivo sa servera. */
const App = {
  ws: null, state: null, offset: 0, images: new Map(), retry: 0, queue: [],

  connect() {
    const ws = this.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
    ws.onopen = () => {
      this.retry = 0; document.getElementById('conn').classList.add('hidden');
      const token = localStorage.getItem('dr_token');
      if (token) ws.send(JSON.stringify({ type: 'resume', token }));
      for (const m of this.queue.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } this.onMessage(m); };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      document.getElementById('conn').classList.remove('hidden');
      setTimeout(() => this.connect(), Math.min(1000 * 2 ** this.retry++, 5000));
    };
    ws.onerror = () => {};
    clearInterval(this.hb);
    this.hb = setInterval(() => this.send({ type: 'ping' }, true), 20000);
  },

  send(obj, dropIfClosed) {
    if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(obj)); return true; }
    if (!dropIfClosed) this.queue.push(obj);
    return false;
  },

  onMessage(m) {
    switch (m.type) {
      case 'welcome': localStorage.setItem('dr_token', m.token); break;
      case 'state':
        this.state = m; this.offset = m.serverNow - Date.now();
        Game.render(m); break;
      case 'image': this.images.set(m.id, m.data); Game.onImage(m.id); break;
      case 'error': UI.toast(m.message); Game.onError(m.message); break;
      case 'resumeFail': case 'left':
        localStorage.removeItem('dr_token'); this.state = null; this.images.clear(); Game.home(); break;
      default:
    }
  },
};

window.addEventListener('DOMContentLoaded', () => {
  UI.init(); Music.init(); Game.init(); Game.home(); App.connect();
});
