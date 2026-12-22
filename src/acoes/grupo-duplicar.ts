/* Ações de grupo: duplicar e o que criar e duplicar dividem (limite de grupos por conta, KAN-89, e a gravação do grupo
   novo com o contador da conta). KAN-311 (pelada-v135): saíram de acoes/grupo-lote.ts, para ele ficar abaixo de 400
   linhas. Fazem parte de ACT pela parte de gestão (src/admin.ts). */
import { CAIXA_K, cfg, ptipo } from '../dominio/caixa.js';
import { chavesFixos, dupName, freq, gname, lvl, players } from '../dominio/grupo.js';
import { tp, tx } from '../i18n/index.js';
import * as banco from '../nucleo/backend.js';
import { gruposEsgotados, limite } from '../dominio/limites.ts';
import { temRecurso } from '../dominio/planos';
import { minhaSituacao } from '../nucleo/plano';
import { avisoLimiteGrupos } from './plano';
import { S, clean } from '../nucleo/estado';
import { $, cl, toast } from '../nucleo/util.js';
import { upMyGroup } from '../rotas';
import { closeDlg, val } from '../ui/dialogos.js';
import { janelaDuplicar } from '../ui/JanelasGrupo';

type Obj = Record<string, any>;
type El = HTMLElement & { dataset: DOMStringMap };
type Campo = HTMLInputElement | null;
/* O banco é JavaScript sem tipos e é trocado ao iniciar (setB): lido na hora. */
const B = (): Obj => (banco as unknown as Obj).B;
const op = (banco as unknown as Obj).op;
const st = (): Obj => S as unknown as Obj;
const conta = (): Obj => S.user as unknown as Obj;
const erroDup = (t: string) => (($('#dgErr') as HTMLElement).textContent = t);

/* Limite de grupos por conta (KAN-89): confere antes de criar. Sem sinal, deixa a decisão para o Firebase. */
async function limiteGrupos() {
  try {
    const [c, f] = await Promise.all([B().get('contas/' + conta().uid), B().get('sistema/limites')]);
    return { cheio: gruposEsgotados(c, f), n: limite(f, 'gruposPorConta') };
  } catch (e) {
    return { cheio: false, n: limite(null, 'gruposPorConta') };
  }
}
/* Mostra a mensagem no formulário, rolando até ela (o botão Criar fica no fim do formulário). */
function avisoGrupos(sel: string, n: number) {
  const m = tp('limite.grupos', n),
    e = $(sel) as HTMLElement | null;
  if (e) {
    e.textContent = m;
    e.scrollIntoView({ block: 'center' });
  } else toast(m);
}
/* Cria o grupo (já com as chaves dos jogos fixos, KAN-199) e +1 no contador da conta: ou entram os dois, ou nenhum. */
const gravarGrupo = (gid: string, o: Obj) =>
  B().lote([
    { tipo: 'set', p: 'grupos/' + gid, o: { ...o, cfg: { ...o.cfg, fixosChave: chavesFixos(o.freq, o.cfg.fixos) } } },
    { tipo: 'patch', p: 'contas/' + conta().uid, o: { ng: op.somar(1), ult: gid, ativos: op.uniao([gid]) } },
  ]);

export const acoes: Record<string, (el: El) => unknown> = {
  dupGroup: () => {
    if (avisoLimiteGrupos()) return;
    janelaDuplicar(gname());
    setTimeout(() => {
      const i = $('#dgn') as Campo;
      i && (i.focus(), i.select());
    }, 50);
  },
  doDupGroup: async () => {
    const name = val('dgn');
    erroDup('');
    if (name.length < 2) {
      erroDup(tx('admgrupo.semNome'));
      return;
    }
    if (dupName(name, null)) {
      erroDup(tx('admgrupo.nomeRepetido'));
      return;
    }
    const lg = await limiteGrupos();
    if (lg.cheio) {
      avisoGrupos('#dgErr', lg.n);
      return;
    }
    const withEl = ($('#dgel') as HTMLInputElement).checked,
      a = st().app,
      gid: string = B().newId(),
      uid: string = conta().uid,
      now = Date.now(),
      base = 'grupos/' + gid,
      nc = cl(a.cfg) || {},
      c0 = cfg();
    CAIXA_K.forEach((k: string) => delete nc[k]);
    // KAN-119: o grupo novo segue o plano da conta: sem a lista de espera, o controle de vagas não vai junto.
    const sit = minhaSituacao();
    if (!temRecurso(sit, 'listaEspera')) delete nc.vagasCtrl;
    try {
      await gravarGrupo(
        gid,
        clean({
          name,
          sport: a.sport || 'futebol',
          sportName: a.sportName || '',
          freq: freq(),
          posx: a.posx || [],
          ativo: true,
          cfg: nc,
          owner: uid,
          createdAt: now,
          origem: S.gid,
        })
      );
      await B().set(
        base + '/membros/' + uid,
        Object.assign({ uid, email: conta().email, role: 'owner', at: now }, conta().via ? { via: conta().via } : {})
      );
      const pcN = { mensal: c0.mensal, diaria: c0.diaria, pix: c0.pix, tipos: {} as Obj };
      if (withEl)
        players().forEach((p: Obj) => {
          pcN.tipos[p.id] = ptipo(p.id);
        });
      if (temRecurso(sit, 'caixa')) await B().set(base + '/privado/caixa', clean(pcN));
      if (withEl) {
        const keep = new Set<string>(
          players()
            .map((p: Obj) => p.id)
            .concat(Object.keys(S.avul || {}))
        );
        const ps: Promise<unknown>[] = [];
        players().forEach((p: Obj) => {
          const d: Obj = Object.assign({}, st().jog[p.id], { criado: now });
          delete d.tipo;
          ps.push(B().set(base + '/jogadores/' + p.id, clean(d)));
        });
        Object.entries(S.avul || {}).forEach(([id, x]) =>
          ps.push(B().set(base + '/avulsos/' + id, clean(Object.assign({}, x, { criado: now }))))
        );
        const R: Obj = cl(S.rat) || {},
          nv: Obj = {};
        keep.forEach(id => {
          nv[id] = lvl(id);
        });
        ps.push(
          B().set(base + '/privado/ratings', {
            nivel: nv,
            stars: {},
            sep: (R.sep || []).filter(([x, y]: string[]) => keep.has(x!) && keep.has(y!)),
          })
        );
        const C: Obj = {};
        Object.entries(S.cont || {}).forEach(([id, c]) => {
          if (keep.has(id)) C[id] = c;
        });
        if (Object.keys(C).length) ps.push(B().set(base + '/privado/contatos', C));
        await Promise.all(ps);
      }
      await upMyGroup(gid, {
        name,
        role: 'owner',
        sport: a.sport || 'futebol',
        sportName: a.sportName || '',
        ativo: true,
        criado: now,
      });
      closeDlg();
      toast(tx('admgrupo.duplicado'));
      location.hash = '#/g/' + gid;
    } catch (e) {
      console.error(e);
      if (
        (e as Obj)?.code === 'permission-denied' &&
        !(await B()
          .get('grupos/' + gid)
          .catch(() => null))
      )
        avisoGrupos('#dgErr', lg.n);
      else toast(tx('admgrupo.dupFalhou'));
    }
  },
};

export { avisoGrupos, gravarGrupo, limiteGrupos };
