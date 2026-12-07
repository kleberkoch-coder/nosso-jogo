/* Gravação recusada: o que foi recusado (KAN-327, pelada-v133). Roda com: npm run regras */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caminhoMascarado, caminhosDaGravacao, chaveDoFixo, detalheDaRecusa } from '../../src/dominio/recusa.ts';

const G = 'grupos/Gq7Xk2pLm9/';
const ctx = o => Object.assign({ rod: {}, app: { cfg: { fixosChave: ['1-2000'] } }, jog: { p1: {} }, logado: true }, o);

test('CT-KAN-327-02: o caminho mascarado não leva identificador de grupo, jogador ou conta', () => {
  assert.equal(caminhoMascarado(G + 'rodadas/r8sd77/presencas/p1'), 'grupos/*/rodadas/*/presencas/*');
  assert.equal(caminhoMascarado(G + 'privado/caixa'), 'grupos/*/privado/caixa');
  assert.equal(
    caminhoMascarado(G + 'rodadas/f-2026-12-07-2000/presencas/p1'),
    'grupos/*/rodadas/f-2026-12-07-2000/presencas/*'
  );
  assert.equal(caminhoMascarado('falhas/uidDaPessoa_20429_1'), 'falhas/*');
  assert.equal(caminhoMascarado('grupos/Gq7Xk2pLm9'), 'grupos/*');
  assert.equal(caminhoMascarado(G + 'rodadas/f-2026-12-07-2000x/presencas/p1'), 'grupos/*/rodadas/*/presencas/*');
  assert.equal(caminhoMascarado('nome da pessoa/x'), '?/*');
  assert.equal(caminhoMascarado(null), '');
});

test('CT-KAN-327-02: lote mostra os caminhos sem repetir, no máximo 3', () => {
  const l = [
    G + 'rodadas/a/presencas/1',
    G + 'rodadas/b/presencas/2',
    G + 'rodadas/a/limites/avulsos',
    'falhas/x',
    'uso/y',
  ];
  assert.equal(
    caminhosDaGravacao(l),
    'grupos/*/rodadas/*/presencas/*, grupos/*/rodadas/*/limites/avulsos, falhas/* +1'
  );
});

test('CT-KAN-327-01: a chave do jogo fixo segue as regras do Firebase (1 = segunda, 7 = domingo)', () => {
  assert.equal(chaveDoFixo('f-2026-12-07-2000'), '1-2000');
  assert.equal(chaveDoFixo('f-2026-12-06-0930'), '7-0930');
  assert.equal(chaveDoFixo('f-2026-12-09-2100'), '3-2100');
  assert.equal(chaveDoFixo('r8sd77'), null);
});

test('CT-KAN-327-01: presença recusada em jogo fixo sem documento mostra a chave e a lista do grupo', () => {
  const p = G + 'rodadas/f-2026-12-07-2000/presencas/p1';
  assert.equal(
    detalheDaRecusa(p, ctx({ acao: 'pubMark' })),
    'grupos/*/rodadas/f-2026-12-07-2000/presencas/* · rodada sem documento · chave 1-2000 na lista · no elenco · ação pubMark'
  );
  assert.equal(
    detalheDaRecusa(p, ctx({ app: { cfg: { fixosChave: ['1-2030', '4-2000'] } } })),
    'grupos/*/rodadas/f-2026-12-07-2000/presencas/* · rodada sem documento · chave 1-2000 fora da lista [1-2030 4-2000] · no elenco'
  );
  assert.match(detalheDaRecusa(p, ctx({ app: { cfg: {} } })), /chave 1-2000 \(grupo sem lista\)/);
  assert.match(detalheDaRecusa(p, ctx({ app: { freq: 'esporadico', cfg: { fixosChave: [] } } })), /grupo esporádico/);
});

test('CT-KAN-327-01: rodada criada, fechada ou cancelada; grupo inativo; fora do elenco; sem login', () => {
  const p = G + 'rodadas/r1/presencas/p9';
  assert.equal(
    detalheDaRecusa(p, ctx({ rod: { r1: {} } })),
    'grupos/*/rodadas/*/presencas/* · rodada criada · fora do elenco'
  );
  assert.match(detalheDaRecusa(p, ctx({ rod: { r1: { locked: true } } })), /lista fechada/);
  assert.match(detalheDaRecusa(p, ctx({ rod: { r1: { cancelada: true } } })), /rodada cancelada/);
  assert.match(
    detalheDaRecusa(p, ctx({ rod: { r1: {} }, app: { ativo: false } })),
    /^.* · grupo inativo · rodada criada/
  );
  assert.match(detalheDaRecusa(p, ctx({ rod: { r1: {} }, logado: false })), / · sem login$/);
});

test('CT-KAN-327-01: gravação que não é presença leva só o caminho e a ação; ação estranha não entra', () => {
  assert.equal(
    detalheDaRecusa(G + 'privado/caixa', ctx({ acao: 'salvarCaixa' })),
    'grupos/*/privado/caixa · ação salvarCaixa'
  );
  assert.equal(detalheDaRecusa(G + 'privado/caixa', ctx({ acao: 'a b<c>' })), 'grupos/*/privado/caixa');
  assert.match(
    detalheDaRecusa([G + 'votacoes/v/votos/u', G + 'rodadas/f-2026-12-07-2000/presencas/p1'], ctx()),
    /^grupos\/\*\/votacoes\/\*\/votos\/\*, grupos\/\*\/rodadas\/f-2026-12-07-2000\/presencas\/\* · rodada sem documento/
  );
});
