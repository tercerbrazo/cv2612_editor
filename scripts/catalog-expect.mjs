// What the public System page offers from the shipped catalog, whichever release is stable today:
// browser tests derive from it instead of assuming a stable and a newer beta.
import { readFileSync } from 'node:fs'
import { resetOf } from '../src/flasher/downgrade.ts'
import {
  parseCatalog,
  publicFirmwares,
} from '../src/flasher/firmwareCatalog.ts'

export const shippedCatalog = () =>
  parseCatalog(
    JSON.parse(
      readFileSync(
        new URL('../public/firmware/manifest.json', import.meta.url),
        'utf8',
      ),
    ),
  )

export const publicOffer = (route = 'midi') =>
  publicFirmwares(
    shippedCatalog().firmwares.filter((f) => route === 'icsp' || f.autoEnter),
  )

// unknown module, the default (first offered) image: does it ask before resetting the memory?
export const defaultAsks = (route = 'midi') => {
  const offer = publicOffer(route)
  return resetOf(offer[0].eepromMagic, null, offer).kind !== 'none'
}
