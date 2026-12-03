// Veza sa serverom + pamćenje sesije (po tabu), da refresh ne izbaci igrača iz sobe.

const SESSION_KEY = 'shirt.session';

export const socket = window.io({ reconnectionDelay: 400, reconnectionDelayMax: 3000 });

export const session = {
  load() {
    try { return JSON.parse(sessionStorage.getItem(SESSION_KEY)); } catch { return null; }
  },
  save(data) { sessionStorage.setItem(SESSION_KEY, JSON.stringify(data)); },
  clear() { sessionStorage.removeItem(SESSION_KEY); },
};

/** emit s potvrdom: Promise koji se odbija s Error-om (.code, .message) kada server vrati grešku ili istekne vrijeme. */
export function emit(event, payload = {}, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(Object.assign(new Error('Server ne odgovara. Provjeri vezu.'), { code: 'TIMEOUT' }));
    }, timeoutMs);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      if (res && res.ok) resolve(res);
      else reject(Object.assign(new Error((res && res.error && res.error.message) || 'Nepoznata greška.'), { code: res && res.error && res.error.code }));
    });
  });
}
