/* Monta o site na pasta dist/: junta os módulos de src/ num único index.html (CSS e código embutidos)
   e copia os arquivos fixos de site/ (service worker, manifesto e ícones).
   Uso: npm run build */
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT = 'dist';
const LEGIVEL = 'montagem-legivel'; // cópia sem compactar, para os agentes (vai para app/index.html no projeto)
const t0 = Date.now();
/* Versão do app: vem do VERSION do site/sw.js (fonte única) e aparece nas telas (pelada-v19). */
const VERSAO = (/VERSION\s*=\s*'([^']+)'/.exec(fs.readFileSync('site/sw.js', 'utf8')) || [])[1];
if (!VERSAO) throw new Error('Não achei o VERSION em site/sw.js.');
/* Publicado (minify): módulos com divisão de código (KAN-149). O ponto de partida vai embutido no index.html;
   o código comum vai em chunks/ e a parte de gestão (src/admin.ts) só baixa quando alguém entra com conta.
   Os nomes levam um código do conteúdo: versão nova = arquivo novo, sem misturar com cópia antiga guardada no celular.
   Cópia legível: um arquivo só, para os agentes lerem. */
/* KAN-217: estilos das partes sob demanda (src/estilos/<parte>.css importados com `with { type: 'text' }`) entram
   como texto no pedaço da própria parte, já compactados. */
const cssComoTexto = minify => ({
  name: 'css-como-texto',
  setup(b) {
    b.onLoad({ filter: /\.css$/ }, async a => {
      if (!a.with || a.with.type !== 'text') return undefined;
      const r = await esbuild.transform(fs.readFileSync(a.path, 'utf8'), { loader: 'css', minify });
      return { contents: r.code, loader: 'text' };
    });
  },
});
/* pelada-v119 (KAN-274): menos pedaços. O esbuild cria um pedaço para cada combinação de partes que divide um código;
   cada pedaço a mais custa cabeçalho e perde compressão. Para juntar:
   - toda parte carregada com import() importa também o que o ponto de partida (src/main.js) importa: o código do link
     fica num pedaço só (mais o que vai embutido no index.html);
   - toda parte carregada a partir da gestão, e que o link nunca carrega, importa também src/admin.ts: o código que a
     gestão divide com as partes fica num pedaço só.
   As listas saem de uma primeira montagem (sem minificar). Os imports a mais não mudam o que roda: esses módulos já
   rodaram antes de qualquer parte abrir. */
const ADMIN = 'src/admin.ts';
const juntar = j => ({
  name: 'juntar-pedacos',
  setup(b) {
    b.onLoad({ filter: /\.(js|ts|tsx)$/ }, a => {
      const f = path.relative('.', a.path).split(path.sep).join('/');
      if (!j.partes.has(f)) return undefined;
      const imp = alvo => {
        const r = path.relative(path.dirname(a.path), path.resolve(alvo)).split(path.sep).join('/');
        return `import ${JSON.stringify(r.startsWith('.') ? r : './' + r)};\n`;
      };
      const extra = [...j.doInicio, ...(j.daGestao.has(f) ? [ADMIN] : [])].map(imp).join('');
      return { contents: extra + fs.readFileSync(a.path, 'utf8'), loader: path.extname(f).slice(1) };
    });
  },
});
function listasParaJuntar(metafile) {
  const ins = metafile.inputs;
  const tipo = (m, k) => (ins[m]?.imports || []).filter(i => i.kind === k && !i.external).map(i => i.path);
  const fecho = ini => {
    const s = new Set(),
      fila = [...ini];
    while (fila.length) {
      const m = fila.pop();
      if (s.has(m)) continue;
      s.add(m);
      fila.push(...tipo(m, 'import-statement'));
    }
    return s;
  };
  const partes = new Set(Object.keys(ins).flatMap(m => tipo(m, 'dynamic-import')));
  partes.delete('src/main.js');
  const doLink = fecho(['src/main.js']);
  for (let mudou = true; mudou; ) {
    mudou = false;
    for (const m of [...doLink])
      for (const d of tipo(m, 'dynamic-import'))
        if (d !== ADMIN && !doLink.has(d)) {
          fecho([d]).forEach(x => doLink.add(x));
          mudou = true;
        }
  }
  const daGestao = new Set(),
    vistos = new Set(),
    fila = [...fecho([ADMIN])];
  while (fila.length) {
    const m = fila.pop();
    if (vistos.has(m)) continue;
    vistos.add(m);
    for (const d of tipo(m, 'dynamic-import')) {
      if (d !== ADMIN && !doLink.has(d)) daGestao.add(d);
      fila.push(...fecho([d]));
    }
  }
  const doInicio = tipo('src/main.js', 'import-statement').filter(f => !f.endsWith('.css'));
  return { partes, daGestao, doInicio };
}
const montar = (minify, j) =>
  esbuild.build({
    plugins: [cssComoTexto(minify), ...(j ? [juntar(j)] : [])],
    entryPoints: ['src/main.js'],
    bundle: true,
    format: minify ? 'esm' : 'iife',
    splitting: minify,
    metafile: minify,
    entryNames: '[name]',
    chunkNames: 'chunks/[name]-[hash]',
    target: ['es2020'],
    outdir: OUT,
    write: false,
    /* Publicado compactado (KAN-105); a cópia legível sai em montagem-legivel/ para os agentes de Segurança e UX. */
    minify,
    sourcemap: minify ? 'linked' : false, // mapa de origem (main.js.map) para depurar o código compactado
    define: { __VERSAO__: JSON.stringify(VERSAO) },
    legalComments: 'none',
    charset: 'utf8',
    logLevel: 'warning',
    // Componentes em TypeScript + Preact (arquivos .tsx): JSX vira chamadas do Preact.
    jsx: 'automatic',
    jsxImportSource: 'preact',
    // Só para montar sem acesso ao npm: PREACT_SRC aponta para o código-fonte do Preact (mesma versão do package.json).
    alias: process.env.PREACT_SRC
      ? {
          'preact/jsx-runtime': process.env.PREACT_SRC + '/jsx-runtime/src/index.js',
          'preact/hooks': process.env.PREACT_SRC + '/hooks/src/index.js',
          preact: process.env.PREACT_SRC + '/src/index.js',
        }
      : {},
  });
let modelo = fs.readFileSync('site/index.html', 'utf8');
/* Prévias de proposta (CONTEXT=deploy-preview, canal de prévia do Firebase Hosting) rodam em modo demonstração:
   não tocam nos dados reais e não dependem da chave do App Check, que só vale no domínio oficial (KAN-88). */
if (process.env.CONTEXT === 'deploy-preview') {
  const n0 = modelo.length;
  modelo = modelo.replace(/window\.FIREBASE_CONFIG\s*=\s*\{[\s\S]*?\};/, 'window.FIREBASE_CONFIG = {};');
  if (modelo.length === n0) throw new Error('Não achei window.FIREBASE_CONFIG para a prévia.');
  modelo = modelo.replace(
    /(<div id="demo"[^>]*>)[^<]*(<\/div>)/,
    '$1Prévia da proposta em modo demonstração: nada aqui mexe nos dados reais do grupo.$2'
  );
  console.log('Prévia: modo demonstração (sem dados reais).');
}
for (const mark of ['<!--ESTILOS-->', '<!--CODIGO-->'])
  if (!modelo.includes(mark)) throw new Error('Marcador ausente em site/index.html: ' + mark);
const rel = f => path.relative(OUT, f.path).split(path.sep).join('/');
/* Arquivos que um módulo importa direto (não os que ele só carrega quando precisa, com import()). */
const importsDiretos = txt => [...txt.matchAll(/(?:from|import)\s*"\.\/([^"]+\.js)"/g)].map(m => m[1]);
function pagina(r, modulos) {
  const pick = ext => r.outputFiles.find(f => rel(f) === 'main' + ext).text;
  const js = pick('.js'),
    css = pick('.css');
  if (/<\/script/i.test(js)) throw new Error('O código contém "</script": não pode ser embutido no HTML.');
  let pre = '';
  if (modulos) pre = modulos.map(c => `<link rel="modulepreload" href="${c}">\n`).join('');
  return modelo
    .replace('<!--ESTILOS-->', () => pre + '<style>\n' + css + '</style>')
    .replace('<!--CODIGO-->', () => '<script' + (modulos ? ' type="module"' : '') + '>\n' + js + '</script>');
}
const listas = listasParaJuntar((await montar(true)).metafile);
const [rMin, rLeg] = await Promise.all([montar(true, listas), montar(false)]);
/* Pedaços que o link público precisa logo (o que main.js importa direto, e o que eles importam) e os da gestão. */
const pedacos = new Map(rMin.outputFiles.filter(f => /^chunks\/.*\.js$/.test(rel(f))).map(f => [rel(f), f.text]));
const nucleo = [],
  fila = importsDiretos(rMin.outputFiles.find(f => rel(f) === 'main.js').text);
while (fila.length) {
  const c = fila.shift();
  if (nucleo.includes(c)) continue;
  nucleo.push(c);
  const t = pedacos.get(c);
  if (!t) throw new Error('Pedaço não encontrado: ' + c);
  importsDiretos(t).forEach(x => fila.push('chunks/' + x));
}
const gestao = [...pedacos.keys()].filter(c => !nucleo.includes(c));
/* KAN-262: partes sob demanda do próprio link (as janelas do jogador e, desde a v109, a linha das partidas), que o
   service worker guarda na instalação. */
const partesLink = [];
{
  /* pelada-v109: a linha das partidas (ui/LinhaPartida.tsx) também, para o placar abrir sem internet.
     pelada-v135 (KAN-310): o banco do modo demonstração (nucleo/backend-demo.ts) e o detalhe da gravação recusada
     (dominio/recusa.ts), que só baixam quando precisam, também ficam guardados para abrir sem internet. */
  const fila3 = [...pedacos.keys()].filter(c =>
    /^chunks\/(JanelasLink|LinhaPartida|backend-demo|recusa|menus-topo)-/.test(c)
  );
  if (!fila3.length) throw new Error('Não achei a parte JanelasLink (KAN-262).');
  while (fila3.length) {
    const c = fila3.shift();
    if (partesLink.includes(c) || nucleo.includes(c)) continue;
    partesLink.push(c);
    importsDiretos(pedacos.get(c)).forEach(x => fila3.push('chunks/' + x));
  }
}
/* KAN-159: os textos da gestão (src/i18n/pt-BR-gestao.js) só chegam com a parte de gestão. Nenhum arquivo do link
   público pode usar um grupo de textos que mora lá, senão o jogador veria a chave no lugar do texto. */
{
  const grupos = new Set(
    [...fs.readFileSync('src/i18n/pt-BR-gestao.js', 'utf8').matchAll(/^\s*'([a-zA-Z]+)\./gm)].map(m => m[1])
  );
  const doNucleo = new Set();
  for (const [saida, o] of Object.entries(rMin.metafile.outputs))
    if (
      saida.endsWith('.js') &&
      (saida.endsWith('main.js') || nucleo.includes(path.relative(OUT, saida).split(path.sep).join('/')))
    )
      Object.keys(o.inputs).forEach(f => doNucleo.add(f));
  const errados = [];
  for (const f of doNucleo) {
    if (!f.startsWith('src/') || f.includes('i18n')) continue;
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/'([a-zA-Z]+)\.[a-zA-Z]/g))
      if (grupos.has(m[1])) errados.push(f + ' usa ' + m[1] + '.*');
  }
  if (errados.length)
    throw new Error(
      'Textos da gestão usados no link público (mova o grupo para src/i18n/pt-BR.js):\n' +
        [...new Set(errados)].join('\n')
    );
}
const html = pagina(rMin, nucleo),
  legivel = pagina(rLeg, null);
const mapas = rMin.outputFiles.filter(f => f.path.endsWith('.map'));

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'chunks'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'index.html'), html);
for (const [c, t] of pedacos) fs.writeFileSync(path.join(OUT, c), t);
for (const m of mapas) fs.writeFileSync(path.join(OUT, rel(m)), m.text);
fs.rmSync(LEGIVEL, { recursive: true, force: true });
fs.mkdirSync(LEGIVEL, { recursive: true });
fs.writeFileSync(path.join(LEGIVEL, 'index.html'), legivel);
/* O service worker recebe a lista dos pedaços: os do link público são guardados na instalação; os da gestão,
   só nos aparelhos que já usaram a gestão (o celular do jogador não baixa o que não usa). */
{
  let sw = fs.readFileSync('site/sw.js', 'utf8');
  for (const [nome, lista] of [
    ['CHUNKS', nucleo],
    ['GESTAO', gestao],
    ['PARTES_LINK', partesLink],
  ]) {
    const n0 = sw.length;
    sw = sw.replace(`const ${nome} = [];`, `const ${nome} = ${JSON.stringify(lista.map(c => './' + c))};`);
    if (sw.length === n0) throw new Error(`Não achei "const ${nome} = [];" em site/sw.js.`);
  }
  fs.writeFileSync(path.join(OUT, 'sw.js'), sw);
}
fs.copyFileSync(path.join('site', 'manifest.webmanifest'), path.join(OUT, 'manifest.webmanifest'));
fs.cpSync('site/icons', path.join(OUT, 'icons'), { recursive: true });

/* Portal do Nosso Jogo (KAN-116): site separado, só para a administração. Vai para dist-portal/
   e é publicado em outro endereço do Firebase Hosting. Usa a mesma configuração do Firebase do app. */
const PORTAL = 'dist-portal';
{
  const cfgBloco = /<script>\s*window\.FIREBASE_CONFIG[\s\S]*?<\/script>/.exec(
    fs.readFileSync('site/index.html', 'utf8')
  );
  if (!cfgBloco) throw new Error('Não achei a configuração do Firebase em site/index.html para o portal.');
  let mp = fs.readFileSync('site/portal.html', 'utf8').replace('<!--CONFIG-->', () => cfgBloco[0]);
  const rp = await esbuild.build({
    entryPoints: ['src/portal/main.js'],
    bundle: true,
    format: 'iife',
    target: ['es2020'],
    outdir: PORTAL,
    write: false,
    minify: true,
    legalComments: 'none',
    charset: 'utf8',
    logLevel: 'warning',
    define: { __VERSAO__: JSON.stringify(VERSAO) },
    jsx: 'automatic',
    jsxImportSource: 'preact',
    alias: process.env.PREACT_SRC
      ? {
          'preact/jsx-runtime': process.env.PREACT_SRC + '/jsx-runtime/src/index.js',
          'preact/hooks': process.env.PREACT_SRC + '/hooks/src/index.js',
          preact: process.env.PREACT_SRC + '/src/index.js',
        }
      : {},
  });
  const js = rp.outputFiles.find(f => f.path.endsWith('.js')).text,
    css = rp.outputFiles.find(f => f.path.endsWith('.css')).text;
  if (/<\/script/i.test(js)) throw new Error('O código do portal contém "</script".');
  mp = mp
    .replace('<!--ESTILOS-->', () => '<style>\n' + css + '</style>')
    .replace('<!--CODIGO-->', () => '<script>\n' + js + '</script>');
  fs.rmSync(PORTAL, { recursive: true, force: true });
  fs.mkdirSync(path.join(PORTAL, 'icons'), { recursive: true });
  fs.writeFileSync(path.join(PORTAL, 'index.html'), mp);
  fs.copyFileSync('site/icons/favicon-32.png', path.join(PORTAL, 'icons', 'favicon-32.png'));
  console.log(`Portal montado em ${PORTAL}/ (${(Buffer.byteLength(mp) / 1024).toFixed(1)} KB)`);
}

const kb = n => (n / 1024).toFixed(1) + ' KB';
const z = t => zlib.gzipSync(t, { level: 9 }).length;
const gzPub = z(html) + nucleo.reduce((n, c) => n + z(pedacos.get(c)), 0);
const gzGest = gestao.reduce((n, c) => n + z(pedacos.get(c)), 0);
const gz = gzPub + gzGest;
/* KAN-175 (D7): o orçamento mede o que baixa ao abrir a gestão (o pedaço admin e o que ele importa direto).
   Abas e páginas que baixam só quando abertas (Partida, apresentação) têm limite próprio, cada uma. */
const daGestao = [];
{
  const fila2 = gestao.filter(c => /^chunks\/admin-/.test(c));
  while (fila2.length) {
    const c = fila2.shift();
    if (daGestao.includes(c) || nucleo.includes(c)) continue;
    daGestao.push(c);
    importsDiretos(pedacos.get(c)).forEach(x => fila2.push('chunks/' + x));
  }
}
const sobDemanda = gestao.filter(c => !daGestao.includes(c));
const gzAbrir = gzPub + daGestao.reduce((n, c) => n + z(pedacos.get(c)), 0);
const gzLeg = z(legivel);
console.log(
  `Site ${VERSAO} montado em ${OUT}/ em ${Date.now() - t0} ms · link do jogador ${kb(gzPub)} comprimido · ao abrir a gestão ${kb(gzAbrir)} · sob demanda ${sobDemanda.map(c => c.replace(/^chunks\/|-[A-Z0-9]+\.js$/g, '') + ' ' + kb(z(pedacos.get(c)))).join(', ')} · tudo ${kb(gz)} (sem compactar seria ${kb(gzLeg)}) · ${pedacos.size} pedaços · cópia legível em ${LEGIVEL}/`
);

/* KAN-265: o que cada módulo pesa no que baixa ao abrir a gestão (fora o link), do maior para o menor, para saber
   o que mover para sob demanda quando a gestão apertar. */
{
  const daAbrir = new Set(daGestao);
  const peso = new Map();
  for (const [saida, o] of Object.entries(rMin.metafile.outputs))
    if (daAbrir.has(path.relative(OUT, saida).split(path.sep).join('/')))
      for (const [f, i] of Object.entries(o.inputs)) {
        const nome = f.replace(/^src\//, '');
        peso.set(nome, (peso.get(nome) || 0) + i.bytesInOutput);
      }
  const lista = [...peso].sort((a, b) => b[1] - a[1]);
  console.log(
    'Gestão por módulo (além do link): ' +
      lista
        .slice(0, 15)
        .map(([f, b]) => `${f} ${kb(b)}`)
        .join(', ') +
      ` (${lista.length} módulos)`
  );
}

/* KAN-262: o que cada módulo pesa no link do jogador (compactado, antes do gzip), do maior para o menor. Aparece no
   resumo da tarefa "montar" no GitHub, para saber o que mover para sob demanda quando o link apertar. */
{
  const doLink = new Set(['main.js', ...nucleo]);
  const peso = new Map();
  for (const [saida, o] of Object.entries(rMin.metafile.outputs))
    if (doLink.has(path.relative(OUT, saida).split(path.sep).join('/')))
      for (const [f, i] of Object.entries(o.inputs)) {
        const nome = f.includes('preact') ? 'preact' : f.replace(/^src\//, '');
        peso.set(nome, (peso.get(nome) || 0) + i.bytesInOutput);
      }
  const total = [...peso.values()].reduce((a, b) => a + b, 0);
  const lista = [...peso].sort((a, b) => b[1] - a[1]);
  console.log(
    'Link do jogador por módulo: ' +
      lista
        .slice(0, 12)
        .map(([f, b]) => `${f} ${kb(b)}`)
        .join(', ') +
      ` (de ${kb(total)} compactados, ${lista.length} módulos)`
  );
  if (process.env.GITHUB_STEP_SUMMARY)
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## Link do jogador por módulo\n\n${kb(gzPub)} com gzip (limite ${kb(50 * 1024)}). Peso de cada módulo compactado, antes do gzip:\n\n| Módulo | Peso |\n| --- | --- |\n` +
        lista.map(([f, b]) => `| ${f} | ${kb(b)} |`).join('\n') +
        '\n'
    );
}

/* Painel da dívida técnica (docs/ARQUITETURA.md, D12): números que devem melhorar a cada versão. */
const arquivos = [];
(function varre(d) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const c = path.join(d, f.name);
    if (f.isDirectory()) {
      if (f.name !== 'portal') varre(c);
    } else if (/\.(js|ts|tsx)$/.test(f.name)) arquivos.push(c);
  }
})('src');
const emTS = arquivos.filter(f => /\.tsx?$/.test(f)).length;
const telas = arquivos.filter(
  f => f.includes(path.join('src', 'telas')) && !f.endsWith('publico-rodada.ts') && !f.endsWith('-partes.js')
);
const telasComp = telas.filter(f => f.endsWith('.tsx')).length;
const innerHTML = arquivos.reduce((n, f) => n + (fs.readFileSync(f, 'utf8').match(/innerHTML/g) || []).length, 0);
// Conta só as 5 regras previstas na D12 (outros testes de regra são bem-vindos, mas não entram nesta conta).
const REGRAS = /^(sorteio|ranking|caixa|rodadas-fixas|votacao)\.test\./;
const testesRegra = fs.existsSync('testes/regras')
  ? fs.readdirSync('testes/regras').filter(f => REGRAS.test(f)).length
  : 0;
/* Textos de tela escritos direto no código, fora do dicionário (D3). Conta frases que começam com maiúscula
   dentro de textos e HTML, sem os comentários. É uma medida aproximada, mas sempre igual: serve para ver se sobe ou desce.
   Desde a v84 (D35) não conta o que não é texto de tela: nomes do JavaScript (Object.assign, Math.max), mensagens do
   console (só para quem programa) e os catálogos de dados (esportes e planos), que terão um arquivo por idioma. */
/* Desde a v92 também conta frases depois de quebra de linha (\n), negrito do WhatsApp (*) e emoji, onde as frases
   prontas do WhatsApp escapavam da conta. */
const RX_TEXTO =
  /(?<=['"`]|>\s*|\$\{[^}]*\}\s?|\\n|\*|\p{Extended_Pictographic}\uFE0F?\s?)([A-ZÁÉÍÓÚÂÊÔÃÕ][a-zà-úç]+(?:[ ,.:?!][ ]?[A-Za-zà-úçÁÉÍÓÚ]+){1,})/gu;
const NOME_JS = /^[A-Z][a-z]+\.[a-z]\w*$/;
const CATALOGOS = [path.join('src', 'dominio', 'esportes.js'), path.join('src', 'dominio', 'planos.ts')];
const semComentario = t =>
  t
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
    .replace(/console\.\w+\([^)]*\)/g, '');
const textosFixos = arquivos
  .filter(f => !f.includes(path.join('src', 'i18n')) && !CATALOGOS.includes(f))
  .reduce(
    (n, f) =>
      n + (semComentario(fs.readFileSync(f, 'utf8')).match(RX_TEXTO) || []).filter(m => !NOME_JS.test(m)).length,
    0
  );
/* KAN-225: arquivos grandes demais (mais de 400 linhas) são difíceis de mudar sem quebrar outra coisa. O teto é o de
   hoje: nenhum arquivo novo passa disso, e quem divide um dos que já passam baixa o teto (D40). */
const LINHAS_MAX = 400;
// Dicionários (src/i18n) são dados, uma linha por texto: não contam (KAN-164).
const grandes = arquivos.filter(
  f => !f.includes(path.join('src', 'i18n')) && fs.readFileSync(f, 'utf8').split('\n').length - 1 > LINHAS_MAX
);
console.log(
  `Dívida técnica: ${emTS} de ${arquivos.length} arquivos em TypeScript · ${grandes.length} com mais de ${LINHAS_MAX} linhas · ${telasComp} de ${telas.length} telas como componente · innerHTML em ${innerHTML} pontos · ${textosFixos} textos fora do dicionário · ${testesRegra} de 5 regras de negócio com teste próprio`
);

/* KAN-154: a dívida não pode piorar (D12). Os tetos ficam em docs/divida.json; quando um número melhora, o teto desce na mesma entrega. */
{
  const teto = JSON.parse(fs.readFileSync('docs/divida.json', 'utf8'));
  const medidas = [
    ['innerHTML', innerHTML, 'pontos com innerHTML (monte a tela como componente; ver docs/DESIGN-SYSTEM.md)', 'max'],
    ['textosFixos', textosFixos, 'textos de tela fora do dicionário (use tx() e src/i18n/pt-BR.js)', 'max'],
    ['arquivosSemTipos', arquivos.length - emTS, 'arquivos sem TypeScript (arquivo novo nasce .ts ou .tsx)', 'max'],
    [
      'arquivosGrandes',
      grandes.length,
      `arquivos com mais de ${LINHAS_MAX} linhas (${grandes.join(', ')}); divida por assunto`,
      'max',
    ],
    ['telasComponente', telasComp, 'telas como componente', 'min'],
    ['testesRegra', testesRegra, 'regras de negócio com teste próprio', 'min'],
  ];
  const piorou = medidas.filter(([k, v, , t]) => (t === 'max' ? v > teto[k] : v < teto[k]));
  for (const [k, v, txt, t] of piorou)
    console.error(
      `A dívida técnica piorou: ${v} ${txt}; o limite é ${teto[k]} (${t === 'max' ? 'máximo' : 'mínimo'}, docs/divida.json).`
    );
  const melhorou = medidas.filter(([k, v, , t]) => (t === 'max' ? v < teto[k] : v > teto[k]));
  if (melhorou.length)
    console.log(
      'Melhorou: ' +
        melhorou.map(([k, v]) => `${k} ${teto[k]} → ${v}`).join(' · ') +
        '. Atualize docs/divida.json nesta entrega.'
    );
  if (piorou.length) process.exit(1);
}

/* Orçamento de desempenho (docs/ARQUITETURA.md, D7): até 80 KB comprimido, sem contar a biblioteca do Firebase. */
// KAN-149: o link do jogador (página + pedaços que ela carrega logo) tem limite próprio.
// Desde a v46 o total vai até 90 KB (era 85 desde a v43): funcionalidades de gestão (importar planilha, componentes), que só quem administra baixa (D7).
// Desde a v47, 95 KB: a tabela de países (telefone, moeda, formato e fusos de 44 países, KAN-162), que vem só com a gestão (D7).
// Desde a v53 (KAN-175), os 95 KB medem o que baixa ao abrir a gestão; o que baixa só ao abrir uma aba tem até 15 KB cada.
// Desde a v82 (KAN-217), 90 KB: o CSS de cada parte sob demanda chega com ela, e o formulário do grupo e o convite
// baixam só quando abertos. Folga para as próximas entregas sem voltar a crescer (D33).
const LIMITE = 90 * 1024,
  LIMITE_LINK = 50 * 1024,
  LIMITE_DEMANDA = 15 * 1024;
if (gzAbrir > LIMITE) {
  console.error(
    `Passou do orçamento de desempenho: ${kb(gzAbrir)} comprimido ao abrir a gestão (limite ${kb(LIMITE)}).`
  );
  process.exit(1);
}
for (const c of sobDemanda)
  if (z(pedacos.get(c)) > LIMITE_DEMANDA) {
    console.error(
      `A parte sob demanda ${c} passou do orçamento: ${kb(z(pedacos.get(c)))} (limite ${kb(LIMITE_DEMANDA)}).`
    );
    process.exit(1);
  }
/* KAN-262: a folga combinada no link é de 3 KB (D7). Abaixo disso a montagem avisa, sem barrar. */
if (gzPub > LIMITE_LINK - 3 * 1024 && gzPub <= LIMITE_LINK)
  console.warn(`Atenção: o link do jogador está com ${kb(gzPub)}, menos de 3 KB de folga (D7, KAN-262).`);
if (gzPub > LIMITE_LINK) {
  console.error(`O link do jogador passou do orçamento: ${kb(gzPub)} comprimido (limite ${kb(LIMITE_LINK)}).`);
  process.exit(1);
}
