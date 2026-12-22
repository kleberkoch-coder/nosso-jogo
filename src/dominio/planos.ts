/* Planos (KAN-115) e área administrativa do portal (KAN-116). Regras puras: não leem o estado do app.
   - O plano é por conta do organizador (decisão de 13/10/2026) e vale para todos os grupos dela.
   - O catálogo fica no Firebase (sistema/planos) e muda sem versão nova; sem ele, valem os planos padrão abaixo.
   - O app pergunta "a conta tem o recurso X?", nunca "é o plano A?". Os limites passam a valer na KAN-119. */

export type Plano = { nome: string; grupos: number | null; admins: number | null; recursos: string[] };
export type Catalogo = Record<string, Plano>;
export type Conta =
  | {
      plano?: string;
      planoAte?: number | null;
      acesso?: number;
      email?: string;
      criada?: number;
      ng?: number;
      teste?: number;
    }
  | null
  | undefined;

const BASICO = ['presenca', 'sorteio', 'placar', 'rankingMes'];
const PLANO_A = BASICO.concat([
  'caixa',
  'votacao',
  'rankingAnual',
  'historico',
  'listaEspera',
  'cobrarPendentes',
  'campeonato',
  'cards',
]);
export const PLANOS_PADRAO: Catalogo = {
  gratis: { nome: 'Grátis', grupos: 1, admins: 1, recursos: BASICO },
  A: { nome: 'Plano A', grupos: 3, admins: 2, recursos: PLANO_A },
  B: { nome: 'Plano B', grupos: null, admins: 5, recursos: PLANO_A.concat(['iaCards', 'iaRelatorios', 'painelCaixa']) },
};

/* Quem administra o portal: decidido só nas regras do Firebase (adminPortal(), lista de identificadores de contas Google).
   O portal fica num site separado (src/portal/) e não tem nenhum botão no app dos clientes. */

const limiteOk = (v: unknown) => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0);
function planoValido(p: any): p is Plano {
  return (
    !!p &&
    typeof p.nome === 'string' &&
    limiteOk(p.grupos) &&
    limiteOk(p.admins) &&
    Array.isArray(p.recursos) &&
    p.recursos.every((r: unknown) => typeof r === 'string')
  );
}
/* Catálogo vindo do Firebase ({planos: {id: Plano}}). Planos inválidos são ignorados; o Grátis sempre existe. */
export function catalogo(doc: { planos?: Record<string, unknown> } | null | undefined): Catalogo {
  const c: Catalogo = {};
  Object.entries((doc && doc.planos) || {}).forEach(([id, p]) => {
    if (planoValido(p)) c[id] = p;
  });
  if (!Object.keys(c).length) return PLANOS_PADRAO;
  if (!c.gratis) c.gratis = PLANOS_PADRAO.gratis;
  return c;
}

/* Plano em vigor de uma conta: sem plano gravado, plano que não existe no catálogo ou com validade vencida → Grátis. */
export function planoDaConta(conta: Conta, cat: Catalogo, agora: number) {
  const id = conta && conta.plano && cat[conta.plano] ? conta.plano : 'gratis';
  const ate = conta && typeof conta.planoAte === 'number' ? conta.planoAte : null;
  const vencido = id !== 'gratis' && ate !== null && ate < agora;
  const efetivo = vencido ? 'gratis' : id;
  return {
    id: efetivo,
    plano: cat[efetivo] || PLANOS_PADRAO.gratis,
    ate: vencido ? null : ate,
    vencido,
    contratado: id,
  };
}
export const temRecurso = (p: { plano: Plano }, r: string) => p.plano.recursos.includes(r);

/* ---------- Área administrativa (KAN-116) ---------- */
export type Grupo = { owner?: string; name?: string; ativo?: boolean; createdAt?: number };
export type Cliente = {
  uid: string;
  email: string;
  plano: string;
  planoNome: string;
  ate: number | null;
  vencido: boolean;
  gruposAtivos: number;
  gruposInativos: number;
  nomesGrupos: string[];
  acesso: number | null;
  criada: number | null;
  ultimaRodada: string | null;
  teste: number | null; // início do teste grátis (KAN-119)
};
const DIA = 864e5;

/* Junta as fichas de conta, os grupos (pelo dono) e a última rodada gravada de cada grupo numa lista de clientes. */
export function montarClientes(
  contas: Record<string, Conta>,
  grupos: Record<string, Grupo>,
  emails: Record<string, string>,
  ultimaRodada: Record<string, string | null>,
  cat: Catalogo,
  agora: number
): Cliente[] {
  const uids = new Set(Object.keys(contas));
  Object.values(grupos).forEach(g => {
    if (g && g.owner) uids.add(g.owner);
  });
  return [...uids]
    .map(uid => {
      const c = contas[uid] || null,
        p = planoDaConta(c, cat, agora);
      const meus = Object.entries(grupos).filter(([, g]) => g && g.owner === uid);
      const datas = meus
        .map(([gid]) => ultimaRodada[gid])
        .filter((d): d is string => !!d)
        .sort();
      return {
        uid,
        email: (c && c.email) || emails[uid] || '',
        plano: p.id,
        planoNome: p.plano.nome,
        ate: p.ate,
        vencido: p.vencido,
        gruposAtivos: meus.filter(([, g]) => g.ativo !== false).length,
        gruposInativos: meus.filter(([, g]) => g.ativo === false).length,
        nomesGrupos: meus.map(([, g]) => g.name || ''),
        acesso: (c && c.acesso) || null,
        criada: (c && c.criada) || null,
        ultimaRodada: datas.length ? datas[datas.length - 1] : null,
        teste: c && typeof (c as { teste?: unknown }).teste === 'number' ? (c as { teste: number }).teste : null,
      };
    })
    .sort((a, b) => (b.acesso || 0) - (a.acesso || 0) || a.email.localeCompare(b.email));
}

export type Filtro = 'todos' | 'semAcesso30' | 'vence7' | `plano:${string}`;
export function filtrarClientes(cs: Cliente[], filtro: Filtro, busca: string, agora: number): Cliente[] {
  const q = (busca || '').trim().toLowerCase();
  return cs.filter(c => {
    if (q && !c.email.toLowerCase().includes(q) && !c.nomesGrupos.some(n => n.toLowerCase().includes(q))) return false;
    if (filtro === 'semAcesso30') return !c.acesso || agora - c.acesso > 30 * DIA;
    if (filtro === 'vence7') return c.ate !== null && c.ate >= agora && c.ate - agora <= 7 * DIA;
    if (filtro.startsWith('plano:')) return c.plano === filtro.slice(6);
    return true;
  });
}
export function resumoPorPlano(cs: Cliente[]): Record<string, number> {
  const r: Record<string, number> = {};
  cs.forEach(c => {
    r[c.plano] = (r[c.plano] || 0) + 1;
  });
  return r;
}

/* ---------- Planos no app (KAN-119, pelada-v70) ----------
   Decisões do Kleber (27 e 28/10/2026):
   - Teste grátis: 14 dias de Plano A, uma vez por conta, pelo botão "Testar grátis" (contas/{uid}.teste = início).
   - Transição: todas as contas têm o Plano A até sistema/planos.transicaoAte (30 dias depois do Merge da v70).
   - Sem pagamento ainda: "Contratação em breve"; o plano pago só é gravado pelo portal.
   As regras do Firebase repetem estas contas (firestore.rules, planoPago e limiteGruposPlano). */
export const TESTE_DIAS = 14;
export const AVISO_DIAS = 3;
/* Fim da transição se o Firebase não tiver outra data: fim do dia 28/11/2026 em Brasília (30 dias depois do Merge). */
export const TRANSICAO_PADRAO = Date.UTC(2026, 10, 29, 3);

export type ContaPlano = { plano?: string; planoAte?: number | null; teste?: number } | null | undefined;
export type Origem = 'pago' | 'teste' | 'transicao' | 'gratis';
export type Situacao = {
  id: string;
  plano: Plano;
  origem: Origem;
  ate: number | null; // quando este plano deixa de valer (null: sem data)
  podeTestar: boolean;
  testou: boolean;
};

export function transicaoAte(cfg: { transicaoAte?: unknown } | null | undefined): number {
  const v = cfg && cfg.transicaoAte;
  return typeof v === 'number' && Number.isFinite(v) ? v : TRANSICAO_PADRAO;
}
export const fimDoTeste = (inicio: number) => inicio + TESTE_DIAS * DIA;
/* KAN-211: o plano deixa de valer no instante "ate" (a transição, na virada de 28 para 29/11 em Brasília).
   Os avisos mostram o último dia que ainda vale: o dia do instante logo antes do fim ("Até 28/11/2026"). */
export function ultimoDia(ate: number): number;
export function ultimoDia(ate: number | null): number | null;
export function ultimoDia(ate: number | null): number | null {
  return ate == null ? null : ate - 1;
}

/* Plano em vigor de uma conta: o pago (portal) vale primeiro; sem ele, o teste ou a transição dão o Plano A
   até a data mais distante das duas; sem nada disso, Grátis. */
export function situacao(conta: ContaPlano, cat: Catalogo, agora: number, transicao: number): Situacao {
  const pago = planoDaConta(conta, cat, agora);
  const testou = !!(conta && typeof conta.teste === 'number');
  if (pago.id !== 'gratis')
    return { id: pago.id, plano: pago.plano, origem: 'pago', ate: pago.ate, podeTestar: false, testou };
  const fimTeste = testou ? fimDoTeste((conta as { teste: number }).teste) : 0;
  const candidatos: [Origem, number][] = [];
  if (fimTeste > agora) candidatos.push(['teste', fimTeste]);
  if (transicao > agora) candidatos.push(['transicao', transicao]);
  if (candidatos.length) {
    const [origem, ate] = candidatos.sort((a, b) => b[1] - a[1])[0];
    return { id: 'A', plano: cat.A || PLANOS_PADRAO.A, origem, ate, podeTestar: false, testou };
  }
  return { id: 'gratis', plano: cat.gratis, origem: 'gratis', ate: null, podeTestar: !testou, testou };
}

/* Espelho no documento do grupo (pl): os administradores convidados e o link não leem a ficha do organizador.
   É só para a tela; quem garante são as regras do Firebase, que leem a ficha de verdade. */
export type Espelho = { id: string; ate: number | null; o: Origem; t: boolean };
export const espelho = (s: Situacao): Espelho => ({ id: s.id, ate: s.ate, o: s.origem, t: s.testou });
export const mesmoEspelho = (a: Partial<Espelho> | null | undefined, b: Espelho) =>
  !!a && a.id === b.id && (a.ate ?? null) === b.ate && a.o === b.o && !!a.t === b.t;
export function situacaoDoEspelho(e: Partial<Espelho> | null | undefined, cat: Catalogo, agora: number): Situacao {
  const id = e && e.id && cat[e.id] ? e.id : 'gratis',
    ate = e && typeof e.ate === 'number' ? e.ate : null,
    venceu = id !== 'gratis' && ate !== null && ate <= agora,
    t = !!(e && e.t);
  if (venceu || id === 'gratis')
    return { id: 'gratis', plano: cat.gratis, origem: 'gratis', ate: null, podeTestar: !t, testou: t };
  return { id, plano: cat[id], origem: (e && e.o) || 'pago', ate, podeTestar: false, testou: t };
}

/* Aviso de que o plano vai acabar: AVISO_DIAS antes do fim do teste, da transição ou do plano pago com data. */
export function diasParaAcabar(s: Situacao, agora: number): number | null {
  if (s.id === 'gratis' || s.ate === null) return null;
  /* KAN-211: dias do calendário até o último dia que vale (0 = acaba hoje), no relógio do aparelho. */
  const dia = (t: number) => {
    const x = new Date(t);
    return Math.round(Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / DIA);
  };
  const d = dia(ultimoDia(s.ate)) - dia(agora);
  return d <= AVISO_DIAS ? Math.max(d, 0) : null;
}

/* Grupos ativos que o plano permite (null: sem limite do plano; o limite contra abuso continua valendo). */
export const limiteDeGrupos = (s: Situacao): number | null => s.plano.grupos;
export function gruposAcima(ativos: number, s: Situacao): number {
  const n = limiteDeGrupos(s);
  return n === null ? 0 : Math.max(0, ativos - n);
}
/* Plano com o recurso, para o convite do cadeado ("Votação faz parte do Plano A"): o primeiro do catálogo que tem. */
export function planoComRecurso(cat: Catalogo, r: string): string | null {
  const id = Object.keys(cat).find(k => k !== 'gratis' && cat[k].recursos.includes(r));
  return id ? cat[id].nome : null;
}

/* ---------- Administradores convidados por plano (KAN-204, pelada-v71) ----------
   O grupo guarda os convidados na ordem de entrada (grupos/{gid}.adms). Os primeiros, até o limite do plano
   do organizador (Grátis 1, A 2, B 5), editam; os mais novos só veem. Sem a lista (grupo de antes da v71), todos editam.
   As regras do Firebase repetem a conta (adminAtivo, dentroDoLimite). */
export function soVe(uid: string, adms: string[] | null | undefined, limite: number | null): boolean {
  if (!Array.isArray(adms)) return false;
  const i = adms.indexOf(uid);
  if (i < 0) return true;
  return limite !== null && i >= limite;
}
export const conviteCheio = (adms: string[] | null | undefined, limite: number | null) =>
  limite !== null && Array.isArray(adms) && adms.length >= limite;
/* Lista certa: os convidados que existem, na ordem em que entraram. */
type MembroLista = { role?: string; at?: number };
export function listaDeConvidados(membros: Record<string, MembroLista> | null | undefined): string[] {
  return Object.entries(membros || {})
    .filter(([, m]) => m && m.role !== 'owner')
    .sort((a, b) => (a[1].at || 0) - (b[1].at || 0) || a[0].localeCompare(b[0]))
    .map(([u]) => u);
}
export const mesmaLista = (a: unknown, b: string[]) =>
  Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

/* ---------- Ficha do cliente no portal (KAN-117, pelada-v99) ----------
   Decisões do Kleber (06/11/2026): mudar o plano com validade opcional, dar cortesia, estender o teste e guardar o
   histórico; cada plano dado pelo portal tem um motivo, para a conversa da cobrança depois. Bloquear conta fica para a
   2ª entrega. "Teste estendido" é um plano com validade e o motivo "teste" (o teste de 14 dias do app não muda). */
export const MOTIVOS = ['pago', 'cortesia', 'parceria', 'teste'] as const;
export type Motivo = (typeof MOTIVOS)[number];
export type Mudanca = { plano: string; ate: number | null; motivo: Motivo | null };
/* A validade escolhida num dia vale até o fim desse dia em Brasília (como a transição: 28/11 vale o dia 28 inteiro). */
export function fimDoDia(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]! + 1, 3) : null;
}
/* Dia (AAAA-MM-DD, em Brasília) que aparece no campo de validade para um "ate" gravado. */
export function diaDaValidade(ate: number | null | undefined): string {
  if (ate == null) return '';
  const d = new Date(ate - 1 - 3 * 36e5);
  return d.toISOString().slice(0, 10);
}
/* Confere a mudança antes de gravar: plano do catálogo; plano pago pede motivo; validade, se houver, no futuro.
   Devolve a chave do texto do erro, ou null. */
export function erroDaMudanca(m: Mudanca, cat: Catalogo, agora: number): string | null {
  if (!cat[m.plano]) return 'ficha.erroPlano';
  if (m.plano !== 'gratis' && !m.motivo) return 'ficha.erroMotivo';
  if (m.motivo && !MOTIVOS.includes(m.motivo)) return 'ficha.erroMotivo';
  if (m.plano !== 'gratis' && m.ate != null && m.ate <= agora) return 'ficha.erroValidade';
  return null;
}
/* Campos gravados na ficha da conta: Grátis limpa a validade e o motivo. */
export function camposDaMudanca(m: Mudanca, obs: string): Record<string, unknown> {
  const g = m.plano === 'gratis';
  return { plano: m.plano, planoAte: g ? null : m.ate, motivo: g ? null : m.motivo, obs: obs.trim().slice(0, 200) };
}
/* O que a conta tinha antes (para o histórico). */
export function mudancaAtual(
  c: { plano?: string; planoAte?: number | null; motivo?: unknown } | null | undefined
): Mudanca {
  const motivo = c && MOTIVOS.includes(c.motivo as Motivo) ? (c.motivo as Motivo) : null;
  return { plano: (c && c.plano) || 'gratis', ate: c && typeof c.planoAte === 'number' ? c.planoAte : null, motivo };
}
export const mesmaMudanca = (a: Mudanca, b: Mudanca) => a.plano === b.plano && a.ate === b.ate && a.motivo === b.motivo;

/* KAN-328: o plano da conta só é conhecido depois que a ficha da conta e a configuração dos planos chegaram. Antes
   disso, a conta parece Grátis; quem confere o limite de grupos espera (as regras do Firebase decidem de verdade). */
export const planoConhecido = (loaded: Record<string, boolean | undefined> | null | undefined): boolean =>
  !!(loaded && loaded.conta && loaded.planosCfg);
