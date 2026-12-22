/* Ações: Rodada: datas, presença, convite e cobrança. O sorteio, os times e os coletes ficam em acoes/rodada-times.ts, o
   mínimo e as vagas em acoes/rodada-vagas.ts e os avulsos em acoes/avulsos.ts. Fazem parte de ACT (src/admin.ts).
   Em TypeScript desde a pelada-v135 (KAN-311). */
import { LOCAL } from '../i18n/formatos.js';
import { horaTexto } from '../dominio/rodadas.js';
import { cfg } from '../dominio/caixa.js';
import { sport } from '../dominio/esportes.js';
import { curRodada, fixos, gname, isAvulso, pname } from '../dominio/grupo.js';
import { juntarTextos, tx } from '../i18n/index.js';
import { render as desenhar } from 'preact';
import { linkDaRodada, txtConvite, txtTimes } from '../dominio/whatsapp.js';
import { Compartilhar, shareDlg } from '../ui/Compartilhar';
import { quemCobrar } from '../dominio/cobrar';
import { elencoDaRodada, listasDoConvite } from '../telas/Rodada';
import { situacao } from '../dominio/vagas';
import { copyText } from '../eventos.js';
import * as banco from '../nucleo/backend.js';
import { editApp, editRod, setPres } from '../nucleo/edicoes';
import { apagarPartidasDaRodada } from '../nucleo/partidas.js';
import { GB, S, w } from '../nucleo/estado';
import { linkProxima, linkRodada } from '../nucleo/links.js';
import { diaSemana, fdate, toast } from '../nucleo/util.js';
import { closeDlg, confirmou, dlg, openDlg, val } from '../ui/dialogos.js';
import { changed, render } from '../ui/render.js';
import { situacao as situacaoMaterial } from '../dominio/material';
import { acoes as times, escolherTime, porNoTime } from './rodada-times';
import { acoes as vagas } from './rodada-vagas';

type Obj = Record<string, any>;
type El = HTMLElement & { dataset: Record<string, string> };
type Acoes = Record<string, (el: El) => unknown>;
/* O banco é JavaScript sem tipos e é trocado ao iniciar (setB): lido na hora. */
const bk = (): Obj => banco as unknown as Obj;
const naoCarregou = () => toast(tx('comum.naoCarregouTitulo') + '. ' + tx('comum.naoCarregou'));
const janelaRodada = () => import('../ui/JanelaRodada');

const proprias: Acoes = {
  /* pelada-v109: a janela da rodada baixa no primeiro toque (o botão gira até ela abrir). */
  newRod: () => janelaRodada().then(m => m.rodDlg(null), naoCarregou),
  editRod: () => janelaRodada().then(m => m.rodDlg(curRodada()), naoCarregou),
  saveRod: el => {
    const d = val('rdt');
    if (!d) {
      toast(tx('rodadm.escolhaData'));
      return;
    }
    const id = el.dataset.v;
    if (id) editRod(id, r => Object.assign(r, { date: d, time: val('rtm'), fim: val('rfm'), place: val('rpl') }));
    else {
      const nid: string = bk().B.newId();
      S.rid = nid;
      editRod(nid, r =>
        Object.assign(r, {
          date: d,
          time: val('rtm'),
          fim: val('rfm'),
          place: val('rpl'),
          locked: false,
          times: null,
          info: {},
          createdAt: Date.now(),
        })
      );
      editApp(a => {
        a.cfg.place = val('rpl');
        a.cfg.time = val('rtm');
      });
    }
    closeDlg();
  },
  delRod: el => {
    const r = curRodada();
    if (
      confirmou(el, {
        titulo: tx('rodadm.excluirTitulo', { data: fdate(r.date) }),
        texto: tx('rodadm.excluirTexto'),
        acao: tx('rodadm.excluirAcao'),
        perigo: true,
      }) !== 'sim'
    )
      return;
    Object.keys(S.pres).forEach(p => GB.del('rodadas/' + r.id + '/presencas/' + p));
    return apagarPartidasDaRodada(r.id, r.date).then(() => {
      w(GB.del('rodadas/' + r.id));
      delete S.rod[r.id];
      S.rid = null;
      changed();
    });
  },
  /* KAN-75: o emoji vem do esporte do grupo; "Todo" no sábado e no domingo. */
  shareFixo: () => {
    const f = fixos();
    shareDlg(
      tx('fixos.titulo'),
      tx('fixos.convite', {
        emoji: sport().e,
        grupo: gname(),
        dias: f
          .map(x =>
            tx(x.dow === 0 || x.dow === 6 ? 'fixos.diaTodo' : 'fixos.diaToda', {
              dia: diaSemana(x.dow).toLowerCase(),
              ini: horaTexto(x.ini),
              fim: x.fim ? tx('fixos.ate', { fim: horaTexto(x.fim) }) : '',
              local: x.place ? ' — ' + x.place : '',
            })
          )
          .join('\n'),
        link: linkProxima(),
      })
    );
  },
  copyFixo: () => copyText(linkProxima()),
  cancelRod: el => {
    const r = curRodada();
    if (
      !r.cancelada &&
      confirmou(el, {
        titulo: tx('rodadm.cancelarTitulo', { data: fdate(r.date) }),
        texto: tx('rodadm.cancelarTexto'),
        acao: tx('rodadm.cancelarAcao'),
        cancelar: tx('rodadm.voltar'),
        perigo: true,
      }) !== 'sim'
    )
      return;
    editRod(r.id, x => {
      x.cancelada = !x.cancelada;
    });
    if (!r.cancelada) toast(tx('rodadm.cancelada'));
  },
  lock: el => {
    const r = curRodada();
    if (
      r.locked &&
      r.times &&
      confirmou(el, {
        titulo: tx('lista.reabrirTitulo'),
        texto: tx('lista.confirmaReabrir'),
        acao: tx('lista.reabrirAcao'),
      }) !== 'sim'
    )
      return;
    return editRod(r.id, x => {
      x.locked = !x.locked;
    });
  },
  /* KAN-255: com quem não vai, quem não respondeu e o que falta (ui/ConviteZap.tsx, sob demanda). */
  shareConvite: () =>
    import('../ui/ConviteZap').then(
      m => {
        const r = curRodada();
        openDlg('shRaiz');
        dlg.setAttribute('aria-labelledby', 'shTitulo');
        juntarTextos(m.textos);
        m.mandarConvite(
          Object.assign(
            {
              titulo: tx('rodadm.conviteTitulo'),
              texto: txtConvite(r),
              Compartilhar,
              local: LOCAL,
              tx,
              render: desenhar as (v: unknown, el: HTMLElement) => void,
            },
            listasDoConvite(r)
          ),
          document.getElementById('shRaiz') as HTMLElement
        );
      },
      () => toast(tx('comum.naoCarregouTitulo') + '. ' + tx('comum.naoCarregou'))
    ),
  copyLink: () => copyText(linkRodada(curRodada().id)),
  /* KAN-64: mensagem pronta para o grupo do WhatsApp com quem ainda não respondeu. */
  /* KAN-190: cobrar no WhatsApp quem guarda um material e ainda não respondeu. */
  matCobrar: el => {
    const r = curRodada(),
      m = r && situacaoMaterial(cfg().mat, S.pres).find(x => x.nome === el.dataset.v);
    if (!m || !m.semResposta.length) return;
    shareDlg(
      tx('mat.cobrar'),
      tx('mat.cobrarTexto', {
        e: sport().e,
        nomes: m.semResposta.map(pname).join(', '),
        nome: m.nome,
        data: fdate(r.date),
        link: linkDaRodada(r),
      })
    );
  },
  cobrarGrupo: () => {
    const r = curRodada(),
      falta = r
        ? quemCobrar(elencoDaRodada(r), S.pres, S.jog || {}, situacao(!!cfg().vagasCtrl, r.vagas, S.limVg).podeEntrar)
        : [];
    if (!r || !falta.length) return;
    shareDlg(
      tx('cobrar.noGrupo'),
      tx('cobrar.textoGrupo', {
        e: sport().e,
        grupo: gname(),
        data: fdate(r.date),
        nomes: falta.map(pname).join(', '),
        link: linkDaRodada(r),
      })
    );
  },
  shareTimes: () => shareDlg(tx('rodadm.timesTitulo'), txtTimes(curRodada())),
  mark: el => {
    const r = curRodada(),
      id = el.dataset.p,
      v = el.dataset.v,
      cur = S.pres[id];
    if (r.locked) return;
    if (
      r.times &&
      confirmou(el, {
        titulo: tx('lista.mudarTitulo', { nome: pname(id) }),
        texto: tx('lista.confirmaMudar', { nome: pname(id) }),
        acao: tx('lista.mudarAcao'),
      }) !== 'sim'
    )
      return;
    if (cur && cur.s === v) {
      if (isAvulso(id)) setPres(r.id, id, Object.assign({}, cur, { s: v === 'in' ? 'out' : 'in' }));
      else {
        delete S.pres[id];
        changed();
        w(GB.del('rodadas/' + r.id + '/presencas/' + id));
      }
    } else setPres(r.id, id, Object.assign({}, cur || {}, { s: v }));
  },
  /* KAN-71: filtro da lista de presença (Todos, Vão, Não vão, Sem resposta). Só muda a tela. */
  presFiltro: el => {
    S.presFiltro = el.dataset.v;
    render();
  },
};

const acoes: Acoes = Object.assign({}, proprias, times, vagas);

export { acoes, porNoTime, escolherTime };
