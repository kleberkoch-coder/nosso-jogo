/* Carga do link da votação (KAN-225; KAN-310, pelada-v135: saiu de carga/votacao.ts e baixa só ao abrir o link da
   votação, para o link da rodada ficar mais leve). */
import { S, SUBS, sub } from '../nucleo/estado';

/* Link da votação (#/p/{grupo}/v/{votação}): elenco, a votação, a rodada dela e só o voto deste aparelho. */
export function cargaLinkVotacao(vid: string) {
  sub('jog', 'jogadores', d => {
    S.jog = d || {};
  });
  sub('v', 'votacoes/' + vid, d => {
    S.vot = d ? { [vid]: d } : {};
    if (d && !SUBS.rv)
      sub('rv', 'rodadas/' + d.rid, x => {
        S.rod = x ? { [d.rid]: x } : {};
      });
  });
  if (S.user)
    sub('mv', 'votacoes/' + vid + '/votos/' + S.user.uid, d => {
      const keep = S.myVote?.pid;
      S.myVote = d || (keep ? { pid: keep, v: {} } : null);
    });
}
