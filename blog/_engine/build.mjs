#!/usr/bin/env node
/**
 * Motor de publicaciones del blog CIPP (sin dependencias).
 *
 *   node blog/_engine/build.mjs --preview /ruta/destino   copia el sitio y renderiza TODO (borradores incluidos)
 *   node blog/_engine/build.mjs --publish                 escribe en el repo SOLO lo aprobado/publicado + sitemap
 *
 * Contenido:
 *   blog/_engine/posts/*.md       artículos (front matter + cuerpo markdown simple)
 *   blog/_engine/extension/*.md   entradas de la sección Extensión CIPP
 *   blog/_engine/config.json      calendario semanal, autor, notas al pie
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const cfg = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));
const args = process.argv.slice(2);
const PREVIEW_DIR = args.includes('--preview') ? args[args.indexOf('--preview') + 1] : null;
const PUBLISH = args.includes('--publish');
if (!PREVIEW_DIR && !PUBLISH) {
  console.error('Uso: build.mjs --preview <dir> | --publish');
  process.exit(1);
}

/* ---------------- utilidades ---------------- */
const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];

function mesAnio(iso) {
  const [y, m] = iso.split('-').map(Number);
  return `${MESES[m - 1].charAt(0).toUpperCase()}${MESES[m - 1].slice(1)} ${y}`;
}
function fechaLarga(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dias = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
  return `${dias[dt.getUTCDay()]} ${d} de ${MESES[m - 1]} de ${y}`;
}
function parseFrontMatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error('Falta el front matter (--- ... ---)');
  const meta = {};
  let key = null;
  for (const raw of m[1].split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const li = raw.match(/^\s*-\s+(.*)$/);
    if (li && key) { (meta[key] = meta[key] || []).push(clean(li[1])); continue; }
    const kv = raw.match(/^([a-zA-Z_]+):\s*(.*)$/);
    if (!kv) continue;
    key = kv[1];
    const v = kv[2].trim();
    meta[key] = v === '' ? [] : clean(v);
  }
  return { meta, body: m[2].trim() };
}
function clean(v) {
  v = v.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  return v;
}
function inline(s) {
  return s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
}
function md2html(md) {
  const out = [];
  const lines = md.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^\s*</.test(line)) { // HTML crudo hasta línea en blanco
      const buf = [];
      while (i < lines.length && lines[i].trim()) { buf.push(lines[i]); i++; }
      out.push(buf.join('\n'));
      continue;
    }
    if (/^###\s+/.test(line)) { out.push(`<h3>${inline(line.replace(/^###\s+/, ''))}</h3>`); i++; continue; }
    if (/^##\s+/.test(line)) { out.push(`<h2>${inline(line.replace(/^##\s+/, ''))}</h2>`); i++; continue; }
    if (/^>\s+/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s+/.test(lines[i])) { buf.push(inline(lines[i].replace(/^>\s+/, ''))); i++; }
      out.push(`<blockquote><p>${buf.join(' ')}</p></blockquote>`);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const buf = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) { buf.push(`<li>${inline(lines[i].replace(/^[-*]\s+/, ''))}</li>`); i++; }
      out.push(`<ul>\n${buf.join('\n')}\n</ul>`);
      continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(#|>|[-*]\s)/.test(lines[i]) && !/^\s*</.test(lines[i])) { buf.push(inline(lines[i].trim())); i++; }
    out.push(`<p>${buf.join(' ')}</p>`);
  }
  return out.join('\n');
}
function readDir(dir) {
  const d = path.join(HERE, dir);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(f => f.endsWith('.md')).sort().map(f => {
    const { meta, body } = parseFrontMatter(fs.readFileSync(path.join(d, f), 'utf8'));
    return { ...meta, archivo: f, cuerpo: body };
  });
}
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* ---------------- render ---------------- */
const shellPost = fs.readFileSync(path.join(HERE, 'shell-post.html'), 'utf8');
const shellHub = fs.readFileSync(path.join(HERE, 'shell-hub.html'), 'utf8');
const shellExt = fs.readFileSync(path.join(HERE, 'shell-ext.html'), 'utf8');

function renderPost(p, { preview }) {
  const cta = p.cta_titulo ? `
      <div class="article-cta">
        <h3>${inline(p.cta_titulo)}</h3>
        <p>${inline(p.cta_texto || '')}</p>
        <div><a class="btn btn-gold" href="${p.cta_href || '../../index.html#contacto'}">${inline(p.cta_label || 'Habla con nosotros')}</a></div>
      </div>` : '';
  const nota = p.nota || cfg.notas[p.audiencia] || '';
  const body = `<p class="article-meta">${esc(p.autor || cfg.autor)} · ${mesAnio(p.fecha)}</p>
<h1>${inline(p.titulo)}</h1>
${md2html(p.cuerpo)}${cta}
      <div class="article-note">${inline(nota)}</div>`;
  return shellPost
    .replaceAll('{{TITLE}}', esc(p.titulo) + ' | CIPP')
    .replaceAll('{{DESC}}', esc(p.descripcion || p.resumen || ''))
    .replaceAll('{{CANONICAL}}', `${cfg.base_url}/blog/${p.slug}/`)
    .replaceAll('{{PUBLISHED}}', p.fecha)
    .replaceAll('{{ROBOTS}}', preview && p.estado === 'borrador' ? 'noindex, nofollow' : 'index, follow')
    .replaceAll('{{KICKER}}', esc(p.tag || 'Blog'))
    .replaceAll('{{BODY}}', body);
}

function renderCard(p, { preview }) {
  const draft = preview && p.estado === 'borrador';
  return `      <a class="blog-card" href="${p.slug}/"${draft ? ' style="border-style:dashed;"' : ''}>
        <span class="news-tag">${esc(p.tag || 'Blog')}${draft ? ' · borrador' : ''}</span>
        <h3>${inline(p.titulo)}</h3>
        <p>${inline(p.resumen || p.descripcion || '')}</p>
        <span class="blog-more">Leer artículo →</span>
      </a>`;
}

const EXTCTA = `    <div class="blog-ext">
      <div>
        <p class="kicker" style="margin-bottom:6px;">Extensión CIPP</p>
        <h3 style="font-family:var(--serif);margin:0 0 8px;font-size:1.3rem;font-weight:600;">Lo que el equipo publica, enseña y lleva fuera</h3>
        <p style="color:var(--ink-soft);margin:0;">Publicaciones recientes con su DOI, clases y actividades docentes, y salidas de extensión.</p>
      </div>
      <a class="btn btn-gold" href="extension/">Ver Extensión CIPP</a>
    </div>`;

function renderHub(posts, opts) {
  // los artículos anteriores al motor se listan desde config.json (sus páginas no se regeneran)
  const anteriores = (cfg.articulos_anteriores || []).map(a => ({ ...a, estado: 'publicado', anterior: true }));
  const todos = [...posts, ...anteriores].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
  const cards = todos.map(p => renderCard(p, opts)).join('\n');
  return shellHub.replace('{{CARDS}}', cards).replace('{{EXTCTA}}', EXTCTA);
}

const GRUPOS = [
  { tipo: 'Publicación', titulo: 'Publicaciones recientes del equipo', lead: 'Solo publicaciones ya publicadas, con su DOI o enlace al journal. Lo que está enviado o en preparación no aparece.' },
  { tipo: 'Docencia', titulo: 'Clases y actividades docentes', lead: 'Cursos, talleres y presentaciones del equipo.' },
  { tipo: 'Extensión', titulo: 'Salidas y viajes de extensión', lead: 'Dónde ha estado el equipo enseñando y operando fuera de Santiago.' },
];
function renderExt(entries) {
  const secciones = GRUPOS.map(g => {
    const items = entries.filter(e => (e.tipo || '').toLowerCase() === g.tipo.toLowerCase());
    if (!items.length) return '';
    const html = items.map(e => {
      const meta = [e.donde, e.cuando].filter(Boolean).join(' · ');
      const link = e.enlace ? `\n        <p class="ext-src"><a href="${e.enlace}">${esc(e.enlace_texto || 'Ver la fuente')}</a></p>` : '';
      return `      <div class="ext-entry">
        <span class="ext-tag">${esc(g.tipo)}</span>
        <h3>${inline(e.titulo)}</h3>
        ${meta ? `<p class="ext-meta">${inline(meta)}</p>` : ''}
        <p>${inline(e.que || '')}</p>
        ${e.quienes ? `<p class="ext-src">Quiénes: ${inline(e.quienes)}</p>` : ''}${link}
      </div>`;
    }).join('\n');
    return `    <div class="ext-group">
      <h2>${g.titulo}</h2>
      <p class="ext-group-lead">${g.lead}</p>
${html}
    </div>`;
  }).join('\n');
  return shellExt.replace('{{SECTIONS}}', secciones);
}

/* ---------------- sitemap ---------------- */
function renderSitemap(posts) {
  const hoy = new Date().toISOString().slice(0, 10);
  const fijas = ['', 'blog/', 'blog/extension/', 'diario/', '1-orientacion-sintomas.html'];
  const areas = ['vejiga-hiperactiva','cirugia-reconstructiva-piso-pelvico','complicaciones-quirurgicas-mallas','cirugia-laparoscopica','neuromodulacion-sacra','urologia-reconstructiva-fistulas','incontinencia-urinaria-femenina','disfunciones-sexuales'].map(a => `areas/${a}/`);
  const urls = [...fijas, ...areas].map(u => `  <url><loc>${cfg.base_url}/${u}</loc><lastmod>${hoy}</lastmod><priority>${u === '' ? '1.0' : '0.8'}</priority></url>`);
  const anteriores = (cfg.articulos_anteriores || []).map(a => ({ slug: a.slug, fecha: a.fecha }));
  for (const p of [...anteriores, ...posts]) {
    urls.push(`  <url><loc>${cfg.base_url}/blog/${p.slug}/</loc><lastmod>${p.fecha}</lastmod><priority>0.7</priority></url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;
}

/* ---------------- estado / calendario ---------------- */
function renderEstado(posts) {
  const hoy = new Date();
  const slots = [];
  const DIAS = { domingo: 0, lunes: 1, martes: 2, 'miércoles': 3, jueves: 4, viernes: 5, 'sábado': 6 };
  for (let w = 0; w < 4; w++) {
    for (const [aud, c] of Object.entries(cfg.calendario)) {
      const d = new Date(hoy);
      const delta = (DIAS[c.dia] - d.getDay() + 7) % 7 + w * 7;
      d.setDate(d.getDate() + delta);
      const iso = d.toISOString().slice(0, 10);
      const asignado = posts.find(p => p.fecha === iso && p.audiencia === aud);
      slots.push({ iso, aud, hora: c.hora, asignado });
    }
  }
  slots.sort((a, b) => a.iso.localeCompare(b.iso));
  const filas = slots.map(s => `| ${s.iso} (${fechaLarga(s.iso).split(' ')[0]}) | ${s.hora} | ${s.aud} | ${s.asignado ? s.asignado.titulo.slice(0, 60) + ' [' + s.asignado.estado + ']' : 'por definir'} |`).join('\n');
  const lista = posts.map(p => `- ${p.fecha} · ${p.audiencia} · ${p.estado} · ${p.titulo} → \`${p.archivo}\``).join('\n');
  return `# Estado del blog CIPP

Generado por \`blog/_engine/build.mjs\`. No editar a mano.

## Próximas 4 semanas

| Fecha | Hora | Audiencia | Texto |
|---|---|---|---|
${filas}

## Artículos en el motor

${lista}

## Reglas del motor

- \`estado: borrador\` → se renderiza solo en el preview (\`--preview\`), con \`noindex\`, y no entra al sitemap.
- \`estado: aprobado\` → \`--publish\` lo escribe en \`blog/<slug>/\`, lo lista en el hub y lo agrega al sitemap.
- Nada se publica sin el OK de Javier: \`--publish\` + commit es el paso que lo pone en línea.
`;
}

/* ---------------- main ---------------- */
const posts = readDir('posts').sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
const entries = readDir('extension').sort((a, b) => (b.orden || b.cuando || '').localeCompare(a.orden || a.cuando || ''));
for (const p of posts) {
  for (const req of ['slug', 'titulo', 'fecha', 'audiencia', 'estado']) {
    if (!p[req]) throw new Error(`${p.archivo}: falta "${req}" en el front matter`);
  }
}
const publicables = posts.filter(p => ['aprobado', 'publicado'].includes(p.estado));

let destino = ROOT;
if (PREVIEW_DIR) {
  fs.rmSync(PREVIEW_DIR, { recursive: true, force: true });
  fs.cpSync(ROOT, PREVIEW_DIR, { recursive: true, filter: s => !s.includes('/.git') });
  destino = PREVIEW_DIR;
}
const lista = PREVIEW_DIR ? posts : publicables;

for (const p of lista) {
  const dir = path.join(destino, 'blog', p.slug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), renderPost(p, { preview: !!PREVIEW_DIR }));
}
fs.writeFileSync(path.join(destino, 'blog/index.html'), renderHub(lista, { preview: !!PREVIEW_DIR }));
fs.mkdirSync(path.join(destino, 'blog/extension'), { recursive: true });
fs.writeFileSync(path.join(destino, 'blog/extension/index.html'), renderExt(entries));
if (PUBLISH) fs.writeFileSync(path.join(destino, 'sitemap.xml'), renderSitemap(publicables));
fs.writeFileSync(path.join(HERE, 'estado.md'), renderEstado(posts));

console.log(`Motor blog CIPP`);
console.log(`  artículos: ${posts.length} (publicables: ${publicables.length}) | entradas de Extensión: ${entries.length}`);
console.log(`  destino: ${destino}${PREVIEW_DIR ? ' (preview)' : ' (repo)'}`);
for (const p of lista) console.log(`   · ${p.estado.padEnd(9)} blog/${p.slug}/index.html  ${p.titulo}`);
