/* Carga da votação (KAN-225, saiu de rotas.js): votos e trocas da votação aberta na aba (gestão) e o link da votação. */
import { S, drop, sub } from '../nucleo/estado';

/* Aba Votação: votos e trocas (KAN-222, só administradores leem) da votação escolhida ou da mais recente. */
export function ensureVotos() {
  const id =
    S.tab === 'votacao'
      ? S.vid || Object.keys(S.vot).sort((a, b) => (S.vot[b].createdAt || 0) - (S.vot[a].createdAt || 0))[0]
      : null;
  if (S.votosVid === id) return;
  S.votosVid = id;
  S.votos = {};
  S.trocas = {};
  drop('votos');
  drop('trocas');
  if (id) {
    sub('votos', 'votacoes/' + id + '/votos', d => {
      S.votos = d || {};
    });
    sub('trocas', 'votacoes/' + id + '/trocas', d => {
      S.trocas = d || {};
    });
  }
}
/* Aba Votação com uma votação antiga: a rodada dela, se não está na janela da aba Rodada. */
export function rodadaDaVotacao() {
  const v = S.vot[S.vid || ''];
  const rid = v && v.rid;
  if (rid && !S.rod[rid] && S.rodXid !== rid) {
    S.rodXid = rid;
    sub('rodX', 'rodadas/' + rid, d => {
      S.rodX = d ? { [rid]: d } : {};
    });
  }
}
