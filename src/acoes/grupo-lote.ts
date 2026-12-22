/* Ações: Grupos: criar, editar, duplicar, posições, inativar e país da conta (os administradores convidados ficam em
   acoes/administradores.ts). Fazem parte de ACT (src/acoes.js). Em TypeScript desde a pelada-v135 (KAN-311). */
import { cfg } from '../dominio/caixa.js';
import { SPORTS, porTime, sport } from '../dominio/esportes.js';
import { fdia, fixos, freq, gname, grpAtivo, normName } from '../dominio/grupo.js';
import { tp, tx } from '../i18n/index.js';
import * as banco from '../nucleo/backend.js';
import { avisoLimiteGrupos, inativarGrupo, reativarGrupo } from './plano';
import { editApp } from '../nucleo/edicoes';
import { S, w } from '../nucleo/estado';
import { $, cl, toast } from '../nucleo/util.js';
import { upMyGroup } from '../rotas';
import { avisar, closeDlg, confirmou, dlg, val } from '../ui/dialogos.js';
import { changed } from '../ui/render.js';
import { LOCAL } from '../i18n/formatos.js';
import { contaRegiao } from '../ui/regiao.ts';
import { definirRegiao } from '../i18n/formatos.js';
import { regiaoDe } from '../dominio/regiao.ts';
import { juntarTextos } from '../i18n/index.js';
import { janelaGrupo, janelaPaisConta, janelaPosicao, janelaSeusGrupos } from '../ui/JanelasGrupo';
import textos from '../i18n/pt-BR-grupolote';
import { acoes as administradores } from './administradores';
import { acoes as duplicar, avisoGrupos, gravarGrupo, limiteGrupos } from './grupo-duplicar';

juntarTextos(textos);

type Obj = Record<string, any>;
type El = HTMLElement & { dataset: DOMStringMap };
type Campo = HTMLInputElement | null;
/* O banco é JavaScript sem tipos e é trocado ao iniciar (setB): lido na hora. */
const B = (): Obj => (banco as unknown as Obj).B;
const st = (): Obj => S as unknown as Obj;
const conta = (): Obj => S.user as unknown as Obj;

/* KAN-217: o formulário do grupo (telas/GrupoForm.tsx, com país, moeda, fuso e dias fixos) baixa só quando
   "Novo grupo" ou "Editar grupo" abre. Enquanto a janela está aberta, o módulo já está aqui (form). */
let form: typeof import('../telas/GrupoForm') | null = null;
const carregarForm = () =>
  import('../telas/GrupoForm').then(
    m => (form = m),
    () => {
      toast(tx('comum.naoCarregouTitulo') + '. ' + tx('comum.naoCarregou'));
      return null;
    }
  );
const formAberto = () => form && form.formAberto();
const lerForm = (gid: string | null) => (form ? form.readGroupForm(gid) : null);

const proprias: Record<string, (el: El) => unknown> = {
  /* País da conta (KAN-162): vale para os grupos novos; cada grupo tem o seu em Editar grupo. */
  contaPais: () => {
    janelaPaisConta((S.me && S.me.pais) || 'BR');
    setTimeout(() => ($('#cpais') as Campo)?.focus(), 50);
  },
  salvarPaisConta: () => {
    const pais = val('cpais');
    if (!pais || !S.user) return;
    const o = contaRegiao(pais),
      p = w(B().patch('usuarios/' + S.user.uid, o));
    if (S.me) Object.assign(S.me, o);
    if (!S.gid) definirRegiao(regiaoDe(o));
    closeDlg();
    toast(tx('regiao.contaSalvo'));
    changed();
    return p;
  },
  newGroup: el => {
    /* KAN-220: depois do cadastro, o "Novo grupo" automático pode ser pedido duas vezes enquanto esta parte baixa;
       se a janela já está aberta, não abre de novo (abrir de novo apagaria o que a pessoa já digitou). */
    if (dlg.open && $('#dlg [data-a=createGroup]')) return;
    /* KAN-222 (achado no roteiro de gravação): o automático só abre se a pessoa ainda está na página inicial;
       se ela já criou o grupo (ou abriu outra tela) enquanto esta parte baixava, não abre por cima. */
    if (el && el.dataset && el.dataset.auto && (S.route.n !== 'home' || dlg.open)) return;
    /* KAN-117: conta bloqueada pela administração não cria grupo (as regras do Firebase também recusam). */
    if (S.conta && S.conta.bloq) return avisar(tx('inicio.contaBloqueadaTitulo'), tx('inicio.contaBloqueada'));
    if (avisoLimiteGrupos()) return; // KAN-119: o plano já está cheio de grupos ativos
    janelaGrupo(null);
    return carregarForm().then(m => {
      if (!m || !$('#ngRaiz')) return;
      m.montarGrupoForm({}, false);
      setTimeout(() => ($('#ngn') as Campo)?.focus(), 50);
    });
  },
  editGroup: () => {
    janelaGrupo({ criadoEm: fdia(st().app.createdAt) });
    return carregarForm().then(m => {
      if (m && $('#ngRaiz')) m.montarGrupoForm(st().app, true);
    });
  },
  /* Escolhas dentro do formulário do grupo (componente telas/GrupoForm.tsx). */
  pickFreq: el => formAberto()?.freq(el.dataset.v || ''),
  addSched: () => formAberto()?.maisDia(),
  rmSched: el => formAberto()?.menosDia(el),
  saveGroup: el => {
    const g = lerForm(S.gid || null) as Obj | null;
    if (!g) return;
    const wasFix = fixos()
        .map((x: Obj) => x.dow + '|' + x.ini)
        .join(),
      willFix = g.fixos.map((x: Obj) => x.dow + '|' + x.ini).join();
    // Moeda trocada (KAN-162): os valores já lançados não são convertidos. Dias fixos trocados: a confirmação recomeça.
    // As duas perguntas viram uma só (a confirmação roda a ação de novo e só guarda uma resposta).
    const moedaAntes = (st().app.cfg && st().app.cfg.moeda) || 'BRL',
      trocaMoeda = g.regiao.moeda !== moedaAntes,
      trocaDias = !!wasFix && wasFix !== willFix;
    if (
      (trocaMoeda || trocaDias) &&
      confirmou(el, {
        titulo: tx(
          trocaMoeda && trocaDias ? 'grupo.mudancasTitulo' : trocaMoeda ? 'regiao.moedaTitulo' : 'grupo.diasTitulo'
        ),
        texto: [
          trocaMoeda ? tx('regiao.moedaTexto', { antes: moedaAntes, depois: g.regiao.moeda }) : '',
          trocaDias ? tx('grupo.diasTexto') : '',
        ]
          .filter(Boolean)
          .join(' '),
        acao: tx(trocaMoeda && trocaDias ? 'comum.salvar' : trocaMoeda ? 'regiao.moedaAcao' : 'grupo.diasAcao'),
      }) !== 'sim'
    )
      return;
    const p = editApp((a: Obj) => {
      a.name = g.name;
      a.sport = g.sport;
      a.sportName = g.sportName;
      a.freq = g.freq;
      a.cfg.fixos = g.fixos;
      a.cfg.porTime = g.porTime;
      Object.assign(a.cfg, g.regiao);
      /* KAN-246: desligar tira a linha do sorteio do link e do WhatsApp (o administrador continua vendo). */
      if (g.verSorteio === false) a.cfg.verSorteio = false;
      else if (g.verSorteio === true) delete a.cfg.verSorteio;
      if (g.fixos[0] && g.fixos[0].place) a.cfg.place = g.fixos[0].place;
    });
    upMyGroup(S.gid as string, { name: g.name, sport: g.sport, sportName: g.sportName });
    S.rid = null;
    closeDlg();
    toast(tx('admgrupo.atualizado'));
    return p;
  },
  addPos: () => janelaPosicao(),
  savePos: () => {
    const k = val('psg')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, ''),
      l = val('pnmx');
    if (k.length < 2) {
      toast(tx('admgrupo.posSiglaCurta'));
      return;
    }
    if (l.length < 2) {
      toast(tx('admgrupo.posSemNome'));
      return;
    }
    if (sport().pos.some(([x, y]: string[]) => x === k || normName(y) === normName(l))) {
      toast(tx('admgrupo.posExiste'));
      return;
    }
    closeDlg();
    return editApp((a: Obj) => {
      a.posx = (a.posx || []).concat([[k, l]]);
    });
  },
  rmPos: el => {
    const i = +(el.dataset.v || 0),
      [k, l] = (st().app.posx || [])[i] || [];
    const n = Object.values(st().jog as Obj).filter((p: Obj) => p.pos === k).length;
    if (
      confirmou(el, {
        titulo: tx('admgrupo.posRemoverTitulo', { pos: l }),
        texto: n ? tp('posicao.removerAviso', n) : tx('admgrupo.posNinguem'),
        acao: tx('admgrupo.posRemover'),
        perigo: true,
      }) !== 'sim'
    )
      return;
    return editApp((a: Obj) => {
      a.posx = (a.posx || []).filter((x: unknown, j: number) => j !== i);
    });
  },
  toggleAtivo: el => {
    const on = !grpAtivo();
    if (
      !on &&
      confirmou(el, {
        titulo: tx('admgrupo.inativarTitulo', { nome: gname() }),
        texto: tx('admgrupo.inativarTexto'),
        acao: tx('admgrupo.inativarAcao'),
        perigo: true,
      }) !== 'sim'
    )
      return;
    // KAN-119: reativar só se couber no plano; o grupo entra e sai da lista de ativos da conta junto.
    if (on && avisoLimiteGrupos()) return;
    const p = w(on ? reativarGrupo(S.gid as string) : inativarGrupo(S.gid as string));
    toast(tx(on ? 'admgrupo.reativado' : 'admgrupo.inativado'));
    return p;
  },
  pickSport: el => formAberto()?.esporte(el.dataset.v || ''),
  createGroup: async el => {
    const g = lerForm(null) as Obj | null;
    if (!g) return;
    if (avisoLimiteGrupos()) return;
    const lg = await limiteGrupos();
    if (lg.cheio) {
      avisoGrupos('#ngErr', lg.n);
      return;
    }
    const gid: string = B().newId(),
      uid: string = conta().uid,
      now = Date.now();
    try {
      await gravarGrupo(gid, {
        name: g.name,
        sport: g.sport,
        sportName: g.sportName,
        freq: g.freq,
        ativo: true,
        cfg: {
          minutes: (SPORTS as Obj)[g.sport].min,
          porTime: g.porTime,
          fixos: g.fixos,
          ...g.regiao,
          place: (g.fixos[0] && g.fixos[0].place) || '',
        },
        owner: uid,
        createdAt: now,
      });
      await B().set(
        'grupos/' + gid + '/membros/' + uid,
        Object.assign({ uid, email: conta().email, role: 'owner', at: now }, conta().via ? { via: conta().via } : {})
      );
      await upMyGroup(gid, {
        name: g.name,
        role: 'owner',
        sport: g.sport,
        sportName: g.sportName,
        ativo: true,
        criado: now,
      });
      closeDlg();
      location.hash = '#/g/' + gid;
    } catch (e) {
      console.error(e);
      if (
        (e as Obj)?.code === 'permission-denied' &&
        !(await B()
          .get('grupos/' + gid)
          .catch(() => null))
      )
        avisoGrupos('#ngErr', lg.n);
      else toast(tx('admgrupo.criarFalhou'));
    }
  },
  groupsDlg: () => {
    const gs = Object.entries(((S.me && S.me.grupos) || {}) as Obj)
      .filter(([k, v]) => v.ativo !== false || k === S.gid)
      .sort((a, b) => (a[1].name || '').localeCompare(b[1].name || '', LOCAL));
    janelaSeusGrupos(gs, S.gid || null);
  },
  forgetGroup: () => {
    const me = cl(S.me) || { grupos: {} };
    delete me.grupos[S.gid as string];
    S.me = me;
    B()
      .set('usuarios/' + conta().uid, me)
      .catch(() => {});
    location.hash = '#/';
  },
};

/* Os administradores convidados (convite, remover e permissões) ficam em acoes/administradores.ts (v87). */
const acoes = Object.assign({}, proprias, duplicar, administradores);

export { acoes, limiteGrupos, avisoGrupos, gravarGrupo };
