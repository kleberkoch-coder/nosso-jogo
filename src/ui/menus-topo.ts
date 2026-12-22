/* Menus do topo que abrem ao tocar: o do tema (Automático, Claro, Escuro) e o do idioma (KAN-164). KAN-310
   (pelada-v135): saíram de ui/tema.js e ui/menu-conta.ts e baixam no primeiro toque, para o link do jogador abrir
   mais leve. Os dois abrem no mesmo lugar (abrirMenu, em ui/tema.js), com setas, Esc e tocar fora (eventos.js). */
import { LOCAL } from '../i18n/formatos.js';
import { tx } from '../i18n/index.js';
import { IDIOMAS } from '../i18n/idiomas';
import { THEMES, abrirMenu, effTheme, getTheme } from './tema.js';

/* Opções do menu do tema, montadas como elementos (sem HTML em texto). */
function themeOpts(): HTMLButtonElement[] {
  const t = getTheme(),
    agora = tx(effTheme() === 'dark' ? 'tema.agoraEscuro' : 'tema.agoraClaro');
  return (THEMES as string[][]).map(([k, ic, l]) => {
    const b = document.createElement('button'),
      s = document.createElement('span');
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', String(t === k));
    b.dataset.a = 'setTheme';
    b.dataset.v = k;
    s.className = 'ic';
    s.setAttribute('aria-hidden', 'true');
    s.textContent = ic!;
    b.append(s, tx(l!));
    if (k === 'auto') {
      const h = document.createElement('span');
      h.className = 'hint';
      h.textContent = agora;
      b.append(h);
    }
    return b;
  });
}
function titulo(texto: string): HTMLParagraphElement {
  const p = document.createElement('p');
  p.className = 'tm-t';
  p.setAttribute('aria-hidden', 'true');
  p.textContent = texto;
  return p;
}

export function openThemeMenu(anchor: HTMLElement) {
  abrirMenu(anchor, tx('tema.titulo'), (m: HTMLElement) => m.append(titulo(tx('tema.titulo')), ...themeOpts()));
}

/* Idioma (KAN-164): as opções abrem no mesmo lugar do menu da conta, como o tema. Cada nome aparece na própria língua. */
export function abrirMenuIdioma(anchor: HTMLElement) {
  abrirMenu(anchor, tx('conta.idioma'), (m: HTMLElement) =>
    m.append(
      titulo(tx('conta.idioma')),
      ...IDIOMAS.map(({ id, nome }) => {
        const b = document.createElement('button');
        b.setAttribute('role', 'menuitemradio');
        b.setAttribute('aria-checked', String(LOCAL === id));
        b.setAttribute('lang', id);
        b.dataset.a = 'setIdioma';
        b.dataset.v = id;
        b.textContent = nome;
        return b;
      })
    )
  );
}
