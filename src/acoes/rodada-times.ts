/* Ações da Rodada: sorteio, times, coletes e lista × times (KAN-311, pelada-v135: saíram de acoes/rodada.js, já em
   TypeScript). Fazem parte de ACT pela parte de gestão (src/admin.ts). */
import { cfg } from '../dominio/caixa.js';
import { hasPos, porTime, sport, tn } from '../dominio/esportes.js';
import { attendance, curRodada, players, pname, ppos } from '../dominio/grupo.js';
import { foraDosTimes, fotoDoSorteio } from '../dominio/divergencia.ts';
import { reservas, sugerirTimes, titulares } from '../dominio/times.ts';
import { tp, tx } from '../i18n/index.js';
import * as banco from '../nucleo/backend.js';
import { editApp, editRod, setPres } from '../nucleo/edicoes';
import { GB, S, w } from '../nucleo/estado';
import { $, toast } from '../nucleo/util.js';
import { closeDlg, closeDlgNow, confirmou, dlg, openDlg } from '../ui/dialogos.js';
import { drawPreview, comJanelasTimes } from '../ui/JanelasGestao';
import { changed } from '../ui/render.js';
import { nPartidas, temVotacao } from '../telas/rodada-partes.js';
import { ACT } from '../acoes.js';
import { comAjuste, novoSorteio } from '../dominio/sorteio-info';

type Obj = Record<string, any>;
type El = HTMLElement & { dataset: Record<string, string> };
type Acoes = Record<string, (el: El) => unknown>;
/* O banco é JavaScript sem tipos e é trocado ao iniciar (setB): lido na hora. */
const bk = (): Obj => banco as unknown as Obj;
const st = (): Obj => S as unknown as Obj;
const naoCarregou = () => toast(tx('comum.naoCarregouTitulo') + '. ' + tx('comum.naoCarregou'));
/* Sorteio de times: chega com o primeiro "Sortear" (doDraw). */
let draw: ((ids: string[], n: number, nov: number, rid: string) => string[][]) | null = null;
/* KAN-246: mexer nos times depois do sorteio conta um ajuste manual (sem dizer quem foi mexido). */
function ajusteManual(x: Obj) {
  const s = comAjuste(x.sor);
  if (s) x.sor = s;
}
/* Põe a pessoa direto num time (sai de qualquer outro) e a inclui na foto do sorteio, para não gerar aviso. */
function porNoTime(ti: number, pid: string) {
  const r = curRodada();
  toast(tx('porTime.posto', { nome: pname(pid), time: tn(ti) }));
  return editRod(r.id, x => {
    x.times.forEach((t: Obj) => {
      t.players = t.players.filter((p: string) => p !== pid);
      if (t.res) t.res = t.res.filter((p: string) => p !== pid);
    });
    ajusteManual(x);
    const alvo = x.times[ti];
    if (titulares(alvo).length >= porTime()) alvo.res = (alvo.res || []).concat(pid);
    alvo.players.push(pid);
    x.info = x.info || {};
    x.info[pid] = { n: pname(pid), p: ppos(pid) };
    /* pelada-v135: fotoDoSorteio não estava importado (rodada sem base, de antes da v15, dava erro aqui). */
    const b = x.base || [...fotoDoSorteio(x as Parameters<typeof fotoDoSorteio>[0])];
    if (!b.includes(pid)) b.push(pid);
    x.base = b;
  });
}
/* Escolher o time de quem confirmou depois do sorteio. */
function escolherTime(pid: string) {
  return comJanelasTimes((m, u) => m.janelaEscolherTime(u, pid, curRodada().times));
}
/* KAN-71: depois de sortear, a tela vai até os times e o foco fica no título "Times" (leitor de tela anuncia). */
function irParaTimes() {
  setTimeout(() => {
    const h = document.getElementById('timesTit');
    if (!h) return;
    h.scrollIntoView({ block: 'start' });
    h.focus({ preventScroll: true });
  }, 80);
}

/* Sorteia com a regra já baixada e grava os times, a foto dos confirmados e o número do sorteio (KAN-246). */
function sortear(ids: string[], n: number, nov: number, fora: string[]) {
  if (!draw) return;
  const r = curRodada(),
    T = draw(ids, n, nov, r.id),
    PT = porTime(),
    quando = (id: string) => (st().pres[id] || {}).t || 0;
  editRod(r.id, x => {
    const old = x.times || [];
    x.times = T.map((p, i) => {
      const t: Obj = { c: old[i]?.c ?? i, players: p },
        rs = reservas(p, PT, quando);
      if (rs.length) t.res = rs;
      return t;
    });
    x.info = {};
    ids.forEach((id: string) => (x.info[id] = { n: pname(id), p: ppos(id) }));
    x.drawnAt = Date.now();
    /* KAN-246: número e hora do sorteio (sobe de 1 em 1; os ajustes manuais voltam a zero). */
    x.sor = novoSorteio(x.sor, x.drawnAt);
    /* pelada-v15: sortear fecha a lista e guarda a foto dos confirmados, para avisar se a lista mudar depois. */
    x.locked = true;
    x.base = attendance().inn;
  });
  if (nov !== cfg().novelty || (fora && fora.join() !== (cfg().foraPos || []).join()))
    editApp((a: Obj) => {
      a.cfg.novelty = nov;
      if (fora) a.cfg.foraPos = fora;
    });
  S.live = null;
  closeDlg();
  toast(tx('lista.sorteadoFechada'));
}

export const acoes: Acoes = {
  drawDlg: el => {
    const r0 = curRodada();
    if (r0 && r0.times && temVotacao(r0)) {
      toast(tx('sorteio.bloqueadoVotacao'), 6000);
      return;
    }
    if (
      r0 &&
      r0.times &&
      nPartidas(r0) &&
      confirmou(el, {
        titulo: tx('sorteio.comPartidasTitulo'),
        texto: tp('sorteio.comPartidas', nPartidas(r0)),
        acao: tx('div.sortearDeNovo'),
      }) !== 'sim'
    )
      return;
    const a = attendance(),
      T = porTime(),
      fora = new Set(cfg().foraPos || []),
      k = a.inn.length,
      dentro = a.inn.filter(id => !(hasPos() && fora.has(ppos(id)))).length,
      n = sport().pairs ? Math.max(1, Math.floor(dentro / 2)) : sugerirTimes(dentro, T);
    return comJanelasTimes((m, u) => m.janelaSorteio(u, { n, nov: cfg().novelty, fora, inn: a.inn, dentro, T }));
  },
  /* Deixar uma posição inteira fora do sorteio (ex.: goleiros fixos). A escolha fica salva no grupo ao sortear. */
  dFora: el => {
    const box = $('#drawBox'),
      p = el.dataset.v,
      f = new Set((box.dataset.fora || '').split(',').filter(Boolean)),
      on = !f.has(p);
    on ? f.add(p) : f.delete(p);
    box.dataset.fora = [...f].join(',');
    el.setAttribute('aria-pressed', String(on));
    box.querySelectorAll('.dp').forEach((c: HTMLInputElement) => {
      if (c.dataset.pos === p) c.checked = !on;
    });
    if (!sport().pairs) {
      const k = box.querySelectorAll('.dp:checked').length;
      box.dataset.n = String(sugerirTimes(k, porTime()));
    }
    drawPreview();
  },
  dN: el => {
    $('#drawBox').dataset.n = el.dataset.v;
    drawPreview();
  },
  dNov: el => {
    $('#drawBox').dataset.nov = el.dataset.v;
    drawPreview();
  },
  doDraw: () => {
    const box = $('#drawBox'),
      n = +box.dataset.n,
      nov = +box.dataset.nov,
      fora = (box.dataset.fora || '').split(',').filter(Boolean),
      ids = [...box.querySelectorAll('.dp:checked')].map((x: HTMLInputElement) => x.value);
    if (ids.length < n * 2) return;
    /* KAN-245: o sorteio baixa na hora de sortear (não pesa na gestão). */
    return Promise.all([bk().sleep(40), import('../dominio/sorteio.js')]).then(([, m]) => {
      draw = m.draw;
      const cap: Promise<unknown>[] & { close?: boolean } = [];
      cap.close = false;
      bk().setCAP(cap);
      try {
        sortear(ids, n, nov, fora);
      } finally {
        bk().setCAP(null);
      }
      return Promise.allSettled(cap).then(() => {
        closeDlgNow();
        irParaTimes();
      });
    });
  },

  /* Troca a cor do colete gravando só cores.{time} (KAN-108), sem regravar os jogadores. */
  /* v60: o nome do time é o número; a cor é só o colete. Abre a escolha da cor. */
  /* A janela do colete e a paleta (KAN-235) baixam no primeiro toque (ui/PaletaDeCor.tsx). */
  color: el =>
    import('../ui/PaletaDeCor').then(
      m => {
        openDlg('coleteRaiz');
        dlg.setAttribute('aria-labelledby', 'coleteTitulo');
        m.montarColetes(curRodada(), +el.dataset.v);
        $('#coletes [aria-pressed=true]')?.focus();
      },
      () => toast(tx('comum.naoCarregouTitulo') + '. ' + tx('comum.naoCarregou'))
    ),
  /* Troca a cor gravando só cores.{time} (KAN-108). Se outro time usa a cor, os dois trocam. */
  pickColor: el => {
    const r = curRodada(),
      ti = +el.dataset.v,
      /* KAN-235: as 8 de sempre são números; a cor da paleta é o texto "#rrggbb|Nome". */
      c = /^\d+$/.test(el.dataset.c2) ? +el.dataset.c2 : el.dataset.c2,
      antes = r.times[ti].c,
      outro = r.times.findIndex((t: Obj, i: number) => i !== ti && t.c === c);
    closeDlg();
    if (c === antes) return;
    const novas: Obj = { [ti]: c };
    if (outro >= 0) novas[outro] = antes;
    const d = S.rod[r.id] || {};
    S.rod[r.id] = Object.assign({}, d, { cores: Object.assign({}, d.cores || {}, novas) });
    changed();
    const campos: Obj = {};
    Object.keys(novas).forEach(k => (campos['cores.' + k] = novas[k]));
    return w(GB.patch('rodadas/' + r.id, campos));
  },
  /* KAN-235: "Outra cor" abre a paleta (baixa só agora). */
  outraCor: el => {
    const ti = +el.dataset.v,
      r = curRodada();
    return import('../ui/PaletaDeCor').then(
      m => m.abrirPaleta(ti, r.times[ti].c),
      () => toast(tx('comum.naoCarregouTitulo') + '. ' + tx('comum.naoCarregou'))
    );
  },
  usarCor: () =>
    import('../ui/PaletaDeCor').then(m => {
      const e = m.confirmar();
      if (e) return ACT.pickColor({ dataset: { v: String(e.ti), c2: e.valor } });
    }),
  move: el => {
    const r = curRodada(),
      f = +el.dataset.v,
      pid = el.dataset.p;
    return comJanelasTimes((m, u) => m.janelaMover(u, pid, f, r.times));
  },
  toggleRes: el => {
    const f = +el.dataset.v,
      pid = el.dataset.p;
    closeDlg();
    return editRod(curRodada().id, x => {
      const t = x.times[f],
        r = t.res || [];
      t.res = r.includes(pid) ? r.filter((p: string) => p !== pid) : r.concat(pid);
      if (!t.res.length) delete t.res;
    });
  },
  doMove: el => {
    const to = +el.dataset.v,
      f = +el.dataset.f,
      pid = el.dataset.p;
    editRod(curRodada().id, x => {
      x.times[f].players = x.times[f].players.filter((p: string) => p !== pid);
      if (x.times[f].res) {
        x.times[f].res = x.times[f].res.filter((p: string) => p !== pid);
        if (!x.times[f].res.length) delete x.times[f].res;
      }
      x.times[to].players.push(pid);
      ajusteManual(x);
    });
    closeDlg();
  },
  /* ---- lista × times (pelada-v15) ---- */
  divTirar: el => {
    const pid = el.dataset.p;
    toast(tx('div.tirado', { nome: pname(pid) }));
    return editRod(curRodada().id, x => {
      x.times.forEach((t: Obj) => {
        t.players = t.players.filter((p: string) => p !== pid);
        if (t.res) t.res = t.res.filter((p: string) => p !== pid);
      });
      ajusteManual(x);
    });
  },
  divPor: el => escolherTime(el.dataset.p),
  divManter: () => {
    toast(tx('div.mantidos'));
    return editRod(curRodada().id, x => {
      x.base = attendance().inn;
    });
  },
  porTime: el => {
    const r = curRodada(),
      ti = +el.dataset.v,
      t = r.times[ti],
      a = attendance();
    const conf = foraDosTimes(r, a.inn),
      outros = foraDosTimes(
        r,
        players().map(p => p.id)
      ).filter(id => !conf.includes(id));
    return comJanelasTimes((m, u) => m.janelaPorTime(u, ti, t, conf, outros));
  },
  doPorTime: el => {
    const ti = +el.dataset.v,
      pid = el.dataset.p,
      r = curRodada(),
      cur = S.pres[pid];
    closeDlg();
    const ps = [];
    if (!cur || cur.s !== 'in') ps.push(setPres(r.id, pid, Object.assign({}, cur || {}, { s: 'in' })));
    ps.push(porNoTime(ti, pid));
    return Promise.all(ps);
  },
};

export { porNoTime, escolherTime };
