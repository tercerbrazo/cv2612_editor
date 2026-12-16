// opens the file chooser and hands over the chosen file's text and name
export const pickTextFile = (
  accept: string,
  onText: (text: string, name: string) => void,
) => {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = accept
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    if (file) file.text().then((text) => onText(text, file.name))
  })
  input.click()
}
