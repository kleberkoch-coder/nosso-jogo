/* KAN-327 (pelada-v133): o que foi recusado, para o coletor de falhas (dominio/falhas.ts) dizer mais que
   "permission-denied". Regra pura, testada em testes/regras/recusa.test.mjs.
   - Caminho mascarado: os nomes das coleções ficam; os identificadores (grupo, jogador, conta, rodada comum) viram "*".
     Ficam só os nomes fixos de documentos (caixa, contatos, limites...) e o código da rodada fixa (f-AAAA-MM-DD-HHMM),
     que é só uma data e um horário.
   - Pista da presença: o que as regras do Firebase conferem antes de aceitar a resposta do link (rodada criada ou não,
     lista fechada, chave do jogo fixo na lista do grupo, jogador no elenco), sem nada pessoal. */

const DOC_FIXO = new Set(['caixa', 'contatos', 'convite', 'ratings', 'afast', 'avisos', 'avulsos', 'vagas', 'planos']);
const FIXA = /^f-(\d{4})-(\d{2})-(\d{2})-(\d{4})$/;

export function caminhoMascarado(p: unknown): string {
  return String(p == null ? '' : p)
    .split('/')
    .filter(Boolean)
    .slice(0, 8)
    .map((s, i) => (i % 2 === 0 ? (/^[A-Za-z]{1,30}$/.test(s) ? s : '?') : DOC_FIXO.has(s) || FIXA.test(s) ? s : '*'))
    .join('/');
}

/* Os caminhos de uma gravação: um só (set, patch, del) ou os de um lote, sem repetir, no máximo 3. */
export function caminhosDaGravacao(brutos: unknown): string {
  const l = Array.isArray(brutos) ? brutos : [brutos];
  const u = [...new Set(l.map(caminhoMascarado).filter(Boolean))];
  return u.slice(0, 3).join(', ') + (u.length > 3 ? ' +' + (u.length - 3) : '');
}

/* Dia da semana (1 = segunda, 7 = domingo) e horário da rodada fixa, como a função fixoDoGrupo das regras. */
export function chaveDoFixo(rid: string): string | null {
  const m = FIXA.exec(rid || '');
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return (d.getUTCDay() || 7) + '-' + m[4];
}

type Rod = { locked?: unknown; cancelada?: unknown } | null | undefined;
export type Contexto = {
  rod: Record<string, Rod>;
  app: { freq?: unknown; ativo?: unknown; bloq?: unknown; cfg?: object } | null;
  jog: Record<string, unknown>;
  logado: boolean;
  acao?: string;
};

const PRESENCA = /^grupos\/[^/]+\/rodadas\/([^/]+)\/presencas\/([^/]+)$/;

/* Pistas da presença recusada: só o que ajuda a achar a regra que barrou. */
export function pistaDaPresenca(rid: string, pid: string, c: Contexto): string[] {
  const out: string[] = [],
    r = c.rod[rid],
    a = c.app || {};
  if (a.ativo === false) out.push('grupo inativo');
  if (a.bloq) out.push('grupo bloqueado');
  if (r) out.push(r.cancelada ? 'rodada cancelada' : r.locked ? 'lista fechada' : 'rodada criada');
  else {
    out.push('rodada sem documento');
    const k = chaveDoFixo(rid),
      ch = a.cfg && (a.cfg as { fixosChave?: unknown }).fixosChave;
    if (k) {
      const lista = Array.isArray(ch) ? ch.map(String) : null;
      out.push(
        'chave ' +
          k +
          (lista == null
            ? ' (grupo sem lista)'
            : lista.includes(k)
              ? ' na lista'
              : ' fora da lista [' + lista.slice(0, 6).join(' ') + ']')
      );
      if (a.freq === 'esporadico') out.push('grupo esporádico');
    }
  }
  out.push(c.jog[pid] ? 'no elenco' : 'fora do elenco');
  return out;
}

/* O texto que vai junto do código do erro: caminho mascarado, pistas, ação do botão e se havia login. */
export function detalheDaRecusa(brutos: unknown, c: Contexto): string {
  const l = (Array.isArray(brutos) ? brutos : [brutos]).map(x => String(x == null ? '' : x));
  const partes = [caminhosDaGravacao(l)];
  const pres = l.map(p => PRESENCA.exec(p)).find(Boolean);
  if (pres) partes.push(...pistaDaPresenca(pres[1]!, pres[2]!, c));
  if (c.acao && /^[A-Za-z0-9]{1,30}$/.test(c.acao)) partes.push('ação ' + c.acao);
  if (!c.logado) partes.push('sem login');
  return partes.filter(Boolean).join(' · ');
}
