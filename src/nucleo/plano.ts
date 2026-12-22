/* Plano em vigor no app (KAN-119, pelada-v70). Parte da gestão: o link do jogador não baixa.
   - A conta de quem está entrando: contas/{uid} (plano do portal, início do teste, lista de grupos ativos).
   - O grupo aberto: do organizador. O organizador lê a própria ficha; os convidados leem o espelho (grupos/{gid}.pl),
     que o app do organizador atualiza. Quem garante são as regras do Firebase, que leem a ficha de verdade.
   As contas puras ficam em dominio/planos.ts, com teste. */
import {
  catalogo,
  conviteCheio,
  listaDeConvidados,
  mesmaLista,
  soVe,
  espelho,
  gruposAcima,
  limiteDeGrupos,
  mesmoEspelho,
  planoConhecido,
  situacao,
  situacaoDoEspelho,
  temRecurso,
  transicaoAte,
  type Situacao,
} from '../dominio/planos';
import { definirRecursos, isOwnerMe } from '../dominio/grupo.js';
import * as banco from './backend.js';
// O banco é JavaScript sem tipos e é trocado ao iniciar (setB): lido na hora.
const bk = (): any => (banco as any).B;
import { GB, S as estado, w } from './estado.js';

const st = () => estado;
const cat = () => catalogo(st().planosCfg);

/* Plano da conta de quem está usando o app. */
export function minhaSituacao(): Situacao {
  const S = st();
  return situacao(S.conta, cat(), Date.now(), transicaoAte(S.planosCfg));
}
/* KAN-328: a conta e a configuração dos planos já chegaram? Antes disso, minhaSituacao() diz Grátis. */
export const planoPronto = (): boolean => planoConhecido(st().loaded);
/* Espera a conta e os planos chegarem (até 15 s, sinal fraco); diz se chegaram. */
export function esperarPlano(ms = 15000): Promise<boolean> {
  if (planoPronto()) return Promise.resolve(true);
  return new Promise(ok => {
    const fim = Date.now() + ms,
      t = setInterval(() => {
        if (planoPronto() || Date.now() > fim) {
          clearInterval(t);
          ok(planoPronto());
        }
      }, 100);
  });
}
/* Plano do grupo aberto: o do organizador. */
export function situacaoDoGrupo(): Situacao {
  const S = st();
  if (isOwnerMe() && S.loaded.conta) return minhaSituacao();
  const pl = S.app && S.app.pl;
  /* Sem espelho ainda (grupo de antes da v70, ou a ficha do organizador ainda chegando): vale a transição,
     para ninguém ver cadeado à toa; as regras do Firebase decidem de verdade. */
  if (!pl) return situacao(null, cat(), Date.now(), transicaoAte(S.planosCfg));
  return situacaoDoEspelho(pl, cat(), Date.now());
}
export const temNoGrupo = (k: string) => temRecurso(situacaoDoGrupo(), k);

/* Administradores convidados que o plano do grupo permite (KAN-204); null: sem limite. */
export const limiteAdmins = (): number | null => situacaoDoGrupo().plano.admins;
/* Quem está usando é convidado além do limite (só vê)? */
export function euSoVejo(): boolean {
  const S = st();
  /* KAN-117: grupo bloqueado pela administração: todos só veem (as regras do Firebase recusam qualquer gravação). */
  if (S.app && S.app.bloq) return true;
  if (!S.app || !S.user || isOwnerMe()) return false;
  return soVe(S.user.uid, S.app.adms, limiteAdmins());
}
export const conviteDoGrupoCheio = () => conviteCheio(st().app?.adms, limiteAdmins());
/* Convidados que só veem, para o organizador marcar na lista. */
export function quemSoVe(): string[] {
  const S = st(),
    a = (S.app && S.app.adms) || [],
    n = limiteAdmins();
  return Array.isArray(a) && n !== null ? a.slice(n) : [];
}
definirRecursos(temNoGrupo, euSoVejo);

/* Grupos ativos de que a pessoa é organizadora (lista "Meus grupos"). */
export function meusAtivos(): string[] {
  const g = st().me?.grupos || {};
  return Object.keys(g).filter(k => g[k] && g[k].role === 'owner' && g[k].ativo !== false);
}
export const limiteGrupos = () => limiteDeGrupos(minhaSituacao());
export const gruposDemais = () => gruposAcima(meusAtivos().length, minhaSituacao());
/* Cabe mais um grupo ativo no plano? (criar, duplicar ou reativar) */
export function cabeMaisUm(): boolean {
  const n = limiteGrupos();
  return n === null || meusAtivos().length < n;
}

/* Mantém o espelho do plano no grupo e, para contas de antes da v70, grava a lista de grupos ativos uma vez. */
let espelhoEnviado = '',
  listaEnviada = '';
export function sincronizarPlano() {
  const S = st();
  if (!S.user || S.user.anon || !S.loaded.conta || !S.loaded.planosCfg) return;
  if (S.gid && S.app && S.loaded.app && isOwnerMe()) {
    const e = espelho(minhaSituacao()),
      k = S.gid + JSON.stringify(e);
    if (!mesmoEspelho(S.app.pl, e) && espelhoEnviado !== k) {
      espelhoEnviado = k;
      w(GB.patch('config/app', { pl: e })).catch(() => {});
    }
  }
  /* KAN-204: o organizador mantém a lista de convidados do grupo (ordem de entrada). */
  if (S.gid && S.app && isOwnerMe() && S.loaded.membros) {
    const l = listaDeConvidados(S.membros),
      k = S.gid + l.join(',');
    if (!mesmaLista(S.app.adms, l) && listaEnviada !== k) {
      listaEnviada = k;
      w(GB.patch('config/app', { adms: l })).catch(() => {});
    }
  }
  if (S.loaded.me && !(S.conta && Array.isArray(S.conta.ativos)) && !S.ativosGravando) {
    S.ativosGravando = true;
    bk()
      .patch('contas/' + S.user.uid, { ativos: meusAtivos() })
      .catch((e: unknown) => console.warn('ativos', e));
  }
}
