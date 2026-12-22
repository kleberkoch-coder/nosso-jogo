import { idOk } from './util.js';
import { doBanco, paraBanco } from './dados-banco.ts';
import { esperarServidor } from './carga.ts';

/* =================== backends =================== */
function FirebaseBackend(cfg, appCheckKey) {
  firebase.initializeApp(cfg);
  if (appCheckKey && firebase.appCheck) {
    try {
      firebase.appCheck().activate(new firebase.appCheck.ReCaptchaEnterpriseProvider(appCheckKey), true);
      /* KAN-239: se o comprovante não vier (é o que o Firebase conta como "solicitação inválida"), avisa o coletor de
         falhas, que grava o navegador e o aparelho (KAN-88). KAN-276: avisa também quando o comprovante volta, e o vigia
         da conexão (nucleo/conexao.ts) pede um comprovante novo quando a internet volta ou a aba volta a aparecer. */
      const falhou = e =>
        document.dispatchEvent(new CustomEvent('nj-appcheck-falhou', { detail: (e && (e.code || e.message)) || '?' }));
      /* Sem comprovante, a biblioteca manda este valor no lugar (é o que o Firebase conta como inválido). */
      const FALSO = 'eyJlcnJvciI6IlVOS05PV05fRVJST1IifQ==';
      const bom = r => {
        if (r && r.error) return falhou(r.error);
        if (r && r.token && r.token !== FALSO) document.dispatchEvent(new CustomEvent('nj-appcheck-ok'));
      };
      const pedirComprovante = forcar => {
        try {
          firebase.appCheck().getToken(!!forcar).then(bom, falhou);
        } catch (e) {
          falhou(e);
        }
      };
      try {
        firebase.appCheck().onTokenChanged(bom, falhou);
      } catch (e) {
        /* sem aviso de troca de comprovante nesta versão */
      }
      /* O vigia da conexão (nucleo/conexao.ts) pede por evento, sem importar este arquivo de volta (o portal também usa
         este arquivo e não tem o vigia). */
      document.addEventListener('nj-pedir-comprovante', e => pedirComprovante(e.detail));
      setTimeout(() => pedirComprovante(false), 4000);
    } catch (e) {
      console.warn('App Check', e);
    }
  }
  const auth = firebase.auth(),
    fs = firebase.firestore();
  /* Testes contra o emulador do Firebase (KAN-170): a montagem de teste define window.FIREBASE_EMULADOR.
     Assim o roteiro de gravação passa pelo Firestore de verdade (com as regras), sem tocar nos dados reais. */
  const em = window.FIREBASE_EMULADOR;
  if (em) {
    auth.useEmulator(em.auth, { disableWarnings: true });
    const [h, p] = String(em.firestore).split(':');
    fs.useEmulator(h, +p);
  }
  try {
    fs.enablePersistence({ synchronizeTabs: true }).catch(() => {});
  } catch (e) {}
  return {
    demo: false,
    /* via = como entrou da última vez ('google' ou 'senha'), mostrado na lista de administradores (pelada-v17).
       Vem primeiro dos provedores ligados à conta e é confirmado pelo token, sem atrasar a abertura do app. */
    onAuth: cb =>
      auth.onAuthStateChanged(u => {
        if (!u) return cb(null);
        const ids = (u.providerData || []).map(p => p.providerId),
          g = ids.includes('google.com'),
          pw = ids.includes('password');
        const o = {
          uid: u.uid,
          email: u.email,
          verificado: !!u.emailVerified,
          anon: u.isAnonymous,
          via: g && !pw ? 'google' : pw && !g ? 'senha' : null,
        };
        cb(o);
        if (!u.isAnonymous)
          u.getIdTokenResult()
            .then(r => {
              const p = r.signInProvider,
                v = p === 'google.com' ? 'google' : p === 'password' ? 'senha' : null;
              if (v && v !== o.via) {
                o.via = v;
                document.dispatchEvent(new Event('nj-via'));
              }
            })
            .catch(() => {});
      }),
    login: (e, p) => auth.signInWithEmailAndPassword(e, p),
    signup: (e, p) => auth.createUserWithEmailAndPassword(e, p),
    reset: e => auth.sendPasswordResetEmail(e),
    /* Sair (KAN-80): além de desconectar, apaga a cópia offline do banco que fica no navegador
       (notas, contatos, caixa e chave Pix do administrador). Depois disso o app precisa recarregar. */
    logout: async () => {
      await auth.signOut();
      try {
        await fs.terminate();
        await fs.clearPersistence();
        return true;
      } catch (e) {
        console.warn('limpar dados do aparelho', e);
        return false;
      }
    },
    /* Tudo já foi enviado ao servidor? Espera até ms; sem sinal, responde false. */
    semPendencias: ms =>
      Promise.race([fs.waitForPendingWrites().then(() => true), sleep(ms || 3000).then(() => false)]),
    anon: () => auth.signInAnonymously(),
    /* Google: abre a janela de escolha de conta. Se o navegador bloquear janelas
       (alguns celulares e o app instalado), troca para o redirecionamento de página inteira. */
    google: async () => {
      const pv = new firebase.auth.GoogleAuthProvider();
      pv.setCustomParameters({ prompt: 'select_account' });
      try {
        return await auth.signInWithPopup(pv);
      } catch (e) {
        if (
          e &&
          [
            'auth/popup-blocked',
            'auth/operation-not-supported-in-this-environment',
            'auth/web-storage-unsupported',
          ].includes(e.code)
        ) {
          await auth.signInWithRedirect(pv);
          return new Promise(() => {});
        }
        throw e;
      }
    },
    redirectResult: () => auth.getRedirectResult(),
    sub(path, cb, err) {
      if (path.split('/').length % 2)
        return fs.collection(path).onSnapshot(s => {
          const o = {};
          s.forEach(d => {
            if (idOk(d.id)) o[d.id] = doBanco(d.data());
          });
          cb(o);
        }, err);
      /* KAN-184: "não existe" vindo só da cópia do aparelho, com internet, ainda não vale: espera o servidor.
         Por isso a escuta inclui as mudanças de metadados (é assim que chega a confirmação do servidor),
         e o app só é avisado quando o conteúdo muda. */
      let ultimo;
      return fs.doc(path).onSnapshot(
        { includeMetadataChanges: true },
        s => {
          if (esperarServidor({ existe: s.exists, daCopia: s.metadata.fromCache, online: navigator.onLine })) return;
          const d = s.exists ? s.data() : null,
            chave = JSON.stringify(d);
          if (chave === ultimo) return;
          ultimo = chave;
          cb(d ? doBanco(d) : null);
        },
        err
      );
    },
    /* Consulta ao vivo com filtro de data e limite (D10): q = {campo, de, ate, ordem:'asc'|'desc', limite}. */
    query(path, q, cb, err) {
      return fsQuery(fs, path, q).onSnapshot(s => {
        const o = {};
        s.forEach(d => {
          if (idOk(d.id)) o[d.id] = doBanco(d.data());
        });
        cb(o);
      }, err);
    },
    /* Uma página de resultados, sem ficar ouvindo (Histórico). cursor vem da página anterior. */
    async pagina(path, q, cursor) {
      let x = fsQuery(fs, path, q);
      if (cursor) x = x.startAfter(cursor);
      const s = await x.get();
      return {
        itens: s.docs.filter(d => idOk(d.id)).map(d => [d.id, doBanco(d.data())]),
        cursor: s.docs[s.docs.length - 1] || null,
        fim: s.docs.length < q.limite,
      };
    },
    async get(path) {
      if (path.split('/').length % 2) {
        const s = await fs.collection(path).get(),
          o = {};
        s.forEach(d => {
          if (idOk(d.id)) o[d.id] = doBanco(d.data());
        });
        return o;
      }
      const s = await fs.doc(path).get();
      return s.exists ? doBanco(s.data()) : null;
    },
    /* Leitura que exige o servidor (migração e Recalcular): sem internet falha, em vez de usar só o que está no aparelho. */
    async getServidor(path) {
      const s = await fs.collection(path).get({ source: 'server' }),
        o = {};
      s.forEach(d => {
        if (idOk(d.id)) o[d.id] = doBanco(d.data());
      });
      return o;
    },
    set: (p, o) => fs.doc(p).set(o),
    /* Grava só os campos informados (D4): duas pessoas mexendo em campos diferentes não se apagam,
       e funciona sem internet. Valores especiais: op.uniao([...]), op.remover([...]), op.apagar(). */
    patch: (p, campos) => fs.doc(p).set(fsCampos(campos), { merge: true }),
    /* Várias gravações juntas: ou entram todas, ou nenhuma (também sem internet, ficam na fila juntas).
       ops = [{tipo:'set'|'patch'|'del', p, o}] */
    lote: ops => {
      const b = fs.batch();
      ops.forEach(x => {
        const d = fs.doc(x.p);
        if (x.tipo === 'del') b.delete(d);
        else if (x.tipo === 'patch') b.set(d, fsCampos(x.o), { merge: true });
        else b.set(d, x.o);
      });
      return b.commit();
    },
    del: p => fs.doc(p).delete(),
    newId: () => fs.collection('_').doc().id,
  };
}
/* Converte os campos de patch para o Firestore. Chave com ponto ('jog.abc.j') vira mapa aninhado,
   para gravar só aquele pedaço da ficha. op.somar usa o incremento do próprio servidor (duas gravações ao mesmo tempo somam as duas). */
function fsCampos(campos) {
  const FV = firebase.firestore.FieldValue,
    o = {};
  for (const k in campos) {
    const v = campos[k],
      x =
        v && v.$op === 'uniao'
          ? FV.arrayUnion(...v.v)
          : v && v.$op === 'remover'
            ? FV.arrayRemove(...v.v)
            : v && v.$op === 'apagar'
              ? FV.delete()
              : v && v.$op === 'somar'
                ? FV.increment(v.n)
                : v && v.$op === 'agora'
                  ? FV.serverTimestamp()
                  : v;
    const ps = k.split('.');
    let a = o;
    for (let i = 0; i < ps.length - 1; i++) {
      if (typeof a[ps[i]] !== 'object' || a[ps[i]] === null) a[ps[i]] = {};
      a = a[ps[i]];
    }
    a[ps[ps.length - 1]] = x;
  }
  return o;
}
function fsQuery(fs, path, q) {
  let x = fs.collection(path);
  if (q.de) x = x.where(q.campo, '>=', q.de);
  if (q.ate) x = x.where(q.campo, '<=', q.ate);
  x = x.orderBy(q.campo, q.ordem || 'asc');
  return q.limite ? x.limit(q.limite) : x;
}
/* Operações especiais para patch(). */
const op = {
  uniao: v => ({ $op: 'uniao', v }),
  remover: v => ({ $op: 'remover', v }),
  apagar: () => ({ $op: 'apagar' }),
  somar: n => ({ $op: 'somar', n }),
  /* KAN-222: a hora do servidor (não a do aparelho). Ao ler, chega como Timestamp do Firebase (ver emMs). */
  agora: () => ({ $op: 'agora' }),
};
let B = null;
let CAP = null;
/* KAN-313 (pelada-v132): pedidos ao banco feitos por esta página (n: leituras, escutas abertas, respostas das escutas
   e gravações; e: escutas abertas), para o registro de uso do dia (nucleo/uso.ts). É aproximado: o Firebase faz
   pedidos internos que o app não vê. */
const USO = { n: 0, e: 0 };
function track(pr) {
  if (CAP && pr && pr.then) CAP.push(pr);
  return pr;
}
function wrapBackend(b) {
  /* Lista dentro de lista vira { __lista } antes de gravar, nos dois bancos (KAN-167; nucleo/dados-banco.ts). */
  const set = b.set,
    patch = b.patch,
    lote = b.lote;
  /* Erro na hora de montar a gravação (ex.: dado que o banco não aceita) vira promessa recusada, para o aviso
     "Não foi possível salvar" aparecer (w, em nucleo/estado.js) em vez de a gravação sumir em silêncio (KAN-170). */
  const seguro = f => {
    try {
      return Promise.resolve(f());
    } catch (e) {
      return Promise.reject(e);
    }
  };
  b.set = (p, o) => seguro(() => set.call(b, p, paraBanco(o)));
  b.patch = (p, c) => seguro(() => patch.call(b, p, paraBanco(c)));
  b.lote = ops =>
    seguro(() =>
      lote.call(
        b,
        ops.map(x => (x.o ? Object.assign({}, x, { o: paraBanco(x.o) }) : x))
      )
    );
  ['set', 'patch', 'lote', 'del', 'login', 'signup', 'reset', 'logout', 'google'].forEach(k => {
    const f = b[k];
    const grava = ['set', 'patch', 'lote', 'del'].includes(k);
    b[k] = (...a) => {
      if (!grava) return track(f.apply(b, a));
      USO.n++;
      const pr = f.apply(b, a);
      /* KAN-327: a gravação recusada leva o caminho (só na memória; o coletor de falhas grava mascarado). */
      return track(
        pr && pr.catch
          ? pr.catch(e => {
              if (e && typeof e === 'object' && !e.caminhoBruto)
                try {
                  e.caminhoBruto = k === 'lote' ? (a[0] || []).map(x => x && x.p) : a[0];
                } catch {
                  /* erro congelado: segue sem o caminho */
                }
              throw e;
            })
          : pr
      );
    };
  });
  ['sub', 'query'].forEach(k => {
    const f = b[k];
    b[k] = (p, q, ...r) => {
      USO.n++;
      USO.e++;
      return k === 'sub'
        ? f.call(b, p, (...x) => (USO.n++, q(...x)), ...r)
        : f.call(b, p, q, (...x) => (USO.n++, r[0](...x)), ...r.slice(1));
    };
  });
  ['get', 'pagina', 'getServidor'].forEach(k => {
    const f = b[k];
    b[k] = (...a) => (USO.n++, f.apply(b, a));
  });
  return b;
}
const BUSY = new Map();
const busyKey = el => [el.dataset.a, el.dataset.v, el.dataset.p, el.dataset.i, el.dataset.c2].join('|');
function setBusy(el, on) {
  if (!el) return;
  if (el.dataset && el.dataset.a) {
    const k = busyKey(el);
    if (on) BUSY.set(k, (BUSY.get(k) || 0) + 1);
    else {
      const n = (BUSY.get(k) || 1) - 1;
      n > 0 ? BUSY.set(k, n) : BUSY.delete(k);
    }
  }
  el.classList.toggle('busy', on);
  el.setAttribute('aria-busy', on ? 'true' : 'false');
}
function applyBusy() {
  document.querySelectorAll('[data-a]').forEach(el => {
    const on = BUSY.has(busyKey(el));
    if (on !== el.classList.contains('busy')) {
      el.classList.toggle('busy', on);
      el.setAttribute('aria-busy', on ? 'true' : 'false');
    }
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* Alteradas por outros módulos (o import de um módulo ES é só leitura). */
function setB(v) {
  B = v;
}
function setCAP(v) {
  CAP = v;
}

export { B, CAP, FirebaseBackend, USO, applyBusy, op, setB, setBusy, setCAP, sleep, wrapBackend };
