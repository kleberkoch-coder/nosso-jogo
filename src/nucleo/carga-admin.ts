/* Carrega a parte de gestão do app (src/admin.ts) na primeira vez que ela é necessária (KAN-149).
   Depois de carregada, as ações de gestão entram no mesmo mapa de botões (ACT). */
import { ACT } from '../acoes.js';
import { avisarParte } from './carga';
import { LOCAL } from '../i18n/formatos.js';
import { carregarIdioma, type Idioma } from '../i18n/idiomas';

/* Pede ao service worker para guardar a gestão neste aparelho (para abrir sem internet). */
function guardarParaOffline() {
  try {
    navigator.serviceWorker?.ready.then(r => r.active?.postMessage('gestao')).catch(() => {});
  } catch (e) {
    /* sem service worker */
  }
}

type Gestao = typeof import('../admin');
let ADM: Gestao | null = null,
  carregando: Promise<Gestao> | null = null;
const adm = () => ADM;
function carregarAdmin(): Promise<Gestao> {
  return (
    carregando ||
    (carregando = import('../admin.js')
      .then(m => {
        Object.assign(ACT as object, m.ACOES);
        ADM = m;
        guardarParaOffline();
        /* KAN-164: em outro idioma, os textos da gestão chegam junto (sem eles, vale o português). */
        return LOCAL === 'pt-BR'
          ? m
          : carregarIdioma(LOCAL as Idioma, ['gestao']).then(
              () => m,
              () => m
            );
      })
      .catch(e => {
        carregando = null;
        avisarParte('gestao', e); // KAN-263
        throw e;
      }))
  );
}

export { adm, carregarAdmin };
