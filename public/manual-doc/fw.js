// The firmware facts gen_manual_data.py writes into #fw-data; parsed per call, so no lab shares a mutable copy.
export function fwData() {
  try {
    return JSON.parse(document.getElementById('fw-data').textContent)
  } catch {
    throw new Error('manual lab: #fw-data is missing or not valid JSON: run gen_manual_data.py --inject')
  }
}
