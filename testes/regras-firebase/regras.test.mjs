/* Regras do Firebase testadas no emulador (KAN-104).
   Roda no GitHub a cada proposta de mudança (tarefa "regras-firebase" em .github/workflows/testes.yml):
     npx firebase emulators:exec --only firestore --project demo-nosso-jogo "node --test testes/regras-firebase/*.test.mjs"
   As regras vão ao ar sozinhas no Merge; se algum caso aqui falhar, a proposta fica vermelha. */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  arrayRemove,
  deleteField,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

let env;
const G = 'grupos/g1';
const senha = { firebase: { sign_in_provider: 'password' } };
const db = {
  adm: () => env.authenticatedContext('adm', senha).firestore(), // administrador do g1
  dono: () => env.authenticatedContext('dono', senha).firestore(), // organizador do g1
  outro: () => env.authenticatedContext('outro', senha).firestore(), // administrador de OUTRO grupo
  anon: () => env.authenticatedContext('anon1', { firebase: { sign_in_provider: 'anonymous' } }).firestore(), // jogador pelo link
  semLogin: () => env.unauthenticatedContext().firestore(),
  admEmail: () =>
    env.authenticatedContext('adm', { email: 'adm@x.com', firebase: { sign_in_provider: 'password' } }).firestore(),
  portal: () =>
    env
      .authenticatedContext('kleber', {
        email: 'kleberkoch@gmail.com',
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' },
      })
      .firestore(),
  // Mesmo e-mail do Kleber, mas outra conta (outro identificador): não entra.
  portalSemConfirmar: () =>
    env
      .authenticatedContext('falso', {
        email: 'kleberkoch@gmail.com',
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' },
      })
      .firestore(),
  // Identificador certo, mas entrando por e-mail e senha: não entra (o portal só aceita Google).
  portalSenha: () =>
    env
      .authenticatedContext('kleber', { email: 'kleberkoch@gmail.com', firebase: { sign_in_provider: 'password' } })
      .firestore(),
};

before(async () => {
  // Nos testes, o administrador do portal é a conta 'kleber' (no ar, a lista tem só o identificador real do Kleber).
  const regras = fs
    .readFileSync('firestore.rules', 'utf8')
    .replace(/\/\*ADMINS_PORTAL\*\/\[[^\]]*\]/, "/*ADMINS_PORTAL*/['kleber']");
  if (!regras.includes("['kleber']")) throw new Error('Marcador ADMINS_PORTAL não encontrado em firestore.rules');
  env = await initializeTestEnvironment({ projectId: 'demo-nosso-jogo', firestore: { rules: regras } });
});
after(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const f = ctx.firestore(),
      s = (p, o) => setDoc(doc(f, p), o);
    // Planos (KAN-119): nos testes antigos, todos no Plano A (transição bem longe); os testes dos planos mudam a data.
    await s('sistema/planos', { transicaoAte: Date.UTC(2100, 0, 1) });
    await s(G, { name: 'G1', owner: 'dono', ativo: true, createdAt: 1 });
    await s(G + '/membros/dono', { uid: 'dono', role: 'owner', email: 'dono@x.com' });
    await s(G + '/membros/adm', { uid: 'adm', role: 'admin', email: 'adm@x.com' });
    await s('grupos/g2', { name: 'G2', owner: 'outro', ativo: true, createdAt: 1 });
    await s('grupos/g2/membros/outro', { uid: 'outro', role: 'owner' });
    await s(G + '/rodadas/r1', { date: '2026-10-05', locked: false, np: 1 });
    await s(G + '/rodadas/r2', { date: '2026-10-12', locked: true });
    await s(G + '/rodadas/r1/partidas/p1', { ca: 0, cb: 1, ga: 1, gb: 0, pa: ['a'], pb: ['b'], goals: [] });
    await s(G + '/resumos/2026-10', { mes: '2026-10', jog: { a: { j: 1, v: 1 } } });
    await s(G + '/caixa/c1', { k: 'mensal', v: 80, d: '2026-10-02' });
    await s(G + '/privado/caixa', { pix: 'chave', mensal: 80 });
    await s(G + '/jogadores/j1', { name: 'Cadastrado' });
    // Grupo antigo, ainda com mensalidade e diária no documento público (KAN-79)
    await s('grupos/g3', { name: 'G3', owner: 'adm', ativo: true, createdAt: 1, cfg: { mensal: 80, diaria: 20 } });
    await s('grupos/g3/membros/adm', { uid: 'adm', role: 'owner' });
  });
});

describe('partidas (KAN-86)', () => {
  test('jogador pelo link e visitante leem o placar', async () => {
    await assertSucceeds(getDoc(doc(db.anon(), G + '/rodadas/r1/partidas/p1')));
    await assertSucceeds(getDoc(doc(db.semLogin(), G + '/rodadas/r1/partidas/p1')));
  });
  test('jogador pelo link não grava nem apaga partida', async () => {
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/r1/partidas/p2'), { ga: 9 }));
    await assertFails(deleteDoc(doc(db.anon(), G + '/rodadas/r1/partidas/p1')));
  });
  test('administrador de outro grupo não grava nem apaga', async () => {
    await assertFails(setDoc(doc(db.outro(), G + '/rodadas/r1/partidas/p2'), { ga: 9 }));
    await assertFails(deleteDoc(doc(db.outro(), G + '/rodadas/r1/partidas/p1')));
  });
  test('administrador cria partida nova', async () => {
    await assertSucceeds(setDoc(doc(db.adm(), G + '/rodadas/r1/partidas/p2'), { ga: 2, gb: 2 }));
  });
  test('partida já existente não é regravada (evita contar em dobro)', async () => {
    await assertFails(setDoc(doc(db.adm(), G + '/rodadas/r1/partidas/p1'), { ga: 5 }));
  });
  test('KAN-176: administrador edita a partida subindo a versão de 1 em 1', async () => {
    const p = doc(db.adm(), G + '/rodadas/r1/partidas/p1');
    await assertSucceeds(setDoc(p, { ca: 0, cb: 1, ga: 1, gb: 1, pa: ['a'], pb: ['b'], goals: [], ver: 1 }));
    await assertSucceeds(setDoc(p, { ca: 0, cb: 1, ga: 2, gb: 1, pa: ['a'], pb: ['b'], goals: [], ver: 2 }));
  });
  test('KAN-176: edição com versão velha (outro aparelho já editou) é recusada', async () => {
    const p = doc(db.adm(), G + '/rodadas/r1/partidas/p1');
    await assertSucceeds(setDoc(p, { ga: 1, gb: 1, ver: 1 }));
    await assertFails(setDoc(p, { ga: 3, gb: 1, ver: 1 }));
  });
  test('KAN-176: jogador pelo link e administrador de outro grupo não editam', async () => {
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/r1/partidas/p1'), { ga: 9, ver: 1 }));
    await assertFails(setDoc(doc(db.outro(), G + '/rodadas/r1/partidas/p1'), { ga: 9, ver: 1 }));
  });
  test('apagar só o que existe: a segunda vez é recusada', async () => {
    await assertSucceeds(deleteDoc(doc(db.adm(), G + '/rodadas/r1/partidas/p1')));
    await assertFails(deleteDoc(doc(db.adm(), G + '/rodadas/r1/partidas/p1')));
  });
  test('lote com partida repetida é recusado inteiro (o resumo não muda)', async () => {
    const f = db.adm(),
      b = writeBatch(f);
    b.set(doc(f, G + '/rodadas/r1/partidas/p1'), { ga: 1 });
    b.set(doc(f, G + '/resumos/2026-10'), { mes: '2026-10', jog: { a: { j: increment(1) } } }, { merge: true });
    await assertFails(b.commit());
    await env.withSecurityRulesDisabled(async ctx => {
      const d = (await getDoc(doc(ctx.firestore(), G + '/resumos/2026-10'))).data();
      if (d.jog.a.j !== 1) throw new Error('o resumo mudou: ' + d.jog.a.j);
    });
  });
  test('lote de partida nova + contagem + resumo é aceito', async () => {
    const f = db.adm(),
      b = writeBatch(f);
    b.set(doc(f, G + '/rodadas/r1/partidas/p3'), { ga: 3, gb: 1 });
    b.set(doc(f, G + '/rodadas/r1'), { np: increment(1) }, { merge: true });
    b.set(
      doc(f, G + '/resumos/2026-10'),
      {
        mes: '2026-10',
        at: 1,
        jog: { a: { j: increment(1), v: increment(1) } },
        jogos: { p3: { rid: 'r1', ga: 3, gb: 1 } },
      },
      { merge: true }
    );
    await assertSucceeds(b.commit());
  });
});

describe('resumos por mês (KAN-87)', () => {
  test('só administradores do grupo leem', async () => {
    await assertSucceeds(getDoc(doc(db.adm(), G + '/resumos/2026-10')));
    await assertFails(getDoc(doc(db.anon(), G + '/resumos/2026-10')));
    await assertFails(getDoc(doc(db.outro(), G + '/resumos/2026-10')));
    await assertFails(getDoc(doc(db.semLogin(), G + '/resumos/2026-10')));
  });
  test('jogador pelo link e outro grupo não gravam', async () => {
    await assertFails(setDoc(doc(db.anon(), G + '/resumos/2026-10'), { mes: '2026-10' }, { merge: true }));
    await assertFails(setDoc(doc(db.outro(), G + '/resumos/2026-10'), { mes: '2026-10' }, { merge: true }));
  });
  test('administrador soma com incremento (gravação parcial)', async () => {
    await assertSucceeds(
      setDoc(
        doc(db.adm(), G + '/resumos/2026-10'),
        { mes: '2026-10', jog: { a: { j: increment(1) } } },
        { merge: true }
      )
    );
  });
  test('campo fora da lista, mês diferente do nome ou nome inválido são recusados', async () => {
    await assertFails(setDoc(doc(db.adm(), G + '/resumos/2026-10'), { mes: '2026-10', extra: 1 }, { merge: true }));
    await assertFails(setDoc(doc(db.adm(), G + '/resumos/2026-11'), { mes: '2026-10' }));
    await assertFails(setDoc(doc(db.adm(), G + '/resumos/outubro'), { mes: 'outubro' }));
  });
});

describe('caixa e dados privados', () => {
  test('caixa e privado: só administradores', async () => {
    await assertSucceeds(getDoc(doc(db.adm(), G + '/caixa/c1')));
    await assertFails(getDoc(doc(db.anon(), G + '/caixa/c1')));
    await assertFails(getDoc(doc(db.outro(), G + '/caixa/c1')));
    await assertFails(getDoc(doc(db.anon(), G + '/privado/caixa')));
  });
  test('lançamento: apagar só o que existe', async () => {
    await assertSucceeds(deleteDoc(doc(db.adm(), G + '/caixa/c1')));
    await assertFails(deleteDoc(doc(db.adm(), G + '/caixa/c1')));
  });
  test('chave Pix não pode ir para o documento público do grupo', async () => {
    await assertFails(updateDoc(doc(db.adm(), G), { cfg: { pix: 'nova' } }));
  });
});

describe('presença pelo link', () => {
  const pres = { s: 'in', t: Date.now(), by: 'anon1', dev: 'anon1' };
  test('jogador confirma com a lista aberta', async () => {
    await assertSucceeds(setDoc(doc(db.anon(), G + '/rodadas/r1/presencas/j1'), pres));
  });
  test('lista fechada recusa a confirmação', async () => {
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/r2/presencas/j1'), pres));
  });
  test('identificador com código (aspas/tags) é recusado (KAN-76)', async () => {
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/r1/presencas/x"><img src=x onerror=alert(1)>'), pres));
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/r1/presencas/' + 'a'.repeat(80)), pres));
  });
  test('campo estranho na presença é recusado', async () => {
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/r1/presencas/j1'), Object.assign({ nota: 10 }, pres)));
  });
});

describe('votos pelo link (KAN-76)', () => {
  const V = G + '/votacoes/v1';
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), V), { open: true, cats: [{ id: 'mvp' }] });
    });
  });
  test('voto com identificador válido é aceito', async () => {
    await assertSucceeds(setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v: { mvp: 'j2' }, t: 1 }));
  });
  test('voto com identificador de quem vota contendo código é recusado', async () => {
    await assertFails(setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: '"><b>x', v: { mvp: 'j2' }, t: 1 }));
  });
  test('voto com mais de 30 categorias é recusado', async () => {
    const v = {};
    for (let i = 0; i < 31; i++) v['c' + i] = 'j1';
    await assertFails(setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v, t: 1 }));
  });
  test('KAN-198: voto normal em várias categorias, inclusive categoria criada pelo organizador, é aceito', async () => {
    await assertSucceeds(
      setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v: { best: 'j2', gk: 'j3', xMvk3b2: 'av-1' }, t: 1 })
    );
    await assertSucceeds(setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v: {}, t: 2 }));
  });
  test('KAN-198: voto com escolhido de mais de 64 letras, texto com código ou que não é texto é recusado', async () => {
    await assertFails(setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v: { best: 'x'.repeat(65) }, t: 1 }));
    await assertFails(setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v: { best: '<b>x' }, t: 1 }));
    await assertFails(
      setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v: { best: { a: 'x'.repeat(5000) } }, t: 1 })
    );
    await assertFails(
      setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v: { best: 'j2', mvp: 'a|'.repeat(1100) + 'a' }, t: 1 })
    );
  });
});

describe('auditoria da votação: trocas com a hora do servidor (KAN-222, KAN-224)', () => {
  const V = G + '/votacoes/v1';
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  // Voto e troca no mesmo lote, como o app grava desde a v88: troca com id {aparelho}_{nt}
  const votar = (f, escolha, nt, troca = {}, id) => {
    const b = writeBatch(f);
    b.set(doc(f, V + '/votos/anon1'), { pid: 'j1', v: { mvp: escolha }, t: Date.now(), nt });
    b.set(
      doc(f, V + '/trocas/' + (id || 'anon1_' + nt)),
      Object.assign({ u: 'anon1', pid: 'j1', c: 'mvp', p: escolha, em: serverTimestamp() }, troca)
    );
    return b.commit();
  };
  beforeEach(() =>
    semRegras(async f => {
      await setDoc(doc(f, V), { open: true, cats: [{ id: 'mvp' }] });
      const ts = await getDocs(collection(f, V + '/trocas'));
      await Promise.all(ts.docs.map(d => deleteDoc(d.ref)));
      await deleteDoc(doc(f, V + '/votos/anon1'));
    })
  );
  test('voto com a troca no mesmo lote, com a hora do servidor, é aceito', async () => {
    await assertSucceeds(votar(db.anon(), 'j2', 1));
  });
  test('troca com hora do aparelho (não a do servidor) é recusada', async () => {
    await assertFails(votar(db.anon(), 'j2', 1, { em: Date.now() }));
  });
  test('troca que não bate com o voto gravado junto é recusada', async () => {
    await assertFails(votar(db.anon(), 'j2', 1, { p: 'j3' }));
  });
  test('troca em nome de outro aparelho ou com campo a mais é recusada', async () => {
    await assertFails(votar(db.anon(), 'j2', 1, { u: 'outroAparelho' }));
    await assertFails(votar(db.anon(), 'j2', 1, { extra: 1 }));
  });
  test('com a votação encerrada, a troca é recusada', async () => {
    await semRegras(f => setDoc(doc(f, V), { open: false, cats: [{ id: 'mvp' }] }));
    await assertFails(votar(db.anon(), 'j2', 1));
  });
  test('ninguém altera uma troca; só o administrador apaga', async () => {
    await assertSucceeds(votar(db.anon(), 'j2', 1));
    await assertFails(updateDoc(doc(db.anon(), V + '/trocas/anon1_1'), { p: 'j3' }));
    await assertFails(updateDoc(doc(db.adm(), V + '/trocas/anon1_1'), { p: 'j3' }));
    await assertFails(deleteDoc(doc(db.anon(), V + '/trocas/anon1_1')));
    await assertSucceeds(deleteDoc(doc(db.adm(), V + '/trocas/anon1_1')));
  });
  test('só administradores do grupo leem as trocas e os votos de todos', async () => {
    await assertSucceeds(votar(db.anon(), 'j2', 1));
    await assertSucceeds(getDoc(doc(db.adm(), V + '/trocas/anon1_1')));
    await assertSucceeds(getDocs(collection(db.adm(), V + '/votos')));
    await assertFails(getDoc(doc(db.anon(), V + '/trocas/anon1_1')));
    await assertFails(getDoc(doc(db.outro(), V + '/trocas/anon1_1')));
    await assertFails(getDocs(collection(db.anon(), V + '/votos')));
    await assertFails(getDocs(collection(db.outro(), V + '/votos')));
  });
  test('KAN-224: Léo para Marcão entra junto (voto, contador e troca); o contador sobe de 1 em 1', async () => {
    await assertSucceeds(votar(db.anon(), 'j2', 1));
    await assertSucceeds(votar(db.anon(), 'j3', 2));
    // pular o contador, repetir um id já usado ou usar id solto com contador é recusado
    await assertFails(votar(db.anon(), 'j2', 4));
    await assertFails(votar(db.anon(), 'j2', 3, {}, 'anon1_2'));
    await assertFails(votar(db.anon(), 'j2', 3, {}, 'qualquerId'));
    let n = 0;
    await semRegras(async f => {
      n = (await getDocs(collection(f, V + '/trocas'))).size;
    });
    assert.equal(n, 2);
  });
  test('KAN-223/224: gravar de novo o mesmo nome com uma troca é recusado; o voto continua valendo', async () => {
    await assertSucceeds(votar(db.anon(), 'j2', 1));
    await assertFails(votar(db.anon(), 'j2', 2));
    let v = null;
    await semRegras(async f => {
      v = (await getDoc(doc(f, V + '/votos/anon1'))).data();
    });
    assert.equal(v.v.mvp, 'j2');
    assert.equal(v.nt, 1);
  });
  test('KAN-224: a 51ª troca do aparelho é recusada; sem troca, o voto ainda muda', async () => {
    await semRegras(f => setDoc(doc(f, V + '/votos/anon1'), { pid: 'j1', v: { mvp: 'j2' }, t: 1, nt: 50 }));
    await assertFails(votar(db.anon(), 'j3', 51));
    await assertSucceeds(
      setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v: { mvp: 'j3' }, t: Date.now(), nt: 50 })
    );
    await assertFails(
      setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v: { mvp: 'j2' }, t: Date.now(), nt: 7 })
    );
  });
  test('KAN-224: app antigo em cache (troca com id solto, voto sem contador) vale até o fim de 29/11/2026', async () => {
    const f = db.anon();
    const lote = writeBatch(f);
    lote.set(doc(f, V + '/votos/anon1'), { pid: 'j1', v: { mvp: 'j2' }, t: Date.now() });
    lote.set(doc(f, V + '/trocas/idSolto'), { u: 'anon1', pid: 'j1', c: 'mvp', p: 'j2', em: serverTimestamp() });
    if (Date.now() < Date.UTC(2026, 10, 30)) await assertSucceeds(lote.commit());
    else await assertFails(lote.commit());
  });
});

describe('votação rápida no aparelho do administrador (KAN-254, pelada-v102)', () => {
  const V = G + '/votacoes/v1';
  const voto = (n, extra = {}) => ({ pid: 'j1', v: { best: 'j2' }, t: 1, o: 'r', n, em: serverTimestamp(), ...extra });
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async ctx => {
      const f = ctx.firestore();
      await setDoc(doc(f, V), { open: true, cats: [{ id: 'best' }] });
      await setDoc(doc(f, V + '/votos/anon1'), { pid: 'j1', v: { best: 'j3' }, t: 1 });
    });
  });
  test('administrador grava o voto de cada pessoa em r_{jogador}; votar de novo sobe o contador de 1 em 1', async () => {
    await assertSucceeds(setDoc(doc(db.adm(), V + '/votos/r_j1'), voto(1)));
    await assertSucceeds(setDoc(doc(db.dono(), V + '/votos/r_j1'), voto(2, { v: { best: 'j4' } })));
    await assertFails(setDoc(doc(db.adm(), V + '/votos/r_j1'), voto(2)));
    await assertFails(setDoc(doc(db.adm(), V + '/votos/r_j1'), voto(5)));
  });
  test('no mesmo lote, o voto da pessoa pelo link sai', async () => {
    const f = db.adm(),
      b = writeBatch(f);
    b.set(doc(f, V + '/votos/r_j1'), voto(1));
    b.delete(doc(f, V + '/votos/anon1'));
    await assertSucceeds(b.commit());
  });
  test('voto fora do formato é recusado: outro nome, sem a hora do servidor, sem escolha, campo a mais, sem a origem', async () => {
    await assertFails(setDoc(doc(db.adm(), V + '/votos/r_j1'), voto(1, { pid: 'j2' })));
    await assertFails(setDoc(doc(db.adm(), V + '/votos/r_j1'), voto(1, { em: 5 })));
    await assertFails(setDoc(doc(db.adm(), V + '/votos/r_j1'), voto(1, { v: {} })));
    await assertFails(setDoc(doc(db.adm(), V + '/votos/r_j1'), voto(1, { x: 1 })));
    await assertFails(setDoc(doc(db.adm(), V + '/votos/r_j1'), voto(1, { o: 'l' })));
    await assertFails(setDoc(doc(db.adm(), V + '/votos/r_j1'), voto(1, { v: { best: '<b>x' } })));
    await assertFails(setDoc(doc(db.adm(), V + '/votos/x_j1'), voto(1)));
  });
  test('jogador pelo link, administrador de outro grupo e votação encerrada: recusado', async () => {
    await assertFails(setDoc(doc(db.anon(), V + '/votos/r_j1'), voto(1)));
    await assertFails(setDoc(doc(db.outro(), V + '/votos/r_j1'), voto(1)));
    await env.withSecurityRulesDisabled(ctx => updateDoc(doc(ctx.firestore(), V), { open: false }));
    await assertFails(setDoc(doc(db.adm(), V + '/votos/r_j1'), voto(1)));
  });
  test('o link continua como antes: o aparelho grava só o próprio voto', async () => {
    await assertSucceeds(setDoc(doc(db.anon(), V + '/votos/anon1'), { pid: 'j1', v: { best: 'j2' }, t: 2 }));
    await assertFails(setDoc(doc(db.anon(), V + '/votos/anon2'), { pid: 'j1', v: { best: 'j2' }, t: 2 }));
  });
});

describe('convite sem o código no cadastro e grupo que não se apaga (KAN-258, KAN-259, pelada-v104)', () => {
  const NADA = { caixa: false, notas: false, elenco: false, config: false };
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const novo = () => env.authenticatedContext('novo', senha).firestore();
  beforeEach(() => semRegras(f => setDoc(doc(f, G + '/privado/convite'), { token: 'tok123' })));
  const entrar = (f, extraMembro = {}, conv = { token: 'tok123', at: 1 }) => {
    const b = writeBatch(f);
    if (conv) b.set(doc(f, G + '/convites/novo'), conv);
    b.set(doc(f, G + '/membros/novo'), { uid: 'novo', role: 'admin', perm: NADA, ...extraMembro });
    b.update(doc(f, G), { adms: arrayUnion('novo') });
    return b.commit();
  };
  test('entrar pelo convite grava o código em convites/{uid}, e o cadastro fica sem ele', async () => {
    const f = novo();
    await assertSucceeds(entrar(f));
    let m = null;
    await semRegras(async g => {
      m = (await getDoc(doc(g, G + '/membros/novo'))).data();
    });
    assert.equal(m.role, 'admin');
    assert.equal(m.token, undefined);
  });
  test('cadastro novo com o código, sem a prova, com código errado ou com campo a mais na prova: recusado', async () => {
    await assertFails(entrar(novo(), { token: 'tok123' }));
    await assertFails(entrar(novo(), {}, null));
    await assertFails(entrar(novo(), {}, { token: 'errado', at: 1 }));
    await assertFails(entrar(novo(), {}, { token: 'tok123', at: 1, x: 1 }));
  });
  test('ninguém lê nem apaga a prova do convite; outra pessoa não grava a prova de alguém', async () => {
    await assertSucceeds(entrar(novo()));
    await assertFails(getDoc(doc(db.dono(), G + '/convites/novo')));
    await assertFails(getDoc(doc(db.adm(), G + '/convites/novo')));
    await assertFails(deleteDoc(doc(db.dono(), G + '/convites/novo')));
    await assertFails(setDoc(doc(db.adm(), G + '/convites/novo'), { token: 'tok123', at: 2 }));
  });
  test('o código antigo sai dos cadastros: o organizador tira de todos, o convidado só do próprio', async () => {
    await semRegras(async f => {
      await setDoc(doc(f, G + '/membros/adm'), { uid: 'adm', role: 'admin', email: 'adm@x.com', token: 'tok123' });
      await setDoc(doc(f, G + '/membros/adm2'), { uid: 'adm2', role: 'admin', email: 'a2@x.com', token: 'tok123' });
    });
    await assertFails(updateDoc(doc(db.adm(), G + '/membros/adm2'), { token: deleteField() }));
    await assertSucceeds(updateDoc(doc(db.adm(), G + '/membros/adm'), { token: deleteField() }));
    await assertSucceeds(updateDoc(doc(db.dono(), G + '/membros/adm2'), { token: deleteField() }));
    await assertFails(updateDoc(doc(db.dono(), G + '/membros/adm'), { token: 'outro' }));
  });
  test('KAN-259: ninguém apaga o documento do grupo; recriar um grupo que existe continua recusado', async () => {
    await assertFails(deleteDoc(doc(db.dono(), G)));
    await assertFails(setDoc(doc(db.outro(), G), { name: 'Meu', owner: 'outro', ativo: true, createdAt: 1 }));
    await assertSucceeds(updateDoc(doc(db.dono(), G), { ativo: false }));
  });
});

describe('falhas no uso (KAN-239, pelada-v105)', () => {
  const falha = (extra = {}) => ({
    v: 'pelada-v105',
    t: 'appcheck',
    m: 'appCheck/fetch-status-error',
    r: 'r',
    g: 'g1',
    nav: 'Safari 17',
    so: 'iOS 17',
    disp: 'celular',
    inst: false,
    lang: 'pt-BR',
    n: 1,
    em: serverTimestamp(),
    d: '2026-11-11',
    ...extra,
  });
  /* KAN-280: identificador {conta}_{dia}_{n} (dia em UTC desde 1970, n de 1 a 20). */
  const DIA = Math.floor(Date.now() / 864e5);
  const id = (conta, n, dia = DIA) => 'falhas/' + conta + '_' + dia + '_' + n;
  test('qualquer aparelho com login (inclusive o anônimo do link) grava uma falha no formato certo', async () => {
    await assertSucceeds(setDoc(doc(db.anon(), id('anon1', 1)), falha()));
    await assertSucceeds(setDoc(doc(db.adm(), id('adm', 1)), falha({ t: 'erro', m: 'x is null', p: 'at a (x.js:1)' })));
    await assertFails(setDoc(doc(db.semLogin(), id('anon1', 2)), falha()));
  });
  test('CT-KAN-263-08: os tipos novos "demora" e "parte" (v131) são aceitos', async () => {
    await assertSucceeds(setDoc(doc(db.anon(), id('anon1', 5)), falha({ t: 'demora', m: '12000ms' })));
    await assertSucceeds(
      setDoc(doc(db.anon(), id('anon1', 6)), falha({ t: 'parte', m: 'aba caixa: Failed to fetch' }))
    );
  });
  test('fora do formato é recusado: tipo, campo a mais, texto grande, hora do aparelho, contagem, id', async () => {
    await assertFails(setDoc(doc(db.anon(), id('anon1', 3)), falha({ t: 'outro' })));
    await assertFails(setDoc(doc(db.anon(), id('anon1', 3)), falha({ email: 'a@b.com' })));
    await assertFails(setDoc(doc(db.anon(), id('anon1', 3)), falha({ m: 'x'.repeat(301) })));
    await assertFails(setDoc(doc(db.anon(), id('anon1', 3)), falha({ p: 'x'.repeat(1501) })));
    await assertFails(setDoc(doc(db.anon(), id('anon1', 3)), falha({ em: 5 })));
    await assertFails(setDoc(doc(db.anon(), id('anon1', 3)), falha({ n: 0 })));
    await assertFails(setDoc(doc(db.anon(), id('anon1', 3)), falha({ disp: 'relógio' })));
    await assertFails(setDoc(doc(db.anon(), 'falhas/x'), falha()));
  });
  test('KAN-280: no máximo 20 por conta e por dia, só com a própria conta e o dia de hoje', async () => {
    await assertSucceeds(setDoc(doc(db.anon(), id('anon1', 20)), falha()));
    await assertFails(setDoc(doc(db.anon(), id('anon1', 21)), falha()), 'o 21º do dia');
    await assertFails(setDoc(doc(db.anon(), id('anon1', 0)), falha()));
    await assertFails(setDoc(doc(db.anon(), id('adm', 5)), falha()), 'com o identificador de outra conta');
    await assertFails(setDoc(doc(db.anon(), id('anon1', 5, DIA - 5)), falha()), 'de outro dia');
    await assertFails(setDoc(doc(db.anon(), id('anon1', 5, DIA + 5)), falha()), 'de outro dia');
    await assertFails(setDoc(doc(db.anon(), id('anon1', 20)), falha({ n: 2 })), 'o mesmo número não grava de novo');
    await assertFails(setDoc(doc(db.anon(), 'falhas/abcd1234'), falha()), 'identificador solto, como antes');
  });
  test('ninguém além do portal lê, muda ou apaga', async () => {
    await assertSucceeds(setDoc(doc(db.anon(), id('anon1', 4)), falha()));
    await assertFails(getDoc(doc(db.anon(), id('anon1', 4))));
    await assertFails(getDoc(doc(db.dono(), id('anon1', 4))));
    await assertFails(setDoc(doc(db.anon(), id('anon1', 4)), falha({ n: 2 })));
    await assertFails(deleteDoc(doc(db.dono(), id('anon1', 4))));
    await assertSucceeds(getDoc(doc(db.portal(), id('anon1', 4))));
    await assertSucceeds(getDocs(collection(db.portal(), 'falhas')));
    await assertSucceeds(deleteDoc(doc(db.portal(), id('anon1', 4))));
  });
});

describe('uso do app por dia (KAN-313, pelada-v132)', () => {
  const DIA = Math.floor(Date.now() / 864e5);
  const id = (conta, dia = DIA) => 'uso/' + dia + '_' + conta;
  const uso = (extra = {}) => ({
    dia: DIA,
    d: '2026-11-25',
    onde: arrayUnion('link'),
    grupos: arrayUnion('g1'),
    conta: false,
    n: increment(12),
    e: increment(3),
    v: 'pelada-v132',
    em: serverTimestamp(),
    ...extra,
  });
  test('CT-KAN-313-05: o aparelho do link grava o próprio registro do dia e depois soma os pedidos', async () => {
    await assertSucceeds(setDoc(doc(db.anon(), id('anon1')), uso(), { merge: true }));
    await assertSucceeds(
      setDoc(doc(db.anon(), id('anon1')), uso({ onde: arrayUnion('inicio'), n: increment(5) }), { merge: true })
    );
    await assertSucceeds(
      setDoc(doc(db.adm(), id('adm')), uso({ conta: true, onde: arrayUnion('gestao') }), { merge: true })
    );
  });
  test('CT-KAN-313-06: outro login, outro dia, "conta" falsa, pedidos que descem, campo a mais e hora do aparelho são recusados', async () => {
    await assertFails(setDoc(doc(db.anon(), id('adm')), uso(), { merge: true }), 'registro de outro login');
    await assertFails(setDoc(doc(db.semLogin(), id('anon1')), uso(), { merge: true }), 'sem login');
    await assertFails(
      setDoc(doc(db.anon(), id('anon1', DIA - 5)), uso({ dia: DIA - 5 }), { merge: true }),
      'outro dia'
    );
    await assertFails(
      setDoc(doc(db.anon(), id('anon1')), uso({ dia: DIA - 1 }), { merge: true }),
      'dia diferente do identificador'
    );
    await assertFails(
      setDoc(doc(db.anon(), id('anon1')), uso({ conta: true }), { merge: true }),
      'o link dizendo que tem conta'
    );
    await assertFails(
      setDoc(doc(db.adm(), id('adm')), uso({ conta: false }), { merge: true }),
      'a conta dizendo que não tem'
    );
    await assertFails(
      setDoc(doc(db.anon(), id('anon1')), uso({ n: increment(-1) }), { merge: true }),
      'pedidos descendo'
    );
    await assertFails(setDoc(doc(db.anon(), id('anon1')), uso({ email: 'a@b.com' }), { merge: true }), 'campo a mais');
    await assertFails(setDoc(doc(db.anon(), id('anon1')), uso({ em: 5 }), { merge: true }), 'hora do aparelho');
    await assertFails(
      setDoc(doc(db.anon(), id('anon1')), uso({ onde: ['xss'] }), { merge: true }),
      'onde fora da lista'
    );
    await assertFails(setDoc(doc(db.anon(), 'uso/x'), uso(), { merge: true }), 'identificador solto');
  });
  test('CT-KAN-323-01 a 04: grupos do registro de uso só com até 20 identificadores curtos', async () => {
    await assertFails(
      setDoc(doc(db.anon(), id('anon1')), uso({ grupos: ['g'.repeat(65)] }), { merge: true }),
      'identificador com 65 letras'
    );
    await assertFails(
      setDoc(doc(db.anon(), id('anon1')), uso({ grupos: [{ a: 1 }] }), { merge: true }),
      'item que não é texto'
    );
    await assertFails(
      setDoc(doc(db.anon(), id('anon1')), uso({ grupos: ['g<b>'] }), { merge: true }),
      'caractere fora do identificador'
    );
    const muitos = Array.from({ length: 21 }, (_, i) => 'g' + i);
    await assertFails(setDoc(doc(db.anon(), id('anon1')), uso({ grupos: muitos }), { merge: true }), '21 grupos');
    await assertSucceeds(
      setDoc(doc(db.anon(), id('anon1')), uso({ grupos: muitos.slice(0, 20) }), { merge: true }),
      '20 grupos de identificador normal'
    );
    await assertSucceeds(
      setDoc(doc(db.anon(), id('anon1')), uso({ grupos: ['a'.repeat(64)] }), { merge: true }),
      'identificador de 64 letras'
    );
  });
  test('CT-KAN-313-07: só o portal lê e apaga', async () => {
    await assertSucceeds(setDoc(doc(db.anon(), id('anon1')), uso(), { merge: true }));
    await assertFails(getDoc(doc(db.anon(), id('anon1'))));
    await assertFails(getDoc(doc(db.dono(), id('anon1'))));
    await assertFails(deleteDoc(doc(db.anon(), id('anon1'))));
    await assertSucceeds(getDoc(doc(db.portal(), id('anon1'))));
    await assertSucceeds(getDocs(collection(db.portal(), 'uso')));
    await assertSucceeds(deleteDoc(doc(db.portal(), id('anon1'))));
  });
});

describe('vagas para diaristas e avulsos (KAN-63)', () => {
  const R = G + '/rodadas/r1',
    CV = R + '/limites/vagas',
    CA = R + '/limites/avulsos';
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const pres = (s, extra = {}) => Object.assign({ s, t: Date.now(), by: 'anon1', dev: 'anon1' }, extra);
  // Presença pelo link com (ou sem) o contador de vagas na mesma gravação
  const marcar = (f, pid, s, delta, extra = {}) => {
    const b = writeBatch(f);
    b.set(doc(f, R + '/presencas/' + pid), pres(s, extra));
    if (delta) b.set(doc(f, CV), { n: increment(delta), ult: pid }, { merge: true });
    if (extra.avulso) b.set(doc(f, CA), { n: increment(1), ult: pid }, { merge: true });
    return b.commit();
  };
  const preparar = (vagas, ctrl = true) =>
    semRegras(async f => {
      await setDoc(doc(f, G), { name: 'G1', owner: 'dono', ativo: true, createdAt: 1, cfg: { vagasCtrl: ctrl } });
      await setDoc(doc(f, G + '/jogadores/d1'), { name: 'Diarista', vaga: true });
      await setDoc(doc(f, G + '/jogadores/d2'), { name: 'Diarista 2', vaga: true });
      await setDoc(doc(f, G + '/jogadores/m1'), { name: 'Mensalista' });
      await setDoc(doc(f, R), Object.assign({ date: '2026-10-05', locked: false }, vagas ? { vagas } : {}));
    });

  test('vagas fechadas: diarista não entra pelo link, nem somando no contador', async () => {
    await preparar(null);
    await assertFails(marcar(db.anon(), 'd1', 'in', 0));
    await assertFails(marcar(db.anon(), 'd1', 'in', 1));
  });
  test('vagas fechadas: mensalista (sem a marca) confirma normalmente', async () => {
    await preparar(null);
    await assertSucceeds(marcar(db.anon(), 'j1', 'in', 0));
  });
  test('vagas abertas: diarista entra somando 1; sem somar é recusado', async () => {
    await preparar({ aberta: true, max: 2 });
    await assertFails(marcar(db.anon(), 'd1', 'in', 0));
    await assertSucceeds(marcar(db.anon(), 'd1', 'in', 1));
  });
  test('vagas acabaram (2 de 2): o próximo é recusado', async () => {
    await preparar({ aberta: true, max: 2 });
    await semRegras(f => setDoc(doc(f, CV), { n: 2, ult: 'x' }));
    await assertFails(marcar(db.anon(), 'd2', 'in', 1));
  });
  test('sem limite (max 0): entra mesmo com o contador alto', async () => {
    await preparar({ aberta: true, max: 0 });
    await semRegras(f => setDoc(doc(f, CV), { n: 40, ult: 'x' }));
    await assertSucceeds(marcar(db.anon(), 'd2', 'in', 1));
  });
  test('quem estava dentro sai e devolve a vaga (-1); sair sem devolver também pode', async () => {
    await preparar({ aberta: true, max: 1 });
    await assertSucceeds(marcar(db.anon(), 'd1', 'in', 1));
    await assertSucceeds(marcar(db.anon(), 'd1', 'out', -1));
    await assertSucceeds(marcar(db.anon(), 'd1', 'in', 1));
    await assertSucceeds(marcar(db.anon(), 'd1', 'out', 0));
  });
  test('avulso novo com vagas abertas soma nos dois contadores; só no de avulsos é recusado', async () => {
    await preparar({ aberta: true, max: 3 });
    await assertFails(marcar(db.anon(), 'av1', 'in', 0, { nome: 'Avulso', avulso: true }));
    await assertSucceeds(marcar(db.anon(), 'av1', 'in', 1, { nome: 'Avulso', avulso: true }));
  });
  test('controle desligado: diarista entra como antes, sem contador', async () => {
    await preparar(null, false);
    await assertSucceeds(marcar(db.anon(), 'd1', 'in', 0));
  });
  test('contador não sobe com quem não precisa de vaga, nem com valor inventado', async () => {
    await preparar({ aberta: true, max: 2 });
    await assertFails(marcar(db.anon(), 'j1', 'in', 1));
    await assertFails(setDoc(doc(db.anon(), CV), { n: 0, ult: 'd1' }));
  });
  test('KAN-197: mensalista saindo não devolve vaga; diarista que estava dentro devolve', async () => {
    await preparar({ aberta: true, max: 2 });
    await assertSucceeds(marcar(db.anon(), 'd1', 'in', 1));
    await assertSucceeds(marcar(db.anon(), 'd2', 'in', 1));
    await assertSucceeds(marcar(db.anon(), 'm1', 'in', 0));
    // Mensalista sai junto com a descida do contador: a gravação inteira é recusada
    await assertFails(marcar(db.anon(), 'm1', 'out', -1));
    await assertSucceeds(marcar(db.anon(), 'm1', 'out', 0));
    // Vagas cheias (2 de 2): o avulso novo continua recusado
    await assertFails(marcar(db.anon(), 'av9', 'in', 1, { nome: 'Avulso 9', avulso: true }));
    // Diarista que estava dentro sai e devolve (2 → 1)
    await assertSucceeds(marcar(db.anon(), 'd1', 'out', -1));
    await semRegras(async f => {
      const s = await getDoc(doc(f, CV));
      assert.equal(s.data().n, 1);
    });
  });
  test('KAN-197: com o controle desligado, ninguém mexe no contador pelo link', async () => {
    await preparar({ aberta: true, max: 2 }, false);
    await semRegras(f => setDoc(doc(f, CV), { n: 1, ult: 'x' }));
    await semRegras(f =>
      setDoc(doc(f, R + '/presencas/d1'), { s: 'in', t: Date.now() - 1000, by: 'anon1', dev: 'anon1' })
    );
    await assertFails(marcar(db.anon(), 'd1', 'out', -1));
  });
  test('KAN-198: marca de avulso só sim ou não', async () => {
    await preparar(null, false);
    await assertFails(marcar(db.anon(), 'av2', 'in', 0, { nome: 'Avulso 2', avulso: 'x'.repeat(5000) }));
    await assertSucceeds(marcar(db.anon(), 'av3', 'in', 0, { nome: 'Avulso 3', avulso: true }));
    await assertSucceeds(marcar(db.anon(), 'd1', 'in', 0));
  });
  test('administrador abre e zera as vagas; o jogador pelo link não', async () => {
    await preparar(null);
    await assertSucceeds(setDoc(doc(db.adm(), R), { vagas: { aberta: true, max: 3 } }, { merge: true }));
    await assertSucceeds(setDoc(doc(db.adm(), CV), { n: 0, ult: 'adm' }));
    await assertSucceeds(deleteDoc(doc(db.adm(), CV)));
    await assertFails(setDoc(doc(db.anon(), R), { vagas: { aberta: true, max: 99 } }, { merge: true }));
    await assertSucceeds(marcar(db.adm(), 'd1', 'in', 0));
  });
});

describe('limites contra abuso (KAN-89)', () => {
  const R = G + '/rodadas/r1',
    C = R + '/limites/avulsos';
  const pres = { s: 'in', t: Date.now(), by: 'anon1', dev: 'anon1', nome: 'Avulso', avulso: true };
  const novoAvulso = (f, pid, extra = {}) => {
    const b = writeBatch(f);
    b.set(doc(f, R + '/presencas/' + pid), Object.assign({}, pres, extra));
    b.set(doc(f, C), { n: increment(1), ult: pid }, { merge: true });
    return b.commit();
  };
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));

  test('avulso novo pelo link entra somando 1 no contador da rodada', async () => {
    await assertSucceeds(novoAvulso(db.anon(), 'av1'));
    await assertSucceeds(novoAvulso(db.anon(), 'av2'));
    await semRegras(async f => {
      const d = (await getDoc(doc(f, C))).data();
      if (d.n !== 2) throw new Error('contador ' + d.n);
    });
  });
  test('avulso novo sem somar no contador é recusado', async () => {
    await assertFails(setDoc(doc(db.anon(), R + '/presencas/av1'), pres));
  });
  test('passou do limite (30): a gravação extra é recusada', async () => {
    await semRegras(f => setDoc(doc(f, C), { n: 30, ult: 'x' }));
    await assertFails(novoAvulso(db.anon(), 'av31'));
  });
  test('jogador cadastrado confirma, desmarca e confirma de novo sem contar (critério 2)', async () => {
    const f = db.anon(),
      p = doc(f, R + '/presencas/j1');
    await assertSucceeds(setDoc(p, { s: 'in', t: Date.now(), by: 'anon1', dev: 'anon1' }));
    await assertSucceeds(setDoc(p, { s: 'out', t: Date.now(), by: 'anon1', dev: 'anon1' }));
    await assertSucceeds(setDoc(p, { s: 'in', t: Date.now(), by: 'anon1', dev: 'anon1' }));
  });
  test('avulso muda a própria resposta sem contar de novo', async () => {
    await assertSucceeds(novoAvulso(db.anon(), 'av1'));
    await assertSucceeds(
      setDoc(doc(db.anon(), R + '/presencas/av1'), Object.assign({}, pres, { s: 'out', t: Date.now() }))
    );
  });
  test('contador não volta para trás nem pula, e não conta quem já estava na lista', async () => {
    await assertSucceeds(novoAvulso(db.anon(), 'av1'));
    await assertFails(setDoc(doc(db.anon(), C), { n: 0, ult: 'av1' }));
    await assertFails(setDoc(doc(db.anon(), C), { n: 5, ult: 'av9' }));
    await assertFails(novoAvulso(db.anon(), 'av1'));
  });
  test('limite mudado em sistema/limites vale na hora (critério 5)', async () => {
    await semRegras(f => setDoc(doc(f, 'sistema/limites'), { avulsosPorRodada: 1, gruposPorConta: 1 }));
    await assertSucceeds(novoAvulso(db.anon(), 'av1'));
    await assertFails(novoAvulso(db.anon(), 'av2'));
  });
  test('ninguém grava a configuração dos limites pelo app; todos leem', async () => {
    await assertFails(setDoc(doc(db.adm(), 'sistema/limites'), { avulsosPorRodada: 999 }));
    await assertSucceeds(getDoc(doc(db.anon(), 'sistema/limites')));
  });
  test('administrador põe avulso direto, sem contador', async () => {
    await assertSucceeds(
      setDoc(doc(db.adm(), R + '/presencas/av9'), { s: 'in', t: 1, by: 'adm', nome: 'Avulso', avulso: true })
    );
  });
  test('nome com mais de 40 letras é recusado (critério 4)', async () => {
    const longo = 'x'.repeat(41);
    await assertFails(novoAvulso(db.anon(), 'av1', { nome: longo }));
    await assertFails(setDoc(doc(db.adm(), G + '/jogadores/j2'), { name: longo }));
    await assertFails(setDoc(doc(db.adm(), G + '/avulsos/a2'), { nome: longo }));
    await assertSucceeds(setDoc(doc(db.adm(), G + '/jogadores/j2'), { name: 'x'.repeat(40) }));
  });
  test('CT-KAN-293-05: o jogador guarda só o nome do arquivo da foto', async () => {
    await assertSucceeds(setDoc(doc(db.adm(), G + '/jogadores/j3'), { name: 'Ana', foto: 'foto-1732370000000.webp' }));
    await assertSucceeds(setDoc(doc(db.adm(), G + '/jogadores/j3'), { name: 'Ana', foto: 'foto-1732370000001.png' }));
    for (const ruim of ['https://x.com/a.png', 'foto-1.webp', 'logo-1732370000000.webp', 'foto-1732370000000.gif'])
      await assertFails(setDoc(doc(db.adm(), G + '/jogadores/j3'), { name: 'Ana', foto: ruim }), ruim);
    await assertFails(setDoc(doc(db.adm(), G + '/jogadores/j3'), { name: 'Ana', foto: 7 }));
  });

  const criarGrupo = (f, uid, gid, extra = {}) => {
    const b = writeBatch(f);
    b.set(doc(f, 'grupos/' + gid), Object.assign({ name: 'Novo', owner: uid, ativo: true, createdAt: 1 }, extra));
    b.set(doc(f, 'contas/' + uid), { ng: increment(1), ult: gid, ativos: arrayUnion(gid) }, { merge: true });
    return b.commit();
  };
  test('conta cria grupo somando 1 no contador', async () => {
    await assertSucceeds(criarGrupo(db.adm(), 'adm', 'gn1'));
    await assertSucceeds(criarGrupo(db.adm(), 'adm', 'gn2'));
  });
  test('grupo sem somar no contador é recusado', async () => {
    await assertFails(setDoc(doc(db.adm(), 'grupos/gn1'), { name: 'Novo', owner: 'adm', ativo: true, createdAt: 1 }));
  });
  test('passou do limite de grupos (20): nenhum grupo extra é criado (critério 3)', async () => {
    await semRegras(f => setDoc(doc(f, 'contas/adm'), { ng: 20, ult: 'x' }));
    await assertFails(criarGrupo(db.adm(), 'adm', 'gn21'));
  });
  test('contador de grupos não é zerado nem mexido por outra conta', async () => {
    await assertSucceeds(criarGrupo(db.adm(), 'adm', 'gn1'));
    await assertFails(setDoc(doc(db.adm(), 'contas/adm'), { ng: 0, ult: 'gn1' }));
    await assertFails(deleteDoc(doc(db.adm(), 'contas/adm')));
    await assertFails(getDoc(doc(db.outro(), 'contas/adm')));
  });
  test('nome de grupo novo com mais de 40 letras é recusado', async () => {
    await assertFails(criarGrupo(db.adm(), 'adm', 'gn1', { name: 'x'.repeat(41) }));
  });
});

describe('segurança do link (KAN-77, KAN-78, KAN-79)', () => {
  const P = G + '/rodadas/r1/presencas/';
  const base = () => ({ s: 'in', t: Date.now(), by: 'anon1', dev: 'anon1' });
  test('KAN-78: hora da confirmação no futuro ou de mais de 6 horas atrás é recusada', async () => {
    await assertFails(setDoc(doc(db.anon(), P + 'j1'), Object.assign(base(), { t: Date.now() + 10 * 60000 })));
    await assertFails(setDoc(doc(db.anon(), P + 'j1'), Object.assign(base(), { t: Date.now() - 7 * 3600000 })));
    await assertFails(setDoc(doc(db.anon(), P + 'j1'), Object.assign(base(), { t: 'agora' })));
    await assertSucceeds(setDoc(doc(db.anon(), P + 'j1'), base()));
  });
  test('KAN-78: sem mudar a resposta, a hora não muda (não dá para furar a fila)', async () => {
    const p = doc(db.anon(), P + 'j1'),
      b = base();
    await assertSucceeds(setDoc(p, b));
    await assertFails(setDoc(p, Object.assign({}, b, { t: b.t - 60000 })));
    await assertSucceeds(setDoc(p, b));
  });
  test('KAN-78: ao mudar a resposta, a hora não volta para trás', async () => {
    const p = doc(db.anon(), P + 'j1'),
      b = base();
    await assertSucceeds(setDoc(p, b));
    await assertFails(setDoc(p, Object.assign({}, b, { s: 'out', t: b.t - 1000 })));
    await assertSucceeds(setDoc(p, Object.assign({}, b, { s: 'out', t: Date.now() })));
  });
  test('KAN-78: pelo link não dá para trocar o nome, a marca de avulso nem a posição', async () => {
    const f = db.anon(),
      p = doc(f, P + 'av1'),
      b = Object.assign(base(), { nome: 'Fulano', avulso: true, pos: 'ATA' });
    const lote = writeBatch(f);
    lote.set(p, b);
    lote.set(doc(f, G + '/rodadas/r1/limites/avulsos'), { n: increment(1), ult: 'av1' }, { merge: true });
    await assertSucceeds(lote.commit());
    await assertFails(setDoc(p, Object.assign({}, b, { nome: 'Outro nome' })));
    await assertFails(setDoc(p, Object.assign({}, b, { pos: 'GOL' })));
    await assertFails(setDoc(p, Object.assign({}, b, { avulso: false })));
    await assertSucceeds(setDoc(p, Object.assign({}, b, { s: 'out', t: Date.now() })));
  });
  test('KAN-78: administrador continua podendo corrigir nome e hora', async () => {
    await assertSucceeds(setDoc(doc(db.adm(), P + 'av2'), { s: 'in', t: 1, by: 'adm', nome: 'Certo', avulso: true }));
    await assertSucceeds(
      setDoc(doc(db.adm(), P + 'av2'), { s: 'in', t: 2, by: 'adm', nome: 'Corrigido', avulso: true })
    );
  });
  test('KAN-77: jogo fixo sem documento só aceita datas próximas', async () => {
    const d = new Date(),
      ymd = x => x.toISOString().slice(0, 10);
    const hoje = 'f-' + ymd(d) + '-2000',
      longe = 'f-2099-01-01-2000',
      passado = 'f-2020-01-01-2000';
    await assertSucceeds(setDoc(doc(db.anon(), G + '/rodadas/' + hoje + '/presencas/j1'), base()));
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/' + longe + '/presencas/j1'), base()));
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/' + passado + '/presencas/j1'), base()));
  });
  /* KAN-199 (pelada-v130): rodada fixa sem documento só no dia e horário dos jogos fixos do grupo. */
  const proximo = (iso, d0 = new Date()) => {
    const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate() + 1));
    while ((d.getUTCDay() || 7) !== iso) d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  };
  const grupoFixo = o => env.withSecurityRulesDisabled(ctx => updateDoc(doc(ctx.firestore(), G), o));
  test('CT-KAN-199-01: grupo frequente com jogo às quartas 20h aceita a próxima quarta 20h', async () => {
    await grupoFixo({ freq: 'fixo', cfg: { fixos: [{ dow: 3, ini: '20:00' }], fixosChave: ['3-2000'] } });
    const qua = proximo(3);
    await assertSucceeds(setDoc(doc(db.anon(), G + '/rodadas/f-' + qua + '-2000/presencas/j1'), base()));
  });
  test('CT-KAN-199-02: horário ou dia que não é do grupo é recusado', async () => {
    await grupoFixo({ freq: 'fixo', cfg: { fixos: [{ dow: 3, ini: '20:00' }], fixosChave: ['3-2000'] } });
    const qua = proximo(3),
      qui = proximo(4);
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/f-' + qua + '-2001/presencas/j1'), base()));
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/f-' + qui + '-2000/presencas/j1'), base()));
  });
  test('CT-KAN-199-03: grupo esporádico não aceita rodada fixa inventada; domingo é o dia 7', async () => {
    await grupoFixo({ freq: 'esporadico', cfg: { fixosChave: [] } });
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/f-' + proximo(3) + '-2000/presencas/j1'), base()));
    await grupoFixo({ freq: 'fixo', cfg: { fixos: [{ dow: 0, ini: '09:30' }], fixosChave: ['7-0930'] } });
    await assertSucceeds(setDoc(doc(db.anon(), G + '/rodadas/f-' + proximo(7) + '-0930/presencas/j1'), base()));
  });
  /* KAN-327 (pelada-v133): os casos do KAN-199 só conferiam os próximos dias; o próprio dia do jogo também precisa
     aceitar (as recusas de 30/11 e 07/12 foram em dia de jogo, antes de alguém abrir a rodada na gestão). */
  test('CT-KAN-327-04: o jogo fixo de hoje, ainda sem documento, aceita a presença e a troca de resposta', async () => {
    const d = new Date(),
      hoje = d.toISOString().slice(0, 10),
      dia = d.getUTCDay() || 7;
    await grupoFixo({ freq: 'fixo', cfg: { fixos: [{ dow: dia % 7, ini: '20:00' }], fixosChave: [dia + '-2000'] } });
    const p = G + '/rodadas/f-' + hoje + '-2000/presencas/j1';
    await assertSucceeds(setDoc(doc(db.anon(), p), base()));
    await assertSucceeds(setDoc(doc(db.anon(), p), Object.assign(base(), { s: 'out', t: Date.now() })));
  });
  test('CT-KAN-199-04: a rodada já criada pelo administrador continua aceitando, mesmo fora da lista', async () => {
    await grupoFixo({ freq: 'esporadico', cfg: { fixosChave: [] } });
    await assertSucceeds(setDoc(doc(db.anon(), G + '/rodadas/r1/presencas/j1'), base()));
  });
  test('KAN-79: mensalidade e diária novas no documento público do grupo são recusadas', async () => {
    await assertFails(updateDoc(doc(db.adm(), G), { cfg: { mensal: 90 } }));
    await assertFails(updateDoc(doc(db.adm(), G), { cfg: { diaria: 25 } }));
    await assertFails(
      setDoc(doc(db.adm(), 'grupos/gx'), { name: 'X', owner: 'adm', ativo: true, createdAt: 1, cfg: { mensal: 80 } })
    );
  });
  test('KAN-79: com valores de caixa ainda no documento público, só dá para gravar tirando-os', async () => {
    await assertFails(updateDoc(doc(db.adm(), 'grupos/g3'), { name: 'G3 novo' }));
  });
  test('KAN-79: grupo antigo não pode trocar a mensalidade no documento público', async () => {
    await assertFails(updateDoc(doc(db.adm(), 'grupos/g3'), { 'cfg.mensal': 100 }));
  });
  test('KAN-79: grupo antigo pode apagar os valores (migração)', async () => {
    await assertSucceeds(updateDoc(doc(db.adm(), 'grupos/g3'), { cfg: {} }));
  });
});

describe('planos e portal (KAN-115, KAN-116)', () => {
  test('a própria conta grava o último acesso, o e-mail dela e a data de registro', async () => {
    await assertSucceeds(
      setDoc(
        doc(db.admEmail(), 'contas/adm'),
        { acesso: Date.now(), email: 'adm@x.com', criada: Date.now() },
        { merge: true }
      )
    );
  });
  test('último acesso de mais de 10 minutos atrás, de outra conta ou com e-mail de outra pessoa é recusado', async () => {
    await assertFails(setDoc(doc(db.admEmail(), 'contas/adm'), { acesso: Date.now() - 3600000 }, { merge: true }));
    await assertFails(setDoc(doc(db.admEmail(), 'contas/outro'), { acesso: Date.now() }, { merge: true }));
    await assertFails(
      setDoc(doc(db.admEmail(), 'contas/adm'), { acesso: Date.now(), email: 'outro@x.com' }, { merge: true })
    );
  });
  test('a conta não grava o próprio plano (KAN-115, critério 4)', async () => {
    await assertFails(setDoc(doc(db.admEmail(), 'contas/adm'), { plano: 'B' }, { merge: true }));
    await assertFails(setDoc(doc(db.admEmail(), 'contas/adm'), { acesso: Date.now(), plano: 'B' }, { merge: true }));
  });
  test('com o último acesso gravado, o contador de grupos continua funcionando', async () => {
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(), 'contas/adm'), { acesso: Date.now(), email: 'adm@x.com', criada: 1 });
    });
    const f = db.adm(),
      b = writeBatch(f);
    b.set(doc(f, 'grupos/gnovo'), { name: 'Novo', owner: 'adm', ativo: true, createdAt: 1 });
    b.set(doc(f, 'contas/adm'), { ng: increment(1), ult: 'gnovo', ativos: arrayUnion('gnovo') }, { merge: true });
    await assertSucceeds(b.commit());
  });
  test('o administrador do portal lista as contas e lê o e-mail dos organizadores', async () => {
    await assertSucceeds(getDocs(collection(db.portal(), 'contas')));
    await assertSucceeds(getDoc(doc(db.portal(), G + '/membros/dono')));
  });
  test('o administrador do portal dá um plano com validade, mas não mexe no último acesso nem no contador', async () => {
    await assertSucceeds(
      setDoc(doc(db.portal(), 'contas/adm'), { plano: 'A', planoAte: Date.now() + 864e5 }, { merge: true })
    );
    await assertFails(setDoc(doc(db.portal(), 'contas/adm'), { acesso: 1 }, { merge: true }));
    await assertFails(setDoc(doc(db.portal(), 'contas/adm'), { ng: 0 }, { merge: true }));
  });
  test('KAN-117: o portal grava o motivo do plano (só os 4 motivos conhecidos)', async () => {
    for (const motivo of ['pago', 'cortesia', 'parceria', 'teste'])
      await assertSucceeds(
        setDoc(doc(db.portal(), 'contas/adm'), { plano: 'A', planoAte: Date.now() + 864e5, motivo }, { merge: true })
      );
    await assertSucceeds(
      setDoc(doc(db.portal(), 'contas/adm'), { plano: 'gratis', planoAte: null, motivo: null }, { merge: true })
    );
    await assertFails(setDoc(doc(db.portal(), 'contas/adm'), { plano: 'A', motivo: 'amigo' }, { merge: true }));
    await assertFails(setDoc(doc(db.admEmail(), 'contas/adm'), { motivo: 'cortesia' }, { merge: true }));
  });
  test('KAN-117: histórico das mudanças de plano: só o portal cria e lê; ninguém muda nem apaga', async () => {
    const h = {
      em: Date.now(),
      por: 'portal@x.com',
      de: { plano: 'gratis', ate: null, motivo: null },
      para: { plano: 'A', ate: 1, motivo: 'cortesia' },
      obs: 'amigo',
    };
    await assertSucceeds(setDoc(doc(db.portal(), 'contas/adm/historico/h1'), h));
    await assertSucceeds(getDocs(collection(db.portal(), 'contas/adm/historico')));
    await assertFails(updateDoc(doc(db.portal(), 'contas/adm/historico/h1'), { obs: 'outro' }));
    await assertFails(deleteDoc(doc(db.portal(), 'contas/adm/historico/h1')));
    await assertFails(getDocs(collection(db.admEmail(), 'contas/adm/historico')));
    await assertFails(setDoc(doc(db.admEmail(), 'contas/adm/historico/h2'), h));
    await assertFails(setDoc(doc(db.portal(), 'contas/adm/historico/h3'), { ...h, extra: 1 }));
    await assertFails(setDoc(doc(db.portalSemConfirmar(), 'contas/adm/historico/h4'), h));
  });
  test('KAN-133: qualquer pessoa lê um grupo pelo link, mas só o administrador do portal lista todos', async () => {
    await assertSucceeds(getDoc(doc(db.semLogin(), G)));
    await assertFails(getDocs(collection(db.semLogin(), 'grupos')));
    await assertFails(getDocs(collection(db.adm(), 'grupos')));
    await assertSucceeds(getDocs(collection(db.portal(), 'grupos')));
  });
  test('o identificador certo entrando por e-mail e senha não acessa o portal', async () => {
    await assertFails(getDocs(collection(db.portalSenha(), 'contas')));
  });
  test('outras contas, mesmo com o e-mail do Kleber, não veem a lista de clientes nem dão plano', async () => {
    await assertFails(getDocs(collection(db.adm(), 'contas')));
    await assertFails(getDocs(collection(db.portalSemConfirmar(), 'contas')));
    await assertFails(setDoc(doc(db.portalSemConfirmar(), 'contas/adm'), { plano: 'B' }, { merge: true }));
    await assertFails(getDoc(doc(db.anon(), G + '/membros/dono')));
  });
});

describe('bloqueio de conta e limites pelo portal (KAN-117, pelada-v101)', () => {
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  test('o portal bloqueia a conta e os grupos dela; o histórico guarda a ação', async () => {
    const f = db.portal(),
      b = writeBatch(f);
    b.set(doc(f, 'contas/dono'), { bloq: Date.now(), obs: 'abuso' }, { merge: true });
    b.update(doc(f, G), { bloq: true });
    b.set(doc(f, 'contas/dono/historico/h1'), {
      em: Date.now(),
      por: 'portal@x.com',
      de: { plano: 'gratis', ate: null, motivo: null },
      para: { plano: 'gratis', ate: null, motivo: null },
      obs: 'abuso',
      acao: 'bloquear',
    });
    await assertSucceeds(b.commit());
    await assertFails(
      setDoc(doc(f, 'contas/dono/historico/h2'), {
        em: 1,
        por: 'x',
        de: { plano: 'gratis' },
        para: { plano: 'gratis' },
        acao: 'apagar',
      })
    );
  });
  test('KAN-281: o portal marca o cadastro do convidado de conta bloqueada; ninguém mais mexe nele', async () => {
    await assertSucceeds(updateDoc(doc(db.portal(), G + '/membros/adm'), { bloq: true }));
    await assertSucceeds(updateDoc(doc(db.portal(), G + '/membros/adm'), { bloq: false }));
    await assertFails(updateDoc(doc(db.portal(), G + '/membros/adm'), { bloq: 'sim' }));
    await assertFails(updateDoc(doc(db.portal(), G + '/membros/adm'), { role: 'owner' }));
    await assertFails(updateDoc(doc(db.adm(), G + '/membros/adm'), { bloq: true }), 'o próprio convidado');
    await assertFails(updateDoc(doc(db.dono(), G + '/membros/adm'), { bloq: true }), 'o organizador');
  });
  test('ninguém além do portal mexe no bloqueio (nem o organizador)', async () => {
    await assertFails(updateDoc(doc(db.dono(), G), { bloq: true }));
    await assertFails(setDoc(doc(db.dono(), 'contas/dono'), { bloq: null }, { merge: true }));
    await assertFails(updateDoc(doc(db.portal(), G), { bloq: true, name: 'Outro' }));
  });
  test('grupo bloqueado: administradores não gravam e o link não aceita presença', async () => {
    await semRegras(f => setDoc(doc(f, G), { bloq: true }, { merge: true }));
    await assertFails(updateDoc(doc(db.dono(), G + '/rodadas/r1'), { place: 'Outro lugar' }));
    await assertFails(updateDoc(doc(db.adm(), G + '/rodadas/r1'), { place: 'Outro lugar' }));
    const pres = { s: 'in', t: Date.now(), by: 'anon1', dev: 'anon1' };
    await assertFails(setDoc(doc(db.anon(), G + '/rodadas/r1/presencas/j1'), pres));
    await semRegras(f => setDoc(doc(f, G), { bloq: false }, { merge: true }));
    await assertSucceeds(setDoc(doc(db.anon(), G + '/rodadas/r1/presencas/j1'), pres));
    await assertSucceeds(getDoc(doc(db.dono(), G + '/rodadas/r1')));
  });
  test('conta bloqueada não cria grupo nem grava como administrador em outro grupo', async () => {
    await semRegras(f => setDoc(doc(f, 'contas/adm'), { bloq: Date.now() }, { merge: true }));
    await assertFails(updateDoc(doc(db.adm(), G + '/rodadas/r1'), { place: 'Outro lugar' }));
    await assertFails(setDoc(doc(db.adm(), 'grupos/gx'), { name: 'X', owner: 'adm', ativo: true, createdAt: 1 }));
    await semRegras(f => setDoc(doc(f, 'contas/adm'), { bloq: null }, { merge: true }));
    await assertSucceeds(updateDoc(doc(db.adm(), G + '/rodadas/r1'), { place: 'Outro lugar' }));
  });
  test('o portal muda os limites contra abuso; ninguém mais', async () => {
    await assertSucceeds(setDoc(doc(db.portal(), 'sistema/limites'), { avulsosPorRodada: 40, gruposPorConta: 10 }));
    await assertFails(setDoc(doc(db.portal(), 'sistema/limites'), { avulsosPorRodada: 0, gruposPorConta: 10 }));
    await assertFails(setDoc(doc(db.portal(), 'sistema/limites'), { avulsosPorRodada: 40, outro: 1 }));
    await assertFails(setDoc(doc(db.portal(), 'sistema/planos'), { transicaoAte: 1 }));
    await assertFails(setDoc(doc(db.dono(), 'sistema/limites'), { avulsosPorRodada: 40, gruposPorConta: 10 }));
  });
});

describe('administradores (membros)', () => {
  test('o próprio administrador grava como entrou (via)', async () => {
    await assertSucceeds(updateDoc(doc(db.adm(), G + '/membros/adm'), { via: 'google' }));
  });
  test('não pode mudar o próprio papel nem a via de outro', async () => {
    await assertFails(updateDoc(doc(db.adm(), G + '/membros/adm'), { role: 'owner' }));
    await assertFails(updateDoc(doc(db.adm(), G + '/membros/dono'), { via: 'google' }));
    await assertFails(updateDoc(doc(db.adm(), G + '/membros/adm'), { via: 'qualquer' }));
  });
  test('jogador pelo link não vira administrador', async () => {
    await assertFails(setDoc(doc(db.anon(), G + '/membros/anon1'), { uid: 'anon1', role: 'admin' }));
  });
});

describe('permissões dos administradores convidados (KAN-201)', () => {
  const NADA = { caixa: false, notas: false, elenco: false, config: false };
  const conv = () => env.authenticatedContext('conv', senha).firestore();
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const preparar = (perm = NADA) =>
    semRegras(async f => {
      await setDoc(doc(f, G + '/membros/conv'), { uid: 'conv', role: 'admin', email: 'c@x.com', perm });
      await setDoc(doc(f, G + '/privado/caixa'), { pix: 'pix@x.com', tipos: {} });
      await setDoc(doc(f, G + '/privado/contatos'), { j1: { tel: '+5511999999999' } });
      await setDoc(doc(f, G + '/privado/ratings'), { nivel: { j1: 5 } });
      await setDoc(doc(f, G + '/privado/convite'), { token: 'tok123' });
      await setDoc(doc(f, G + '/jogadores/j1'), { name: 'Ana' });
      await setDoc(doc(f, G + '/caixa/l1'), { k: 'mensal', v: 80, d: '2026-10-01' });
      await setDoc(doc(f, G), {
        name: 'G1',
        owner: 'dono',
        ativo: true,
        createdAt: 1,
        cfg: { place: 'A', minutes: 10 },
      });
    });

  test('convite novo entra só com o dia a dia; pedir permissões ao entrar é recusado', async () => {
    await semRegras(f => setDoc(doc(f, G + '/privado/convite'), { token: 'tok123' }));
    const novo = env.authenticatedContext('novo', senha).firestore();
    await assertFails(
      setDoc(doc(novo, G + '/membros/novo'), {
        uid: 'novo',
        role: 'admin',
        token: 'tok123',
        perm: { ...NADA, caixa: true },
      })
    );
    await assertFails(setDoc(doc(novo, G + '/membros/novo'), { uid: 'novo', role: 'admin', token: 'tok123' }));
    // KAN-204: entrar junto com o nome na lista de convidados do grupo; KAN-258: com o código em convites/{uid}
    const b0 = writeBatch(novo);
    b0.set(doc(novo, G + '/convites/novo'), { token: 'tok123', at: 1 });
    b0.set(doc(novo, G + '/membros/novo'), { uid: 'novo', role: 'admin', perm: NADA });
    await assertFails(b0.commit());
    const b = writeBatch(novo);
    b.set(doc(novo, G + '/convites/novo'), { token: 'tok123', at: 1 });
    b.set(doc(novo, G + '/membros/novo'), { uid: 'novo', role: 'admin', perm: NADA });
    b.update(doc(novo, G), { adms: arrayUnion('novo') });
    await assertSucceeds(b.commit());
  });
  test('sem caixa: não lê nem grava o caixa privado nem os lançamentos', async () => {
    await preparar();
    await assertFails(getDoc(doc(conv(), G + '/privado/caixa')));
    await assertFails(setDoc(doc(conv(), G + '/privado/caixa'), { pix: 'meu@pix' }));
    await assertFails(getDoc(doc(conv(), G + '/caixa/l1')));
    await assertFails(setDoc(doc(conv(), G + '/caixa/l2'), { k: 'entrada', v: 10, d: '2026-10-02' }));
  });
  test('sem elenco: não lê contatos nem cadastra, edita ou apaga jogador', async () => {
    await preparar();
    await assertFails(getDoc(doc(conv(), G + '/privado/contatos')));
    await assertFails(setDoc(doc(conv(), G + '/jogadores/j2'), { name: 'Beto' }));
    await assertFails(updateDoc(doc(conv(), G + '/jogadores/j1'), { name: 'Ana Maria' }));
    await assertFails(deleteDoc(doc(conv(), G + '/jogadores/j1')));
  });
  test('sem notas: lê as notas (o sorteio usa), mas não muda', async () => {
    await preparar();
    await assertSucceeds(getDoc(doc(conv(), G + '/privado/ratings')));
    await assertFails(setDoc(doc(conv(), G + '/privado/ratings'), { nivel: { j1: 1 } }));
  });
  test('sem configurações: não edita o grupo nem o convite e não remove administrador; o dia a dia continua', async () => {
    await preparar();
    await assertFails(updateDoc(doc(conv(), G), { name: 'Outro nome' }));
    await assertFails(updateDoc(doc(conv(), G), { 'cfg.minutes': 20 }));
    await assertFails(getDoc(doc(conv(), G + '/privado/convite')));
    await assertFails(deleteDoc(doc(conv(), G + '/membros/adm')));
    await assertSucceeds(
      updateDoc(doc(conv(), G), { 'cfg.place': 'Quadra B', 'cfg.time': '21:00', 'cfg.novelty': 0.5 })
    );
    await assertSucceeds(updateDoc(doc(conv(), G + '/rodadas/r1'), { locked: true }));
  });
  test('com as permissões ligadas, pode cada coisa; remover administrador continua só com o organizador', async () => {
    await preparar({ caixa: true, notas: true, elenco: true, config: true });
    await assertSucceeds(getDoc(doc(conv(), G + '/privado/caixa')));
    await assertSucceeds(setDoc(doc(conv(), G + '/caixa/l2'), { k: 'entrada', v: 10, d: '2026-10-02' }));
    await assertSucceeds(getDoc(doc(conv(), G + '/privado/contatos')));
    await assertSucceeds(setDoc(doc(conv(), G + '/jogadores/j2'), { name: 'Beto' }));
    await assertSucceeds(setDoc(doc(conv(), G + '/privado/ratings'), { nivel: { j1: 7 } }));
    await assertSucceeds(updateDoc(doc(conv(), G), { name: 'Outro nome' }));
    await assertFails(deleteDoc(doc(conv(), G + '/membros/adm')));
    await assertFails(deleteDoc(doc(conv(), G + '/membros/dono')));
  });
  test('quem tem só caixa ajusta a marca de vaga do jogador, e nada mais nele', async () => {
    await preparar({ ...NADA, caixa: true });
    await assertSucceeds(updateDoc(doc(conv(), G + '/jogadores/j1'), { vaga: true }));
    await assertFails(updateDoc(doc(conv(), G + '/jogadores/j1'), { vaga: true, name: 'X' }));
  });
  test('só o organizador muda as permissões; o convidado não se dá permissão', async () => {
    await preparar();
    await assertFails(updateDoc(doc(conv(), G + '/membros/conv'), { perm: { ...NADA, caixa: true } }));
    await assertFails(updateDoc(doc(db.adm(), G + '/membros/conv'), { perm: { ...NADA, caixa: true } }));
    await assertFails(updateDoc(doc(db.dono(), G + '/membros/conv'), { perm: { ...NADA, caixa: 'sim' } }));
    await assertFails(updateDoc(doc(db.dono(), G + '/membros/conv'), { perm: { ...NADA, dono: true } }));
    await assertFails(updateDoc(doc(db.dono(), G + '/membros/conv'), { perm: NADA, role: 'owner' }));
    await assertSucceeds(updateDoc(doc(db.dono(), G + '/membros/conv'), { perm: { ...NADA, caixa: true } }));
    await assertSucceeds(getDoc(doc(conv(), G + '/privado/caixa')));
  });
  test('administrador de antes das permissões (sem perm) continua com tudo', async () => {
    await preparar();
    await assertSucceeds(getDoc(doc(db.adm(), G + '/privado/caixa')));
    await assertSucceeds(getDoc(doc(db.adm(), G + '/privado/contatos')));
    await assertSucceeds(setDoc(doc(db.adm(), G + '/privado/ratings'), { nivel: { j1: 3 } }));
    await assertSucceeds(updateDoc(doc(db.adm(), G), { name: 'Nome novo' }));
  });
});

describe('planos no app (KAN-119)', () => {
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const fimDaTransicao = () => semRegras(f => setDoc(doc(f, 'sistema/planos'), { transicaoAte: 1 }));
  const conta = (uid, o) => semRegras(f => setDoc(doc(f, 'contas/' + uid), o));
  const lanc = f => setDoc(doc(f, G + '/caixa/c9'), { k: 'entrada', v: 10, d: '2026-10-20' });
  const novoGrupo = (f, uid, gid) => {
    const b = writeBatch(f);
    b.set(doc(f, 'grupos/' + gid), { name: 'Novo', owner: uid, ativo: true, createdAt: 1 });
    b.set(doc(f, 'contas/' + uid), { ng: increment(1), ult: gid, ativos: arrayUnion(gid) }, { merge: true });
    return b.commit();
  };
  const inativar = (f, uid, gid) => {
    const b = writeBatch(f);
    b.update(doc(f, 'grupos/' + gid), { ativo: false, inativadoEm: 1 });
    b.set(doc(f, 'contas/' + uid), { ativos: arrayRemove(gid) }, { merge: true });
    return b.commit();
  };
  const reativar = (f, uid, gid) => {
    const b = writeBatch(f);
    b.update(doc(f, 'grupos/' + gid), { ativo: true });
    b.set(doc(f, 'contas/' + uid), { ativos: arrayUnion(gid) }, { merge: true });
    return b.commit();
  };

  test('Grátis: vê o caixa, mas não lança, não muda o Pix e não cria votação; encerrar a que existe continua', async () => {
    await fimDaTransicao();
    await semRegras(f => setDoc(doc(f, G + '/votacoes/v1'), { open: true }));
    await assertSucceeds(getDoc(doc(db.dono(), G + '/caixa/c1')));
    await assertFails(lanc(db.dono()));
    await assertFails(deleteDoc(doc(db.dono(), G + '/caixa/c1')));
    await assertFails(setDoc(doc(db.dono(), G + '/privado/caixa'), { pix: 'outra' }));
    await assertFails(setDoc(doc(db.dono(), G + '/votacoes/v2'), { open: true }));
    await assertSucceeds(updateDoc(doc(db.dono(), G + '/votacoes/v1'), { open: false }));
  });
  test('Grátis: o link público continua (presença do jogador) (critério 5)', async () => {
    await fimDaTransicao();
    await assertSucceeds(
      setDoc(doc(db.anon(), G + '/rodadas/r1/presencas/j1'), { s: 'in', t: Date.now(), by: 'anon1', dev: 'anon1' })
    );
  });
  test('durante a transição, quem já usa continua com caixa e votação (critério 6)', async () => {
    await semRegras(f => setDoc(doc(f, 'sistema/planos'), { transicaoAte: Date.now() + 864e5 }));
    await assertSucceeds(lanc(db.dono()));
    await assertSucceeds(setDoc(doc(db.dono(), G + '/votacoes/v2'), { open: true }));
  });
  test('com o Plano A, o organizador muda mensalidade e Pix (privado/caixa)', async () => {
    await assertSucceeds(setDoc(doc(db.dono(), G + '/privado/caixa'), { pix: 'nova', mensal: 90 }));
  });
  const naTransicao = () => Date.now() < Date.UTC(2026, 10, 29, 3);
  test('sem sistema/planos, vale a data padrão da transição: lançamento', async () => {
    await semRegras(f => deleteDoc(doc(f, 'sistema/planos')));
    const r = lanc(db.dono());
    await (naTransicao() ? assertSucceeds(r) : assertFails(r));
  });
  test('sem sistema/planos, vale a data padrão da transição: mensalidade e Pix', async () => {
    await semRegras(f => deleteDoc(doc(f, 'sistema/planos')));
    const r = setDoc(doc(db.dono(), G + '/privado/caixa'), { pix: 'nova', mensal: 90 });
    await (naTransicao() ? assertSucceeds(r) : assertFails(r));
  });
  test('teste grátis: a conta grava o início uma vez só, com a hora de agora, e ganha o Plano A', async () => {
    await fimDaTransicao();
    await assertFails(setDoc(doc(db.dono(), 'contas/dono'), { teste: Date.now() - 864e5 }, { merge: true }));
    await assertSucceeds(setDoc(doc(db.dono(), 'contas/dono'), { teste: Date.now() }, { merge: true }));
    await assertSucceeds(lanc(db.dono()));
    await assertFails(setDoc(doc(db.dono(), 'contas/dono'), { teste: Date.now() }, { merge: true }));
    await assertFails(setDoc(doc(db.adm(), 'contas/dono'), { teste: Date.now() }, { merge: true }));
  });
  test('teste vencido volta ao Grátis sem apagar nada (critério 3)', async () => {
    await fimDaTransicao();
    await conta('dono', { teste: Date.now() - 15 * 864e5 });
    await assertFails(lanc(db.dono()));
    await assertSucceeds(getDoc(doc(db.dono(), G + '/caixa/c1')));
  });
  test('plano pago do portal vale; vencido, não', async () => {
    await fimDaTransicao();
    await conta('dono', { plano: 'A', planoAte: Date.now() + 864e5 });
    await assertSucceeds(lanc(db.dono()));
    await conta('dono', { plano: 'A', planoAte: Date.now() - 1 });
    await assertFails(lanc(db.dono()));
  });
  test('Grátis cria 1 grupo; o segundo é recusado (critério 1); no teste, até 3', async () => {
    await fimDaTransicao();
    await assertSucceeds(novoGrupo(db.outro(), 'outro', 'gn1'));
    await assertFails(novoGrupo(db.outro(), 'outro', 'gn2'));
    await assertSucceeds(setDoc(doc(db.outro(), 'contas/outro'), { teste: Date.now() }, { merge: true }));
    await assertSucceeds(novoGrupo(db.outro(), 'outro', 'gn2'));
    await assertSucceeds(novoGrupo(db.outro(), 'outro', 'gn3'));
    await assertFails(novoGrupo(db.outro(), 'outro', 'gn4'));
  });
  test('grupo novo sem entrar na lista de ativos é recusado', async () => {
    const f = db.outro(),
      b = writeBatch(f);
    b.set(doc(f, 'grupos/gn1'), { name: 'Novo', owner: 'outro', ativo: true, createdAt: 1 });
    b.set(doc(f, 'contas/outro'), { ng: increment(1), ult: 'gn1' }, { merge: true });
    await assertFails(b.commit());
  });
  test('rebaixado: escolhe o grupo que fica; inativar sai da lista; reativar passa do limite e é recusado (critério 4)', async () => {
    await fimDaTransicao();
    await semRegras(async f => {
      for (const g of ['ga', 'gb'])
        await Promise.all([
          setDoc(doc(f, 'grupos/' + g), { name: g, owner: 'outro', ativo: true, createdAt: 1 }),
          setDoc(doc(f, 'grupos/' + g + '/membros/outro'), { uid: 'outro', role: 'owner' }),
        ]);
      await setDoc(doc(f, 'contas/outro'), { ng: 3, ativos: ['g2', 'ga', 'gb'] });
    });
    await assertFails(setDoc(doc(db.outro(), 'contas/outro'), { ativos: arrayRemove('ga') }, { merge: true }));
    await assertSucceeds(inativar(db.outro(), 'outro', 'ga'));
    await assertSucceeds(inativar(db.outro(), 'outro', 'gb'));
    await assertFails(reativar(db.outro(), 'outro', 'ga'));
    await assertFails(updateDoc(doc(db.outro(), 'grupos/ga'), { ativo: true }));
    await assertSucceeds(inativar(db.outro(), 'outro', 'g2'));
    await assertSucceeds(reativar(db.outro(), 'outro', 'ga'));
  });
  test('conta de antes da v70 grava a lista de ativos uma vez; depois, só uma mudança por vez', async () => {
    await assertSucceeds(setDoc(doc(db.outro(), 'contas/outro'), { ativos: ['g2'] }, { merge: true }));
    await assertFails(setDoc(doc(db.outro(), 'contas/outro'), { ativos: ['g2', 'g1'] }, { merge: true }));
    await assertFails(setDoc(doc(db.outro(), 'contas/outro'), { ativos: [] }, { merge: true }));
  });
  test('controle de vagas (lista de espera): ligar só com o Plano A; ligado antes, continua', async () => {
    await fimDaTransicao();
    await assertFails(updateDoc(doc(db.dono(), G), { 'cfg.vagasCtrl': true }));
    await semRegras(f => updateDoc(doc(f, G), { 'cfg.vagasCtrl': true }));
    await assertSucceeds(updateDoc(doc(db.dono(), G), { 'cfg.place': 'Quadra B' }));
    await assertSucceeds(updateDoc(doc(db.dono(), G), { 'cfg.vagasCtrl': false }));
  });
  test('espelho do plano no grupo: só o formato conhecido', async () => {
    await assertSucceeds(updateDoc(doc(db.dono(), G), { pl: { id: 'A', ate: 1, o: 'teste', t: true } }));
    await assertFails(updateDoc(doc(db.dono(), G), { pl: { id: 'A', dono: 'x' } }));
  });
  test('CT-KAN-307-01: no Grátis, o organizador não grava um espelho de Plano A ou B; Grátis continua', async () => {
    await fimDaTransicao();
    await assertFails(updateDoc(doc(db.dono(), G), { pl: { id: 'B', ate: null, o: 'pago', t: false } }), 'B sem pagar');
    await assertFails(updateDoc(doc(db.dono(), G), { pl: { id: 'A', ate: null, o: 'pago', t: false } }), 'A sem pagar');
    await assertSucceeds(updateDoc(doc(db.dono(), G), { pl: { id: 'gratis', ate: null, o: 'gratis', t: false } }));
  });
  test('CT-KAN-307-02: no Plano A pago, o espelho B é recusado e o A com a validade real é aceito', async () => {
    await fimDaTransicao();
    const ate = Date.now() + 30 * 864e5;
    await conta('dono', { plano: 'A', planoAte: ate });
    await assertFails(updateDoc(doc(db.dono(), G), { pl: { id: 'B', ate, o: 'pago', t: false } }), 'B com o Plano A');
    await assertFails(
      updateDoc(doc(db.dono(), G), { pl: { id: 'A', ate: ate + 864e5, o: 'pago', t: false } }),
      'validade maior que a real'
    );
    await assertFails(
      updateDoc(doc(db.dono(), G), { pl: { id: 'A', ate: null, o: 'pago', t: false } }),
      'sem validade'
    );
    await assertSucceeds(updateDoc(doc(db.dono(), G), { pl: { id: 'A', ate, o: 'pago', t: false } }));
  });
  test('CT-KAN-307-05: Plano B pago e teste do Plano A gravam o espelho de verdade; convidado com Configurações também não falsifica', async () => {
    await fimDaTransicao();
    await conta('dono', { plano: 'B' });
    await assertSucceeds(updateDoc(doc(db.dono(), G), { pl: { id: 'B', ate: null, o: 'pago', t: false } }));
    const inicio = Date.now() - 864e5,
      fim = inicio + 14 * 864e5;
    await conta('dono', { teste: inicio });
    await assertSucceeds(updateDoc(doc(db.dono(), G), { pl: { id: 'A', ate: fim, o: 'teste', t: true } }));
    await assertFails(
      updateDoc(doc(db.dono(), G), { pl: { id: 'A', ate: fim + 1, o: 'teste', t: true } }),
      'validade maior que o fim do teste'
    );
    await assertFails(updateDoc(doc(db.adm(), G), { pl: { id: 'B', ate: null, o: 'pago', t: false } }), 'convidado');
    // Mudar outra coisa do grupo com o espelho igual ao gravado continua valendo.
    await assertSucceeds(updateDoc(doc(db.dono(), G), { 'cfg.place': 'Quadra C' }));
  });
});

describe('administradores convidados por plano (KAN-204)', () => {
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const fimDaTransicao = () => semRegras(f => setDoc(doc(f, 'sistema/planos'), { transicaoAte: 1 }));
  const adm2 = () => env.authenticatedContext('adm2', senha).firestore();
  const lista = adms => semRegras(f => updateDoc(doc(f, G), { adms }));
  const membro = uid =>
    semRegras(f => setDoc(doc(f, G + '/membros/' + uid), { uid, role: 'admin', email: uid + '@x.com' }));
  const gravar = f => updateDoc(doc(f, G + '/rodadas/r1'), { locked: true });
  const entrar = (uid, extra = {}) => {
    const f = env.authenticatedContext(uid, senha).firestore(),
      b = writeBatch(f);
    b.set(doc(f, G + '/convites/' + uid), { token: 'tok123', at: 1 });
    b.set(doc(f, G + '/membros/' + uid), { uid, role: 'admin', perm: NADA });
    b.update(doc(f, G), Object.assign({ adms: arrayUnion(uid) }, extra));
    return b.commit();
  };
  const NADA = { caixa: false, notas: false, elenco: false, config: false };

  test('Grátis (1 convidado): o primeiro grava; o mais novo só vê', async () => {
    await fimDaTransicao();
    await membro('adm2');
    await lista(['adm', 'adm2']);
    await assertSucceeds(gravar(db.adm()));
    await assertFails(gravar(adm2()));
    await assertSucceeds(getDoc(doc(adm2(), G + '/privado/caixa')));
    await assertSucceeds(getDoc(doc(adm2(), G + '/caixa/c1')));
    await assertFails(setDoc(doc(adm2(), G + '/privado/ratings'), { nivel: {} }));
  });
  test('na transição (Plano A, 2 convidados), os dois gravam; o organizador sempre grava', async () => {
    await membro('adm2');
    await lista(['adm', 'adm2']);
    await assertSucceeds(gravar(adm2()));
    await fimDaTransicao();
    await assertSucceeds(gravar(db.dono()));
  });
  test('convidado fora da lista não grava (a lista vale quando existe)', async () => {
    await lista(['outro1']);
    await assertFails(gravar(db.adm()));
  });
  test('convite com o plano cheio é recusado; com vaga, entra no fim da lista', async () => {
    await semRegras(f => setDoc(doc(f, G + '/privado/convite'), { token: 'tok123' }));
    await fimDaTransicao();
    await lista(['adm']);
    await assertFails(entrar('novo'));
    await semRegras(f => setDoc(doc(f, 'sistema/planos'), { transicaoAte: Date.now() + 864e5 }));
    await assertSucceeds(entrar('novo'));
    await assertFails(entrar('novo2'));
  });
  test('quem entra só mexe no próprio nome da lista', async () => {
    await semRegras(f => setDoc(doc(f, G + '/privado/convite'), { token: 'tok123' }));
    await lista([]);
    await assertFails(entrar('novo', { name: 'Outro nome' }));
    const f = env.authenticatedContext('novo', senha).firestore();
    await assertFails(updateDoc(doc(f, G), { adms: arrayUnion('novo') }));
  });
  test('só o organizador arruma a lista; o convidado sai junto com o próprio cadastro', async () => {
    await lista(['adm']);
    await assertFails(updateDoc(doc(db.adm(), G), { adms: ['adm', 'x'] }));
    await assertSucceeds(updateDoc(doc(db.dono(), G), { adms: ['adm'] }));
    const f = db.adm(),
      b = writeBatch(f);
    b.delete(doc(f, G + '/membros/adm'));
    b.update(doc(f, G), { adms: arrayRemove('adm') });
    await assertSucceeds(b.commit());
  });
});

describe('totais do caixa fora do resumo do ranking (KAN-207)', () => {
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const NADA = { caixa: false, notas: false, elenco: false, config: false };
  const conv = () => env.authenticatedContext('conv', senha).firestore();
  const RC = G + '/resumosCaixa/2026-10';
  const preparar = perm =>
    semRegras(async f => {
      await setDoc(doc(f, G + '/membros/conv'), { uid: 'conv', role: 'admin', perm });
      await setDoc(doc(f, RC), { mes: '2026-10', cx: { ent: 8000, sai: 0 } });
    });

  test('sem a permissão de Caixa: não lê nem grava os totais do caixa (critérios 1 e 2)', async () => {
    await preparar(NADA);
    await assertFails(getDoc(doc(conv(), RC)));
    await assertFails(setDoc(doc(conv(), RC), { mes: '2026-10', cx: { ent: increment(1) } }, { merge: true }));
    await assertFails(setDoc(doc(conv(), G + '/resumos/2026-10'), { mes: '2026-10', cx: { ent: 1 } }, { merge: true }));
  });
  test('com a permissão de Caixa: lança e soma no total do mês, no mesmo lote (critério 3)', async () => {
    await preparar({ ...NADA, caixa: true });
    await assertSucceeds(getDoc(doc(conv(), RC)));
    const f = conv(),
      b = writeBatch(f);
    b.set(doc(f, G + '/caixa/c9'), { k: 'entrada', v: 10, d: '2026-10-20' });
    b.set(doc(f, RC), { mes: '2026-10', at: 1, cx: { ent: increment(1000) } }, { merge: true });
    await assertSucceeds(b.commit());
    await assertFails(setDoc(doc(conv(), RC), { mes: '2026-10', extra: 1 }, { merge: true }));
  });
  test('Quadro do ano (KAN-212): mensalidade paga por jogador só com a permissão de Caixa', async () => {
    await preparar({ ...NADA, caixa: true });
    const f = conv(),
      b = writeBatch(f);
    b.set(doc(f, G + '/caixa/c10'), { k: 'mensal', v: 85, d: '2026-11-05', pid: 'p1', ref: '2026-10' });
    b.set(doc(f, RC), { mes: '2026-10', at: 1, mens: { p1: increment(8500) } }, { merge: true });
    await assertSucceeds(b.commit());
    await assertFails(setDoc(doc(conv(), RC), { mes: '2026-10', mens: 5 }, { merge: true }));
    await preparar(NADA);
    await assertFails(setDoc(doc(conv(), RC), { mes: '2026-10', mens: { p1: increment(1) } }, { merge: true }));
  });
  test('ranking continua para todo administrador, e ninguém põe totais do caixa nele (critério 5)', async () => {
    await preparar(NADA);
    await assertSucceeds(getDoc(doc(conv(), G + '/resumos/2026-10')));
    await assertSucceeds(
      setDoc(doc(conv(), G + '/resumos/2026-10'), { mes: '2026-10', jog: { a: { j: increment(1) } } }, { merge: true })
    );
    await assertFails(setDoc(doc(db.dono(), G + '/resumos/2026-11'), { mes: '2026-11', cx: { ent: 1 } }));
  });
  test('grupo de antes da v74: só quem tem Caixa tira o cx antigo do resumo; quem não tem continua gravando o ranking (critério 4)', async () => {
    await preparar(NADA);
    await semRegras(f => setDoc(doc(f, G + '/resumos/2026-09'), { mes: '2026-09', cx: { ent: 500 }, jog: {} }));
    await assertFails(updateDoc(doc(conv(), G + '/resumos/2026-09'), { cx: deleteField() }));
    await assertSucceeds(updateDoc(doc(conv(), G + '/resumos/2026-09'), { 'jog.a.j': increment(1) }));
    await assertFails(updateDoc(doc(db.dono(), G + '/resumos/2026-09'), { 'cx.ent': increment(1) }));
    await assertSucceeds(updateDoc(doc(db.dono(), G + '/resumos/2026-09'), { cx: deleteField() }));
  });
});

describe('afastamento de jogador (KAN-208)', () => {
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const NADA = { caixa: false, notas: false, elenco: false, config: false };
  const conv = () => env.authenticatedContext('conv', senha).firestore();
  const AF = G + '/privado/afast';
  const af1 = { pid: 'j1', mot: 'lesao', obs: 'joelho', de: '2026-06', ate: '2026-09', em: 1 };
  const preparar = perm =>
    semRegras(async f => {
      await setDoc(doc(f, G + '/membros/conv'), { uid: 'conv', role: 'admin', perm });
      await setDoc(doc(f, G + '/privado/caixa'), { pix: 'pix@x.com', tipos: {} });
      await setDoc(doc(f, AF), { a1: af1 });
    });

  test('todo administrador lê os afastamentos; o link do jogador (anônimo) não lê (critério 7)', async () => {
    await preparar(NADA);
    await assertSucceeds(getDoc(doc(conv(), AF)));
    await assertFails(getDoc(doc(db.anon(), AF)));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), AF)));
  });
  test('sem a permissão de Elenco não afasta ninguém; com ela, afasta, mas sem Caixa não mexe na isenção (critério 5)', async () => {
    await preparar(NADA);
    await assertFails(setDoc(doc(conv(), AF), { a2: { ...af1, pid: 'j2' } }, { merge: true }));
    await preparar({ ...NADA, elenco: true });
    await assertSucceeds(setDoc(doc(conv(), AF), { a2: { ...af1, pid: 'j2' } }, { merge: true }));
    await assertFails(
      setDoc(
        doc(conv(), G + '/privado/caixa'),
        { afIsen: { a2: { pid: 'j2', de: '2026-06', ate: '2026-09' } } },
        { merge: true }
      )
    );
    // Afastar e isentar no mesmo lote, sem Caixa: o lote inteiro é recusado
    const f = conv(),
      b = writeBatch(f);
    b.set(doc(f, AF), { a3: { ...af1, pid: 'j3' } }, { merge: true });
    b.set(doc(f, G + '/privado/caixa'), { afIsen: { a3: { pid: 'j3', de: '2026-06' } } }, { merge: true });
    await assertFails(b.commit());
  });
  test('com Elenco e Caixa: afasta e isenta a mensalidade no mesmo lote', async () => {
    await preparar({ ...NADA, elenco: true, caixa: true });
    const f = conv(),
      b = writeBatch(f);
    b.set(doc(f, AF), { a4: { ...af1, pid: 'j4' } }, { merge: true });
    b.set(
      doc(f, G + '/privado/caixa'),
      { afIsen: { a4: { pid: 'j4', de: '2026-06', ate: '2026-09' } } },
      { merge: true }
    );
    await assertSucceeds(b.commit());
    await assertSucceeds(updateDoc(doc(db.dono(), AF), { a4: deleteField() }));
  });
});

describe('avaliação de notas por link (KAN-214)', () => {
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const A = G + '/avaliacoes/a1';
  const NADA = { caixa: false, notas: false, elenco: false, config: false };
  const conv = () => env.authenticatedContext('conv', senha).firestore();
  const futuro = Date.now() + 86400000;
  const preparar = (extra = {}) =>
    semRegras(f => setDoc(doc(f, A), { t: 'Avaliação', ate: futuro, jogs: ['j1', 'j2'], open: true, em: 1, ...extra }));

  test('quem tem Notas cria; o link (sem conta) lê a avaliação, mas não cria', async () => {
    await assertSucceeds(
      setDoc(doc(db.adm(), G + '/avaliacoes/a2'), { t: 'Nov', ate: futuro, jogs: ['j1'], open: true, em: 1 })
    );
    await assertFails(
      setDoc(doc(db.anon(), G + '/avaliacoes/a3'), { t: 'Nov', ate: futuro, jogs: ['j1'], open: true, em: 1 })
    );
    await assertFails(setDoc(doc(db.adm(), G + '/avaliacoes/a4'), { t: 'Nov', ate: futuro, jogs: ['j1'], nota: 9 }));
    await preparar();
    await assertSucceeds(getDoc(doc(db.anon(), A)));
  });
  test('pelo link: grava só as próprias notas, de quem está na lista, com notas de 1 a 10 de meio em meio', async () => {
    await preparar();
    await assertSucceeds(setDoc(doc(db.anon(), A + '/notas/anon1'), { pid: 'j1', n: { j1: 7, j2: 8.5 }, t: 1 }));
    await assertFails(setDoc(doc(db.anon(), A + '/notas/outro1'), { pid: 'j1', n: { j1: 7 }, t: 1 }));
    await assertFails(setDoc(doc(db.anon(), A + '/notas/anon1'), { pid: 'x9', n: { j1: 7 }, t: 1 }));
    await assertFails(setDoc(doc(db.anon(), A + '/notas/anon1'), { pid: 'j1', n: { j1: 11 }, t: 1 }));
    await assertFails(setDoc(doc(db.anon(), A + '/notas/anon1'), { pid: 'j1', n: { j1: 7.3 }, t: 1 }));
    await assertFails(setDoc(doc(db.anon(), A + '/notas/anon1'), { pid: 'j1', n: { j9: 7 }, t: 1 }));
    await assertFails(setDoc(doc(db.anon(), A + '/notas/anon1'), { pid: '', n: { j1: 7 }, t: 1 }));
  });
  test('o link não lê as notas dos outros; só quem tem Notas lê o resultado', async () => {
    await preparar();
    await semRegras(f => setDoc(doc(f, A + '/notas/u2'), { pid: 'j2', n: { j1: 5 }, t: 1 }));
    await assertFails(getDoc(doc(db.anon(), A + '/notas/u2')));
    await assertFails(getDocs(collection(db.anon(), A + '/notas')));
    await assertSucceeds(getDocs(collection(db.adm(), A + '/notas')));
    await semRegras(f => setDoc(doc(f, G + '/membros/conv'), { uid: 'conv', role: 'admin', perm: NADA }));
    await assertFails(getDocs(collection(conv(), A + '/notas')));
  });
  test('administrador dá nota pelo app (sem nome); encerrada ou vencida não recebe nota', async () => {
    await preparar();
    await assertSucceeds(setDoc(doc(db.adm(), A + '/notas/adm'), { pid: '', n: { j1: 6 }, t: 1 }));
    await preparar({ open: false });
    await assertFails(setDoc(doc(db.anon(), A + '/notas/anon1'), { pid: 'j1', n: { j1: 7 }, t: 2 }));
    await preparar({ ate: Date.now() - 1000 });
    await assertFails(setDoc(doc(db.anon(), A + '/notas/anon1'), { pid: 'j1', n: { j1: 7 }, t: 2 }));
  });
});

describe('extra da rodada: churrasco, pizzada (KAN-228)', () => {
  const R = G + '/rodadas/r1',
    X = R + '/extra/';
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const ligar = (extra = { n: 'Churrasco' }, extraR = {}) =>
    semRegras(f => setDoc(doc(f, R), Object.assign({ date: '2026-10-05', locked: false, extra }, extraR)));
  const resp = (s, extra = {}) => Object.assign({ s, t: Date.now(), by: 'anon1', dev: 'anon1' }, extra);
  test('com o extra ligado, o jogador do elenco responde pelo link, mesmo com a lista do jogo fechada', async () => {
    await ligar(undefined, { locked: true });
    await assertSucceeds(setDoc(doc(db.anon(), X + 'j1'), resp('in')));
    await assertSucceeds(setDoc(doc(db.anon(), X + 'j1'), resp('out')));
  });
  test('sem o extra ligado, ou com a rodada cancelada, é recusado', async () => {
    await assertFails(setDoc(doc(db.anon(), X + 'j1'), resp('in')));
    await ligar(undefined, { cancelada: true });
    await assertFails(setDoc(doc(db.anon(), X + 'j1'), resp('in')));
  });
  test('até 3 convidados; o 4º, campo a mais, hora do futuro ou nome inventado são recusados', async () => {
    await ligar();
    await assertSucceeds(setDoc(doc(db.anon(), X + 'j1'), resp('in', { conv: ['A', 'B', 'C'] })));
    await assertFails(setDoc(doc(db.anon(), X + 'j1'), resp('in', { conv: ['A', 'B', 'C', 'D'] })));
    await assertFails(setDoc(doc(db.anon(), X + 'j1'), resp('in', { nome: 'Penetra' })));
    await assertFails(setDoc(doc(db.anon(), X + 'j1'), resp('in', { t: Date.now() + 3600000 })));
    await assertFails(setDoc(doc(db.anon(), X + 'ninguem'), resp('in')));
  });
  test('o aparelho que respondeu primeiro fica gravado; "by" é sempre quem grava', async () => {
    await ligar();
    await semRegras(f => setDoc(doc(f, X + 'j1'), resp('in', { by: 'outroAp', dev: 'outroAp' })));
    await assertFails(setDoc(doc(db.anon(), X + 'j1'), resp('out')));
    await assertSucceeds(setDoc(doc(db.anon(), X + 'j1'), resp('out', { dev: 'outroAp' })));
    await assertFails(setDoc(doc(db.anon(), X + 'j1'), resp('out', { dev: 'outroAp', by: 'outroAp' })));
  });
  test('o administrador adiciona alguém de fora pelo nome e apaga; o link não apaga', async () => {
    await ligar();
    await assertSucceeds(setDoc(doc(db.adm(), X + 'n1'), { s: 'in', t: Date.now(), by: 'adm', nome: 'Vizinho' }));
    await assertFails(deleteDoc(doc(db.anon(), X + 'n1')));
    await assertSucceeds(deleteDoc(doc(db.adm(), X + 'n1')));
    await assertFails(setDoc(doc(db.outro(), X + 'n2'), { s: 'in', t: Date.now(), by: 'outro', nome: 'X' }));
  });
});

describe('número do sorteio da rodada (KAN-246)', () => {
  const R = G + '/rodadas/r1';
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const base = (sor = undefined) =>
    semRegras(f => setDoc(doc(f, R), Object.assign({ date: '2026-10-05', locked: false }, sor ? { sor } : {})));
  test('o primeiro sorteio cria a rodada com n = 1; começar em 5 é recusado', async () => {
    await assertFails(setDoc(doc(db.adm(), R), { date: '2026-10-05', sor: { n: 5, em: 1000, aj: 0 } }));
    await assertSucceeds(setDoc(doc(db.adm(), R), { date: '2026-10-05', sor: { n: 1, em: 1000, aj: 0 } }));
  });
  test('sortear de novo sobe 1 e zera os ajustes; pular, voltar ou zerar é recusado', async () => {
    await base({ n: 2, em: 1000, aj: 3 });
    await assertFails(updateDoc(doc(db.adm(), R), { sor: { n: 4, em: 2000, aj: 0 } }));
    await assertFails(updateDoc(doc(db.adm(), R), { sor: { n: 1, em: 2000, aj: 0 } }));
    await assertFails(updateDoc(doc(db.adm(), R), { sor: deleteField() }));
    await assertFails(updateDoc(doc(db.adm(), R), { sor: { n: 3, em: 2000, aj: 3 } }));
    await assertSucceeds(updateDoc(doc(db.adm(), R), { sor: { n: 3, em: 2000, aj: 0 } }));
  });
  test('ajuste manual sobe 1 com o mesmo número e a mesma hora; diminuir ou trocar a hora é recusado', async () => {
    await base({ n: 2, em: 1000, aj: 1 });
    await assertFails(updateDoc(doc(db.adm(), R), { sor: { n: 2, em: 1000, aj: 0 } }));
    await assertFails(updateDoc(doc(db.adm(), R), { sor: { n: 2, em: 5000, aj: 2 } }));
    await assertFails(updateDoc(doc(db.adm(), R), { sor: { n: 2, em: 1000, aj: 3 } }));
    await assertSucceeds(updateDoc(doc(db.adm(), R), { sor: { n: 2, em: 1000, aj: 2 } }));
  });
  test('outras mudanças na rodada não mexem no contador; o jogador pelo link não grava nada na rodada', async () => {
    await base({ n: 1, em: 1000, aj: 0 });
    await assertSucceeds(updateDoc(doc(db.adm(), R), { locked: true }));
    await assertFails(updateDoc(doc(db.anon(), R), { sor: { n: 2, em: 2000, aj: 0 } }));
  });
});

describe('material do grupo (KAN-190)', () => {
  const mat = [
    { id: 'b1', nome: 'Bola', com: 'j1' },
    { id: 'b2', nome: 'Bola', com: 'j2' },
  ];
  test('o administrador sem a permissão de Configurações passa a bola e grava o histórico', async () => {
    await env.withSecurityRulesDisabled(async ctx =>
      setDoc(doc(ctx.firestore(), G + '/membros/adm'), {
        uid: 'adm',
        role: 'admin',
        email: 'adm@x.com',
        perm: { caixa: false, notas: false, elenco: false, config: false },
      })
    );
    await assertSucceeds(updateDoc(doc(db.adm(), G), { 'cfg.mat': mat }));
    await assertSucceeds(
      updateDoc(doc(db.adm(), G), {
        'cfg.mat': [mat[0], { id: 'b2', nome: 'Bola', com: 'j3' }],
        'cfg.matHist': [{ nome: 'Bola', de: 'j2', para: 'j3', em: 1000 }],
      })
    );
    /* Sem Configurações, o resto do grupo continua fechado. */
    await assertFails(updateDoc(doc(db.adm(), G), { 'cfg.porTime': 9 }));
  });
  test('o jogador pelo link não mexe no material', async () => {
    await assertFails(updateDoc(doc(db.anon(), G), { 'cfg.mat': mat }));
  });
});

describe('avisos no celular (KAN-242)', () => {
  const ap = { token: 'tok-123', lang: 'pt-BR', em: 1, plat: 'android' };
  test('cada conta grava, lê e apaga só os próprios celulares', async () => {
    await assertSucceeds(setDoc(doc(db.adm(), 'usuarios/adm/aparelhos/cel-12345678'), ap));
    await assertSucceeds(getDoc(doc(db.adm(), 'usuarios/adm/aparelhos/cel-12345678')));
    await assertFails(getDoc(doc(db.outro(), 'usuarios/adm/aparelhos/cel-12345678')));
    await assertFails(setDoc(doc(db.outro(), 'usuarios/adm/aparelhos/cel-87654321'), ap));
    await assertFails(setDoc(doc(db.anon(), 'usuarios/anon1/aparelhos/cel-12345678'), ap));
    await assertFails(setDoc(doc(db.adm(), 'usuarios/adm/aparelhos/cel-12345679'), Object.assign({ nota: 9 }, ap)));
    await assertFails(
      setDoc(doc(db.adm(), 'usuarios/adm/aparelhos/cel-12345679'), Object.assign({}, ap, { lang: 'fr' }))
    );
    await assertFails(
      setDoc(doc(db.adm(), 'usuarios/adm/aparelhos/cel-12345679'), Object.assign({}, ap, { token: '' }))
    );
    await assertSucceeds(deleteDoc(doc(db.adm(), 'usuarios/adm/aparelhos/cel-12345678')));
  });
  test('o administrador liga os avisos do grupo só para si; quem não é administrador não liga', async () => {
    const av = { gid: 'g1', uid: 'adm', ligado: true, em: 1 };
    await assertSucceeds(setDoc(doc(db.adm(), 'avisos/g1_adm'), av));
    await assertSucceeds(getDoc(doc(db.adm(), 'avisos/g1_adm')));
    await assertSucceeds(getDoc(doc(db.dono(), 'avisos/g1_dono'))); // ainda não existe: lê vazio
    await assertFails(getDoc(doc(db.dono(), 'avisos/g1_adm')));
    await assertFails(setDoc(doc(db.dono(), 'avisos/g1_adm'), av)); // para outro administrador
    await assertFails(setDoc(doc(db.outro(), 'avisos/g1_outro'), { gid: 'g1', uid: 'outro', ligado: true, em: 1 }));
    await assertFails(setDoc(doc(db.adm(), 'avisos/g2_adm'), { gid: 'g1', uid: 'adm', ligado: true, em: 1 })); // id errado
    await assertFails(setDoc(doc(db.anon(), 'avisos/g1_anon1'), { gid: 'g1', uid: 'anon1', ligado: true, em: 1 }));
    await assertFails(setDoc(doc(db.adm(), 'avisos/g1_adm'), Object.assign({ extra: 1 }, av)));
    await assertSucceeds(setDoc(doc(db.adm(), 'avisos/g1_adm'), Object.assign({}, av, { ligado: false, em: 2 })));
    await assertSucceeds(deleteDoc(doc(db.adm(), 'avisos/g1_adm')));
  });
  test('horas do aviso de faltam pessoas: qualquer administrador, de 1 a 24; jogador não lê', async () => {
    await assertSucceeds(setDoc(doc(db.adm(), G + '/privado/avisos'), { horas: 5 }));
    await assertFails(setDoc(doc(db.adm(), G + '/privado/avisos'), { horas: 0 }));
    await assertFails(setDoc(doc(db.adm(), G + '/privado/avisos'), { horas: 25 }));
    await assertFails(setDoc(doc(db.adm(), G + '/privado/avisos'), { horas: 3, x: 1 }));
    await assertFails(setDoc(doc(db.outro(), G + '/privado/avisos'), { horas: 3 }));
    await assertSucceeds(getDoc(doc(db.dono(), G + '/privado/avisos')));
    await assertFails(getDoc(doc(db.anon(), G + '/privado/avisos')));
  });
  test('ninguém lê nem grava os avisos já mandados', async () => {
    await assertFails(getDoc(doc(db.adm(), 'avisosEnviados/g1_r1')));
    await assertFails(setDoc(doc(db.adm(), 'avisosEnviados/_teto'), { mes: '2026-11', n: 0 }));
  });
});

describe('logotipo do grupo no documento (KAN-273)', () => {
  test('CT-KAN-273-05: o grupo guarda só o nome do arquivo; sem Configurações não troca', async () => {
    await assertSucceeds(updateDoc(doc(db.dono(), G), { logo: 'logo-1731600000000.webp' }));
    await assertSucceeds(updateDoc(doc(db.adm(), G), { logo: 'logo-1731600000001.jpg' }));
    await assertFails(updateDoc(doc(db.dono(), G), { logo: 'https://site-qualquer.com/x.png' }));
    await assertFails(updateDoc(doc(db.dono(), G), { logo: 12 }));
    await assertSucceeds(updateDoc(doc(db.dono(), G), { logo: deleteField() }));
    await env.withSecurityRulesDisabled(ctx =>
      setDoc(doc(ctx.firestore(), G + '/membros/adm'), { uid: 'adm', role: 'admin', perm: { config: false } })
    );
    await assertFails(updateDoc(doc(db.adm(), G), { logo: 'logo-1731600000002.webp' }));
  });
});

describe('cards do grupo (KAN-294)', () => {
  const semRegras = fn => env.withSecurityRulesDisabled(async ctx => fn(ctx.firestore()));
  const fimDaTransicao = () => semRegras(f => setDoc(doc(f, 'sistema/planos'), { transicaoAte: 1 }));
  const modelo = { n: 'Azul', base: 'classico', fora: { t: 'cor', c1: '#0b2a5b', c2: '#ffffff' } };
  const cards = n => ({
    modelos: Object.fromEntries(Array.from({ length: n }, (_, i) => ['m' + i, modelo])),
    usos: { perfil: { m: 'm0', grande: 'gols', campos: ['gols'], per: 'ano', titulo: '' } },
  });
  test('CT-KAN-294-11: com o Plano A, o administrador com Configurações grava os cards (até 12 modelos)', async () => {
    await assertSucceeds(updateDoc(doc(db.dono(), G), { 'cfg.cards': cards(12) }));
    await assertFails(updateDoc(doc(db.dono(), G), { 'cfg.cards': cards(13) }));
    await assertFails(updateDoc(doc(db.dono(), G), { 'cfg.cards': { modelos: {}, usos: {}, extra: 1 } }));
    await assertFails(updateDoc(doc(db.dono(), G), { 'cfg.cards': { modelos: {}, usos: { outro: {} } } }));
    await assertFails(updateDoc(doc(db.dono(), G), { 'cfg.cards': 'texto' }));
  });
  test('CT-KAN-295-12: o card de campeão (v131) entra na lista de tipos aceitos', async () => {
    await assertSucceeds(
      updateDoc(doc(db.dono(), G), {
        'cfg.cards': { modelos: {}, usos: { campeao: { m: 'p-metalico', titulo: '', grande: 'vitRod', campos: [] } } },
      })
    );
  });
  test('CT-KAN-294-05: no Grátis, não grava cards; o que já estava fica e o resto do grupo continua mudando', async () => {
    await semRegras(f => updateDoc(doc(f, G), { 'cfg.cards': cards(1) }));
    await fimDaTransicao();
    await assertFails(updateDoc(doc(db.dono(), G), { 'cfg.cards': cards(2) }));
    await assertSucceeds(updateDoc(doc(db.dono(), G), { name: 'Outro nome' }));
    await assertSucceeds(updateDoc(doc(db.dono(), G), { 'cfg.place': 'Arena' }));
  });
  test('CT-KAN-294-12: convidado sem a permissão de Configurações não muda os cards', async () => {
    await semRegras(f =>
      setDoc(doc(f, G + '/membros/adm'), {
        uid: 'adm',
        role: 'admin',
        perm: { caixa: false, notas: false, elenco: true, config: false },
      })
    );
    await assertFails(updateDoc(doc(db.adm(), G), { 'cfg.cards': cards(1) }));
  });
});

describe('números públicos do card (KAN-295)', () => {
  const R = G + '/resumosPub/2026-11';
  test('CT-KAN-295-07: qualquer um lê os números públicos, inclusive sem login; o resumo privado continua fechado', async () => {
    await env.withSecurityRulesDisabled(ctx =>
      setDoc(doc(ctx.firestore(), R), { mes: '2026-11', jog: { a: { j: 1, g: 2 } } })
    );
    await assertSucceeds(getDoc(doc(db.semLogin(), R)));
    await assertSucceeds(getDoc(doc(db.anon(), R)));
    await assertFails(getDoc(doc(db.anon(), G + '/resumos/2026-11')));
  });
  test('CT-KAN-295-08: só administrador grava, só com mes, at e jog, e no mês certo', async () => {
    await assertSucceeds(setDoc(doc(db.adm(), R), { mes: '2026-11', at: 1, jog: { a: { j: 1, g: 2, mvp: 1 } } }));
    await assertFails(setDoc(doc(db.anon(), R), { mes: '2026-11', jog: {} }));
    await assertFails(setDoc(doc(db.outro(), R), { mes: '2026-11', jog: {} }));
    await assertFails(setDoc(doc(db.adm(), R), { mes: '2026-11', jog: {}, jogos: {} }));
    await assertFails(setDoc(doc(db.adm(), R), { mes: '2026-11', jog: {}, cx: { ent: 1 } }));
    await assertFails(setDoc(doc(db.adm(), R), { mes: '2026-10', jog: {} }));
    await assertFails(setDoc(doc(db.adm(), R), { mes: '2026-11', jog: 'texto' }));
  });
});
