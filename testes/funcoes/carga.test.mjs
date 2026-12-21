/* KAN-275: teste de carga das funções dos avisos no EMULADOR do Firebase (nunca toca nos dados reais). Roda na tarefa
   "funcoes" depois de avisos.test.mjs (--test-concurrency=1). Mede:
   - a rotina de 15 minutos com 1.000 grupos com aviso ligado: tempo e quantos grupos avaliou;
   - 50 respostas pelo link em 10 s no mesmo grupo: todos os avisos saem, sem erro de transação, e quantas leituras
     cada resposta faz;
   - KAN-312: o mês de 1.000 grupos cabe no teto, 200 respostas em 1 minuto em 20 grupos (tempo máximo de cada uma) e o
     erro de uma resposta guardada indo para o banco de falhas.
   O resultado vai para a saída (linha "Carga das funções: …"), que a tarefa mostra no resumo. */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { LIMITE_MES, MAX_RESPOSTA, aoResponder, verificarAvisos } from '../../funcoes/src/logica.ts';

const req = createRequire(new URL('../../funcoes/package.json', import.meta.url));
const { initializeApp, getApps } = req('firebase-admin/app');
const { FieldValue, getFirestore } = req('firebase-admin/firestore');

if (!getApps().length) initializeApp({ projectId: 'demo-nosso-jogo' });
const db = getFirestore();
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* Conta as leituras: cada documento lido conta 1; consulta conta os documentos que voltaram (no mínimo 1); contagem
   (count) conta 1, como o Firestore cobra. */
function contador(base) {
  const n = { leituras: 0 };
  const ref = r => ({
    id: r.id,
    get: async () => (n.leituras++, r.get()),
    set: (d, o) => r.set(d, o),
    delete: () => r.delete(),
    collection: c => consulta(r.collection(c)),
    _r: r,
  });
  const consulta = q => ({
    where: (a, b, c) => consulta(q.where(a, b, c)),
    get: async () => {
      const s = await q.get();
      n.leituras += Math.max(1, s.size);
      return s;
    },
    count: () => ({ get: async () => (n.leituras++, q.count().get()) }),
    doc: id => ref(q.doc(id)),
  });
  const db2 = {
    somar: n => FieldValue.increment(n),
    doc: p => ref(base.doc(p)),
    collection: p => consulta(base.collection(p)),
    runTransaction: f =>
      base.runTransaction(t =>
        f({
          get: async r => (n.leituras++, t.get(r._r || r)),
          set: (r, d) => t.set(r._r || r, d),
        })
      ),
  };
  return { db: db2, n };
}

const N = 1000;
before(async () => {
  /* 1.000 grupos com mínimo e um administrador com aviso ligado, sem rodada na janela (o caso comum da rotina). */
  for (let i = 0; i < N; i += 250) {
    const b = db.batch();
    for (let k = i; k < Math.min(N, i + 250); k++) {
      const g = 'carga' + k;
      b.set(db.doc('grupos/' + g), { name: 'Carga ' + k, owner: 'u' + k, cfg: { minPos: { _total: 10 } } });
      b.set(db.doc('avisos/' + g + '_u' + k), { gid: g, uid: 'u' + k, ligado: true });
    }
    await b.commit();
  }
});

test('CT-KAN-275-01: a rotina de 15 minutos avalia 1.000 grupos em menos de 30 s', async () => {
  const { db: d2, n } = contador(db);
  const t0 = Date.now();
  const r = await verificarAvisos(d2, async ms => ms.map(() => 'ok'), Date.UTC(2027, 6, 1, 3));
  const s = (Date.now() - t0) / 1000;
  console.log(`Carga das funções: rotina com ${r.grupos} grupos em ${s.toFixed(1)} s, ${n.leituras} leituras`);
  assert.ok(r.grupos >= N, `avaliou ${r.grupos} grupos`);
  assert.equal(r.cortada, false);
  assert.ok(s < 30, `levou ${s.toFixed(1)} s`);
});

test('CT-KAN-275-02: 50 respostas pelo link em 10 s no mesmo grupo: todos os avisos, sem erro, até 12 leituras cada', async () => {
  const G = 'cargaLink';
  /* Conta própria (donoCarga): o "dono" dos outros testes já tem celulares registrados. */
  await db.doc('grupos/' + G).set({ name: 'Carga link', owner: 'donoCarga', cfg: {} });
  await db.doc('grupos/' + G + '/membros/donoCarga').set({ uid: 'donoCarga', role: 'owner' });
  await db.doc('avisos/' + G + '_donoCarga').set({ gid: G, uid: 'donoCarga', ligado: true });
  await db.doc('usuarios/donoCarga/aparelhos/celcarga').set({ token: 'token-carga', lang: 'pt-BR' });
  await db.doc('grupos/' + G + '/rodadas/rc').set({ date: '2027-07-02', time: '20:00' });
  const enviados = [],
    leituras = [],
    erros = [];
  const enviar = async ms => (enviados.push(...ms), ms.map(() => 'ok'));
  const t0 = Date.now();
  await Promise.all(
    Array.from({ length: 50 }, async (_, i) => {
      await sleep(i * 200); // 50 em 10 s
      const pid = 'p' + i;
      await db
        .doc('grupos/' + G + '/rodadas/rc/presencas/' + pid)
        .set({ s: 'in', t: i, by: 'anon' + i, nome: 'Jog ' + i });
      const { db: d2, n } = contador(db);
      try {
        const r = await aoResponder(
          d2,
          { gid: G, rid: 'rc', pid },
          null,
          { s: 'in', by: 'anon' + i, nome: 'Jog ' + i },
          enviar,
          Date.UTC(2027, 6, 2, 15)
        );
        if (r !== 'enviados:1') erros.push(r);
      } catch (e) {
        erros.push(String(e && e.message));
      }
      leituras.push(n.leituras);
    })
  );
  const s = (Date.now() - t0) / 1000,
    max = Math.max(...leituras);
  console.log(
    `Carga das funções: 50 respostas em ${s.toFixed(1)} s, ${enviados.length} avisos, até ${max} leituras cada`
  );
  assert.deepEqual(erros, []);
  assert.equal(enviados.length, 50);
  assert.ok(max <= 12, `leituras por resposta: até ${max}`);
});

test('CT-KAN-279-04: troca barrada pelo freio termina sem ler administradores nem celulares', async () => {
  const G = 'cargaFreio';
  await db.doc('grupos/' + G).set({ name: 'Freio', owner: 'donoF', cfg: {} });
  await db.doc('grupos/' + G + '/membros/donoF').set({ uid: 'donoF', role: 'owner' });
  await db.doc('avisos/' + G + '_donoF').set({ gid: G, uid: 'donoF', ligado: true });
  await db.doc('usuarios/donoF/aparelhos/c').set({ token: 'tk-f', lang: 'pt-BR' });
  const enviar = async ms => ms.map(() => 'ok');
  const t0 = Date.UTC(2027, 10, 1, 18);
  assert.equal(
    await aoResponder(db, { gid: G, rid: 'x', pid: 'p' }, null, { s: 'in', by: 'anonF' }, enviar, t0),
    'enviados:1'
  );
  const { db: d2, n } = contador(db);
  assert.equal(
    await aoResponder(d2, { gid: G, rid: 'x', pid: 'p' }, { s: 'in' }, { s: 'out', by: 'anonF' }, enviar, t0 + 1000),
    'freio'
  );
  console.log(`Carga das funções: troca barrada pelo freio com ${n.leituras} leituras`);
  assert.ok(n.leituras <= 2, `leituras: ${n.leituras}`);
});

test('CT-KAN-312-01: o mês de 1.000 grupos com aviso ligado cabe no teto (premissas da D63)', () => {
  /* D63: ~260 respostas pelo link por grupo no mês, até 2 celulares de administradores por grupo (pior caso, sem
     descontar o freio de 10 minutos), mais ~4 avisos de "faltam pessoas" e ~2 aniversários por mês, também em 2
     celulares. */
  const grupos = 1000,
    celulares = 2,
    porGrupo = (260 + 4 + 2) * celulares,
    mes = grupos * porGrupo;
  console.log(`Carga das funções: mês simulado de ${grupos} grupos = ${mes} avisos; teto ${LIMITE_MES}`);
  assert.ok(mes < LIMITE_MES, `${mes} avisos passariam do teto de ${LIMITE_MES}`);
  assert.ok(MAX_RESPOSTA >= 30, `cópias da resposta pelo link: ${MAX_RESPOSTA}`);
});

test('CT-KAN-312-02: 200 respostas em 1 minuto, em 20 grupos: todos os avisos saem e o tempo máximo fica anotado', async () => {
  const G = 20,
    R = 200;
  for (let g = 0; g < G; g++) {
    const gid = 'pico' + g,
      dono = 'donoPico' + g;
    await db.doc('grupos/' + gid).set({ name: 'Pico ' + g, owner: dono, cfg: {} });
    await db.doc('grupos/' + gid + '/membros/' + dono).set({ uid: dono, role: 'owner' });
    await db.doc('avisos/' + gid + '_' + dono).set({ gid, uid: dono, ligado: true });
    await db.doc('usuarios/' + dono + '/aparelhos/cel').set({ token: 'token-pico-' + g, lang: 'pt-BR' });
    await db.doc('grupos/' + gid + '/rodadas/rp').set({ date: '2027-07-07', time: '20:00' });
  }
  const enviados = [],
    tempos = [],
    erros = [];
  const enviar = async ms => (enviados.push(...ms), ms.map(() => 'ok'));
  const t0 = Date.now();
  await Promise.all(
    Array.from({ length: R }, async (_, i) => {
      await sleep(i * 300); // 200 em 60 s
      const gid = 'pico' + (i % G),
        pid = 'p' + i,
        ini = Date.now();
      try {
        const r = await aoResponder(
          contador(db).db,
          { gid, rid: 'rp', pid },
          null,
          { s: 'in', by: 'anonPico' + i, nome: 'Jog ' + i },
          enviar,
          Date.UTC(2027, 6, 7, 22)
        );
        if (r !== 'enviados:1') erros.push(gid + '/' + pid + ': ' + r);
      } catch (e) {
        erros.push(String(e && e.message));
      }
      tempos.push(Date.now() - ini);
    })
  );
  const s = (Date.now() - t0) / 1000,
    max = Math.max(...tempos);
  console.log(
    `Carga das funções: ${R} respostas em ${G} grupos em ${s.toFixed(1)} s, ${enviados.length} avisos, tempo máximo ${max} ms por resposta`
  );
  assert.deepEqual(erros, []);
  assert.equal(enviados.length, R);
});

test('CT-KAN-312-03: erro ao mandar uma resposta guardada pelo freio vai para o banco de falhas (tipo Aviso)', async () => {
  const agora = Date.UTC(2027, 6, 8, 12);
  await db.doc('avisosEnviados/quebrado_rq_pq').set({
    gid: 'quebrado',
    rid: 'rq',
    pid: 'pq',
    nome: 'Jog Q',
    t: agora - 20 * 60 * 1000,
    s: 'in',
    ps: 'out',
    pend: true,
  });
  /* O grupo não pode ser lido (como um erro do banco no meio da rotina). */
  const quebrado = {
    somar: n => FieldValue.increment(n),
    collection: p => db.collection(p),
    runTransaction: f => db.runTransaction(f),
    doc: p => {
      const r = db.doc(p);
      if (p !== 'grupos/quebrado') return r;
      return { id: r.id, set: (d, o) => r.set(d, o), get: async () => Promise.reject(new Error('banco indisponível')) };
    },
  };
  const r = await verificarAvisos(quebrado, async ms => ms.map(() => 'ok'), agora, { faltas: false, niver: false });
  assert.equal(r.guardadas.includes('quebrado/rq/pq'), false);
  const f = (await db.collection('falhas').where('g', '==', 'quebrado').get()).docs.map(d => d.data());
  assert.equal(f.length, 1, `falhas: ${JSON.stringify(f)}`);
  assert.equal(f[0].t, 'aviso');
  assert.match(f[0].m, /resposta guardada: banco indisponível/);
  assert.equal(JSON.stringify(f[0]).includes('Jog Q'), false, 'sem nada pessoal (nome do jogador)');
});
