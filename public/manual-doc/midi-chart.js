import { fwData } from './fw.js'

// MIDI chart: rendered from the editor's own tables (gen_manual_data.py -> #fw-data .midi)
;(() => {
  const fw = fwData().midi
  if (!fw) throw new Error('manual: #fw-data lacks this section: run gen_manual_data.py --inject')
  const $ = (id) => document.getElementById(id)
  const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
  const rows = (id, list, cells) => { $(id).querySelector('tbody').innerHTML = list.map((r) => '<tr>' + cells(r).map((c, k) => `<td${k === 0 ? ' class="mono"' : ''}>${esc(c)}</td>`).join('') + '</tr>').join('') }
  $('midi-channels').innerHTML = `Las notas y los CCs para tocar van por el canal de recepción (OMNI de fábrica). Los settings van por el canal <b>${fw.settingsChannel}</b>, los comandos del editor por el <b>${fw.commandsChannel}</b>, y los parámetros del patch por los canales 1 a 12.`
  rows('midi-perf', fw.performance, (r) => [r.msg, r.es])
  $('midi-settings-title').textContent = `Settings, canal ${fw.settingsChannel}`
  rows('midi-settings', fw.settings, (r) => [r.cc, r.es, r.range])
  rows('midi-patch', fw.patch, (r) => [r.ccA, r.ccB, (r.opDigit === null ? '' : `Op ${r.opDigit}: `) + r.es, `0–${r.max}`])
  $('midi-commands-title').textContent = `Comandos del editor, canal ${fw.commandsChannel} (para quien programe su propio controlador)`
  rows('midi-commands', fw.commands, (r) => [r.cc, r.es, r.value])
})()
