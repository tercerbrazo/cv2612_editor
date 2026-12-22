import { tr } from './lang.js'
import { fwData } from './fw.js'

// MIDI chart: rendered from the editor's own tables (gen_manual_data.py -> #fw-data .midi)
;(() => {
  const fw = fwData().midi
  if (!fw) throw new Error('manual: #fw-data lacks this section: run gen_manual_data.py --inject')
  const $ = (id) => document.getElementById(id)
  const NUMERIC = /^[\d–\-−+ ,./]+$/
  const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
  // a column is right-aligned only when every cell in it is a number, so it never zigzags
  const rows = (id, list, cells) => {
    const grid = list.map(cells), num = grid[0].map((_, k) => grid.every((r) => NUMERIC.test(r[k])))
    $(id).querySelector('tbody').innerHTML = grid.map((r) => '<tr>' + r.map((c, k) => `<td${num[k] ? ' class="mono num"' : ''}>${esc(c)}</td>`).join('') + '</tr>').join('')
  }
  $('midi-channels').innerHTML = tr(
    `Las notas y los CCs para tocar van por el canal de recepción (OMNI de fábrica). Los settings van por el canal <b>${fw.settingsChannel}</b>, los comandos del editor por el <b>${fw.commandsChannel}</b>, y los parámetros del patch por los canales 1 a 12.`,
    `Notes and playing CCs go on the receive channel (OMNI from the factory). Settings go on channel <b>${fw.settingsChannel}</b>, editor commands on <b>${fw.commandsChannel}</b>, and patch parameters on channels 1 to 12.`,
  )
  rows('midi-perf', fw.performance, (r) => [r.msg, r.es])
  $('midi-settings-title').textContent = tr(`Settings, canal ${fw.settingsChannel}`, `Settings, channel ${fw.settingsChannel}`)
  rows('midi-settings', fw.settings, (r) => [r.cc, r.es, r.range])
  rows('midi-patch', fw.patch, (r) => [r.ccA, r.ccB, (r.opDigit === null ? '' : `Op ${r.opDigit}: `) + r.es, `0–${r.max}`])
  $('midi-commands-title').textContent = tr(`Comandos del editor, canal ${fw.commandsChannel} (para quien programe su propio controlador)`, `Editor commands, channel ${fw.commandsChannel} (for those programming their own controller)`)
  rows('midi-commands', fw.commands, (r) => [r.cc, r.es, r.value])
})()
