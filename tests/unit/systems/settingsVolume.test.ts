import { expect, it } from 'vitest'
import { getMusicVolume, getSfxVolume } from '../../../src/systems/AudioSystem'
import { applyAudioSettings, getDefaultSettings } from '../../../src/systems/SettingsManager'

// Intent: a sound played right after a volume changes, such as the sample after a tap on Sound
// Effects or the click of Reset Defaults, is heard at the new volume. It used to play at the old one.
it('changes both volumes before the next sound can play', () => {
  applyAudioSettings({ ...getDefaultSettings(), musicVolume: 0.2, sfxVolume: 0.3 })

  expect([getMusicVolume(), getSfxVolume()]).toEqual([0.2, 0.3])
})
