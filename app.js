'use strict'
/* Cuestionarios de estudio — app sin dependencias.
   Origen de los sets, por orden: api/sets (servidor cuestionarios.py) → sets.json (sitio
   exportado) → ficheros importados en el navegador (localStorage).
   El progreso, el historial y la sesión en curso se guardan en localStorage (prefijo cq1:). */

const LS = 'cq1:'
const LETRAS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const app = document.getElementById('app')
const S = {
  fuente: null,        // 'api' | 'estatico' | null
  catalogo: [],        // resúmenes de sets del servidor o del manifiesto
  set: null,           // set normalizado en uso
  sesion: null,        // sesión en curso
  reloj: null,         // setInterval del temporizador
  busqueda: '',
  filtroRevision: 'todas',
}

// ───────────────────────── utilidades ─────────────────────────
const $ = (sel, el = document) => el.querySelector(sel)
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)]
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`
const redondo = x => Math.round(x)
const coma = (x, d = 1) => x.toFixed(d).replace('.', ',')
const nota10 = x => (Number.isInteger(x) ? String(x) : coma(x))
const igual = (a, b) => a.length === b.length && a.every(x => b.includes(x))

function barajar(lista) {
  const a = [...lista]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// 42 s · 3 min 05 s · 1 h 02 min
function tiempo(seg) {
  seg = Math.max(0, Math.round(seg))
  const h = Math.floor(seg / 3600), m = Math.floor(seg % 3600 / 60), s = seg % 60
  const dd = n => String(n).padStart(2, '0')
  if (h) return `${h} h ${dd(m)} min`
  if (m) return `${m} min ${dd(s)} s`
  return `${s} s`
}

function fecha(ts) {
  return new Date(ts).toLocaleString('es-ES',
    { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
}

// Almacenamiento local
function guardar(k, v) {
  try { localStorage.setItem(LS + k, JSON.stringify(v)) } catch { aviso('No se pudo guardar en el navegador (almacenamiento lleno o bloqueado).', 'error') }
}
function cargar(k, def) {
  try { const v = localStorage.getItem(LS + k); return v == null ? def : JSON.parse(v) } catch { return def }
}
const borrar = k => localStorage.removeItem(LS + k)

// Markdown mínimo y seguro: ```bloques```, `código`, **negrita**, *cursiva*, listas con «- » y párrafos
function md(texto, enLinea = false) {
  const trozos = []
  const hueco = html => `\u0000${trozos.push(html) - 1}\u0000`
  let s = String(texto ?? '').replace(/\r\n?/g, '\n')
  s = s.replace(/```[^\n`]*\n?([\s\S]*?)```/g, (_, c) =>
    hueco(`<pre class="codigo"><code>${esc(c.replace(/\n$/, ''))}</code></pre>`))
  s = s.replace(/`([^`\n]+)`/g, (_, c) => hueco(`<code>${esc(c)}</code>`))
  s = esc(s)
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*(?![*\w])/g, '$1<em>$2</em>')
  const volver = t => t.replace(/\u0000(\d+)\u0000/g, (_, i) => trozos[i])
  if (enLinea) return volver(s.replace(/\n/g, '<br>'))
  return s.split(/\n{2,}/).map(p => {
    const t = p.trim()
    if (/^\u0000\d+\u0000$/.test(t)) return volver(t)
    const lineas = t.split('\n')
    if (lineas.every(l => /^\s*[-•]\s+/.test(l)))
      return `<ul>${lineas.map(l => `<li>${volver(l.replace(/^\s*[-•]\s+/, ''))}</li>`).join('')}</ul>`
    return `<p>${volver(t.replace(/\n/g, '<br>'))}</p>`
  }).join('')
}

function aviso(msg, tipo = 'info') {
  const el = document.createElement('div')
  el.className = `aviso aviso-${tipo}`
  el.textContent = msg
  const cont = $('#avisos')
  cont.append(el)
  while (cont.children.length > 3) cont.firstElementChild.remove()
  setTimeout(() => el.classList.add('sale'), tipo === 'error' ? 6500 : 3500)
  setTimeout(() => el.remove(), tipo === 'error' ? 7000 : 4000)
}

// ───────────────────────── formato de los sets ─────────────────────────
// Mismas reglas que validar_datos() en cuestionarios.py. Admite el formato propio
// (español) y el del entrenador de AWS (lista con question/options/correctAnswer/domain).
const primero = (o, claves) => { for (const k of claves) if (o && Object.hasOwn(o, k)) return o[k] }

function normalizarSet(datos, meta = {}) {
  let cab = {}, lista
  if (Array.isArray(datos)) lista = datos
  else if (datos && typeof datos === 'object') { cab = datos; lista = primero(datos, ['preguntas', 'questions']) }
  if (!Array.isArray(lista)) throw new Error('el fichero debe tener una lista «preguntas» o ser una lista de preguntas')

  const preguntas = [], errores = [], ids = new Set()
  lista.forEach((q, i) => {
    try {
      if (!q || typeof q !== 'object' || Array.isArray(q)) throw 'no es un objeto'
      const id = q.id == null ? `#${i + 1}` : String(q.id)
      if (ids.has(id)) throw `«id» repetido (${id})`
      const texto = primero(q, ['pregunta', 'question'])
      if (typeof texto !== 'string' || !texto.trim()) throw 'falta el texto («pregunta»)'
      const ops = primero(q, ['opciones', 'options'])
      let opciones
      if (Array.isArray(ops)) opciones = ops.map((t, j) => ({ letra: LETRAS[j], texto: t }))
      else if (ops && typeof ops === 'object') opciones = Object.entries(ops).map(([l, t]) => ({ letra: l.trim().toUpperCase(), texto: t }))
      else throw 'faltan las «opciones»'
      if (opciones.length < 2) throw 'necesita al menos 2 opciones'
      const letras = opciones.map(o => o.letra)
      if (new Set(letras).size !== letras.length) throw 'letras de opción repetidas'
      if (opciones.some(o => typeof o.texto !== 'string' || !o.texto.trim())) throw 'hay opciones vacías'
      let c = primero(q, ['correcta', 'correctas', 'correctAnswer', 'correctAnswers', 'answer'])
      if (!Array.isArray(c)) c = c == null ? [] : [c]
      if (!c.length) throw 'falta la respuesta correcta («correcta»)'
      const correctas = c.map(v => {
        if (typeof v !== 'string') throw `respuesta correcta ${v}: usa la letra de la opción`
        const l = v.trim().toUpperCase()
        if (!letras.includes(l)) throw `la respuesta correcta «${l}» no es ninguna de las opciones`
        return l
      })
      if (new Set(correctas).size !== correctas.length) throw 'respuesta correcta repetida'
      const expl = primero(q, ['explicacion', 'explanation'])
      if (expl != null && typeof expl !== 'string') throw '«explicacion» debe ser texto'
      const eo = q.explicacion_opciones && typeof q.explicacion_opciones === 'object' ? q.explicacion_opciones : {}
      for (const o of opciones) {
        const n = eo[o.letra] ?? eo[o.letra.toLowerCase()]
        if (typeof n === 'string' && n.trim()) o.nota = n
      }
      ids.add(id)
      preguntas.push({
        id, texto, opciones, correctas,
        explicacion: expl || '',
        categoria: String(primero(q, ['categoria', 'domain', 'category']) || 'Sin categoría'),
        fuente: String(q.fuente || q.source || ''),
        barajar: q.barajar !== false,
        probabilidad: typeof q.probabilidad === 'number' && q.probabilidad >= 0 && q.probabilidad <= 100 ? q.probabilidad : null,
      })
    } catch (e) {
      errores.push(`pregunta ${i + 1}${q && q.id != null ? ` (id ${q.id})` : ''}: ${e.message || e}`)
    }
  })

  const num = (v, lo, hi, def) => (typeof v === 'number' && v >= lo && v <= hi ? v : def)
  const ex = cab.examen && typeof cab.examen === 'object' ? cab.examen : {}
  return {
    id: meta.id,
    clave: cab.id != null ? `id:${cab.id}` : meta.id, // clave del progreso
    ruta: meta.ruta || '',
    grupo: String(cab.grupo || meta.grupo || 'General'),
    titulo: String(primero(cab, ['titulo', 'title']) || meta.titulo || 'Sin título'),
    descripcion: String(cab.descripcion || cab.description || ''),
    aprobado: num(cab.aprobado, 0, 100, 50),
    penalizacion: num(cab.penalizacion, 0, 1, 0),
    examen: { preguntas: num(ex.preguntas, 1, 1e6, null), minutos: num(ex.minutos, 0.1, 1e4, null) },
    barajarOpciones: cab.barajar_opciones !== false,
    preguntas, errores,
  }
}

const contarCategorias = preguntas =>
  preguntas.reduce((acc, q) => (acc[q.categoria] = (acc[q.categoria] || 0) + 1, acc), {})

// ───────────────────────── origen de los datos ─────────────────────────
async function cargarCatalogo() {
  for (const [fuente, url] of [['api', 'api/sets'], ['estatico', 'sets.json']]) {
    try {
      const r = await fetch(url, { cache: 'no-store' })
      if (!r.ok) continue
      const lista = await r.json()
      if (!Array.isArray(lista)) continue
      S.fuente = fuente
      S.catalogo = lista
      return
    } catch { /* siguiente origen */ }
  }
  S.fuente = null
  S.catalogo = []
}

const importados = () => cargar('importados', [])

function catalogoCompleto() {
  const imp = importados().map(x => {
    try {
      const s = normalizarSet(x.datos, { id: x.id })
      return { id: x.id, claveProg: s.clave, ruta: x.nombre, grupo: 'Importados', titulo: s.titulo,
        descripcion: s.descripcion, n: s.preguntas.length, categorias: contarCategorias(s.preguntas), examen: s.examen,
        errores: s.errores, avisos: [], importado: true }
    } catch (e) {
      return { id: x.id, ruta: x.nombre, grupo: 'Importados', titulo: x.nombre, n: 0, errores: [e.message], importado: true }
    }
  })
  return [...S.catalogo, ...imp]
}

async function obtenerSet(id) {
  if (id.startsWith('imp:')) {
    const x = importados().find(i => i.id === id)
    if (!x) throw new Error('Ese set importado ya no existe.')
    return normalizarSet(x.datos, { id, ruta: x.nombre, grupo: 'Importados' })
  }
  if (!S.fuente) await cargarCatalogo()
  if (!S.fuente) throw new Error('No hay servidor: abre la app con cuestionarios.py o importa un JSON.')
  const url = S.fuente === 'api' ? `api/set?id=${encodeURIComponent(id)}` : id
  const r = await fetch(url, { cache: 'no-store' })
  if (!r.ok) throw new Error(r.status === 404 ? 'No se encuentra el set (¿se ha movido o borrado el fichero?).' : `Error ${r.status} al cargar el set.`)
  let datos
  try { datos = await r.json() } catch { throw new Error('El fichero no es un JSON válido. Ejecuta «cuestionarios.py validar» para ver dónde está el fallo.') }
  const meta = S.catalogo.find(s => s.id === id) || {}
  return normalizarSet(datos, { id, ruta: meta.ruta || id, grupo: meta.grupo, titulo: meta.titulo })
}

// ───────────────────────── progreso ─────────────────────────
// prog:<clave> = { q: { <id>: { a: aciertos, f: fallos, u: 'a'|'f' último, t } }, intentos: [...] }
const progreso = clave => cargar(`prog:${clave}`, { q: {}, intentos: [] })

function registrar(prog, qid, ok) {
  const r = prog.q[qid] || (prog.q[qid] = { a: 0, f: 0 })
  if (ok) r.a++; else r.f++
  r.u = ok ? 'a' : 'f'
  r.t = Date.now()
}

function estadoSet(clave, preguntas) {
  const prog = progreso(clave)
  let vistas = 0, dominadas = 0, falladas = 0
  for (const q of preguntas) {
    const r = prog.q[q.id]
    if (!r) continue
    vistas++
    if (r.u === 'a') dominadas++; else falladas++
  }
  const notas = prog.intentos.filter(i => i.modo === 'examen').map(i => i.nota)
  return { prog, vistas, dominadas, falladas, mejor: notas.length ? Math.max(...notas) : null,
    ultimo: prog.intentos.at(-1) || null }
}

// Para el inicio (sin cargar el set): cuenta sobre el progreso guardado
function estadoResumen(entrada) {
  const prog = progreso(entrada.claveProg || (entrada.clave != null ? `id:${entrada.clave}` : entrada.id))
  const filas = Object.values(prog.q)
  const notas = prog.intentos.filter(i => i.modo === 'examen').map(i => i.nota)
  return {
    dominadas: Math.min(filas.filter(r => r.u === 'a').length, entrada.n || 0),
    falladas: filas.filter(r => r.u === 'f').length,
    vistas: filas.length,
    mejor: notas.length ? Math.max(...notas) : null,
  }
}

// ───────────────────────── enrutado ─────────────────────────
const RUTAS = [
  [/^\/$/, pintarInicio],
  [/^\/set\/(.+)$/, id => pintarConfig(decodeURIComponent(id))],
  [/^\/sesion$/, pintarSesion],
  [/^\/resultados$/, () => pintarResultados()],
  [/^\/intento\/(.+)\/(\d+)$/, (id, f) => pintarResultados(decodeURIComponent(id), f)],
  [/^\/soluciones\/(.+)$/, id => pintarSoluciones(decodeURIComponent(id))],
]

async function router() {
  pararReloj()
  const h = location.hash.replace(/^#/, '') || '/'
  // Con una sesión en marcha solo se sale con Terminar o Entregar
  if (S.enSesion && h !== '/sesion') { location.replace('#/sesion'); return }
  document.body.classList.toggle('en-sesion', !!S.enSesion)
  for (const [re, fn] of RUTAS) {
    const m = h.match(re)
    if (!m) continue
    try { await fn(...m.slice(1)) } catch (e) { pintarError(e) }
    document.title = `${S.tituloPagina ? S.tituloPagina + ' · ' : ''}Cuestionarios`
    return
  }
  location.hash = '#/'
}

function ir(hash) {
  if (location.hash === hash) router()
  else location.hash = hash
  window.scrollTo(0, 0)
}

const hrefSet = id => `#/set/${encodeURIComponent(id)}`

function pintarError(e) {
  console.error(e)
  app.innerHTML = `<section class="vacio">
    <h1>Algo ha fallado</h1><p>${esc(e.message || e)}</p>
    <a class="boton" href="#/">Volver al inicio</a></section>`
}

// ───────────────────────── iconos ─────────────────────────
const ico = (d, t = 20) => `<svg viewBox="0 0 24 24" width="${t}" height="${t}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const ICO = {
  practica: '<path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z"/>',
  examen: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/>',
  repaso: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  buscar: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  set: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  ajustes: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  flecha: '<path d="m9 6 6 6-6 6"/>',
  play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
  lista: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  diana: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>',
  trofeo: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  equis: '<path d="M6 6l12 12M18 6 6 18"/>',
  blanco: '<circle cx="12" cy="12" r="8"/>',
  bandera: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  enviar: '<path d="M22 2 11 13"/><path d="M22 2l-7 20-4-9-9-4z"/>',
  izq: '<path d="m15 6-6 6 6 6"/>',
  der: '<path d="m9 6 6 6-6 6"/>',
  engranaje: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  cerrar: '<path d="M6 6l12 12M18 6 6 18"/>',
  basura: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  mezclar: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  mas: '<path d="M12 5v14M5 12h14"/>',
  menos: '<path d="M5 12h14"/>',
  pregunta: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17h.01"/>',
  historial: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/>',
}
const dato = (icono, valor, titulo, cls = '') => `<span class="dato-ico ${cls}" title="${titulo}">${ico(icono, 15)}${valor}</span>`

// Color estable por asignatura (6 tonos en estilo.css: .tono-0 … .tono-5)
function tono(grupo) {
  let h = 0
  for (const c of String(grupo)) h = (h * 31 + c.codePointAt(0)) >>> 0
  return h % 6
}

// «Tema 8 · ReplicaSets…» → { num: '8', titulo: 'ReplicaSets…' }
function partirTitulo(s) {
  const m = String(s.titulo).match(/^Tema\s+(\d+)\s*[·:.\-–—]\s*(.+)$/i)
  if (m) return { num: m[1], titulo: m[2] }
  return { num: typeof s.orden === 'number' ? String(s.orden) : null, titulo: s.titulo }
}

// Qué hace cada botón rápido (mismas reglas en el inicio y en la página del set)
function poolRapido(set, prog, modo) {
  if (modo === 'falladas') return set.preguntas.filter(q => prog.q[q.id]?.u === 'f')
  if (modo === 'practica') {
    const pendientes = set.preguntas.filter(q => prog.q[q.id]?.u !== 'a')
    return pendientes.length ? pendientes : set.preguntas
  }
  return set.preguntas
}

function examenPorDefecto(examen, total) {
  const n = Math.min(examen?.preguntas || 20, total)
  const minutos = examen?.minutos ? Math.max(1, Math.round(examen.minutos * (examen.preguntas ? n / examen.preguntas : 1))) : 0
  return { n, minutos }
}

function cfgRapida(set, modo, pool) {
  const examen = modo === 'examen'
  const ex = examenPorDefecto(set.examen, pool.length)
  return { modo: examen ? 'examen' : 'practica', filtro: 'todas', categorias: [],
    n: examen ? ex.n : pool.length, minutos: examen ? ex.minutos : 0,
    barajar: true, barajarOpciones: set.barajarOpciones, priorizar: true, probMin: 0 }
}

async function empezarRapido(id, modo) {
  const set = S.set = await obtenerSet(id)
  if (!set.preguntas.length) return aviso('Este set no tiene preguntas válidas.', 'error')
  const pool = poolRapido(set, progreso(set.clave), modo)
  if (!pool.length) return aviso('No hay preguntas para repasar.', 'info')
  iniciarSesion(set, cfgRapida(set, modo, pool), pool)
}

// ───────────────────────── inicio ─────────────────────────
async function pintarInicio() {
  S.tituloPagina = ''
  if (!$('#lista-sets')) app.innerHTML = '<p class="cargando">Cargando…</p>'
  await cargarCatalogo()
  const ses = cargar('sesion')
  const sets = catalogoCompleto()
  const preguntas = sets.reduce((a, s) => a + (s.n || 0), 0)
  app.innerHTML = `
    ${ses ? `<div class="continuar">
      <span class="continuar-icono">${ico(ICO.play, 16)}</span>
      <div class="continuar-texto"><strong>${esc(partirTitulo(ses).titulo)}</strong>
        <span>${ses.modo === 'examen' ? 'Examen' : 'Práctica'} · ${ses.indice + 1} de ${ses.preguntas.length}</span></div>
      <div class="fila-botones"><button class="boton" data-accion="continuar">Continuar</button>
        <button class="boton fantasma" data-accion="descartar">Descartar</button></div></div>` : ''}
    <header class="portada">
      <h1>Temas</h1>
      ${sets.length > 3 ? `<label class="buscador">${ico(ICO.buscar, 18)}<input type="search" id="buscar" placeholder="Buscar" value="${esc(S.busqueda)}" aria-label="Buscar"></label>` : ''}
    </header>
    <nav class="filtro-grupos" id="filtro-grupos" aria-label="Asignaturas"></nav>
    <div id="lista-sets"></div>`
  pintarListaSets()
}

function pintarListaSets() {
  const cont = $('#lista-sets')
  if (!cont) return
  const sets = catalogoCompleto()
  const nav = $('#filtro-grupos')
  if (!sets.length) {
    nav.innerHTML = ''
    cont.innerHTML = `<section class="vacio">
      <span class="vacio-icono">${ico(ICO.set, 28)}</span>
      <h2>Sin temas todavía</h2>
      <p>${S.fuente ? 'Añade un <code>.json</code> a <code>herramientas/cuestionarios/sets/</code>.' : 'Arrastra aquí un <code>.json</code>.'}</p>
      <button class="boton" data-accion="importar">Importar</button></section>`
    return
  }
  const grupos = [...new Set(sets.map(s => s.grupo))]
  if (S.grupo && !grupos.includes(S.grupo)) S.grupo = ''
  nav.innerHTML = grupos.length > 1 ? [['', 'Todas'], ...grupos.map(g => [g, g])].map(([v, t]) =>
    `<button class="chip-filtro${(S.grupo || '') === v ? ' activo' : ''}" data-accion="grupo" data-g="${esc(v)}" aria-pressed="${(S.grupo || '') === v}">
      ${esc(t)} <span>${v ? sets.filter(s => s.grupo === v).length : sets.length}</span></button>`).join('') : ''
  const q = S.busqueda.trim().toLowerCase()
  const visibles = sets.filter(s => (!S.grupo || s.grupo === S.grupo) &&
    (!q || `${s.titulo} ${s.grupo} ${s.descripcion || ''}`.toLowerCase().includes(q)))
  const porGrupo = new Map()
  for (const s of visibles) {
    if (!porGrupo.has(s.grupo)) porGrupo.set(s.grupo, [])
    porGrupo.get(s.grupo).push(s)
  }
  cont.innerHTML = visibles.length ? [...porGrupo].map(([g, lista]) => `
    <section class="grupo">
      ${grupos.length > 1 && !S.grupo ? `<h2 class="grupo-titulo">${esc(g)}</h2>` : ''}
      <div class="lista-sets">${lista.map(filaSet).join('')}</div>
    </section>`).join('') : `<p class="nada">Ningún tema coincide con «${esc(S.busqueda)}».</p>`
}

function filaSet(s) {
  const e = estadoResumen(s)
  const pct = s.n ? redondo(100 * e.dominadas / s.n) : 0
  const roto = s.errores?.length && !s.n
  const { num, titulo } = partirTitulo(s)
  const id = esc(s.id)
  return `<article class="fila-set tono-${tono(s.grupo)}${roto ? ' rota' : ''}">
    <a class="fila-principal" href="${roto ? '#/' : hrefSet(s.id)}" ${roto ? 'aria-disabled="true"' : ''}>
      <span class="insignia-tema">${num ? esc(num) : ico(ICO.set, 22)}</span>
      <span class="fila-info">
        <span class="fila-titulo">${esc(titulo)}</span>
        <span class="fila-meta">${roto ? 'Fichero con errores' : dato(ICO.lista, s.n, 'Preguntas')}${e.vistas && !roto ? dato(ICO.diana, `${pct} %`, 'Dominado', 'pct') : ''}${e.falladas && !roto ? dato(ICO.repaso, e.falladas, 'Por repasar', 'rojo') : ''}${e.mejor != null ? dato(ICO.trofeo, nota10(e.mejor), 'Mejor examen', 'oro') : ''}</span>
        ${e.vistas && !roto ? `<span class="barra"><span style="width:${pct}%"></span></span>` : ''}
      </span>
    </a>
    ${roto ? '' : `<div class="fila-acciones">
      <button class="boton" data-accion="empezar" data-id="${id}" data-modo="practica">Practicar</button>
      <button class="boton naranja" data-accion="empezar" data-id="${id}" data-modo="examen">Examen</button>
    </div>`}
    ${s.errores?.length ? `<details class="errores"><summary>${roto ? 'Ver error' : plural(s.errores.length, 'pregunta omitida', 'preguntas omitidas')}</summary>
      <ul>${s.errores.slice(0, 8).map(x => `<li>${esc(x)}</li>`).join('')}${s.errores.length > 8 ? `<li>… y ${s.errores.length - 8} más</li>` : ''}</ul>
      <p class="ruta">${esc(s.ruta)}</p></details>` : ''}
    ${s.importado ? `<button class="quitar" data-accion="quitar-importado" data-id="${id}" title="Quitar" aria-label="Quitar">×</button>` : ''}
  </article>`
}

// ───────────────────────── página del set ─────────────────────────
async function pintarConfig(id) {
  app.innerHTML = '<p class="cargando">Cargando…</p>'
  const set = S.set = await obtenerSet(id)
  S.tituloPagina = set.titulo
  const total = set.preguntas.length
  if (!total) throw new Error(`El set «${set.titulo}» no tiene preguntas válidas.${set.errores.length ? ' Primer error: ' + set.errores[0] : ''}`)
  const e = estadoSet(set.clave, set.preguntas)
  const cats = contarCategorias(set.preguntas)
  const pendientes = set.preguntas.filter(q => e.prog.q[q.id]?.u !== 'a').length
  const nuevas = total - e.vistas
  const prev = cargar(`cfg:${set.clave}`, {})
  const modo = prev.modo || 'practica'
  const filtro = prev.filtro || 'todas'
  const catsElegidas = prev.categorias?.filter(c => cats[c]) || []
  const { num, titulo } = partirTitulo(set)
  const pctDom = redondo(100 * e.dominadas / total)
  const practicaN = poolRapido(set, e.prog, 'practica').length
  const ex = examenPorDefecto(set.examen, total)

  const hayProgreso = e.vistas > 0 || e.prog.intentos.length > 0
  const tile = (v, t, icono, n) => `<label class="tile${n ? '' : ' apagada'}"><input type="radio" name="filtro" value="${v}" ${filtro === v && n ? 'checked' : ''} ${n ? '' : 'disabled'}>
    <span class="tile-icono">${ico(icono, 20)}</span><span class="tile-texto">${t}</span><span class="tile-n">${n}</span></label>`
  const interruptor = (nombre, icono, titulo, ayuda, activo, desactivado) => `<label class="interruptor">
    <input type="checkbox" name="${nombre}" ${activo ? 'checked' : ''} ${desactivado ? 'disabled' : ''}>
    <span class="interruptor-icono">${ico(icono, 20)}</span>
    <span class="interruptor-texto"><strong>${titulo}</strong><small>${ayuda}</small></span>
    <span class="pista"></span></label>`

  app.innerHTML = `
    <a class="volver" href="#/">← Temas</a>
    <header class="cab-set tono-${tono(set.grupo)}">
      <span class="insignia-tema grande">${num ? esc(num) : ico(ICO.set, 26)}</span>
      <div class="cab-titulo">
        <p class="grupo-set">${esc(set.grupo)}</p>
        <h1>${esc(titulo)}</h1>
      </div>
      <button class="boton fantasma icono ajustes-btn" data-accion="personalizar" title="Personalizar" aria-label="Personalizar">${ico(ICO.engranaje, 22)}</button>
    </header>

    ${set.errores.length ? `<details class="errores bloque"><summary>${plural(set.errores.length, 'pregunta omitida por errores', 'preguntas omitidas por errores')}</summary>
      <ul>${set.errores.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}

    <section class="estado-set">
      <div class="dato"><div class="ico-c">${ico(ICO.diana, 24)}</div><strong>${pctDom} %</strong><span>Tema dominado</span>
        <i class="mini-barra"><b style="width:${pctDom}%"></b></i></div>
      <div class="dato ok"><div class="ico-c">${ico(ICO.check, 24)}</div><strong>${e.dominadas}<small>/${total}</small></strong><span>Preguntas acertadas</span></div>
      <div class="dato ${e.falladas ? 'ko' : 'neutro'}"><div class="ico-c">${ico(ICO.repaso, 24)}</div><strong>${e.falladas}</strong><span>Por repasar</span></div>
      <div class="dato oro"><div class="ico-c">${ico(ICO.trofeo, 24)}</div><strong>${e.mejor != null ? nota10(e.mejor) : '–'}</strong><span>Mejor examen</span></div>
    </section>

    <div class="modos-rapidos">
      <button class="modo-card" data-accion="empezar" data-id="${esc(set.id)}" data-modo="practica">
        <span class="modo-icono">${ico(ICO.practica, 26)}</span>
        <span class="modo-texto"><strong>Practicar</strong><small>${dato(ICO.lista, practicaN, 'Preguntas')}</small></span>
        <span class="modo-flecha">${ico(ICO.flecha, 22)}</span>
      </button>
      <button class="modo-card examen" data-accion="empezar" data-id="${esc(set.id)}" data-modo="examen">
        <span class="modo-icono">${ico(ICO.examen, 26)}</span>
        <span class="modo-texto"><strong>Examen</strong><small>${dato(ICO.lista, ex.n, 'Preguntas')}${ex.minutos ? dato(ICO.examen, `${ex.minutos} min`, 'Tiempo') : ''}</small></span>
        <span class="modo-flecha">${ico(ICO.flecha, 22)}</span>
      </button>
      ${e.falladas ? `<button class="modo-card repaso" data-accion="empezar" data-id="${esc(set.id)}" data-modo="falladas">
        <span class="modo-icono">${ico(ICO.repaso, 26)}</span>
        <span class="modo-texto"><strong>Repasar falladas</strong><small>${dato(ICO.lista, e.falladas, 'Preguntas')}</small></span>
        <span class="modo-flecha">${ico(ICO.flecha, 22)}</span>
      </button>` : ''}
      <a class="modo-card ver" href="#/soluciones/${encodeURIComponent(set.id)}">
        <span class="modo-icono">${ico(ICO.set, 26)}</span>
        <span class="modo-texto"><strong>Ver preguntas</strong><small>${dato(ICO.lista, total, 'Preguntas')}</small></span>
        <span class="modo-flecha">${ico(ICO.flecha, 22)}</span>
      </a>
    </div>

    <dialog class="modal" id="modal-config" aria-labelledby="modal-titulo">
      <form id="config" class="config">
        <div class="modal-cab">
          <span class="summary-icono">${ico(ICO.engranaje, 22)}</span>
          <div class="summary-texto"><h2 id="modal-titulo">Personalizar</h2><small>${esc(titulo)}</small></div>
          <button type="button" class="boton fantasma icono" data-accion="cerrar-modal" aria-label="Cerrar" title="Cerrar">${ico(ICO.cerrar, 20)}</button>
        </div>
        <div class="modal-cuerpo">
        <div class="modal-col">
        <section class="paso">
          <h3>¿Qué quieres hacer?</h3>
          <div class="segmentado">
            <label><input type="radio" name="modo" value="practica" ${modo === 'practica' ? 'checked' : ''}><span>${ico(ICO.practica, 18)} Práctica</span></label>
            <label><input type="radio" name="modo" value="examen" ${modo === 'examen' ? 'checked' : ''}><span>${ico(ICO.examen, 18)} Examen</span></label>
          </div>
        </section>

        <section class="paso">
          <h3>¿Con qué preguntas?</h3>
          <div class="tiles">
            ${tile('todas', 'Todas', ICO.lista, total)}
            ${tile('pendientes', 'No dominadas', ICO.diana, pendientes)}
            ${tile('falladas', 'Falladas', ICO.repaso, e.falladas)}
            ${tile('nuevas', 'Sin responder', ICO.pregunta, nuevas)}
          </div>
        </section>

        ${Object.keys(cats).length > 1 ? `<section class="paso">
          <h3>¿De qué apartados?
            <span class="selector-mini" role="group" aria-label="Seleccionar apartados">
              <button type="button" data-accion="cats-todas">Todos</button><button type="button" data-accion="cats-ninguna">Ninguno</button></span></h3>
          <div class="opciones-filtro">
            ${Object.entries(cats).map(([c, n]) => `<label class="pastilla"><input type="checkbox" name="cat" value="${esc(c)}" ${!catsElegidas.length || catsElegidas.includes(c) ? 'checked' : ''}>
              ${esc(c)} <span class="contador">${n}</span></label>`).join('')}
          </div></section>` : ''}
        </div>

        <div class="modal-col">
        <section class="paso">
          <h3>¿Cuántas preguntas?</h3>
          <div class="control">
            <div class="control-cab">
              <span class="control-valor"><strong id="val-n">0</strong><span id="de-n"></span></span>
            </div>
            <input type="range" class="deslizador" name="n" min="1" max="${total}" step="1" aria-label="Número de preguntas">
            <div class="chips-rapidos" role="group" aria-label="Atajos">
              <button type="button" data-accion="n" data-n="10">10</button><button type="button" data-accion="n" data-n="20">20</button><button type="button" data-accion="n" data-n="todas">Todas</button>
            </div>
          </div>
        </section>

        <section class="paso solo-examen">
          <h3>¿Cuánto tiempo?</h3>
          <div class="control">
            <div class="control-cab">
              <span class="control-valor"><strong id="val-min">–</strong></span>
            </div>
            <input type="range" class="deslizador" name="minutos" min="0" max="${Math.max(120, (set.examen.minutos || 0) * 2)}" step="1" aria-label="Minutos">
            <div class="chips-rapidos" role="group" aria-label="Atajos de tiempo">
              <button type="button" data-accion="min" data-m="0">Sin límite</button><button type="button" data-accion="min" data-m="15">15</button><button type="button" data-accion="min" data-m="30">30</button><button type="button" data-accion="min" data-m="45">45</button><button type="button" data-accion="min" data-m="60">60</button>
            </div>
          </div>
        </section>

        ${set.preguntas.some(q => q.probabilidad != null) ? `<section class="paso">
          <h3>Probabilidad de examen</h3>
          <div class="interruptores">
            ${interruptor('priorizar', ICO.examen, 'Priorizar las más probables', 'Con pocas preguntas salen primero las de mayor probabilidad', prev.priorizar !== false, false)}
          </div>
          <label class="etiqueta-campo" style="display:block;margin-top:10px">Probabilidad mínima
            <select name="probMin">${[0, 40, 60, 80].map(v => `<option value="${v}" ${(+prev.probMin || 0) === v ? 'selected' : ''}>${v ? `${v} % o más` : 'Todas'}</option>`).join('')}</select></label>
        </section>` : ''}

        <section class="paso">
          <h3>¿En qué orden?</h3>
          <div class="interruptores">
            ${interruptor('barajar', ICO.mezclar, 'Preguntas mezcladas', 'Salen en orden aleatorio', prev.barajar !== false, false)}
            ${interruptor('barajarOpciones', ICO.mezclar, 'Respuestas mezcladas', 'La correcta cambia de letra', prev.barajarOpciones !== false, !set.barajarOpciones)}
          </div>
        </section>
        </div>

        </div>
        <div class="modal-pie empezar">
          <button class="boton grande" type="submit">${ico(ICO.play, 18)} Empezar</button>
          <span id="resumen-config"></span>
        </div>
      </form>
    </dialog>

    <section class="historial">
      <div class="hist-cab">
        <h2>${ico(ICO.historial, 22)} Historial</h2>
        <button class="boton fantasma peligro" data-accion="restablecer" ${hayProgreso ? '' : 'disabled'} title="Borra tus aciertos y el historial de este tema">${ico(ICO.basura, 18)} Reiniciar progreso</button>
      </div>
      ${e.prog.intentos.length ? `<div class="tabla"><table><thead><tr><th>Fecha</th><th>Modo</th><th>Acierto</th><th>Nota</th><th>Tiempo</th><th></th></tr></thead><tbody>
      ${e.prog.intentos.slice(-15).reverse().map(i => `<tr${i.res ? ` class="clicable" data-accion="ver-intento" data-id="${esc(set.id)}" data-fecha="${i.fecha}"` : ''}>
        <td>${fecha(i.fecha)}</td>
        <td><span class="modo-chip ${i.modo}">${ico(i.modo === 'examen' ? ICO.examen : ICO.practica, 14)} ${i.modo === 'examen' ? 'Examen' : 'Práctica'}</span></td>
        <td>${i.aciertos}/${i.n}</td><td class="${i.aprobado ? 'ok' : 'ko'}">${nota10(i.nota)}</td><td>${tiempo(i.seg)}</td>
        <td class="ver">${i.res ? ico(ICO.der, 18) : ''}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="vacio-hist">${ico(ICO.historial, 28)}<p>Aún no hay intentos</p></div>`}
    </section>`

  const form = $('#config')
  const nInput = form.elements.n, minInput = form.elements.minutos
  let tocadoN = prev.n != null, tocadoMin = false
  nInput.value = prev.n || total
  const pintarDesl = inp => { const lo = +inp.min, hi = +inp.max || 1; inp.style.setProperty('--p', `${hi > lo ? 100 * (inp.value - lo) / (hi - lo) : 0}%`) }
  const actualizar = () => {
    const disponibles = poolDesdeForm(set, form, e.prog).length
    const examen = form.elements.modo.value === 'examen'
    form.classList.toggle('es-examen', examen)
    nInput.max = Math.max(1, disponibles)
    nInput.disabled = !disponibles
    if (!disponibles) tocadoN = false // al volver a haber preguntas, se recupera el valor por defecto
    if (!tocadoN || !(+nInput.value > 0)) nInput.value = examen ? examenPorDefecto(set.examen, disponibles).n : disponibles
    if (+nInput.value > disponibles) nInput.value = disponibles
    if (!tocadoMin) {
      const m = set.examen.minutos
      minInput.value = m ? Math.max(1, Math.round(m * (set.examen.preguntas ? +nInput.value / set.examen.preguntas : 1))) : 0
    }
    const n = +nInput.value
    $('#val-n').textContent = disponibles ? n : 0
    $('#de-n').textContent = disponibles ? ` de ${disponibles} ${disponibles === 1 ? 'pregunta' : 'preguntas'}` : ' preguntas disponibles'
    $('#val-min').textContent = +minInput.value ? `${minInput.value} min` : 'Sin límite'
    pintarDesl(nInput); pintarDesl(minInput)
    $$('[data-accion=n]', form).forEach(b => b.classList.toggle('activo', b.dataset.n === 'todas' ? n === disponibles : +b.dataset.n === n))
    $$('[data-accion=min]', form).forEach(b => b.classList.toggle('activo', +b.dataset.m === (+minInput.value || 0)))
    $('#resumen-config').textContent = disponibles
      ? `${n} de ${disponibles}${examen && +minInput.value ? ` · ${minInput.value} min` : ''}`
      : 'Ninguna con estos filtros'
    form.querySelector('[type=submit]').disabled = !disponibles || !n
  }
  form.addEventListener('change', ev => {
    if (ev.target === nInput) tocadoN = true
    if (ev.target === minInput) tocadoMin = true
    actualizar()
  })
  nInput.addEventListener('input', () => { tocadoN = true; actualizar() })
  minInput.addEventListener('input', () => { tocadoMin = true; actualizar() })
  form.addEventListener('submit', ev => {
    ev.preventDefault()
    const cfg = leerConfig(form)
    guardar(`cfg:${set.clave}`, { ...cfg, n: tocadoN ? cfg.n : null })
    iniciarSesion(set, cfg, poolDesdeForm(set, form, e.prog))
  })
  form._actualizar = actualizar
  form._tocarN = () => { tocadoN = true }
  form._tocarMin = () => { tocadoMin = true }
  if (!form.elements.filtro.value) form.querySelector('[name=filtro]:not(:disabled)').checked = true
  actualizar()
}

function leerConfig(form) {
  const f = form.elements
  return {
    modo: f.modo.value,
    filtro: f.filtro.value || 'todas',
    categorias: $$('[name=cat]:checked', form).map(i => i.value),
    n: Math.max(1, parseInt(f.n.value, 10) || 1),
    minutos: f.modo.value === 'examen' ? Math.max(0, parseFloat(f.minutos.value) || 0) : 0,
    barajar: f.barajar.checked,
    barajarOpciones: f.barajarOpciones.checked && !f.barajarOpciones.disabled,
    priorizar: f.priorizar ? f.priorizar.checked : true,
    probMin: f.probMin ? +f.probMin.value || 0 : 0,
  }
}

function poolDesdeForm(set, form, prog) {
  const cfg = leerConfig(form)
  const hayCats = $$('[name=cat]', form).length > 0
  return set.preguntas.filter(q => {
    if (hayCats && !cfg.categorias.includes(q.categoria)) return false
    if (cfg.probMin && (q.probabilidad ?? 0) < cfg.probMin) return false
    const r = prog.q[q.id]
    if (cfg.filtro === 'falladas') return r?.u === 'f'
    if (cfg.filtro === 'nuevas') return !r
    if (cfg.filtro === 'pendientes') return r?.u !== 'a'
    return true
  })
}

// ───────────────────────── sesión ─────────────────────────
function iniciarSesion(set, cfg, pool) {
  let lista
  if (cfg.priorizar !== false && pool.some(q => q.probabilidad != null)) {
    // primero las más probables (empates al azar), luego se mezclan si procede
    lista = barajar(pool).sort((a, b) => (b.probabilidad ?? -1) - (a.probabilidad ?? -1)).slice(0, cfg.n)
    if (cfg.barajar) lista = barajar(lista)
    else { const pos = new Map(pool.map((q, i) => [q, i])); lista.sort((a, b) => pos.get(a) - pos.get(b)) }
  } else {
    lista = (cfg.barajar ? barajar(pool) : [...pool]).slice(0, cfg.n)
  }
  if (!lista.length) return aviso('No hay preguntas con esos filtros.', 'error')
  const ahora = Date.now()
  S.sesion = {
    setId: set.id, clave: set.clave, titulo: set.titulo, cfg, modo: cfg.modo,
    preguntas: lista.map(q => {
      const letras = q.opciones.map(o => o.letra)
      return { id: q.id, orden: cfg.barajarOpciones && q.barajar ? barajar(letras) : letras }
    }),
    respuestas: {}, comprobadas: {}, marcadas: {},
    indice: 0, inicio: ahora,
    fin: cfg.minutos ? ahora + cfg.minutos * 60000 : null,
  }
  guardarSesion()
  ir('#/sesion')
}

const guardarSesion = () => guardar('sesion', S.sesion)

async function asegurarSet(id) {
  if (!S.set || S.set.id !== id) S.set = await obtenerSet(id)
  return S.set
}

async function pintarSesion() {
  S.sesion = S.sesion || cargar('sesion')
  if (!S.sesion) return ir('#/')
  const set = await asegurarSet(S.sesion.setId)
  S.tituloPagina = set.titulo
  // Si el fichero ha cambiado, se quitan las preguntas que ya no existen
  const ids = new Set(set.preguntas.map(q => q.id))
  const antes = S.sesion.preguntas.length
  S.sesion.preguntas = S.sesion.preguntas.filter(p => ids.has(p.id))
  if (!S.sesion.preguntas.length) { borrar('sesion'); S.sesion = null; throw new Error('Las preguntas de esta sesión ya no están en el set.') }
  if (S.sesion.preguntas.length !== antes) aviso('El set ha cambiado: se han quitado preguntas que ya no existen.')
  S.sesion.indice = Math.min(S.sesion.indice, S.sesion.preguntas.length - 1)
  if (S.sesion.fin && Date.now() >= S.sesion.fin) return terminar(true)
  S.enSesion = true
  document.body.classList.add('en-sesion')
  pintarPregunta()
  arrancarReloj()
}

const preguntaDe = id => S.set.preguntas.find(q => q.id === id)

function estadoPregunta(p) {
  const ses = S.sesion, q = preguntaDe(p.id), sel = ses.respuestas[p.id] || []
  if (ses.modo === 'practica' && ses.comprobadas[p.id]) return igual(sel, q.correctas) ? 'ok' : 'ko'
  return sel.length ? 'respondida' : ''
}

function pintarPregunta() {
  const ses = S.sesion, set = S.set
  const p = ses.preguntas[ses.indice], q = preguntaDe(p.id)
  const sel = ses.respuestas[p.id] || []
  const practica = ses.modo === 'practica'
  const comprobada = practica && !!ses.comprobadas[p.id]
  const multi = q.correctas.length > 1
  const n = ses.preguntas.length
  const ultima = ses.indice === n - 1
  const opcion = new Map(q.opciones.map(o => [o.letra, o]))
  const visible = l => LETRAS[p.orden.indexOf(l)]
  const acierto = comprobada && igual(sel, q.correctas)
  const hechas = ses.preguntas.filter(x => estadoPregunta(x)).length

  app.innerHTML = `
  <section class="sesion ${practica ? 'practica' : 'examen'}">
    <div class="sesion-cab">
      <div class="sesion-titulo"><strong>${esc(set.titulo)}</strong><span>${practica ? 'Práctica' : 'Examen'}</span></div>
      <div class="sesion-der">
        <span id="reloj" class="reloj" aria-label="Tiempo"></span>
        <button class="boton ${practica ? 'fantasma' : 'naranja'}" data-accion="terminar">${ico(practica ? ICO.bandera : ICO.enviar, 18)} ${practica ? 'Terminar' : 'Entregar'}</button>
      </div>
    </div>
    <div class="progreso">
      <div class="barra"><span style="width:${100 * hechas / n}%"></span></div>
      <span>Pregunta <strong>${ses.indice + 1}</strong> de ${n}</span>
    </div>
    <nav class="mapa" aria-label="Preguntas">${ses.preguntas.map((x, i) => {
      const est = estadoPregunta(x)
      return `<button class="celda ${est}${i === ses.indice ? ' actual' : ''}${ses.marcadas[x.id] ? ' marcada' : ''}" data-accion="ir" data-i="${i}" aria-label="Pregunta ${i + 1}${est === 'ok' ? ', acertada' : est === 'ko' ? ', fallada' : est ? ', respondida' : ''}${ses.marcadas[x.id] ? ', marcada' : ''}">${i + 1}</button>`
    }).join('')}</nav>

    <article class="pregunta${practica ? '' : ' con-marca'}" aria-labelledby="enunciado">
      ${!practica ? `<button class="marcar-esquina${ses.marcadas[p.id] ? ' activo' : ''}" data-accion="marcar" title="${ses.marcadas[p.id] ? 'Quitar la marca' : 'Marcar para revisar'} (M)" aria-label="Marcar para revisar" aria-pressed="${!!ses.marcadas[p.id]}">${ico(ICO.bandera, 20)}</button>` : ''}
      <div class="pregunta-meta">
        ${multi ? `<span class="chip aviso-multi">Elige ${q.correctas.length}</span>` : ''}
      </div>
      <div class="enunciado" id="enunciado">${md(q.texto)}</div>
      <div class="opciones" role="${multi ? 'group' : 'radiogroup'}">
        ${p.orden.map((l, i) => {
          const o = opcion.get(l), elegida = sel.includes(l), correcta = q.correctas.includes(l)
          let cls = elegida ? 'elegida' : ''
          let marca = ''
          if (comprobada) {
            if (correcta && elegida) { cls = 'correcta elegida'; marca = '<span class="marca-op">✓</span>' }
            else if (correcta) { cls = 'perdida'; marca = '<span class="marca-op">✓</span>' }
            else if (elegida) { cls = 'incorrecta elegida'; marca = '<span class="marca-op">✗</span>' }
            else cls = 'apagada'
          }
          return `<button class="opcion ${cls} ${multi ? 'multi' : ''}" data-accion="elegir" data-letra="${esc(l)}" ${comprobada ? 'disabled' : ''}
              role="${multi ? 'checkbox' : 'radio'}" aria-checked="${elegida}">
            <span class="letra">${LETRAS[i]}</span>
            <span class="texto">${md(o.texto, true)}${comprobada && o.nota ? `<span class="nota-op">${md(o.nota, true)}</span>` : ''}</span>${marca}
          </button>`
        }).join('')}
      </div>
      ${comprobada ? `<div class="feedback ${acierto ? 'ok' : 'ko'}" role="status">
        <p class="veredicto">${acierto ? '✓ Correcto' : sel.length ? '✗ Incorrecto' : 'Sin responder'}${acierto ? '' : ` · la respuesta correcta es <strong>${q.correctas.map(visible).sort().join(', ')}</strong>`}</p>
        ${q.explicacion ? `<div class="explicacion">${md(q.explicacion)}</div>` : ''}
      </div>` : ''}
    </article>

    <div class="sesion-pie">
      <button class="boton fantasma icono" data-accion="anterior" ${ses.indice === 0 ? 'disabled' : ''} title="Anterior" aria-label="Anterior">${ico(ICO.izq)}</button>
      <span class="pie-derecha">
      ${practica && !comprobada
        ? `<button class="boton" data-accion="comprobar" id="principal" ${sel.length ? '' : 'disabled'}>Comprobar</button>
           <button class="boton fantasma" data-accion="siguiente" ${ultima ? 'disabled' : ''}>Siguiente ${ico(ICO.der, 18)}</button>`
        : ultima
          ? `<button class="boton ${practica ? '' : 'naranja'}" data-accion="terminar" id="principal">${practica ? 'Ver resultados' : `${ico(ICO.enviar, 18)} Entregar`}</button>`
          : `<button class="boton" data-accion="siguiente" id="principal">Siguiente ${ico(ICO.der, 18)}</button>`}
      </span>
    </div>
  </section>`
  actualizarReloj()
  const mapa = $('.mapa'), actual = $('.mapa .actual')
  if (mapa && actual) mapa.scrollTop = actual.offsetTop - mapa.clientHeight / 2 + actual.offsetHeight / 2
  if (comprobada) $('#principal')?.focus({ preventScroll: true })
}

function elegir(letra) {
  const ses = S.sesion, p = ses.preguntas[ses.indice], q = preguntaDe(p.id)
  if (ses.modo === 'practica' && ses.comprobadas[p.id]) return
  const multi = q.correctas.length > 1
  let sel = ses.respuestas[p.id] || []
  if (multi) sel = sel.includes(letra) ? sel.filter(l => l !== letra) : [...sel, letra]
  else sel = sel[0] === letra && ses.modo === 'examen' ? [] : [letra]
  if (sel.length) ses.respuestas[p.id] = sel
  else delete ses.respuestas[p.id]
  if (ses.modo === 'practica' && !multi) return comprobar()
  guardarSesion()
  pintarPregunta()
}

function comprobar() {
  const ses = S.sesion, p = ses.preguntas[ses.indice], q = preguntaDe(p.id)
  const sel = ses.respuestas[p.id] || []
  if (!sel.length || ses.comprobadas[p.id]) return
  ses.comprobadas[p.id] = true
  const prog = progreso(ses.clave)
  registrar(prog, p.id, igual(sel, q.correctas))
  guardar(`prog:${ses.clave}`, prog)
  guardarSesion()
  pintarPregunta()
}

function mover(i) {
  const ses = S.sesion
  if (i < 0 || i >= ses.preguntas.length) return
  ses.indice = i
  guardarSesion()
  pintarPregunta()
  $('.pregunta')?.scrollIntoView({ block: 'nearest' })
}

function terminar(auto = false) {
  const ses = S.sesion, set = S.set
  if (!ses) return
  if (!auto) {
    const sinResponder = ses.preguntas.filter(p => !(ses.respuestas[p.id] || []).length).length
    const marcadas = ses.preguntas.filter(p => ses.marcadas[p.id]).length
    const avisos = []
    if (sinResponder) avisos.push(plural(sinResponder, 'pregunta sin responder', 'preguntas sin responder'))
    if (marcadas && ses.modo === 'examen') avisos.push(plural(marcadas, 'pregunta marcada', 'preguntas marcadas'))
    if (avisos.length && !confirm(`Tienes ${avisos.join(' y ')}. ¿${ses.modo === 'examen' ? 'Entregar' : 'Terminar'} de todos modos?`)) return
  }
  pararReloj()
  S.enSesion = false
  document.body.classList.remove('en-sesion')
  const filas = ses.preguntas.map(p => {
    const q = preguntaDe(p.id), sel = ses.respuestas[p.id] || []
    return { id: p.id, orden: p.orden, sel, marcada: !!ses.marcadas[p.id], categoria: q.categoria,
      estado: !sel.length ? 'blanco' : igual(sel, q.correctas) ? 'ok' : 'ko' }
  })
  const n = filas.length
  const aciertos = filas.filter(f => f.estado === 'ok').length
  const fallos = filas.filter(f => f.estado === 'ko').length
  const blanco = n - aciertos - fallos
  // En práctica solo puntúa lo respondido; en examen, todo (las de en blanco cuentan como 0)
  const base = n
  const puntos = aciertos - fallos * set.penalizacion
  const nota = base ? Math.round(Math.max(0, puntos) / base * 100) / 10 : 0
  const seg = Math.round(((ses.fin ? Math.min(Date.now(), ses.fin) : Date.now()) - ses.inicio) / 1000)
  const res = {
    setId: set.id, clave: ses.clave, titulo: set.titulo, modo: ses.modo, cfg: ses.cfg, fecha: Date.now(),
    filas, n, base, aciertos, fallos, blanco, nota, seg, penalizacion: set.penalizacion, umbral: set.aprobado,
    aprobado: base ? nota * 10 >= set.aprobado : null, agotado: auto && !!ses.fin,
  }
  // Progreso: en examen se registra todo al entregar; en práctica, lo no comprobado que tenga respuesta
  const prog = progreso(ses.clave)
  for (const f of filas) {
    if (ses.modo === 'practica' && (ses.comprobadas[f.id] || f.estado === 'blanco')) continue
    registrar(prog, f.id, f.estado === 'ok')
  }
  if (base) prog.intentos.push({ fecha: res.fecha, modo: res.modo, n, aciertos, fallos, blanco, nota, seg, aprobado: res.aprobado, res })
  prog.intentos = prog.intentos.slice(-50)
  prog.intentos.slice(0, -25).forEach(i => { delete i.res })
  guardar(`prog:${ses.clave}`, prog)
  guardar('resultado', res)
  borrar('sesion')
  S.sesion = null
  S.filtroRevision = 'todas'
  if (res.agotado) aviso('Se ha acabado el tiempo: examen entregado.', 'info')
  ir('#/resultados')
}

// Temporizador
function arrancarReloj() {
  pararReloj()
  S.reloj = setInterval(actualizarReloj, 1000)
}
function pararReloj() {
  if (S.reloj) clearInterval(S.reloj)
  S.reloj = null
}
function actualizarReloj() {
  const el = $('#reloj'), ses = S.sesion
  if (!el || !ses) return
  if (ses.fin) {
    const queda = (ses.fin - Date.now()) / 1000
    if (queda <= 0) return terminar(true)
    el.textContent = `Quedan ${tiempo(queda)}`
    el.classList.toggle('poco', queda < 60 || queda < (ses.fin - ses.inicio) / 1000 * 0.1)
    el.title = 'Tiempo restante'
  } else {
    el.textContent = `Llevas ${tiempo((Date.now() - ses.inicio) / 1000)}`
    el.title = 'Tiempo transcurrido'
  }
}

// ───────────────────────── resultados y revisión ─────────────────────────
async function pintarResultados(idSet, fechaIntento) {
  let res
  if (idSet) {
    const set0 = await obtenerSet(idSet)
    res = progreso(set0.clave).intentos.find(i => String(i.fecha) === fechaIntento)?.res
    if (!res) throw new Error('Este intento es anterior a la función de detalle y no se guardaron sus respuestas.')
    res.setId = set0.id
  } else res = cargar('resultado')
  if (!res) return ir('#/')
  S.resVista = res
  S.filtroRevision = 'todas'
  const set = await asegurarSet(res.setId)
  S.tituloPagina = `Resultados · ${set.titulo}`
  const base = res.n
  const pct = base ? redondo(100 * res.aciertos / base) : 0
  const clase = res.aprobado == null ? 'sin-nota' : res.aprobado ? 'aprobado' : 'suspenso'
  const porCat = {}
  for (const f of res.filas) {
    const c = porCat[f.categoria] || (porCat[f.categoria] = { n: 0, ok: 0 })
    c.n++
    if (f.estado === 'ok') c.ok++
  }
  const cats = Object.entries(porCat).sort((a, b) => a[1].ok / a[1].n - b[1].ok / b[1].n)
  const repasables = res.filas.filter(f => f.estado !== 'ok' && preguntaDe(f.id)).length
  const R = 54, C = 2 * Math.PI * R

  app.innerHTML = `
    <a class="volver" href="${hrefSet(set.id)}">← ${esc(set.titulo)}</a>
    <section class="resultado ${clase}">
      <div class="anillo" role="img" aria-label="${pct} % de aciertos">
        <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="${R}" class="fondo"/><circle cx="60" cy="60" r="${R}" class="valor"
          stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - (base ? res.aciertos / base : 0))}"/></svg>
        <div><strong>${pct}%</strong><span>aciertos</span></div>
      </div>
      <div class="resultado-datos">
        <p class="veredicto-final">${res.aprobado == null ? 'Sin respuestas' : `${res.aprobado ? 'Aprobado' : 'Suspenso'} <span>· nota ${nota10(res.nota)} / 10</span>`}</p>
        <p class="detalle">${res.modo === 'examen' ? 'Examen' : 'Práctica'} · ${plural(res.n, 'pregunta', 'preguntas')} · ${tiempo(res.seg)}${res.agotado ? ' (tiempo agotado)' : ''}</p>
        <div class="contadores">
          <span class="ok" title="Aciertos">${ico(ICO.check, 22)}${res.aciertos}</span>
          <span class="ko" title="Fallos">${ico(ICO.equis, 22)}${res.fallos}</span>
          <span class="blanco" title="En blanco">${ico(ICO.blanco, 22)}${res.blanco}</span>
        </div>
        <div class="fila-botones">
          ${repasables ? `<button class="boton" data-accion="repetir-falladas">Practicar las ${repasables} ${res.blanco && res.fallos ? 'falladas o en blanco' : res.blanco ? 'en blanco' : 'falladas'}</button>` : ''}
          <button class="boton ${repasables ? 'fantasma' : ''}" data-accion="repetir">Otra vez</button>
          <a class="boton fantasma" href="${hrefSet(set.id)}">Cambiar ajustes</a>
        </div>
      </div>
    </section>

    ${cats.length > 1 ? `<section class="categorias">
      <h2>Por categoría</h2>
      ${cats.map(([c, v]) => {
        const p = redondo(100 * v.ok / v.n)
        return `<div class="cat-fila"><span class="cat-nombre">${esc(c)}</span>
          <div class="barra ${p >= res.umbral ? 'bien' : 'mal'}"><span style="width:${p}%"></span></div>
          <span class="cat-dato">${v.ok}/${v.n}</span></div>`
      }).join('')}</section>` : ''}

    <section class="revision">
      <div class="cab-revision">
        <h2>Revisión</h2>
        <div class="filtros" role="tablist">${[['todas', 'Todas', res.n], ['ok', 'Acertadas', res.aciertos],
          ['ko', 'Falladas', res.fallos], ['blanco', 'Sin responder', res.blanco]]
          .filter(([v, , n]) => n || v === 'todas')
          .map(([v, t, n]) => `<button class="pastilla${S.filtroRevision === v ? ' activa' : ''}" data-accion="filtro-revision" data-f="${v}" role="tab" aria-selected="${S.filtroRevision === v}">${t} <span class="contador">${n}</span></button>`).join('')}</div>
      </div>
      <div id="lista-revision"></div>
    </section>`
  pintarRevision(res)
}

function pintarRevision(res) {
  const f = S.filtroRevision
  const filas = res.filas.map((x, i) => ({ ...x, num: i + 1 })).filter(x =>
    f === 'todas' ? true : x.estado === f)
  $('#lista-revision').innerHTML = filas.length
    ? filas.map(x => tarjetaRevision(preguntaDe(x.id), x)).join('')
    : '<p class="nada">Nada que mostrar con este filtro.</p>'
}

function tarjetaRevision(q, fila) {
  if (!q) return `<article class="tarjeta-revision"><p class="nada">La pregunta ${esc(fila?.id)} ya no está en el set.</p></article>`
  const orden = fila?.orden || q.opciones.map(o => o.letra)
  const sel = fila?.sel || []
  const opcion = new Map(q.opciones.map(o => [o.letra, o]))
  const estado = fila?.estado
  return `<article class="tarjeta-revision ${estado || ''}">
    <header>
      ${fila ? `<span class="num">${fila.num}</span>` : ''}
      ${estado ? `<span class="insignia ${estado}">${estado === 'ok' ? 'Correcta' : estado === 'ko' ? 'Incorrecta' : 'En blanco'}</span>` : ''}
      <span class="chip">${esc(q.categoria)}</span>
      ${q.probabilidad != null ? `<span class="chip prob" title="Probabilidad estimada de salir en el examen">Prob. examen ${q.probabilidad} %</span>` : ''}
    </header>
    <div class="enunciado">${md(q.texto)}</div>
    <ul class="opciones-revision">${orden.map((l, i) => {
      const o = opcion.get(l)
      if (!o) return ''
      const correcta = q.correctas.includes(l), elegida = sel.includes(l)
      const cls = correcta ? (elegida || !fila ? 'correcta' : 'perdida') : elegida ? 'incorrecta' : ''
      const etiqueta = fila ? (elegida ? (correcta ? 'Tu respuesta ✓' : 'Tu respuesta ✗') : correcta ? 'Correcta' : '') : correcta ? 'Correcta' : ''
      return `<li class="${cls}"><span class="letra">${LETRAS[i]}</span><span class="texto">${md(o.texto, true)}${o.nota ? `<span class="nota-op">${md(o.nota, true)}</span>` : ''}</span>${etiqueta ? `<span class="etiqueta">${etiqueta}</span>` : ''}</li>`
    }).join('')}</ul>
    ${q.explicacion ? `<div class="explicacion">${md(q.explicacion)}</div>` : ''}
  </article>`
}

async function pintarSoluciones(id) {
  const set = S.set = await obtenerSet(id)
  S.tituloPagina = `Soluciones · ${set.titulo}`
  const cats = Object.keys(contarCategorias(set.preguntas))
  app.innerHTML = `
    <a class="volver no-imprimir" href="${hrefSet(set.id)}">← ${esc(set.titulo)}</a>
    <header class="cab-set cab-soluciones"><p class="grupo-set">${esc(set.grupo)}</p><h1>${esc(set.titulo)} · soluciones</h1>
      <div class="fila-botones no-imprimir">
        ${cats.length > 1 ? `<select id="cat-soluciones" aria-label="Categoría"><option value="">Todas las categorías</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select>` : ''}
        <button class="boton fantasma" data-accion="imprimir">Imprimir o guardar PDF</button></div></header>
    <div id="lista-soluciones"></div>`
  const pintar = () => {
    const c = $('#cat-soluciones')?.value
    $('#lista-soluciones').innerHTML = set.preguntas.filter(q => !c || q.categoria === c)
      .map((q, i) => tarjetaRevision(q, null).replace('<header>', `<header><span class="num">${i + 1}</span>`)).join('')
  }
  $('#cat-soluciones')?.addEventListener('change', pintar)
  pintar()
}

// ───────────────────────── importar ─────────────────────────
async function importarFicheros(ficheros) {
  let hechos = 0
  for (const f of ficheros) {
    if (!/\.json$/i.test(f.name)) { aviso(`${f.name}: no es un fichero .json`, 'error'); continue }
    try {
      let datos
      try { datos = JSON.parse(await f.text()) } catch (e) { throw new Error(`JSON mal formado (${e.message})`) }
      const s = normalizarSet(datos, { id: 'tmp' })
      if (!s.preguntas.length) throw new Error(s.errores[0] || 'no tiene preguntas válidas')
      const lista = importados()
      const id = `imp:${f.name}`
      const item = { id, nombre: f.name, datos, fecha: Date.now() }
      const i = lista.findIndex(x => x.id === id)
      if (i >= 0) lista[i] = item; else lista.push(item)
      guardar('importados', lista)
      hechos++
      if (s.errores.length) aviso(`${f.name}: se omiten ${plural(s.errores.length, 'pregunta', 'preguntas')} con errores`, 'aviso')
    } catch (e) {
      aviso(`${f.name}: ${e.message}`, 'error')
    }
  }
  if (hechos) {
    aviso(hechos === 1 ? 'Set importado' : `${hechos} sets importados`, 'ok')
    ir('#/')
  }
}

// ───────────────────────── eventos ─────────────────────────
const ACCIONES = {
  importar: () => $('#fichero').click(),
  empezar: d => empezarRapido(d.id, d.modo),
  personalizar: () => { const m = $('#modal-config'); if (m && !m.open) { m.showModal(); $('#config [type=submit]')?.focus({ preventScroll: true }) } },
  'cerrar-modal': () => $('#modal-config')?.close(),
  min: d => {
    const f = $('#config')
    f.elements.minutos.value = d.m
    f._tocarMin()
    f._actualizar()
  },
  'ver-intento': d => ir(`#/intento/${encodeURIComponent(d.id)}/${d.fecha}`),
  grupo: d => { S.grupo = d.g; pintarListaSets() },
  tema: () => {
    const orden = ['auto', 'claro', 'oscuro']
    const actual = document.documentElement.dataset.tema || 'auto'
    const sig = orden[(orden.indexOf(actual) + 1) % orden.length]
    if (sig === 'auto') { delete document.documentElement.dataset.tema; borrar('tema') }
    else { document.documentElement.dataset.tema = sig; guardar('tema', sig) }
    pintarBotonTema()
  },
  continuar: () => { S.sesion = cargar('sesion'); ir('#/sesion') },
  descartar: () => { if (confirm('¿Descartar la sesión sin terminar?')) { borrar('sesion'); S.sesion = null; pintarInicio() } },
  'quitar-importado': d => {
    if (!confirm('¿Quitar este set importado? Su progreso se conserva por si lo vuelves a importar.')) return
    guardar('importados', importados().filter(x => x.id !== d.id))
    pintarListaSets()
  },
  'cats-todas': () => { $$('[name=cat]').forEach(i => { i.checked = true }); $('#config')._actualizar() },
  'cats-ninguna': () => { $$('[name=cat]').forEach(i => { i.checked = false }); $('#config')._actualizar() },
  n: d => {
    const f = $('#config'), inp = f.elements.n
    inp.value = d.n === 'todas' ? inp.max : Math.min(+d.n, +inp.max)
    f._tocarN()
    f._actualizar()
  },
  restablecer: () => {
    if (!confirm('¿Borrar el progreso y el historial de este set? No se puede deshacer.')) return
    borrar(`prog:${S.set.clave}`)
    aviso('Progreso borrado', 'ok')
    router()
  },
  elegir: d => elegir(d.letra),
  comprobar,
  siguiente: () => mover(S.sesion.indice + 1),
  anterior: () => mover(S.sesion.indice - 1),
  ir: d => mover(+d.i),
  marcar: () => {
    const ses = S.sesion, id = ses.preguntas[ses.indice].id
    if (ses.marcadas[id]) delete ses.marcadas[id]; else ses.marcadas[id] = true
    guardarSesion()
    pintarPregunta()
  },
  terminar: () => terminar(false),
  'filtro-revision': d => {
    S.filtroRevision = d.f
    $$('.filtros .pastilla').forEach(b => {
      b.classList.toggle('activa', b.dataset.f === d.f)
      b.setAttribute('aria-selected', b.dataset.f === d.f)
    })
    pintarRevision(S.resVista || cargar('resultado'))
  },
  'repetir-falladas': async () => {
    const res = S.resVista || cargar('resultado'), set = await asegurarSet(res.setId)
    const ids = new Set(res.filas.filter(f => f.estado !== 'ok').map(f => f.id))
    const pool = set.preguntas.filter(q => ids.has(q.id))
    iniciarSesion(set, { ...res.cfg, modo: 'practica', minutos: 0, n: pool.length }, pool)
  },
  repetir: async () => {
    const res = S.resVista || cargar('resultado'), set = await asegurarSet(res.setId)
    const ids = new Set(res.filas.map(f => f.id))
    const pool = set.preguntas.filter(q => ids.has(q.id))
    iniciarSesion(set, { ...res.cfg, n: pool.length }, pool)
  },
  imprimir: () => window.print(),
}

document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-accion]')
  if (!b || b.disabled) return
  const fn = ACCIONES[b.dataset.accion]
  if (!fn) return
  ev.preventDefault()
  Promise.resolve(fn(b.dataset, b, ev)).catch(pintarError)
})

document.addEventListener('click', ev => {
  if (ev.target.matches?.('dialog.modal')) ev.target.close() // clic en el fondo
})

document.addEventListener('input', ev => {
  if (ev.target.id === 'buscar') { S.busqueda = ev.target.value; pintarListaSets() }
})

document.addEventListener('keydown', ev => {
  if (!S.sesion || !$('.sesion') || ev.ctrlKey || ev.metaKey || ev.altKey) return
  if (ev.target.closest('input, textarea, select')) return
  const ses = S.sesion, p = ses.preguntas[ses.indice], q = preguntaDe(p.id)
  const k = ev.key
  let i = -1
  if (/^[1-9]$/.test(k)) i = +k - 1
  else if (/^[a-z]$/i.test(k) && !(k.toLowerCase() === 'm' && ses.modo === 'examen')) i = LETRAS.indexOf(k.toUpperCase())
  if (i >= 0 && i < p.orden.length) { ev.preventDefault(); return elegir(p.orden[i]) }
  if (k.toLowerCase() === 'm' && ses.modo === 'examen') { ev.preventDefault(); return ACCIONES.marcar() }
  if (k === 'ArrowRight') { ev.preventDefault(); return mover(ses.indice + 1) }
  if (k === 'ArrowLeft') { ev.preventDefault(); return mover(ses.indice - 1) }
  if (k === 'Enter') {
    const boton = ev.target.closest('button')
    if (boton && !boton.matches('.opcion, #principal')) return // deja actuar al botón enfocado (Salir, Anterior…)
    ev.preventDefault()
    const comprobada = ses.comprobadas[p.id]
    if (ses.modo === 'practica' && !comprobada && (ses.respuestas[p.id] || []).length) return comprobar()
    if (ses.modo === 'practica' && !comprobada && q) return
    if (ses.indice === ses.preguntas.length - 1) return terminar(false)
    mover(ses.indice + 1)
  }
})

$('#fichero').addEventListener('change', ev => {
  importarFicheros([...ev.target.files])
  ev.target.value = ''
})

// Arrastrar y soltar ficheros .json en cualquier parte
let arrastres = 0
const conFicheros = ev => [...(ev.dataTransfer?.types || [])].includes('Files')
addEventListener('dragenter', ev => { if (conFicheros(ev)) { arrastres++; $('#soltar').hidden = false } })
addEventListener('dragleave', ev => { if (conFicheros(ev) && --arrastres <= 0) { arrastres = 0; $('#soltar').hidden = true } })
addEventListener('dragover', ev => { if (conFicheros(ev)) ev.preventDefault() })
addEventListener('drop', ev => {
  if (!conFicheros(ev)) return
  ev.preventDefault()
  arrastres = 0
  $('#soltar').hidden = true
  importarFicheros([...ev.dataTransfer.files])
})

// Al volver a la pestaña, el inicio se actualiza: los .json nuevos aparecen solos
let refrescando = false
async function refrescarInicio() {
  if (refrescando || !$('#lista-sets') || document.hidden) return
  refrescando = true
  try { await cargarCatalogo(); pintarListaSets() } finally { refrescando = false }
}
addEventListener('focus', refrescarInicio)
document.addEventListener('visibilitychange', refrescarInicio)

// Aviso antes de cerrar con un examen cronometrado en marcha
addEventListener('beforeunload', ev => {
  if (S.sesion?.fin && $('.sesion')) { ev.preventDefault(); ev.returnValue = '' }
})

const svg = d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const ICONOS_TEMA = {
  auto: svg('<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>'),
  claro: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  oscuro: svg('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
}

function pintarBotonTema() {
  const t = document.documentElement.dataset.tema || 'auto'
  const b = $('#boton-tema')
  b.innerHTML = ICONOS_TEMA[t]
  b.title = `Tema: ${{ auto: 'automático', claro: 'claro', oscuro: 'oscuro' }[t]} (pulsa para cambiar)`
}

pintarBotonTema()
addEventListener('hashchange', router)
router()
