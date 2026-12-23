import type { PersonRecipe } from './recipe'
import { body } from './people-art'
import { Boom } from './people-boom'
import { energyEffects } from './people-energy'
import { faceEffects } from './people-face'
import { masks } from './people-masks'
import { motionEffects } from './people-motion'
import { sourceEffects } from './people-source'

export const PEOPLE: Record<string, PersonRecipe> = {
  ...faceEffects,
  ...energyEffects,
  ...masks,
  ...motionEffects,
  ...sourceEffects,
  BOOM: body('BOOM', ['bomb', 'neon', 'explosion', 'comic'], Boom)
}
