/* Parte do app de quem tem conta (KAN-149): telas e ações de gestão, a página inicial e o convite.
   É carregada só quando precisa (src/nucleo/carga-admin.js). O jogador que abre o link da rodada ou da votação
   não baixa nada daqui, e o app abre mais rápido com sinal fraco. */
import textosGestao from './i18n/pt-BR-gestao.js';
import { juntarTextos } from './i18n/index.js';
import { antesDoLote } from './nucleo/estado';
import { avisarParte } from './nucleo/carga';
import { comEspelho } from './dominio/resumo-publico';
import { acoes as grupo } from './acoes/grupo';
import { acoes as rodada } from './acoes/rodada';
import { acoes as avulsos } from './acoes/avulsos';
import { acoes as jogadores } from './acoes/jogadores';
import { acoes as recalcular } from './acoes/recalcular';
import { acoes as plano } from './acoes/planos-adiar';
import { acoes as afastamento } from './acoes/afastamento';
import { acoes as avaliacao } from './acoes/avaliacao';
import { acoes as extra } from './acoes/extra';
import { acoes as colar } from './acoes/colar-lista';
import { acoes as avisos, renovarDepois } from './acoes/avisos';
import { ACT } from './acoes.js';
import { tx } from './i18n/index.js';
import { main, toast } from './nucleo/util.js';
import { changed } from './ui/render.js';

/* KAN-217: a tela do convite para administrar baixa só quando alguém abre um convite. */
let convite: typeof import('./telas/Convite') | null = null;
export function renderInvite() {
  if (convite) return convite.renderInvite();
  const d = document.createElement('div');
  d.className = 'empty muted';
  d.textContent = tx('comum.carregando');
  main.replaceChildren(d);
  import('./telas/Convite').then(
    m => {
      convite = m;
      changed();
    },
    () => toast(tx('comum.naoCarregouTitulo') + '. ' + tx('comum.naoCarregou'))
  );
}

export { inicioAPagar } from './dominio/caixa.js';
/* KAN-262 (pelada-v106): a carga da gestão e o que grava no caixa saíram do link do jogador (src/rotas.ts chama por aqui). */
export { ensureExtras } from './carga/abas';
export { startData } from './carga/gestao';
export { syncPerm, syncVia } from './carga/permissoes';
export { migrarPrivado, sincronizarVagas } from './dominio/caixa-gestao';
export { inicioDaJanela } from './dominio/caixa-regras';
export { montarHome, vHome } from './telas/Grupos';
export { guardarOrdemJogadores, montarJogadores, vJogadores } from './telas/Jogadores';
export { montarRodada, vRodada } from './telas/Rodada';
export { migrar, migrarCaixa, migrarMensal, migrarPublico, verificarRodadas } from './nucleo/partidas.js';
export { acertarFixos } from './nucleo/edicoes';
export { drawPreview } from './ui/JanelasGestao';
export { contaRegiao, listaPais, paisAparelho, preencher } from './ui/regiao.ts';
export { trocarPaisTelefone } from './ui/contato-form';
/* Planos (KAN-119): quem tem cada recurso, avisos, cadeado das abas e o espelho do plano no grupo. */
export { sincronizarPlano } from './nucleo/plano';
export { renderGestao } from './ui/render-gestao';
export { montarAvisosPlano, montarCadeado, vCadeado } from './ui/Plano';
/* Os textos da gestão entram no dicionário assim que esta parte chega (KAN-159). */
juntarTextos(textosGestao);
/* KAN-295 (pelada-v129): toda gravação no resumo do mês leva, no mesmo lote, a cópia com os números públicos do card. */
antesDoLote.f = comEspelho;

/* KAN-245: "Salvar como meu grupo" do sorteio sem conta (baixa só quando há um sorteio guardado). */
export const grupoDoSorteio = () => import('./acoes/grupo-do-sorteio').then(m => m.abrir());

export const ACOES = Object.assign(
  {},
  grupo,
  rodada,
  avulsos,
  jogadores,
  recalcular,
  plano,
  afastamento,
  avaliacao,
  extra,
  colar,
  avisos
);

/* KAN-242: quem ligou os avisos neste celular renova o endereço de entrega depois que o app abre. */
renovarDepois();

/* Abas sob demanda (KAN-180): Caixa, Histórico, Votação e Ranking baixam na primeira vez que a aba é aberta, como a Partida.
   Cada uma traz a tela (ver, e montar quando é componente) e as próprias ações, que entram no ACT. */
type Aba = { ACOES: Record<string, unknown> } & Record<string, any>;
const ABAS: Record<string, () => Promise<Aba>> = {
  caixa: () => import('./abas/caixa'),
  historico: () => import('./abas/historico'),
  votacao: () => import('./abas/votacao'),
  ranking: () => import('./abas/ranking'),
  grupo: () => import('./abas/grupo'),
};
const abas: Record<string, Aba> = {},
  baixandoAba: Record<string, Promise<Aba>> = {};
export const abaSobDemanda = (k: string) => k in ABAS;
export const abaPronta = (k: string) => abas[k] || null;
export function carregarAba(k: string): Promise<Aba> {
  return (
    baixandoAba[k] ||
    (baixandoAba[k] = ABAS[k]!()
      .then(m => {
        Object.assign(ACT as object, m.ACOES);
        abas[k] = m;
        return m;
      })
      .catch(e => {
        delete baixandoAba[k];
        avisarParte('aba ' + k, e); // KAN-263
        throw e;
      }))
  );
}

/* Aba Partida sob demanda (KAN-175): baixa na primeira vez que a aba é aberta; as ações entram no ACT. */
let partida: typeof import('./partida') | null = null,
  baixandoPartida: Promise<typeof import('./partida')> | null = null;
export const partidaPronta = () => partida;
export function carregarPartida() {
  return (
    baixandoPartida ||
    (baixandoPartida = import('./partida')
      .then(m => {
        Object.assign(ACT as object, m.ACOES);
        partida = m;
        return m;
      })
      .catch(e => {
        baixandoPartida = null;
        avisarParte('partida', e); // KAN-263
        throw e;
      }))
  );
}
