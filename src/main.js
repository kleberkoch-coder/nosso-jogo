/* Ponto de partida do Nosso Jogo.
   A ordem dos imports segue a ordem original do código: utilidades, regras de negócio, telas, ações e, por último, a inicialização. */
import './estilos/app.css';
import './nucleo/util.js';
import './nucleo/links.js';
import './dominio/esportes.js';
import './ui/tema.js';
import './dominio/rodadas.js';
import './nucleo/backend.js';
import './nucleo/estado.js';
import './dominio/caixa.js';
import './dominio/grupo.js';
import './nucleo/edicoes.js';
import './ui/render.js';
import './telas/publico-rodada.js';
import './ui/dialogos.js';
import './acoes.js';
import './eventos.js';
import './rotas';
import './pwa.js';
import { S } from './nucleo/estado.js';
import { boot } from './inicio.js';
import { ligarColetor } from './nucleo/falhas';
import { ligarVigia } from './nucleo/conexao';

/* Em modo demonstração (sem Firebase), o estado fica visível para os testes automáticos. */
// Também nos testes contra o emulador do Firebase (KAN-170), que nunca usam os dados reais.
if (!(window.FIREBASE_CONFIG || {}).apiKey || window.FIREBASE_EMULADOR) window.S = S;

/* KAN-239: coletor de falhas no uso (só o portal lê). */
ligarColetor();
/* KAN-276 e KAN-277: vigia da conexão (comprovante do App Check e cópia local do banco). */
ligarVigia();
/* KAN-313: registro do uso do dia (só o portal lê). KAN-310 (pelada-v135): baixa logo depois do ponto de partida, fora
   do caminho da primeira tela (a 1ª gravação do dia só sai segundos depois); sem internet, fica para a próxima visita. */
import('./nucleo/uso').then(
  m => m.ligarUso(),
  () => {}
);
boot();
