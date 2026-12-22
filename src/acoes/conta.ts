/* Ações: Conta, login, tema e diálogos gerais. Fazem parte de ACT (src/acoes.js). Em TypeScript desde a pelada-v135
   (KAN-310: os menus do tema e do idioma baixam no primeiro toque, ui/menus-topo.ts). */
import { tx } from '../i18n/index.js';
import { copyText } from '../eventos.js';
import { S } from '../nucleo/estado';
import { $, toast } from '../nucleo/util.js';
import { closeDlg, naoConfirmar, responder } from '../ui/dialogos.js';
import { render } from '../ui/render.js';
import * as tema from '../ui/tema.js';
import { TEMA_K, applyTheme, closeThemeMenu } from '../ui/tema.js';
import { ACT } from '../acoes.js';
import { abrirMenuConta } from '../ui/menu-conta.ts';
import { trocarIdioma } from '../nucleo/idioma';
import type { Idioma } from '../i18n/idiomas';

type El = HTMLElement & { dataset: DOMStringMap };
/* themeMenuEl e themeAnchor mudam dentro de ui/tema.js: lidos na hora, pelo módulo. */
const aberto = (el: El) => {
  const t = tema as unknown as { themeMenuEl: HTMLElement | null; themeAnchor: HTMLElement | null };
  return !!t.themeMenuEl && t.themeAnchor === el;
};
/* Menus do tema e do idioma: baixam no primeiro toque. */
const menus = () =>
  import('../ui/menus-topo').catch(e => {
    toast(tx('comum.naoCarregouTitulo') + '. ' + tx('comum.naoCarregou'));
    throw e;
  });
const temaEm = (b: HTMLElement | null) => b && menus().then(m => m.openThemeMenu(b));
const idiomaEm = (b: HTMLElement | null) => b && menus().then(m => m.abrirMenuIdioma(b));
const botaoConta = () => $('#topright [data-a=contaMenu]') as HTMLElement | null;

/* Sair (KAN-80) baixa só quando tocado (acoes/sair.ts, KAN-274): o link do jogador nunca sai de conta. */
const sairDaConta = (destino: string, el: El) => import('./sair').then(m => m.sairDaConta(destino, el));
const acoes: Record<string, (el: El) => unknown> = {
  tab: el => {
    S.tab = el.dataset.v as string;
    render();
    window.scrollTo(0, 0);
  },
  /* Menu da conta (KAN-166): abre e fecha como o do tema. */
  contaMenu: el => {
    if (aberto(el)) return void closeThemeMenu(true);
    return abrirMenuConta(el);
  },
  /* Tema pelo menu da conta (KAN-169): abre as três opções no mesmo lugar do menu da conta. */
  temaConta: () => temaEm(botaoConta()),
  /* Idioma pelo menu da conta (KAN-164): português, inglês ou espanhol, de cada pessoa. */
  /* Sem conta (apresentação, entrar, link): o botão 🌐 do topo abre as mesmas opções. */
  idiomaMenu: el => {
    if (aberto(el)) return void closeThemeMenu(true);
    return idiomaEm(el);
  },
  idiomaConta: () => idiomaEm(botaoConta()),
  setIdioma: el => {
    closeThemeMenu(true);
    return trocarIdioma(el.dataset.v as Idioma, render);
  },
  themeMenu: el => {
    if (aberto(el)) return void closeThemeMenu(true);
    return temaEm(el);
  },
  setTheme: el => {
    const t = el.dataset.v as string;
    try {
      if (t === 'auto') localStorage.removeItem(TEMA_K);
      else localStorage.setItem(TEMA_K, t);
    } catch (e) {}
    const fromMenu = !!el.closest('.theme-menu');
    closeThemeMenu(fromMenu);
    applyTheme();
    render();
  },
  close: closeDlg,
  /* Janela de confirmação do app (KAN-128) */
  confSim: () => responder('sim', ACT),
  confOutro: () => responder('nao', ACT),
  confNao: () => naoConfirmar(),
  copy: () => {
    const t = $('#shtxt') as HTMLTextAreaElement;
    copyText(t.value, t);
  },
  /* Sair (KAN-80): confere se ficou algo sem enviar, desconecta, apaga os dados do grupo guardados neste aparelho e recarrega. */
  logout: el => sairDaConta('#/', el),
  invSwitch: el => sairDaConta(location.hash, el),
};

export { acoes, sairDaConta };
