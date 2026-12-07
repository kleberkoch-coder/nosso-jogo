import { ACT } from './acoes.js';
import { adm, carregarAdmin } from './nucleo/carga-admin.js';
import { fmtL, normName, soVer } from './dominio/grupo.js';
import { applyBusy, setBusy, setCAP, sleep } from './nucleo/backend.js';
import { S } from './nucleo/estado.js';
import { $, toast } from './nucleo/util.js';
import { entrarPronto } from './nucleo/carga-entrar';
import { MEK } from './telas/publico-rodada.js';
import { closeDlgNow } from './ui/dialogos.js';
import { render, subtituloCompleto } from './ui/render.js';
import { closeThemeMenu, themeMenuEl } from './ui/tema.js';
import { tx } from './i18n/index.js';
import { mostrarSugestoes } from './ui/SugestoesAvulso';
/* Ações que não gravam nada: valem para quem só vê (KAN-204). */
const SO_VER = new Set(
  'tab close contaMenu themeMenu temaConta setTheme idiomaMenu idiomaConta setIdioma contaPais salvarPaisConta groupsDlg planosDlg lerAvisoPlano copy copyLink copyHere copyFixo shareConvite shareFixo shareTimes shareVote histAbrir histBuscar histMais histModo histVoltar recarregar forgetGroup newGroup logout verSenha avisoAcao'.split(
    ' '
  )
);

function avisoPendente(pub) {
  toast(pub ? tx('comum.pendentePublico') : tx('comum.pendenteGestao'), 8000);
}
function semConexao() {
  toast(navigator.onLine ? tx('comum.conectando') : tx('comum.semInternet'));
}
function copyText(s, ta) {
  (navigator.clipboard ? navigator.clipboard.writeText(s) : Promise.reject())
    .then(() => toast(tx('comum.copiado')))
    .catch(() => {
      if (ta) {
        ta.select();
        try {
          document.execCommand('copy');
          toast(tx('comum.copiado'));
        } catch (e) {}
      } else prompt(tx('comum.copieLink'), s);
    });
}
/* KAN-266: ações que baixam um arquivo (cada toque a mais seria outro arquivo, outro evento na agenda). */
const SEM_REPETIR = new Set(['pubAgenda', 'pubAgendaGerar', 'baixarVotos']);
document.addEventListener('click', e => {
  const sub = e.target.closest('#gsub[role=button],#gname[role=button],[data-corta][role=button]');
  if (sub) {
    sub.classList.toggle('aberto');
    subtituloCompleto();
    return;
  }
  const a = e.target.closest('a.btn,a.chip');
  if (a && !a.dataset.a && (a.getAttribute('href') || '').startsWith('#')) {
    setBusy(a, true);
    setTimeout(() => setBusy(a, false), 4000);
    return;
  }
  const el = e.target.closest('[data-a]');
  if (!el || el.disabled || el.classList.contains('busy')) return;
  /* KAN-204: convidado além do limite do plano só vê; o que grava fica escondido e, se chegar aqui, é barrado. */
  if (S.route && S.route.n === 'admin' && soVer() && !SO_VER.has(el.dataset.a) && !/^avisos/.test(el.dataset.a)) {
    e.preventDefault();
    toast(tx('soVer.barrado'));
    return;
  }
  S.ultAcao = el.dataset.a;
  const f = ACT[el.dataset.a];
  if (!f) {
    /* KAN-149: ação de gestão antes de a parte de gestão chegar: carrega e toca de novo. */ if (!adm()) {
      e.preventDefault();
      setBusy(el, true);
      carregarAdmin().then(
        () => {
          setBusy(el, false);
          if (ACT[el.dataset.a]) el.click();
        },
        () => {
          setBusy(el, false);
          semConexao();
        }
      );
    }
    return;
  }
  if (el.tagName !== 'A') e.preventDefault();
  const cap = [];
  cap.close = false;
  setCAP(cap);
  let res;
  try {
    res = f(el, e);
  } catch (err) {
    console.error(err);
  } finally {
    setCAP(null);
  }
  const ps = cap.slice();
  if (res && typeof res.then === 'function') ps.push(res);
  /* KAN-266: ação que entrega algo para fora do app (baixar arquivo) termina na hora, e o botão destravava antes do
     2º toque: dois toques rápidos baixavam dois arquivos. Essas ficam em carregando pelo menos 1,5 s. */
  if (SEM_REPETIR.has(el.dataset.a)) ps.push(sleep(1500));
  if (!ps.length) {
    if (cap.close) closeDlgNow();
    return;
  }
  setBusy(el, true);
  const pub = S.route.n === 'r' || S.route.n === 'v' || S.route.n === 'a';
  let fim = false;
  const all = Promise.allSettled(ps).then(() => {
    fim = true;
  });
  /* Login não fica salvo para depois: o botão gira até a resposta (a janela do Google pode levar mais tempo). */
  const semLimite = ['login', 'signup', 'google', 'reset'].includes(el.dataset.a);
  Promise.race(semLimite ? [all] : [all, sleep(pub ? 5000 : 9000)]).then(() => {
    setBusy(el, false);
    if (cap.close) closeDlgNow();
    applyBusy();
    if (!fim) avisoPendente(pub);
  });
});
/* Tocar fora do menu de tema só fecha o menu: o mesmo toque não aciona o que está embaixo. */
let swallowClick = false;
document.addEventListener(
  'pointerdown',
  e => {
    if (themeMenuEl && !themeMenuEl.contains(e.target) && !e.target.closest('[data-a=themeMenu],[data-a=contaMenu]')) {
      closeThemeMenu();
      swallowClick = true;
      setTimeout(() => {
        swallowClick = false;
      }, 600);
    }
  },
  true
);
document.addEventListener(
  'click',
  e => {
    if (swallowClick) {
      swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
    }
  },
  true
);
document.addEventListener('keydown', e => {
  if (!themeMenuEl) return;
  const bs = [...themeMenuEl.querySelectorAll('button')],
    i = bs.indexOf(document.activeElement);
  if (e.key === 'Escape') {
    e.preventDefault();
    closeThemeMenu(true);
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus();
  } else if (e.key === 'Tab') closeThemeMenu();
});
addEventListener('resize', () => closeThemeMenu());
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'ppais') {
    adm()?.trocarPaisTelefone();
    return;
  }
  if (t.id === 'prj') {
    const b = $('#prvBox');
    if (b) b.hidden = !t.checked;
    if (t.checked) $('#prv')?.focus();
    return;
  }
  if (t.id === 'lpais') {
    S.paisNovo = t.value;
    return;
  }
  if (t.classList.contains('dp')) {
    adm()?.drawPreview();
    return;
  }
  const el = t.closest('[data-c]');
  if (!el) return;
  const v = el.value,
    c = el.dataset.c;
  if (c === 'rid') {
    S.rid = v;
    S.live = null;
  } else if (c === 'ta') {
    S.live.a = +v;
    S.live.goals = [];
    S.live.auto = false;
    if (S.live.esc) S.live.esc.a = null;
  } else if (c === 'tb') {
    S.live.b = +v;
    S.live.goals = [];
    S.live.auto = false;
    if (S.live.esc) S.live.esc.b = null;
  } else if (c === 'lim') {
    S.live.lim = +v;
    S.live.limAviso = false;
  } else if (c === 'dur') {
    S.live.dur = +v * 60;
    S.live.beeped = false;
  } else if (c === 'rank') S.rankSort = v;
  else if (c === 'rankAno') {
    S.rankAno = v;
    S.rankMes = '';
  } else if (c === 'rankMes') S.rankMes = v;
  else if (c === 'month') S.month = v;
  else if (c === 'ordemJog') adm()?.guardarOrdemJogadores(v);
  else if (c === 'vid') S.vid = v;
  else if (c === 'voter') {
    try {
      localStorage.setItem(MEK, v);
    } catch (x) {}
    if (S.myVote) S.myVote.pid = v;
    else S.myVote = { pid: v, v: {} };
  }
  render();
});
document.addEventListener('keydown', e => {
  if (
    (e.key === 'Enter' || e.key === ' ') &&
    (e.target.id === 'gsub' || e.target.id === 'gname' || e.target.hasAttribute('data-corta')) &&
    e.target.getAttribute('role') === 'button'
  ) {
    e.preventDefault();
    e.target.click();
    return;
  }
  if (e.key !== 'Enter') return;
  const id = e.target.id;
  if (['le', 'lp', 'lp2'].includes(id)) {
    e.preventDefault();
    if (S.authMode === 'signup') {
      const b = $('#sgBtn');
      if (b && !b.disabled) b.click();
      else entrarPronto()?.checkPw(true); // KAN-187: Enter com o botão desligado diz o que falta
    } else $('[data-a=login]')?.click();
  } else if (id === 'ngn') {
    e.preventDefault();
    $('[data-a=createGroup]')?.click();
  } else if (!e.isComposing && enterEnvia(e.target)) {
    /* KAN-74: em qualquer janela, Enter (ou "Ir" no teclado do celular) num campo de texto aciona o botão principal do rodapé.
     Fica de fora: área de texto, listas de escolha, caixas de marcar e a busca de nomes (#avq). */
    const b = [...document.querySelectorAll('#dlg .dlg-f .btn.primary,#dlg .dlg-f .btn.bib')].pop();
    if (b && !b.disabled && !b.classList.contains('busy')) {
      e.preventDefault();
      b.click();
    }
  }
});
function enterEnvia(t) {
  return (
    t.tagName === 'INPUT' &&
    !!t.closest('#dlg') &&
    !['checkbox', 'radio', 'button', 'submit', 'range', 'file', 'color'].includes(t.type) &&
    t.id !== 'avq'
  );
}
document.addEventListener('input', e => {
  if (e.target.id === 'plv') {
    $('#plvo').textContent = fmtL(e.target.value);
    return;
  }
  if (e.target.id === 'avq') {
    const q = normName(e.target.value);
    document.querySelectorAll('#avlist [data-n]').forEach(b => (b.hidden = q && !b.dataset.n.includes(q)));
    return;
  }
  if (e.target.id === 'anm' && $('#avsug')) {
    const q = normName(e.target.value),
      m =
        q.length < 2
          ? []
          : Object.entries(S.avul || {})
              .filter(([id, a]) => !S.jog[id] && normName(a.nome).includes(q))
              .slice(0, 5);
    mostrarSugestoes($('#avsug'), m);
    return;
  }
  if (['le', 'lp', 'lp2'].includes(e.target.id) && S.authMode === 'signup') entrarPronto()?.checkPw();
});

export { copyText, semConexao };
