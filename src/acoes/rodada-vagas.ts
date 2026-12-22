/* Ações da Rodada: mínimo para o jogo e vagas para diaristas e avulsos (KAN-179, KAN-63, KAN-261). KAN-311
   (pelada-v135): saíram de acoes/rodada.js, já em TypeScript. As janelas baixam no primeiro toque (ui/VagasJanelas.tsx). */
import { h, render as desenhar } from 'preact';
import { cfg } from '../dominio/caixa.js';
import { hasPos, posKeys } from '../dominio/esportes.js';
import { attendance, curRodada } from '../dominio/grupo.js';
import { juntarTextos, tp, tx } from '../i18n/index.js';
import { limparMinimos } from '../dominio/posicoes';
import { dadosMinimos, dadosVagas, minimosDoGrupo } from '../telas/Rodada';
import { vagasValidas } from '../dominio/vagas';
import { editApp, editRod } from '../nucleo/edicoes';
import { GB, w } from '../nucleo/estado';
import { $, toast } from '../nucleo/util.js';
import { closeDlg, dlg, openDlg, val } from '../ui/dialogos.js';

type Obj = Record<string, any>;
type El = HTMLElement & { dataset: Record<string, string> };

/* KAN-261: janelas de mínimo e vagas, sob demanda (com os textos delas). Sem internet, avisa. */
let JV: typeof import('../ui/VagasJanelas') | null = null;
const janelasVagas = () =>
  JV
    ? Promise.resolve(JV)
    : import('../ui/VagasJanelas').then(m => {
        juntarTextos(m.textos);
        return (JV = m);
      });
const semJanela = () => toast(tx('comum.naoCarregouTitulo') + '. ' + tx('comum.naoCarregou'));

export const acoes: Record<string, (el: El) => unknown> = {
  /* KAN-179: mínimo para o jogo (total e por posição), salvo no grupo e válido para todas as rodadas. */
  /* KAN-261: as janelas de mínimo e vagas baixam no primeiro toque (ui/VagasJanelas.tsx). */
  abrirMinimos: () =>
    janelasVagas().then(m => {
      openDlg('minRaiz');
      dlg.setAttribute('aria-labelledby', 'minTitulo');
      desenhar(h(m.Minimos, { d: dadosMinimos() }), $('#minRaiz'));
      $('#minRaiz .minp')?.focus();
    }, semJanela),
  salvarMinimos: () => {
    const m: Obj = {};
    document.querySelectorAll<HTMLInputElement>('#minRaiz .minp').forEach(i => (m[i.dataset.k as string] = i.value));
    const novo = limparMinimos(hasPos() ? posKeys() : [], m),
      ctrl = !!$('#vagasCtrl')?.checked;
    closeDlg();
    if (JSON.stringify(novo) === JSON.stringify(minimosDoGrupo()) && ctrl === !!cfg().vagasCtrl) return;
    const p = editApp(a => {
      a.cfg.minPos = novo;
      a.cfg.vagasCtrl = ctrl;
    });
    toast(tx('minimo.salvo'));
    return p;
  },
  /* KAN-63: vagas para diaristas e avulsos nesta rodada. Abrir zera o contador; mudar a quantidade mantém quem já entrou. */
  abrirVagas: () =>
    janelasVagas().then(m => {
      openDlg('vagasRaiz');
      dlg.setAttribute('aria-labelledby', 'vagasTitulo');
      desenhar(h(m.AbrirVagas, dadosVagas(curRodada(), attendance().inn.length)), $('#vagasRaiz'));
      $('#vagasN')?.focus();
    }, semJanela),
  salvarVagas: () => {
    const r = curRodada(),
      max = vagasValidas(val('vagasN')),
      abrindo = !(r.vagas && r.vagas.aberta);
    closeDlg();
    const p = editRod(r.id, x => {
      x.vagas = { aberta: true, max };
    });
    toast(max ? tp('vagas.abertasToast', max) : tx('vagas.abertasSemLimiteToast'));
    return abrindo ? Promise.all([p, w(GB.del('rodadas/' + r.id + '/limites/vagas'))]) : p;
  },
  fecharVagas: () => {
    const r = curRodada();
    toast(tx('vagas.fechadasToast'));
    return editRod(r.id, x => {
      x.vagas = { aberta: false, max: (r.vagas && r.vagas.max) || 0 };
    });
  },
};
