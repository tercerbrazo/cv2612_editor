// one section per release, id = its version, newest first under «Sin publicar»
export const CHANGELOG_FILE = '/changelog-doc.html'

// every link to the changelog goes through here: no version = the top of the page
export const changelogUrl = (version?: string): string =>
  version ? `${CHANGELOG_FILE}#${version}` : CHANGELOG_FILE
