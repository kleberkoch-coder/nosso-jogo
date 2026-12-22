/* Banco do modo demonstração (KAN-310, pelada-v135; saiu de nucleo/backend.js). Só a prévia das propostas, os testes e
   quem abre o app sem a configuração do Firebase usam: o link do jogador no ar nunca baixa esta parte. Guarda tudo no
   navegador (localStorage 'pelada-demo-v2') e recusa o que o Firestore recusaria, para os testes pegarem (KAN-167). */
import { cl, idOk, uid } from './util.js';
import { doBanco, temListaDentroDeLista } from './dados-banco.ts';
import { sleep } from './backend.js';

type Obj = Record<string, any>;
type Ouvinte = { path: string; cb: (d: unknown) => void };
type Consulta = { campo: string; de?: string; ate?: string; ordem?: string; limite?: number };
type Gravacao = { tipo: string; p: string; o?: Obj };
/* Ganchos dos testes no window (KAN-170, KAN-184, KAN-276, KAN-327). */
const win = (): Obj => window as unknown as Obj;
const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/* Recusa o que o Firestore recusaria (lista dentro de lista, KAN-167). */
function recusarComoFirestore(o: unknown) {
  // Nos testes, window.__falharGravacao simula o banco recusando uma gravação (KAN-170).
  if (win().__falharGravacao) throw new Error('teste: gravação recusada');
  if (o && temListaDentroDeLista(o)) throw new Error('firestore: nested-arrays');
}
/* Testes (KAN-327): window.__njRecusar = ['grupos/x/rodadas/'] faz o modo demonstração recusar, como o Firebase
   ("permission-denied"), as gravações que começam por um desses caminhos. */
function recusarNoTeste(p: string) {
  const l = win().__njRecusar;
  if (Array.isArray(l) && l.some((x: string) => String(p).startsWith(x)))
    throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
}

export function LocalBackend() {
  const K = 'pelada-demo-v2';
  /* KAN-276: sem App Check no modo demonstração; os testes contam os pedidos de comprovante novo. */
  document.addEventListener('nj-pedir-comprovante', e =>
    (win().__njPedidos = win().__njPedidos || []).push(!!(e as CustomEvent).detail)
  );
  let store: Obj = {},
    user: Obj | null = null;
  try {
    store = JSON.parse(localStorage.getItem(K) || '{}');
    user = JSON.parse(localStorage.getItem(K + '-u') || 'null');
  } catch (e) {}
  const subs = new Set<Ouvinte>(),
    acb = new Set<(u: Obj | null) => void>();
  const save = () => {
    try {
      localStorage.setItem(K, JSON.stringify(store));
    } catch (e) {}
  };
  const salvarSo = (p: string) => {
    try {
      const o = JSON.parse(localStorage.getItem(K) || '{}');
      o[p] = store[p];
      localStorage.setItem(K, JSON.stringify(o));
    } catch (e) {}
  };
  const read = (path: string): any => {
    const n = path.split('/').length;
    if (n % 2) {
      const o: Obj = {};
      for (const p in store) {
        const s = p.split('/');
        if (s.length === n + 1 && p.startsWith(path + '/') && idOk(s[n])) o[s[n]!] = doBanco(store[p]);
      }
      return o;
    }
    return doBanco(store[path] ?? null);
  };
  const notify = () => subs.forEach(s => s.cb(cl(read(s.path))));
  const filtrar = (path: string, q: Consulta) => {
    const e = Object.entries(read(path) as Obj).filter(
      ([, d]) => d && d[q.campo] != null && (!q.de || d[q.campo] >= q.de) && (!q.ate || d[q.campo] <= q.ate)
    );
    e.sort((x, y) => String(x[1][q.campo]).localeCompare(String(y[1][q.campo])) * (q.ordem === 'desc' ? -1 : 1));
    return q.limite ? e.slice(0, q.limite) : e;
  };
  /* patch no modo demonstração: mesmas regras do Firestore (chave com ponto = campo aninhado). */
  const aplicarLocal = (p: string, campos: Obj) => {
    const d: Obj = cl(store[p]) || {};
    for (const k in campos) {
      const v = campos[k],
        ps = k.split('.'),
        f = ps.pop() as string;
      let a = d;
      for (const x of ps) {
        if (typeof a[x] !== 'object' || a[x] === null) a[x] = {};
        a = a[x];
      }
      if (v && v.$op === 'uniao') {
        a[f] = (a[f] || []).concat(v.v.filter((x: unknown) => !(a[f] || []).some((y: unknown) => igual(x, y))));
      } else if (v && v.$op === 'remover') {
        a[f] = (a[f] || []).filter((y: unknown) => !v.v.some((x: unknown) => igual(x, y)));
      } else if (v && v.$op === 'apagar') delete a[f];
      else if (v && v.$op === 'somar') a[f] = (a[f] || 0) + v.n;
      else if (v && v.$op === 'agora') a[f] = Date.now();
      else a[f] = cl(v);
    }
    store[p] = d;
  };
  const setU = (u: Obj | null) => {
    user = u;
    try {
      localStorage.setItem(K + '-u', JSON.stringify(u));
    } catch (e) {}
    acb.forEach(f => f(u));
  };
  /* Demonstração: lembra as contas já usadas neste navegador, para o Google saber se a conta é nova (KAN-142). */
  const CT = K + '-contas',
    contas = (): string[] => {
      try {
        return JSON.parse(localStorage.getItem(CT) || '[]');
      } catch (x) {
        return [];
      }
    };
  const lembrar = (e: string) => {
    try {
      const c = contas();
      if (!c.includes(e)) {
        c.push(e);
        localStorage.setItem(CT, JSON.stringify(c));
      }
    } catch (x) {}
  };
  const lg = async (e: string, p: string) => {
    if (!e || !p) throw { code: 'auth/invalid-credential' };
    lembrar(e.toLowerCase());
    setU({
      uid: 'u-' + e.toLowerCase().replace(/[^a-z0-9]/g, ''),
      email: e.toLowerCase(),
      verificado: true,
      anon: false,
      via: p === 'google' ? 'google' : 'senha',
    });
  };
  return {
    demo: true,
    onAuth(cb: (u: Obj | null) => void) {
      acb.add(cb);
      setTimeout(() => cb(user), 0);
    },
    login: lg,
    signup: lg,
    reset: async () => {},
    logout: async () => {
      setU(null);
      return true;
    },
    semPendencias: async () => !win().__demoPendente,
    google: async (hint?: string) => {
      await sleep(500);
      const e = hint && /\S+@\S+\.\S+/.test(hint) ? hint : 'organizador.teste@gmail.com',
        novo = !contas().includes(e.toLowerCase());
      await lg(e, 'google');
      return { additionalUserInfo: { isNewUser: novo } };
    },
    redirectResult: async () => null,
    anon: async () => setU({ uid: 'anon-' + uid(), email: null, anon: true }),
    sub(path: string, cb: (d: unknown) => void, err?: (e: Obj) => void) {
      /* Testes (KAN-184): window.__njFalhar = {caminho: n} faz as n primeiras leituras daquele caminho falharem por rede;
         window.__njSegurar = {caminho: true} faz a leitura nunca responder (internet muito lenta). */
      if ((win().__njSegurar || {})[path]) return () => {};
      const f = win().__njFalhar;
      if (f && f[path] > 0) {
        f[path]--;
        const t = setTimeout(() => err && err({ code: 'unavailable' }), 30);
        return () => clearTimeout(t);
      }
      const s = { path, cb };
      subs.add(s);
      setTimeout(() => cb(cl(read(path))), 0);
      return () => subs.delete(s);
    },
    query(path: string, q: Consulta, cb: (d: unknown) => void) {
      const run = () => cb(cl(Object.fromEntries(filtrar(path, q))));
      const s = { path, cb: run };
      subs.add(s);
      setTimeout(run, 0);
      return () => subs.delete(s);
    },
    async pagina(path: string, q: Consulta, cursor?: number) {
      const todos = filtrar(path, Object.assign({}, q, { limite: 0 })),
        ini = cursor || 0,
        itens = todos.slice(ini, ini + (q.limite || 0));
      await sleep(150);
      return { itens: cl(itens), cursor: ini + itens.length, fim: ini + itens.length >= todos.length };
    },
    async get(path: string) {
      await sleep(100);
      return cl(read(path));
    },
    async getServidor(path: string) {
      await sleep(100);
      return cl(read(path));
    },
    set: async (p: string, o: Obj) => {
      recusarNoTeste(p);
      recusarComoFirestore(o);
      store[p] = cl(o);
      save();
      notify();
      await sleep(250);
    },
    patch: async (p: string, campos: Obj) => {
      recusarNoTeste(p);
      recusarComoFirestore(campos);
      aplicarLocal(p, campos);
      /* KAN-313: o registro de uso (nucleo/uso.ts) grava sozinho, inclusive ao recarregar; regravar o banco inteiro
         desfaria o que os testes acabaram de pôr nele. Grava só o próprio documento, sem avisar as telas. */
      if (p.startsWith('uso/')) return void salvarSo(p);
      save();
      notify();
      await sleep(250);
    },
    lote: async (ops: Gravacao[]) => {
      ops.forEach(x => recusarNoTeste(x.p));
      ops.forEach(x => recusarComoFirestore(x.o));
      ops.forEach(x => {
        if (x.tipo === 'del') delete store[x.p];
        else if (x.tipo === 'patch') aplicarLocal(x.p, x.o || {});
        else store[x.p] = cl(x.o);
      });
      save();
      notify();
      await sleep(250);
    },
    del: async (p: string) => {
      recusarNoTeste(p);
      delete store[p];
      save();
      notify();
      await sleep(250);
    },
    newId: uid,
  };
}
